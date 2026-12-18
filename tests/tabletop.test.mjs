import assert from 'node:assert/strict';
import test from 'node:test';
import { Tabletop } from '../js/tabletop.js';
import { RulesEngine } from '../js/rules-engine.js';
import { CombatEngine } from '../js/combat-engine.js';

const colors = ['W', 'U', 'B', 'R', 'G', 'C'];

function createTabletop() {
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.manaColors = colors;
  tabletop.state = {
    battlefield: [],
  };
  tabletop.log = () => {};
  return tabletop;
}

test('uses Scryfall production data and never spends one multicolor land twice', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = [{
    uid: 'dual',
    tapped: false,
    card: { type_line: 'Land', produced_mana: ['U', 'G'] },
  }];
  assert.deepEqual(tabletop.getLandManaColors(tabletop.state.battlefield[0].card), ['U', 'G']);
  assert.equal(tabletop.getManaPaymentPlan({ mana_cost: '{U}{G}' }), null);
});

test('a basic land without produced_mana metadata still produces its basic color', () => {
  const tabletop = createTabletop();
  const forest = { type_line: 'Basic Land — Forest', produced_mana: [] };
  assert.deepEqual(tabletop.getLandManaColors(forest), ['G']);
});

test('finds a valid payment using each source once', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = [
    { uid: 'dual', tapped: false, card: { type_line: 'Land', produced_mana: ['U', 'G'] } },
    { uid: 'forest', tapped: false, card: { type_line: 'Land', produced_mana: ['G'] } },
  ];
  const plan = tabletop.getManaPaymentPlan({ mana_cost: '{U}{G}' });
  assert.equal(plan.length, 2);
  assert.deepEqual(new Set(plan.map((unit) => unit.landUid)), new Set(['dual', 'forest']));
  assert.deepEqual(new Set(plan.map((unit) => unit.color)), new Set(['U', 'G']));
});

test('pays only from untapped lands and rejects unsupported snow symbols', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = Array.from({ length: 3 }, (_, index) => ({
    uid: `forest-${index}`,
    tapped: false,
    card: { type_line: 'Land', produced_mana: ['G'] },
  }));
  assert.equal(tabletop.getManaPaymentPlan({ mana_cost: '{X}{G}' }, 2).length, 3);
  assert.equal(tabletop.getManaPaymentPlan({ mana_cost: '{S}' }), null);
  tabletop.state.battlefield[0].tapped = true;
  assert.equal(tabletop.getManaPaymentPlan({ mana_cost: '{X}{G}' }, 2), null);
});

test('automatically taps each selected land when paying a spell cost', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = [
    { uid: 'island', tapped: false, card: { type_line: 'Land', produced_mana: ['U'] } },
    { uid: 'forest', tapped: false, card: { type_line: 'Land', produced_mana: ['G'] } },
  ];
  assert.equal(tabletop.payManaCost({ mana_cost: '{U}{G}' }), true);
  assert.deepEqual(tabletop.state.battlefield.map((land) => land.tapped), [true, true]);
});

test('pays mana with a creature ability and respects summoning sickness', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = [{
    uid: 'elves',
    tapped: false,
    enteredThisTurn: false,
    card: {
      name: 'Llanowar Elves',
      type_line: 'Creature — Elf Druid',
      oracle_text: '{T}: Add {G}.',
      keywords: [],
    },
  }];
  assert.equal(tabletop.payManaCost({ mana_cost: '{G}' }), true);
  assert.equal(tabletop.state.battlefield[0].tapped, true);

  tabletop.state.battlefield[0].tapped = false;
  tabletop.state.battlefield[0].enteredThisTurn = true;
  assert.equal(tabletop.payManaCost({ mana_cost: '{G}' }), false);
  assert.equal(tabletop.state.battlefield[0].tapped, false);
});

test('does not tap any lands when the full cost cannot be paid', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = [{
    uid: 'forest',
    tapped: false,
    card: { type_line: 'Land', produced_mana: ['G'] },
  }];
  assert.equal(tabletop.payManaCost({ mana_cost: '{G}{U}' }), false);
  assert.equal(tabletop.state.battlefield[0].tapped, false);
});

test('London mulligans redraw seven before selecting cards to bottom', () => {
  const tabletop = createTabletop();
  tabletop.state = {
    gameStarted: false,
    openingHandReady: true,
    bottomingHand: false,
    hand: Array.from({ length: 7 }, (_, index) => ({ uid: `hand-${index}`, card: { name: `Card ${index}` } })),
    library: Array.from({ length: 20 }, (_, index) => ({ uid: `deck-${index}`, card: { name: `Deck ${index}` } })),
    mulliganCount: 0,
  };
  tabletop.shuffleLibrary = () => {};
  tabletop.emitChange = () => {};
  tabletop.mulligan();
  assert.equal(tabletop.state.hand.length, 7);
  assert.equal(tabletop.state.mulliganCount, 1);
  assert.equal(tabletop.state.library.length, 20);
});

test('writes each game log entry to desktop and mobile controls', () => {
  const entries = new Map([
    ['game-log', []],
    ['mobile-game-log', []],
  ]);
  const originalDocument = globalThis.document;
  globalThis.document = {
    getElementById: (id) => entries.has(id) ? {
      prepend: (entry) => entries.get(id).push(entry.textContent),
    } : null,
    createElement: () => ({ textContent: '' }),
  };
  try {
    Object.create(Tabletop.prototype).log('Prueba de registro');
    assert.match(entries.get('game-log')[0], /Prueba de registro/);
    assert.equal(entries.get('mobile-game-log')[0], entries.get('game-log')[0]);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test('resolves a public spell for its owner without publishing the private hand', () => {
  const engine = new RulesEngine(['a', 'b'], 'a');
  const card = { name: 'Bear', type_line: 'Creature', oracle_text: '', power: '2', toughness: '2' };
  engine.playNonLandCard('a', card, 'spell-bear', null, 'card-bear');
  engine.passPriority('a');
  const resolution = engine.passPriority('b');

  const tabletop = Object.create(Tabletop.prototype);
  tabletop.getPlayerId = () => 'a';
  tabletop.rulesEngine = engine;
  tabletop.state = {
    life: 20,
    counters: { poison: 0, energy: 0, tax: 0 },
    hand: [{ uid: 'secret', card: { name: 'Hidden card' } }],
    library: [],
    battlefield: [],
    combat: null,
    blockerDeclaration: null,
    graveyard: [],
    exile: [],
    command: [],
    gameStarted: true,
    turnNumber: 1,
  };
  tabletop.pendingSpellPositions = new Map();
  tabletop.log = () => {};
  tabletop.syncDisplayedRuleState = () => {};
  tabletop.createBattlefieldPermanent = (resolvedCard, x, y, uid) => {
    tabletop.state.battlefield.push({ card: resolvedCard, uid, x, y });
  };
  tabletop.checkStateBasedActions = () => {};
  tabletop.applyEngineEvents(resolution.events);

  assert.deepEqual(tabletop.state.battlefield.map(({ uid }) => uid), ['card-bear']);
  const publicState = tabletop.getPublicState();
  assert.equal(Object.hasOwn(publicState, 'hand'), false);
  assert.equal(JSON.stringify(publicState).includes('Hidden card'), false);
});

test('a resolved Counterspell moves both the countered spell and itself to their owners', () => {
  const engine = new RulesEngine(['a', 'b'], 'a');
  const bear = { name: 'Bear', type_line: 'Creature', oracle_text: '', power: '2', toughness: '2' };
  const counterspell = {
    name: 'Counterspell',
    type_line: 'Instant',
    oracle_text: 'Counter target spell.',
  };
  const original = engine.playNonLandCard('a', bear, 'bear', null, 'bear-card').spell;
  engine.passPriority('a');
  engine.playNonLandCard('b', counterspell, 'counter', original.id, 'counter-card');
  engine.passPriority('b');
  const resolution = engine.passPriority('a');

  const createPlayerTable = (playerId) => {
    const tabletop = Object.create(Tabletop.prototype);
    tabletop.getPlayerId = () => playerId;
    tabletop.rulesEngine = engine;
    tabletop.state = { battlefield: [], graveyard: [] };
    tabletop.pendingSpellPositions = new Map();
    tabletop.log = () => {};
    tabletop.syncDisplayedRuleState = () => {};
    return tabletop;
  };
  const playerA = createPlayerTable('a');
  const playerB = createPlayerTable('b');
  playerA.applyEngineEvents(resolution.events);
  playerB.applyEngineEvents(resolution.events);

  assert.deepEqual(playerA.state.graveyard.map(({ uid }) => uid), ['bear-card']);
  assert.deepEqual(playerB.state.graveyard.map(({ uid }) => uid), ['counter-card']);
});

test('Giant Growth applies its temporary stats only on the target controller client', () => {
  const engine = new RulesEngine(['a', 'b'], 'a');
  const growth = {
    name: 'Giant Growth',
    type_line: 'Instant',
    oracle_text: 'Target creature gets +3/+3 until end of turn.',
  };
  engine.playNonLandCard('a', growth, 'growth', null, 'growth-card', 'bear', 'b');
  engine.passPriority('a');
  const resolution = engine.passPriority('b');

  const createPlayerTable = (playerId) => {
    const tabletop = Object.create(Tabletop.prototype);
    tabletop.getPlayerId = () => playerId;
    tabletop.rulesEngine = engine;
    tabletop.state = {
      hand: playerId === 'b' ? Array.from({ length: 8 }, (_, index) => ({ uid: `hand-${index}` })) : [],
      battlefield: playerId === 'b' ? [{
        uid: 'bear',
        card: { name: 'Bear', type_line: 'Creature', power: '2', toughness: '2' },
      }] : [],
      graveyard: [],
    };
    tabletop.pendingSpellPositions = new Map();
    tabletop.log = () => {};
    tabletop.syncDisplayedRuleState = () => {};
    tabletop.checkStateBasedActions = () => {};
    return tabletop;
  };
  const playerA = createPlayerTable('a');
  const playerB = createPlayerTable('b');
  playerA.applyEngineEvents(resolution.events);
  playerB.applyEngineEvents(resolution.events);

  assert.equal(playerA.state.battlefield.length, 0);
  assert.equal(playerA.state.graveyard[0].uid, 'growth-card');
  assert.equal(CombatEngine.getPower(playerB.state.battlefield[0]), 5);
  assert.equal(CombatEngine.getToughness(playerB.state.battlefield[0]), 5);

  const cleanup = engine.finishTurn('a').events.find((event) => event.type === 'cleanup');
  playerB.applyEngineEvents([cleanup]);
  assert.equal(CombatEngine.getPower(playerB.state.battlefield[0]), 2);
  assert.equal(playerB.state.hand.length, 8);
});

test('an Evolving Wilds ability searches, puts the basic land tapped, and removes it from the library', () => {
  const tabletop = Object.create(Tabletop.prototype);
  const forest = {
    name: 'Forest',
    type_line: 'Basic Land — Forest',
    produced_mana: ['G'],
  };
  tabletop.getPlayerId = () => 'a';
  tabletop.state = {
    battlefield: [],
    library: [{ uid: 'forest-card', card: forest }],
    graveyard: [],
  };
  tabletop.log = () => {};
  tabletop.shuffleLibraryContents = () => {};
  tabletop.createBattlefieldPermanent = (card) => {
    const permanent = { uid: 'found-forest', card, tapped: false };
    tabletop.state.battlefield.push(permanent);
    return permanent;
  };

  tabletop.resolveSearchBasicLand({ name: 'Evolving Wilds' });
  assert.equal(tabletop.state.library.length, 0);
  assert.equal(tabletop.state.battlefield[0].card.name, 'Forest');
  assert.equal(tabletop.state.battlefield[0].tapped, true);
});

test('activating Evolving Wilds requires priority and pays its sacrifice cost once accepted', () => {
  const engine = new RulesEngine(['a', 'b'], 'b');
  const wilds = {
    name: 'Evolving Wilds',
    type_line: 'Land',
    oracle_text: '{T}, Sacrifice Evolving Wilds: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
  };
  const permanent = { uid: 'wilds-uid', ownerId: 'a', tapped: false, card: wilds };
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.getPlayerId = () => 'a';
  tabletop.rulesEngine = engine;
  tabletop.state = { battlefield: [permanent], graveyard: [] };
  tabletop.log = () => {};
  tabletop.emitChange = () => {};

  tabletop.activatePermanentAbility(permanent);
  assert.equal(tabletop.state.battlefield.length, 1);
  assert.equal(engine.state.stack.length, 0);

  engine.state.priorityPlayerId = 'a';
  tabletop.activatePermanentAbility(permanent);
  assert.equal(tabletop.state.battlefield.length, 0);
  assert.equal(tabletop.state.graveyard[0].uid, permanent.uid);
  assert.equal(engine.state.stack[0].abilityKind, 'search-basic-land');
});
