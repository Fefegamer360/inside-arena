import assert from 'node:assert/strict';
import test from 'node:test';
import { RulesEngine } from '../js/rules-engine.js';

const PLAYERS = ['a', 'b'];
const creature = { name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}' };
const instant = {
  name: 'Counterspell',
  type_line: 'Instant',
  mana_cost: '{U}{U}',
  oracle_text: 'Counter target spell.',
};
const land = { name: 'Forest', type_line: 'Basic Land — Forest' };
const growth = {
  name: 'Giant Growth',
  type_line: 'Instant',
  mana_cost: '{G}',
  oracle_text: 'Target creature gets +3/+3 until end of turn.',
};
const wilds = {
  name: 'Evolving Wilds',
  type_line: 'Land',
  oracle_text: '{T}, Sacrifice Evolving Wilds: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
};

test('starts with one phase-free turn and gives the first player the turn', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.state.activePlayerId, 'a');
  assert.equal(Object.hasOwn(engine.state, 'stepId'), false);
});

test('only the active player can cast non-instant spells, while the priority holder may cast instants', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.canPlayCard('a', creature).legal, true);
  assert.equal(engine.canPlayCard('a', instant).legal, true);
  assert.equal(engine.canPlayCard('b', instant).legal, false);
  assert.equal(engine.passPriority('a').accepted, false);
});

test('a spell goes onto the stack and prevents playing a land until it resolves', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.playLand('a', land, 'land-1').legal, true);
  assert.equal(engine.playLand('a', land, 'land-2').legal, false);
  assert.equal(engine.playNonLandCard('a', creature, 'spell-1').legal, true);
  assert.equal(engine.state.stack.length, 1);
  assert.equal(engine.playLand('a', land, 'land-3').legal, false);
  assert.equal(engine.passPriority('a').resolved, null);
  const resolved = engine.passPriority('b');
  assert.equal(resolved.resolved.card.name, creature.name);
  assert.equal(engine.state.stack.length, 0);
  assert.equal(engine.playLand('a', land, 'land-4').legal, false);
  assert.equal(engine.state.landPlays.a, 1);
});

test('a late land closes sorcery actions but does not close instant-speed priority', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.playNonLandCard('a', creature, 'spell-1').legal, true);
  engine.passPriority('a');
  engine.passPriority('b');
  assert.equal(engine.playLand('a', land, 'land-1').legal, true);
  assert.equal(engine.state.turnClosed, true);
  assert.equal(engine.canPlayCard('a', creature).legal, false);
  assert.equal(engine.canPlayCard('a', instant).legal, true);
  assert.equal(engine.finishTurn('a').accepted, true);
  assert.equal(engine.state.turnClosed, false);
  assert.equal(engine.state.activePlayerId, 'b');
  assert.equal(engine.state.turnNumber, 2);
});

test('both players pass priority to resolve the top spell; a counterspell removes its target', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  const original = engine.playNonLandCard('a', creature, 'bear').spell;
  assert.equal(engine.canPlayCard('b', instant).legal, false);
  assert.equal(engine.passPriority('a').accepted, true);
  assert.equal(engine.canPlayCard('b', instant).legal, true);
  assert.equal(engine.playNonLandCard('b', instant, 'counter').legal, false);
  assert.equal(engine.actionIds.has('counter'), false);
  const counter = engine.playNonLandCard('b', instant, 'counter', original.id);
  assert.equal(counter.legal, true);
  assert.equal(engine.state.stack.length, 2);

  engine.passPriority('b');
  const result = engine.passPriority('a');
  assert.equal(result.resolved.card.name, instant.name);
  assert.deepEqual(engine.state.stack, []);
  assert.deepEqual(result.events.map(({ type }) => type), ['spell-countered', 'spell-resolved']);
  assert.equal(engine.state.priorityPlayerId, 'a');
});

test('a response can be countered before the original spell, preserving LIFO order', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  const original = engine.playNonLandCard('a', creature, 'bear').spell;
  engine.passPriority('a');
  const firstCounter = engine.playNonLandCard('b', instant, 'counter-1', original.id).spell;
  engine.passPriority('b');
  const secondCounter = engine.playNonLandCard('a', instant, 'counter-2', firstCounter.id);
  assert.equal(secondCounter.legal, true);

  engine.passPriority('a');
  const result = engine.passPriority('b');
  assert.equal(result.resolved.id, 'counter-2');
  assert.deepEqual(engine.state.stack.map(({ id }) => id), ['bear']);
  assert.equal(engine.state.priorityPlayerId, 'a');
});

test('Giant Growth requires a creature target and places its effect on the stack', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.playNonLandCard('a', growth, 'growth').legal, false);
  const played = engine.playNonLandCard(
    'a',
    growth,
    'growth',
    null,
    'growth-card',
    'bear-uid',
    'b',
  );
  assert.equal(played.legal, true);
  assert.equal(engine.state.stack[0].targetCreatureUid, 'bear-uid');
  engine.passPriority('a');
  const resolved = engine.passPriority('b');
  assert.deepEqual(resolved.events.map(({ type }) => type), ['spell-effect', 'spell-resolved']);
  assert.equal(resolved.events[0].playerId, 'b');
  assert.deepEqual(resolved.events[0].effect, {
    kind: 'temporary-creature-modifier',
    power: 3,
    toughness: 3,
    duration: 'until-end-of-turn',
    target: 'creature',
  });
  assert.doesNotThrow(() => RulesEngine.fromSnapshot(engine.getSnapshot()));
});

test('Evolving Wilds puts its activated ability on the stack and resolves under its controller', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  const activated = engine.activateAbility('a', wilds, 'wilds-uid', 'wilds-activation', 'search-basic-land');
  assert.equal(activated.legal, true);
  assert.equal(engine.state.stack[0].kind, 'ability');
  assert.doesNotThrow(() => RulesEngine.fromSnapshot(engine.getSnapshot()));

  engine.passPriority('a');
  assert.equal(engine.playNonLandCard('b', instant, 'counter', 'wilds-activation').legal, false);
  const resolved = engine.passPriority('b');
  assert.deepEqual(resolved.events.map(({ type }) => type), ['ability-resolved']);
  assert.equal(resolved.events[0].playerId, 'a');
  assert.equal(resolved.events[0].sourceUid, 'wilds-uid');
  assert.doesNotThrow(() => RulesEngine.fromSnapshot(engine.getSnapshot()));
});

test('unsupported Oracle effects are not cast or consumed as if they resolved', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  const unsupported = {
    name: 'Unknown spell',
    type_line: 'Instant',
    oracle_text: 'Target player gains 3 life.',
  };
  assert.equal(engine.canPlayCard('a', unsupported).legal, false);
  assert.equal(engine.state.stack.length, 0);
});

test('rejects synchronized stack snapshots with unsupported or malformed spell data', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  engine.playNonLandCard('a', creature, 'spell-1');
  const unsupported = engine.getSnapshot();
  unsupported.state.stack[0].card.oracle_text = 'Target player gains 3 life.';
  assert.throws(() => RulesEngine.fromSnapshot(unsupported), /pila recibida no es válida/);

  const malformedEvents = engine.getSnapshot();
  malformedEvents.events = [{ type: 'spell-resolved', playerId: 'a', spell: null }];
  assert.throws(() => RulesEngine.fromSnapshot(malformedEvents), /eventos de reglas recibidos no son válidos/);
});

test('finishing a turn untaps and draws for the next player directly', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  const result = engine.finishTurn('a');
  assert.equal(engine.state.activePlayerId, 'b');
  assert.ok(result.events.some((event) => event.type === 'untap' && event.playerId === 'b'));
  assert.ok(result.events.some((event) => event.type === 'draw' && event.playerId === 'b'));
});

test('the first player skips the opening turn draw; later turns draw normally', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.deepEqual(engine.events, [{ type: 'untap', playerId: 'a' }]);
  engine.finishTurn('a');
  engine.finishTurn('b');
  assert.ok(engine.events.some((event) => event.type === 'draw' && event.playerId === 'a'));
});

test('rejects duplicate action IDs and restores simplified snapshots', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.playLand('a', land, 'land-1').legal, true);
  assert.equal(engine.playLand('a', land, 'land-1').duplicate, true);
  const restored = RulesEngine.fromSnapshot(engine.getSnapshot());
  assert.equal(restored.state.landPlays.a, 1);
  assert.equal(restored.state.activePlayerId, 'a');
});

test('combat priority windows allow instant responses and advance only after all players pass', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.startPriorityWindow('a', {
    id: 'combat-1:after-blockers',
    combatId: 'combat-1',
    step: 'after-blockers',
  }).accepted, true);
  assert.equal(engine.canPlayCard('a', creature).legal, false);
  assert.equal(engine.canPlayCard('a', instant).legal, true);
  assert.equal(engine.finishTurn('a').accepted, false);

  engine.passPriority('a');
  assert.equal(engine.canPlayCard('b', instant).legal, true);
  assert.equal(engine.playNonLandCard(
    'b', growth, 'combat-response', null, 'growth-card', 'bear-uid', 'a',
  ).legal, true);
  assert.equal(engine.state.priorityWindow.step, 'after-blockers');
  engine.passPriority('b');
  const resolved = engine.passPriority('a');
  assert.equal(resolved.resolved.card.name, growth.name);
  assert.equal(engine.state.priorityWindow.step, 'after-blockers');
  assert.equal(engine.state.priorityPlayerId, 'a');

  engine.passPriority('a');
  const passed = engine.passPriority('b');
  assert.equal(passed.events[0].type, 'combat-priority-passed');
  assert.equal(passed.events[0].step, 'after-blockers');
  assert.equal(engine.state.priorityWindow, null);
  assert.doesNotThrow(() => RulesEngine.fromSnapshot(engine.getSnapshot()));
});
