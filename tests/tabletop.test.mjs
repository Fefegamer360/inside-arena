import assert from 'node:assert/strict';
import test from 'node:test';
import { Tabletop } from '../js/tabletop.js';

const colors = ['W', 'U', 'B', 'R', 'G', 'C'];

function createTabletop() {
  const tabletop = Object.create(Tabletop.prototype);
  tabletop.manaColors = colors;
  tabletop.state = {
    manaPool: Object.fromEntries(colors.map((color) => [color, 0])),
    battlefield: [],
  };
  tabletop.log = () => {};
  return tabletop;
}

test('uses Scryfall production data and never spends one multicolor land twice', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = [{
    uid: 'dual',
    tapped: false,
    card: { type_line: 'Land', produced_mana: ['U', 'G'] },
  }];
  assert.deepEqual(tabletop.getLandManaColors(tabletop.state.battlefield[0].card), ['U', 'G']);
  assert.equal(tabletop.getManaPaymentPlan({ mana_cost: '{U}{G}' }), null);
});

test('finds a valid payment using each source once', () => {
  const tabletop = createTabletop();
  tabletop.state.battlefield = [
    { uid: 'dual', tapped: false, card: { type_line: 'Land', produced_mana: ['U', 'G'] } },
    { uid: 'forest', tapped: false, card: { type_line: 'Land', produced_mana: ['G'] } },
  ];
  const plan = tabletop.getManaPaymentPlan({ mana_cost: '{U}{G}' });
  assert.equal(plan.length, 2);
  assert.deepEqual(new Set(plan.map((unit) => unit.landUid)), new Set(['dual', 'forest']));
  assert.deepEqual(new Set(plan.map((unit) => unit.color)), new Set(['U', 'G']));
});

test('pays X only for the chosen value and rejects unsupported snow symbols', () => {
  const tabletop = createTabletop();
  tabletop.state.manaPool.G = 3;
  assert.equal(tabletop.getManaPaymentPlan({ mana_cost: '{X}{G}' }, 2).length, 3);
  assert.equal(tabletop.getManaPaymentPlan({ mana_cost: '{S}' }), null);
});

test('London mulligans redraw seven before selecting cards to bottom', () => {
  const tabletop = createTabletop();
  tabletop.state = {
    gameStarted: false,
    openingHandReady: true,
    bottomingHand: false,
    hand: Array.from({ length: 7 }, (_, index) => ({ uid: `hand-${index}`, card: { name: `Card ${index}` } })),
    library: Array.from({ length: 20 }, (_, index) => ({ uid: `deck-${index}`, card: { name: `Deck ${index}` } })),
    mulliganCount: 0,
  };
  tabletop.shuffleLibrary = () => {};
  tabletop.emitChange = () => {};
  tabletop.mulligan();
  assert.equal(tabletop.state.hand.length, 7);
  assert.equal(tabletop.state.mulliganCount, 1);
  assert.equal(tabletop.state.library.length, 20);
});
