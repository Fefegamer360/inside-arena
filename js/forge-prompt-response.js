/** Build protocol responses from explicit player choices. Forge validates the result. */
export function forgeResponse(input, choice) {
  const type = input?.type;
  let output;
  switch (type) {
    case 'diceRolled': output = { type: 'diceRolledAcknowledged' }; break;
    case 'revealCards': output = { type: 'revealCardsAcknowledged' }; break;
    case 'mulligan': output = { type: 'mulliganDecision', keep: Boolean(choice.keep) }; break;
    case 'mulliganPutBack': output = { type: 'mulliganPutBackDecision', cardIds: choice.cardIds }; break;
    case 'chooseAction':
      output = choice.actionId
        ? { type: 'act', actionId: choice.actionId }
        : { type: 'pass', exhaustStack: Boolean(choice.exhaustStack), ...(choice.until ? { until: choice.until } : {}) };
      break;
    case 'payManaCost':
      output = choice.cancel ? { type: 'cancel' } : choice.actionId
        ? { type: 'act', actionId: choice.actionId } : { type: 'pay', auto: Boolean(choice.auto) };
      break;
    case 'chooseAttackers': output = { type: 'declareAttackers', assignments: choice.assignments }; break;
    case 'chooseBlockers': output = { type: 'declareBlockers', assignments: choice.assignments }; break;
    case 'chooseBoardTargets':
      output = choice.cancel ? { type: 'cancel' } : { type: 'boardTargets', chosen: choice.targets };
      break;
    case 'chooseColor': output = { type: 'colorDecision', chosenColors: choice.colors }; break;
    case 'chooseDamageAssignmentOrder': output = { type: 'damageAssignmentOrderDecision', orderedBlockerIds: choice.ids }; break;
    case 'chooseCombatDamageAssignment': output = { type: 'combatDamageAssignmentDecision', assignments: choice.assignments }; break;
    case 'chooseBoolean': output = { type: 'decision', value: choice.value }; break;
    case 'chooseCards': output = { type: 'chooseCardsDecision', chosenCardIds: choice.cardIds }; break;
    case 'chooseFromSelection': output = { type: 'selectionDecision', chosenIndices: choice.indices }; break;
    case 'chooseNumber': output = { type: 'numberDecision', chosenNumber: choice.number }; break;
    case 'reorder': output = { type: 'reorderDecision', orderedIds: choice.ids }; break;
    case 'scry': output = { type: 'scryDecision', zoneCardIds: choice.zones }; break;
    default: throw new Error(`Decisión de Forge sin adaptador: ${type}`);
  }
  return { type, output };
}
