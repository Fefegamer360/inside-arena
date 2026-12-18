import { searchScryfall, searchCardsByPrintedName, fetchCardByName, fetchCardByPrintedName } from './scryfall.js?v=rules-engine-1';

const STORAGE_KEY = 'inside_arena_decks_v1';

export class DeckBuilder {
  constructor({ onDecksChanged, onInspectCard }) {
    this.onDecksChanged = onDecksChanged;
    this.onInspectCard = onInspectCard;
    this.decks = this.loadDecks();
    this.deckListFilter = '';
    this.deckListSort = 'added';
    this.currentDeck = {
      id: Date.now().toString(),
      name: 'Nuevo Mazo',
      cards: [], // [{ card, qty }]
    };

    this.bindUI();
    document.getElementById('deck-name-input').value = this.currentDeck.name;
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
        const language = document.getElementById('card-search-language').value;
        const cards = language === 'es'
          ? await searchCardsByPrintedName(q)
          : await searchScryfall(q);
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
        document.getElementById('card-search-language').value = 'all';
        queryInput.value = chip.dataset.q;
        runSearch();
      });
    });

    document.getElementById('btn-save-deck').addEventListener('click', () => {
      const name = document.getElementById('deck-name-input').value.trim() || 'Mazo sin nombre';
      this.currentDeck.name = name;
      this.decks[this.currentDeck.id] = structuredClone(this.currentDeck);
      this.saveDecksToStorage();
      document.getElementById('saved-decks-select').value = this.currentDeck.id;
      document.getElementById('btn-save-deck').textContent = '💾 Guardar cambios';
    });

    document.getElementById('btn-new-deck').addEventListener('click', () => {
      this.currentDeck = { id: Date.now().toString(), name: 'Nuevo Mazo', cards: [] };
      document.getElementById('deck-name-input').value = this.currentDeck.name;
      document.getElementById('saved-decks-select').value = '';
      document.getElementById('btn-save-deck').textContent = '💾 Guardar';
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
        document.getElementById('btn-save-deck').textContent = '💾 Guardar cambios';
      }
    });

    document.getElementById('deck-list-filter').addEventListener('input', (event) => {
      this.deckListFilter = event.target.value.trim().toLowerCase();
      this.renderDeckList();
    });
    document.getElementById('deck-list-sort').addEventListener('change', (event) => {
      this.deckListSort = event.target.value;
      this.renderDeckList();
    });

    document.getElementById('btn-export-deck').addEventListener('click', () => {
      const lines = this.currentDeck.cards.map((entry) => `${entry.qty} ${entry.card.printed_name || entry.card.name}`);
      const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${this.currentDeck.name.replace(/\s+/g, '_')}.txt`;
      a.click();
    });

    document.getElementById('btn-import-deck').addEventListener('click', () => {
      this.openImportModal();
    });

    document.getElementById('deck-name-input').addEventListener('input', (event) => {
      this.currentDeck.name = event.target.value.trim() || 'Mazo sin nombre';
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
      const displayName = card.printed_name || card.name;
      el.innerHTML = `
        <img src="${card.image}" alt="${card.name}" loading="lazy" />
        <div class="sf-card-title" title="${displayName}">${displayName}</div>
        <div class="sf-card-add-row">
          <label class="sr-only" for="qty-${card.id}">Cantidad de ${displayName}</label>
          <input id="qty-${card.id}" class="sf-qty-input" type="number" min="1" max="99" value="1" inputmode="numeric" aria-label="Cantidad de ${displayName}" />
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
    const existing = this.currentDeck.cards.find((c) => c.card.id === card.id || c.card.name === card.name);
    if (existing) {
      existing.qty += qty;
      if (card.printed_name) {
        existing.card.printed_name = card.printed_name;
        existing.card.lang = card.lang;
      }
    } else {
      this.currentDeck.cards.push({ card, qty });
    }
    this.renderDeckList();
  }

  renderDeckList() {
    const listEl = document.getElementById('deck-list');
    const totalEl = document.getElementById('deck-total-cards');
    const typeSummary = document.getElementById('deck-type-summary');
    listEl.replaceChildren();
    let total = 0;
    let lands = 0;
    let creatures = 0;
    this.currentDeck.cards.forEach((entry) => {
      total += entry.qty;
    });
    totalEl.textContent = total;
    this.currentDeck.cards.forEach(({ card, qty }) => {
      if (/\bland\b/i.test(card.type_line)) lands += qty;
      else if (/\bcreature\b/i.test(card.type_line)) creatures += qty;
    });
    typeSummary.textContent = `${lands} tierras · ${creatures} criaturas · ${total - lands - creatures} otras`;

    const cards = this.currentDeck.cards.filter(({ card }) => {
      const searchable = `${card.name} ${card.printed_name || ''} ${card.type_line || ''}`.toLowerCase();
      return searchable.includes(this.deckListFilter);
    });
    if (this.deckListSort === 'name') cards.sort((a, b) => a.card.name.localeCompare(b.card.name));
    if (this.deckListSort === 'type') cards.sort((a, b) => (a.card.type_line || '').localeCompare(b.card.type_line || '') || a.card.name.localeCompare(b.card.name));

    cards.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'deck-item';
      const image = document.createElement('img');
      image.className = 'deck-thumb';
      image.src = entry.card.image;
      image.alt = '';
      image.loading = 'lazy';
      const info = document.createElement('div');
      info.className = 'deck-item-info';
      const name = document.createElement('strong');
      name.className = 'deck-item-name';
      name.textContent = entry.card.printed_name || entry.card.name;
      const type = document.createElement('span');
      type.className = 'deck-item-type muted';
      type.textContent = entry.card.type_line || 'Tipo desconocido';
      info.append(name, type);

      const controls = document.createElement('div');
      controls.className = 'deck-qty-controls';
      const decrease = document.createElement('button');
      decrease.className = 'btn-xs';
      decrease.type = 'button';
      decrease.textContent = '−';
      decrease.disabled = entry.qty <= 0;
      decrease.setAttribute('aria-label', `Quitar una copia de ${entry.card.name}`);
      const quantity = document.createElement('input');
      quantity.className = 'deck-qty-input';
      quantity.type = 'number';
      quantity.min = '0';
      quantity.max = '99';
      quantity.step = '1';
      quantity.value = entry.qty;
      quantity.inputMode = 'numeric';
      quantity.setAttribute('aria-label', `Cantidad de ${entry.card.name}`);
      const increase = document.createElement('button');
      increase.className = 'btn-xs';
      increase.type = 'button';
      increase.textContent = '+';
      increase.disabled = entry.qty >= 99;
      increase.setAttribute('aria-label', `Agregar una copia de ${entry.card.name}`);

      const updateQuantity = (next) => {
        const index = this.currentDeck.cards.indexOf(entry);
        if (index === -1) return;
        const parsed = Number.parseInt(next, 10);
        if (!Number.isFinite(parsed)) return;
        const value = Math.max(0, Math.min(99, parsed));
        if (value === 0) this.currentDeck.cards.splice(index, 1);
        else entry.qty = value;
        this.renderDeckList();
        if (this.decks[this.currentDeck.id]) {
          this.decks[this.currentDeck.id] = structuredClone(this.currentDeck);
          this.saveDecksToStorage();
        }
      };
      decrease.addEventListener('click', () => updateQuantity(entry.qty - 1));
      increase.addEventListener('click', () => updateQuantity(entry.qty + 1));
      quantity.addEventListener('change', () => updateQuantity(quantity.value));
      controls.append(decrease, quantity, increase);
      row.append(image, info, controls);
      row.addEventListener('mouseenter', () => this.onInspectCard?.(entry.card));
      listEl.appendChild(row);
    });

    if (!cards.length && this.currentDeck.cards.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No hay cartas que coincidan con el filtro.';
      listEl.appendChild(empty);
    }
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
      <p class="muted" style="margin-bottom:0.5rem;">Seleccioná un archivo .txt o pegá la lista. Se aceptan nombres en español, por ejemplo <code>4x Relámpago</code>:</p>
      <input id="import-file" class="input-text" type="file" accept=".txt,text/plain" />
      <textarea id="import-textarea" class="input-text" rows="10" placeholder="4x Relámpago&#10;20 Montaña"></textarea>
      <div style="margin-top:0.6rem; display:flex; gap:0.5rem; justify-content:flex-end;">
        <button id="btn-run-import" class="btn primary">Importar</button>
      </div>
      <div id="import-progress" class="muted" style="margin-top:0.4rem;"></div>
    `;
    overlay.classList.remove('hidden');

    const textarea = body.querySelector('#import-textarea');
    body.querySelector('#import-file').addEventListener('change', async (event) => {
      const file = event.target.files?.[0];
      if (file) textarea.value = await file.text();
    });

    let unresolved = null;
    let imported = 0;
    body.querySelector('#btn-run-import').addEventListener('click', async () => {
      const prog = body.querySelector('#import-progress');
      const button = body.querySelector('#btn-run-import');
      if (!unresolved) unresolved = this.parseImportList(textarea.value);
      if (!unresolved.length) {
        prog.textContent = 'No encontré nombres de cartas en la lista.';
        return;
      }
      button.disabled = true;
      const missing = [];
      for (let index = 0; index < unresolved.length; index++) {
        const { qty, name } = unresolved[index];
        prog.textContent = `Buscando carta ${index + 1}/${unresolved.length}: ${name}`;
        try {
          const card = await fetchCardByPrintedName(name) || await fetchCardByName(name);
          if (card) {
            this.addCardToDeck(card, Math.min(99, qty));
            imported++;
          } else missing.push({ qty, name });
        } catch {
          missing.push({ qty, name });
        }
      }
      unresolved = missing;
      if (imported) {
        const nameInput = document.getElementById('deck-name-input');
        this.currentDeck.name = nameInput.value.trim() || this.currentDeck.name;
        this.decks[this.currentDeck.id] = structuredClone(this.currentDeck);
        this.saveDecksToStorage();
      }
      if (missing.length) {
        prog.textContent = `Agregué ${imported} cartas. No encontré: ${missing.slice(0, 5).map((item) => item.name).join(', ')}${missing.length > 5 ? ` y ${missing.length - 5} más` : ''}. Podés corregirlas e importar otra vez.`;
        button.disabled = false;
        button.textContent = 'Reintentar importación';
      } else {
        prog.textContent = `Listo: agregué ${imported} cartas.`;
        setTimeout(() => overlay.classList.add('hidden'), 900);
      }
    });
  }

  parseImportList(text) {
    const entries = new Map();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('//') || /^(deck|sideboard|mainboard|mazo|banquillo)\s*:?\s*$/i.test(line)) continue;
      const match = line.match(/^(\d+)\s*x?\s+(.+)$/i);
      const qty = match ? Number.parseInt(match[1], 10) : 1;
      let name = (match ? match[2] : line).trim();
      name = name.replace(/\s+\([a-z0-9]{2,8}\)\s+\S+$/i, '').replace(/\s+\[[a-z0-9]{2,8}\]\s+\S+$/i, '').trim();
      if (!name || qty < 1) continue;
      const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
      const existing = entries.get(key);
      if (existing) existing.qty += qty;
      else entries.set(key, { qty, name });
    }
    return [...entries.values()];
  }
}
