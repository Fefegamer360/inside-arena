import test from 'node:test';
import assert from 'node:assert/strict';
import { ForgeEngine } from '@manabrew/forge-wasm';
import { missingForgeCards, prepareForgeAssets } from '../server/forge-assets.mjs';

test('detecta cartas sin script y acepta nombres de caras delanteras', () => {
  const bundle = ['res/cardsfolder/a/a.txt', 'Name:Front Face\nOracle:Example\n',
    'res/tokenscripts/x.txt', 'Name:Token Only\n', ''].join('\0');
  const decks = [{ cards: [{ name: 'Front Face // Back Face' }, { name: 'Token Only' }],
    sideboard: [{ identity: { name: 'Missing' } }] }];
  assert.deepEqual(missingForgeCards(bundle, decks), ['Token Only', 'Missing']);
});

test('consulta los scripts reales incluidos en Forge', async () => {
  const engine = new ForgeEngine();
  try {
    const deck = { cards: [{ name: 'Mountain' }, { name: 'Goblin Piker' }, { name: 'Lightning Bolt' }] };
    const bundle = await prepareForgeAssets(engine, [deck]);
    assert.ok(bundle.length > 0);
    await assert.rejects(prepareForgeAssets(engine, [{ cards: [{ name: 'Nonexistent Arena Card XYZ' }] }]),
      /no encontró scripts/);
  } finally { engine.dispose(); }
});
