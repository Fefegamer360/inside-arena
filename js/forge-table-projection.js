const CARD_BACK = 'https://upload.wikimedia.org/wikipedia/en/a/aa/Magic_the_gathering-card_back.jpg';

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
    const mapCard = (object) => {
      if (object.visibility === 'hidden' || object.isFaceDown) {
        return { uid: object.id, flipped: true, card: { name: 'Carta boca abajo', image: CARD_BACK, backImage: CARD_BACK } };
      }
      const identity = object.identity;
      const catalog = this.resolveCard(identity);
      const card = {
        ...(catalog || {}),
        image: catalog?.image || CARD_BACK,
        backImage: catalog?.backImage || CARD_BACK,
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
        counters: structuredClone(object.counters || {}),
        attachedTo: object.attachedTo || null,
      };
    };
    const zones = view.zones.map((zone) => ({
      ...zone,
      cards: zone.cards.map(mapCard),
    }));
    const ownZone = (name) => zones.find((zone) => zone.ownerId === localPlayerId && zone.zone === name);
    const battlefield = zones.filter((zone) => zone.zone === 'battlefield').flatMap((zone) => zone.cards);
    const battlefieldIds = new Set(battlefield.map(permanent => permanent.uid));
    for (const id of this.positions.keys()) if (!battlefieldIds.has(id)) this.positions.delete(id);
    const occupied = new Set([...this.positions.values()].map(position => position.x + ',' + position.y));
    for (const permanent of battlefield) {
      if (!this.positions.has(permanent.uid)) {
        let index = 0;
        let position;
        do {
          position = { x: 60 + (index % 5) * 36, y: 60 + Math.floor(index / 5) * 30 };
          index++;
        } while (occupied.has(position.x + ',' + position.y));
        occupied.add(position.x + ',' + position.y);
        this.positions.set(permanent.uid, position);
      }
      Object.assign(permanent, this.positions.get(permanent.uid));
    }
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
