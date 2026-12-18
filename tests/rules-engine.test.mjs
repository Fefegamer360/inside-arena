import assert from 'node:assert/strict';
import test from 'node:test';
import { RulesEngine } from '../js/rules-engine.js';

const PLAYERS = ['a', 'b'];
const creature = { name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}' };
const flashCreature = { name: 'Flash Bear', type_line: 'Creature — Bear', keywords: ['Flash'] };
const instant = { name: 'Counterspell', type_line: 'Instant', mana_cost: '{U}{U}' };
const land = { name: 'Forest', type_line: 'Basic Land — Forest' };

function reachStep(engine, wantedStep) {
  while (engine.state.stepId !== wantedStep) {
    if (engine.state.stepId === 'cleanup') {
      engine.finishCleanup();
      continue;
    }
    if (engine.state.pendingMandatoryActions.length) {
      for (const action of engine.state.pendingMandatoryActions) {
        engine.resolveMandatoryAction(action.id, engine.state.priorityPlayerId);
      }
      continue;
    }
    const first = engine.state.priorityPlayerId;
    engine.passPriority(first);
    if (engine.state.priorityPlayerId !== first) engine.passPriority(engine.state.priorityPlayerId);
  }
}

test('starts with untap and gives the first player priority in upkeep', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.deepEqual(engine.events, [{ type: 'untap', playerId: 'a' }]);
  assert.equal(engine.state.stepId, 'upkeep');
  assert.equal(engine.state.priorityPlayerId, 'a');
});

test('skips the starting player draw and draws on the next player turn', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  reachStep(engine, 'precombat-main');
  assert.ok(engine.events.some((event) => event.type === 'draw-skipped'));
  reachStep(engine, 'upkeep');
  assert.equal(engine.state.activePlayerId, 'b');
  reachStep(engine, 'draw');
  assert.ok(engine.events.some((event) => event.type === 'draw' && event.playerId === 'b'));
});

test('allows sorcery-speed cards only in own main phase with an empty stack', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.canPlayCard('a', creature).legal, false);
  reachStep(engine, 'precombat-main');
  assert.equal(engine.canPlayCard('a', creature).legal, true);
  engine.putOnStack('a', { card: instant }, 'spell-1');
  assert.equal(engine.canPlayCard('a', creature).legal, false);
});

test('allows instant and keyword-tagged flash cards at priority', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  assert.equal(engine.canPlayCard('a', instant).legal, true);
  assert.equal(engine.canPlayCard('a', flashCreature).legal, true);
  assert.equal(engine.canPlayCard('b', instant).legal, false);
  engine.passPriority('a');
  assert.equal(engine.canPlayCard('b', instant).legal, true);
});

test('gives the defending player priority in the blocker declaration step', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  reachStep(engine, 'declare-blockers');
  assert.equal(engine.state.priorityPlayerId, 'b');
  assert.equal(engine.canPlayCard('b', instant).legal, true);
  assert.equal(engine.canPlayCard('a', creature).legal, false);
});

test('requires a manual combat-damage confirmation before advancing', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  reachStep(engine, 'combat-damage');
  assert.equal(engine.state.pendingMandatoryActions[0].type, 'combat-damage');
  assert.equal(engine.passPriority('a').accepted, false);
  assert.equal(engine.resolveMandatoryAction(`combat-damage-${engine.state.turnNumber}`), true);
  assert.equal(engine.passPriority('a').accepted, true);
});

test('enforces land timing, once-per-turn limit, and duplicate-action rejection', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  reachStep(engine, 'precombat-main');
  assert.equal(engine.playLand('a', land, 'land-1').legal, true);
  assert.equal(engine.playLand('a', land, 'land-2').legal, false);
  assert.equal(engine.playLand('a', land, 'land-1').duplicate, true);
  assert.equal(engine.state.landPlays.a, 1);
});

test('passes priority in turn order and resolves the stack LIFO', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  engine.putOnStack('a', { card: instant, name: 'first' }, 'spell-1');
  engine.putOnStack('b', { card: instant, name: 'second' }, 'spell-2');
  assert.equal(engine.passPriority('a').nextPlayerId, 'b');
  const second = engine.passPriority('b');
  assert.equal(second.resolved.name, 'second');
  assert.equal(engine.state.stack.length, 1);
  engine.passPriority('a');
  const first = engine.passPriority('b');
  assert.equal(first.resolved.name, 'first');
});

test('blocks priority while mandatory actions remain unresolved', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  engine.setMandatoryActions([{ id: 'trigger-1', label: 'Choose a target' }]);
  assert.equal(engine.passPriority('a').accepted, false);
  assert.equal(engine.resolveMandatoryAction('trigger-1'), true);
  assert.equal(engine.passPriority('a').accepted, true);
});

test('enters cleanup, begins the next player turn, and restores snapshots', () => {
  const engine = new RulesEngine(PLAYERS, 'a');
  reachStep(engine, 'end-step');
  engine.passPriority('a');
  const result = engine.passPriority('b');
  assert.equal(engine.state.stepId, 'cleanup');
  assert.ok(result.events.some((event) => event.type === 'cleanup'));
  const nextTurn = engine.finishCleanup();
  assert.equal(engine.state.activePlayerId, 'b');
  assert.equal(engine.state.turnNumber, 2);
  assert.ok(nextTurn.events.some((event) => event.type === 'untap' && event.playerId === 'b'));
  const restored = RulesEngine.fromSnapshot(engine.getSnapshot());
  assert.equal(restored.state.turnNumber, 2);
  assert.equal(restored.state.activePlayerId, 'b');
});
