export class Tabletop {
  constructor({ onStateChange, onInspectCard }) {
    this.onStateChange = onStateChange;
    this.onInspectCard = onInspectCard;

    this.state = {
      life: 40,
      counters: { poison: 0, energy: 0, tax: 0 },
      library: [],
      hand: [],
      battlefield: [], // { uid, card, x, y, tapped, flipped, counters }
      graveyard: [],
      exile: [],
      command: [],
    };

    this.contextTargetUid = null;
    this.bindUI();
    this.render();
  }

  log(msg) {
    const logEl = document.getElementById('game-log');
    const entry = document.createElement('div');
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    entry.textContent = `[${time}] ${msg}`;
    logEl.prepend(entry);
  }

  emitChange() {
    this.render();
    if (this.onStateChange) this.onStateChange(this.getPublicState());
  }

  getPublicState() {
    return {
      life: this.state.life,
      counters: this.state.counters,
      handCount: this.state.hand.length,
      libraryCount: this.state.library.length,
      battlefield: this.state.battlefield,
    };
  }

  bindUI() {
    // Life buttons
    document.getElementById('life-minus-5').addEventListener('click', () => this.changeLife(-5));
    document.getElementById('life-minus-1').addEventListener('click', () => this.changeLife(-1));
    document.getElementById('life-plus-1').addEventListener('click', () => this.changeLife(1));
    document.getElementById('life-plus-5').addEventListener('click', () => this.changeLife(5));

    // Mini counters
    document.querySelectorAll('[data-counter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.counter;
        const delta = Number(btn.dataset.delta);
        this.state.counters[key] = Math.max(0, this.state.counters[key] + delta);
        this.emitChange();
      });
    });

    // Deck actions
    document.getElementById('btn-shuffle-library').addEventListener('click', () => this.shuffleLibrary());
    document.getElementById('btn-draw-card').addEventListener('click', () => this.drawCards(1));
    document.getElementById('btn-draw-7').addEventListener('click', () => this.drawCards(7));
    document.getElementById('mobile-deck-draw')?.addEventListener('click', () => this.drawCards(1));
    document.getElementById('btn-untap-all').addEventListener('click', () => this.untapAll());
    document.getElementById('btn-create-token').addEventListener('click', () => this.createToken());

    // Zone modals
    document.getElementById('zone-graveyard-btn').addEventListener('click', () => this.openZoneModal('Cementerio', 'graveyard'));
    document.getElementById('zone-exile-btn').addEventListener('click', () => this.openZoneModal('Exilio', 'exile'));
    document.getElementById('zone-command-btn').addEventListener('click', () => this.openZoneModal('Zona de Comandante', 'command'));
    document.getElementById('zone-library-btn').addEventListener('click', () => this.openZoneModal('Mazo (Biblioteca)', 'library'));

    // Context menu actions
    const menu = document.getElementById('card-context-menu');
    document.addEventListener('click', () => menu.classList.add('hidden'));
    menu.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleContextAction(btn.dataset.action);
        menu.classList.add('hidden');
      });
    });
  }

  changeLife(delta) {
    this.state.life += delta;
    this.log(`Vida ${delta > 0 ? '+' : ''}${delta} → ${this.state.life}`);
    this.emitChange();
  }

  loadDeck(deck) {
    if (!deck) return;
    this.state.library = [];
    this.state.hand = [];
    this.state.battlefield = [];
    this.state.graveyard = [];
    this.state.exile = [];
    this.state.command = [];

    deck.cards.forEach((entry) => {
      for (let i = 0; i < entry.qty; i++) {
        this.state.library.push({
          uid: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          card: entry.card,
        });
      }
    });
    this.shuffleLibrary(false);
    this.log(`Mazo "${deck.name}" cargado (${this.state.library.length} cartas).`);
    this.emitChange();
  }

  shuffleLibrary(emit = true) {
    const arr = this.state.library;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    this.log('Mazo mezclado.');
    if (emit) this.emitChange();
  }

  drawCards(count = 1) {
    for (let i = 0; i < count; i++) {
      if (this.state.library.length === 0) break;
      const item = this.state.library.pop();
      this.state.hand.push(item);
    }
    this.log(`Robaste ${count} carta(s).`);
    this.emitChange();
  }

  untapAll() {
    this.state.battlefield.forEach((c) => (c.tapped = false));
    this.log('Todo enderezado.');
    this.emitChange();
  }

  createToken() {
    const name = prompt('Nombre del Token (ej: Soldier 1/1):', 'Token 1/1');
    if (!name) return;
    this.addCardToBattlefield({
      id: 'token-' + Date.now(),
      name,
      type_line: 'Token Creature',
      oracle_text: 'Token generado en mesa.',
      image: 'https://cards.scryfall.io/normal/front/b/2/b2c6aa39-2d2a-459c-a555-fb48ba993373.jpg',
      backImage: 'https://upload.wikimedia.org/wikipedia/en/a/aa/Magic_the_gathering-card_back.jpg',
    });
  }

  addCardToBattlefield(card, x = 60 + Math.random() * 180, y = 60 + Math.random() * 120) {
    this.state.battlefield.push({
      uid: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      card,
      x,
      y,
      tapped: false,
      flipped: false,
      counters: 0,
    });
    this.log(`Entró al campo: ${card.name}`);
    this.emitChange();
  }

  playFromHand(uid) {
    const idx = this.state.hand.findIndex((c) => c.uid === uid);
    if (idx === -1) return;
    const [item] = this.state.hand.splice(idx, 1);
    this.addCardToBattlefield(item.card);
  }

  handleContextAction(action) {
    const idx = this.state.battlefield.findIndex((c) => c.uid === this.contextTargetUid);
    if (idx === -1) return;
    const bfCard = this.state.battlefield[idx];

    switch (action) {
      case 'tap':
        bfCard.tapped = !bfCard.tapped;
        break;
      case 'flip':
        bfCard.flipped = !bfCard.flipped;
        break;
      case 'counter-plus':
        bfCard.counters += 1;
        break;
      case 'counter-minus':
        bfCard.counters = Math.max(0, bfCard.counters - 1);
        break;
      case 'to-hand':
        this.state.battlefield.splice(idx, 1);
        this.state.hand.push({ uid: bfCard.uid, card: bfCard.card });
        break;
      case 'to-graveyard':
        this.state.battlefield.splice(idx, 1);
        this.state.graveyard.push({ uid: bfCard.uid, card: bfCard.card });
        break;
      case 'to-exile':
        this.state.battlefield.splice(idx, 1);
        this.state.exile.push({ uid: bfCard.uid, card: bfCard.card });
        break;
      case 'to-library-top':
        this.state.battlefield.splice(idx, 1);
        this.state.library.push({ uid: bfCard.uid, card: bfCard.card });
        break;
    }
    this.emitChange();
  }

  openZoneModal(titleText, zoneKey) {
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');

    title.textContent = `${titleText} (${this.state[zoneKey].length})`;
    body.innerHTML = '';

    const items = [...this.state[zoneKey]].reverse();
    if (!items.length) {
      body.innerHTML = '<p class="muted">Esta zona está vacía.</p>';
    } else {
      const grid = document.createElement('div');
      grid.style.display = 'grid';
      grid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(120px, 1fr))';
      grid.style.gap = '0.5rem';

      items.forEach((item) => {
        const cardEl = document.createElement('div');
        cardEl.className = 'sf-card';
        cardEl.innerHTML = `
          <img src="${item.card.image}" alt="${item.card.name}" />
          <button class="btn-sm primary">Al Campo</button>
        `;
        cardEl.querySelector('button').addEventListener('click', () => {
          const idx = this.state[zoneKey].findIndex((c) => c.uid === item.uid);
          if (idx !== -1) this.state[zoneKey].splice(idx, 1);
          this.addCardToBattlefield(item.card);
          overlay.classList.add('hidden');
        });
        grid.appendChild(cardEl);
      });
      body.appendChild(grid);
    }
    overlay.classList.remove('hidden');
  }

  render() {
    document.getElementById('player-life').textContent = this.state.life;
    document.getElementById('counter-poison').textContent = this.state.counters.poison;
    document.getElementById('counter-energy').textContent = this.state.counters.energy;
    document.getElementById('counter-tax').textContent = this.state.counters.tax;

    document.getElementById('count-library').textContent = this.state.library.length;
    const mobileLibraryCount = document.getElementById('mobile-count-library');
    if (mobileLibraryCount) mobileLibraryCount.textContent = this.state.library.length;
    document.getElementById('count-graveyard').textContent = this.state.graveyard.length;
    document.getElementById('count-exile').textContent = this.state.exile.length;
    document.getElementById('count-command').textContent = this.state.command.length;
    document.getElementById('count-hand').textContent = this.state.hand.length;

    // Render Hand
    const handEl = document.getElementById('player-hand');
    handEl.innerHTML = '';
    this.state.hand.forEach((item) => {
      const div = document.createElement('div');
      div.className = 'hand-card';
      div.innerHTML = `<img src="${item.card.image}" alt="${item.card.name}" />`;
      div.addEventListener('mouseenter', () => this.onInspectCard?.(item.card));
      div.addEventListener('click', () => this.playFromHand(item.uid));
      handEl.appendChild(div);
    });

    // Render Battlefield
    const bfEl = document.getElementById('battlefield');
    bfEl.querySelectorAll('.bf-card').forEach((n) => n.remove());

    this.state.battlefield.forEach((bfCard) => {
      const div = document.createElement('div');
      div.className = `bf-card ${bfCard.tapped ? 'tapped' : ''}`;
      div.style.left = `${bfCard.x}px`;
      div.style.top = `${bfCard.y}px`;
      const imgSrc = bfCard.flipped ? bfCard.card.backImage : bfCard.card.image;
      div.innerHTML = `
        <img src="${imgSrc}" alt="${bfCard.card.name}" />
        ${bfCard.counters > 0 ? `<span class="counter-badge">+${bfCard.counters}/+${bfCard.counters}</span>` : ''}
      `;

      div.addEventListener('mouseenter', () => this.onInspectCard?.(bfCard.card));
      div.addEventListener('dblclick', () => {
        bfCard.tapped = !bfCard.tapped;
        this.emitChange();
      });

      div.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.contextTargetUid = bfCard.uid;
        const menu = document.getElementById('card-context-menu');
        menu.style.left = `${e.clientX}px`;
        menu.style.top = `${e.clientY}px`;
        menu.classList.remove('hidden');
      });

      // Drag & Drop
      div.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        const startX = e.clientX - bfCard.x;
        const startY = e.clientY - bfCard.y;

        const onMove = (ev) => {
          bfCard.x = Math.max(0, ev.clientX - startX);
          bfCard.y = Math.max(0, ev.clientY - startY);
          div.style.left = `${bfCard.x}px`;
          div.style.top = `${bfCard.y}px`;
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          this.emitChange();
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      bfEl.appendChild(div);
    });
  }
}
