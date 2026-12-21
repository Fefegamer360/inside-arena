/**
 * Project a Forge seat view into the table's display model.
 * Forge object IDs identify game objects; catalog IDs identify printings.
 */
export class ForgeTableProjection {
  constructor(resolveCard = () => null) {
    this.resolveCard = resolveCard;
    this.positions = new Map();
  }

  project(update, localPlayerId) {
    const view = update?.gameView;
    if (!view || !Array.isArray(view.players) || !Array.isArray(view.zones)) {
      throw new TypeError('Vista de Forge inválida.');
    }
    const player = view.players.find((entry) => entry.id === localPlayerId);
    if (!player) throw new Error('Asiento desconocido.');
    const liveIds = new Set();
    const mapCard = (object) => {
      liveIds.add(object.id);
      if (object.visibility === 'hidden' || object.isFaceDown) {
        return { uid: object.id, flipped: true, card: { name: 'Carta boca abajo' } };
      }
      const identity = object.identity;
      const catalog = this.resolveCard(identity);
      const card = {
        ...(catalog || {}),
        name: identity?.name || catalog?.name || '',
        set: identity?.setCode || catalog?.set || null,
        collector_number: identity?.cardNumber || catalog?.collector_number || null,
        mana_cost: object.manaCost,
        type_line: [...(object.supertypes || []), ...(object.types || []), ...(object.subtypes || [])].join(' '),
        oracle_text: object.text,
        power: object.power,
        toughness: object.toughness,
        keywords: object.keywords || [],
      };
      return {
        uid: object.id, card, ownerId: object.ownerId, controllerId: object.controllerId,
        tapped: object.tapped, flipped: false, attacking: object.isAttacking,
        enteredThisTurn: object.summoningSick, damageMarked: object.damage,
        engineCounters: structuredClone(object.counters || {}),
        attachedTo: object.attachedTo || null,
      };
    };
    const zones = view.zones.map((zone) => ({
      ...zone,
      cards: zone.cards.map(mapCard),
    }));
    const ownZone = (name) => zones.find((zone) => zone.ownerId === localPlayerId && zone.zone === name);
    const battlefield = zones.filter((zone) => zone.zone === 'battlefield').flatMap((zone) => zone.cards);
    for (const permanent of battlefield) {
      if (!this.positions.has(permanent.uid)) {
        const index = this.positions.size;
        this.positions.set(permanent.uid, { x: 60 + (index % 5) * 36, y: 60 + (Math.floor(index / 5) % 4) * 30 });
      }
      Object.assign(permanent, this.positions.get(permanent.uid));
    }
    for (const id of this.positions.keys()) if (!liveIds.has(id)) this.positions.delete(id);
    return {
      life: player.life, counters: structuredClone(player.counters),
      manaPool: structuredClone(player.manaPool), hand: ownZone('hand')?.cards || [],
      libraryCount: ownZone('library')?.count || 0,
      battlefield, graveyard: ownZone('graveyard')?.cards || [],
      exile: ownZone('exile')?.cards || [], command: ownZone('command')?.cards || [],
      turnNumber: view.turn, activePlayerId: view.activePlayerId,
      priorityPlayerId: view.priorityPlayerId, step: view.step,
      stack: structuredClone(view.stack), gameOver: view.gameOver,
      winnerId: view.winnerId, players: structuredClone(view.players), zones,
    };
  }
}
