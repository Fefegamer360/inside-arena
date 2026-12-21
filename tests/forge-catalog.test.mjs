import test from 'node:test';
import assert from 'node:assert/strict';
import { ForgeCardCatalog } from '../js/forge-card-catalog.js';

test('resuelve impresiones y evita elegir una variante ambigua por nombre', () => {
  const a = { id: 'a', name: 'Mountain', set: 'm11', collector_number: '149' };
  const b = { id: 'b', name: 'Mountain', set: 'm12', collector_number: '150' };
  const catalog = new ForgeCardCatalog([a, b, a]);
  assert.equal(catalog.resolve({ name: 'Mountain', setCode: 'M11', cardNumber: '149' }), a);
  assert.equal(catalog.resolve({ name: 'Mountain' }), null);
  assert.equal(new ForgeCardCatalog([a]).resolve({ name: 'Mountain' }), a);
});
