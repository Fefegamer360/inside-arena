export const TURN_STEPS = Object.freeze([
  { id: 'upkeep', phase: 'beginning', label: 'Mantenimiento' },
  { id: 'draw', phase: 'beginning', label: 'Robo' },
  { id: 'precombat-main', phase: 'precombat-main', label: 'Primera fase principal' },
  { id: 'begin-combat', phase: 'combat', label: 'Inicio del combate' },
  { id: 'declare-attackers', phase: 'combat', label: 'Declarar atacantes' },
  { id: 'declare-blockers', phase: 'combat', label: 'Declarar bloqueadores' },
  { id: 'combat-damage', phase: 'combat', label: 'Daño de combate' },
  { id: 'end-combat', phase: 'combat', label: 'Fin del combate' },
  { id: 'postcombat-main', phase: 'postcombat-main', label: 'Segunda fase principal' },
  { id: 'end-step', phase: 'ending', label: 'Paso final' },
  { id: 'cleanup', phase: 'ending', label: 'Limpieza' },
]);

const MAIN_STEPS = new Set(['precombat-main', 'postcombat-main']);
const NONCREATURE_PERMANENTS = /\b(artifact|enchantment|planeswalker|battle|artefacto|encantamiento|planeswalker|batalla)\b/i;
const SPELL_TYPES = /\b(creature|instant|sorcery|artifact|enchantment|planeswalker|battle|criatura|instantáneo|conjuro|artefacto|encantamiento|batalla)\b/i;

function isLand(card) {
  return /\b(land|tierra)\b/i.test(card?.type_line || '');
}

function isInstant(card) {
  return /\b(instant|instantáneo)\b/i.test(card?.type_line || '');
}

function hasFlash(card) {
  return Array.isArray(card?.keywords) &&
    card.keywords.some((keyword) => keyword.toLocaleLowerCase() === 'flash' || keyword.toLocaleLowerCase() === 'destello');
}

export class RulesEngine {
  constructor(playerIds, firstPlayerId = playerIds?.[0]) {
    if (!Array.isArray(playerIds) || playerIds.length === 0 || new Set(playerIds).size !== playerIds.length) {
      throw new TypeError('RulesEngine necesita una lista de jugadores con IDs únicos.');
    }
    if (!playerIds.includes(firstPlayerId)) {
      throw new RangeError('El jugador inicial debe estar en la lista de jugadores.');
    }

    this.playerIds = [...playerIds];
    this.firstPlayerId = firstPlayerId;
    this.actionIds = new Set();
    this.state = {
      activePlayerId: firstPlayerId,
      turnNumber: 1,
      stepId: 'upkeep',
      priorityPlayerId: firstPlayerId,
      passedPlayers: [],
      landPlays: Object.fromEntries(playerIds.map((playerId) => [playerId, 0])),
      stack: [],
      pendingMandatoryActions: [],
      revision: 0,
    };
    this.events = [{ type: 'untap', playerId: firstPlayerId }];
  }

  getSnapshot() {
    return structuredClone({
      playerIds: this.playerIds,
      firstPlayerId: this.firstPlayerId,
      state: this.state,
      events: this.events,
      actionIds: [...this.actionIds],
    });
  }

  static fromSnapshot(snapshot) {
    if (!snapshot?.playerIds?.length || !snapshot.state || !Array.isArray(snapshot.actionIds)) {
      throw new TypeError('El estado de reglas recibido no es válido.');
    }
    const engine = new RulesEngine(snapshot.playerIds, snapshot.firstPlayerId);
    if (!TURN_STEPS.some((step) => step.id === snapshot.state.stepId) ||
      !snapshot.playerIds.includes(snapshot.state.activePlayerId) ||
      (snapshot.state.priorityPlayerId !== null && !snapshot.playerIds.includes(snapshot.state.priorityPlayerId))) {
      throw new TypeError('El estado de turno recibido no es válido.');
    }
    engine.state = structuredClone(snapshot.state);
    engine.events = structuredClone(snapshot.events || []);
    engine.actionIds = new Set(snapshot.actionIds);
    return engine;
  }

  currentStep() {
    return TURN_STEPS.find((step) => step.id === this.state.stepId);
  }

  getPriorityOrder(startPlayerId = this.state.priorityPlayerId) {
    const startIndex = this.playerIds.indexOf(startPlayerId);
    if (startIndex < 0) return [...this.playerIds];
    return this.playerIds.map((_, offset) => this.playerIds[(startIndex + offset) % this.playerIds.length]);
  }

  canPlayCard(playerId, card, action = 'cast') {
    if (!this.playerIds.includes(playerId)) return { legal: false, reason: 'Jugador desconocido.' };
    if (playerId !== this.state.priorityPlayerId) return { legal: false, reason: 'Ese jugador no tiene prioridad.' };
    if (this.state.pendingMandatoryActions.length) {
      return { legal: false, reason: 'Resuelve primero las acciones obligatorias pendientes.' };
    }

    const typeLine = card?.type_line || '';
    const stepIsMain = MAIN_STEPS.has(this.state.stepId);
    const stackIsEmpty = this.state.stack.length === 0;
    if (action === 'play-land' || isLand(card)) {
      if (!isLand(card)) return { legal: false, reason: 'La carta no es una tierra.' };
      if (playerId !== this.state.activePlayerId || !stepIsMain || !stackIsEmpty) {
        return { legal: false, reason: 'Solo puedes jugar tierras en una fase principal con la pila vacía.' };
      }
      if (this.state.landPlays[playerId] >= 1) {
        return { legal: false, reason: 'Ya jugaste una tierra este turno.' };
      }
      return { legal: true };
    }

    const instantSpeed = isInstant(card) || hasFlash(card);
    if (instantSpeed) return { legal: true };
    if (!SPELL_TYPES.test(typeLine) && !NONCREATURE_PERMANENTS.test(typeLine)) {
      return { legal: false, reason: 'No se reconoce el tipo de carta jugable.' };
    }
    if (playerId !== this.state.activePlayerId || !stepIsMain || !stackIsEmpty) {
      return { legal: false, reason: 'Este hechizo solo puede lanzarse en tu fase principal con la pila vacía.' };
    }
    return { legal: true };
  }

  playLand(playerId, card, actionId) {
    if (actionId && this.actionIds.has(actionId)) {
      return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    }
    const legality = this.canPlayCard(playerId, card, 'play-land');
    if (!legality.legal) return legality;
    if (!this.acceptActionId(actionId)) return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    this.state.landPlays[playerId] += 1;
    this.events = [];
    this.state.revision += 1;
    return { legal: true };
  }

  putOnStack(playerId, item, actionId) {
    if (!this.playerIds.includes(playerId)) return { legal: false, reason: 'Jugador desconocido.' };
    if (playerId !== this.state.priorityPlayerId) return { legal: false, reason: 'Ese jugador no tiene prioridad.' };
    if (this.state.pendingMandatoryActions.length) {
      return { legal: false, reason: 'Resuelve primero las acciones obligatorias pendientes.' };
    }
    if (!actionId || this.actionIds.has(actionId)) {
      return { legal: false, duplicate: Boolean(actionId), reason: 'Esta acción ya fue aplicada.' };
    }
    this.actionIds.add(actionId);
    this.state.stack.push({ ...item, actionId, controllerId: playerId });
    this.state.passedPlayers = [];
    this.state.priorityPlayerId = this.nextPlayer(playerId);
    this.events = [];
    this.state.revision += 1;
    return { legal: true };
  }

  setMandatoryActions(actions) {
    this.state.pendingMandatoryActions = actions.map((action) => ({ ...action }));
    this.state.revision += 1;
  }

  resolveMandatoryAction(actionId, playerId = this.state.priorityPlayerId) {
    if (playerId !== this.state.priorityPlayerId) return false;
    const pending = this.state.pendingMandatoryActions.findIndex((action) => action.id === actionId);
    if (pending === -1) return false;
    this.state.pendingMandatoryActions.splice(pending, 1);
    this.state.revision += 1;
    return true;
  }

  passPriority(playerId) {
    if (this.state.priorityPlayerId === null) {
      return { accepted: false, reason: 'No hay prioridad en este paso automático.' };
    }
    if (playerId !== this.state.priorityPlayerId) {
      return { accepted: false, reason: 'Ese jugador no tiene prioridad.' };
    }
    if (this.state.pendingMandatoryActions.length) {
      return { accepted: false, reason: 'Resuelve primero las acciones obligatorias pendientes.' };
    }

    if (!this.state.passedPlayers.includes(playerId)) this.state.passedPlayers.push(playerId);
    const nextToPass = this.getPriorityOrder().find((id) => !this.state.passedPlayers.includes(id));
    if (nextToPass) {
      this.state.priorityPlayerId = nextToPass;
      this.events = [];
      this.state.revision += 1;
      return { accepted: true, nextPlayerId: nextToPass, resolved: null, events: [] };
    }

    this.state.passedPlayers = [];
    this.state.priorityPlayerId = this.state.activePlayerId;
    if (this.state.stack.length) {
      const resolved = this.state.stack.pop();
      this.events = [{ type: 'resolve-stack', item: resolved }];
      this.state.revision += 1;
      return { accepted: true, nextPlayerId: this.state.activePlayerId, resolved, events: this.events };
    }

    this.advanceStep();
    return { accepted: true, nextPlayerId: this.state.priorityPlayerId, resolved: null, events: this.events };
  }

  advanceStep() {
    this.events = this.playerIds.map((playerId) => ({ type: 'empty-mana', playerId }));
    let nextIndex = TURN_STEPS.findIndex((step) => step.id === this.state.stepId) + 1;
    if (nextIndex >= TURN_STEPS.length) nextIndex = 0;

    if (TURN_STEPS[nextIndex].id === 'draw' &&
      this.state.turnNumber === 1 &&
      this.state.activePlayerId === this.firstPlayerId) {
      this.events.push({ type: 'draw-skipped', playerId: this.state.activePlayerId });
      nextIndex += 1;
    }

    if (TURN_STEPS[nextIndex].id === 'cleanup') {
      this.state.stepId = 'cleanup';
      this.state.priorityPlayerId = null;
      this.events.push({ type: 'cleanup', playerId: this.state.activePlayerId });
      this.state.revision += 1;
      return;
    }

    const nextStep = TURN_STEPS[nextIndex];
    this.state.stepId = nextStep.id;
    this.state.priorityPlayerId = nextStep.id === 'declare-blockers'
      ? this.nextPlayer(this.state.activePlayerId)
      : this.state.activePlayerId;
    if (nextStep.id === 'combat-damage') {
      this.state.pendingMandatoryActions = [{
        id: `combat-damage-${this.state.turnNumber}`,
        type: 'combat-damage',
        label: 'Resuelve manualmente el daño y las bajas de combate.',
      }];
      this.events.push({
        type: 'mandatory-action',
        playerId: this.state.activePlayerId,
        action: this.state.pendingMandatoryActions[0],
      });
    }
    if (nextStep.id === 'draw') this.events.push({ type: 'draw', playerId: this.state.activePlayerId });
    this.state.revision += 1;
  }

  finishCleanup() {
    if (this.state.stepId !== 'cleanup') return false;
    if (this.state.pendingMandatoryActions.length) return false;
    const endingPlayerId = this.state.activePlayerId;
    const activeIndex = this.playerIds.indexOf(this.state.activePlayerId);
    this.state.activePlayerId = this.playerIds[(activeIndex + 1) % this.playerIds.length];
    this.state.turnNumber += 1;
    this.state.landPlays = Object.fromEntries(this.playerIds.map((playerId) => [playerId, 0]));
    this.state.stepId = 'upkeep';
    this.state.priorityPlayerId = this.state.activePlayerId;
    this.state.passedPlayers = [];
    this.events = [
      ...this.playerIds.map((playerId) => ({ type: 'empty-mana', playerId })),
      { type: 'cleanup', playerId: endingPlayerId },
      { type: 'untap', playerId: this.state.activePlayerId },
    ];
    this.state.revision += 1;
    return { events: this.events };
  }

  nextPlayer(playerId) {
    const index = this.playerIds.indexOf(playerId);
    return this.playerIds[(index + 1) % this.playerIds.length];
  }

  acceptActionId(actionId) {
    if (!actionId || this.actionIds.has(actionId)) return false;
    this.actionIds.add(actionId);
    return true;
  }
}
