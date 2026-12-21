import test from 'node:test';
import assert from 'node:assert/strict';
import { forgeResponse } from '../js/forge-prompt-response.js';

test('codifica las decisiones del protocolo sin resolver reglas', () => {
  const examples = [
    ['mulligan', { keep: true }, { type: 'mulliganDecision', keep: true }],
    ['mulliganPutBack', { cardIds: ['a'] }, { type: 'mulliganPutBackDecision', cardIds: ['a'] }],
    ['payManaCost', { actionId: 'x' }, { type: 'act', actionId: 'x' }],
    ['payManaCost', { auto: true }, { type: 'pay', auto: true }],
    ['chooseBoardTargets', { targets: [{ kind: 'player', id: 'p' }] }, { type: 'boardTargets', chosen: [{ kind: 'player', id: 'p' }] }],
    ['chooseColor', { colors: { R: 2 } }, { type: 'colorDecision', chosenColors: { R: 2 } }],
    ['chooseCards', { cardIds: ['a'] }, { type: 'chooseCardsDecision', chosenCardIds: ['a'] }],
    ['chooseNumber', { number: 3 }, { type: 'numberDecision', chosenNumber: 3 }],
    ['chooseBoolean', { value: false }, { type: 'decision', value: false }],
    ['chooseFromSelection', { indices: [0, 1] }, { type: 'selectionDecision', chosenIndices: [0, 1] }],
    ['chooseDamageAssignmentOrder', { ids: ['b', 'a'] }, { type: 'damageAssignmentOrderDecision', orderedBlockerIds: ['b', 'a'] }],
    ['chooseCombatDamageAssignment', { assignments: [] }, { type: 'combatDamageAssignmentDecision', assignments: [] }],
    ['reorder', { ids: ['b', 'a'] }, { type: 'reorderDecision', orderedIds: ['b', 'a'] }],
    ['scry', { zones: [['a'], ['b']] }, { type: 'scryDecision', zoneCardIds: [['a'], ['b']] }],
    ['diceRolled', {}, { type: 'diceRolledAcknowledged' }],
    ['revealCards', {}, { type: 'revealCardsAcknowledged' }],
  ];
  for (const [type, choice, output] of examples) assert.deepEqual(forgeResponse({ type }, choice), { type, output });
});
