export class Multiplayer {
  constructor({ onOpponentState, onOpponentDisconnected, getLocalState }) {
    this.onOpponentState = onOpponentState;
    this.onOpponentDisconnected = onOpponentDisconnected;
    this.getLocalState = getLocalState;
    this.peer = null;
    this.connections = new Map();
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
      this.log(`Sala lista. Tu ID: ${id}`);
      if (this.pendingRoomId && this.pendingRoomId !== id) {
        this.peerIdInput.value = this.pendingRoomId;
        this.connectToPeer(this.pendingRoomId);
        history.replaceState(null, '', `${location.pathname}${location.search}`);
      }
    });

    this.peer.on('connection', (conn) => {
      this.setupConnection(conn);
      this.log(`Oponente conectado: ${conn.peer}`);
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
    if (this.connections.has(targetId)) return;
    const conn = this.peer.connect(targetId, { reliable: true });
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
    const existing = this.connections.get(conn.peer);
    if (existing && existing !== conn) {
      conn.close();
      return;
    }
    this.connections.set(conn.peer, conn);

    conn.on('open', () => {
      this.statusDot.classList.remove('offline');
      this.statusDot.classList.add('online');
      this.statusText.textContent = 'Conectado';
      document.getElementById('opponent-bar').classList.remove('hidden');
      this.log('¡Conexión establecida!');
      if (this.getLocalState) {
        this.sendState(this.getLocalState(), conn);
        conn.send({ type: 'state-request' });
      }
    });

    conn.on('data', (payload) => {
      if (payload?.type === 'state-request' && this.getLocalState) {
        this.sendState(this.getLocalState(), conn);
        return;
      }
      if (payload?.type === 'state' && this.onOpponentState) {
        this.onOpponentState({ ...payload.data, peerId: conn.peer });
      }
    });

    conn.on('close', () => {
      if (this.connections.get(conn.peer) === conn) this.connections.delete(conn.peer);
      const hasConnections = [...this.connections.values()].some((connection) => connection.open);
      this.statusDot.classList.toggle('online', hasConnections);
      this.statusDot.classList.toggle('offline', !hasConnections);
      this.statusText.textContent = hasConnections ? 'Conectado' : 'Offline';
      this.onOpponentDisconnected?.(conn.peer);
      this.log('Oponente desconectado.');
    });

    conn.on('error', (error) => this.log(`Error de conexión: ${error.message}`));
  }

  sendState(state, targetConnection = null) {
    const payload = {
      type: 'state',
      data: {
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
  }
}
