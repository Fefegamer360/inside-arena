import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCard } from '../js/scryfall.js';

test('preserves Oracle identity, layout, and per-face card metadata', () => {
  const card = normalizeCard({
    id: 'scryfall-card-id',
    oracle_id: 'oracle-card-id',
    layout: 'transform',
    name: 'Front // Back',
    card_faces: [
      {
        name: 'Front',
        mana_cost: '{1}{G}',
        type_line: 'Creature — Elf',
        colors: ['G'],
        oracle_text: 'Haste',
        keywords: ['Haste'],
        power: '2',
        toughness: '2',
        image_uris: { normal: 'front-image' },
      },
      {
        name: 'Back',
        mana_cost: '',
        type_line: 'Creature — Werewolf',
        oracle_text: 'Flying',
        keywords: ['Flying'],
        power: '3',
        toughness: '3',
        image_uris: { normal: 'back-image' },
      },
    ],
  });

  assert.equal(card.id, 'scryfall-card-id');
  assert.equal(card.oracle_id, 'oracle-card-id');
  assert.equal(card.layout, 'transform');
  assert.deepEqual(card.colors, ['G']);
  assert.deepEqual(card.card_faces.map(({ colors }) => colors), [['G'], []]);
  assert.deepEqual(card.card_faces.map(({ name, oracle_text }) => ({ name, oracle_text })), [
    { name: 'Front', oracle_text: 'Haste' },
    { name: 'Back', oracle_text: 'Flying' },
  ]);
});
