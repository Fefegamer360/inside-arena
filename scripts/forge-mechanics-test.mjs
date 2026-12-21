import assert from 'node:assert/strict';
import { ForgeGameSession } from '../server/forge-game-session.mjs';
import { forgeResponse } from '../js/forge-prompt-response.js';

const makeDeck = entries => ({ cards: entries.map(([name, count]) => ({ identity: { name }, count })) });
const decks = [
  makeDeck([['Forest', 24], ['Giant Spider', 8], ['Gladecover Scout', 8], ['Scute Swarm', 8],
    ['Overrun', 6], ['Vines of Vastwood', 6]]),
  makeDeck([['Mountain', 24], ['Young Pyromancer', 12], ['Goblin Instigator', 12],
    ['Lightning Bolt', 6], ['Shock', 6]]),
];
const seenTokens = new Set();
const seenKeywords = new Set();
const seenCards = new Set();
let view;
let done = false;
let resolveDone, rejectDone;
const completed = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
const timeout = setTimeout(() => rejectDone(new Error('Tiempo agotado en partida real.')), 600000);
const prompts = new Map();
const attempted = new Set();
const observations = { stack: false, creature: false, damage: false, attacks: false, blocks: false };
const playerCount = 2;
const slots = new Set();
const progress = setInterval(() => {
  console.log(JSON.stringify({ turn: view?.turn, slots: slots.size, observations,
    prompts: Object.fromEntries(prompts) }));
}, 15000);
const session = new ForgeGameSession({
  onState(state) {
    view = state.gameView;
    for (const zone of view.zones.filter(z => z.zone === 'battlefield')) {
      for (const card of zone.cards) {
        if (card.identity?.name) seenCards.add(card.identity.name);
        if (card.identity?.isToken) seenTokens.add(card.identity.name);
        for (const keyword of card.keywords || []) seenKeywords.add(keyword);
      }
    }
    observations.stack ||= view.stack.length > 0;
    observations.creature ||= view.zones.some(z => z.zone === 'battlefield' &&
      z.cards.some(c => c.types?.includes('Creature')));
    observations.damage ||= view.players.some(p => p.life < 20);
    if (view.gameOver) { done = true; resolveDone(); }
  },
  onPrompt(prompt, slot) {
    try {
      slots.add(slot || 'local');
      const i = prompt.input;
      prompts.set(i.type, (prompts.get(i.type) || 0) + 1);
      let choice = {};
      switch (i.type) {
        case 'gameOver': done = true; resolveDone(); return;
        case 'diceRolled': case 'revealCards': break;
        case 'mulligan': choice = { keep: true }; break;
        case 'mulliganPutBack': choice = { cardIds: i.handCardIds.slice(0, i.count) }; break;
        case 'chooseAction': {
          const prefix = [view?.turn, slot, view?.step].join('|');
          const rank = a => a.label.startsWith('Play ') ? 0 : 1;
          const action = i.actions.filter(a => a.type === 'cast' &&

            !attempted.has(prefix + '|' + a.cardId + '|' + a.mode.type))
            .sort((a, b) => rank(a) - rank(b))[0];
          if (action) {
            attempted.add(prefix + '|' + action.cardId + '|' + action.mode.type);
            choice = { actionId: action.id };
          }
          break;
        }
        case 'payManaCost':
          choice = i.canConfirmFromPool ? { auto: false } : i.actions.length
            ? { actionId: i.actions[0].id } : { auto: true };
          break;
        case 'chooseBoardTargets':
          {
            const cards = new Map(view.zones.flatMap(z => z.cards).map(c => [c.id, c]));
            const preferred = [...i.candidates].sort((a, b) =>
              Number(cards.get(a.id)?.controllerId === prompt.decidingPlayerId) -
              Number(cards.get(b.id)?.controllerId === prompt.decidingPlayerId));
            choice = { targets: preferred.slice(0, Math.max(1, i.minTargets)) }; break;
          }
        case 'chooseAttackers':
          observations.attacks ||= i.attackers.length > 0;
          choice = { assignments: i.attackers.filter(a => a.validTargetIds.length)
            .map(a => ({ attackerId: a.attackerId, targetId: a.validTargetIds[0] })) }; break;
        case 'chooseBlockers': {
          observations.blocks ||= i.attackers.length > 0;
          const used = new Set();
          const assignments = [];
          for (const attacker of i.attackers) {
            const blocker = attacker.validBlockerIds.find(id => !used.has(id));
            if (blocker) { used.add(blocker); assignments.push({ blockerId: blocker, attackerId: attacker.attackerId }); }
          }
          choice = { assignments }; break;
        }
        case 'chooseCards': choice = { cardIds: i.cards.slice(0, i.min).map(c => c.id) }; break;
        case 'chooseBoolean': choice = { value: true }; break;
        case 'chooseColor': choice = { colors: { [i.validColors[0]]: i.amount } }; break;
        case 'chooseFromSelection': choice = { indices: Array.from({ length: i.minTotal }, () => 0) }; break;
        case 'reorder': choice = { ids: i.items.map(c => c.id) }; break;
        case 'scry': choice = { zones: i.zones.map((_, n) => n ? [] : i.cards.map(c => c.id)) }; break;
        case 'chooseDamageAssignmentOrder': choice = { ids: i.blockerIds }; break;
        case 'chooseCombatDamageAssignment': choice = { assignments: [
          { assigneeId: i.blockerIds[0] || i.defenderId, damage: i.totalDamage }] }; break;
        case 'chooseNumber': choice = { number: i.min }; break;
        default: throw new Error('Decisión inesperada: ' + i.type);
      }
      session.respond(prompt.promptId, forgeResponse(i, choice), slot);
    } catch (error) { rejectDone(error); }
  },
  onError(error) { rejectDone(new Error(error.message || String(error))); },
});
try {
  await session.start({ decks,
    playerNames: Array.from({ length: playerCount }, (_, i) => 'Jugador ' + (i + 1)) });
  await completed;
  assert.equal(slots.size, playerCount);
  assert.ok(done && observations.stack && observations.creature && observations.damage && observations.attacks);
  console.log(JSON.stringify({ done, playerCount, observations, seenCards: [...seenCards], seenTokens: [...seenTokens], seenKeywords: [...seenKeywords], prompts: Object.fromEntries(prompts) }, null, 2));
} finally {
  clearInterval(progress);
  clearTimeout(timeout);
  session.close();
}
