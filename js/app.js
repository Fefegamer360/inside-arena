import { DeckBuilder } from './deckbuilder.js?v=rules-engine-1';
import { Tabletop } from './tabletop.js?v=mobile-board-3';
import { Multiplayer } from './multiplayer.js?v=connection-lifecycle-2';
import { Accounts } from './accounts.js?v=firebase-4';

// Tab Navigation + Touch-slide selector on mobile dock
const navTabs = document.querySelector('.nav-tabs');
const dockActiveIndicator = navTabs.querySelector('.dock-active-indicator');
const performanceModeToggle = document.getElementById('setting-performance-mode');
const reducedMotionToggle = document.getElementById('setting-reduced-motion');
const PERFORMANCE_MODE_KEY = 'insideArena.performanceMode';
const REDUCED_MOTION_KEY = 'insideArena.reducedMotion';
performanceModeToggle.checked = localStorage.getItem(PERFORMANCE_MODE_KEY) === 'enabled';
reducedMotionToggle.checked = localStorage.getItem(REDUCED_MOTION_KEY) === 'enabled';
document.body.classList.toggle('performance-mode', performanceModeToggle.checked);
document.body.classList.toggle('reduced-motion', reducedMotionToggle.checked);
performanceModeToggle.addEventListener('change', () => {
  document.body.classList.toggle('performance-mode', performanceModeToggle.checked);
  localStorage.setItem(PERFORMANCE_MODE_KEY, performanceModeToggle.checked ? 'enabled' : 'disabled');
});
reducedMotionToggle.addEventListener('change', () => {
  document.body.classList.toggle('reduced-motion', reducedMotionToggle.checked);
  localStorage.setItem(REDUCED_MOTION_KEY, reducedMotionToggle.checked ? 'enabled' : 'disabled');
});
const mobileGameControls = document.querySelector('.mobile-game-controls');
const mobileGameControlsMedia = window.matchMedia('(max-width: 768px)');
function syncDockActiveIndicator() {
  if (!mobileGameControlsMedia.matches) return;
  const activeButton = navTabs.querySelector('.tab-btn.active');
  if (!activeButton) return;
  const navBounds = navTabs.getBoundingClientRect();
  const buttonBounds = activeButton.getBoundingClientRect();
  dockActiveIndicator.style.width = `${buttonBounds.width}px`;
  dockActiveIndicator.style.height = `${buttonBounds.height}px`;
  dockActiveIndicator.style.transform =
    `translate3d(${buttonBounds.left - navBounds.left - navTabs.clientLeft}px, ${buttonBounds.top - navBounds.top - navTabs.clientTop}px, 0)`;
}

const syncGameControlsForViewport = () => {
  if (!mobileGameControls) return;
  if (mobileGameControlsMedia.matches) mobileGameControls.removeAttribute('open');
  else mobileGameControls.setAttribute('open', '');
};
syncGameControlsForViewport();
mobileGameControls?.addEventListener('click', (event) => {
  if (!mobileGameControlsMedia.matches ||
      !(event.target instanceof Element) ||
      !event.target.closest('button:not(.btn-icon):not(.btn-xs)')) return;
  requestAnimationFrame(() => mobileGameControls.removeAttribute('open'));
});
document.addEventListener('click', (event) => {
  if (!mobileGameControlsMedia.matches || !mobileGameControls?.open ||
      mobileGameControls.contains(event.target)) return;
  mobileGameControls.removeAttribute('open');
});
mobileGameControlsMedia.addEventListener('change', () => {
  syncGameControlsForViewport();
  requestAnimationFrame(syncDockActiveIndicator);
});
window.addEventListener('resize', () => requestAnimationFrame(syncDockActiveIndicator));

function activateTab(btn) {
  if (!btn || !btn.classList.contains('tab-btn')) return;
  if (btn.classList.contains('active')) return;
  const currentButton = navTabs.querySelector('.tab-btn.active');
  const currentPanel = document.querySelector('.tab-panel.active');
  currentButton?.classList.remove('active');
  currentPanel?.classList.remove('active');
  btn.classList.add('active');
  document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  syncDockActiveIndicator();
}

requestAnimationFrame(syncDockActiveIndicator);

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => activateTab(btn));
});

let dockGesture = null;
let suppressSwipeClick = false;
let suppressSwipeClickTimer;
let dockMoveFrame = 0;
let pendingDockPosition = null;

function updateDockSelection(x, y) {
  const button = document.elementFromPoint(x, y)?.closest('.tab-btn');
  if (button && navTabs.contains(button) && !button.classList.contains('active')) activateTab(button);
}

navTabs.addEventListener('pointerdown', (event) => {
  if (!mobileGameControlsMedia.matches || event.pointerType === 'mouse' || event.button !== 0) return;
  dockGesture = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, dragging: false };
});

navTabs.addEventListener('pointermove', (event) => {
  if (!dockGesture || dockGesture.pointerId !== event.pointerId) return;
  const deltaX = event.clientX - dockGesture.startX;
  const deltaY = event.clientY - dockGesture.startY;
  if (!dockGesture.dragging && Math.abs(deltaX) > 10 && Math.abs(deltaX) > Math.abs(deltaY)) {
    dockGesture.dragging = true;
    suppressSwipeClick = true;
    window.clearTimeout(suppressSwipeClickTimer);
    suppressSwipeClickTimer = window.setTimeout(() => { suppressSwipeClick = false; }, 500);
  }
  if (!dockGesture.dragging) return;
  event.preventDefault();
  pendingDockPosition = { x: event.clientX, y: event.clientY };
  if (dockMoveFrame) return;
  dockMoveFrame = requestAnimationFrame(() => {
    dockMoveFrame = 0;
    if (!dockGesture?.dragging || !pendingDockPosition) return;
    const position = pendingDockPosition;
    pendingDockPosition = null;
    updateDockSelection(position.x, position.y);
  });
});

const finishDockGesture = (event) => {
  if (!dockGesture || dockGesture.pointerId !== event.pointerId) return;
  if (dockGesture.dragging) updateDockSelection(event.clientX, event.clientY);
  if (dockMoveFrame) cancelAnimationFrame(dockMoveFrame);
  dockMoveFrame = 0;
  pendingDockPosition = null;
  dockGesture = null;
};
navTabs.addEventListener('pointerup', finishDockGesture);
navTabs.addEventListener('pointercancel', finishDockGesture);
navTabs.addEventListener('click', (event) => {
  if (!suppressSwipeClick) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  suppressSwipeClick = false;
  window.clearTimeout(suppressSwipeClickTimer);
}, true);

// Modal Close
const modalOverlay = document.getElementById('modal-overlay');
const closeModal = () => modalOverlay.classList.add('hidden');
document.getElementById('modal-close').addEventListener('click', closeModal);
modalOverlay.addEventListener('click', (event) => {
  if (event.target === modalOverlay) closeModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !modalOverlay.classList.contains('hidden')) closeModal();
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

function showCardDetails(card) {
  if (!card) return;
  const title = document.getElementById('modal-title');
  const body = document.getElementById('modal-body');
  title.textContent = card.name || 'Carta';
  body.replaceChildren();

  const layout = document.createElement('div');
  layout.className = 'card-detail';
  if (card.image) {
    const image = document.createElement('img');
    image.src = card.image;
    image.alt = card.name || 'Carta';
    image.className = 'card-detail-image';
    body.appendChild(layout);
    layout.appendChild(image);
  } else {
    body.appendChild(layout);
  }

  const copy = document.createElement('div');
  copy.className = 'card-detail-copy';
  layout.appendChild(copy);
  const faces = Array.isArray(card.card_faces) && card.card_faces.length
    ? card.card_faces
    : Array.isArray(card.faces) && card.faces.length
      ? card.faces
      : [card];

  faces.forEach((face, index) => {
    const section = document.createElement('section');
    section.className = 'card-detail-section';
    if (faces.length > 1) {
      const faceTitle = document.createElement('strong');
      faceTitle.textContent = face.name || `Cara ${index + 1}`;
      section.appendChild(faceTitle);
    }

    const appendField = (label, value) => {
      if (!value) return;
      const field = document.createElement('p');
      field.className = 'card-detail-section';
      const heading = document.createElement('span');
      heading.className = 'card-detail-heading';
      heading.textContent = label;
      const text = document.createElement('span');
      text.textContent = value;
      field.append(heading, text);
      section.appendChild(field);
    };

    appendField('Coste de maná', face.mana_cost || card.mana_cost);
    appendField('Tipo', face.type_line || card.type_line);
    const stats = face.power !== undefined || face.toughness !== undefined
      ? `${face.power ?? '—'} / ${face.toughness ?? '—'}`
      : card.power !== undefined || card.toughness !== undefined
        ? `${card.power ?? '—'} / ${card.toughness ?? '—'}`
        : '';
    appendField('Fuerza / resistencia', stats);
    const keywords = Array.isArray(face.keywords) && face.keywords.length
      ? face.keywords
      : Array.isArray(card.keywords)
        ? card.keywords
        : [];
    appendField('Habilidades', keywords.join(' · '));
    appendField('Texto Oracle', face.oracle_text || card.oracle_text || 'Sin texto de Oracle disponible.');
    copy.appendChild(section);
  });

  modalOverlay.classList.remove('hidden');
}

// Initialize Multiplayer
let multiplayer;
const opponentStates = new Map();
let selectedOpponentId = '';

function showOpponentCard(card) {
  showCardDetails(card);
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
    const counterEntries = typeof item.counters === 'number'
      ? [['+1/+1', item.counters]]
      : item.counters && typeof item.counters === 'object'
        ? Object.entries(item.counters)
        : [];
    const visibleCounters = counterEntries
      .filter(([, count]) => Number.isInteger(count) && count > 0);
    if (visibleCounters.length) {
      const counters = document.createElement('span');
      counters.className = 'opp-card-counters';
      counters.textContent = visibleCounters
        .map(([type, count]) => `${type} ${count}`)
        .join(' · ');
      cardEl.appendChild(counters);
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
  onShowCard: showCardDetails,
  canAct: () => !multiplayer || multiplayer.canTakeTurn(),
  getPlayerId: () => multiplayer?.peer?.id || '',
  getTurnOrder: () => multiplayer?.turnControl?.turnOrder || [],
  getOpponentStates: () => [...opponentStates.values()],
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
    tabletop.syncOpponentCombatState(opp);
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

if (new URLSearchParams(location.search).get('engine') === 'forge') {
  const { attachLocalForge } = await import('./forge-local-bridge.js');
  attachLocalForge(tabletop, (opponents) => {
    opponentStates.clear();
    for (const opponent of opponents) opponentStates.set(opponent.peerId, opponent);
    renderSelectedOpponent();
  }, () => Object.values(deckBuilder.decks));
}
