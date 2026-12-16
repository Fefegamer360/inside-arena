export class Multiplayer {
  constructor({ onOpponentState }) {
    this.onOpponentState = onOpponentState;
    this.peer = null;
    this.conn = null;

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
    document.getElementById('btn-copy-id').addEventListener('click', () => {
      navigator.clipboard?.writeText(this.myIdInput.value);
      this.log('ID copiado al portapapeles.');
    });

    document.getElementById('btn-connect-peer').addEventListener('click', () => {
      const targetId = this.peerIdInput.value.trim();
      if (!targetId || !this.peer) return;
      const conn = this.peer.connect(targetId);
      this.setupConnection(conn);
      this.log(`Conectando a ${targetId}...`);
    });
  }

  setupConnection(conn) {
    this.conn = conn;

    conn.on('open', () => {
      this.statusDot.classList.remove('offline');
      this.statusDot.classList.add('online');
      this.statusText.textContent = 'Conectado';
      document.getElementById('opponent-bar').classList.remove('hidden');
      this.log('¡Conexión establecida!');
    });

    conn.on('data', (payload) => {
      if (payload?.type === 'state' && this.onOpponentState) {
        this.onOpponentState(payload.data);
      }
    });

    conn.on('close', () => {
      this.statusDot.classList.remove('online');
      this.statusDot.classList.add('offline');
      this.statusText.textContent = 'Offline';
      this.log('Oponente desconectado.');
    });
  }

  sendState(state) {
    if (this.conn && this.conn.open) {
      this.conn.send({
        type: 'state',
        data: {
          name: this.nameInput.value.trim() || 'Oponente',
          ...state,
        },
      });
    }
  }
}
