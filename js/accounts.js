import { FIREBASE_CONFIG } from './firebase-config.js?v=20261217-3';

const FIREBASE_SDK_VERSION = '11.10.0';
function messageFrom(error) {
  const messages = {
    'auth/email-already-in-use': 'Ese correo ya tiene una cuenta.',
    'auth/invalid-email': 'El correo no tiene un formato válido.',
    'auth/invalid-credential': 'Correo o contraseña incorrectos.',
    'auth/weak-password': 'La contraseña debe tener al menos ocho caracteres.',
    'auth/too-many-requests': 'Hubo demasiados intentos. Espera un momento y vuelve a probar.',
    'auth/network-request-failed': 'No se pudo conectar. Revisa tu conexión a internet.',
    'auth/operation-not-allowed': 'Activa Email/Password en Firebase Authentication.',
    'permission-denied': 'Firebase rechazó la operación. Revisa las reglas de seguridad.',
  };
  return messages[error?.code] || error?.message || 'Ocurrió un error inesperado.';
}

function createFriendCode() {
  const randomValues = new Uint8Array(6);
  crypto.getRandomValues(randomValues);
  return [...randomValues].map((value) => String.fromCharCode(65 + (value % 26))).join('');
}

function friendPairKey(firstUid, secondUid) {
  return [firstUid, secondUid].sort().join('_');
}

export class Accounts {
  constructor({ getPeerId, connectToPeer }) {
    this.getPeerId = getPeerId;
    this.connectToPeer = connectToPeer;
    this.firebase = null;
    this.auth = null;
    this.db = null;
    this.realtimeDb = null;
    this.user = null;
    this.profile = null;
    this.sessionId = crypto.randomUUID();
    this.stopAuthListener = null;
    this.stopConnectionListener = null;
    this.stopFriendRequestsListener = null;
    this.stopGameInvitesListener = null;
    this.stopFriendshipsListener = null;
    this.stopPresenceListeners = new Map();
    this.stopFriendLinkListeners = new Map();
    this.friendOnline = new Map();
    this.sessionGeneration = 0;

    this.configStatus = document.getElementById('account-config-status');
    this.authPanel = document.getElementById('account-auth');
    this.dashboard = document.getElementById('account-dashboard');
    this.authStatus = document.getElementById('account-auth-status');
    this.actionStatus = document.getElementById('account-action-status');
    this.bindUI();
  }

  bindUI() {
    document.getElementById('account-signup').addEventListener('submit', (event) => {
      event.preventDefault();
      this.signUp().catch((error) => this.setAuthStatus(messageFrom(error), true));
    });
    document.getElementById('account-login').addEventListener('submit', (event) => {
      event.preventDefault();
      this.signIn().catch((error) => this.setAuthStatus(messageFrom(error), true));
    });
    document.getElementById('account-signout').addEventListener('click', () => {
      this.signOut().catch((error) => this.setActionStatus(messageFrom(error), true));
    });
    document.getElementById('account-add-friend').addEventListener('submit', (event) => {
      event.preventDefault();
      this.addFriend().catch((error) => this.setActionStatus(messageFrom(error), true));
    });
    const codeInput = document.getElementById('account-friend-code-input');
    codeInput.addEventListener('input', () => {
      codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
    });
    document.getElementById('account-copy-code').addEventListener('click', () => {
      this.copyFriendCode().catch((error) => this.setActionStatus(messageFrom(error), true));
    });
  }

  async init() {
    if (!FIREBASE_CONFIG.apiKey || !FIREBASE_CONFIG.projectId || !FIREBASE_CONFIG.appId || !FIREBASE_CONFIG.databaseURL) {
      this.configStatus.textContent = 'Cuentas sin configurar. Copia la configuración web de Firebase en js/firebase-config.js.';
      document.querySelectorAll('#account-auth input, #account-auth button').forEach((input) => { input.disabled = true; });
      return;
    }

    try {
      const version = FIREBASE_SDK_VERSION;
      const [appSdk, authSdk, firestoreSdk, databaseSdk] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${version}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${version}/firebase-auth.js`),
        import(`https://www.gstatic.com/firebasejs/${version}/firebase-firestore.js`),
        import(`https://www.gstatic.com/firebasejs/${version}/firebase-database.js`),
      ]);
      this.firebase = {
        ...appSdk,
        ...authSdk,
        ...databaseSdk,
        ...firestoreSdk,
        onDisconnect: databaseSdk.onDisconnect,
        onValue: databaseSdk.onValue,
        ref: databaseSdk.ref,
        remove: databaseSdk.remove,
        serverTimestampRealtime: databaseSdk.serverTimestamp,
        set: databaseSdk.set,
      };
      const app = appSdk.initializeApp(FIREBASE_CONFIG);
      this.auth = authSdk.getAuth(app);
      this.db = firestoreSdk.getFirestore(app);
      this.realtimeDb = databaseSdk.getDatabase(app);
      this.configStatus.textContent = 'Servicio de cuentas conectado.';
      this.stopAuthListener = authSdk.onAuthStateChanged(this.auth, (user) => {
        this.applyUser(user).catch((error) => {
          this.setAuthStatus(messageFrom(error), true);
        });
      });
    } catch (error) {
      this.configStatus.textContent = `No se pudo iniciar Firebase: ${messageFrom(error)}`;
      this.configStatus.classList.add('error');
    }
  }

  async applyUser(user) {
    const generation = ++this.sessionGeneration;
    if (this.user?.uid !== user?.uid) {
      await this.stopPresence();
      this.clearSubscriptions();
      this.user = user;
      this.profile = null;
    } else {
      this.user = user;
    }

    if (!user) {
      this.authPanel.classList.remove('hidden');
      this.dashboard.classList.add('hidden');
      this.profile = null;
      this.renderRequests([]);
      this.renderFriends([]);
      this.renderInvites([]);
      return;
    }

    if (!user.emailVerified) {
      this.authPanel.classList.remove('hidden');
      this.dashboard.classList.add('hidden');
      this.setAuthStatus('Confirma tu correo desde el enlace que te enviamos y después inicia sesión.');
      return;
    }

    const profile = await this.ensureProfile(user);
    if (generation !== this.sessionGeneration) return;
    this.profile = profile;
    this.authPanel.classList.add('hidden');
    this.dashboard.classList.remove('hidden');
    document.getElementById('account-username').textContent = profile.username;
    document.getElementById('account-friend-code').textContent = profile.friendCode;
    this.setAuthStatus('');
    await this.refreshAll();
    if (generation !== this.sessionGeneration) return;
    await this.startPresence();
    this.subscribe();
  }

  async ensureProfile(user) {
    const { doc, getDoc, runTransaction, serverTimestamp } = this.firebase;
    const profileRef = doc(this.db, 'users', user.uid);
    const profileSnapshot = await getDoc(profileRef);
    if (profileSnapshot.exists()) return profileSnapshot.data();

    const username = (user.displayName || '').trim();
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
      throw new Error('No encontramos tu nombre de usuario. Vuelve a crear la cuenta con uno válido.');
    }
    return runTransaction(this.db, async (transaction) => {
      const existingProfile = await transaction.get(profileRef);
      if (existingProfile.exists()) return existingProfile.data();

      let friendCode = '';
      let friendCodeRef = null;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const candidate = createFriendCode();
        const candidateRef = doc(this.db, 'friendCodes', candidate);
        const candidateSnapshot = await transaction.get(candidateRef);
        if (!candidateSnapshot.exists()) {
          friendCode = candidate;
          friendCodeRef = candidateRef;
          break;
        }
      }
      if (!friendCodeRef) throw new Error('No se pudo generar un código de amigo. Inténtalo otra vez.');

      const newProfile = {
        username,
        friendCode,
        createdAt: serverTimestamp(),
      };
      transaction.set(profileRef, newProfile);
      transaction.set(friendCodeRef, { uid: user.uid });
      return newProfile;
    });
  }

  async signUp() {
    const username = document.getElementById('account-signup-username').value.trim();
    const email = document.getElementById('account-signup-email').value.trim();
    const password = document.getElementById('account-signup-password').value;
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
      throw new Error('El usuario debe tener entre 3 y 24 letras, números o guiones bajos.');
    }

    this.setAuthStatus('Creando cuenta y enviando correo de confirmación…');
    const credential = await this.firebase.createUserWithEmailAndPassword(this.auth, email, password);
    await this.firebase.updateProfile(credential.user, { displayName: username });
    await this.firebase.sendEmailVerification(credential.user, {
      url: `${location.origin}${location.pathname}`,
    });
    await this.firebase.signOut(this.auth);
    this.setAuthStatus('Cuenta creada. Confirma tu correo desde el enlace y luego inicia sesión.');
  }

  async signIn() {
    const email = document.getElementById('account-login-email').value.trim();
    const password = document.getElementById('account-login-password').value;
    this.setAuthStatus('Iniciando sesión…');
    const credential = await this.firebase.signInWithEmailAndPassword(this.auth, email, password);
    if (!credential.user.emailVerified) {
      await this.firebase.sendEmailVerification(credential.user, {
        url: `${location.origin}${location.pathname}`,
      });
      await this.firebase.signOut(this.auth);
      this.setAuthStatus('Primero confirma tu correo. Te enviamos otro enlace de verificación.');
    }
  }

  async signOut() {
    await this.stopPresence();
    await this.firebase.signOut(this.auth);
  }

  async addFriend() {
    const code = document.getElementById('account-friend-code-input').value.toUpperCase();
    if (!/^[A-Z]{6}$/.test(code)) throw new Error('El código debe tener seis letras.');
    this.setActionStatus('Enviando solicitud…');

    const { doc, getDoc, runTransaction, serverTimestamp } = this.firebase;
    let codeSnapshot;
    try {
      codeSnapshot = await getDoc(doc(this.db, 'friendCodes', code));
    } catch (error) {
      throw new Error(`No se pudo consultar el código: ${messageFrom(error)}`);
    }
    if (!codeSnapshot.exists()) throw new Error('No existe una cuenta con ese código.');
    const friendUid = codeSnapshot.data().uid;
    if (friendUid === this.user.uid) throw new Error('No puedes enviarte una solicitud a ti mismo.');

    const pairKey = friendPairKey(this.user.uid, friendUid);
    const requestRef = doc(this.db, 'friendRequests', pairKey);
    const ownFriendRef = doc(this.db, 'users', this.user.uid, 'friends', friendUid);
    try {
      await runTransaction(this.db, async (transaction) => {
        const [friendship, request] = await Promise.all([
          transaction.get(ownFriendRef),
          transaction.get(requestRef),
        ]);
        if (friendship.exists()) throw new Error('Ya son amigos.');
        if (request.exists() && request.data().status === 'pending') {
          throw new Error('Ya hay una solicitud pendiente entre estas cuentas.');
        }
        transaction.set(requestRef, {
          fromUid: this.user.uid,
          toUid: friendUid,
          status: 'pending',
          createdAt: serverTimestamp(),
        });
      });
    } catch (error) {
      if (error?.code === 'permission-denied') {
        throw new Error('No se pudieron leer o guardar las solicitudes de amistad. Revisa las reglas actualizadas de Firestore.');
      }
      throw error;
    }

    document.getElementById('account-friend-code-input').value = '';
    this.setActionStatus('Solicitud enviada.');
    try {
      await this.refreshAll();
    } catch (error) {
      this.setActionStatus(`Solicitud enviada, pero no se pudo actualizar la lista: ${messageFrom(error)}`, true);
    }
  }

  async copyFriendCode() {
    await navigator.clipboard.writeText(this.profile.friendCode);
    this.setActionStatus('Código copiado.');
  }

  async respondToRequest(request, accepted) {
    const { doc, writeBatch, serverTimestamp } = this.firebase;
    const batch = writeBatch(this.db);
    const requestRef = doc(this.db, 'friendRequests', request.id);
    batch.update(requestRef, {
      status: accepted ? 'accepted' : 'declined',
      respondedAt: serverTimestamp(),
    });
    if (accepted) {
      batch.set(doc(this.db, 'users', this.user.uid, 'friends', request.fromUid), {
        createdAt: serverTimestamp(),
      });
      batch.set(doc(this.db, 'users', request.fromUid, 'friends', this.user.uid), {
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
    this.setActionStatus(accepted ? 'Solicitud aceptada.' : 'Solicitud rechazada.');
    await this.refreshAll();
  }

  async removeFriend(friendUid) {
    const { doc, writeBatch } = this.firebase;
    const batch = writeBatch(this.db);
    batch.delete(doc(this.db, 'users', this.user.uid, 'friends', friendUid));
    batch.delete(doc(this.db, 'users', friendUid, 'friends', this.user.uid));
    await batch.commit();
    this.setActionStatus('Amigo eliminado.');
    await this.refreshAll();
  }

  async inviteFriend(friendUid) {
    const peerId = this.getPeerId();
    if (!peerId) throw new Error('Espera a que se genere tu ID de sala antes de invitar.');
    const { addDoc, collection, serverTimestamp } = this.firebase;
    await addDoc(collection(this.db, 'gameInvites'), {
      fromUid: this.user.uid,
      toUid: friendUid,
      peerId,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    this.setActionStatus('Invitación de juego enviada.');
  }

  async respondToInvite(invite, accepted) {
    const { doc, updateDoc, serverTimestamp } = this.firebase;
    await updateDoc(doc(this.db, 'gameInvites', invite.id), {
      status: accepted ? 'accepted' : 'declined',
      respondedAt: serverTimestamp(),
    });
    if (accepted) {
      this.connectToPeer(invite.peerId);
      this.setActionStatus('Invitación aceptada; conectando a la partida…');
    } else {
      this.setActionStatus('Invitación rechazada.');
    }
  }

  async refreshAll() {
    await Promise.all([this.refreshRequests(), this.refreshFriends(), this.refreshInvites()]);
  }

  async refreshRequests() {
    const { collection, getDocs, query, where } = this.firebase;
    const snapshot = await getDocs(query(
      collection(this.db, 'friendRequests'),
      where('toUid', '==', this.user.uid),
      where('status', '==', 'pending'),
    ));
    const requests = await Promise.all(snapshot.docs.map(async (requestDoc) => {
      const data = requestDoc.data();
      const profile = await this.getProfile(data.fromUid);
      return { id: requestDoc.id, ...data, profile };
    }));
    this.renderRequests(requests);
  }

  async refreshFriends() {
    const { collection, getDocs } = this.firebase;
    const snapshot = await getDocs(collection(this.db, 'users', this.user.uid, 'friends'));
    const friends = await Promise.all(snapshot.docs.map(async (friendDoc) => {
      const profile = await this.getProfile(friendDoc.id);
      return { id: friendDoc.id, profile, online: this.friendOnline.get(friendDoc.id) || false };
    }));
    this.renderFriends(friends);
    this.watchFriendPresence(friends.map((friend) => friend.id));
  }

  async refreshInvites() {
    const { collection, getDocs, query, where } = this.firebase;
    const snapshot = await getDocs(query(
      collection(this.db, 'gameInvites'),
      where('toUid', '==', this.user.uid),
      where('status', '==', 'pending'),
    ));
    const invites = await Promise.all(snapshot.docs.map(async (inviteDoc) => {
      const data = inviteDoc.data();
      const profile = await this.getProfile(data.fromUid);
      return { id: inviteDoc.id, ...data, profile };
    }));
    this.renderInvites(invites);
  }

  async getProfile(uid) {
    const { doc, getDoc } = this.firebase;
    const snapshot = await getDoc(doc(this.db, 'users', uid));
    return snapshot.exists() ? snapshot.data() : null;
  }

  renderRequests(requests) {
    const list = document.getElementById('friend-requests');
    document.getElementById('friend-request-count').textContent = requests.length;
    list.replaceChildren();
    requests.forEach((request) => {
      const row = this.createAccountRow(request.profile?.username || 'Usuario', 'Solicitud pendiente');
      row.append(
        this.createButton('Aceptar', () => this.respondToRequest(request, true)),
        this.createButton('Rechazar', () => this.respondToRequest(request, false)),
      );
      list.appendChild(row);
    });
    if (!requests.length) this.renderEmpty(list, 'No tienes solicitudes pendientes.');
  }

  renderFriends(friends) {
    const list = document.getElementById('friend-list');
    document.getElementById('friend-count').textContent = friends.length;
    list.replaceChildren();
    friends.forEach((friend) => {
      const row = this.createAccountRow(friend.profile?.username || 'Usuario', friend.online ? 'En línea' : 'Desconectado');
      row.dataset.friendUid = friend.id;
      row.classList.toggle('is-online', friend.online);
      row.append(
        this.createButton('Jugar', () => this.inviteFriend(friend.id)),
        this.createButton('Eliminar', () => this.removeFriend(friend.id)),
      );
      list.appendChild(row);
    });
    if (!friends.length) this.renderEmpty(list, 'Todavía no tienes amigos agregados.');
  }

  renderInvites(invites) {
    const list = document.getElementById('game-invites');
    document.getElementById('game-invite-count').textContent = invites.length;
    list.replaceChildren();
    invites.forEach((invite) => {
      const row = this.createAccountRow(invite.profile?.username || 'Usuario', 'Te invitó a jugar');
      row.append(
        this.createButton('Aceptar', () => this.respondToInvite(invite, true)),
        this.createButton('Rechazar', () => this.respondToInvite(invite, false)),
      );
      list.appendChild(row);
    });
    if (!invites.length) this.renderEmpty(list, 'No tienes invitaciones pendientes.');
  }

  createAccountRow(name, status) {
    const row = document.createElement('div');
    row.className = 'account-list-row';
    const info = document.createElement('div');
    info.className = 'account-list-info';
    const title = document.createElement('strong');
    title.textContent = name;
    const subtitle = document.createElement('span');
    subtitle.className = 'muted';
    subtitle.textContent = status;
    info.append(title, subtitle);
    row.appendChild(info);
    return row;
  }

  createButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-sm';
    button.textContent = label;
    button.addEventListener('click', () => {
      Promise.resolve(action()).catch((error) => this.setActionStatus(messageFrom(error), true));
    });
    return button;
  }

  renderEmpty(list, text) {
    const empty = document.createElement('p');
    empty.className = 'muted account-empty';
    empty.textContent = text;
    list.appendChild(empty);
  }

  async startPresence() {
    const {
      onValue,
      onDisconnect,
      ref,
      serverTimestampRealtime,
      set,
    } = this.firebase;
    const connectedRef = ref(this.realtimeDb, '.info/connected');
    const sessionRef = ref(this.realtimeDb, `status/${this.user.uid}/${this.sessionId}`);
    this.stopConnectionListener?.();
    this.stopConnectionListener = onValue(connectedRef, async (snapshot) => {
      if (snapshot.val() !== true || !this.user) return;
      try {
        await onDisconnect(sessionRef).remove();
        await set(sessionRef, { state: 'online', lastChanged: serverTimestampRealtime() });
      } catch (error) {
        this.setActionStatus(`No se pudo actualizar tu estado en línea: ${messageFrom(error)}`, true);
      }
    });
  }

  async stopPresence() {
    const { ref, remove } = this.firebase || {};
    this.stopConnectionListener?.();
    this.stopConnectionListener = null;
    for (const stopListening of this.stopPresenceListeners.values()) stopListening();
    this.stopPresenceListeners.clear();
    for (const stopListening of this.stopFriendLinkListeners.values()) stopListening();
    this.stopFriendLinkListeners.clear();
    if (this.user && this.auth?.currentUser?.uid === this.user.uid && ref && remove) {
      const sessionRef = ref(this.realtimeDb, `status/${this.user.uid}/${this.sessionId}`);
      const ownFriendLinks = [...this.friendOnline.keys()].map((uid) => remove(
        ref(this.realtimeDb, `friendLinks/${this.user.uid}/${uid}`),
      ));
      try {
        await Promise.all([remove(sessionRef), ...ownFriendLinks]);
      } catch (error) {
        this.setActionStatus(`No se pudo limpiar completamente tu estado online: ${messageFrom(error)}`, true);
      }
    }
    this.friendOnline.clear();
  }

  watchFriendPresence(friendIds) {
    const { onValue, ref, set } = this.firebase;
    const wanted = new Set(friendIds);
    for (const [uid, stopListening] of this.stopPresenceListeners) {
      if (!wanted.has(uid)) {
        stopListening();
        this.stopPresenceListeners.delete(uid);
        this.friendOnline.delete(uid);
      }
    }
    for (const [uid, stopListening] of this.stopFriendLinkListeners) {
      if (!wanted.has(uid)) {
        stopListening();
        this.stopFriendLinkListeners.delete(uid);
        set(ref(this.realtimeDb, `friendLinks/${this.user.uid}/${uid}`), null)
          .catch((error) => this.setActionStatus(messageFrom(error), true));
      }
    }
    friendIds.forEach((uid) => {
      if (this.stopFriendLinkListeners.has(uid)) return;
      const otherUserLink = ref(this.realtimeDb, `friendLinks/${uid}/${this.user.uid}`);
      const stopListening = onValue(otherUserLink, (linkSnapshot) => {
        if (linkSnapshot.val() !== true) {
          this.stopPresenceListeners.get(uid)?.();
          this.stopPresenceListeners.delete(uid);
          this.friendOnline.set(uid, false);
          this.updateFriendOnlineLabel(uid, false);
          return;
        }
        set(ref(this.realtimeDb, `friendLinks/${this.user.uid}/${uid}`), true)
          .then(() => {
            if (!this.user || !this.stopFriendLinkListeners.has(uid) || this.stopPresenceListeners.has(uid)) return;
            const stopPresence = onValue(ref(this.realtimeDb, `status/${uid}`), (snapshot) => {
              const online = snapshot.exists()
                && Object.values(snapshot.val()).some((session) => session.state === 'online');
              this.friendOnline.set(uid, online);
              this.updateFriendOnlineLabel(uid, online);
            }, (error) => this.setActionStatus(messageFrom(error), true));
            this.stopPresenceListeners.set(uid, stopPresence);
          })
          .catch((error) => this.setActionStatus(messageFrom(error), true));
      }, (error) => this.setActionStatus(messageFrom(error), true));
      this.stopFriendLinkListeners.set(uid, stopListening);
      set(ref(this.realtimeDb, `friendLinks/${this.user.uid}/${uid}`), true)
        .catch((error) => this.setActionStatus(messageFrom(error), true));
    });
  }

  updateFriendOnlineLabel(uid, online) {
    const row = [...document.querySelectorAll('.account-list-row')].find((item) => item.dataset.friendUid === uid);
    if (!row) return;
    row.classList.toggle('is-online', online);
    const status = row.querySelector('.account-list-info .muted');
    if (status) status.textContent = online ? 'En línea' : 'Desconectado';
  }

  subscribe() {
    this.clearFirestoreSubscriptions();
    const { collection, onSnapshot, query, where } = this.firebase;
    this.stopFriendRequestsListener = onSnapshot(query(
      collection(this.db, 'friendRequests'),
      where('toUid', '==', this.user.uid),
      where('status', '==', 'pending'),
    ), () => {
      this.refreshRequests().catch((error) => this.setActionStatus(messageFrom(error), true));
    }, (error) => this.setActionStatus(messageFrom(error), true));
    this.stopGameInvitesListener = onSnapshot(query(
      collection(this.db, 'gameInvites'),
      where('toUid', '==', this.user.uid),
      where('status', '==', 'pending'),
    ), () => {
      this.refreshInvites().catch((error) => this.setActionStatus(messageFrom(error), true));
    }, (error) => this.setActionStatus(messageFrom(error), true));
    this.stopFriendshipsListener = onSnapshot(collection(this.db, 'users', this.user.uid, 'friends'), () => {
      this.refreshFriends().catch((error) => this.setActionStatus(messageFrom(error), true));
    }, (error) => this.setActionStatus(messageFrom(error), true));
  }

  clearFirestoreSubscriptions() {
    this.stopFriendRequestsListener?.();
    this.stopGameInvitesListener?.();
    this.stopFriendshipsListener?.();
    this.stopFriendRequestsListener = null;
    this.stopGameInvitesListener = null;
    this.stopFriendshipsListener = null;
  }

  clearSubscriptions() {
    this.clearFirestoreSubscriptions();
    for (const stopListening of this.stopPresenceListeners.values()) stopListening();
    this.stopPresenceListeners.clear();
  }

  setAuthStatus(text, isError = false) {
    this.authStatus.textContent = text;
    this.authStatus.classList.toggle('error', isError);
  }

  setActionStatus(text, isError = false) {
    this.actionStatus.textContent = text;
    this.actionStatus.classList.toggle('error', isError);
  }
}
