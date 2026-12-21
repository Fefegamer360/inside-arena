import test from 'node:test';
import assert from 'node:assert/strict';
import { toForgeDeck } from '../server/forge-deck.mjs';
import { ForgeTableProjection } from '../js/forge-table-projection.js';
import { forgeResponse } from '../js/forge-prompt-response.js';

test('convierte cantidades y conserva el original y la impresión', () => {
  const deck = { name: 'Prueba', format: 'Modern', cards: [
    { qty: 4, card: { id: 'printing', oracle_id: 'oracle', name: 'Lightning Bolt', set: 'm11', collector_number: '149' } },
  ], sideboard: [{ qty: 1, card: { name: 'Mountain' } }] };
  const result = toForgeDeck(deck);
  assert.deepEqual(result.forge.cards[0], { identity: { name: 'Lightning Bolt', setCode: 'M11', cardNumber: '149' }, count: 4 });
  result.source.cards[0].card.name = 'changed';
  assert.equal(deck.cards[0].card.name, 'Lightning Bolt');
  assert.equal(result.forge.sideboard.length, 1);
});

test('rechaza entradas inválidas sin omitirlas', () => {
  assert.throws(() => toForgeDeck({ cards: [{ qty: 0, card: { name: 'Mountain' } }] }));
  assert.throws(() => toForgeDeck({ cards: [{ qty: 1, card: {} }] }));
});

test('mantiene posición por objeto y representa cartas ocultas sin identidad', () => {
  const projection = new ForgeTableProjection();
  const update = { gameView: { turn: 2, players: [{ id: 'p', life: 17, counters: {}, manaPool: {} }],
    zones: [{ zone: 'battlefield', ownerId: 'p', cards: [{ id: 'a', visibility: 'visible',
      identity: { name: 'Mountain' }, types: ['Land'], counters: {} }] },
    { zone: 'hand', ownerId: 'p', cards: [{ id: 'b', visibility: 'hidden' }] }],
    stack: [], activePlayerId: 'p', priorityPlayerId: 'p' } };
  const first = projection.project(update, 'p');
  const second = projection.project(update, 'p');
  assert.equal(first.life, 17);
  assert.deepEqual(first.battlefield[0], second.battlefield[0]);
  assert.equal(first.hand[0].card.name, 'Carta boca abajo');
  assert.ok(first.hand[0].card.backImage);
});

test('codifica decisiones sin calcular reglas', () => {
  assert.deepEqual(forgeResponse({ type: 'chooseAction' }, { actionId: 'a' }),
    { type: 'chooseAction', output: { type: 'act', actionId: 'a' } });
  assert.deepEqual(forgeResponse({ type: 'chooseBlockers' }, { assignments: [] }),
    { type: 'chooseBlockers', output: { type: 'declareBlockers', assignments: [] } });
  assert.throws(() => forgeResponse({ type: 'unknown' }, {}));
});
