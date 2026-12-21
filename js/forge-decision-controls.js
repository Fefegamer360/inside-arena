/** Render protocol choices in the existing Inside Arena modal. */
export function renderForgeDecision(input, body, addButton, lookup = id => id) {
  const labelFor = item => item?.identity?.name || lookup(item?.id) || item?.id || '';
  function row(text) {
    const label = document.createElement('label');
    label.append(document.createTextNode(text + ' '));
    body.appendChild(label);
    return label;
  }
  function select(label, options, initial = '') {
    const element = document.createElement('select');
    for (const [value, text] of options) element.appendChild(new Option(text, value));
    element.value = initial;
    row(label).appendChild(element);
    return element;
  }
  function number(label, min, max, initial = min) {
    const element = document.createElement('input');
    element.type = 'number'; element.min = min; element.max = max; element.value = initial;
    row(label).appendChild(element);
    return element;
  }
  switch (input.type) {
    case 'chooseCards':
    case 'mulliganPutBack':
    case 'chooseBoardTargets': {
      const items = input.cards || input.candidates || [];
      const selected = new Set();
      items.forEach((item, index) => {
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.onchange = () => check.checked ? selected.add(index) : selected.delete(index);
        row(labelFor(item)).appendChild(check);
      });
      addButton('Confirmar', () => input.type === 'chooseBoardTargets'
        ? { targets: [...selected].map(i => items[i]) }
        : { cardIds: [...selected].map(i => items[i].id) });
      if (input.cancellable) addButton('Cancelar', { cancel: true });
      return true;
    }
    case 'chooseAttackers': {
      const entries = input.attackers.map(item => [item,
        select(lookup(item.attackerId), [['', 'Sin atacar'], ...item.validTargetIds.map(id =>
          [id, input.attackTargets.find(target => target.id === id)?.label || lookup(id)])],
        item.mustAttack ? item.validTargetIds[0] || '' : '')]);
      addButton('Confirmar', () => ({ assignments: entries.filter(([, control]) => control.value)
        .map(([item, control]) => ({ attackerId: item.attackerId, targetId: control.value })) }));
      return true;
    }
    case 'chooseBlockers': {
      const entries = input.availableBlockerIds.map(id => [id, select(lookup(id),
        [['', 'Sin bloquear'], ...input.attackers.filter(a => a.validBlockerIds.includes(id))
          .map(a => [a.attackerId, lookup(a.attackerId)])])]);
      addButton('Confirmar', () => ({ assignments: entries.filter(([, control]) => control.value)
        .map(([blockerId, control]) => ({ blockerId, attackerId: control.value })) }));
      return true;
    }
    case 'chooseNumber': {
      const value = number('Número', input.min, input.max);
      addButton('Confirmar', () => ({ number: Number(value.value) }));
      return true;
    }
    case 'chooseColor': {
      const entries = input.validColors.map(color => [color,
        number(color, 0, input.repeatAllowed ? input.amount : 1, 0)]);
      addButton('Confirmar', () => ({ colors: Object.fromEntries(entries.map(([color, n]) => [color, Number(n.value)])) }));
      return true;
    }
    case 'chooseFromSelection': {
      const entries = input.options.map(option => number(option.label, 0, option.canRepeat ? input.maxTotal : 1, 0));
      addButton('Confirmar', () => ({ indices: entries.flatMap((entry, index) =>
        Array.from({ length: Math.max(0, Math.min(input.maxTotal, Number(entry.value) || 0)) }, () => index)) }));
      return true;
    }
    case 'chooseDamageAssignmentOrder': {
      const ids = [...input.blockerIds];
      const list = document.createElement('div'); body.appendChild(list);
      function draw() {
        list.replaceChildren();
        ids.forEach((id, index) => {
          const line = document.createElement('div');
          line.append(document.createTextNode(lookup(id) + ' '));
          for (const [text, delta] of [['↑', -1], ['↓', 1]]) {
            const button = document.createElement('button'); button.type = 'button'; button.className = 'btn-xs';
            button.textContent = text; button.disabled = index + delta < 0 || index + delta >= ids.length;
            button.onclick = () => { [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]]; draw(); };
            line.appendChild(button);
          }
          list.appendChild(line);
        });
      }
      draw(); addButton('Confirmar', () => ({ ids })); return true;
    }
    case 'chooseCombatDamageAssignment': {
      const ids = [...input.blockerIds, ...(input.defenderId ? [input.defenderId] : [])];
      const entries = ids.map(id => [id, number(lookup(id), 0, input.totalDamage, 0)]);
      addButton('Confirmar', () => ({ assignments: entries.filter(([, n]) => Number(n.value) > 0)
        .map(([assigneeId, n]) => ({ assigneeId, damage: Number(n.value) })) }));
      return true;
    }
    case 'reorder':
    case 'scry': {
      const items = [...(input.items || input.cards || [])];
      const destinations = input.type === 'scry' ? input.zones : null;
      const zones = new Map(items.map(item => [item.id, destinations?.[0]]));
      const list = document.createElement('div'); body.appendChild(list);
      function draw() {
        list.replaceChildren();
        items.forEach((item, index) => {
          const line = document.createElement('div');
          line.append(document.createTextNode(item.card?.identity?.name || labelFor(item)));
          if (destinations) {
            const control = document.createElement('select');
            for (const zone of destinations) control.appendChild(new Option(zone, zone));
            control.value = zones.get(item.id);
            control.onchange = () => zones.set(item.id, control.value);
            line.appendChild(control);
          }
          for (const [text, delta] of [['↑', -1], ['↓', 1]]) {
            const button = document.createElement('button'); button.type = 'button'; button.className = 'btn-xs';
            button.textContent = text; button.disabled = index + delta < 0 || index + delta >= items.length;
            button.onclick = () => { [items[index], items[index + delta]] = [items[index + delta], items[index]]; draw(); };
            line.appendChild(button);
          }
          list.appendChild(line);
        });
      }
      draw();
      addButton('Confirmar', () => destinations
        ? { zones: destinations.map(zone => items.filter(item => zones.get(item.id) === zone).map(item => item.id)) }
        : { ids: items.map(item => item.id) });
      return true;
    }
    default: return false;
  }
}
