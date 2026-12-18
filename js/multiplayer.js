export class Multiplayer {
  constructor({ onOpponentState, onOpponentDisconnected, onTurnControl, onTurnOrder, getLocalState }) {
    this.onOpponentState = onOpponentState;
    this.onOpponentDisconnected = onOpponentDisconnected;
    this.onTurnControl = onTurnControl;
    this.onTurnOrder = onTurnOrder;
    this.getLocalState = getLocalState;
    this.peer = null;
    this.connections = new Map();
    this.outgoingConnections = new WeakSet();
    this.openConnections = new WeakSet();
    this.connectionTimeouts = new Map();
    this.connectionTimeoutMs = 15000;
    this.peerWasOpened = false;
    this.remoteStates = new Map();
    this.turnControl = null;
    this.pendingRoomId = new URLSearchParams(location.hash.slice(1)).get('room');

    this.myIdInput = document.getElementById('mp-my-id');
    this.peerIdInput = document.getElementById('mp-peer-id');
    this.nameInput = document.getElementById('mp-player-name');
    this.logEl = document.getElementById('mp-connection-log');
    this.statusDot = document.getElementById('mp-status-dot');
    this.statusText = document.getElementById('mp-status-text');

    this.initPeer();
    this.bindUI();
  }

  log(msg) {
    const div = document.createElement('div');
    div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    this.logEl.prepend(div);
  }

  initPeer() {
    if (!window.Peer) {
      this.log('PeerJS no disponible (sin conexión a internet).');
      return;
    }

    this.peer = new window.Peer();

    this.peer.on('open', (id) => {
      this.myIdInput.value = id;
      this.log(`${this.peerWasOpened ? 'Señalización restablecida' : 'Sala lista'}. Tu ID: ${id}`);
      this.peerWasOpened = true;
      if (!this.hasConnectedOpponent()) {
        this.statusDot?.classList.remove('online');
        this.statusDot?.classList.add('offline');
        if (this.statusText) this.statusText.textContent = 'Offline';
      }
      if (this.pendingRoomId && this.pendingRoomId !== id) {
        this.peerIdInput.value = this.pendingRoomId;
        this.connectToPeer(this.pendingRoomId);
        history.replaceState(null, '', `${location.pathname}${location.search}`);
      }
    });

    this.peer.on('disconnected', () => {
      if (this.statusText) {
        this.statusText.textContent = this.hasConnectedOpponent()
          ? 'Conectado; recuperando señalización'
          : 'Reconectando…';
      }
      this.log('Se perdió la señalización PeerJS; intentando restablecerla.');
      if (!this.peer.destroyed) this.peer.reconnect();
    });

    this.peer.on('connection', (conn) => {
      this.setupConnection(conn);
      this.log(`Conexión entrante de ${conn.peer}.`);
    });

    this.peer.on('error', (err) => {
      this.log(`Error PeerJS: ${err.message}`);
    });
  }

  bindUI() {
    document.getElementById('btn-copy-id').addEventListener('click', async () => {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Portapapeles no disponible');
        await navigator.clipboard.writeText(this.myIdInput.value);
        this.log('ID copiado al portapapeles.');
      } catch {
        this.log(`Copiá este ID manualmente: ${this.myIdInput.value}`);
      }
    });

    document.getElementById('btn-share-invite').addEventListener('click', () => this.shareInvite());

    document.getElementById('btn-connect-peer').addEventListener('click', () => {
      const targetId = this.peerIdInput.value.trim();
      if (targetId) this.connectToPeer(targetId);
    });
  }

  connectToPeer(targetId) {
    if (!this.peer || this.peer.destroyed) {
      this.log('La conexión online todavía no está disponible. Revisá tu conexión a internet.');
      return;
    }
    if (targetId === this.peer.id) {
      this.log('Ese es tu propio ID de sala. Compartilo con la otra persona.');
      return;
    }
    const existing = this.connections.get(targetId);
    if (existing) {
      const pending = this.connectionTimeouts.get(targetId)?.connection === existing;
      if (existing.open || pending) return;
      this.removeConnection(existing);
    }
    const conn = this.peer.connect(targetId, { reliable: true });
    this.outgoingConnections.add(conn);
    this.armConnectionTimeout(conn);
    this.setupConnection(conn);
    this.log(`Conectando a ${targetId}…`);
  }

  async shareInvite() {
    const id = this.myIdInput.value.trim();
    if (!id) {
      this.log('Esperá a que se genere tu ID de sala.');
      return;
    }
    const inviteUrl = new URL(location.href);
    inviteUrl.hash = `room=${encodeURIComponent(id)}`;
    const invite = `Jugamos Magic en Inside Arena. Abrí este enlace para conectarte: ${inviteUrl.href}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Invitación a Inside Arena', text: invite, url: inviteUrl.href });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(invite);
        this.log('Enlace de invitación copiado. Enviáselo a quien quieras.');
      } else {
        this.log(`Copiá y enviá este enlace: ${inviteUrl.href}`);
      }
    } catch (error) {
      if (error.name !== 'AbortError') this.log(`No se pudo abrir el menú para compartir. Copiá este enlace: ${inviteUrl.href}`);
    }
  }

  setupConnection(conn) {
    this.openConnections ||= new WeakSet();
    this.connectionTimeouts ||= new Map();
    const existing = this.connections.get(conn.peer);
    if (existing && existing !== conn) {
      const preferOutgoing = this.peer?.id < conn.peer;
      const existingIsPreferred = this.outgoingConnections.has(existing) === preferOutgoing;
      const newIsPreferred = this.outgoingConnections.has(conn) === preferOutgoing;
      if (existingIsPreferred || !newIsPreferred) {
        this.clearConnectionTimeout(conn.peer, conn);
        conn.close();
        return;
      }
      this.clearConnectionTimeout(conn.peer, existing);
      this.connections.set(conn.peer, conn);
      existing.close();
    } else {
      this.connections.set(conn.peer, conn);
    }
    this.armConnectionTimeout(conn);

    const handleOpen = () => {
      if (this.connections.get(conn.peer) !== conn) return;
      if (this.openConnections.has(conn)) return;
      this.openConnections.add(conn);
      this.clearConnectionTimeout(conn.peer, conn);
      this.statusDot?.classList.remove('offline');
      this.statusDot?.classList.add('online');
      if (this.statusText) this.statusText.textContent = 'Conectado';
      globalThis.document?.getElementById('opponent-bar')?.classList.remove('hidden');
      this.log('¡Conexión establecida!');
      if (this.getLocalState) {
        this.sendState(this.getLocalState(), conn);
        conn.send({ type: 'state-request' });
      }
    };
    conn.on('open', handleOpen);
    if (conn.open) handleOpen();

    conn.on('data', (payload) => {
      if (this.connections.get(conn.peer) !== conn) return;
      if (payload?.type === 'turn-control') {
        this.setTurnControl(payload.data);
        return;
      }
      if (payload?.type === 'state-request' && this.getLocalState) {
        this.sendState(this.getLocalState(), conn);
        this.tryStartGame();
        return;
      }
      if (payload?.type === 'state' && this.onOpponentState) {
        this.remoteStates.set(conn.peer, payload.data);
        this.onOpponentState({ ...payload.data, peerId: conn.peer });
        this.tryStartGame();
      }
    });

    conn.on('close', () => {
      if (this.removeConnection(conn)) this.log('Oponente desconectado.');
    });

    conn.on('error', (error) => {
      this.log(`Error de conexión: ${error.message}`);
      if (this.connections.get(conn.peer) === conn && !conn.open) {
        this.removeConnection(conn);
        conn.close();
      }
    });
  }

  armConnectionTimeout(conn) {
    if (conn.open || this.connectionTimeouts.get(conn.peer)?.connection === conn) return;
    const timer = setTimeout(() => {
      if (this.connections.get(conn.peer) !== conn || conn.open) return;
      this.removeConnection(conn);
      conn.close();
      this.log(`La conexión con ${conn.peer} no respondió. Puedes volver a intentarlo.`);
    }, this.connectionTimeoutMs);
    this.connectionTimeouts.set(conn.peer, { connection: conn, timer });
  }

  clearConnectionTimeout(peerId, conn) {
    const pending = this.connectionTimeouts?.get(peerId);
    if (pending?.connection !== conn) return;
    clearTimeout(pending.timer);
    this.connectionTimeouts.delete(peerId);
  }

  removeConnection(conn) {
    if (this.connections.get(conn.peer) !== conn) return false;
    this.connections.delete(conn.peer);
    this.clearConnectionTimeout(conn.peer, conn);
    const hasConnections = [...this.connections.values()].some((connection) => connection.open);
    this.statusDot?.classList.toggle('online', hasConnections);
    this.statusDot?.classList.toggle('offline', !hasConnections);
    if (this.statusText) this.statusText.textContent = hasConnections ? 'Conectado' : 'Offline';
    if (this.openConnections?.has(conn)) this.onOpponentDisconnected?.(conn.peer);
    this.remoteStates.delete(conn.peer);
    if (!hasConnections && this.turnControl) {
      this.turnControl = null;
      this.onTurnControl?.(null);
    }
    return true;
  }

  sendState(state, targetConnection = null) {
    const payload = {
      type: 'state',
      data: {
        playerId: this.peer?.id,
        name: this.nameInput.value.trim() || 'Oponente',
        ...state,
      },
    };
    const connections = targetConnection
      ? [targetConnection]
      : this.connections.values();
    for (const conn of connections) {
      if (!conn.open) continue;
      try {
        conn.send(payload);
      } catch (error) {
        this.log(`No se pudo enviar el estado público a ${conn.peer}: ${error.message}`);
      }
    }
    this.tryStartGame();
  }

  tryStartGame() {
    if (this.turnControl || !this.peer?.id) return;
    if (!this.getLocalState?.()?.gameStarted) return;
    const participants = [
      this.peer.id,
      ...[...this.connections.values()].filter((connection) => connection.open).map((connection) => connection.peer),
    ];
    if (participants.length < 2) return;
    const remotePlayers = participants.filter((playerId) => playerId !== this.peer.id);
    if (remotePlayers.some((playerId) => !this.remoteStates.get(playerId)?.gameStarted)) return;
    if (this.peer.id !== [...participants].sort()[0]) return;

    const turnOrder = [...participants];
    for (let index = turnOrder.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [turnOrder[index], turnOrder[swapIndex]] = [turnOrder[swapIndex], turnOrder[index]];
    }
    const control = {
      turnOrder,
      activePlayerId: turnOrder[0],
      turnNumber: 1,
    };
    this.setTurnControl(control);
    this.broadcastTurnControl();
  }

  canTakeTurn() {
    const connected = [...this.connections.values()].some((connection) => connection.open);
    if (!connected) return true;
    return this.turnControl?.activePlayerId === this.peer?.id;
  }

  hasConnectedOpponent() {
    return [...this.connections.values()].some((connection) => connection.open);
  }

  advanceTurn() {
    if (!this.turnControl || this.turnControl.activePlayerId !== this.peer?.id) {
      this.log('Espera a que sea tu turno para terminarlo.');
      return false;
    }
    const currentIndex = this.turnControl.turnOrder.indexOf(this.turnControl.activePlayerId);
    const nextIndex = (currentIndex + 1) % this.turnControl.turnOrder.length;
    this.setTurnControl({
      ...this.turnControl,
      activePlayerId: this.turnControl.turnOrder[nextIndex],
      turnNumber: this.turnControl.turnNumber + 1,
    });
    this.broadcastTurnControl();
    return true;
  }

  setTurnControl(control) {
    if (!control || !Array.isArray(control.turnOrder) || !control.activePlayerId) return;
    if (this.turnControl && control.turnNumber <= this.turnControl.turnNumber) return;
    this.turnControl = control;
    this.onTurnControl?.(control);
    if (control.turnNumber === 1) this.onTurnOrder?.(control.turnOrder);
  }

  broadcastTurnControl() {
    const payload = { type: 'turn-control', data: this.turnControl };
    for (const connection of this.connections.values()) {
      if (!connection.open) continue;
      try {
        connection.send(payload);
      } catch (error) {
        this.log(`No se pudo sincronizar el turno con ${connection.peer}: ${error.message}`);
      }
    }
  }
}
