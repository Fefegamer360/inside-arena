import { fetchCardByName, searchScryfall } from './scryfall.js?v=rules-engine-1';
import { ForgeCardCatalog } from './forge-card-catalog.js';
import { renderForgeDecision } from './forge-decision-controls.js';
import { ForgeTableProjection } from './forge-table-projection.js';
import { forgeResponse } from './forge-prompt-response.js';

/** Experimental local bridge. All game decisions are supplied by Forge. */
export function attachLocalForge(table, onOpponents, getDecks = () => []) {
  let generation = null;
  let timer;
  let lastPrompt;
  let currentPrompt;
  let latestGame;
  let seat = 0;
  let seatCount = 1;
  let catalogSeat = 0;
  let handingOff = false;
  const hotseat = new URLSearchParams(location.search).get('mode') === 'hotseat';
  let catalog = new ForgeCardCatalog();
  const extraCards = new Map();
  const attemptedNames = new Set();
  let lookupQueue = Promise.resolve();
  function resolveCard(identity) {
    const original = catalog.resolve(identity);
    if (original) return original;
    const name = identity?.name;
    if (!name || catalog.isAmbiguous(name)) return null;
    if (extraCards.has(name)) return extraCards.get(name);
    if (!attemptedNames.has(name)) {
      attemptedNames.add(name);
      lookupQueue = lookupQueue.then(async () => {
        let card = await fetchCardByName(name, { exact: true });
        if (!card && identity.isToken) {
          const tokenName = name.replace(/ token$/i, '');
          const matches = await searchScryfall('t:token name:"' + tokenName.replace(/["\\]/g, '') + '"');
          card = matches.find(item => item.name.toLowerCase() === tokenName.toLowerCase()) || null;
        }
        if (card) {
          extraCards.set(name, card);
          table.forgeViewSignature = null;
        }
      }).catch(() => {}).then(() => new Promise(resolve => setTimeout(resolve, 150)));
    }
    return null;
  }
  const labels = new Map();
  let attackTargets = new Map();
  const projection = new ForgeTableProjection(resolveCard);
  async function request(path, data) {
    const response = await fetch(path, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Error de Forge.');
    return result;
  }
  const overlay = document.getElementById('modal-overlay');
  const title = document.getElementById('modal-title');
  const body = document.getElementById('modal-body');
  async function respond(prompt, choice) {
    await request('/forge/respond', { generation, seat, promptId: prompt.promptId, action: forgeResponse(prompt.input, choice) });
    overlay.classList.add('hidden');
  }
  function showPrompt(prompt) {
    const input = prompt.input;
    title.textContent = input.presentation?.title || ({
      mulligan: 'Mano inicial', chooseAction: 'Prioridad', chooseAttackers: 'Declarar atacantes',
      chooseBlockers: 'Declarar bloqueadores',
    })[input.type] || 'Decisión de Forge';
    body.replaceChildren();
    const addButton = (label, choice) => {
      const button = document.createElement('button');
      button.className = 'btn-sm';
      button.textContent = label;
      button.onclick = async () => {
        button.disabled = true;
        try { await respond(prompt, typeof choice === 'function' ? choice() : choice); }
        catch (error) { table.log(error.message); button.disabled = false; }
      };
      body.appendChild(button);
    };
    if (input.type === 'diceRolled' || input.type === 'revealCards') addButton('Continuar', {});
    else if (input.type === 'mulligan') {
      addButton('Conservar mano', { keep: true });
      addButton('Mulligan', { keep: false });
    } else if (input.type === 'chooseAction') {
      for (const action of input.actions) addButton(action.label || action.type, { actionId: action.id });
      addButton('Pasar prioridad', {});
    } else if (input.type === 'payManaCost') {
      for (const action of input.actions) addButton(action.description || action.type, { actionId: action.id });
      if (input.canConfirmFromPool) addButton('Pagar', { auto: false });
      addButton('Cancelar', { cancel: true });
    } else if (input.type === 'chooseBoolean') {
      addButton(input.confirmLabel, { value: true });
      addButton(input.denyLabel, { value: false });
    } else if (renderForgeDecision(input, body, addButton, id => labels.get(id) || id)) {
      // The decision controls use the same modal as the rest of the table.
    } else {
      body.textContent = 'Esta decisión todavía no tiene controles locales disponibles: ' + input.type;
    }
    overlay.classList.remove('hidden');
  }
  async function poll() {
    try {
      const view = await request('/forge/view?seat=' + seat);
      if (generation !== view.generation) return;
      seatCount = view.seatCount || 1;
      if (seatCount > 1 && (!view.prompt || view.prompt.input?.type === 'gameOver') && view.waitingSeats?.length && !handingOff) {
        const next = view.waitingSeats[0];
        if (next !== seat) {
          handingOff = true;
          currentPrompt = null;
          table.state.hand = [];
          table.render();
          title.textContent = 'Cambio de jugador';
          body.replaceChildren();
          const button = document.createElement('button');
          button.className = 'btn-sm';
          button.textContent = 'Continuar como jugador ' + (next + 1);
          button.onclick = () => {
            seat = next;
            handingOff = false;
            lastPrompt = undefined;
            table.forgeViewSignature = null;
            projection.positions.clear();
            overlay.classList.add('hidden');
          };
          body.appendChild(button);
          overlay.classList.remove('hidden');
        }
      }
      if (handingOff) return;
      if (view.sourceDeck && seatCount > 1 && catalogSeat !== seat) {
        catalog = new ForgeCardCatalog(view.sourceDeck.cards.map(({ card }) => card));
        catalogSeat = seat;
        table.forgeViewSignature = null;
      }
      if (view.error) table.log(view.error);
      if (view.state) {
        const game = view.state.gameView;
        latestGame = game;
        const localId = seatCount > 1 ? game.players.find(p => p.id === 'player-' + seat)?.id : game.players[0]?.id;
        const signature = JSON.stringify([game, localId]);
        if (localId && signature !== table.forgeViewSignature) {
          const projected = projection.project(view.state, localId);
          labels.clear();
          for (const player of projected.players) labels.set(player.id, player.name);
          for (const zone of projected.zones) for (const item of zone.cards) {
            if (!item.flipped) labels.set(item.uid, item.card.name);
          }
          const own = projected.battlefield.filter(c => c.controllerId === localId);
          Object.assign(table.state, {
            life: projected.life, counters: projected.counters, hand: projected.hand,
            library: Array.from({ length: projected.libraryCount }, () => ({})),
            battlefield: own, graveyard: projected.graveyard, exile: projected.exile,
            command: projected.command, turnNumber: projected.turnNumber,
            gameStarted: true, deckLoaded: true,
          });
          const opponents = projected.players.filter(p => p.id !== localId).map(p => ({
            peerId: p.id, name: p.name, life: p.life, counters: p.counters,
            handCount: projected.zones.find(z => z.ownerId === p.id && z.zone === 'hand')?.count || 0,
            libraryCount: projected.zones.find(z => z.ownerId === p.id && z.zone === 'library')?.count || 0,
            battlefield: projected.battlefield.filter(c => c.controllerId === p.id),
            ...Object.fromEntries(['graveyard', 'exile', 'command'].map(zone =>
              [zone, projected.zones.find(z => z.ownerId === p.id && z.zone === zone)?.cards || []])),
            turnNumber: projected.turnNumber,
          }));
          onOpponents(opponents);
          table.forgeViewSignature = signature;
          table.render();
        }
      }
      if (view.state?.gameView?.gameOver) {
        const winner = view.state.gameView.players.find(p => p.id === view.state.gameView.winnerId);
        await request('/forge/stop', {});
        generation = null;
        currentPrompt = null;
        table.state.gameStarted = false;
        table.state.deckLoaded = false;
        table.render();
        title.textContent = 'Partida terminada';
        body.textContent = winner ? 'Ganador: ' + winner.name : 'La partida terminó en empate.';
        overlay.classList.remove('hidden');
        return;
      }
      currentPrompt = view.prompt;
      if (view.prompt?.input?.type === 'chooseAction' && view.prompt.input.actions.length === 0) {
        await respond(view.prompt, {});
        return;
      }
      if (view.prompt && view.prompt.promptId !== lastPrompt) {
        lastPrompt = view.prompt.promptId;
        if (view.prompt.input.type === 'gameOver') table.log('La partida terminó.');
        else if (view.prompt.input.type === 'chooseAction') {
          overlay.classList.add('hidden');
          table.render();
        } else if (view.prompt.input.type === 'chooseAttackers') {
          attackTargets = new Map(view.prompt.input.attackers.filter(a => a.mustAttack && a.validTargetIds.length)
            .map(a => [a.attackerId, a.validTargetIds[0]]));
          overlay.classList.add('hidden');
          table.render();
        } else if (view.prompt.input.type === 'chooseBlockers') {
          overlay.classList.add('hidden');
          table.render();
        } else showPrompt(view.prompt);
      }
    } catch (error) { table.log(error.message); }
    finally { if (generation !== null) timer = setTimeout(poll, 350); }
  }

  function chooseSeats(firstDeck) {
    return new Promise(resolve => {
      const decks = getDecks();
      const selections = [];
      const closeButton = document.getElementById('modal-close');
      const finish = value => {
        closeButton.removeEventListener('click', cancelSelection, true);
        overlay.removeEventListener('click', cancelOutside, true);
        document.removeEventListener('keydown', cancelOnEscape, true);
        overlay.classList.add('hidden');
        resolve(value);
      };
      const cancelSelection = () => finish(null);
      const cancelOutside = event => { if (event.target === overlay) cancelSelection(); };
      const cancelOnEscape = event => { if (event.key === 'Escape') cancelSelection(); };
      closeButton.addEventListener('click', cancelSelection, true);
      overlay.addEventListener('click', cancelOutside, true);
      document.addEventListener('keydown', cancelOnEscape, true);
      title.textContent = 'Preparar partida local';
      body.replaceChildren();
      const count = document.createElement('select');
      for (const n of [2, 3, 4]) count.appendChild(new Option(n + ' jugadores', n));
      body.appendChild(count);
      const rows = document.createElement('div');
      body.appendChild(rows);
      function draw() {
        rows.replaceChildren(); selections.length = 0;
        for (let i = 0; i < Number(count.value); i++) {
          const label = document.createElement('label');
          label.textContent = 'Jugador ' + (i + 1) + ' ';
          const select = document.createElement('select');
          for (const deck of decks) select.appendChild(new Option(deck.name, deck.id));
          select.value = firstDeck.id;
          label.appendChild(select); rows.appendChild(label); selections.push(select);
        }
      }
      count.onchange = draw; draw();
      const start = document.createElement('button');
      start.className = 'btn-sm'; start.textContent = 'Iniciar partida';
      start.onclick = () => {
        const chosen = selections.map(select => decks.find(deck => String(deck.id) === select.value));
        if (chosen.some(deck => !deck)) return;
        finish(chosen);
      };
      const cancel = document.createElement('button');
      cancel.className = 'btn-sm'; cancel.textContent = 'Cancelar';
      cancel.onclick = cancelSelection;
      body.append(start, cancel);
      overlay.classList.remove('hidden');
    });
  }

  table.loadDeck = async (deck) => {
    if (!deck) return;
    const selected = hotseat ? await chooseSeats(deck) : null;
    if (hotseat && !selected) return;
    seat = 0;
    catalogSeat = 0;
    handingOff = false;
    clearTimeout(timer);
    projection.positions.clear();
    table.forgeViewSignature = null;
    latestGame = null;
    catalog = new ForgeCardCatalog(deck.cards.map(({ card }) => card));
    try {
      const result = await request('/forge/start', selected
        ? { decks: selected, playerNames: selected.map((_, i) => 'Jugador ' + (i + 1)), startingLife: table.state.startingLife }
        : { deck, startingLife: table.state.startingLife });
      generation = result.generation;
      lastPrompt = undefined;
      table.state.deckLoaded = true;
      poll();
    } catch (error) {
      table.log(error.message);
      title.textContent = 'No se pudo iniciar la partida';
      body.textContent = error.message;
      overlay.classList.remove('hidden');
    }
  };
  // The local Forge prompt owns game actions while this mode is enabled.
  for (const method of ['drawCards', 'mulligan', 'keepOpeningHand', 'endTurn', 'passPriority',
    'playFromHand', 'togglePermanentTap', 'handleContextAction', 'startCombat', 'confirmAttackers',
    'confirmBlockers', 'resolveCombat', 'untapAll', 'shuffleLibrary', 'createToken', 'changeLife']) {
    table[method] = () => {};
  }

  table.renderCombatControls = () => {
    const controls = document.getElementById('combat-controls');
    const status = document.getElementById('combat-status');
    const actions = document.getElementById('combat-actions');
    if (!controls || !status || !actions) return;
    const type = currentPrompt?.input?.type;
    const visible = type === 'chooseAttackers' || type === 'chooseBlockers';
    controls.classList.toggle('hidden', !visible);
    actions.replaceChildren();
    if (!visible) return;
    status.textContent = type === 'chooseAttackers'
      ? 'Selecciona atacantes en tu campo y confirma.' : 'Elige las bloqueadoras.';
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn-sm';
    button.dataset.combatAction = type === 'chooseAttackers' ? 'confirm-attackers' : 'declare-blockers';
    button.textContent = type === 'chooseAttackers' ? 'Confirmar atacantes' : 'Declarar bloqueadores';
    actions.appendChild(button);
  };
  const originalOpenZone = table.openZoneModal.bind(table);
  table.openZoneModal = (titleText, zoneKey) => {
    if (generation === null) return originalOpenZone(titleText, zoneKey);
    title.textContent = titleText + ' (' + table.state[zoneKey].length + ')';
    body.replaceChildren();
    if (zoneKey === 'library') {
      body.textContent = 'Forge mostrará las cartas de la biblioteca cuando una decisión lo requiera.';
    } else {
      const grid = document.createElement('div');
      grid.style.display = 'grid';
      grid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(120px, 1fr))';
      grid.style.gap = '0.5rem';
      for (const item of [...table.state[zoneKey]].reverse()) {
        const button = document.createElement('button');
        button.className = 'sf-card';
        button.textContent = item.card.name;
        if (item.card.image) {
          const image = document.createElement('img');
          image.src = item.card.image; image.alt = item.card.name;
          button.replaceChildren(image);
        }
        button.onclick = () => table.showCardDetail(item.card);
        grid.appendChild(button);
      }
      body.appendChild(grid);
    }
    overlay.classList.remove('hidden');
  };
  table.requireTurn = () => false;

  const originalRender = table.render.bind(table);
  table.render = () => {
    for (const permanent of table.state.battlefield) {
      permanent.attackSelected = currentPrompt?.input?.type === 'chooseAttackers' && attackTargets.has(permanent.uid);
    }
    originalRender();
    document.querySelectorAll('#battlefield .bf-card').forEach((element, index) => {
      element.dataset.forgeObjectId = table.state.battlefield[index]?.uid || '';
    });
    const controls = document.getElementById('priority-controls');
    const status = document.getElementById('priority-status');
    const pass = document.getElementById('btn-pass-priority');
    if (!controls || !status || !pass) return;
    const priority = currentPrompt?.input?.type === 'chooseAction';
    const stack = latestGame?.stack || [];
    controls.classList.toggle('hidden', !priority && !stack.length);
    pass.hidden = !priority;
    const list = document.getElementById('stack-items');
    if (list) {
      list.replaceChildren();
      for (const spell of [...stack].reverse()) {
        const item = document.createElement('li');
        item.textContent = spell.identity?.name || spell.sourceAbilityText || spell.text || 'Habilidad';
        list.appendChild(item);
      }
    }
    if (priority) {
      status.textContent = 'Tienes prioridad. Juega una carta o pasa.';
      pass.disabled = false;
    } else status.textContent = 'Pila';
  };
  function sendAction(action) {
    if (!currentPrompt || !action) return;
    respond(currentPrompt, { actionId: action.id }).catch(error => table.log(error.message));
  }
  function selectAction(cardId) {
    if (currentPrompt?.input?.type !== 'chooseAction') return;
    const actions = currentPrompt.input.actions.filter(a => a.cardId === cardId);
    if (actions.length === 1) sendAction(actions[0]);
    else if (actions.length > 1) showPrompt({ ...currentPrompt, input: { ...currentPrompt.input, actions } });
  }
  table.playFromHand = (uid) => selectAction(uid);
  table.togglePermanentTap = (permanent) => selectAction(permanent.uid);
  table.activatePermanentAbility = (permanent) => selectAction(permanent.uid);
  function toggleAttacker(id) {
    if (currentPrompt?.input?.type !== 'chooseAttackers') return;
    const option = currentPrompt.input.attackers.find(a => a.attackerId === id);
    if (!option?.validTargetIds.length) return;
    if (attackTargets.has(id)) {
      if (option.mustAttack) return;
      attackTargets.delete(id);
      table.render();
      return;
    }
    if (option.validTargetIds.length === 1) {
      attackTargets.set(id, option.validTargetIds[0]);
      table.render();
      return;
    }
    title.textContent = 'Elige objetivo del ataque';
    body.replaceChildren();
    for (const target of option.validTargetIds) {
      const button = document.createElement('button');
      button.className = 'btn-sm'; button.textContent = labels.get(target) || target;
      button.onclick = () => {
        attackTargets.set(id, target);
        overlay.classList.add('hidden');
        table.render();
      };
      body.appendChild(button);
    }
    overlay.classList.remove('hidden');
  }
  document.getElementById('battlefield')?.addEventListener('click', event => {
    if (currentPrompt?.input?.type !== 'chooseAttackers') return;
    const id = event.target.closest('.bf-card')?.dataset.forgeObjectId;
    if (!id) return;
    event.stopPropagation();
    toggleAttacker(id);
  }, true);
  table.handleContextAction = action => {
    if (action === 'attack') toggleAttacker(table.contextTargetUid);
    else if (action === 'activate') selectAction(table.contextTargetUid);
  };
  table.confirmAttackers = () => {
    if (currentPrompt?.input?.type !== 'chooseAttackers') return;
    const assignments = [...attackTargets].map(([attackerId, targetId]) => ({ attackerId, targetId }));
    respond(currentPrompt, { assignments }).catch(error => table.log(error.message));
  };
  table.showBlockerSelection = () => {
    if (currentPrompt?.input?.type === 'chooseBlockers') showPrompt(currentPrompt);
  };
  async function resume() {
    try {
      const view = await request('/forge/view');
      if (generation !== null || !view.state || !view.sourceDeck) return;
      catalog = new ForgeCardCatalog(view.sourceDeck.cards.map(({ card }) => card));
      seatCount = view.seatCount || 1;
      generation = view.generation;
      table.forgeViewSignature = null;
      poll();
    } catch {
      // The standard static site can also load this module without a local session.
    }
  }
  resume();
  table.passPriority = () => {
    if (currentPrompt?.input?.type === 'chooseAction') {
      respond(currentPrompt, {}).catch(error => table.log(error.message));
    }
  };
}
