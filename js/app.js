import { DeckBuilder } from './deckbuilder.js?v=20261217-4';
import { Tabletop } from './tabletop.js?v=20261217-5';
import { CardScanner } from './scanner.js';
import { Multiplayer } from './multiplayer.js';
import { RulesViewer } from './rules.js';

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
const tabletop = new Tabletop({
  onInspectCard: inspectCard,
  onStateChange: (publicState) => {
    multiplayer?.sendState(publicState);
  },
});

multiplayer = new Multiplayer({
  getLocalState: () => tabletop.getPublicState(),
  onOpponentState: (opp) => {
    document.getElementById('opp-name').textContent = opp.name || 'Oponente';
    document.getElementById('opp-life').textContent = opp.life ?? 40;
    document.getElementById('opp-hand-count').textContent = opp.handCount ?? 0;
    document.getElementById('opp-lib-count').textContent = opp.libraryCount ?? 0;

    const preview = document.getElementById('opp-battlefield-preview');
    preview.innerHTML = '';
    (opp.battlefield || []).forEach((c) => {
      const img = document.createElement('img');
      img.className = `opp-mini-card ${c.tapped ? 'tapped' : ''}`;
      img.src = c.flipped ? c.card.backImage : c.card.image;
      img.title = c.card.name;
      img.addEventListener('mouseenter', () => inspectCard(c.card));
      preview.appendChild(img);
    });
  },
});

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
    tabletop.addCardToBattlefield(card);
    document.querySelector('[data-tab="tabletop"]').click();
  },
});
