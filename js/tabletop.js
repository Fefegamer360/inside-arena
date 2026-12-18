import { RulesEngine } from './rules-engine.js';
import { CombatEngine } from './combat-engine.js';
import {
  getSupportedActivatedAbilities,
  getSupportedSpellEffect,
} from './oracle-effects.js';

function canonicalAssignments(assignments = []) {
  if (!Array.isArray(assignments) ||
    assignments.some((entry) => !entry || typeof entry.attackerUid !== 'string' ||
      typeof entry.blockerUid !== 'string')) return null;
  return JSON.stringify(assignments
    .map(({ attackerUid, blockerUid }) => `${attackerUid}\u0000${blockerUid}`)
    .sort());
}

function canonicalBlockerOrder(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) return null;
  const entries = Object.keys(order).sort().map((attackerUid) => {
    const blockers = order[attackerUid];
    if (!Array.isArray(blockers) ||
      blockers.some((uid) => typeof uid !== 'string') ||
      new Set(blockers).size !== blockers.length) return null;
    return [attackerUid, [...blockers]];
  });
  return entries.some((entry) => entry === null) ? null : JSON.stringify(entries);
}

function containsOnly(source, allowed) {
  return Array.isArray(source) && source.every((value) =>
    typeof value === 'string' && allowed.has(value));
}

function canonicalCombatResult(result) {
  if (!result || !Array.isArray(result.playerDamage) ||
    !Array.isArray(result.creatureDamage) || !Array.isArray(result.blockedAttackerUids) ||
    (result.lifeGain !== undefined && !Array.isArray(result.lifeGain)) ||
    result.playerDamage.some((damage) => !damage || typeof damage.playerId !== 'string' ||
      !Number.isInteger(damage.amount) || damage.amount < 0) ||
    result.creatureDamage.some((damage) => !damage || typeof damage.controllerId !== 'string' ||
      typeof damage.creatureUid !== 'string' || !Number.isInteger(damage.amount) || damage.amount < 0) ||
    result.blockedAttackerUids.some((uid) => typeof uid !== 'string') ||
    (result.lifeGain || []).some((gain) => !gain || typeof gain.playerId !== 'string' ||
      !Number.isInteger(gain.amount) || gain.amount < 0)) return null;
  return JSON.stringify({
    combatId: result.combatId,
    attackerPlayerId: result.attackerPlayerId,
    defendingPlayerId: result.defendingPlayerId,
    damageStep: result.damageStep || 'regular',
    playerDamage: [...result.playerDamage]
      .map(({ playerId, amount, sourceUid }) => `${playerId}\u0000${amount}\u0000${sourceUid || ''}`).sort(),
    creatureDamage: [...result.creatureDamage]
      .map(({ controllerId, creatureUid, amount, deathtouch }) =>
        `${controllerId}\u0000${creatureUid}\u0000${amount}\u0000${Boolean(deathtouch)}`)
      .sort(),
    lifeGain: [...(result.lifeGain || [])]
      .map(({ playerId, amount }) => `${playerId}\u0000${amount}`).sort(),
    blockedAttackerUids: [...result.blockedAttackerUids].sort(),
  });
}

function combatPermanentSignature(permanent) {
  const card = permanent.card || {};
  return JSON.stringify([
    permanent.uid,
    permanent.ownerId || permanent.controllerId || '',
    permanent.tapped,
    permanent.attacking,
    permanent.attackSelected,
    permanent.enteredThisTurn,
    permanent.counters || 0,
    permanent.plusOneCounters || 0,
    permanent.minusOneCounters || 0,
    permanent.damageMarked || 0,
    Boolean(permanent.deathtouchDamageMarked),
    card.id || '',
    card.name || '',
    card.power ?? null,
    card.toughness ?? null,
    card.keywords || [],
    card.colors || [],
    card.oracle_text || '',
    permanent.temporaryModifiers || [],
  ]);
}

export class Tabletop {
  constructor({
    onStateChange,
    onInspectCard,
    onShowCard,
    canAct = () => true,
    getPlayerId = () => '',
    getTurnOrder = () => [],
    getOpponentStates = () => [],
    hasConnectedOpponent = () => false,
  }) {
    this.onStateChange = onStateChange;
    this.onInspectCard = onInspectCard;
    this.onShowCard = onShowCard;
    this.externalCanAct = canAct;
    this.getPlayerId = getPlayerId;
    this.getTurnOrder = getTurnOrder;
    this.getOpponentStates = getOpponentStates;
    this.hasConnectedOpponent = hasConnectedOpponent;
    this.rulesEngine = null;
    this.canAct = () => this.rulesEngine
      ? this.rulesEngine.state.activePlayerId === (this.getPlayerId() || 'local')
      : this.externalCanAct();
    this.turnControl = null;
    this.turnOrderNoticeTimer = null;
    this.selectedHandUid = null;
    this.selectedBattlefieldUid = null;
    this.appliedCombatIds = new Set();
    this.observedCombats = new Map();
    this.pendingSpellPositions = new Map();

    this.state = {
      life: 20,
      startingLife: 20,
      counters: { poison: 0, energy: 0, tax: 0 },
      library: [],
      hand: [],
      battlefield: [], // { uid, card, x, y, tapped, flipped, counters }
      combat: null,
      blockerDeclaration: null,
      graveyard: [],
      exile: [],
      command: [],
      turnNumber: 1,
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

  log(msg) {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    for (const logEl of [
      document.getElementById('game-log'),
      document.getElementById('mobile-game-log'),
    ]) {
      if (!logEl) continue;
      const entry = document.createElement('div');
      entry.textContent = `[${time}] ${msg}`;
      logEl.prepend(entry);
    }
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
      combat: this.state.combat,
      blockerDeclaration: this.state.blockerDeclaration,
      graveyard: publicZone(this.state.graveyard),
      exile: publicZone(this.state.exile),
      command: publicZone(this.state.command),
      gameStarted: this.state.gameStarted,
      turnNumber: this.state.turnNumber,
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
    this.state.turnNumber = state.turnNumber;
    this.state.landPlayed = state.landPlays[this.getPlayerId() || 'local'] || 0;
  }

  applyEngineEvents(events = []) {
    const localPlayerId = this.getPlayerId() || 'local';
    for (const event of events) {
      if (event.playerId && event.playerId !== localPlayerId && event.type !== 'cleanup') continue;
      if (event.type === 'untap') {
        this.state.landPlayed = 0;
        this.state.turnStartedDraw = false;
        this.state.combat = null;
        this.state.blockerDeclaration = null;
        this.state.battlefield.forEach((card) => {
          card.tapped = false;
          card.attacking = false;
          card.attackSelected = false;
          card.blocking = false;
          card.blockingAttackerUid = null;
          card.wasBlocked = false;
          card.enteredThisTurn = false;
        });
        this.log('Comienza tu turno: tus permanentes se enderezan automáticamente.');
      } else if (event.type === 'draw') {
        this.drawOneCard();
      } else if (event.type === 'draw-skipped') {
        this.state.turnStartedDraw = true;
        this.log('El jugador inicial no roba en su primer turno.');
      } else if (event.type === 'cleanup') {
        this.cleanupTurn(event.playerId === localPlayerId);
      } else if (event.type === 'spell-countered') {
        this.moveResolvedSpellToGraveyard(event.spell, 'fue contrarrestado');
      } else if (event.type === 'ability-resolved') {
        this.resolveSearchBasicLand(event.card);
      } else if (event.type === 'spell-effect') {
        const permanent = this.state.battlefield.find((item) =>
          item.uid === event.targetCreatureUid &&
          CombatEngine.canBeTargetedBy(item, event.sourceCard));
        if (permanent) {
          permanent.temporaryModifiers ||= [];
          permanent.temporaryModifiers.push({
            power: event.effect.power,
            toughness: event.effect.toughness,
            duration: event.effect.duration,
          });
          this.log(`${permanent.card.name} recibe +${event.effect.power}/+${event.effect.toughness} hasta el final del turno.`);
          this.checkStateBasedActions();
        } else {
          this.log('El objetivo de un hechizo ya no era legal al resolverse.');
        }
      } else if (event.type === 'spell-resolved') {
        const spell = event.spell;
        const position = this.pendingSpellPositions?.get(spell.cardUid);
        this.pendingSpellPositions?.delete(spell.cardUid);
        if (spell.effect.kind === 'resolve-permanent') {
          this.createBattlefieldPermanent(spell.card, position?.x, position?.y, spell.cardUid);
          this.checkStateBasedActions();
          this.log(`${spell.card.name} se resolvió y entró al campo de batalla.`);
        } else {
          this.moveResolvedSpellToGraveyard(spell, 'se resolvió');
        }
      } else if (event.type === 'combat-priority-passed') {
        this.advanceCombatAfterPriority(event);
      }
    }
    this.syncDisplayedRuleState();
  }

  moveResolvedSpellToGraveyard(spell, message) {
    this.pendingSpellPositions?.delete(spell.cardUid);
    this.state.graveyard.push({ uid: spell.cardUid, card: spell.card });
    this.log(`${spell.card.name} ${message} y fue al cementerio.`);
  }

  activatePermanentAbility(permanent) {
    const ability = getSupportedActivatedAbilities(permanent.card)
      .find((entry) => entry.kind === 'search-basic-land');
    if (!ability) {
      this.log('Esta carta no tiene una habilidad activada compatible.');
      return;
    }
    if (permanent.tapped || !this.state.battlefield.includes(permanent)) {
      this.log('No puedes activar la habilidad: la fuente no está enderezada en el campo.');
      return;
    }
    const playerId = this.getPlayerId() || 'local';
    if ((permanent.ownerId || permanent.controllerId || playerId) !== playerId) {
      this.log('Solo quien controla la fuente puede activar su habilidad.');
      return;
    }
    if (!this.rulesEngine) {
      this.log('Esperando a que se establezca el orden de turnos.');
      return;
    }
    if (this.state.combat && this.state.combat.stage !== 'complete' &&
      !this.rulesEngine.state.priorityWindow) {
      this.log('No tienes prioridad durante este paso del combate.');
      return;
    }
    const actionId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const result = this.rulesEngine.activateAbility(
      playerId,
      permanent.card,
      permanent.uid,
      actionId,
      ability.kind,
    );
    if (!result.legal) {
      this.log(result.reason);
      this.emitChange();
      return;
    }
    const index = this.state.battlefield.indexOf(permanent);
    this.state.battlefield.splice(index, 1);
    this.state.graveyard.push({ uid: permanent.uid, card: permanent.card });
    this.log(`Activaste ${permanent.card.name}; se sacrificó como coste y la habilidad quedó en la pila.`);
    this.emitChange();
  }

  syncPublicRuleState(snapshot) {
    if (!snapshot) return;
    const localPlayerId = this.getPlayerId() || 'local';
    if (!Array.isArray(snapshot.playerIds) || !snapshot.playerIds.includes(localPlayerId) ||
      !Number.isInteger(snapshot.state?.revision)) {
      this.log('Se rechazó un estado de reglas remoto incompleto.');
      return;
    }
    if (this.rulesEngine && snapshot.state.revision <= this.rulesEngine.state.revision) return;
    try {
      this.rulesEngine = RulesEngine.fromSnapshot(snapshot);
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
      this.log(`Se rechazó un estado de reglas remoto: ${error.message}`);
      return;
    }
    this.applyEngineEvents(snapshot.events);
    this.emitChange();
  }

  syncOpponentCombatState(opponent) {
    const combat = opponent?.combat;
    const result = combat?.result;
    const localPlayerId = this.getPlayerId() || 'local';
    const activePlayerId = this.rulesEngine?.state.activePlayerId;
    const declaration = opponent?.blockerDeclaration;
    const localCombat = this.state.combat;
    if (localCombat?.stage === 'blockers' && localCombat.attackerPlayerId === localPlayerId &&
      declaration?.confirmed && declaration.combatId === localCombat.id &&
      this.rulesEngine?.state.activePlayerId === localPlayerId) {
      const attackers = this.state.battlefield.filter((permanent) =>
        localCombat.attackers.includes(permanent.uid) && permanent.attacking);
      const validation = CombatEngine.validateBlockers({
        defendingPlayerId: localCombat.defendingPlayerId,
        attackers,
        blockers: opponent.battlefield || [],
        assignments: declaration.assignments,
      });
      if (!validation.legal) {
        this.log(`Se rechazó la declaración de bloqueadoras: ${validation.reason}`);
        return;
      }
      localCombat.blockerAssignments = validation.assignments;
      localCombat.blockedAttackerUids = [...new Set(validation.assignments.map((entry) => entry.attackerUid))];
      localCombat.blockerOrder = {};
      for (const assignment of validation.assignments) {
        localCombat.blockerOrder[assignment.attackerUid] ||= [];
        localCombat.blockerOrder[assignment.attackerUid].push(assignment.blockerUid);
      }
      localCombat.stage = 'after-blockers';
      this.openCombatPriorityWindow('after-blockers');
      this.emitChange();
      return;
    }
    if (combat?.stage === 'blockers' && Array.isArray(combat.attackers) &&
      Array.isArray(opponent.battlefield) && opponent.peerId === activePlayerId &&
      combat.defendingPlayerId === localPlayerId && !this.observedCombats.has(combat.id)) {
      const declared = new Set(combat.attackers || []);
      this.observedCombats.set(combat.id, {
        attackerPlayerId: opponent.peerId,
        defendingPlayerId: localPlayerId,
        attackerUids: [...declared],
        attackers: (opponent.battlefield || []).filter((permanent) =>
          permanent && declared.has(permanent.uid) && permanent.attacking)
          .map((permanent) => structuredClone(permanent)),
      });
    }
    const resultStep = result?.damageStep || 'regular';
    const resultKey = result?.combatId ? `${result.combatId}:${resultStep}` : null;
    if (result &&
      !this.appliedCombatIds.has(resultKey) &&
      opponent.peerId === result.attackerPlayerId &&
      result.defendingPlayerId === localPlayerId &&
      result.attackerPlayerId === activePlayerId &&
      combat.id === result.combatId &&
      ['after-first-damage', 'after-regular-damage', 'end', 'complete'].includes(combat.stage) &&
      this.state.blockerDeclaration?.confirmed &&
      this.state.blockerDeclaration.combatId === combat.id &&
      canonicalAssignments(combat.blockerAssignments) !== null &&
      canonicalAssignments(combat.blockerAssignments) ===
        canonicalAssignments(this.state.blockerDeclaration.assignments)) {
      if (!Array.isArray(combat.attackers) ||
        !Array.isArray(combat.attackerSnapshot) ||
        !Array.isArray(combat.blockedAttackerUids) ||
        combat.attackerSnapshot.some((permanent) =>
          !permanent || typeof permanent.uid !== 'string')) {
        this.log('Se rechazó un resultado con estado de combate incompleto.');
        return;
      }
      const declaredAttackers = new Set(combat.attackers || []);
      const snapshotAttackers = (combat.attackerSnapshot || [])
        .filter((permanent) => permanent.attacking)
        .map((permanent) => permanent.uid);
      const observedCombat = this.observedCombats.get(combat.id);
      const observedAttackers = new Map((observedCombat?.attackers || []).map((permanent) =>
        [permanent.uid, permanent]));
      const observedAttackerUids = [...observedAttackers.keys()].sort();
      const declaredAttackerUids = [...declaredAttackers].sort();
      const observedDeclaredUids = [...(observedCombat?.attackerUids || [])].sort();
      const assignedBlocked = [...new Set((combat.blockerAssignments || [])
        .map((entry) => entry.attackerUid))].sort();
      const declaredBlocked = [...(combat.blockedAttackerUids || [])].sort();
      if (!observedCombat ||
        observedCombat.attackerPlayerId !== result.attackerPlayerId ||
        observedCombat.defendingPlayerId !== localPlayerId ||
        !containsOnly(combat.attackers, declaredAttackers) ||
        declaredAttackers.size !== combat.attackers.length ||
        JSON.stringify(declaredAttackerUids) !== JSON.stringify(observedDeclaredUids) ||
        !containsOnly(snapshotAttackers, declaredAttackers) ||
        new Set(snapshotAttackers).size !== snapshotAttackers.length ||
        JSON.stringify([...snapshotAttackers].sort()) !== JSON.stringify(observedAttackerUids) ||
        combat.attackerSnapshot.some((permanent) =>
          !observedAttackers.has(permanent.uid) ||
          combatPermanentSignature(observedAttackers.get(permanent.uid)) !== combatPermanentSignature(permanent)) ||
        new Set(combat.blockedAttackerUids).size !== combat.blockedAttackerUids.length ||
        JSON.stringify(assignedBlocked) !== JSON.stringify(declaredBlocked) ||
        canonicalBlockerOrder(combat.blockerOrder) === null ||
        (observedCombat.blockerOrder &&
          canonicalBlockerOrder(combat.blockerOrder) !== observedCombat.blockerOrder)) {
        this.log('Se rechazó un resultado con una lista de atacantes inconsistente.');
        return;
      }
      const expected = CombatEngine.resolveDamage({
        combatId: combat.id,
        attackerPlayerId: combat.attackerPlayerId,
        defendingPlayerId: combat.defendingPlayerId,
        attackers: combat.attackerSnapshot || [],
        blockers: this.state.battlefield,
        blockerAssignments: this.state.blockerDeclaration.assignments,
        blockedAttackerUids: combat.blockedAttackerUids,
        blockerOrder: combat.blockerOrder,
        damageAssignments: combat.damageAssignments,
        damageStep: resultStep,
      });
      if (expected.legal && canonicalCombatResult(expected.result) !== null &&
        canonicalCombatResult(expected.result) === canonicalCombatResult(result)) {
        this.applyCombatResult(result);
        observedCombat.attackers = (opponent.battlefield || [])
          .filter((permanent) => declaredAttackers.has(permanent.uid) && permanent.attacking)
          .map((permanent) => structuredClone(permanent));
        observedCombat.blockerOrder ||= canonicalBlockerOrder(combat.blockerOrder);
      } else {
        this.log('Se rechazó un resultado de combate que no coincide con la declaración confirmada.');
      }
      return;
    }
    this.renderCombatControls();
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
    document.getElementById('btn-pass-priority')?.addEventListener('click', () => this.passPriority());
    document.getElementById('combat-actions')?.addEventListener('click', (event) => {
      const action = event.target.closest?.('[data-combat-action]')?.dataset.combatAction;
      if (action === 'start') this.startCombat(document.getElementById('combat-defender-select')?.value);
      else if (action === 'confirm-attackers') this.confirmAttackers();
      else if (action === 'declare-blockers') this.showBlockerSelection();
      else if (action === 'confirm-blockers') this.confirmBlockers();
      else if (action === 'assign-damage') this.prepareCombatDamage();
    });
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
    if (!this.state.gameStarted || this.canAct()) {
      if (this.rulesEngine?.state.turnClosed) {
        this.log('Ya no puedes realizar acciones este turno. Termina el turno para continuar.');
        return false;
      }
      return true;
    }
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

  getLandManaColors(card) {
    if (!this.isLand(card)) return [];
    if (Array.isArray(card.produced_mana) && card.produced_mana.length) {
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

  getManaSourceColors(permanent) {
    const landColors = this.getLandManaColors(permanent.card);
    const abilityColors = getSupportedActivatedAbilities(permanent.card)
      .filter((ability) => ability.kind === 'tap-add-mana')
      .map((ability) => ability.color)
      .filter((color) => this.manaColors.includes(color));
    return [...new Set([...landColors, ...abilityColors])];
  }

  togglePermanentTap(permanent) {
    if (!this.requireTurn('Solo puedes girar permanentes durante tu turno.')) return false;
    if (permanent.attacking || permanent.blocking) {
      this.log('No puedes girar o enderezar una criatura mientras participa en combate.');
      return false;
    }
    permanent.tapped = !permanent.tapped;
    this.emitChange();
    return true;
  }

  showCardDetail(card) {
    if (this.onShowCard) {
      this.onShowCard(card);
      return;
    }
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
    for (const permanent of this.state.battlefield) {
      if (CombatEngine.isCreature(permanent) && permanent.enteredThisTurn &&
        !CombatEngine.hasKeyword(permanent, 'haste|prisa')) continue;
      const colors = this.getManaSourceColors(permanent);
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
      const source = this.state.battlefield.find((permanent) => permanent.uid === unit.landUid);
      if (!source || source.tapped) return false;
    }
    for (const unit of plan) {
      const source = this.state.battlefield.find((permanent) => permanent.uid === unit.landUid);
      source.tapped = true;
    }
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
    this.state.combat = null;
    this.state.blockerDeclaration = null;
    this.appliedCombatIds.clear();
    this.observedCombats.clear();
    this.pendingSpellPositions.clear();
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
    this.shuffleLibraryContents();
    this.log('Mazo mezclado.');
    if (emit) this.emitChange();
  }

  shuffleLibraryContents() {
    const arr = this.state.library;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }

  drawCards(count = 1) {
    if (count !== 7) {
      this.log('Robas automáticamente al comenzar tu turno.');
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

    if (this.state.combat && this.state.combat.stage !== 'complete') {
      this.log('Resuelve o confirma el combate antes de terminar el turno.');
      this.emitChange();
      return;
    }

    const playerId = this.getPlayerId() || 'local';
    const result = this.rulesEngine.finishTurn(playerId);
    if (!result.accepted) {
      this.log(result.reason);
      this.emitChange();
      return;
    }

    this.applyEngineEvents(result.events || []);
    this.syncDisplayedRuleState();
    this.log(`Terminaste tu turno. Ahora juega ${this.rulesEngine.state.activePlayerId}.`);
    this.emitChange();
  }

  passPriority() {
    if (!this.rulesEngine) return false;
    const playerId = this.getPlayerId() || 'local';
    const result = this.rulesEngine.passPriority(playerId);
    if (!result.accepted) {
      this.log(result.reason);
      this.emitChange();
      return false;
    }
    if (result.resolved) {
      const label = result.resolved.kind === 'ability' ? 'habilidad' : 'hechizo';
      this.log(`Se resolvió la ${label} superior: ${result.resolved.card.name}.`);
    }
    this.applyEngineEvents(result.events || []);
    this.emitChange();
    return true;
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

  resolveSearchBasicLand(sourceCard) {
    const basics = this.state.library.filter((item) =>
      /\bbasic\b/i.test(item.card.type_line || '') && this.isLand(item.card));
    let chosenUid = basics.length === 1 ? basics[0].uid : null;
    if (basics.length > 1) {
      const choices = basics.map((item, index) => `${index + 1}. ${item.card.name}`).join('\n');
      const selected = Number(prompt(
        `Elige una tierra básica para ${sourceCard.name} (0 para no encontrar ninguna):\n${choices}`,
        '1',
      ));
      if (Number.isInteger(selected) && selected >= 1 && selected <= basics.length) {
        chosenUid = basics[selected - 1].uid;
      }
    }
    if (chosenUid) {
      const index = this.state.library.findIndex((item) => item.uid === chosenUid);
      if (index >= 0) {
        const [item] = this.state.library.splice(index, 1);
        const permanent = this.createBattlefieldPermanent(item.card);
        permanent.tapped = true;
        this.log(`${item.card.name} entró al campo girada por ${sourceCard.name}.`);
      }
    } else {
      this.log(`${sourceCard.name} no encontró una tierra básica.`);
    }
    this.shuffleLibraryContents();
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

  cleanupTurn(discardHand = true) {
    if (discardHand && this.state.hand.length > 7) {
      const discarded = this.state.hand.length - 7;
      const dropped = this.state.hand.splice(7);
      dropped.forEach((item) => this.state.graveyard.push(item));
      this.log(`Limpieza: descartaste ${discarded} carta(s) hasta tener siete.`);
    }
    this.state.battlefield.forEach((c) => {
      c.attacking = false;
      c.attackSelected = false;
      c.blocking = false;
      c.blockingAttackerUid = null;
      c.wasBlocked = false;
      c.enteredThisTurn = false;
    });
    this.state.battlefield.forEach((c) => {
      c.damageMarked = 0;
      c.deathtouchDamageMarked = false;
      c.temporaryModifiers = [];
    });
    this.checkStateBasedActions();
    this.state.combat = null;
    this.state.blockerDeclaration = null;
  }

  checkStateBasedActions() {
    if (this.state.life <= 0) this.log('Acción basada en estado: pierdes con 0 vidas o menos.');
    if (this.state.counters.poison >= 10) this.log('Acción basada en estado: pierdes con diez contadores de veneno.');

    for (let i = this.state.battlefield.length - 1; i >= 0; i -= 1) {
      const bfCard = this.state.battlefield[i];
      const typeLine = (bfCard.card.type_line || '').toLowerCase();
      if (!typeLine.includes('creature') && !typeLine.includes('criatura')) continue;
      const toughness = this.getCreatureToughness(bfCard);
      const lethalMarkedDamage = toughness !== null && (bfCard.damageMarked || 0) >= toughness;
      const lethalDamage = lethalMarkedDamage || bfCard.deathtouchDamageMarked;
      if ((toughness !== null && toughness <= 0) ||
        (lethalDamage && !CombatEngine.hasKeyword(bfCard, 'indestructible'))) {
        this.state.battlefield.splice(i, 1);
        this.state.graveyard.push({ uid: bfCard.uid, card: bfCard.card });
        this.log(`${bfCard.card.name} fue al cementerio por una acción basada en estado.`);
      }
    }
  }

  getCreatureToughness(permanent) {
    return CombatEngine.getToughness(permanent);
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

  addCardToBattlefield(card, x = 60 + Math.random() * 180, y = 60 + Math.random() * 120) {
    if (this.state.gameStarted && !this.requireTurn()) return;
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
      plusOneCounters: 0,
      minusOneCounters: 0,
      temporaryModifiers: [],
      ownerId: this.getPlayerId() || 'local',
      enteredThisTurn: true,
      attacking: false,
      blocking: false,
      damageMarked: 0,
      deathtouchDamageMarked: false,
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
    if (this.state.combat && this.state.combat.stage !== 'complete' &&
      (isLand || !this.isInstant(card))) {
      this.log('Durante el combate solo puedes lanzar instantáneos compatibles.');
      return;
    }
    if (this.state.combat && this.state.combat.stage !== 'complete' &&
      !this.rulesEngine.state.priorityWindow) {
      this.log('No tienes prioridad durante este paso del combate.');
      return;
    }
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

    let targetSpellId = null;
    let targetCreatureUid = null;
    let targetControllerId = null;
    const spellEffect = getSupportedSpellEffect(card);
    if (spellEffect?.kind === 'counter-target-spell') {
      const options = [...this.rulesEngine.state.stack]
        .filter((spell) => spell.kind !== 'ability')
        .reverse();
      if (!options.length) {
        this.log('No hay hechizos en la pila que puedas contrarrestar.');
        return;
      }
      if (options.length === 1) {
        [targetSpellId] = options.map(({ id }) => id);
      } else {
        const choices = options.map((spell, index) =>
          `${index + 1}. ${spell.card.name} (${spell.casterId})`).join('\n');
        const selected = Number(prompt(`Elige el hechizo objetivo:\n${choices}`, '1'));
        if (!Number.isInteger(selected) || selected < 1 || selected > options.length) return;
        targetSpellId = options[selected - 1].id;
      }
    }
    if (spellEffect?.target === 'creature') {
      const targets = [
        ...this.state.battlefield
          .filter((permanent) => CombatEngine.canBeTargetedBy(permanent, card))
          .map((permanent) => ({
            uid: permanent.uid,
            controllerId: permanent.ownerId || permanent.controllerId || playerId,
            name: permanent.card.name,
          })),
        ...this.getOpponentStates().flatMap((opponent) => (opponent.battlefield || [])
          .filter((permanent) => CombatEngine.canBeTargetedBy(permanent, card))
          .map((permanent) => ({
            uid: permanent.uid,
            controllerId: permanent.ownerId || permanent.controllerId || opponent.peerId,
            name: `${permanent.card.name} (${opponent.name || 'oponente'})`,
          }))),
      ];
      if (!targets.length) {
        this.log('No hay criaturas legales para elegir como objetivo.');
        return;
      }
      let selectedTarget = targets[0];
      if (targets.length > 1) {
        const choices = targets.map((target, index) => `${index + 1}. ${target.name}`).join('\n');
        const selected = Number(prompt(`Elige una criatura objetivo:\n${choices}`, '1'));
        if (!Number.isInteger(selected) || selected < 1 || selected > targets.length) return;
        selectedTarget = targets[selected - 1];
      }
      targetCreatureUid = selectedTarget.uid;
      targetControllerId = selectedTarget.controllerId;
    }

    if (!this.payManaCost(card, xValue)) {
      this.emitChange();
      return;
    }
    const actionId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const result = this.rulesEngine.playNonLandCard(
      playerId,
      card,
      actionId,
      targetSpellId,
      uid,
      targetCreatureUid,
      targetControllerId,
    );
    if (!result.legal) {
      this.log(result.reason);
      this.emitChange();
      return;
    }
    const [item] = this.state.hand.splice(idx, 1);
    if (position) this.pendingSpellPositions.set(uid, position);
    if (this.selectedHandUid === uid) this.selectedHandUid = null;
    const targetDescription = targetSpellId
      ? ` apuntando a ${this.rulesEngine.state.stack.find((spell) => spell.id === targetSpellId)?.card.name || 'un hechizo'}`
      : targetCreatureUid
        ? ` apuntando a ${[...this.state.battlefield, ...this.getOpponentStates().flatMap((opponent) =>
          opponent.battlefield || [])].find((permanent) => permanent.uid === targetCreatureUid)?.card.name || 'una criatura'}`
        : '';
    this.log(`Lanzaste ${item.card.name}${targetDescription}; queda en la pila. El maná se pagó automáticamente.`);
    this.syncDisplayedRuleState();
    this.emitChange();
  }

  handleContextAction(action) {
    const idx = this.state.battlefield.findIndex((c) => c.uid === this.contextTargetUid);
    if (idx === -1) return;
    const bfCard = this.state.battlefield[idx];
    if (action === 'block') {
      this.showBlockerSelection(bfCard.uid);
      return;
    }
    if (action === 'activate') {
      this.activatePermanentAbility(bfCard);
      return;
    }
    if (!this.requireTurn()) return;
    if ((bfCard.attacking || bfCard.blocking) &&
      ['flip', 'counter-plus', 'counter-minus', 'to-hand', 'to-graveyard', 'to-exile', 'to-library-top']
        .includes(action)) {
      this.log('No puedes modificar o retirar una criatura mientras participa en combate.');
      return;
    }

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
        if (bfCard.counters && typeof bfCard.counters === 'object') {
          bfCard.counters['+1/+1'] = CombatEngine.getPlusOneCounterCount(bfCard) + 1;
        } else {
          bfCard.plusOneCounters = CombatEngine.getPlusOneCounterCount(bfCard) + 1;
        }
        break;
      case 'counter-minus':
        if (bfCard.counters && typeof bfCard.counters === 'object') {
          bfCard.counters['+1/+1'] = Math.max(0, CombatEngine.getPlusOneCounterCount(bfCard) - 1);
        } else {
          bfCard.plusOneCounters = Math.max(0, CombatEngine.getPlusOneCounterCount(bfCard) - 1);
        }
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
    const combat = this.state.combat;
    const localPlayerId = this.getPlayerId() || 'local';
    if (!combat || combat.stage !== 'attackers' ||
      combat.attackerPlayerId !== localPlayerId ||
      this.rulesEngine?.state.activePlayerId !== localPlayerId) {
      this.log('Solo puedes seleccionar atacantes durante tu declaración de atacantes.');
      return;
    }
    if (bfCard.attackSelected) {
      bfCard.attackSelected = false;
      this.log(`${bfCard.card.name} ya no está seleccionada como atacante.`);
      return;
    }
    const legality = CombatEngine.canAttack(bfCard, localPlayerId);
    if (!legality.legal) {
      this.log(legality.reason);
      return;
    }
    bfCard.attackSelected = true;
    this.log(`${bfCard.card.name} está seleccionada como atacante. Confirma la declaración.`);
  }

  toggleBlock(bfCard) {
    this.showBlockerSelection(bfCard.uid);
  }

  getRemoteState(playerId) {
    return (this.getOpponentStates() || []).find((opponent) => opponent.peerId === playerId);
  }

  openCombatPriorityWindow(step) {
    const combat = this.state.combat;
    const playerId = this.getPlayerId() || 'local';
    if (!combat || !this.rulesEngine) return false;
    const windowId = `${combat.id}:${step}`;
    const result = this.rulesEngine.startPriorityWindow(playerId, {
      id: windowId,
      combatId: combat.id,
      step,
    });
    if (!result.accepted) {
      this.log(result.reason);
      return false;
    }
    combat.priorityWindowId = windowId;
    return true;
  }

  hasCombatDamageSource(combat, damageStep) {
    const defender = this.getRemoteState(combat.defendingPlayerId);
    const attackers = this.state.battlefield.filter((permanent) =>
      combat.attackers.includes(permanent.uid) && permanent.attacking);
    const blockers = (defender?.battlefield || []).filter((permanent) =>
      combat.blockerAssignments.some((entry) => entry.blockerUid === permanent.uid));
    return [...attackers, ...blockers].some((permanent) =>
      CombatEngine.dealsDamageInStep(permanent, damageStep));
  }

  getCombatDamageAssignments(combat, damageStep) {
    const defender = this.getRemoteState(combat.defendingPlayerId);
    const attackers = this.state.battlefield.filter((permanent) =>
      combat.attackers.includes(permanent.uid) && permanent.attacking);
    return CombatEngine.defaultDamageAssignments({
      attackers,
      blockers: defender?.battlefield || [],
      blockerAssignments: combat.blockerAssignments,
      blockerOrder: combat.blockerOrder,
      defendingPlayerId: combat.defendingPlayerId,
      damageStep,
    });
  }

  hasDamageAssignmentDecision(combat, damageStep) {
    const defender = this.getRemoteState(combat.defendingPlayerId);
    const blockerMap = new Map((defender?.battlefield || []).map((blocker) => [blocker.uid, blocker]));
    const attackers = this.state.battlefield.filter((permanent) =>
      combat.attackers.includes(permanent.uid) && permanent.attacking &&
      CombatEngine.dealsDamageInStep(permanent, damageStep));
    for (const attacker of attackers) {
      const assigned = (combat.blockerOrder?.[attacker.uid] ||
        combat.blockerAssignments
          .filter((entry) => entry.attackerUid === attacker.uid)
          .map((entry) => entry.blockerUid))
        .map((uid) => blockerMap.get(uid))
        .filter(Boolean);
      if (!assigned.length) continue;
      const firstBlocker = assigned[0];
      const firstToughness = CombatEngine.getToughness(firstBlocker) ?? 0;
      const alreadyLethal = firstToughness <= 0 ||
        (firstBlocker.damageMarked || 0) >= firstToughness ||
        firstBlocker.deathtouchDamageMarked;
      const firstLethal = alreadyLethal
        ? 0
        : CombatEngine.hasKeyword(attacker, 'deathtouch|toque mortal')
          ? 1
          : firstToughness - (firstBlocker.damageMarked || 0);
      const power = Math.max(0, CombatEngine.getPower(attacker) ?? 0);
      if (assigned.length > 1 && power > 0) return true;
      if (assigned.length === 1 && CombatEngine.hasKeyword(attacker, 'trample|arrollar') &&
        power > firstLethal) return true;
    }
    return false;
  }

  advanceCombatAfterPriority(event) {
    const combat = this.state.combat;
    if (!combat || event.combatId !== combat.id ||
      event.windowId !== `${combat.id}:${event.step}`) return;

    if (event.step === 'beginning-of-combat' && combat.stage === 'beginning') {
      combat.stage = 'attackers';
      this.log('Elige y confirma tus atacantes.');
    } else if (event.step === 'after-attackers' && combat.stage === 'after-attackers') {
      combat.stage = 'blockers';
      this.log('El jugador defensor puede declarar bloqueadoras.');
    } else if (event.step === 'after-blockers' && combat.stage === 'after-blockers') {
      combat.stage = 'damage';
      combat.damageStep = this.hasCombatDamageSource(combat, 'first-strike')
        ? 'first-strike'
        : 'regular';
      if (this.hasCombatDamageSource(combat, combat.damageStep)) {
        if (!this.hasDamageAssignmentDecision(combat, combat.damageStep)) {
          this.resolveCombat(this.getCombatDamageAssignments(combat, combat.damageStep));
          return;
        }
        this.emitChange();
        this.showDamageAssignment();
        return;
      }
      this.resolveCombat([]);
      return;
    } else if (event.step === 'after-first-strike-damage' &&
      combat.stage === 'after-first-damage') {
      combat.damageAssignments = [];
      combat.stage = 'damage';
      combat.damageStep = 'regular';
      if (this.hasCombatDamageSource(combat, 'regular')) {
        if (!this.hasDamageAssignmentDecision(combat, 'regular')) {
          this.resolveCombat(this.getCombatDamageAssignments(combat, 'regular'));
          return;
        }
        this.emitChange();
        this.showDamageAssignment();
        return;
      }
      this.resolveCombat([]);
      return;
    } else if (event.step === 'end-of-combat' && combat.stage === 'end') {
      combat.stage = 'complete';
      this.log('El combate terminó.');
    } else {
      return;
    }
    this.emitChange();
  }

  getIncomingCombat() {
    const localPlayerId = this.getPlayerId() || 'local';
    const activePlayerId = this.rulesEngine?.state.activePlayerId;
    return (this.getOpponentStates() || []).find((opponent) =>
      opponent.peerId === activePlayerId &&
      opponent.combat?.defendingPlayerId === localPlayerId &&
      ['blockers', 'after-blockers', 'damage', 'after-first-damage', 'after-regular-damage', 'end', 'complete']
        .includes(opponent.combat.stage));
  }

  startCombat(defendingPlayerId) {
    const localPlayerId = this.getPlayerId() || 'local';
    if (!this.state.gameStarted || !this.rulesEngine ||
      this.rulesEngine.state.activePlayerId !== localPlayerId ||
      this.rulesEngine.state.turnClosed || this.rulesEngine.state.stack.length ||
      this.rulesEngine.state.priorityWindow || this.state.combat) {
      this.log('Solo el jugador activo puede iniciar un combate.');
      return false;
    }
    const turnOrder = this.rulesEngine.playerIds;
    const opponent = this.getRemoteState(defendingPlayerId);
    if (!turnOrder.includes(defendingPlayerId) || !opponent || defendingPlayerId === localPlayerId) {
      this.log('Selecciona un oponente conectado para iniciar el combate.');
      return false;
    }

    this.state.battlefield.forEach((permanent) => { permanent.attackSelected = false; });
    this.state.combat = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      attackerPlayerId: localPlayerId,
      defendingPlayerId,
      stage: 'beginning',
      attackers: [],
      blockerAssignments: [],
      blockedAttackerUids: [],
      blockerOrder: {},
      damageAssignments: [],
      result: null,
    };
    this.openCombatPriorityWindow('beginning-of-combat');
    this.log('Comienza el combate; ambos jugadores reciben prioridad.');
    this.emitChange();
    return true;
  }

  confirmAttackers() {
    const combat = this.state.combat;
    const localPlayerId = this.getPlayerId() || 'local';
    if (!combat || combat.stage !== 'attackers' ||
      combat.attackerPlayerId !== localPlayerId ||
      this.rulesEngine?.state.activePlayerId !== localPlayerId ||
      this.rulesEngine.state.turnClosed || this.rulesEngine.state.priorityWindow ||
      this.rulesEngine.state.stack.length ||
      this.rulesEngine.state.priorityPlayerId !== localPlayerId) {
      this.log('No puedes confirmar atacantes en este momento.');
      return false;
    }

    const attackerUids = this.state.battlefield
      .filter((permanent) => permanent.attackSelected)
      .map((permanent) => permanent.uid);
    const validation = CombatEngine.validateAttackers({
      activePlayerId: localPlayerId,
      defendingPlayerId: combat.defendingPlayerId,
      battlefield: this.state.battlefield,
      attackerUids,
    });
    if (!validation.legal) {
      this.log(validation.reason);
      return false;
    }

    for (const permanent of this.state.battlefield) {
      permanent.attackSelected = false;
      if (!attackerUids.includes(permanent.uid)) continue;
      permanent.attacking = true;
      permanent.tapped = !CombatEngine.hasKeyword(permanent, 'vigilance|vigilancia');
    }
    combat.attackers = attackerUids;
    combat.stage = 'after-attackers';
    this.openCombatPriorityWindow('after-attackers');
    this.log(`Declaraste ${attackerUids.length} atacante(s). Ambos jugadores reciben prioridad.`);
    this.emitChange();
    return true;
  }

  showBlockerSelection(selectedBlockerUid = '') {
    const incoming = this.getIncomingCombat();
    const localPlayerId = this.getPlayerId() || 'local';
    if (!incoming || incoming.combat.stage !== 'blockers') {
      this.log('No hay una declaración de bloqueadoras pendiente.');
      return;
    }
    if (this.rulesEngine?.state.turnClosed) {
      this.log('El combate ya no acepta declaraciones en este turno.');
      return;
    }

    const combat = incoming.combat;
    let declaration = this.state.blockerDeclaration;
    if (declaration?.combatId !== combat.id) {
      declaration = {
        combatId: combat.id,
        defenderPlayerId: localPlayerId,
        assignments: [],
        confirmed: false,
      };
      this.state.blockerDeclaration = declaration;
    }
    if (declaration.confirmed) {
      this.log('Las bloqueadoras ya fueron confirmadas.');
      return;
    }

    const attackers = incoming.battlefield.filter((permanent) =>
      combat.attackers.includes(permanent.uid) && permanent.attacking);
    const blockers = this.state.battlefield.filter((permanent) =>
      CombatEngine.isCreature(permanent) &&
      (permanent.ownerId || permanent.controllerId) === localPlayerId &&
      !permanent.tapped && !permanent.attacking && !permanent.blocking);
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');
    title.textContent = 'Declarar bloqueadoras';
    body.replaceChildren();

    const selection = document.createElement('div');
    selection.className = 'combat-blocker-selection';
    const blockerSelect = document.createElement('select');
    blockerSelect.className = 'input-select';
    blockerSelect.setAttribute('aria-label', 'Criatura bloqueadora');
    blockers.forEach((blocker) => {
      const option = document.createElement('option');
      option.value = blocker.uid;
      option.textContent = blocker.card.name;
      blockerSelect.appendChild(option);
    });
    if (selectedBlockerUid && blockers.some((item) => item.uid === selectedBlockerUid)) {
      blockerSelect.value = selectedBlockerUid;
    }

    const attackerSelect = document.createElement('select');
    attackerSelect.className = 'input-select';
    attackerSelect.setAttribute('aria-label', 'Atacante que se bloqueará');
    attackers.forEach((attacker) => {
      const option = document.createElement('option');
      option.value = attacker.uid;
      option.textContent = attacker.card.name;
      attackerSelect.appendChild(option);
    });
    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'btn-sm';
    addButton.textContent = 'Asignar bloqueadora';
    addButton.disabled = blockers.length === 0 || attackers.length === 0;
    addButton.addEventListener('click', () => {
      const assignments = [
        ...declaration.assignments,
        { blockerUid: blockerSelect.value, attackerUid: attackerSelect.value },
      ];
      const validation = CombatEngine.validateBlockers({
        defendingPlayerId: localPlayerId,
        attackers,
        blockers: this.state.battlefield,
        assignments,
      });
      if (!validation.legal) {
        this.log(validation.reason);
        return;
      }
      declaration = { ...declaration, assignments: validation.assignments };
      this.state.blockerDeclaration = declaration;
      this.emitChange();
      this.showBlockerSelection();
    });
    selection.append(blockerSelect, attackerSelect, addButton);
    body.appendChild(selection);

    const assignmentsList = document.createElement('div');
    assignmentsList.className = 'combat-assignment-list';
    if (!declaration.assignments.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'Todavía no asignaste bloqueadoras. Puedes confirmar sin bloquear.';
      assignmentsList.appendChild(empty);
    }
    declaration.assignments.forEach((assignment) => {
      const blocker = this.state.battlefield.find((item) => item.uid === assignment.blockerUid);
      const attacker = attackers.find((item) => item.uid === assignment.attackerUid);
      const row = document.createElement('div');
      row.className = 'combat-assignment-row';
      const label = document.createElement('span');
      label.textContent = `${blocker?.card.name || 'Criatura'} bloquea a ${attacker?.card.name || 'atacante'}`;
      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'btn-xs';
      removeButton.textContent = 'Quitar';
      removeButton.addEventListener('click', () => {
        declaration = {
          ...declaration,
          assignments: declaration.assignments.filter((entry) =>
            entry.blockerUid !== assignment.blockerUid),
        };
        this.state.blockerDeclaration = declaration;
        this.emitChange();
        this.showBlockerSelection();
      });
      row.append(label, removeButton);
      assignmentsList.appendChild(row);
    });
    body.appendChild(assignmentsList);

    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.className = 'btn primary bottoming-confirm';
    confirmButton.textContent = 'Confirmar bloqueadoras';
    confirmButton.addEventListener('click', () => this.confirmBlockers());
    body.appendChild(confirmButton);
    overlay.classList.remove('hidden');
  }

  confirmBlockers() {
    const incoming = this.getIncomingCombat();
    const declaration = this.state.blockerDeclaration;
    const localPlayerId = this.getPlayerId() || 'local';
    if (!incoming || incoming.combat.stage !== 'blockers' ||
      declaration?.combatId !== incoming.combat.id ||
      declaration.defenderPlayerId !== localPlayerId ||
      declaration.confirmed || this.rulesEngine?.state.turnClosed ||
      this.rulesEngine?.state.priorityWindow || this.rulesEngine?.state.stack.length) {
      this.log('No puedes confirmar bloqueadoras en este momento.');
      return false;
    }

    const attackers = incoming.battlefield.filter((permanent) =>
      incoming.combat.attackers.includes(permanent.uid) && permanent.attacking);
    const validation = CombatEngine.validateBlockers({
      defendingPlayerId: localPlayerId,
      attackers,
      blockers: this.state.battlefield,
      assignments: declaration.assignments,
    });
    if (!validation.legal) {
      this.log(validation.reason);
      return false;
    }

    declaration.assignments = validation.assignments;
    declaration.confirmed = true;
    for (const assignment of declaration.assignments) {
      const blocker = this.state.battlefield.find((item) => item.uid === assignment.blockerUid);
      blocker.blocking = true;
      blocker.blockingAttackerUid = assignment.attackerUid;
    }
    document.getElementById('modal-overlay').classList.add('hidden');
    this.log(`Confirmaste ${declaration.assignments.length} bloqueadora(s).`);
    this.emitChange();
    return true;
  }

  prepareCombatDamage() {
    const combat = this.state.combat;
    const localPlayerId = this.getPlayerId() || 'local';
    const defender = combat && this.getRemoteState(combat.defendingPlayerId);
    const declaration = defender?.blockerDeclaration;
    if (combat?.stage === 'damage' && combat.attackerPlayerId === localPlayerId) {
      this.showDamageAssignment();
      return true;
    }
    if (!combat || combat.stage !== 'after-blockers' ||
      combat.attackerPlayerId !== localPlayerId ||
      this.rulesEngine?.state.activePlayerId !== localPlayerId ||
      this.rulesEngine?.state.priorityWindow || this.rulesEngine?.state.stack.length ||
      !declaration?.confirmed || declaration.combatId !== combat.id) {
      this.log('Espera a que el jugador defensor confirme sus bloqueadoras.');
      return false;
    }

    const attackers = this.state.battlefield.filter((permanent) =>
      combat.attackers.includes(permanent.uid) && permanent.attacking);
    const validation = CombatEngine.validateBlockers({
      defendingPlayerId: combat.defendingPlayerId,
      attackers,
      blockers: defender.battlefield || [],
      assignments: declaration.assignments,
    });
    if (!validation.legal) {
      this.log(`La declaración de bloqueadoras no es válida: ${validation.reason}`);
      return false;
    }

    combat.blockerAssignments = validation.assignments;
    combat.blockedAttackerUids = [...new Set(validation.assignments.map((entry) => entry.attackerUid))];
    combat.blockerOrder = {};
    for (const assignment of validation.assignments) {
      combat.blockerOrder[assignment.attackerUid] ||= [];
      combat.blockerOrder[assignment.attackerUid].push(assignment.blockerUid);
    }
    combat.stage = 'damage';
    combat.damageStep ||= 'regular';
    combat.damageAssignments = [];
    this.emitChange();
    this.showDamageAssignment();
    return true;
  }

  showDamageAssignment() {
    const combat = this.state.combat;
    if (!combat || combat.stage !== 'damage') return;
    const defender = this.getRemoteState(combat.defendingPlayerId);
    const attackers = this.state.battlefield.filter((permanent) =>
      combat.attackers.includes(permanent.uid) && permanent.attacking &&
      CombatEngine.dealsDamageInStep(permanent, combat.damageStep));
    const blockers = defender?.battlefield || [];
    const defaults = CombatEngine.defaultDamageAssignments({
      attackers,
      blockers,
      blockerAssignments: combat.blockerAssignments,
      blockerOrder: combat.blockerOrder,
      defendingPlayerId: combat.defendingPlayerId,
      damageStep: combat.damageStep,
    });
    const saved = new Map((combat.damageAssignments || []).map((entry) =>
      [entry.playerId
        ? `${entry.attackerUid}\u0000player\u0000${entry.playerId}`
        : `${entry.attackerUid}\u0000${entry.blockerUid}`, entry.amount]));
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');
    title.textContent = combat.damageStep === 'first-strike'
      ? 'Asignar daño de dañar primero'
      : 'Asignar daño de combate';
    body.replaceChildren();

    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = 'Asigna toda la fuerza respetando el orden de bloqueadoras; el daño de este paso se aplica simultáneamente.';
    body.appendChild(note);
    const assignments = new Map(defaults.map((entry) => [
      entry.playerId
        ? `${entry.attackerUid}\u0000player\u0000${entry.playerId}`
        : `${entry.attackerUid}\u0000${entry.blockerUid}`,
      entry.amount,
    ]));

    const persistDraft = () => {
      combat.damageAssignments = [...body.querySelectorAll('[data-damage-attacker]')].map((input) => ({
        attackerUid: input.dataset.damageAttacker,
        ...(input.dataset.damagePlayer
          ? { playerId: input.dataset.damagePlayer }
          : { blockerUid: input.dataset.damageBlocker }),
        amount: input.value.trim() === '' ? Number.NaN : Number(input.value),
      }));
    };

    for (const attacker of attackers) {
      const assigned = (combat.blockerOrder[attacker.uid] || [])
        .map((uid) => blockers.find((item) => item.uid === uid))
        .filter(Boolean);
      const heading = document.createElement('h4');
      const wasBlocked = combat.blockedAttackerUids.includes(attacker.uid);
      heading.textContent = assigned.length
        ? `${attacker.card.name} (${CombatEngine.getPower(attacker)} de fuerza)`
        : wasBlocked
          ? `${attacker.card.name}: fue bloqueada, pero ya no tiene bloqueadoras en el campo`
          : `${attacker.card.name}: sin bloqueadoras, hará daño al jugador defensor`;
      body.appendChild(heading);
      if (!assigned.length) {
        if (wasBlocked && CombatEngine.hasKeyword(attacker, 'trample|arrollar')) {
          this.addPlayerDamageInput({
            body,
            attacker,
            defendingPlayerId: combat.defendingPlayerId,
            saved,
            assignments,
            persistDraft,
          });
        }
        continue;
      }

      const list = document.createElement('div');
      list.className = 'combat-damage-list';
      assigned.forEach((blocker, index) => {
        const row = document.createElement('div');
        row.className = 'combat-assignment-row';
        const orderLabel = document.createElement('span');
        orderLabel.textContent = `${index + 1}. ${blocker.card.name}`;
        const reorder = document.createElement('div');
        reorder.className = 'combat-order-buttons';
        for (const [label, delta] of [['↑', -1], ['↓', 1]]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn-xs';
          button.textContent = label;
          button.setAttribute('aria-label', `${delta < 0 ? 'Subir' : 'Bajar'} orden de ${blocker.card.name}`);
          button.disabled = combat.blockerOrderLocked ||
            index + delta < 0 || index + delta >= assigned.length;
          button.addEventListener('click', () => {
            persistDraft();
            const order = combat.blockerOrder[attacker.uid];
            [order[index], order[index + delta]] = [order[index + delta], order[index]];
            this.showDamageAssignment();
          });
          reorder.appendChild(button);
        }
        const damageInput = document.createElement('input');
        damageInput.className = 'input-text combat-damage-input';
        damageInput.type = 'number';
        damageInput.min = '0';
        damageInput.step = '1';
        damageInput.inputMode = 'numeric';
        damageInput.setAttribute('aria-label', `Daño de ${attacker.card.name} a ${blocker.card.name}`);
        damageInput.dataset.damageAttacker = attacker.uid;
        damageInput.dataset.damageBlocker = blocker.uid;
        const key = `${attacker.uid}\u0000${blocker.uid}`;
        damageInput.value = String(saved.get(key) ?? assignments.get(key) ?? 0);
        damageInput.addEventListener('input', persistDraft);
        row.append(orderLabel, reorder, damageInput);
        list.appendChild(row);
      });
      body.appendChild(list);
      if (CombatEngine.hasKeyword(attacker, 'trample|arrollar')) {
        this.addPlayerDamageInput({
          body,
          attacker,
          defendingPlayerId: combat.defendingPlayerId,
          saved,
          assignments,
          persistDraft,
        });
      }
    }

    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.className = 'btn primary bottoming-confirm';
    confirmButton.textContent = 'Resolver daño';
    confirmButton.addEventListener('click', () => {
      persistDraft();
      this.resolveCombat(combat.damageAssignments);
    });
    body.appendChild(confirmButton);
    overlay.classList.remove('hidden');
  }

  addPlayerDamageInput({ body, attacker, defendingPlayerId, saved, assignments, persistDraft }) {
    const row = document.createElement('div');
    row.className = 'combat-assignment-row';
    const label = document.createElement('span');
    label.textContent = `Daño sobrante al jugador defensor`;
    const input = document.createElement('input');
    input.className = 'input-text combat-damage-input';
    input.type = 'number';
    input.min = '0';
    input.step = '1';
    input.inputMode = 'numeric';
    input.setAttribute('aria-label', `Daño de ${attacker.card.name} al jugador defensor`);
    input.dataset.damageAttacker = attacker.uid;
    input.dataset.damagePlayer = defendingPlayerId;
    const key = `${attacker.uid}\u0000player\u0000${defendingPlayerId}`;
    input.value = String(saved.get(key) ?? assignments.get(key) ?? 0);
    input.addEventListener('input', persistDraft);
    row.append(label, input);
    body.appendChild(row);
  }

  resolveCombat(damageAssignments = this.state.combat?.damageAssignments || []) {
    const combat = this.state.combat;
    const localPlayerId = this.getPlayerId() || 'local';
    const defender = combat && this.getRemoteState(combat.defendingPlayerId);
    if (!combat || combat.stage !== 'damage' ||
      combat.attackerPlayerId !== localPlayerId ||
      this.rulesEngine?.state.activePlayerId !== localPlayerId ||
      this.rulesEngine?.state.priorityWindow || this.rulesEngine?.state.stack.length ||
      !defender?.blockerDeclaration?.confirmed ||
      defender.blockerDeclaration.combatId !== combat.id) {
      this.log('Este combate ya se resolvió o no está bajo tu autoridad.');
      return false;
    }

    if (canonicalAssignments(combat.blockerAssignments) !==
      canonicalAssignments(defender.blockerDeclaration.assignments)) {
      this.log('La declaración de bloqueadoras cambió después de ser confirmada.');
      return false;
    }
    combat.attackerSnapshot = structuredClone(this.state.battlefield.filter((permanent) =>
      combat.attackers.includes(permanent.uid) && permanent.attacking));
    const result = CombatEngine.resolveDamage({
      combatId: combat.id,
      attackerPlayerId: combat.attackerPlayerId,
      defendingPlayerId: combat.defendingPlayerId,
      attackers: combat.attackerSnapshot,
      blockers: defender.battlefield || [],
      blockerAssignments: combat.blockerAssignments,
      blockedAttackerUids: combat.blockedAttackerUids,
      blockerOrder: combat.blockerOrder,
      damageAssignments,
      damageStep: combat.damageStep || 'regular',
    });
    if (!result.legal) {
      this.log(result.reason);
      return false;
    }

    combat.damageAssignments = structuredClone(damageAssignments);
    combat.result = result.result;
    for (const uid of combat.blockedAttackerUids) {
      const attacker = this.state.battlefield.find((item) => item.uid === uid);
      if (attacker) attacker.wasBlocked = true;
    }
    this.applyCombatResult(result.result, false);
    document.getElementById('modal-overlay').classList.add('hidden');
    if (result.result.damageStep === 'first-strike') {
      combat.blockerOrderLocked = true;
      combat.stage = 'after-first-damage';
      this.openCombatPriorityWindow('after-first-strike-damage');
    } else {
      combat.stage = 'end';
      this.openCombatPriorityWindow('end-of-combat');
    }
    this.log(`El daño de ${result.result.damageStep === 'first-strike' ? 'dañar primero' : 'combate normal'} se aplicó simultáneamente.`);
    this.emitChange();
    return true;
  }

  applyCombatResult(result, emit = true) {
    const resultKey = result?.combatId
      ? `${result.combatId}:${result.damageStep || 'regular'}`
      : null;
    if (!resultKey || this.appliedCombatIds.has(resultKey)) return false;
    this.appliedCombatIds.add(resultKey);
    const localPlayerId = this.getPlayerId() || 'local';
    const destroyed = CombatEngine.applyDamage(this.state, localPlayerId, result);
    for (const damage of result.playerDamage) {
      if (damage.playerId === localPlayerId) this.log(`Recibiste ${damage.amount} de daño de combate.`);
    }
    for (const damage of result.creatureDamage) {
      if (damage.controllerId === localPlayerId) {
        this.log(`${damage.amount} de daño de combate marcado en ${damage.creatureUid}.`);
      }
    }
    for (const gain of result.lifeGain || []) {
      if (gain.playerId === localPlayerId) this.log(`Ganaste ${gain.amount} vidas por vínculo vital.`);
    }
    for (const uid of destroyed) this.log(`${uid} fue al cementerio por daño de combate.`);
    if (emit) this.emitChange();
    return true;
  }

  renderCombatControls() {
    const controls = document.getElementById('combat-controls');
    const status = document.getElementById('combat-status');
    const actions = document.getElementById('combat-actions');
    if (!controls || !status || !actions) return;
    actions.replaceChildren();
    status.textContent = '';
    const localPlayerId = this.getPlayerId() || 'local';
    const combat = this.state.combat;
    const createButton = (label, action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-sm';
      button.dataset.combatAction = action;
      button.textContent = label;
      actions.appendChild(button);
    };
    let visible = false;

    if (combat?.attackerPlayerId === localPlayerId) {
      visible = true;
      if (combat.stage === 'beginning') {
        status.textContent = 'Inicio del combate: ambos jugadores reciben prioridad.';
      } else if (combat.stage === 'attackers') {
        status.textContent = 'Selecciona varios atacantes en el campo y confirma.';
        createButton('Confirmar atacantes', 'confirm-attackers');
      } else if (combat.stage === 'after-attackers') {
        status.textContent = 'Declaración de atacantes confirmada; ambos jugadores reciben prioridad.';
      } else if (combat.stage === 'blockers') {
        const defender = this.getRemoteState(combat.defendingPlayerId);
        const declaration = defender?.blockerDeclaration;
        if (declaration?.combatId === combat.id && declaration.confirmed) {
          status.textContent = 'Bloqueadoras confirmadas; preparando prioridad antes del daño.';
        } else {
          status.textContent = 'Esperando la declaración de bloqueadoras.';
        }
      } else if (combat.stage === 'after-blockers') {
        status.textContent = 'Declaración de bloqueadoras confirmada; ambos jugadores reciben prioridad.';
      } else if (combat.stage === 'damage') {
        status.textContent = combat.damageStep === 'first-strike'
          ? 'Asigna el daño del paso de dañar primero.'
          : 'Asigna el daño del paso de daño normal.';
        createButton('Revisar asignación', 'assign-damage');
      } else if (combat.stage === 'after-first-damage') {
        status.textContent = 'Daño de dañar primero aplicado; ambos jugadores reciben prioridad.';
      } else if (combat.stage === 'after-regular-damage' || combat.stage === 'end') {
        status.textContent = 'Daño normal aplicado; ambos jugadores reciben prioridad antes del fin del combate.';
      } else {
        status.textContent = 'Combate terminado.';
      }
    } else {
      const incoming = this.getIncomingCombat();
      if (incoming) {
        visible = true;
        const declaration = this.state.blockerDeclaration;
        if (incoming.combat.stage === 'blockers' &&
          declaration?.combatId === incoming.combat.id && declaration.confirmed) {
          status.textContent = 'Bloqueadoras confirmadas; ambos jugadores reciben prioridad.';
        } else if (incoming.combat.stage === 'blockers') {
          status.textContent = 'Elige qué criaturas bloquean a cada atacante.';
          createButton('Declarar bloqueadoras', 'declare-blockers');
        } else if (incoming.combat.stage === 'after-blockers') {
          status.textContent = 'Declaración de bloqueadoras confirmada; ambos jugadores reciben prioridad.';
        } else if (incoming.combat.stage === 'damage') {
          status.textContent = incoming.combat.damageStep === 'first-strike'
            ? 'El atacante está asignando daño de dañar primero.'
            : 'El atacante está asignando daño normal.';
        } else if (incoming.combat.stage === 'after-first-damage') {
          status.textContent = 'Daño de dañar primero aplicado; ambos jugadores reciben prioridad.';
        } else if (incoming.combat.stage === 'after-regular-damage' || incoming.combat.stage === 'end') {
          status.textContent = 'Daño normal aplicado; ambos jugadores reciben prioridad antes del fin del combate.';
        } else if (incoming.combat.stage === 'complete') {
          status.textContent = 'Combate terminado.';
        }
      }
    }

    if (!visible && this.state.gameStarted && this.rulesEngine &&
      this.rulesEngine.state.activePlayerId === localPlayerId &&
      !this.rulesEngine.state.turnClosed && !combat) {
      const turnOrder = this.rulesEngine.playerIds;
      const opponents = (this.getOpponentStates() || []).filter((opponent) =>
        opponent.peerId !== localPlayerId && turnOrder.includes(opponent.peerId));
      if (opponents.length) {
        visible = true;
        status.textContent = 'Inicia el combate y elige al jugador defensor.';
        const select = document.createElement('select');
        select.id = 'combat-defender-select';
        select.className = 'input-select';
        select.setAttribute('aria-label', 'Jugador defensor');
        opponents.forEach((opponent) => {
          const option = document.createElement('option');
          option.value = opponent.peerId;
          option.textContent = opponent.name || opponent.peerId;
          select.appendChild(option);
        });
        actions.appendChild(select);
        createButton('Iniciar combate', 'start');
      }
    }
    controls.classList.toggle('hidden', !visible);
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

  renderPriorityControls() {
    const controls = document.getElementById('priority-controls');
    const status = document.getElementById('priority-status');
    const stackItems = document.getElementById('stack-items');
    const passButton = document.getElementById('btn-pass-priority');
    if (!controls || !status || !stackItems || !passButton) return;
    const rules = this.rulesEngine?.state;
    const stack = rules?.stack || [];
    const visible = Boolean(this.state.gameStarted && rules && (stack.length || rules.priorityWindow));
    controls.classList.toggle('hidden', !visible);
    stackItems.replaceChildren();
    if (!visible) return;

    const localPlayerId = this.getPlayerId() || 'local';
    const hasPriority = rules.priorityPlayerId === localPlayerId;
    const lastPassedPlayerId = rules.passedPriorityIds?.at(-1);
    const previousPass = lastPassedPlayerId ? `${lastPassedPlayerId} pasó prioridad. ` : '';
    const windowLabel = rules.priorityWindow
      ? `Ventana de combate (${rules.priorityWindow.step}). `
      : '';
    status.textContent = hasPriority
      ? `${windowLabel}${previousPass}Tienes prioridad.`
      : `${windowLabel}${previousPass}Prioridad de ${rules.priorityPlayerId}; esperando su decisión.`;
    passButton.hidden = !hasPriority;
    for (const [index, spell] of [...stack].reverse().entries()) {
      const item = document.createElement('li');
      item.textContent = `${index === 0 ? 'Arriba: ' : ''}${spell.card.name} — ${spell.casterId}`;
      stackItems.appendChild(item);
    }
  }

  render() {
    this.renderCombatControls();
    this.renderPriorityControls();
    const isMyTurn = !this.state.gameStarted || this.canAct();
    const canDrawForTurn = false;
    const drawButton = document.getElementById('btn-draw-card');
    const mobileDrawButton = document.getElementById('mobile-deck-draw');
    const drawButtonTitle = 'La carta del turno se roba automáticamente al comenzar tu turno.';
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
          ? (isMyTurn ? 'Tu turno.' : 'Espera tu turno.')
          : 'Reparte tu mano inicial de siete cartas.';
    }
    document.getElementById('btn-shuffle-library').disabled = this.state.gameStarted && !isMyTurn;
    document.getElementById('btn-untap-all').disabled = this.state.gameStarted && !isMyTurn;
    document.getElementById('btn-create-token').disabled = this.state.gameStarted && !isMyTurn;
    document.querySelectorAll('[data-counter], #life-minus-5, #life-minus-1, #life-plus-1, #life-plus-5')
      .forEach((button) => { button.disabled = this.state.gameStarted && !isMyTurn; });
    const endTurnButton = document.getElementById('btn-end-turn');
    if (endTurnButton) {
      endTurnButton.disabled = !this.state.gameStarted || !this.rulesEngine || !isMyTurn ||
        Boolean(this.state.combat && this.state.combat.stage !== 'complete') ||
        Boolean(this.rulesEngine?.state.stack.length) ||
        this.rulesEngine?.state.priorityPlayerId !== (this.getPlayerId() || 'local');
      endTurnButton.textContent = 'Terminar turno';
      endTurnButton.title = 'Termina tu turno; el siguiente jugador endereza sus permanentes y roba.';
    }

    document.getElementById('player-life').textContent = this.state.life;
    document.getElementById('counter-poison').textContent = this.state.counters.poison;
    document.getElementById('counter-energy').textContent = this.state.counters.energy;
    document.getElementById('counter-tax').textContent = this.state.counters.tax;
    document.getElementById('player-life-glance').textContent = this.state.life;
    document.getElementById('player-poison-glance').textContent = this.state.counters.poison;
    document.getElementById('player-energy-glance').textContent = this.state.counters.energy;
    document.getElementById('player-tax-glance').textContent = this.state.counters.tax;
    document.getElementById('count-library').textContent = this.state.library.length;
    const mobileLibraryCount = document.getElementById('mobile-count-library');
    if (mobileLibraryCount) mobileLibraryCount.textContent = this.state.library.length;
    document.getElementById('count-graveyard').textContent = this.state.graveyard.length;
    document.getElementById('count-exile').textContent = this.state.exile.length;
    document.getElementById('count-command').textContent = this.state.command.length;
    document.getElementById('count-hand').textContent = this.state.hand.length;
    document.getElementById('local-battlefield-count').textContent =
      `${this.state.battlefield.length} permanente${this.state.battlefield.length === 1 ? '' : 's'}`;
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
      if (this.state.gameStarted && !isMyTurn) {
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
        let moveFrame = 0;
        let pendingPointer = null;
        let battlefieldBounds = null;
        let longPressTimer = window.setTimeout(() => {
          longPressed = true;
          this.suppressHandClick = true;
          this.showCardDetail(item.card);
        }, 550);

        const updateDragPreview = () => {
          moveFrame = 0;
          if (!dragging || !preview || !pendingPointer) return;
          const position = pendingPointer;
          pendingPointer = null;
          if ('translate' in preview.style) {
            preview.style.translate = `${position.x - offsetX - cardBounds.left}px ${position.y - offsetY - cardBounds.top}px`;
          } else {
            preview.style.left = `${position.x - offsetX}px`;
            preview.style.top = `${position.y - offsetY}px`;
          }
          const overField = position.x >= battlefieldBounds.left && position.x <= battlefieldBounds.right &&
            position.y >= battlefieldBounds.top && position.y <= battlefieldBounds.bottom;
          battlefield.classList.toggle('drop-target', overField);
        };

        const onMove = (moveEvent) => {
          if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > 8) {
            window.clearTimeout(longPressTimer);
            longPressTimer = null;
            dragging = true;
            battlefieldBounds = battlefield.getBoundingClientRect();
            preview = div.cloneNode(true);
            preview.classList.add('hand-card-drag-preview');
            preview.style.width = `${cardBounds.width}px`;
            preview.style.height = `${cardBounds.height}px`;
            preview.style.left = `${cardBounds.left}px`;
            preview.style.top = `${cardBounds.top}px`;
            preview.style.transform = 'scale(1.05) rotate(-2deg)';
            document.body.appendChild(preview);
            div.classList.add('dragging');
          }
          if (!dragging) return;
          moveEvent.preventDefault();
          pendingPointer = { x: moveEvent.clientX, y: moveEvent.clientY };
          if (!moveFrame) moveFrame = requestAnimationFrame(updateDragPreview);
        };

        const finishDrag = (upEvent, cancelled = false) => {
          if (longPressTimer) window.clearTimeout(longPressTimer);
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onPointerUp, true);
          window.removeEventListener('pointercancel', onPointerCancel, true);
          if (moveFrame) cancelAnimationFrame(moveFrame);
          moveFrame = 0;
          pendingPointer = null;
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
          this.onShowCard?.(item.card);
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
      div.className = `bf-card ${bfCard.tapped ? 'tapped' : ''} ${bfCard.attackSelected ? 'attack-selected' : ''} ${bfCard.attacking ? 'attacking' : ''} ${bfCard.blocking ? 'blocking' : ''}${bfCard.uid === this.selectedBattlefieldUid ? ' selected' : ''}`;
      div.style.left = `${bfCard.x}px`;
      div.style.top = `${bfCard.y}px`;
      const imgSrc = bfCard.flipped ? bfCard.card.backImage : bfCard.card.image;
      const plusOneCounters = CombatEngine.getPlusOneCounterCount(bfCard);
      const otherCounters = bfCard.counters && typeof bfCard.counters === 'object' && !Array.isArray(bfCard.counters)
        ? Object.entries(bfCard.counters)
          .filter(([type, count]) => !/(?:\+1\/\+1|plus.?one)/i.test(type) && Number.isInteger(count) && count > 0)
        : [];
      div.innerHTML = `
        <img src="${imgSrc}" alt="${bfCard.card.name}" />
        ${plusOneCounters > 0 ? `<span class="counter-badge">+${plusOneCounters}/+${plusOneCounters}</span>` : ''}
      `;
      if (otherCounters.length) {
        const counterBadge = document.createElement('span');
        counterBadge.className = 'other-counter-badge';
        counterBadge.textContent = otherCounters
          .map(([type, count]) => `${type} ${count}`)
          .join(' · ');
        div.appendChild(counterBadge);
      }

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
            this.onShowCard?.(bfCard.card);
            return;
          }
          this.togglePermanentTap(bfCard);
          return;
        }
        if (this.isLand(bfCard.card)) this.togglePermanentTap(bfCard);
      });
      div.addEventListener('dblclick', () => {
        if (window.matchMedia('(max-width: 768px)').matches) return;
        if (!this.requireTurn('Solo puedes cambiar permanentes durante tu turno.')) return;
        if (bfCard.attacking || bfCard.blocking) {
          this.log('Quita primero la criatura del combate desde el menú contextual.');
          this.emitChange();
          return;
        }
        this.togglePermanentTap(bfCard);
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
        div.classList.add('dragging-card');
        const bounds = bfEl.getBoundingClientRect();
        const startX = e.clientX - bounds.left - bfCard.x;
        const startY = e.clientY - bounds.top - bfCard.y;
        const initialX = bfCard.x;
        const initialY = bfCard.y;
        const maxX = bfEl.clientWidth - div.offsetWidth;
        const maxY = bfEl.clientHeight - div.offsetHeight;
        const useCompositorTranslate = 'translate' in div.style;
        let moved = false;
        let moveFrame = 0;
        let pendingPointer = null;

        const applyPosition = (point) => {
          const nextX = Math.max(0, Math.min(point.x - bounds.left - startX, maxX));
          const nextY = Math.max(0, Math.min(point.y - bounds.top - startY, maxY));
          moved ||= nextX !== initialX || nextY !== initialY;
          if (nextX === bfCard.x && nextY === bfCard.y) return;
          bfCard.x = nextX;
          bfCard.y = nextY;
          if (useCompositorTranslate) {
            div.style.translate = `${nextX - initialX}px ${nextY - initialY}px`;
          } else {
            div.style.left = `${nextX}px`;
            div.style.top = `${nextY}px`;
          }
        };

        const onMove = (ev) => {
          pendingPointer = { x: ev.clientX, y: ev.clientY };
          if (moveFrame) return;
          moveFrame = requestAnimationFrame(() => {
            moveFrame = 0;
            if (!pendingPointer) return;
            const point = pendingPointer;
            pendingPointer = null;
            applyPosition(point);
          });
        };

        const onUp = (upEvent) => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          div.classList.remove('dragging-card');
          if (moveFrame) cancelAnimationFrame(moveFrame);
          moveFrame = 0;
          pendingPointer = null;
          applyPosition({ x: upEvent.clientX, y: upEvent.clientY });
          if (moved) {
            this.suppressBattlefieldClick = true;
            window.setTimeout(() => {
              this.suppressBattlefieldClick = false;
            }, 350);
          }
          if (moved) this.emitChange();
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      bfEl.appendChild(div);
    });
  }

}
