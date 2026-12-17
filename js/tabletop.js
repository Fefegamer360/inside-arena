export class Tabletop {
  constructor({ onStateChange, onInspectCard }) {
    this.onStateChange = onStateChange;
    this.onInspectCard = onInspectCard;

    this.state = {
      life: 40,
      counters: { poison: 0, energy: 0, tax: 0 },
      manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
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
      openingHandReady: false,
      mulliganCount: 0,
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
    this.manaColors = ['W', 'U', 'B', 'R', 'G', 'C'];

    this.contextTargetUid = null;
    this.bindUI();
    this.render();
  }

  clearManaPool() {
    this.manaColors.forEach((color) => {
      this.state.manaPool[color] = 0;
    });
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
    const publicZone = (cards) => cards.map(({ uid, card }) => ({ uid, card }));
    return {
      life: this.state.life,
      counters: this.state.counters,
      manaPool: this.state.manaPool,
      handCount: this.state.hand.length,
      libraryCount: this.state.library.length,
      battlefield: this.state.battlefield.map((permanent) => ({
        ...permanent,
        card: permanent.flipped
          ? {
            name: 'Carta boca abajo',
            image: permanent.card.backImage || '',
            backImage: permanent.card.backImage || '',
            type_line: 'Carta boca abajo',
          }
          : permanent.card,
      })),
      graveyard: publicZone(this.state.graveyard),
      exile: publicZone(this.state.exile),
      command: publicZone(this.state.command),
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
    document.getElementById('btn-mulligan').addEventListener('click', () => this.mulligan());
    document.getElementById('btn-keep-opening-hand').addEventListener('click', () => this.keepOpeningHand());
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
    const battlefield = document.getElementById('battlefield');
    battlefield.addEventListener('dragover', (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      battlefield.classList.add('drop-target');
    });
    battlefield.addEventListener('dragleave', (event) => {
      if (!battlefield.contains(event.relatedTarget)) battlefield.classList.remove('drop-target');
    });
    battlefield.addEventListener('drop', (event) => {
      event.preventDefault();
      battlefield.classList.remove('drop-target');
      const uid = event.dataTransfer.getData('text/card-uid');
      if (!uid) return;
      const bounds = battlefield.getBoundingClientRect();
      this.playFromHand(uid, {
        x: event.clientX - bounds.left - 47,
        y: event.clientY - bounds.top - 66,
      });
    });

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

  isLand(card) {
    const typeLine = (card.type_line || '').toLocaleLowerCase();
    const name = [card.name, card.printed_name]
      .filter(Boolean)
      .join(' ')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase();
    return typeLine.includes('land') || typeLine.includes('tierra') ||
      /\b(island|isla|swamp|pantano|mountain|montana|forest|bosque|plains|planicie|llanura)\b/.test(name);
  }

  getLandManaColor(card) {
    if (!this.isLand(card)) return null;
    const normalized = [card.name, card.printed_name, card.type_line]
      .filter(Boolean)
      .join(' ')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase();
    const landTypes = [
      { color: 'W', names: ['plains', 'planicie', 'llanura'] },
      { color: 'U', names: ['island', 'isla'] },
      { color: 'B', names: ['swamp', 'pantano'] },
      { color: 'R', names: ['mountain', 'montana'] },
      { color: 'G', names: ['forest', 'bosque'] },
    ];
    const match = landTypes.find(({ names }) => names.some((name) => new RegExp(`(?:^|[^a-z])${name}(?:$|[^a-z])`).test(normalized)));
    if (match) return match.color;
    if (/(?:^|[^a-z])(?:wastes|yermos?)(?:$|[^a-z])/.test(normalized)) return 'C';
    return null;
  }

  tapLandForMana(bfCard) {
    if (!this.isLand(bfCard.card)) return false;
    if (bfCard.tapped) {
      this.log(`${bfCard.card.name} ya está girada y no puede producir maná.`);
      return false;
    }
    const color = this.getLandManaColor(bfCard.card);
    if (!color) {
      this.log(`No pude determinar qué maná produce ${bfCard.card.name}.`);
      return false;
    }
    bfCard.tapped = true;
    this.state.manaPool[color] += 1;
    this.log(`${bfCard.card.name} se giró y agregó {${color}} a tu reserva.`);
    this.emitChange();
    return true;
  }

  getManaPaymentPlan(card) {
    const cost = card.mana_cost || '';
    const symbols = [...cost.matchAll(/\{([^}]+)\}/g)].map((match) => match[1].toUpperCase());
    const available = [];
    for (const color of this.manaColors) {
      for (let count = 0; count < this.state.manaPool[color]; count += 1) {
        available.push({ color, landUid: null });
      }
    }
    for (const permanent of this.state.battlefield) {
      const color = this.getLandManaColor(permanent.card);
      if (color && !permanent.tapped) available.push({ color, landUid: permanent.uid });
    }

    const requirements = [];
    let generic = 0;
    for (const symbol of symbols) {
      if (/^\d+$/.test(symbol)) {
        generic += Number(symbol);
      } else if (symbol === 'X') {
        continue;
      } else if (/^[WUBRGC]$/.test(symbol)) {
        requirements.push([{ color: symbol }]);
      } else if (symbol.includes('/')) {
        const options = symbol.split('/').flatMap((part) => {
          if (/^\d+$/.test(part)) return [{ generic: Number(part) }];
          if (/^[WUBRGC]$/.test(part)) return [{ color: part }];
          return [];
        });
        if (!options.length) return null;
        requirements.push(options);
      } else if (symbol === 'S') {
        generic += 1;
      } else {
        return null;
      }
    }

    requirements.sort((left, right) => left.length - right.length);
    const chooseGeneric = (start, remaining, used, chosen, continueWith) => {
      if (remaining === 0) return continueWith(used, chosen);
      for (let index = start; index < available.length; index += 1) {
        if (used.has(index)) continue;
        const nextUsed = new Set(used);
        nextUsed.add(index);
        const result = chooseGeneric(index + 1, remaining - 1, nextUsed, [...chosen, index], continueWith);
        if (result) return result;
      }
      return null;
    };
    const chooseRequirements = (position, genericNeeded, used, selected) => {
      if (position === requirements.length) {
        return chooseGeneric(0, genericNeeded, used, [], (nextUsed, indices) => [...selected, ...indices]);
      }
      for (const option of requirements[position]) {
        if (option.color) {
          const index = available.findIndex((unit, i) => !used.has(i) && unit.color === option.color);
          if (index === -1) continue;
          const nextUsed = new Set(used);
          nextUsed.add(index);
          const result = chooseRequirements(position + 1, genericNeeded, nextUsed, [...selected, index]);
          if (result) return result;
        } else {
          const result = chooseGeneric(0, option.generic, used, [], (nextUsed, indices) =>
            chooseRequirements(position + 1, genericNeeded, nextUsed, [...selected, ...indices]));
          if (result) return result;
        }
      }
      return null;
    };
    const selected = chooseRequirements(0, generic, new Set(), []);
    return selected ? selected.map((index) => available[index]) : null;
  }

  payManaCost(card) {
    if (this.isLand(card)) return true;
    const plan = this.getManaPaymentPlan(card);
    if (!plan) {
      this.log(`No tienes maná suficiente para lanzar ${card.name} (${card.mana_cost || 'coste desconocido'}).`);
      return false;
    }
    const landsToTap = new Set(plan.map((unit) => unit.landUid).filter(Boolean));
    for (const permanent of this.state.battlefield) {
      if (!landsToTap.has(permanent.uid)) continue;
      permanent.tapped = true;
      this.state.manaPool[this.getLandManaColor(permanent.card)] += 1;
    }
    for (const unit of plan) this.state.manaPool[unit.color] -= 1;
    return true;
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
    this.state.openingHandReady = false;
    this.state.mulliganCount = 0;
    this.state.turnStartedDraw = false;
    this.clearManaPool();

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
    if (count === 1) {
      if (!this.state.gameStarted || this.state.phaseIndex !== 2) {
        this.log('No puedes robar fuera de tu paso de robar.');
        this.emitChange();
        return;
      }
      if (this.state.turnStartedDraw) {
        this.log('Ya robaste la carta de este turno.');
        this.emitChange();
        return;
      }
      if (this.state.turnNumber === 1) {
        this.state.turnStartedDraw = true;
        this.log('El jugador que comienza no roba en su primer turno.');
        this.emitChange();
        return;
      }
    }
    if (count === 7 && (this.state.gameStarted || this.state.openingHandReady)) {
      this.log('Ya repartiste la mano inicial. Consérvala o haz Mulligan.');
      this.emitChange();
      return;
    }
    if (count === 7 && this.state.library.length < 7) {
      this.log('Necesitas al menos siete cartas en la biblioteca para repartir la mano inicial.');
      this.emitChange();
      return;
    }
    if (count === 1) this.state.turnStartedDraw = true;
    for (let i = 0; i < count; i++) {
      if (this.state.library.length === 0) {
        this.log('Pierdes la partida: intentaste robar con la biblioteca vacía.');
        break;
      }
      const item = this.state.library.pop();
      this.state.hand.push(item);
    }
    if (count === 7) {
      this.state.openingHandReady = true;
      this.state.phaseIndex = 3;
      this.state.phaseName = this.phases[3];
      this.log(`Robaste tu mano inicial de ${this.state.hand.length} cartas. Consérvala o haz Mulligan.`);
    } else {
      this.log('Robaste 1 carta.');
    }
    this.checkStateBasedActions();
    this.emitChange();
  }

  mulligan() {
    if (this.state.gameStarted || !this.state.openingHandReady || this.state.hand.length === 0) {
      this.log('Solo puedes hacer Mulligan con una mano inicial antes de comenzar.');
      this.emitChange();
      return;
    }

    const nextHandSize = this.state.hand.length - 1;
    this.state.library.push(...this.state.hand);
    this.state.hand = [];
    this.shuffleLibrary(false);
    for (let i = 0; i < nextHandSize; i += 1) {
      if (!this.state.library.length) break;
      this.state.hand.push(this.state.library.pop());
    }
    this.state.mulliganCount += 1;
    this.log(`Mulligan ${this.state.mulliganCount}: barajaste tu mano y robaste ${this.state.hand.length} cartas.`);
    this.emitChange();
  }

  keepOpeningHand() {
    if (this.state.gameStarted || !this.state.openingHandReady) {
      this.log('Primero reparte tu mano inicial.');
      this.emitChange();
      return;
    }
    this.state.openingHandReady = false;
    this.state.gameStarted = true;
    this.state.phaseIndex = 3;
    this.state.phaseName = this.phases[3];
    this.log(`Conservaste una mano de ${this.state.hand.length} cartas. Comienza la partida.`);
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
      this.log(this.state.openingHandReady
        ? 'Conserva tu mano inicial antes de comenzar.'
        : 'Primero reparte tu mano inicial.');
      this.emitChange();
      return;
    }

    if (this.state.phaseIndex === 7) {
      this.endTurn();
      return;
    }

    if (this.state.phaseIndex === 2 && !this.state.turnStartedDraw) {
      this.log('Debes resolver tu paso de robar antes de avanzar.');
      this.emitChange();
      return;
    }
    if (this.state.phaseIndex === 4) {
      this.resolveCombatDamage();
    }
    this.clearManaPool();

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
      if (this.state.turnNumber === 1) {
        this.state.turnStartedDraw = true;
        this.log('El jugador que comienza no roba en su primer turno.');
      }
    } else if (this.state.phaseIndex === 7) {
      this.cleanupTurn();
    }

    this.checkStateBasedActions();
    this.log(`Fase: ${this.state.phaseName}.`);
    this.emitChange();
  }

  endTurn() {
    if (!this.state.gameStarted) return;
    if (this.state.phaseIndex !== 7) {
      this.log('Debes avanzar hasta el paso de limpieza antes de terminar el turno.');
      this.emitChange();
      return;
    }
    this.state.turnNumber += 1;
    this.state.phaseIndex = 0;
    this.state.phaseName = this.phases[0];
    this.state.landPlayed = 0;
    this.state.turnStartedDraw = false;
    this.clearManaPool();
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
      const typeLine = (bfCard.card.type_line || '').toLowerCase();
      if (!typeLine.includes('creature') && !typeLine.includes('criatura')) continue;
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
    const battlefield = document.getElementById('battlefield');
    const cardWidth = window.innerWidth <= 768 ? 76 : 95;
    const cardHeight = window.innerWidth <= 768 ? 107 : 132;
    x = Math.max(0, Math.min(x, Math.max(0, battlefield.clientWidth - cardWidth)));
    y = Math.max(0, Math.min(y, Math.max(0, battlefield.clientHeight - cardHeight)));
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

  playFromHand(uid, position = null) {
    const idx = this.state.hand.findIndex((c) => c.uid === uid);
    if (idx === -1) return;
    const typeLine = (this.state.hand[idx].card.type_line || '').toLowerCase();
    const isLand = this.isLand(this.state.hand[idx].card);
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
    const card = this.state.hand[idx].card;
    if (!isLand && !this.payManaCost(card)) {
      this.emitChange();
      return;
    }
    const [item] = this.state.hand.splice(idx, 1);
    if (isLand) this.state.landPlayed += 1;
    this.addCardToBattlefield(item.card, position?.x, position?.y);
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
        if (this.isLand(bfCard.card)) {
          this.tapLandForMana(bfCard);
          return;
        }
        if (this.state.phaseIndex !== 0) {
          this.log('Solo puedes enderezar permanentes durante el paso de enderezar.');
          break;
        }
        bfCard.tapped = false;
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
    const canDrawForTurn = this.state.gameStarted &&
      this.state.phaseIndex === 2 &&
      !this.state.turnStartedDraw &&
      this.state.turnNumber !== 1;
    const drawButton = document.getElementById('btn-draw-card');
    const mobileDrawButton = document.getElementById('mobile-deck-draw');
    const drawButtonTitle = this.state.turnNumber === 1 && this.state.phaseIndex === 2
      ? 'El jugador inicial no roba durante su primer turno.'
      : 'Solo puedes robar una vez durante tu paso de robar.';
    if (drawButton) {
      drawButton.disabled = !canDrawForTurn;
      drawButton.title = drawButtonTitle;
    }
    if (mobileDrawButton) {
      mobileDrawButton.disabled = !canDrawForTurn;
      mobileDrawButton.title = drawButtonTitle;
    }
    const initialHandButton = document.getElementById('btn-draw-7');
    const mulliganButton = document.getElementById('btn-mulligan');
    const keepHandButton = document.getElementById('btn-keep-opening-hand');
    const openingHandStatus = document.getElementById('opening-hand-status');
    const openingHandAvailable = this.state.openingHandReady && !this.state.gameStarted;
    if (initialHandButton) initialHandButton.disabled = this.state.gameStarted || openingHandAvailable;
    if (mulliganButton) {
      mulliganButton.disabled = !openingHandAvailable || this.state.hand.length === 0;
      mulliganButton.textContent = this.state.hand.length
        ? `🔄 Mulligan (${this.state.hand.length - 1})`
        : '🔄 Mulligan';
    }
    if (keepHandButton) keepHandButton.disabled = !openingHandAvailable;
    if (openingHandStatus) {
      openingHandStatus.textContent = openingHandAvailable
        ? `Mano inicial: ${this.state.hand.length} cartas. Puedes conservarla o hacer Mulligan para robar ${Math.max(0, this.state.hand.length - 1)}.`
        : this.state.gameStarted
          ? 'Partida en curso.'
          : 'Reparte tu mano inicial de siete cartas.';
    }
    const nextPhaseButton = document.getElementById('btn-next-phase');
    if (nextPhaseButton) nextPhaseButton.disabled = !this.state.gameStarted;
    const endTurnButton = document.getElementById('btn-end-turn');
    if (endTurnButton) endTurnButton.disabled = !this.state.gameStarted || this.state.phaseIndex !== 7;

    document.getElementById('player-life').textContent = this.state.life;
    document.getElementById('counter-poison').textContent = this.state.counters.poison;
    document.getElementById('counter-energy').textContent = this.state.counters.energy;
    document.getElementById('counter-tax').textContent = this.state.counters.tax;
    this.manaColors.forEach((color) => {
      const value = document.querySelector(`[data-mana="${color}"] strong`);
      if (value) {
        value.textContent = this.state.manaPool[color];
        value.parentElement.setAttribute(
          'aria-label',
          `Maná ${value.parentElement.dataset.manaLabel}: ${this.state.manaPool[color]}`,
        );
      }
    });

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
      div.className = 'hand-card draggable-card';
      div.draggable = false;
      div.innerHTML = `<img src="${item.card.image}" alt="${item.card.name}" />`;
      div.querySelector('img').draggable = false;
      div.addEventListener('mouseenter', () => this.onInspectCard?.(item.card));
      div.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const cardBounds = div.getBoundingClientRect();
        const offsetX = event.clientX - cardBounds.left;
        const offsetY = event.clientY - cardBounds.top;
        const startX = event.clientX;
        const startY = event.clientY;
        const battlefield = document.getElementById('battlefield');
        let dragging = false;
        let preview = null;

        const onMove = (moveEvent) => {
          if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > 8) {
            dragging = true;
            preview = div.cloneNode(true);
            preview.classList.add('hand-card-drag-preview');
            preview.style.width = `${cardBounds.width}px`;
            preview.style.height = `${cardBounds.height}px`;
            preview.style.transform = 'scale(1.05) rotate(-2deg)';
            document.body.appendChild(preview);
            div.classList.add('dragging');
          }
          if (!dragging) return;
          moveEvent.preventDefault();
          preview.style.left = `${moveEvent.clientX - offsetX}px`;
          preview.style.top = `${moveEvent.clientY - offsetY}px`;
          const bounds = battlefield.getBoundingClientRect();
          const overField = moveEvent.clientX >= bounds.left && moveEvent.clientX <= bounds.right &&
            moveEvent.clientY >= bounds.top && moveEvent.clientY <= bounds.bottom;
          battlefield.classList.toggle('drop-target', overField);
        };

        const finishDrag = (upEvent, cancelled = false) => {
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onPointerUp, true);
          window.removeEventListener('pointercancel', onPointerCancel, true);
          div.classList.remove('dragging');
          preview?.remove();
          battlefield.classList.remove('drop-target');
          if (!dragging) return;
          this.suppressHandClick = true;
          window.setTimeout(() => {
            this.suppressHandClick = false;
          }, 500);
          if (cancelled) return;
          const bounds = battlefield.getBoundingClientRect();
          if (upEvent.clientX < bounds.left || upEvent.clientX > bounds.right ||
            upEvent.clientY < bounds.top || upEvent.clientY > bounds.bottom) return;
          this.playFromHand(item.uid, {
            x: upEvent.clientX - bounds.left - offsetX,
            y: upEvent.clientY - bounds.top - offsetY,
          });
        };
        const onPointerUp = (upEvent) => finishDrag(upEvent);
        const onPointerCancel = (cancelEvent) => finishDrag(cancelEvent, true);
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onPointerUp, true);
        window.addEventListener('pointercancel', onPointerCancel, true);
      });
      div.addEventListener('click', () => {
        if (this.suppressHandClick) {
          this.suppressHandClick = false;
          return;
        }
        this.playFromHand(item.uid);
      });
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

      const cardImage = div.querySelector('img');
      cardImage.addEventListener('error', () => {
        div.classList.add('bf-card-image-missing');
        const fallback = document.createElement('span');
        fallback.className = 'bf-card-fallback';
        fallback.textContent = bfCard.card.printed_name || bfCard.card.name;
        cardImage.replaceWith(fallback);
      }, { once: true });

      div.addEventListener('mouseenter', () => this.onInspectCard?.(bfCard.card));
      div.addEventListener('click', () => {
        if (this.suppressBattlefieldClick) {
          this.suppressBattlefieldClick = false;
          return;
        }
        if (this.isLand(bfCard.card)) this.tapLandForMana(bfCard);
      });
      div.addEventListener('dblclick', () => {
        if (this.isLand(bfCard.card)) return;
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
        const bounds = bfEl.getBoundingClientRect();
        const startX = e.clientX - bounds.left - bfCard.x;
        const startY = e.clientY - bounds.top - bfCard.y;
        let moved = false;

        const onMove = (ev) => {
          const nextX = Math.max(0, Math.min(ev.clientX - bounds.left - startX, bfEl.clientWidth - div.offsetWidth));
          const nextY = Math.max(0, Math.min(ev.clientY - bounds.top - startY, bfEl.clientHeight - div.offsetHeight));
          moved ||= nextX !== bfCard.x || nextY !== bfCard.y;
          bfCard.x = nextX;
          bfCard.y = nextY;
          div.style.left = `${bfCard.x}px`;
          div.style.top = `${bfCard.y}px`;
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (moved) {
            this.suppressBattlefieldClick = true;
            window.setTimeout(() => {
              this.suppressBattlefieldClick = false;
            }, 350);
          }
          this.emitChange();
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      bfEl.appendChild(div);
    });
  }
}
