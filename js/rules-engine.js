const NONCREATURE_PERMANENTS = /\b(artifact|enchantment|planeswalker|battle|artefacto|encantamiento|planeswalker|batalla)\b/i;
const SPELL_TYPES = /\b(creature|instant|sorcery|artifact|enchantment|planeswalker|battle|criatura|instantáneo|conjuro|artefacto|encantamiento|batalla)\b/i;

function isLand(card) {
  return /\b(land|tierra)\b/i.test(card?.type_line || '');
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
    if (!snapshot.playerIds.includes(snapshot.state.activePlayerId)) {
      throw new TypeError('El jugador activo recibido no es válido.');
    }
    if (!Number.isInteger(snapshot.state.turnNumber) || snapshot.state.turnNumber < 1) {
      throw new TypeError('El número de turno recibido no es válido.');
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
      turnNumber: snapshot.state.turnNumber,
      landPlays,
      playedNonLand,
      turnClosed: snapshot.state.turnClosed || false,
      revision: snapshot.state.revision || 0,
    };
    engine.events = structuredClone(snapshot.events || []);
    engine.actionIds = new Set(snapshot.actionIds);
    return engine;
  }

  canPlayCard(playerId, card, action = 'cast') {
    if (!this.playerIds.includes(playerId)) return { legal: false, reason: 'Jugador desconocido.' };
    if (playerId !== this.state.activePlayerId) return { legal: false, reason: 'No es tu turno.' };
    if (this.state.turnClosed) return { legal: false, reason: 'Ya no puedes realizar acciones este turno.' };
    if (action === 'play-land' || isLand(card)) {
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

  playNonLandCard(playerId, card, actionId) {
    if (actionId && this.actionIds.has(actionId)) {
      return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    }
    const legality = this.canPlayCard(playerId, card);
    if (!legality.legal) return legality;
    if (!this.acceptActionId(actionId)) return { legal: false, duplicate: true, reason: 'Esta acción ya fue aplicada.' };
    this.state.playedNonLand[playerId] = true;
    this.state.revision += 1;
    this.events = [];
    return { legal: true };
  }

  finishTurn(playerId) {
    if (playerId !== this.state.activePlayerId) {
      return { accepted: false, reason: 'Solo el jugador activo puede terminar su turno.' };
    }
    const endingPlayerId = this.state.activePlayerId;
    this.state.activePlayerId = this.nextPlayer(endingPlayerId);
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

  acceptActionId(actionId) {
    if (!actionId || this.actionIds.has(actionId)) return false;
    this.actionIds.add(actionId);
    return true;
  }
}
