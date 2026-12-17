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
      turnNumber: 1,
      phaseIndex: 3,
      phaseName: 'Primera fase principal',
      landPlayed: 0,
      gameStarted: false,
      turnStartedDraw: false,
    };
    this.phases = [
      'Paso de enderezar',
      'Paso de mantenimiento',
      'Paso de robar',
      'Primera fase principal',
      'Fase de combate',
      'Segunda fase principal',
      'Paso final',
      'Paso de limpieza',
    ];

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
      turnNumber: this.state.turnNumber,
      phaseName: this.state.phaseName,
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
        if (key === 'poison' && this.state.counters.poison >= 10) {
          this.log('Pierdes la partida: tienes diez o más contadores de veneno.');
        }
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
    document.getElementById('btn-next-phase')?.addEventListener('click', () => this.nextPhase());
    document.getElementById('btn-end-turn')?.addEventListener('click', () => this.endTurn());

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
    if (this.state.life <= 0) this.log('Acción basada en estado: pierdes la partida con 0 vidas o menos.');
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
    this.state.turnNumber = 1;
    this.state.phaseIndex = 3;
    this.state.phaseName = this.phases[3];
    this.state.landPlayed = 0;
    this.state.gameStarted = false;
    this.state.turnStartedDraw = false;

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
    if (count === 1 && this.state.gameStarted && this.state.phaseIndex !== 2) {
      this.log('No puedes robar fuera del paso de robar.');
      this.emitChange();
      return;
    }
    if (count === 7 && this.state.gameStarted) {
      this.log('La mano inicial solo puede prepararse antes de comenzar la partida.');
      this.emitChange();
      return;
    }
    for (let i = 0; i < count; i++) {
      if (this.state.library.length === 0) {
        this.log('Pierdes la partida: intentaste robar con la biblioteca vacía.');
        break;
      }
      const item = this.state.library.pop();
      this.state.hand.push(item);
    }
    if (count === 7) {
      this.state.gameStarted = true;
      this.state.phaseIndex = 3;
      this.state.phaseName = this.phases[3];
      this.log('Mano inicial preparada: comienzas en la primera fase principal.');
    } else {
      this.state.turnStartedDraw = true;
      this.log('Robaste 1 carta.');
    }
    this.checkStateBasedActions();
    this.emitChange();
  }

  untapAll() {
    if (this.state.phaseIndex !== 0) {
      this.log('Solo puedes enderezar todos tus permanentes en el paso de enderezar.');
      this.emitChange();
      return;
    }
    this.state.battlefield.forEach((c) => (c.tapped = false));
    this.log('Todo enderezado.');
    this.emitChange();
  }

  nextPhase() {
    if (!this.state.gameStarted) {
      this.log('Primero prepara la mano inicial.');
      this.emitChange();
      return;
    }

    if (this.state.phaseIndex === 7) {
      this.endTurn();
      return;
    }

    if (this.state.phaseIndex === 6) {
      this.cleanupTurn();
    }
    if (this.state.phaseIndex === 4) {
      this.resolveCombatDamage();
    }

    this.state.phaseIndex += 1;
    this.state.phaseName = this.phases[this.state.phaseIndex];

    if (this.state.phaseIndex === 0) {
      this.state.battlefield.forEach((c) => {
        c.tapped = false;
        c.attacking = false;
        c.blocking = false;
        c.enteredThisTurn = false;
      });
    } else if (this.state.phaseIndex === 2) {
      this.state.turnStartedDraw = false;
      if (this.state.turnNumber === 1) this.log('El jugador que comienza no roba en su primer turno.');
    } else if (this.state.phaseIndex === 7) {
      this.cleanupTurn();
    }

    this.checkStateBasedActions();
    this.log(`Fase: ${this.state.phaseName}.`);
    this.emitChange();
  }

  endTurn() {
    if (!this.state.gameStarted) return;
    this.state.phaseIndex = 6;
    this.state.phaseName = this.phases[6];
    this.cleanupTurn();
    this.state.turnNumber += 1;
    this.state.phaseIndex = 0;
    this.state.phaseName = this.phases[0];
    this.state.landPlayed = 0;
    this.state.turnStartedDraw = false;
    this.state.battlefield.forEach((c) => {
      c.tapped = false;
      c.attacking = false;
      c.blocking = false;
      c.enteredThisTurn = false;
    });
    this.log(`Terminó el turno ${this.state.turnNumber - 1}. Comienza el turno ${this.state.turnNumber}.`);
    this.emitChange();
  }

  cleanupTurn() {
    if (this.state.hand.length > 7) {
      const discarded = this.state.hand.length - 7;
      const dropped = this.state.hand.splice(7);
      dropped.forEach((item) => this.state.graveyard.push(item));
      this.log(`Limpieza: descartaste ${discarded} carta(s) hasta tener siete.`);
    }
    this.state.battlefield.forEach((c) => {
      c.attacking = false;
      c.blocking = false;
      c.enteredThisTurn = false;
    });
    this.state.battlefield.forEach((c) => {
      c.damageMarked = 0;
    });
  }

  resolveCombatDamage() {
    const attackers = this.state.battlefield.filter((c) => c.attacking);
    const blockers = this.state.battlefield.filter((c) => c.blocking);
    if (!attackers.length) {
      this.log('Fin del combate: no hubo atacantes.');
      return;
    }

    for (const attacker of attackers) {
      const power = this.getCreaturePower(attacker.card);
      if (power <= 0) continue;
      if (blockers.length) {
        const blocker = blockers.shift();
        blocker.damageMarked = (blocker.damageMarked || 0) + power;
        const attackerBlockerPower = this.getCreaturePower(blocker.card);
        attacker.damageMarked = (attacker.damageMarked || 0) + attackerBlockerPower;
        this.log(`${attacker.card.name} hizo ${power} de daño a ${blocker.card.name}, y recibió ${attackerBlockerPower}.`);
      } else {
        this.state.life -= power;
        this.log(`${attacker.card.name} hizo ${power} de daño al jugador defensor.`);
      }
    }
    this.checkStateBasedActions();
  }

  getCreaturePower(card) {
    const power = String(card.power ?? '').trim();
    if (!/^\d+$/.test(power)) return 0;
    return Number(power);
  }

  checkStateBasedActions() {
    if (this.state.life <= 0) this.log('Acción basada en estado: pierdes con 0 vidas o menos.');
    if (this.state.counters.poison >= 10) this.log('Acción basada en estado: pierdes con diez contadores de veneno.');

    for (let i = this.state.battlefield.length - 1; i >= 0; i -= 1) {
      const bfCard = this.state.battlefield[i];
      const typeLine = (bfCard.card.type_line || '').toLower();
      if (!typeLine.includes('creature')) continue;
      const toughness = this.getCreatureToughness(bfCard.card);
      const lethalMarkedDamage = toughness !== null && (bfCard.damageMarked || 0) >= toughness;
      if ((toughness !== null && toughness <= 0) || lethalMarkedDamage) {
        this.state.battlefield.splice(i, 1);
        this.state.graveyard.push({ uid: bfCard.uid, card: bfCard.card });
        this.log(`${bfCard.card.name} fue al cementerio por resistencia 0 o menos.`);
      }
    }
  }

  getCreatureToughness(card) {
    if (!card.power && !card.toughness) return null;
    const toughness = String(card.toughness ?? '').trim();
    if (!/^\d+$/.test(toughness)) return null;
    return Number(toughness);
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
      enteredThisTurn: true,
      attacking: false,
      blocking: false,
      damageMarked: 0,
    });
    this.log(`Entró al campo: ${card.name}`);
    this.checkStateBasedActions();
    this.emitChange();
  }

  playFromHand(uid) {
    const idx = this.state.hand.findIndex((c) => c.uid === uid);
    if (idx === -1) return;
    const typeLine = (this.state.hand[idx].card.type_line || '').toLowerCase();
    const isLand = typeLine.includes('land');
    const isInstant = typeLine.includes('instant');
    const isSorcery = typeLine.includes('sorcery');
    const isMainPhase = this.state.phaseIndex === 3 || this.state.phaseIndex === 5;
    if (!this.state.gameStarted) {
      this.log('Prepara primero la mano inicial con el mazo.');
      return;
    }
    if (isLand) {
      if (!isMainPhase) {
        this.log('Las tierras solo pueden jugarse durante una fase principal.');
        return;
      }
      if (this.state.landPlayed >= 1) {
        this.log('Ya jugaste tu única tierra permitida este turno.');
        return;
      }
    } else if (isInstant) {
      // Instants may be cast whenever the player has priority.
    } else if (isSorcery || typeLine.includes('creature') || typeLine.includes('artifact') ||
      typeLine.includes('enchantment') || typeLine.includes('planeswalker') || typeLine.includes('battle')) {
      if (!isMainPhase) {
        this.log('Los permanentes y conjuros solo pueden lanzarse en una fase principal.');
        return;
      }
    }
    const [item] = this.state.hand.splice(idx, 1);
    if (isLand) this.state.landPlayed += 1;
    this.addCardToBattlefield(item.card);
    this.log(`${isLand ? 'Jugaste la tierra' : 'Lanzaste'} ${item.card.name}.`);
  }

  handleContextAction(action) {
    const idx = this.state.battlefield.findIndex((c) => c.uid === this.contextTargetUid);
    if (idx === -1) return;
    const bfCard = this.state.battlefield[idx];

    switch (action) {
      case 'tap':
        if (bfCard.attacking || bfCard.blocking) {
          this.log('No puedes girar o enderezar una criatura mientras participa en combate.');
          break;
        }
        bfCard.tapped = !bfCard.tapped;
        break;
      case 'flip':
        bfCard.flipped = !bfCard.flipped;
        break;
      case 'attack':
        this.toggleAttack(bfCard);
        break;
      case 'block':
        this.toggleBlock(bfCard);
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

  toggleAttack(bfCard) {
    if (this.state.phaseIndex !== 4) {
      this.log('Solo puedes declarar atacantes durante la fase de combate.');
      return;
    }
    if (bfCard.attacking) {
      bfCard.attacking = false;
      bfCard.tapped = false;
      this.log(`${bfCard.card.name} dejó de atacar.`);
      return;
    }
    const typeLine = (bfCard.card.type_line || '').toLowerCase();
    const oracle = (bfCard.card.oracle_text || '').toLowerCase();
    if (!typeLine.includes('creature')) {
      this.log('Solo las criaturas pueden atacar.');
      return;
    }
    if (bfCard.tapped) {
      this.log('Una criatura girada no puede atacar.');
      return;
    }
    if (bfCard.enteredThisTurn && !oracle.includes('prisa') && !oracle.includes('hast')) {
      this.log('Esta criatura sufrió enfermedad de invocación y no puede atacar este turno.');
      return;
    }
    if (oracle.includes('defensor')) {
      this.log('Una criatura con defensor no puede atacar.');
      return;
    }
    bfCard.attacking = true;
    bfCard.blocking = false;
    bfCard.tapped = !oracle.includes('vigilancia') && !oracle.includes('vigilance');
    this.log(`${bfCard.card.name} fue declarado atacante.`);
  }

  toggleBlock(bfCard) {
    if (this.state.phaseIndex !== 4) {
      this.log('Solo puedes declarar bloqueadoras durante la fase de combate.');
      return;
    }
    const typeLine = (bfCard.card.type_line || '').toLowerCase();
    if (!typeLine.includes('creature')) {
      this.log('Solo las criaturas pueden bloquear.');
      return;
    }
    if (bfCard.tapped) {
      this.log('Una criatura girada no puede bloquear.');
      return;
    }
    bfCard.blocking = !bfCard.blocking;
    bfCard.attacking = false;
    this.log(bfCard.blocking
      ? `${bfCard.card.name} fue declarada bloqueadora.`
      : `${bfCard.card.name} dejó de bloquear.`);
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
    const turnNumberEl = document.getElementById('turn-number');
    const phaseNameEl = document.getElementById('phase-name');
    if (turnNumberEl) turnNumberEl.textContent = this.state.turnNumber;
    if (phaseNameEl) phaseNameEl.textContent = this.state.phaseName;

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
      div.className = `bf-card ${bfCard.tapped ? 'tapped' : ''} ${bfCard.attacking ? 'attacking' : ''} ${bfCard.blocking ? 'blocking' : ''}`;
      div.style.left = `${bfCard.x}px`;
      div.style.top = `${bfCard.y}px`;
      const imgSrc = bfCard.flipped ? bfCard.card.backImage : bfCard.card.image;
      div.innerHTML = `
        <img src="${imgSrc}" alt="${bfCard.card.name}" />
        ${bfCard.counters > 0 ? `<span class="counter-badge">+${bfCard.counters}/+${bfCard.counters}</span>` : ''}
      `;

      div.addEventListener('mouseenter', () => this.onInspectCard?.(bfCard.card));
      div.addEventListener('dblclick', () => {
        if (bfCard.attacking || bfCard.blocking) {
          this.log('Quita primero la criatura del combate desde el menú contextual.');
          this.emitChange();
          return;
        }
        if (this.state.phaseIndex === 0) {
          bfCard.tapped = !bfCard.tapped;
        } else {
          this.log('Girar manualmente solo está permitido con el turno en el paso de enderezar.');
          this.emitChange();
          return;
        }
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
