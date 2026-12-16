import { searchScryfall, fetchCardByName } from './scryfall.js';

const STORAGE_KEY = 'inside_arena_decks_v1';

export class DeckBuilder {
  constructor({ onDecksChanged, onInspectCard }) {
    this.onDecksChanged = onDecksChanged;
    this.onInspectCard = onInspectCard;
    this.decks = this.loadDecks();
    this.currentDeck = {
      id: Date.now().toString(),
      name: 'Nuevo Mazo',
      cards: [], // [{ card, qty }]
    };

    this.bindUI();
    this.renderSavedDecks();
    this.renderDeckList();
  }

  loadDecks() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
      return {};
    }
  }

  saveDecksToStorage() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.decks));
    this.renderSavedDecks();
    if (this.onDecksChanged) this.onDecksChanged(this.decks);
  }

  bindUI() {
    const queryInput = document.getElementById('scryfall-query');
    const searchBtn = document.getElementById('btn-scryfall-search');
    const resultsEl = document.getElementById('scryfall-results');

    const runSearch = async () => {
      const q = queryInput.value.trim();
      if (!q) return;
      resultsEl.innerHTML = '<p class="muted">Buscando en Scryfall...</p>';
      try {
        const cards = await searchScryfall(q);
        this.renderSearchResults(cards);
      } catch (err) {
        resultsEl.innerHTML = `<p class="muted">Error al buscar: ${err.message}</p>`;
      }
    };

    searchBtn.addEventListener('click', runSearch);
    queryInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runSearch();
    });

    document.querySelectorAll('.search-filters .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        queryInput.value = chip.dataset.q;
        runSearch();
      });
    });

    document.getElementById('btn-save-deck').addEventListener('click', () => {
      const name = document.getElementById('deck-name-input').value.trim() || 'Mazo sin nombre';
      this.currentDeck.name = name;
      this.decks[this.currentDeck.id] = structuredClone(this.currentDeck);
      this.saveDecksToStorage();
    });

    document.getElementById('btn-new-deck').addEventListener('click', () => {
      this.currentDeck = { id: Date.now().toString(), name: 'Nuevo Mazo', cards: [] };
      document.getElementById('deck-name-input').value = this.currentDeck.name;
      this.renderDeckList();
    });

    document.getElementById('btn-delete-deck').addEventListener('click', () => {
      if (this.decks[this.currentDeck.id]) {
        delete this.decks[this.currentDeck.id];
        this.saveDecksToStorage();
        document.getElementById('btn-new-deck').click();
      }
    });

    document.getElementById('saved-decks-select').addEventListener('change', (e) => {
      const id = e.target.value;
      if (id && this.decks[id]) {
        this.currentDeck = structuredClone(this.decks[id]);
        document.getElementById('deck-name-input').value = this.currentDeck.name;
        this.renderDeckList();
      }
    });

    document.getElementById('btn-export-deck').addEventListener('click', () => {
      const lines = this.currentDeck.cards.map((entry) => `${entry.qty} ${entry.card.name}`);
      const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${this.currentDeck.name.replace(/\s+/g, '_')}.txt`;
      a.click();
    });

    document.getElementById('btn-import-deck').addEventListener('click', () => {
      this.openImportModal();
    });
  }

  renderSearchResults(cards) {
    const resultsEl = document.getElementById('scryfall-results');
    if (!cards.length) {
      resultsEl.innerHTML = '<p class="muted">No se encontraron cartas.</p>';
      return;
    }
    resultsEl.innerHTML = '';
    cards.forEach((card) => {
      const el = document.createElement('div');
      el.className = 'sf-card';
      el.innerHTML = `
        <img src="${card.image}" alt="${card.name}" loading="lazy" />
        <div class="sf-card-title" title="${card.name}">${card.name}</div>
        <div class="sf-card-add-row">
          <label class="sr-only" for="qty-${card.id}">Cantidad de ${card.name}</label>
          <input id="qty-${card.id}" class="sf-qty-input" type="number" min="1" max="99" value="1" inputmode="numeric" aria-label="Cantidad de ${card.name}" />
          <button class="btn-sm primary">Agregar</button>
        </div>
      `;
      el.querySelector('img').addEventListener('mouseenter', () => this.onInspectCard?.(card));
      el.querySelector('button').addEventListener('click', () => {
        const input = el.querySelector('.sf-qty-input');
        const qty = Math.min(99, Math.max(1, Number.parseInt(input.value, 10) || 1));
        this.addCardToDeck(card, qty);
        input.value = '1';
      });
      resultsEl.appendChild(el);
    });
  }

  addCardToDeck(card, qty = 1) {
    const existing = this.currentDeck.cards.find((c) => c.card.name === card.name);
    if (existing) {
      existing.qty += qty;
    } else {
      this.currentDeck.cards.push({ card, qty });
    }
    this.renderDeckList();
  }

  renderDeckList() {
    const listEl = document.getElementById('deck-list');
    const totalEl = document.getElementById('deck-total-cards');
    listEl.innerHTML = '';

    let total = 0;
    this.currentDeck.cards.forEach((entry, idx) => {
      total += entry.qty;
      const row = document.createElement('div');
      row.className = 'deck-item';
      row.innerHTML = `
        <span><strong>${entry.qty}x</strong> ${entry.card.name}</span>
        <div>
          <button class="btn-xs" data-delta="-1">-</button>
          <button class="btn-xs" data-delta="1">+</button>
        </div>
      `;
      row.addEventListener('mouseenter', () => this.onInspectCard?.(entry.card));
      row.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          entry.qty += Number(btn.dataset.delta);
          if (entry.qty <= 0) this.currentDeck.cards.splice(idx, 1);
          this.renderDeckList();
        });
      });
      listEl.appendChild(row);
    });

    totalEl.textContent = total;
  }

  renderSavedDecks() {
    const select = document.getElementById('saved-decks-select');
    select.innerHTML = '<option value="">-- Mazos guardados --</option>';
    Object.values(this.decks).forEach((d) => {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = `${d.name} (${d.cards.reduce((s, c) => s + c.qty, 0)})`;
      select.appendChild(opt);
    });
  }

  openImportModal() {
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');

    title.textContent = 'Importar lista de mazo (.txt)';
    body.innerHTML = `
      <p class="muted" style="margin-bottom:0.5rem;">Pegá tu lista (ej: <code>4 Lightning Bolt</code> por línea):</p>
      <textarea id="import-textarea" class="input-text" rows="10" placeholder="4 Lightning Bolt&#10;20 Mountain"></textarea>
      <div style="margin-top:0.6rem; display:flex; gap:0.5rem; justify-content:flex-end;">
        <button id="btn-run-import" class="btn primary">Importar</button>
      </div>
      <div id="import-progress" class="muted" style="margin-top:0.4rem;"></div>
    `;
    overlay.classList.remove('hidden');

    body.querySelector('#btn-run-import').addEventListener('click', async () => {
      const lines = body
        .querySelector('#import-textarea')
        .value.split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const prog = body.querySelector('#import-progress');
      prog.textContent = `Importando ${lines.length} líneas...`;

      for (const line of lines) {
        const match = line.match(/^(\d+)x?\s+(.+)$/i);
        const qty = match ? parseInt(match[1], 10) : 1;
        const name = match ? match[2] : line;
        const card = await fetchCardByName(name);
        if (card) this.addCardToDeck(card, qty);
      }
      overlay.classList.add('hidden');
    });
  }
}
