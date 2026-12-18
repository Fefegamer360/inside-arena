import assert from 'node:assert/strict';
import test from 'node:test';
import { RulesEngine } from '../js/rules-engine.js';

const PLAYERS = ['a', 'b'];
const creature = { name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}' };
const instant = { name: 'Counterspell', type_line: 'Instant', mana_cost: '{U}{U}' };
const land = { name: 'Forest', type_line: 'Basic Land — Forest' };

test('starts with one phase-free turn and gives the first player the turn', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.state.activePlayerId, 'a');
  assert.equal(Object.hasOwn(engine.state, 'stepId'), false);
});

test('only the active player can play cards, regardless of type', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.canPlayCard('a', creature).legal, true);
  assert.equal(engine.canPlayCard('a', instant).legal, true);
  assert.equal(engine.canPlayCard('b', instant).legal, false);
});

test('allows one land before spells, then a late land closes actions for the turn', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.playLand('a', land, 'land-1').legal, true);
  assert.equal(engine.playLand('a', land, 'land-2').legal, false);
  assert.equal(engine.playNonLandCard('a', creature, 'spell-1').legal, true);
  assert.equal(engine.playNonLandCard('a', instant, 'spell-2').legal, true);
  assert.equal(engine.playLand('a', land, 'land-3').legal, false);
  assert.equal(engine.state.landPlays.a, 1);
});

test('a land played after a spell ends further actions until the next turn', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.playNonLandCard('a', creature, 'spell-1').legal, true);
  assert.equal(engine.playLand('a', land, 'land-1').legal, true);
  assert.equal(engine.state.turnClosed, true);
  assert.equal(engine.canPlayCard('a', instant).legal, false);
  assert.equal(engine.finishTurn('a').accepted, true);
  assert.equal(engine.state.turnClosed, false);
  assert.equal(engine.state.activePlayerId, 'b');
  assert.equal(engine.state.turnNumber, 2);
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
