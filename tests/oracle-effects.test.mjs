import assert from 'node:assert/strict';
import test from 'node:test';
import { auditCardCompatibility, getSupportedActivatedAbilities, getSupportedSpellEffect } from '../js/oracle-effects.js';

test('supports exact Counter target spell Oracle text', () => {
  assert.deepEqual(getSupportedSpellEffect({
    type_line: 'Instant',
    oracle_text: 'Counter target spell.',
  }), { kind: 'counter-target-spell' });
});

test('supports exact temporary creature modifiers', () => {
  assert.deepEqual(getSupportedSpellEffect({
    type_line: 'Instant',
    oracle_text: 'Target creature gets +3/+3 until end of turn.',
  }), {
    kind: 'temporary-creature-modifier',
    power: 3,
    toughness: 3,
    duration: 'until-end-of-turn',
    target: 'creature',
  });
});

test('recognizes tap-for-mana abilities from permanents', () => {
  assert.deepEqual(getSupportedActivatedAbilities({
    oracle_text: '{T}: Add {G}.',
  }), [{
    kind: 'tap-add-mana',
    color: 'G',
    sourceText: '{T}: Add {G}.',
  }]);
});

test('permits vanilla permanents and implemented static keywords', () => {
  assert.deepEqual(getSupportedSpellEffect({
    type_line: 'Creature',
    oracle_text: 'Vigilance',
    keywords: ['Vigilance'],
  }), { kind: 'resolve-permanent' });
  assert.deepEqual(getSupportedSpellEffect({
    type_line: 'Creature',
    oracle_text: 'Flying',
    keywords: ['Flying'],
  }), { kind: 'resolve-permanent' });
  assert.deepEqual(getSupportedSpellEffect({
    type_line: 'Creature',
    oracle_text: '',
    keywords: [],
  }), { kind: 'resolve-permanent' });
});

test('does not guess at unimplemented Oracle effects', () => {
  assert.equal(getSupportedSpellEffect({
    type_line: 'Instant',
    oracle_text: 'Target player gains 3 life.',
  }), null);
});

test('compatibility audit reports individual abilities and never invents Scryfall IDs', () => {
  const report = auditCardCompatibility({
    name: 'Grizzly Bears',
    type_line: 'Creature — Bear',
    oracle_text: '',
    power: '2',
    toughness: '2',
  });
  assert.equal(report.status, 'IMPLEMENTADA');
  assert.equal(report.scryfallId, null);
  assert.deepEqual(report.pendingAbilities, []);
});

test('fixture audit recognizes the seven requested behavior templates without claiming card IDs', () => {
  const fixtures = [
    { name: 'Forest', type_line: 'Basic Land — Forest', produced_mana: ['G'], oracle_text: '' },
    { name: 'Grizzly Bears', type_line: 'Creature — Bear', oracle_text: '', power: '2', toughness: '2' },
    {
      name: 'Serra Angel',
      type_line: 'Creature — Angel',
      oracle_text: 'Flying, vigilance',
      keywords: ['Flying', 'Vigilance'],
      power: '4',
      toughness: '4',
    },
    {
      name: 'Llanowar Elves',
      type_line: 'Creature — Elf Druid',
      oracle_text: '{T}: Add {G}.',
      power: '1',
      toughness: '1',
    },
    {
      name: 'Evolving Wilds',
      type_line: 'Land',
      oracle_text: '{T}, Sacrifice Evolving Wilds: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
    },
    {
      name: 'Giant Growth',
      type_line: 'Instant',
      oracle_text: 'Target creature gets +3/+3 until end of turn.',
    },
    { name: 'Counterspell', type_line: 'Instant', oracle_text: 'Counter target spell.' },
  ];

  const reports = fixtures.map(auditCardCompatibility);
  assert.deepEqual(reports.map(({ status }) => status), Array(7).fill('IMPLEMENTADA'));
  assert.ok(reports.every((report) => report.scryfallId === null));
});

test('multi-face cards are not reported fully compatible while face selection is unsupported', () => {
  const report = auditCardCompatibility({
    name: 'Front // Back',
    id: 'card-id',
    layout: 'transform',
    card_faces: [
      { name: 'Front', type_line: 'Creature', oracle_text: '', power: '2', toughness: '2' },
      { name: 'Back', type_line: 'Creature', oracle_text: 'Flying', keywords: ['Flying'], power: '3', toughness: '3' },
    ],
  });
  assert.equal(report.status, 'PARCIAL');
  assert.ok(report.pendingAbilities.some(({ kind }) => kind === 'multi-face-mechanic'));
});
