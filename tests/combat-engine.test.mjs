import assert from 'node:assert/strict';
import test from 'node:test';
import { CombatEngine } from '../js/combat-engine.js';
import { Tabletop } from '../js/tabletop.js';
import { RulesEngine } from '../js/rules-engine.js';

function creature(uid, ownerId, power, toughness, options = {}) {
  return {
    uid,
    ownerId,
    tapped: false,
    enteredThisTurn: false,
    attacking: false,
    blocking: false,
    damageMarked: 0,
    counters: 0,
    ...options,
    card: {
      name: uid,
      type_line: 'Creature',
      power: String(power),
      toughness: String(toughness),
      oracle_text: '',
      keywords: [],
      ...options.card,
    },
  };
}

function resolveCombat({ attackers, blockers = [], assignments = [], blocked = [], order = {}, damage = [] }) {
  return CombatEngine.resolveDamage({
    combatId: 'combat-1',
    attackerPlayerId: 'attacker',
    defendingPlayerId: 'defender',
    attackers,
    blockers,
    blockerAssignments: assignments,
    blockedAttackerUids: blocked,
    blockerOrder: order,
    damageAssignments: damage,
  });
}

function playerState(battlefield, life = 20) {
  return { life, battlefield: [...battlefield], graveyard: [] };
}

test('2/2 atacante sin bloqueadoras hace 2 puntos de daño al defensor', () => {
  const attacker = creature('attacker-2', 'attacker', 2, 2, { attacking: true });
  const { legal, result } = resolveCombat({ attackers: [attacker] });
  assert.equal(legal, true);

  const defender = playerState([]);
  CombatEngine.applyDamage(defender, 'defender', result);
  assert.equal(defender.life, 18);
});

test('2/2 bloqueada por una 2/2 destruye ambas criaturas', () => {
  const attacker = creature('attacker-2', 'attacker', 2, 2, { attacking: true });
  const blocker = creature('blocker-2', 'defender', 2, 2);
  const { legal, result } = resolveCombat({
    attackers: [attacker],
    blockers: [blocker],
    assignments: [{ attackerUid: attacker.uid, blockerUid: blocker.uid }],
    blocked: [attacker.uid],
    order: { [attacker.uid]: [blocker.uid] },
    damage: [{ attackerUid: attacker.uid, blockerUid: blocker.uid, amount: 2 }],
  });
  assert.equal(legal, true);

  const attackerState = playerState([attacker]);
  const defenderState = playerState([blocker]);
  CombatEngine.applyDamage(attackerState, 'attacker', result);
  CombatEngine.applyDamage(defenderState, 'defender', result);
  assert.deepEqual(attackerState.graveyard.map(({ uid }) => uid), [attacker.uid]);
  assert.deepEqual(defenderState.graveyard.map(({ uid }) => uid), [blocker.uid]);
});

test('3/3 bloqueada por una 1/1 destruye la bloqueadora y conserva daño marcado', () => {
  const attacker = creature('attacker-3', 'attacker', 3, 3, { attacking: true });
  const blocker = creature('blocker-1', 'defender', 1, 1);
  const { result } = resolveCombat({
    attackers: [attacker],
    blockers: [blocker],
    assignments: [{ attackerUid: attacker.uid, blockerUid: blocker.uid }],
    blocked: [attacker.uid],
    order: { [attacker.uid]: [blocker.uid] },
    damage: [{ attackerUid: attacker.uid, blockerUid: blocker.uid, amount: 3 }],
  });
  const attackerState = playerState([attacker]);
  const defenderState = playerState([blocker]);
  CombatEngine.applyDamage(attackerState, 'attacker', result);
  CombatEngine.applyDamage(defenderState, 'defender', result);
  assert.equal(attackerState.battlefield[0].damageMarked, 1);
  assert.deepEqual(defenderState.graveyard.map(({ uid }) => uid), [blocker.uid]);
});

test('1/1 bloqueada por una 3/3 muere y la bloqueadora sobrevive', () => {
  const attacker = creature('attacker-1', 'attacker', 1, 1, { attacking: true });
  const blocker = creature('blocker-3', 'defender', 3, 3);
  const { result } = resolveCombat({
    attackers: [attacker],
    blockers: [blocker],
    assignments: [{ attackerUid: attacker.uid, blockerUid: blocker.uid }],
    blocked: [attacker.uid],
    order: { [attacker.uid]: [blocker.uid] },
    damage: [{ attackerUid: attacker.uid, blockerUid: blocker.uid, amount: 1 }],
  });
  const attackerState = playerState([attacker]);
  const defenderState = playerState([blocker]);
  CombatEngine.applyDamage(attackerState, 'attacker', result);
  CombatEngine.applyDamage(defenderState, 'defender', result);
  assert.deepEqual(attackerState.graveyard.map(({ uid }) => uid), [attacker.uid]);
  assert.equal(defenderState.battlefield[0].damageMarked, 1);
});

test('4/4 puede asignar daño letal a dos bloqueadoras 2/2 en orden', () => {
  const attacker = creature('attacker-4', 'attacker', 4, 4, { attacking: true });
  const first = creature('blocker-a', 'defender', 2, 2);
  const second = creature('blocker-b', 'defender', 2, 2);
  const { legal, result } = resolveCombat({
    attackers: [attacker],
    blockers: [first, second],
    assignments: [
      { attackerUid: attacker.uid, blockerUid: first.uid },
      { attackerUid: attacker.uid, blockerUid: second.uid },
    ],
    blocked: [attacker.uid],
    order: { [attacker.uid]: [first.uid, second.uid] },
    damage: [
      { attackerUid: attacker.uid, blockerUid: first.uid, amount: 2 },
      { attackerUid: attacker.uid, blockerUid: second.uid, amount: 2 },
    ],
  });
  assert.equal(legal, true);
  const defenderState = playerState([first, second]);
  CombatEngine.applyDamage(defenderState, 'defender', result);
  assert.deepEqual(new Set(defenderState.graveyard.map(({ uid }) => uid)), new Set([first.uid, second.uid]));
});

test('rechaza asignar daño a la segunda bloqueadora antes de daño letal a la primera', () => {
  const attacker = creature('attacker-4', 'attacker', 4, 4, { attacking: true });
  const first = creature('blocker-a', 'defender', 2, 2);
  const second = creature('blocker-b', 'defender', 2, 2);
  const result = resolveCombat({
    attackers: [attacker],
    blockers: [first, second],
    assignments: [
      { attackerUid: attacker.uid, blockerUid: first.uid },
      { attackerUid: attacker.uid, blockerUid: second.uid },
    ],
    blocked: [attacker.uid],
    order: { [attacker.uid]: [first.uid, second.uid] },
    damage: [
      { attackerUid: attacker.uid, blockerUid: first.uid, amount: 1 },
      { attackerUid: attacker.uid, blockerUid: second.uid, amount: 3 },
    ],
  });
  assert.equal(result.legal, false);
});

test('solo vuelo o alcance puede bloquear a una criatura con vuelo', () => {
  const attacker = creature('flying-attacker', 'attacker', 2, 2, {
    attacking: true,
    card: { keywords: ['Flying'] },
  });
  const groundBlocker = creature('ground-blocker', 'defender', 2, 2);
  const flyingBlocker = creature('flying-blocker', 'defender', 2, 2, {
    card: { keywords: ['Flying'] },
  });
  const reachBlocker = creature('reach-blocker', 'defender', 2, 2, {
    card: { keywords: ['Reach'] },
  });

  assert.equal(CombatEngine.validateBlockers({
    defendingPlayerId: 'defender',
    attackers: [attacker],
    blockers: [groundBlocker],
    assignments: [{ attackerUid: attacker.uid, blockerUid: groundBlocker.uid }],
  }).legal, false);
  for (const blocker of [flyingBlocker, reachBlocker]) {
    assert.equal(CombatEngine.validateBlockers({
      defendingPlayerId: 'defender',
      attackers: [attacker],
      blockers: [blocker],
      assignments: [{ attackerUid: attacker.uid, blockerUid: blocker.uid }],
    }).legal, true);
  }
});

test('does not infer a keyword from a mere Oracle text mention', () => {
  const permanent = creature('text-only', 'attacker', 2, 2, {
    card: { oracle_text: 'This creature can be blocked by creatures with flying.' },
  });
  assert.equal(CombatEngine.hasKeyword(permanent, 'flying'), false);
});

test('rechaza declarar atacante girada, con mareo o con defensor; acepta prisa', () => {
  assert.equal(CombatEngine.canAttack(creature('tapped', 'attacker', 2, 2, { tapped: true }), 'attacker').legal, false);
  assert.equal(CombatEngine.canAttack(creature('new', 'attacker', 2, 2, { enteredThisTurn: true }), 'attacker').legal, false);
  assert.equal(CombatEngine.canAttack(creature('haste', 'attacker', 2, 2, {
    enteredThisTurn: true,
    card: { oracle_text: 'Prisa' },
  }), 'attacker').legal, true);
  assert.equal(CombatEngine.canAttack(creature('defender', 'attacker', 2, 2, {
    card: { oracle_text: 'Defensor' },
  }), 'attacker').legal, false);
});

test('solo pueden atacar criaturas controladas por el jugador activo', () => {
  assert.equal(CombatEngine.canAttack(creature('opponent-creature', 'defender', 2, 2), 'attacker').legal, false);
});

test('una bloqueadora no puede bloquear dos atacantes diferentes', () => {
  const attackers = [
    creature('attacker-a', 'attacker', 2, 2, { attacking: true }),
    creature('attacker-b', 'attacker', 2, 2, { attacking: true }),
  ];
  const blocker = creature('blocker', 'defender', 2, 2);
  const result = CombatEngine.validateBlockers({
    defendingPlayerId: 'defender',
    attackers,
    blockers: [blocker],
    assignments: [
      { attackerUid: 'attacker-a', blockerUid: blocker.uid },
      { attackerUid: 'attacker-b', blockerUid: blocker.uid },
    ],
  });
  assert.equal(result.legal, false);
});

test('el daño simultáneo se aplica a todas las criaturas antes de las acciones basadas en estado', () => {
  const first = creature('first', 'defender', 1, 1);
  const second = creature('second', 'defender', 1, 1);
  const state = playerState([first, second]);
  CombatEngine.applyDamage(state, 'defender', {
    playerDamage: [],
    creatureDamage: [
      { controllerId: 'defender', creatureUid: first.uid, amount: 1 },
      { controllerId: 'defender', creatureUid: second.uid, amount: 1 },
    ],
  });
  assert.deepEqual(new Set(state.graveyard.map(({ uid }) => uid)), new Set([first.uid, second.uid]));
  assert.deepEqual(state.battlefield, []);
});

test('un atacante conserva el estado de bloqueado aunque la bloqueadora abandone el campo', () => {
  const attacker = creature('blocked-attacker', 'attacker', 2, 2, { attacking: true });
  const result = resolveCombat({
    attackers: [attacker],
    assignments: [{ attackerUid: attacker.uid, blockerUid: 'departed-blocker' }],
    blocked: [attacker.uid],
  });
  assert.equal(result.legal, true);
  assert.deepEqual(result.result.playerDamage, []);
  assert.deepEqual(result.result.blockedAttackerUids, [attacker.uid]);
});

test('vigilancia deja enderezada a la atacante cuando se confirman atacantes', () => {
  const vigilant = creature('vigilant', 'attacker', 2, 2, {
    attackSelected: true,
    card: { keywords: ['Vigilance'] },
  });
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.state = {
    gameStarted: true,
    battlefield: [vigilant],
    combat: {
      id: 'combat-vigilance',
      attackerPlayerId: 'attacker',
      defendingPlayerId: 'defender',
      stage: 'attackers',
    },
  };
  tabletop.rulesEngine = new RulesEngine(['attacker', 'defender'], 'attacker');
  tabletop.getPlayerId = () => 'attacker';
  tabletop.log = () => {};
  tabletop.emitChange = () => {};

  assert.equal(tabletop.confirmAttackers(), true);
  assert.equal(vigilant.attacking, true);
  assert.equal(vigilant.tapped, false);
});

test('permite seleccionar y confirmar varios atacantes juntos', () => {
  const attackers = [
    creature('attacker-a', 'attacker', 2, 2, { attackSelected: true }),
    creature('attacker-b', 'attacker', 3, 3, { attackSelected: true }),
  ];
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.state = {
    gameStarted: true,
    battlefield: attackers,
    combat: {
      id: 'combat-multiple',
      attackerPlayerId: 'attacker',
      defendingPlayerId: 'defender',
      stage: 'attackers',
    },
  };
  tabletop.rulesEngine = new RulesEngine(['attacker', 'defender'], 'attacker');
  tabletop.getPlayerId = () => 'attacker';
  tabletop.log = () => {};
  tabletop.emitChange = () => {};

  assert.equal(tabletop.confirmAttackers(), true);
  assert.deepEqual(tabletop.state.combat.attackers, attackers.map(({ uid }) => uid));
  assert.equal(attackers.every(({ attacking }) => attacking), true);
});

test('el daño marcado se limpia en la limpieza, no al aplicar el daño', () => {
  const attacker = creature('damaged', 'attacker', 3, 3, {
    attacking: true,
    damageMarked: 2,
    wasBlocked: true,
  });
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.state = {
    hand: [],
    battlefield: [attacker],
    graveyard: [],
    combat: { stage: 'complete' },
    blockerDeclaration: { confirmed: true },
  };
  tabletop.log = () => {};

  tabletop.cleanupTurn();
  assert.equal(attacker.damageMarked, 0);
  assert.equal(attacker.attacking, false);
  assert.equal(attacker.wasBlocked, false);
  assert.equal(tabletop.state.combat, null);
});

test('un resultado remoto aplica daño a la defensora una sola vez', () => {
  const blockedAttacker = creature('blocked-attacker', 'attacker', 2, 2, { attacking: true });
  const openAttacker = creature('open-attacker', 'attacker', 2, 2, { attacking: true });
  const blocker = creature('blocker-2', 'defender', 2, 2);
  const blockerAssignments = [{ attackerUid: blockedAttacker.uid, blockerUid: blocker.uid }];
  const damageAssignments = [{
    attackerUid: blockedAttacker.uid,
    blockerUid: blocker.uid,
    amount: 2,
  }];
  const outcome = resolveCombat({
    attackers: [blockedAttacker, openAttacker],
    blockers: [blocker],
    assignments: blockerAssignments,
    blocked: [blockedAttacker.uid],
    order: { [blockedAttacker.uid]: [blocker.uid] },
    damage: damageAssignments,
  });
  assert.equal(outcome.legal, true);
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.state = {
    life: 20,
    battlefield: [blocker],
    graveyard: [],
    blockerDeclaration: {
      combatId: 'combat-1',
      defenderPlayerId: 'defender',
      assignments: blockerAssignments,
      confirmed: true,
    },
  };
  tabletop.rulesEngine = new RulesEngine(['attacker', 'defender'], 'attacker');
  tabletop.getPlayerId = () => 'defender';
  tabletop.appliedCombatIds = new Set();
  tabletop.observedCombats = new Map([['combat-1', {
    attackerPlayerId: 'attacker',
    defendingPlayerId: 'defender',
    attackers: [blockedAttacker, openAttacker],
  }]]);
  const logEntries = [];
  tabletop.log = (message) => logEntries.push(message);
  tabletop.emitChange = () => {};
  tabletop.renderCombatControls = () => {};
  const remoteResult = {
    ...outcome.result,
  };
  const opponent = {
    peerId: 'attacker',
    combat: {
      id: 'combat-1',
      stage: 'complete',
      attackerPlayerId: 'attacker',
      defendingPlayerId: 'defender',
      attackers: [blockedAttacker.uid, openAttacker.uid],
      attackerSnapshot: [blockedAttacker, openAttacker],
      blockerAssignments,
      blockedAttackerUids: [blockedAttacker.uid],
      blockerOrder: { [blockedAttacker.uid]: [blocker.uid] },
      damageAssignments,
      result: remoteResult,
    },
  };

  tabletop.syncOpponentCombatState(opponent);
  tabletop.syncOpponentCombatState(opponent);
  assert.equal(tabletop.state.life, 18, logEntries.join('\n'));
  assert.deepEqual(tabletop.state.graveyard.map(({ uid }) => uid), [blocker.uid]);
});

test('rechaza resultados remotos modificados después de confirmar el combate', () => {
  const attacker = creature('attacker', 'attacker', 2, 2, { attacking: true });
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.state = {
    life: 20,
    battlefield: [],
    graveyard: [],
    blockerDeclaration: {
      combatId: 'combat-forged',
      defenderPlayerId: 'defender',
      assignments: [],
      confirmed: true,
    },
  };
  tabletop.rulesEngine = new RulesEngine(['attacker', 'defender'], 'attacker');
  tabletop.getPlayerId = () => 'defender';
  tabletop.appliedCombatIds = new Set();
  tabletop.observedCombats = new Map([['combat-forged', {
    attackerPlayerId: 'attacker',
    defendingPlayerId: 'defender',
    attackers: [attacker],
  }]]);
  tabletop.log = () => {};
  tabletop.emitChange = () => {};
  tabletop.renderCombatControls = () => {};
  const computed = resolveCombat({ attackers: [attacker] }).result;
  const opponent = {
    peerId: 'attacker',
    combat: {
      id: 'combat-forged',
      stage: 'complete',
      attackerPlayerId: 'attacker',
      defendingPlayerId: 'defender',
      attackers: [attacker.uid],
      attackerSnapshot: [attacker],
      blockerAssignments: [],
      blockedAttackerUids: [],
      blockerOrder: {},
      damageAssignments: [],
      result: { ...computed, playerDamage: [{ playerId: 'defender', amount: 20 }] },
    },
  };

  tabletop.syncOpponentCombatState(opponent);
  assert.equal(tabletop.state.life, 20);
  assert.equal(tabletop.appliedCombatIds.size, 0);
});

test('no se puede modificar ni retirar del combate una criatura atacante confirmada', () => {
  const attacker = creature('locked-attacker', 'attacker', 2, 2, {
    attacking: true,
    counters: 1,
  });
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.state = {
    gameStarted: false,
    battlefield: [attacker],
    hand: [],
    graveyard: [],
    exile: [],
    library: [],
  };
  tabletop.contextTargetUid = attacker.uid;
  tabletop.log = () => {};
  tabletop.emitChange = () => {};

  tabletop.handleContextAction('counter-plus');
  tabletop.handleContextAction('to-graveyard');
  assert.equal(attacker.counters, 1);
  assert.equal(tabletop.state.battlefield.length, 1);
  assert.equal(tabletop.state.graveyard.length, 0);
});
