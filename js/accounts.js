import { SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase-config.js';

const PRESENCE_INTERVAL = 25_000;
const ONLINE_WINDOW = 75_000;

function messageFrom(error) {
  return error?.message || 'Ocurrió un error inesperado.';
}

export class Accounts {
  constructor({ getPeerId, connectToPeer }) {
    this.getPeerId = getPeerId;
    this.connectToPeer = connectToPeer;
    this.client = null;
    this.user = null;
    this.profile = null;
    this.presenceTimer = null;
    this.sessionId = crypto.randomUUID();
    this.channels = [];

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
    window.addEventListener('pagehide', () => {
      if (this.user && this.client) {
        this.client.from('user_presence')
          .delete()
          .eq('user_id', this.user.id)
          .eq('session_id', this.sessionId);
      }
    });
  }

  async init() {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      this.configStatus.textContent = 'Cuentas no configuradas. Añade la URL del proyecto y la clave pública de Supabase en js/supabase-config.js.';
      document.querySelectorAll('#account-auth input, #account-auth button').forEach((input) => { input.disabled = true; });
      return;
    }

    try {
      const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
      this.client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      this.configStatus.textContent = 'Servicio de cuentas conectado.';
      this.client.auth.onAuthStateChange((_event, session) => {
        queueMicrotask(() => this.applySession(session).catch((error) => {
          this.setAuthStatus(messageFrom(error), true);
        }));
      });
      const { data, error } = await this.client.auth.getSession();
      if (error) throw error;
      await this.applySession(data.session);
    } catch (error) {
      this.configStatus.textContent = `No se pudo iniciar el servicio de cuentas: ${messageFrom(error)}`;
      this.configStatus.classList.add('error');
    }
  }

  async applySession(session) {
    const nextUser = session?.user || null;
    if (this.user?.id !== nextUser?.id) {
      await this.stopPresence().catch((error) => {
        this.setActionStatus(`No se pudo limpiar la presencia anterior: ${messageFrom(error)}`, true);
      });
      this.user = nextUser;
      this.profile = null;
      this.clearSubscriptions();
    }
    if (!this.user) {
      this.authPanel.classList.remove('hidden');
      this.dashboard.classList.add('hidden');
      this.profile = null;
      this.renderRequests([]);
      this.renderFriends([]);
      this.renderInvites([]);
      return;
    }

    const { data: profile, error } = await this.client
      .from('profiles')
      .select('id, username, friend_code')
      .eq('id', this.user.id)
      .single();
    if (error) throw error;
    this.profile = profile;
    this.authPanel.classList.add('hidden');
    this.dashboard.classList.remove('hidden');
    document.getElementById('account-username').textContent = profile.username;
    document.getElementById('account-friend-code').textContent = profile.friend_code;
    this.setAuthStatus('');
    await this.refreshAll();
    await this.startPresence();
    this.subscribe();
  }

  async signUp() {
    const username = document.getElementById('account-signup-username').value.trim();
    const email = document.getElementById('account-signup-email').value.trim();
    const password = document.getElementById('account-signup-password').value;
    this.setAuthStatus('Creando cuenta…');
    const { data, error } = await this.client.auth.signUp({
      email,
      password,
      options: { data: { username } },
    });
    if (error) throw error;
    if (!data.session) {
      this.setAuthStatus('Cuenta creada. Revisa tu correo para confirmar la dirección y luego inicia sesión.');
    } else {
      this.setAuthStatus('Cuenta creada correctamente.');
    }
  }

  async signIn() {
    const email = document.getElementById('account-login-email').value.trim();
    const password = document.getElementById('account-login-password').value;
    this.setAuthStatus('Iniciando sesión…');
    const { error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.setAuthStatus('Sesión iniciada.');
  }

  async signOut() {
    const { error } = await this.client.auth.signOut();
    if (error) throw error;
  }

  async addFriend() {
    const input = document.getElementById('account-friend-code-input');
    const code = input.value.toUpperCase();
    this.setActionStatus('Enviando solicitud…');
    const { error } = await this.client.rpc('send_friend_request', { friend_code: code });
    if (error) throw error;
    input.value = '';
    this.setActionStatus('Solicitud enviada.');
    await this.refreshAll();
  }

  async copyFriendCode() {
    await navigator.clipboard.writeText(this.profile.friend_code);
    this.setActionStatus('Código copiado.');
  }

  async respondToRequest(id, accepted) {
    const { error } = await this.client.rpc('respond_to_friend_request', {
      request_id: id,
      accept_request: accepted,
    });
    if (error) throw error;
    this.setActionStatus(accepted ? 'Solicitud aceptada.' : 'Solicitud rechazada.');
    await this.refreshAll();
  }

  async removeFriend(id) {
    const { error } = await this.client.rpc('remove_friend', { friend_user_id: id });
    if (error) throw error;
    this.setActionStatus('Amigo eliminado.');
    await this.refreshAll();
  }

  async inviteFriend(id) {
    const peerId = this.getPeerId();
    if (!peerId) throw new Error('Espera a que se genere tu ID de sala antes de invitar.');
    const { error } = await this.client.rpc('create_game_invite', {
      friend_user_id: id,
      peer_id: peerId,
    });
    if (error) throw error;
    this.setActionStatus('Invitación de juego enviada.');
    await this.refreshInvites();
  }

  async respondToInvite(id, accepted) {
    const { data: peerId, error } = await this.client.rpc('respond_to_game_invite', {
      invite_id: id,
      accept_invite: accepted,
    });
    if (error) throw error;
    if (accepted) {
      this.connectToPeer(peerId);
      this.setActionStatus('Invitación aceptada; conectando a la partida…');
    } else {
      this.setActionStatus('Invitación rechazada.');
    }
    await this.refreshInvites();
  }

  async refreshAll() {
    await Promise.all([this.refreshRequests(), this.refreshFriends(), this.refreshInvites()]);
  }

  async refreshRequests() {
    const { data, error } = await this.client
      .from('friend_requests')
      .select('id, requester_id, created_at')
      .eq('addressee_id', this.user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    if (error) throw error;
    const requesterIds = data.map((request) => request.requester_id);
    const profiles = await this.getProfiles(requesterIds);
    this.renderRequests(data.map((request) => ({ ...request, profile: profiles.get(request.requester_id) })));
  }

  async refreshFriends() {
    const { data, error } = await this.client
      .from('friendships')
      .select('friend_user_id')
      .eq('user_id', this.user.id);
    if (error) throw error;
    const ids = data.map((friend) => friend.friend_user_id);
    const [profiles, presenceResult] = await Promise.all([
      this.getProfiles(ids),
      ids.length
        ? this.client.from('user_presence').select('user_id, last_seen').in('user_id', ids)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (presenceResult.error) throw presenceResult.error;
    const newestPresence = new Map();
    presenceResult.data.forEach((session) => {
      const previous = newestPresence.get(session.user_id);
      if (!previous || session.last_seen > previous) newestPresence.set(session.user_id, session.last_seen);
    });
    const friends = ids.map((id) => ({
      id,
      profile: profiles.get(id),
      online: Date.now() - new Date(newestPresence.get(id) || 0).getTime() < ONLINE_WINDOW,
    }));
    this.renderFriends(friends);
  }

  async refreshInvites() {
    const { data, error } = await this.client
      .from('game_invites')
      .select('id, from_user_id, peer_id, created_at')
      .eq('to_user_id', this.user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    if (error) throw error;
    const profiles = await this.getProfiles(data.map((invite) => invite.from_user_id));
    this.renderInvites(data.map((invite) => ({ ...invite, profile: profiles.get(invite.from_user_id) })));
  }

  async getProfiles(ids) {
    if (!ids.length) return new Map();
    const { data, error } = await this.client.from('profiles').select('id, username').in('id', ids);
    if (error) throw error;
    return new Map(data.map((profile) => [profile.id, profile]));
  }

  renderRequests(requests) {
    const list = document.getElementById('friend-requests');
    document.getElementById('friend-request-count').textContent = requests.length;
    list.replaceChildren();
    requests.forEach((request) => {
      const row = this.createAccountRow(request.profile?.username || 'Usuario', 'Solicitud pendiente');
      row.append(
        this.createButton('Aceptar', () => this.respondToRequest(request.id, true)),
        this.createButton('Rechazar', () => this.respondToRequest(request.id, false)),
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
        this.createButton('Aceptar', () => this.respondToInvite(invite.id, true)),
        this.createButton('Rechazar', () => this.respondToInvite(invite.id, false)),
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
    await this.writePresence();
    if (this.presenceTimer) return;
    this.presenceTimer = window.setInterval(() => {
      this.writePresence().catch((error) => this.setActionStatus(`No se pudo actualizar tu estado en línea: ${messageFrom(error)}`, true));
      this.refreshFriends().catch((error) => this.setActionStatus(messageFrom(error), true));
    }, PRESENCE_INTERVAL);
  }

  async writePresence() {
    const { error } = await this.client.from('user_presence').upsert({
      user_id: this.user.id,
      session_id: this.sessionId,
      last_seen: new Date().toISOString(),
    }, { onConflict: 'user_id,session_id' });
    if (error) throw error;
  }

  async stopPresence() {
    if (this.presenceTimer) window.clearInterval(this.presenceTimer);
    this.presenceTimer = null;
    if (!this.user || !this.client) return;
    const { error } = await this.client.from('user_presence')
      .delete()
      .eq('user_id', this.user.id)
      .eq('session_id', this.sessionId);
    if (error) throw error;
  }

  subscribe() {
    this.clearSubscriptions();
    for (const table of ['friend_requests', 'friendships', 'game_invites', 'user_presence']) {
      const channel = this.client.channel(`account-${table}-${this.user.id}-${crypto.randomUUID()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table }, () => {
          this.refreshAll().catch((error) => this.setActionStatus(messageFrom(error), true));
        })
        .subscribe();
      this.channels.push(channel);
    }
  }

  clearSubscriptions() {
    this.channels.forEach((channel) => this.client?.removeChannel(channel));
    this.channels = [];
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
