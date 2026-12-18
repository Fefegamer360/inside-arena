import {
  getSupportedActivatedAbilities,
  getSupportedSpellEffect,
} from './oracle-effects.js';

const NONCREATURE_PERMANENTS = /\b(artifact|enchantment|planeswalker|battle|artefacto|encantamiento|planeswalker|batalla)\b/i;
const SPELL_TYPES = /\b(creature|instant|sorcery|artifact|enchantment|planeswalker|battle|criatura|instantáneo|conjuro|artefacto|encantamiento|batalla)\b/i;
const COMBAT_PRIORITY_STEPS = new Set([
  'beginning-of-combat',
  'after-attackers',
  'after-blockers',
  'after-first-strike-damage',
  'end-of-combat',
]);

function isLand(card) {
  return /\b(land|tierra)\b/i.test(card?.type_line || '');
}

function validStackItem(item, index, stack, playerIds) {
  if (!item || typeof item.id !== 'string' || typeof item.cardUid !== 'string') return false;
  if (item.kind === 'ability') {
    return playerIds.includes(item.controllerId) &&
      item.abilityKind === 'search-basic-land' &&
      typeof item.sourceUid === 'string' && item.sourceUid === item.cardUid && item.card &&
      getSupportedActivatedAbilities(item.card).some((ability) => ability.kind === item.abilityKind);
  }
  if (item.kind && item.kind !== 'spell') return false;
  if (!playerIds.includes(item.casterId) || !item.card ||
    JSON.stringify(getSupportedSpellEffect(item.card)) !== JSON.stringify(item.effect)) return false;
  if (item.effect.kind === 'counter-target-spell' &&
    (typeof item.targetSpellId !== 'string' ||
      !stack.slice(0, index).some((entry) => entry.id === item.targetSpellId && entry.kind !== 'ability'))) {
    return false;
  }
  return item.effect.target !== 'creature' ||
    (typeof item.targetCreatureUid === 'string' && playerIds.includes(item.targetControllerId));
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
      priorityPlayerId: firstPlayerId,
      passedPriorityIds: [],
      stack: [],
      priorityWindow: null,
      turnNumber: 1,
      landPlays: Object.fromEntries(playerIds.map((playerId) => [playerId, 0])),
      playedNonLand: Object.fromEntries(playerIds.map((playerId) => [playerId, false])),
      turnClosed: false,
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
    if (!Number.isInteger(snapshot.state.revision) || snapshot.state.revision < 0) {
      throw new TypeError('La revisión del estado de reglas no es válida.');
    }
    if (!snapshot.playerIds.includes(snapshot.state.activePlayerId)) {
      throw new TypeError('El jugador activo recibido no es válido.');
    }
    if (!Number.isInteger(snapshot.state.turnNumber) || snapshot.state.turnNumber < 1) {
      throw new TypeError('El número de turno recibido no es válido.');
    }

    const priorityPlayerId = snapshot.state.priorityPlayerId === undefined
      ? snapshot.state.activePlayerId
      : snapshot.state.priorityPlayerId;
    const passedPriorityIds = snapshot.state.passedPriorityIds === undefined
      ? []
      : snapshot.state.passedPriorityIds;
    const stack = snapshot.state.stack === undefined ? [] : snapshot.state.stack;
    const priorityWindow = snapshot.state.priorityWindow === undefined
      ? null
      : snapshot.state.priorityWindow;
    const events = snapshot.events === undefined ? [] : snapshot.events;
    if (!snapshot.playerIds.includes(priorityPlayerId) ||
      !Array.isArray(passedPriorityIds) ||
      passedPriorityIds.some((id) => !snapshot.playerIds.includes(id)) ||
      new Set(passedPriorityIds).size !== passedPriorityIds.length ||
      !Array.isArray(stack) ||
      passedPriorityIds.length >= snapshot.playerIds.length ||
      (!stack.length && passedPriorityIds.length > 0 && !priorityWindow) ||
      (passedPriorityIds.length > 0 &&
        snapshot.playerIds[(snapshot.playerIds.indexOf(passedPriorityIds.at(-1)) + 1) %
          snapshot.playerIds.length] !== priorityPlayerId) ||
      stack.some((item, index) => !validStackItem(item, index, stack, snapshot.playerIds)) ||
      new Set(stack.map((spell) => spell.id)).size !== stack.length ||
      (priorityWindow !== null && (priorityWindow?.kind !== 'combat' ||
        typeof priorityWindow.id !== 'string' || typeof priorityWindow.combatId !== 'string' ||
        !COMBAT_PRIORITY_STEPS.has(priorityWindow.step) ||
        priorityWindow.id !== `${priorityWindow.combatId}:${priorityWindow.step}`))) {
      throw new TypeError('La prioridad o la pila recibida no es válida.');
    }
    if (!Array.isArray(events) || events.some((event) => {
      if (!event || !['untap', 'draw', 'draw-skipped', 'cleanup', 'spell-resolved', 'spell-countered', 'spell-effect', 'ability-resolved', 'combat-priority-passed']
        .includes(event.type)) return true;
      if (event.playerId && !snapshot.playerIds.includes(event.playerId)) return true;
      if (event.type === 'combat-priority-passed') {
        return typeof event.combatId !== 'string' || typeof event.windowId !== 'string' ||
          !COMBAT_PRIORITY_STEPS.has(event.step) ||
          event.windowId !== `${event.combatId}:${event.step}`;
      }
      if (event.type === 'ability-resolved') {
        return event.abilityKind !== 'search-basic-land' || typeof event.sourceUid !== 'string' ||
          !event.card || !getSupportedActivatedAbilities(event.card)
            .some((ability) => ability.kind === event.abilityKind);
      }
      if (!['spell-resolved', 'spell-countered', 'spell-effect'].includes(event.type)) return false;
      if (event.type === 'spell-effect') {
        const matchingResolution = events.some((candidate) =>
          candidate?.type === 'spell-resolved' &&
          candidate.spell?.effect?.kind === 'temporary-creature-modifier' &&
          candidate.spell.targetCreatureUid === event.targetCreatureUid &&
          candidate.spell.targetControllerId === event.playerId &&
          candidate.spell.casterId === event.casterId &&
          JSON.stringify(candidate.spell.card) === JSON.stringify(event.sourceCard) &&
          JSON.stringify(candidate.spell.effect) === JSON.stringify(event.effect));
        return !snapshot.playerIds.includes(event.playerId) ||
          typeof event.targetCreatureUid !== 'string' ||
          !snapshot.playerIds.includes(event.casterId) || !event.sourceCard || !matchingResolution;
      }
      return !event.spell || typeof event.spell.cardUid !== 'string' ||
        !snapshot.playerIds.includes(event.spell.casterId) ||
        event.playerId !== event.spell.casterId ||
        JSON.stringify(getSupportedSpellEffect(event.spell.card)) !== JSON.stringify(event.spell.effect);
    })) {
      throw new TypeError('Los eventos de reglas recibidos no son válidos.');
    }

    const engine = new RulesEngine(snapshot.playerIds, snapshot.firstPlayerId);
    const landPlays = Object.fromEntries(snapshot.playerIds.map((playerId) => {
      const count = snapshot.state.landPlays?.[playerId] ?? 0;
      if (!Number.isInteger(count) || count < 0) {
        throw new TypeError('El registro de tierras jugadas no es válido.');
      }
      return [playerId, count];
    }));
    const playedNonLand = Object.fromEntries(snapshot.playerIds.map((playerId) => [
      playerId,
      Boolean(snapshot.state.playedNonLand?.[playerId]),
    ]));
    engine.state = {
      activePlayerId: snapshot.state.activePlayerId,
      priorityPlayerId,
      passedPriorityIds: [...passedPriorityIds],
      stack: structuredClone(stack),
      priorityWindow: priorityWindow ? structuredClone(priorityWindow) : null,
      turnNumber: snapshot.state.turnNumber,
      landPlays,
      playedNonLand,
      turnClosed: snapshot.state.turnClosed || false,
      revision: snapshot.state.revision,
    };
    engine.events = structuredClone(events);
    engine.actionIds = new Set(snapshot.actionIds);
    return engine;
  }

  canPlayCard(playerId, card, action = 'cast') {
    if (!this.playerIds.includes(playerId)) return { legal: false, reason: 'Jugador desconocido.' };
    if (card?.layout && card.layout !== 'normal') {
      return {
        legal: false,
        reason: `El diseño multifaz "${card.name}" todavía no tiene soporte de selección y resolución.`,
      };
    }
    if (action === 'play-land' || isLand(card)) {
      if (playerId !== this.state.activePlayerId || playerId !== this.state.priorityPlayerId) {
        return { legal: false, reason: 'Solo el jugador activo puede jugar tierras.' };
      }
      if (this.state.stack.length) return { legal: false, reason: 'No puedes jugar tierras mientras hay hechizos en la pila.' };
      if (this.state.priorityWindow) return { legal: false, reason: 'No puedes jugar tierras durante una ventana de prioridad de combate.' };
      if (this.state.turnClosed) return { legal: false, reason: 'Ya no puedes realizar acciones este turno.' };
      if (!isLand(card)) return { legal: false, reason: 'La carta no es una tierra.' };
      if (this.state.landPlays[playerId] >= 1) {
        return { legal: false, reason: 'Ya jugaste una tierra este turno.' };
      }
      return { legal: true };
    }

    const typeLine = card?.type_line || '';
    if (!SPELL_TYPES.test(typeLine) && !NONCREATURE_PERMANENTS.test(typeLine)) {
      return { legal: false, reason: 'No se reconoce el tipo de carta jugable.' };
    }
    const instant = /\b(instant|instantáneo)\b/i.test(typeLine);
    if (instant) {
      if (playerId !== this.state.priorityPlayerId) {
        return { legal: false, reason: 'No tienes prioridad para lanzar este instantáneo.' };
      }
    } else {
      if (playerId !== this.state.activePlayerId || playerId !== this.state.priorityPlayerId) {
        return { legal: false, reason: 'Este hechizo solo puede lanzarse en tu turno cuando tienes prioridad.' };
      }
      if (this.state.stack.length) {
        return { legal: false, reason: 'Este hechizo solo puede lanzarse con la pila vacía.' };
      }
      if (this.state.priorityWindow) {
        return { legal: false, reason: 'Durante el combate solo puedes lanzar instantáneos.' };
      }
      if (this.state.turnClosed) return { legal: false, reason: 'Ya no puedes realizar acciones este turno.' };
    }
    if (!getSupportedSpellEffect(card)) {
      const oracleText = card.oracle_text?.trim() || 'sin texto Oracle compatible';
      return {
        legal: false,
        reason: `Habilidad sin soporte en ${card.name || 'esta carta'}: ${oracleText}. No se lanzó para evitar resolverla incorrectamente.`,
      };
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
    if (this.state.playedNonLand[playerId]) this.state.turnClosed = true;
    this.state.revision += 1;
    this.events = [];
    return { legal: true };
  }

  playNonLandCard(
    playerId,
    card,
    actionId,
    targetSpellId = null,
    cardUid = actionId,
    targetCreatureUid = null,
    targetControllerId = null,
  ) {
    if (actionId && this.actionIds.has(actionId)) {
      return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    }
    const legality = this.canPlayCard(playerId, card);
    if (!legality.legal) return legality;
    const effect = getSupportedSpellEffect(card);
    if (effect.kind === 'counter-target-spell' &&
      (!targetSpellId || !this.state.stack.some((spell) =>
        spell.id === targetSpellId && spell.kind !== 'ability'))) {
      return { legal: false, reason: 'Elige un hechizo legal en la pila para contrarrestar.' };
    }
    if (effect.target === 'creature' &&
      (!targetCreatureUid || !this.playerIds.includes(targetControllerId))) {
      return { legal: false, reason: 'Elige una criatura legal para este hechizo.' };
    }
    if (!this.acceptActionId(actionId)) return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    const spell = {
      kind: 'spell',
      id: actionId,
      casterId: playerId,
      cardUid,
      card: structuredClone(card),
      effect,
      ...(targetSpellId ? { targetSpellId } : {}),
      ...(targetCreatureUid ? { targetCreatureUid, targetControllerId } : {}),
    };
    this.state.stack.push(spell);
    this.state.priorityPlayerId = playerId;
    this.state.passedPriorityIds = [];
    this.state.playedNonLand[playerId] = true;
    this.state.revision += 1;
    this.events = [];
    return { legal: true, spell };
  }

  activateAbility(playerId, card, sourceUid, actionId, abilityKind) {
    if (actionId && this.actionIds.has(actionId)) {
      return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    }
    if (!this.playerIds.includes(playerId)) return { legal: false, reason: 'Jugador desconocido.' };
    if (playerId !== this.state.priorityPlayerId) {
      return { legal: false, reason: 'No tienes prioridad para activar esta habilidad.' };
    }
    if (typeof sourceUid !== 'string' ||
      !getSupportedActivatedAbilities(card).some((ability) => ability.kind === abilityKind)) {
      return { legal: false, reason: 'La habilidad activada no está implementada.' };
    }
    if (!this.acceptActionId(actionId)) {
      return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    }
    const ability = {
      kind: 'ability',
      id: actionId,
      cardUid: sourceUid,
      sourceUid,
      controllerId: playerId,
      abilityKind,
      card: structuredClone(card),
    };
    this.state.stack.push(ability);
    this.state.priorityPlayerId = playerId;
    this.state.passedPriorityIds = [];
    this.state.revision += 1;
    this.events = [];
    return { legal: true, ability };
  }

  passPriority(playerId) {
    if (playerId !== this.state.priorityPlayerId) {
      return { accepted: false, reason: 'No tienes prioridad.' };
    }
    if (!this.state.stack.length && !this.state.priorityWindow) {
      return { accepted: false, reason: 'No hay hechizos pendientes en la pila.' };
    }

    this.state.passedPriorityIds.push(playerId);
    const nextPlayerId = this.nextPlayer(playerId);
    if (this.state.passedPriorityIds.length < this.playerIds.length) {
      this.state.priorityPlayerId = nextPlayerId;
      this.state.revision += 1;
      this.events = [];
      return { accepted: true, resolved: null };
    }

    if (!this.state.stack.length) {
      const window = this.state.priorityWindow;
      this.state.priorityWindow = null;
      this.state.priorityPlayerId = this.state.activePlayerId;
      this.state.passedPriorityIds = [];
      this.state.revision += 1;
      this.events = [{
        type: 'combat-priority-passed',
        combatId: window.combatId,
        windowId: window.id,
        step: window.step,
      }];
      return { accepted: true, resolved: null, events: this.events };
    }

    const spell = this.state.stack.pop();
    const events = [];
    if (spell.kind === 'ability') {
      events.push({
        type: 'ability-resolved',
        playerId: spell.controllerId,
        sourceUid: spell.sourceUid,
        abilityKind: spell.abilityKind,
        card: spell.card,
      });
    }
    if (spell.kind !== 'ability' && spell.effect.kind === 'counter-target-spell') {
      const targetIndex = this.state.stack.findIndex((item) => item.id === spell.targetSpellId);
      if (targetIndex >= 0) {
        const [counteredSpell] = this.state.stack.splice(targetIndex, 1);
        events.push({
          type: 'spell-countered',
          playerId: counteredSpell.casterId,
          spell: counteredSpell,
        });
      }
    }
    if (spell.kind !== 'ability' && spell.effect.kind === 'temporary-creature-modifier') {
      events.push({
        type: 'spell-effect',
        playerId: spell.targetControllerId,
        casterId: spell.casterId,
        sourceCard: spell.card,
        targetCreatureUid: spell.targetCreatureUid,
        effect: spell.effect,
      });
    }
    if (spell.kind !== 'ability') events.push({ type: 'spell-resolved', playerId: spell.casterId, spell });
    this.state.priorityPlayerId = this.state.activePlayerId;
    this.state.passedPriorityIds = [];
    this.state.revision += 1;
    this.events = events;
    return { accepted: true, resolved: spell, events };
  }

  finishTurn(playerId) {
    if (playerId !== this.state.activePlayerId) {
      return { accepted: false, reason: 'Solo el jugador activo puede terminar su turno.' };
    }
    if (this.state.stack.length || this.state.priorityWindow || this.state.priorityPlayerId !== playerId) {
      return { accepted: false, reason: 'No puedes terminar el turno mientras hay prioridad o hechizos pendientes.' };
    }
    const endingPlayerId = this.state.activePlayerId;
    this.state.activePlayerId = this.nextPlayer(endingPlayerId);
    this.state.priorityPlayerId = this.state.activePlayerId;
    this.state.passedPriorityIds = [];
    this.state.turnNumber += 1;
    this.state.landPlays = Object.fromEntries(this.playerIds.map((id) => [id, 0]));
    this.state.playedNonLand = Object.fromEntries(this.playerIds.map((id) => [id, false]));
    this.state.turnClosed = false;
    this.state.revision += 1;
    this.events = [
      { type: 'cleanup', playerId: endingPlayerId },
      { type: 'untap', playerId: this.state.activePlayerId },
      { type: 'draw', playerId: this.state.activePlayerId },
    ];
    return { accepted: true, events: this.events };
  }

  nextPlayer(playerId) {
    const index = this.playerIds.indexOf(playerId);
    return this.playerIds[(index + 1) % this.playerIds.length];
  }

  startPriorityWindow(playerId, { id, combatId, step } = {}) {
    if (playerId !== this.state.activePlayerId ||
      playerId !== this.state.priorityPlayerId ||
      this.state.stack.length ||
      this.state.priorityWindow ||
      typeof id !== 'string' || typeof combatId !== 'string' ||
      !COMBAT_PRIORITY_STEPS.has(step) || id !== `${combatId}:${step}`) {
      return { accepted: false, reason: 'No se puede iniciar esta ventana de prioridad.' };
    }
    this.state.priorityWindow = { kind: 'combat', id, combatId, step };
    this.state.passedPriorityIds = [];
    this.state.priorityPlayerId = this.state.activePlayerId;
    this.state.revision += 1;
    this.events = [];
    return { accepted: true };
  }

  acceptActionId(actionId) {
    if (!actionId || this.actionIds.has(actionId)) return false;
    this.actionIds.add(actionId);
    return true;
  }
}
