import { ForgeTableProjection } from './forge-table-projection.js';
import { forgeResponse } from './forge-prompt-response.js';

/** Experimental local bridge. All game decisions are supplied by Forge. */
export function attachLocalForge(table, onOpponents) {
  let generation = null;
  let timer;
  let lastPrompt;
  let currentPrompt;
  let catalog = new Map();
  const projection = new ForgeTableProjection((identity) => catalog.get(identity?.name));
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
    await request('/forge/respond', { generation, promptId: prompt.promptId, action: forgeResponse(prompt.input, choice) });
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
    } else if (input.type === 'chooseNumber') {
      const number = document.createElement('input');
      number.type = 'number'; number.min = input.min; number.max = input.max; number.value = input.min;
      body.appendChild(number);
      addButton('Confirmar', () => ({ number: Number(number.value) }));
    } else if (['chooseCards', 'mulliganPutBack', 'chooseBoardTargets'].includes(input.type)) {
      const items = input.cards || input.candidates || [];
      const selected = new Set();
      for (const [index, item] of items.entries()) {
        const label = document.createElement('label');
        const check = document.createElement('input'); check.type = 'checkbox';
        check.onchange = () => check.checked ? selected.add(index) : selected.delete(index);
        label.append(check, document.createTextNode(item.identity?.name || item.id));
        body.appendChild(label);
      }
      addButton('Confirmar', () => input.type === 'chooseBoardTargets'
        ? { targets: [...selected].map(i => items[i]) }
        : { cardIds: [...selected].map(i => items[i].id) });
      if (input.cancellable) addButton('Cancelar', { cancel: true });
    } else if (input.type === 'chooseAttackers' || input.type === 'chooseBlockers') {
      const controls = [];
      for (const item of input.attackers) {
        const label = document.createElement('label');
        label.textContent = item.attackerId;
        const select = document.createElement('select');
        select.appendChild(new Option('Sin asignar', ''));
        const choices = input.type === 'chooseAttackers' ? item.validTargetIds : item.validBlockerIds;
        for (const id of choices) select.appendChild(new Option(id, id));
        label.appendChild(select); body.appendChild(label); controls.push([item, select]);
      }
      addButton('Confirmar', () => ({ assignments: controls.filter(([, s]) => s.value).map(([item, s]) =>
        input.type === 'chooseAttackers' ? { attackerId: item.attackerId, targetId: s.value }
          : { attackerId: item.attackerId, blockerId: s.value }) }));
    } else {
      body.textContent = 'Esta decisión todavía no tiene controles locales disponibles: ' + input.type;
    }
    overlay.classList.remove('hidden');
  }
  async function poll() {
    try {
      const view = await request('/forge/view');
      if (generation !== view.generation) return;
      if (view.error) table.log(view.error);
      if (view.state) {
        const game = view.state.gameView;
        const localId = game.players[0]?.id;
        if (localId) {
          const projected = projection.project(view.state, localId);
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
          const signature = JSON.stringify([game, localId]);
          if (signature !== table.forgeViewSignature) {
            table.forgeViewSignature = signature;
            table.render();
          }
        }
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
        } else showPrompt(view.prompt);
      }
    } catch (error) { table.log(error.message); }
    finally { if (generation !== null) timer = setTimeout(poll, 350); }
  }

  table.loadDeck = async (deck) => {
    if (!deck) return;
    clearTimeout(timer);
    catalog = new Map(deck.cards.map(({ card }) => [card.name, card]));
    try {
      const result = await request('/forge/start', { deck });
      generation = result.generation;
      lastPrompt = undefined;
      table.state.deckLoaded = true;
      poll();
    } catch (error) { table.log(error.message); }
  };
  // The local Forge prompt owns game actions while this mode is enabled.
  for (const method of ['drawCards', 'mulligan', 'keepOpeningHand', 'endTurn', 'passPriority',
    'playFromHand', 'togglePermanentTap', 'handleContextAction', 'startCombat', 'confirmAttackers',
    'confirmBlockers', 'resolveCombat', 'untapAll', 'shuffleLibrary', 'createToken', 'changeLife']) {
    table[method] = () => {};
  }

  const originalRender = table.render.bind(table);
  table.render = () => {
    originalRender();
    const controls = document.getElementById('priority-controls');
    const status = document.getElementById('priority-status');
    const pass = document.getElementById('btn-pass-priority');
    if (!controls || !status || !pass) return;
    const priority = currentPrompt?.input?.type === 'chooseAction';
    controls.classList.toggle('hidden', !priority);
    if (priority) {
      status.textContent = 'Tienes prioridad. Juega una carta o pasa.';
      pass.hidden = false;
      pass.disabled = false;
    }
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
  table.passPriority = () => {
    if (currentPrompt?.input?.type === 'chooseAction') {
      respond(currentPrompt, {}).catch(error => table.log(error.message));
    }
  };
}
