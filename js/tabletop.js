import { RulesEngine } from './rules-engine.js';

export class Tabletop {
  constructor({
    onStateChange,
    onInspectCard,
    canAct = () => true,
    getPlayerId = () => '',
    getTurnOrder = () => [],
    hasConnectedOpponent = () => false,
  }) {
    this.onStateChange = onStateChange;
    this.onInspectCard = onInspectCard;
    this.externalCanAct = canAct;
    this.getPlayerId = getPlayerId;
    this.getTurnOrder = getTurnOrder;
    this.hasConnectedOpponent = hasConnectedOpponent;
    this.rulesEngine = null;
    this.canAct = () => this.rulesEngine
      ? this.rulesEngine.state.priorityPlayerId === (this.getPlayerId() || 'local')
      : this.externalCanAct();
    this.turnControl = null;
    this.turnOrderNoticeTimer = null;
    this.selectedHandUid = null;
    this.selectedBattlefieldUid = null;

    this.state = {
      life: 20,
      startingLife: 20,
      counters: { poison: 0, energy: 0, tax: 0 },
      manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
      library: [],
      hand: [],
      battlefield: [], // { uid, card, x, y, tapped, flipped, counters }
      graveyard: [],
      exile: [],
      command: [],
      turnNumber: 1,
      phaseName: 'Fase inicial',
      stepId: 'upkeep',
      stepName: 'Mantenimiento',
      priorityPlayerId: '',
      stack: [],
      landPlayed: 0,
      gameStarted: false,
      deckLoaded: false,
      turnStartedDraw: false,
      openingHandReady: false,
      mulliganCount: 0,
      bottomingHand: false,
      selectedBottomUids: [],
    };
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
      gameStarted: this.state.gameStarted,
      turnNumber: this.state.turnNumber,
      phaseName: this.state.phaseName,
      stepId: this.state.stepId,
      stepName: this.state.stepName,
      priorityPlayerId: this.state.priorityPlayerId,
      activePlayerId: this.rulesEngine?.state.activePlayerId || this.turnControl?.activePlayerId || '',
      rulesState: this.rulesEngine?.getSnapshot() || null,
    };
  }

  initializeRulesEngine(playerIds, firstPlayerId) {
    this.rulesEngine = new RulesEngine(playerIds, firstPlayerId);
    this.syncDisplayedRuleState();
    this.applyEngineEvents(this.rulesEngine.events);
  }

  syncDisplayedRuleState() {
    if (!this.rulesEngine) return;
    const state = this.rulesEngine.state;
    const step = this.rulesEngine.currentStep();
    const phaseLabels = {
      beginning: 'Fase inicial',
      'precombat-main': 'Primera fase principal',
      combat: 'Fase de combate',
      'postcombat-main': 'Segunda fase principal',
      ending: 'Fase final',
    };
    this.state.turnNumber = state.turnNumber;
    this.state.stepId = state.stepId;
    this.state.stepName = step.label;
    this.state.phaseName = phaseLabels[step.phase];
    this.state.priorityPlayerId = state.priorityPlayerId;
    this.state.landPlayed = state.landPlays[this.getPlayerId() || 'local'] || 0;
    this.state.stack = state.stack;
  }

  applyEngineEvents(events = []) {
    const localPlayerId = this.getPlayerId() || 'local';
    for (const event of events) {
      if (event.playerId && event.playerId !== localPlayerId) continue;
      if (event.type === 'untap') {
        this.clearManaPool();
        this.state.landPlayed = 0;
        this.state.turnStartedDraw = false;
        this.state.battlefield.forEach((card) => {
          card.tapped = false;
          card.attacking = false;
          card.blocking = false;
          card.enteredThisTurn = false;
          card.damageMarked = 0;
        });
        this.log('Comienza tu turno: tus permanentes se enderezan automáticamente.');
      } else if (event.type === 'empty-mana') {
        this.clearManaPool();
      } else if (event.type === 'draw') {
        this.drawOneCard();
      } else if (event.type === 'draw-skipped') {
        this.state.turnStartedDraw = true;
        this.log('El jugador inicial no roba en su primer turno.');
      } else if (event.type === 'cleanup') {
        this.cleanupTurn();
      } else if (event.type === 'resolve-stack') {
        this.resolveStackObject(event.item);
      }
    }
    this.syncDisplayedRuleState();
  }

  syncPublicRuleState(snapshot) {
    if (!snapshot) return;
    const localPlayerId = this.getPlayerId() || 'local';
    if (!snapshot.playerIds?.includes(localPlayerId)) return;
    if (this.rulesEngine && snapshot.state.revision <= this.rulesEngine.state.revision) return;
    this.rulesEngine = RulesEngine.fromSnapshot(snapshot);
    this.applyEngineEvents(snapshot.events);
    this.emitChange();
  }

  showTurnOrder(turnOrder, playerId) {
    const position = turnOrder.indexOf(playerId);
    if (position < 0) return;
    const indicator = document.getElementById('turn-order-indicator');
    const ordinal = position === 0 ? 'primero' : position === 1 ? 'segundo' : position === 2 ? 'tercero' : `${position + 1}°`;
    indicator.textContent = position === 0 ? `Vas ${ordinal}. Empiezas la partida.` : `Vas ${ordinal}.`;
    indicator.classList.remove('hidden');
    window.clearTimeout(this.turnOrderNoticeTimer);
    this.turnOrderNoticeTimer = window.setTimeout(() => indicator.classList.add('hidden'), 7000);
  }

  bindUI() {
    // Life buttons
    document.getElementById('life-minus-5').addEventListener('click', () => this.changeLife(-5));
    document.getElementById('life-minus-1').addEventListener('click', () => this.changeLife(-1));
    document.getElementById('life-plus-1').addEventListener('click', () => this.changeLife(1));
    document.getElementById('life-plus-5').addEventListener('click', () => this.changeLife(5));
    document.getElementById('btn-set-starting-life').addEventListener('click', () => this.setStartingLife());

    // Mini counters
    document.querySelectorAll('[data-counter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.requireTurn('Solo puedes cambiar contadores durante tu turno.')) return;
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
    document.getElementById('btn-resume-bottoming')?.addEventListener('click', () => this.showBottomingSelection());
    document.getElementById('mobile-deck-draw')?.addEventListener('click', () => this.drawCards(1));
    document.getElementById('btn-untap-all').addEventListener('click', () => this.untapAll());
    document.getElementById('btn-create-token').addEventListener('click', () => this.createToken());
    document.getElementById('btn-end-turn')?.addEventListener('click', () => this.endTurn());
    document.getElementById('btn-resolve-required')?.addEventListener('click', () => this.resolvePendingAction());
    document.getElementById('btn-play-selected')?.addEventListener('click', () => {
      if (this.selectedHandUid) this.playFromHand(this.selectedHandUid);
    });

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
    if (!this.requireTurn('Solo puedes cambiar tus vidas durante tu turno.')) return;
    this.state.life += delta;
    this.log(`Vida ${delta > 0 ? '+' : ''}${delta} → ${this.state.life}`);
    if (this.state.life <= 0) this.log('Acción basada en estado: pierdes la partida con 0 vidas o menos.');
    this.emitChange();
  }

  requireTurn(message = 'Espera a que sea tu turno.') {
    if (!this.state.gameStarted || this.canAct()) return true;
    this.log(message);
    this.emitChange();
    return false;
  }

  setStartingLife() {
    if (this.state.gameStarted) {
      this.log('No puedes cambiar las vidas iniciales una vez empezada la partida.');
      return;
    }
    const input = document.getElementById('starting-life-input');
    const value = Number(input.value);
    if (!Number.isInteger(value) || value < 1 || value > 999) {
      this.log('El total inicial debe ser un número entero entre 1 y 999.');
      input.value = this.state.startingLife;
      return;
    }
    this.state.startingLife = value;
    this.state.life = value;
    this.log(`Vidas iniciales: ${value}.`);
    this.emitChange();
  }

  isLand(card) {
    return /\b(land|tierra)\b/i.test(card.type_line || '');
  }

  isInstant(card) {
    const typeLine = (card.type_line || '').toLocaleLowerCase();
    return typeLine.includes('instant') || typeLine.includes('instantáneo');
  }

  hasFlash(card) {
    return Array.isArray(card.keywords) &&
      card.keywords.some((keyword) => ['flash', 'destello'].includes(keyword.toLocaleLowerCase()));
  }

  getLandManaColors(card) {
    if (!this.isLand(card)) return [];
    if (Array.isArray(card.produced_mana)) {
      return [...new Set(card.produced_mana.filter((color) => this.manaColors.includes(color)))];
    }

    const typeLine = card.type_line || '';
    if (!/\bbasic\b/i.test(typeLine)) return [];
    const basicTypes = [
      ['Plains', 'W'],
      ['Island', 'U'],
      ['Swamp', 'B'],
      ['Mountain', 'R'],
      ['Forest', 'G'],
    ];
    return basicTypes
      .filter(([type]) => new RegExp(`\\b${type}\\b`, 'i').test(typeLine))
      .map(([, color]) => color);
  }

  tapLandForMana(bfCard) {
    if (!this.isLand(bfCard.card)) return false;
    if (this.state.gameStarted && !this.canAct()) {
      this.log('Necesitas tener prioridad para producir maná.');
      return false;
    }
    if (bfCard.tapped) {
      this.log(`${bfCard.card.name} ya está girada y no puede producir maná.`);
      return false;
    }
    const colors = this.getLandManaColors(bfCard.card);
    if (colors.length === 0) {
      this.log(`Scryfall no informa qué maná produce ${bfCard.card.name}.`);
      return false;
    }
    if (colors.length > 1) {
      this.showManaColorChoice(bfCard, colors);
      return true;
    }
    this.addManaFromLand(bfCard, colors[0]);
    return true;
  }

  addManaFromLand(bfCard, color) {
    if (this.state.gameStarted && !this.canAct()) {
      this.log('Necesitas tener prioridad para producir maná.');
      return false;
    }
    if (bfCard.tapped || !this.getLandManaColors(bfCard.card).includes(color)) return false;
    bfCard.tapped = true;
    this.state.manaPool[color] = (this.state.manaPool[color] || 0) + 1;
    this.log(`${bfCard.card.name} se giró y agregó {${color}} a tu reserva.`);
    this.emitChange();
    return true;
  }

  showManaColorChoice(bfCard, colors) {
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');
    title.textContent = `Elige el maná que produce ${bfCard.card.name}`;
    body.replaceChildren();
    const colorNames = { W: 'Blanco', U: 'Azul', B: 'Negro', R: 'Rojo', G: 'Verde', C: 'Incoloro' };
    colors.forEach((color) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn mana-choice';
      button.textContent = colorNames[color] || color;
      button.addEventListener('click', () => {
        this.addManaFromLand(bfCard, color);
        overlay.classList.add('hidden');
      });
      body.appendChild(button);
    });
    overlay.classList.remove('hidden');
  }

  showCardDetail(card) {
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');
    title.textContent = card.name || 'Carta';
    body.replaceChildren();
    if (card.image) {
      const image = document.createElement('img');
      image.src = card.image;
      image.alt = card.name || 'Carta';
      image.className = 'opponent-card-detail-image';
      body.appendChild(image);
    }
    const type = document.createElement('p');
    type.className = 'muted';
    type.textContent = card.type_line || '';
    body.appendChild(type);
    const text = document.createElement('p');
    text.textContent = card.oracle_text || 'Sin texto de Oracle disponible.';
    body.appendChild(text);
    overlay.classList.remove('hidden');
  }

  getManaPaymentPlan(card, xValue = 0) {
    const cost = card.mana_cost || '';
    const symbols = [...cost.matchAll(/\{([^}]+)\}/g)].map((match) => match[1].toUpperCase());
    const available = [];
    for (const color of this.manaColors) {
      for (let count = 0; count < this.state.manaPool[color]; count += 1) {
        available.push({ colors: [color], landUid: null });
      }
    }
    for (const permanent of this.state.battlefield) {
      const colors = this.getLandManaColors(permanent.card);
      if (colors.length && !permanent.tapped) available.push({ colors, landUid: permanent.uid });
    }

    const requirements = [];
    let generic = 0;
    for (const symbol of symbols) {
      if (/^\d+$/.test(symbol)) {
        generic += Number(symbol);
      } else if (symbol === 'X') {
        generic += xValue;
      } else if (/^[WUBRGC]$/.test(symbol)) {
        requirements.push([{ color: symbol }]);
      } else if (symbol.includes('/')) {
        const parts = symbol.split('/');
        const options = parts.map((part) => {
          if (/^\d+$/.test(part)) return { generic: Number(part) };
          if (/^[WUBRGC]$/.test(part)) return { color: part };
          return null;
        });
        if (options.some((option) => option === null)) return null;
        requirements.push(options);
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
        const result = chooseGeneric(
          index + 1,
          remaining - 1,
          nextUsed,
          [...chosen, { index, color: available[index].colors[0] }],
          continueWith,
        );
        if (result) return result;
      }
      return null;
    };
    const chooseRequirements = (position, genericNeeded, used, selected) => {
      if (position === requirements.length) {
        return chooseGeneric(0, genericNeeded, used, [], (nextUsed, genericUnits) =>
          [...selected, ...genericUnits]);
      }
      for (const option of requirements[position]) {
        if (option.color) {
          for (let index = 0; index < available.length; index += 1) {
            if (used.has(index) || !available[index].colors.includes(option.color)) continue;
            const nextUsed = new Set(used);
            nextUsed.add(index);
            const result = chooseRequirements(
              position + 1,
              genericNeeded,
              nextUsed,
              [...selected, { index, color: option.color }],
            );
            if (result) return result;
          }
        } else {
          const result = chooseGeneric(0, option.generic, used, [], (nextUsed, units) =>
            chooseRequirements(position + 1, genericNeeded, nextUsed, [...selected, ...units]));
          if (result) return result;
        }
      }
      return null;
    };
    const selected = chooseRequirements(0, generic, new Set(), []);
    return selected ? selected.map(({ index, color }) => ({ ...available[index], color })) : null;
  }

  payManaCost(card, xValue = 0) {
    if (this.isLand(card)) return true;
    const plan = this.getManaPaymentPlan(card, xValue);
    if (!plan) {
      this.log(`No tienes maná suficiente para lanzar ${card.name} (${card.mana_cost || 'coste desconocido'}).`);
      return false;
    }
    for (const unit of plan) {
      if (!unit.landUid) continue;
      const source = this.state.battlefield.find((permanent) => permanent.uid === unit.landUid);
      if (!source || source.tapped) return false;
      source.tapped = true;
      this.state.manaPool[unit.color] += 1;
    }
    for (const unit of plan) this.state.manaPool[unit.color] -= 1;
    return true;
  }

  loadDeck(deck) {
    if (!deck) return;
    if (this.state.deckLoaded) {
      this.log('Ya cargaste un mazo en esta partida. No puedes cargar otro.');
      return;
    }
    this.state.library = [];
    this.state.hand = [];
    this.state.battlefield = [];
    this.state.graveyard = [];
    this.state.exile = [];
    this.state.command = [];
    this.state.turnNumber = 1;
    this.state.phaseName = 'Fase inicial';
    this.state.stepId = 'upkeep';
    this.state.stepName = 'Mantenimiento';
    this.state.priorityPlayerId = '';
    this.state.stack = [];
    this.state.landPlayed = 0;
    this.state.gameStarted = false;
    this.state.deckLoaded = true;
    this.state.life = this.state.startingLife;
    this.state.counters = { poison: 0, energy: 0, tax: 0 };
    this.state.openingHandReady = false;
    this.state.mulliganCount = 0;
    this.state.bottomingHand = false;
    this.state.selectedBottomUids = [];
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
    if (this.state.gameStarted && !this.requireTurn('Solo puedes mezclar durante tu turno.')) return;
    const arr = this.state.library;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    this.log('Mazo mezclado.');
    if (emit) this.emitChange();
  }

  drawCards(count = 1) {
    if (count !== 7) {
      this.log('El robo normal se resuelve automáticamente en el paso de robar.');
      this.emitChange();
      return;
    }
    if (!this.state.deckLoaded) {
      this.log('Primero carga un mazo.');
      this.emitChange();
      return;
    }
    if (this.state.gameStarted || this.state.openingHandReady) {
      this.log('Ya repartiste la mano inicial. Consérvala o haz Mulligan.');
      this.emitChange();
      return;
    }
    if (this.state.library.length < 7) {
      this.log('Necesitas al menos siete cartas en la biblioteca para repartir la mano inicial.');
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
    this.state.openingHandReady = true;
    this.log(`Robaste tu mano inicial de ${this.state.hand.length} cartas. Consérvala o haz Mulligan.`);
    this.checkStateBasedActions();
    this.emitChange();
  }

  mulligan() {
    if (this.state.gameStarted || !this.state.openingHandReady || this.state.bottomingHand || this.state.hand.length === 0) {
      this.log('Solo puedes hacer Mulligan con una mano inicial antes de comenzar.');
      this.emitChange();
      return;
    }

    this.state.library.push(...this.state.hand);
    this.state.hand = [];
    this.shuffleLibrary(false);
    for (let i = 0; i < 7; i += 1) {
      if (!this.state.library.length) break;
      this.state.hand.push(this.state.library.pop());
    }
    this.state.mulliganCount += 1;
    this.log(`Mulligan ${this.state.mulliganCount}: barajaste y robaste siete cartas. Si conservas, pondrás ${this.state.mulliganCount} al fondo.`);
    this.emitChange();
  }

  keepOpeningHand() {
    if (this.state.gameStarted || !this.state.openingHandReady || this.state.bottomingHand) {
      this.log('Primero reparte tu mano inicial.');
      this.emitChange();
      return;
    }
    if (this.state.mulliganCount > 0) {
      this.state.bottomingHand = true;
      this.state.selectedBottomUids = [];
      this.showBottomingSelection();
      this.emitChange();
      return;
    }
    this.finishKeepingHand();
  }

  finishKeepingHand() {
    if (this.state.selectedBottomUids.length !== this.state.mulliganCount) {
      this.log(`Selecciona exactamente ${this.state.mulliganCount} carta(s) para poner al fondo.`);
      return;
    }
    const bottomUids = new Set(this.state.selectedBottomUids);
    const bottomCards = this.state.hand.filter((item) => bottomUids.has(item.uid));
    this.state.hand = this.state.hand.filter((item) => !bottomUids.has(item.uid));
    this.state.library.unshift(...bottomCards);
    this.state.bottomingHand = false;
    this.state.openingHandReady = false;
    this.state.gameStarted = true;
    document.getElementById('modal-overlay').classList.add('hidden');
    this.log(`Conservaste una mano de ${this.state.hand.length} cartas. Comienza la partida.`);
    const turnOrder = this.getTurnOrder();
    if (turnOrder.length > 0) {
      this.initializeRulesEngine(turnOrder, turnOrder[0]);
    } else if (!this.hasConnectedOpponent()) {
      const localPlayerId = this.getPlayerId() || 'local';
      this.initializeRulesEngine([localPlayerId], localPlayerId);
    }
    this.emitChange();
  }

  showBottomingSelection() {
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');
    title.textContent = `Elige ${this.state.mulliganCount} carta(s) para poner al fondo`;
    body.replaceChildren();
    const grid = document.createElement('div');
    grid.className = 'bottoming-grid';
    this.state.hand.forEach((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      const selectedAtOpen = this.state.selectedBottomUids.includes(item.uid);
      button.className = `bottoming-card${selectedAtOpen ? ' selected' : ''}`;
      button.setAttribute('aria-pressed', String(selectedAtOpen));
      const image = document.createElement('img');
      image.src = item.card.image;
      image.alt = item.card.name;
      const name = document.createElement('span');
      name.textContent = item.card.name;
      button.append(image, name);
      button.addEventListener('click', () => {
        const selected = this.state.selectedBottomUids;
        const existing = selected.indexOf(item.uid);
        if (existing >= 0) selected.splice(existing, 1);
        else if (selected.length < this.state.mulliganCount) selected.push(item.uid);
        button.classList.toggle('selected', selected.includes(item.uid));
        button.setAttribute('aria-pressed', String(selected.includes(item.uid)));
        confirmButton.disabled = selected.length !== this.state.mulliganCount;
      });
      grid.appendChild(button);
    });
    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.className = 'btn primary bottoming-confirm';
    confirmButton.textContent = 'Conservar mano';
    confirmButton.disabled = this.state.selectedBottomUids.length !== this.state.mulliganCount;
    confirmButton.addEventListener('click', () => this.finishKeepingHand());
    body.append(grid, confirmButton);
    overlay.classList.remove('hidden');
  }

  untapAll() {
    if (this.state.gameStarted) {
      this.log('Los permanentes se enderezan automáticamente al comenzar tu turno.');
      return;
    }
    if (!this.requireTurn('Solo puedes enderezar todos tus permanentes durante tu turno.')) return;
    this.state.battlefield.forEach((c) => (c.tapped = false));
    this.log('Todo enderezado.');
    this.emitChange();
  }

  endTurn() {
    if (!this.state.gameStarted || !this.rulesEngine) {
      this.log('La partida todavía está esperando a todos los jugadores.');
      this.emitChange();
      return;
    }

    const playerId = this.getPlayerId() || 'local';
    const result = this.rulesEngine.passPriority(playerId);
    if (!result.accepted) {
      this.log(result.reason);
      this.emitChange();
      return;
    }

    if (result.resolved) {
      this.log(`Se resolvió ${result.resolved.card?.name || result.resolved.name || 'un objeto de la pila'}.`);
    }
    let events = result.events || [];
    if (this.rulesEngine.state.stepId === 'cleanup') {
      events = this.rulesEngine.finishCleanup()?.events || events;
    }
    this.applyEngineEvents(events);
    this.syncDisplayedRuleState();
    this.emitChange();
  }

  resolvePendingAction() {
    const pending = this.rulesEngine?.state.pendingMandatoryActions[0];
    if (!pending) return;
    if (pending.type === 'combat-damage') {
      this.log('Confirma que ya asignaste manualmente el daño y moviste las criaturas destruidas.');
    }
    if (!this.rulesEngine.resolveMandatoryAction(pending.id, this.getPlayerId() || 'local')) return;
    this.emitChange();
  }

  resolveStackObject(item) {
    if (!item || item.controllerId !== (this.getPlayerId() || 'local')) return;
    const card = item.card;
    if (!card) return;
    const typeLine = (card.type_line || '').toLocaleLowerCase();
    if (this.isInstant(card) || /\b(sorcery|conjuro)\b/.test(typeLine)) {
      this.state.graveyard.push({ uid: item.cardUid, card });
      return;
    }
    this.createBattlefieldPermanent(card, null, null, item.cardUid);
    this.checkStateBasedActions();
  }

  drawOneCard() {
    if (!this.state.library.length) {
      this.log('Pierdes la partida: intentaste robar con la biblioteca vacía.');
    } else {
      this.state.hand.push(this.state.library.pop());
      this.log('Robaste 1 carta al comenzar tu turno.');
    }
    this.state.turnStartedDraw = true;
  }

  syncTurnControl(control) {
    if (!control) {
      this.turnControl = null;
      return;
    }
    if (!Array.isArray(control.turnOrder) || !control.activePlayerId) return;
    if (this.turnControl && control.turnNumber < this.turnControl.turnNumber) return;
    this.turnControl = control;
    if (this.state.gameStarted &&
      (!this.rulesEngine || this.rulesEngine.playerIds.join(',') !== control.turnOrder.join(','))) {
      this.initializeRulesEngine(control.turnOrder, control.turnOrder[0]);
    }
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
    if (!this.requireTurn('Solo puedes crear fichas durante tu turno.')) return;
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

  addScannedCardToHand(card) {
    const uid = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    this.state.hand.push({ uid, card });
    this.log(`${card.name} se añadió a tu mano para jugarla conforme a las reglas.`);
    this.emitChange();
    this.playFromHand(uid);
  }

  addCardToBattlefield(card, x = 60 + Math.random() * 180, y = 60 + Math.random() * 120) {
    if (this.state.gameStarted && !this.canAct() && !this.isInstant(card) && !this.hasFlash(card)) {
      this.log('Fuera de tu turno solo puedes jugar instantáneos o cartas con destello.');
      return;
    }
    if (this.state.gameStarted && this.isInstant(card)) {
      this.state.graveyard.push({
        uid: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
        card,
      });
      this.log(`Lanzaste ${card.name}; va al cementerio.`);
      this.emitChange();
      return;
    }
    this.createBattlefieldPermanent(card, x, y);
    this.log(`Entró al campo: ${card.name}`);
    this.checkStateBasedActions();
    this.emitChange();
  }

  createBattlefieldPermanent(card, x = 60 + Math.random() * 180, y = 60 + Math.random() * 120, uid = null) {
    x ??= 60 + Math.random() * 180;
    y ??= 60 + Math.random() * 120;
    const battlefield = document.getElementById('battlefield');
    const cardWidth = window.innerWidth <= 768 ? 76 : 95;
    const cardHeight = window.innerWidth <= 768 ? 107 : 132;
    x = Math.max(0, Math.min(x, Math.max(0, battlefield.clientWidth - cardWidth)));
    y = Math.max(0, Math.min(y, Math.max(0, battlefield.clientHeight - cardHeight)));
    const permanent = {
      uid: uid || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`),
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
    };
    this.state.battlefield.push(permanent);
    return permanent;
  }

  playFromHand(uid, position = null) {
    const idx = this.state.hand.findIndex((c) => c.uid === uid);
    if (idx === -1) return;
    const card = this.state.hand[idx].card;
    const isLand = this.isLand(card);
    if (!this.state.gameStarted) {
      this.log('Prepara primero la mano inicial con el mazo.');
      return;
    }
    if (!this.rulesEngine) {
      this.log('Esperando a que se establezca el orden de turnos.');
      return;
    }

    const playerId = this.getPlayerId() || 'local';
    const legality = this.rulesEngine.canPlayCard(playerId, card, isLand ? 'play-land' : 'cast');
    if (!legality.legal) {
      this.log(legality.reason);
      return;
    }

    let xValue = 0;
    if (!isLand && /\{X\}/i.test(card.mana_cost || '')) {
      const selectedX = Number(prompt(`Elige el valor de X para ${card.name}:`, '0'));
      if (!Number.isInteger(selectedX) || selectedX < 0) {
        this.log('El valor de X debe ser un entero no negativo.');
        return;
      }
      xValue = selectedX;
    }

    if (isLand) {
      const actionId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      const result = this.rulesEngine.playLand(playerId, card, actionId);
      if (!result.legal) {
        this.log(result.reason);
        return;
      }
      const [item] = this.state.hand.splice(idx, 1);
      if (this.selectedHandUid === uid) this.selectedHandUid = null;
      this.createBattlefieldPermanent(item.card, position?.x, position?.y, item.uid);
      this.log(`Jugaste ${item.card.name}.`);
      this.syncDisplayedRuleState();
      this.emitChange();
      return;
    }

    if (!this.payManaCost(card, xValue)) {
      this.emitChange();
      return;
    }
    const [item] = this.state.hand.splice(idx, 1);
    if (this.selectedHandUid === uid) this.selectedHandUid = null;
    const actionId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const result = this.rulesEngine.putOnStack(playerId, {
      kind: 'spell',
      card: item.card,
      cardUid: item.uid,
    }, actionId);
    if (!result.legal) {
      this.state.hand.splice(idx, 0, item);
      this.log(result.reason);
      this.emitChange();
      return;
    }
    this.log(`Lanzaste ${item.card.name}; está en la pila.`);
    this.syncDisplayedRuleState();
    this.emitChange();
  }

  handleContextAction(action) {
    const idx = this.state.battlefield.findIndex((c) => c.uid === this.contextTargetUid);
    if (idx === -1) return;
    const bfCard = this.state.battlefield[idx];
    if (!this.canAct() && !(action === 'tap' && this.isLand(bfCard.card))) {
      this.log('Fuera de tu turno solo puedes jugar instantáneos o cartas con destello.');
      return;
    }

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
        this.log('Los permanentes se enderezan automáticamente al comenzar tu turno.');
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
    if (!this.rulesEngine ||
      this.rulesEngine.state.stepId !== 'declare-attackers' ||
      this.rulesEngine.state.activePlayerId !== (this.getPlayerId() || 'local') ||
      !this.canAct()) {
      this.log('Solo puedes declarar atacantes durante tu paso de declarar atacantes y con prioridad.');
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
    if (!this.rulesEngine ||
      this.rulesEngine.state.stepId !== 'declare-blockers' ||
      this.rulesEngine.state.activePlayerId === (this.getPlayerId() || 'local') ||
      !this.canAct()) {
      this.log('Solo puedes declarar bloqueadoras durante el paso de declarar bloqueadores y con prioridad.');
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
          if (!this.requireTurn('Solo puedes mover cartas de otras zonas durante tu turno.')) return;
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
    const stepNameEl = document.getElementById('step-name');
    const priorityStatusEl = document.getElementById('priority-status');
    if (turnNumberEl) turnNumberEl.textContent = this.state.turnNumber;
    if (phaseNameEl) phaseNameEl.textContent = this.state.phaseName;
    if (stepNameEl) stepNameEl.textContent = this.state.stepName;
    const isMyTurn = !this.state.gameStarted || this.canAct();
    const canDrawForTurn = false;
    const drawButton = document.getElementById('btn-draw-card');
    const mobileDrawButton = document.getElementById('mobile-deck-draw');
    const drawButtonTitle = 'La carta del turno se roba automáticamente en el paso de robar.';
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
    const resumeBottomingButton = document.getElementById('btn-resume-bottoming');
    const openingHandAvailable = this.state.openingHandReady && !this.state.gameStarted;
    const loadDeckButton = document.getElementById('btn-load-deck-table');
    const startingLifeInput = document.getElementById('starting-life-input');
    const startingLifeButton = document.getElementById('btn-set-starting-life');
    if (loadDeckButton) loadDeckButton.disabled = this.state.deckLoaded;
    if (startingLifeInput) startingLifeInput.disabled = this.state.gameStarted;
    if (startingLifeButton) startingLifeButton.disabled = this.state.gameStarted;
    if (initialHandButton) initialHandButton.disabled = this.state.gameStarted || openingHandAvailable;
    if (mulliganButton) {
      mulliganButton.disabled = !openingHandAvailable || this.state.bottomingHand || this.state.hand.length === 0;
      mulliganButton.textContent = `🔄 Mulligan ${this.state.mulliganCount + 1}`;
    }
    if (keepHandButton) {
      keepHandButton.disabled = !openingHandAvailable || this.state.bottomingHand;
      keepHandButton.textContent = this.state.mulliganCount
        ? `✋ Conservar y poner ${this.state.mulliganCount} al fondo`
        : '✋ Conservar mano';
    }
    if (resumeBottomingButton) resumeBottomingButton.hidden = !this.state.bottomingHand;
    if (openingHandStatus) {
      openingHandStatus.textContent = this.state.bottomingHand
        ? `Selecciona ${this.state.mulliganCount} carta(s) para poner al fondo del mazo.`
        : openingHandAvailable
        ? `Mano inicial: ${this.state.hand.length} cartas. Puedes conservarla o hacer Mulligan.`
        : this.state.gameStarted
          ? (isMyTurn ? 'Tu turno.' : 'Espera tu turno; puedes lanzar instantáneos o cartas con destello.')
          : 'Reparte tu mano inicial de siete cartas.';
    }
    document.getElementById('btn-shuffle-library').disabled = this.state.gameStarted && !isMyTurn;
    document.getElementById('btn-untap-all').disabled = this.state.gameStarted && !isMyTurn;
    document.getElementById('btn-create-token').disabled = this.state.gameStarted && !isMyTurn;
    document.querySelectorAll('[data-counter], #life-minus-5, #life-minus-1, #life-plus-1, #life-plus-5')
      .forEach((button) => { button.disabled = this.state.gameStarted && !isMyTurn; });
    const endTurnButton = document.getElementById('btn-end-turn');
    const resolveRequiredButton = document.getElementById('btn-resolve-required');
    const turnStatus = document.getElementById('turn-status');
    const pendingAction = this.rulesEngine?.state.pendingMandatoryActions[0];
    if (turnStatus) {
      turnStatus.textContent = !this.state.gameStarted
        ? 'Preparando partida'
        : pendingAction
          ? 'Acción obligatoria pendiente'
        : isMyTurn
          ? 'Tienes prioridad'
          : 'Esperando prioridad';
    }
    if (priorityStatusEl) {
      priorityStatusEl.textContent = this.rulesEngine
        ? this.rulesEngine.state.stack.length
          ? `Pila: ${this.rulesEngine.state.stack.length}`
          : `Prioridad: ${this.rulesEngine.state.priorityPlayerId === (this.getPlayerId() || 'local') ? 'tú' : 'oponente'}`
        : 'Esperando jugadores';
    }
    if (resolveRequiredButton) {
      resolveRequiredButton.hidden = !pendingAction;
      resolveRequiredButton.disabled = !pendingAction || !isMyTurn;
      if (pendingAction) resolveRequiredButton.textContent = pendingAction.label;
    }
    if (endTurnButton) {
      endTurnButton.disabled = !this.state.gameStarted || !this.rulesEngine || !isMyTurn || Boolean(pendingAction);
      endTurnButton.textContent = pendingAction ? 'Acción pendiente' : 'Pasar prioridad';
      endTurnButton.title = 'Pasar prioridad; la fase avanza cuando todos pasan y la pila está vacía.';
    }

    document.getElementById('player-life').textContent = this.state.life;
    document.getElementById('counter-poison').textContent = this.state.counters.poison;
    document.getElementById('counter-energy').textContent = this.state.counters.energy;
    document.getElementById('counter-tax').textContent = this.state.counters.tax;
    document.getElementById('player-life-glance').textContent = this.state.life;
    document.getElementById('player-poison-glance').textContent = this.state.counters.poison;
    document.getElementById('player-energy-glance').textContent = this.state.counters.energy;
    document.getElementById('player-tax-glance').textContent = this.state.counters.tax;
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
    document.getElementById('local-battlefield-count').textContent =
      `${this.state.battlefield.length} permanente${this.state.battlefield.length === 1 ? '' : 's'}`;
    this.renderStack();

    // Render Hand
    const handEl = document.getElementById('player-hand');
    const playSelectedButton = document.getElementById('btn-play-selected');
    if (!this.state.hand.some((item) => item.uid === this.selectedHandUid)) this.selectedHandUid = null;
    const mobileHand = window.matchMedia('(max-width: 768px)').matches;
    if (playSelectedButton) {
      playSelectedButton.hidden = !mobileHand || !this.selectedHandUid;
      playSelectedButton.disabled = !this.selectedHandUid;
    }
    handEl.innerHTML = '';
    this.state.hand.forEach((item) => {
      const div = document.createElement('div');
      div.className = 'hand-card draggable-card';
      if (item.uid === this.selectedHandUid) div.classList.add('selected');
      if (this.state.gameStarted && !isMyTurn &&
        !this.isInstant(item.card) && !this.hasFlash(item.card)) {
        div.classList.add('not-playable-offturn');
      }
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
        let longPressed = false;
        let preview = null;
        let longPressTimer = window.setTimeout(() => {
          longPressed = true;
          this.suppressHandClick = true;
          this.showCardDetail(item.card);
        }, 550);

        const onMove = (moveEvent) => {
          if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > 8) {
            window.clearTimeout(longPressTimer);
            longPressTimer = null;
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
          if (longPressTimer) window.clearTimeout(longPressTimer);
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onPointerUp, true);
          window.removeEventListener('pointercancel', onPointerCancel, true);
          div.classList.remove('dragging');
          preview?.remove();
          battlefield.classList.remove('drop-target');
          if (longPressed) return;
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
        if (mobileHand) {
          this.selectedHandUid = item.uid;
          this.render();
          return;
        }
        this.playFromHand(item.uid);
      });
      handEl.appendChild(div);
    });

    // Render Battlefield
    const bfEl = document.getElementById('battlefield');
    if (!this.state.battlefield.some((card) => card.uid === this.selectedBattlefieldUid)) {
      this.selectedBattlefieldUid = null;
    }
    bfEl.querySelectorAll('.bf-card').forEach((n) => n.remove());

    this.state.battlefield.forEach((bfCard) => {
      const div = document.createElement('div');
      div.className = `bf-card ${bfCard.tapped ? 'tapped' : ''} ${bfCard.attacking ? 'attacking' : ''} ${bfCard.blocking ? 'blocking' : ''}${bfCard.uid === this.selectedBattlefieldUid ? ' selected' : ''}`;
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
        if (window.matchMedia('(max-width: 768px)').matches) {
          if (this.selectedBattlefieldUid !== bfCard.uid) {
            this.selectedBattlefieldUid = bfCard.uid;
            this.render();
            return;
          }
          if (this.isLand(bfCard.card)) this.tapLandForMana(bfCard);
          else if (this.requireTurn('Solo puedes girar permanentes con prioridad.')) {
            if (bfCard.attacking || bfCard.blocking) {
              this.log('No puedes girar una criatura que participa en combate.');
            } else {
              bfCard.tapped = !bfCard.tapped;
              this.emitChange();
            }
          }
          return;
        }
        if (this.isLand(bfCard.card)) this.tapLandForMana(bfCard);
      });
      div.addEventListener('dblclick', () => {
        if (window.matchMedia('(max-width: 768px)').matches) return;
        if (!this.requireTurn('Solo puedes cambiar permanentes durante tu turno.')) return;
        if (this.isLand(bfCard.card)) return;
        if (bfCard.attacking || bfCard.blocking) {
          this.log('Quita primero la criatura del combate desde el menú contextual.');
          this.emitChange();
          return;
        }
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
      let inspectTimer;
      div.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse') return;
        inspectTimer = window.setTimeout(() => {
          this.suppressBattlefieldClick = true;
          this.showCardDetail(bfCard.card);
        }, 550);
      });
      const cancelInspect = () => window.clearTimeout(inspectTimer);
      div.addEventListener('pointerup', cancelInspect);
      div.addEventListener('pointercancel', cancelInspect);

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

  renderStack() {
    const stack = this.rulesEngine?.state.stack || [];
    const stackCards = document.getElementById('stack-cards');
    const stackCount = document.getElementById('stack-count');
    stackCards.replaceChildren();
    stackCount.textContent = stack.length ? `${stack.length} objeto${stack.length === 1 ? '' : 's'}` : 'Vacía';
    [...stack].reverse().forEach((item, index) => {
      const card = item.card;
      const entry = document.createElement('div');
      entry.className = `stack-card${index === 0 ? ' stack-top' : ''}`;
      if (card?.image) {
        const image = document.createElement('img');
        image.src = card.image;
        image.alt = card.name || 'Hechizo';
        entry.appendChild(image);
      }
      const label = document.createElement('span');
      label.textContent = `${card?.name || item.name || 'Habilidad'}${index === 0 ? ' · arriba' : ''}`;
      entry.appendChild(label);
      stackCards.appendChild(entry);
    });
  }
}
