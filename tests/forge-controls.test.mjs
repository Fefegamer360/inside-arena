import test from 'node:test';
import assert from 'node:assert/strict';
import { renderForgeDecision } from '../js/forge-decision-controls.js';

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.value = ''; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
}

test('las decisiones complejas producen elecciones para el protocolo', () => {
  const previousDocument = globalThis.document;
  const previousOption = globalThis.Option;
  globalThis.document = {
    createElement: tag => new Element(tag),
    createTextNode: text => ({ text }),
  };
  globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; } };
  const render = input => {
    const buttons = [];
    const body = new Element('body');
    assert.equal(renderForgeDecision(input, body, (label, choice) => buttons.push({ label, choice }), id => id), true);
    const result = buttons.find(b => b.label === 'Confirmar').choice;
    return { body, choice: typeof result === 'function' ? result : () => result };
  };
  try {
    assert.deepEqual(render({ type: 'chooseNumber', min: 2, max: 5 }).choice(), { number: 2 });
    const attack = render({ type: 'chooseAttackers', attackers: [
      { attackerId: 'a', validTargetIds: ['p'], mustAttack: true }], attackTargets: [{ id: 'p', label: 'P' }] });
    assert.deepEqual(attack.choice(), { assignments: [{ attackerId: 'a', targetId: 'p' }] });
    const block = render({ type: 'chooseBlockers', availableBlockerIds: ['b'],
      attackers: [{ attackerId: 'a', validBlockerIds: ['b'] }] });
    block.body.children[0].children.at(-1).value = 'a';
    assert.deepEqual(block.choice(), { assignments: [{ blockerId: 'b', attackerId: 'a' }] });
    const scry = render({ type: 'scry', cards: [{ id: 'a' }, { id: 'b' }], zones: ['libraryTop', 'libraryBottom'] });
    assert.deepEqual(scry.choice(), { zones: [['a', 'b'], []] });
    const cards = render({ type: 'chooseCards', cards: [{ id: 'a', identity: { name: 'A' } }] });
    const check = cards.body.children[0].children.at(-1);
    check.checked = true; check.onchange();
    assert.deepEqual(cards.choice(), { cardIds: ['a'] });
    assert.equal(renderForgeDecision({ type: 'unknown' }, new Element('body'), () => {}), false);
  } finally {
    globalThis.document = previousDocument;
    globalThis.Option = previousOption;
  }
});
