import { DeckBuilder } from './deckbuilder.js?v=rules-engine-1';
import { Tabletop } from './tabletop.js?v=rules-engine-1';
import { CardScanner } from './scanner.js?v=rules-engine-1';
import { Multiplayer } from './multiplayer.js?v=single-turn-1';
import { RulesViewer } from './rules.js';
import { Accounts } from './accounts.js?v=firebase-4';

// Tab Navigation + Touch-slide selector on mobile dock
const navTabs = document.querySelector('.nav-tabs');
const mobileGameControls = document.querySelector('.mobile-game-controls');
const mobileGameControlsMedia = window.matchMedia('(max-width: 768px)');
const syncGameControlsForViewport = () => {
  if (!mobileGameControls) return;
  if (mobileGameControlsMedia.matches) mobileGameControls.removeAttribute('open');
  else mobileGameControls.setAttribute('open', '');
};
syncGameControlsForViewport();
mobileGameControlsMedia.addEventListener('change', syncGameControlsForViewport);

function activateTab(btn) {
  if (!btn || !btn.classList.contains('tab-btn')) return;
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => activateTab(btn));
});

// Modal Close
document.getElementById('modal-close').addEventListener('click', () => {
  document.getElementById('modal-overlay').classList.add('hidden');
});

// Card Inspector
function inspectCard(card) {
  const el = document.getElementById('card-inspector');
  if (!card) return;
  el.innerHTML = `
    <img src="${card.image}" alt="${card.name}" />
    <strong>${card.name}</strong>
    <p class="muted" style="margin:0.2rem 0;">${card.type_line}</p>
    <p style="white-space:pre-line;">${card.oracle_text || ''}</p>
  `;
}

// Initialize Multiplayer
let multiplayer;
const opponentStates = new Map();
let selectedOpponentId = '';

function showOpponentCard(card) {
  const overlay = document.getElementById('modal-overlay');
  const title = document.getElementById('modal-title');
  const body = document.getElementById('modal-body');
  title.textContent = card.name || 'Carta';
  body.replaceChildren();
  if (card.image) {
    const image = document.createElement('img');
    image.src = card.image;
    image.alt = card.name || 'Carta';
    image.className = 'opponent-card-detail-image';
    body.appendChild(image);
  }
  const type = document.createElement('p');
  type.className = 'muted';
  type.textContent = card.type_line || '';
  body.appendChild(type);
  const text = document.createElement('p');
  text.textContent = card.oracle_text || '';
  body.appendChild(text);
  overlay.classList.remove('hidden');
}

function renderOpponentCards(containerId, cards, isBattlefield = false) {
  const container = document.getElementById(containerId);
  container.replaceChildren();
  (Array.isArray(cards) ? cards : []).forEach((item) => {
    const card = item?.card;
    if (!card) return;
    const faceDown = isBattlefield && item.flipped;
    const cardEl = document.createElement('button');
    cardEl.type = 'button';
    cardEl.className = `opp-public-card${faceDown ? ' face-down' : ''}${item.tapped ? ' tapped' : ''}${item.attacking ? ' attacking' : ''}${item.blocking ? ' blocking' : ''}`;
    cardEl.setAttribute('aria-label', faceDown ? 'Carta boca abajo' : card.name || 'Carta');
    if (faceDown) {
      cardEl.textContent = 'Carta boca abajo';
      container.appendChild(cardEl);
      return;
    }

    if (card.image) {
      const image = document.createElement('img');
      image.src = card.image;
      image.alt = card.name || 'Carta';
      image.loading = 'lazy';
      cardEl.appendChild(image);
    }
    const name = document.createElement('span');
    name.textContent = card.printed_name || card.name || 'Carta';
    cardEl.appendChild(name);
    cardEl.addEventListener('click', () => showOpponentCard(card));
    container.appendChild(cardEl);
  });
  if (!container.childElementCount) {
    const empty = document.createElement('span');
    empty.className = 'muted';
    empty.textContent = 'Vacío';
    container.appendChild(empty);
  }
}

function renderSelectedOpponent() {
  const select = document.getElementById('opponent-select');
  const opponentBar = document.getElementById('opponent-bar');
  const emptyMessage = document.getElementById('opponent-empty');
  const opponentDetails = document.getElementById('opponent-details');
  const opponents = [...opponentStates.entries()];
  select.replaceChildren();
  opponents.forEach(([peerId, opponent]) => {
    const option = document.createElement('option');
    option.value = peerId;
    option.textContent = `${opponent.name || 'Oponente'} (${peerId.slice(0, 6)})`;
    select.appendChild(option);
  });
  select.disabled = opponents.length === 0;
  if (!opponentStates.has(selectedOpponentId)) {
    selectedOpponentId = opponents[0]?.[0] || '';
  }
  select.value = selectedOpponentId;
  opponentBar.classList.toggle('has-opponents', opponents.length > 0);
  emptyMessage.classList.toggle('hidden', opponents.length > 0);
  opponentDetails.classList.toggle('hidden', opponents.length === 0);

  const opponent = opponentStates.get(selectedOpponentId);
  if (!opponent) return;
  document.getElementById('opp-name').textContent = opponent.name || 'Oponente';
  document.getElementById('opp-life').textContent = opponent.life ?? 20;
  document.getElementById('opp-hand-count').textContent = opponent.handCount ?? 0;
  document.getElementById('opp-lib-count').textContent = opponent.libraryCount ?? 0;
  document.getElementById('opp-poison-count').textContent = opponent.counters?.poison ?? 0;
  document.getElementById('opp-energy-count').textContent = opponent.counters?.energy ?? 0;
  document.getElementById('opp-tax-count').textContent = opponent.counters?.tax ?? 0;
  document.getElementById('opp-turn').textContent = opponent.turnNumber ?? 1;
  document.getElementById('opp-phase').textContent =
    [opponent.phaseName, opponent.stepName].filter(Boolean).join(' · ') || '—';
  document.getElementById('opp-priority').textContent = !opponent.priorityPlayerId
    ? 'Esperando prioridad'
    : opponent.priorityPlayerId === opponent.peerId
      ? 'El oponente tiene prioridad'
      : 'Tienes prioridad';
  const mana = opponent.manaPool || {};
  document.getElementById('opp-mana').textContent = ['W', 'U', 'B', 'R', 'G', 'C']
    .map((color) => `${color} ${mana[color] ?? 0}`)
    .join(' · ');
  const battlefield = Array.isArray(opponent.battlefield) ? opponent.battlefield : [];
  const graveyard = Array.isArray(opponent.graveyard) ? opponent.graveyard : [];
  const exile = Array.isArray(opponent.exile) ? opponent.exile : [];
  const command = Array.isArray(opponent.command) ? opponent.command : [];
  document.getElementById('opp-battlefield-count').textContent = battlefield.length;
  document.getElementById('opp-graveyard-count').textContent = graveyard.length;
  document.getElementById('opp-exile-count').textContent = exile.length;
  document.getElementById('opp-command-count').textContent = command.length;
  renderOpponentCards('opp-battlefield-preview', battlefield, true);
  renderOpponentCards('opp-graveyard-preview', graveyard);
  renderOpponentCards('opp-exile-preview', exile);
  renderOpponentCards('opp-command-preview', command);
}

document.getElementById('opponent-select').addEventListener('change', (event) => {
  selectedOpponentId = event.target.value;
  renderSelectedOpponent();
});

const tabletop = new Tabletop({
  onInspectCard: inspectCard,
  canAct: () => !multiplayer || multiplayer.canTakeTurn(),
  getPlayerId: () => multiplayer?.peer?.id || '',
  getTurnOrder: () => multiplayer?.turnControl?.turnOrder || [],
  hasConnectedOpponent: () => multiplayer?.hasConnectedOpponent() || false,
  onStateChange: (publicState) => {
    multiplayer?.sendState(publicState);
  },
});

multiplayer = new Multiplayer({
  getLocalState: () => tabletop.getPublicState(),
  onOpponentState: (opp) => {
    opponentStates.set(opp.peerId, opp);
    tabletop.syncPublicRuleState(opp.rulesState);
    renderSelectedOpponent();
  },
  onOpponentDisconnected: (peerId) => {
    opponentStates.delete(peerId);
    renderSelectedOpponent();
  },
  onTurnControl: (control) => tabletop.syncTurnControl(control),
  onTurnOrder: (turnOrder) => tabletop.showTurnOrder(turnOrder, multiplayer.peer.id),
});

const accounts = new Accounts({
  getPeerId: () => document.getElementById('mp-my-id').value.trim(),
  connectToPeer: (peerId) => multiplayer.connectToPeer(peerId),
});
accounts.init();

// Initialize DeckBuilder
const deckBuilder = new DeckBuilder({
  onInspectCard: inspectCard,
  onDecksChanged: (decks) => syncDeckSelector(decks),
});

function syncDeckSelector(decks) {
  const select = document.getElementById('active-deck-select');
  select.innerHTML = '<option value="">-- Seleccionar mazo --</option>';
  Object.values(decks).forEach((d) => {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = d.name;
    select.appendChild(opt);
  });
}
syncDeckSelector(deckBuilder.decks);

document.getElementById('btn-load-deck-table').addEventListener('click', () => {
  const id = document.getElementById('active-deck-select').value;
  if (id && deckBuilder.decks[id]) {
    tabletop.loadDeck(deckBuilder.decks[id]);
  }
});

document.getElementById('btn-open-online').addEventListener('click', () => {
  document.querySelector('[data-tab="multiplayer"]').click();
});

// Initialize Rules Viewer
new RulesViewer();
new CardScanner({
  onAddToDeck: (card) => {
    deckBuilder.addCardToDeck(card, 1);
    alert(`"${card.name}" agregada al mazo actual.`);
  },
  onPlayToTable: (card) => {
    tabletop.addScannedCardToHand(card);
    document.querySelector('[data-tab="tabletop"]').click();
  },
});
