// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── A hidden field an action names (`validate-security-action-hidden-field.ts`) ──

export const SECURITY_ACTION_HANDLER_READS_HIDDEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'security-action-handler-reads-hidden-field',
  covers: 'what a handler may read, and who the warning is about',
  paragraphs: [
    'The handler of a script action runs as the system: it reads every field of the record, whatever the ' +
      'permission sets of the user who pressed the button say, and what it returns to that user is its ' +
      'author\'s decision. So hiding a field in a permission set does not take an action away because the ' +
      'action\'s code names the field. The rule warns where that meets: a set hides a field ' +
      '(`readable: false`), holders of the set can run the action, and the handler names the field.',
    'The holders who can run it are the sets that can invoke the action. When the action declares ' +
      '`requiredPermissions`, they are the sets whose `systemPermissions` name every capability; otherwise ' +
      'they are the sets that grant read on the action\'s object. Each set is judged on its own.',
    'The handler\'s code is not parsed. A field is named when its name is an identifier in the source ' +
      '(`body.source`, or the text of a `handler` function the build has not lowered yet), so a name in a ' +
      'comment, in a string, or as a key of another object\'s record counts too. Before `os build` that ' +
      'is the text of the function itself; after it, the bundled code, which can hold more names. Only a field this stack declares, extends or has injected is judged, and ' +
      'only an action bound to that field\'s object.',
    'Three ways to settle it. First, read the handler: if it has no need of the field, take the name out. ' +
      'Second, if the action is not for these users, name a capability in `requiredPermissions` that this set ' +
      'does not hold. Third, if the handler needs the field and the action is for these users, make sure that ' +
      'what it returns shows nothing of the field to a caller who may not read it (a total, a yes or no, or a ' +
      'message that does not carry the value is fine), and then say so on the action, field by field and with ' +
      'the reason: `handlerReads: { last_stocktake: \'The posting routine keeps it. The answer does not name ' +
      'it.\' }`.',
    'An entry of `handlerReads` is the author\'s word for the whole handler, the code it shares with other ' +
      'actions included. It settles the warning for that action and that field, whichever set hides the ' +
      'field, and no other: a further hidden field the handler comes to name warns again. A later change of ' +
      'the handler is not checked again, so read the entry again when you change it. The entry grants nothing ' +
      'and hides nothing. One that settles no warning is reported ' +
      '(`os explain security-action-handler-reads-unmatched`).',
    'A warning, not an error: a handler that reads a hidden field to compute something is a ' +
      'legitimate design, and the build cannot tell what the answer carries.',
    'Not reported: an action the set is not shown at all, because it names the field outside its ' +
      'labels, messages and handler code (`os explain security-action-withheld-by-hidden-field`); a script ' +
      'action that names a registered function instead of carrying its code; and a stack that declares ' +
      'no permission sets.',
  ],
};

export const SECURITY_ACTION_HANDLER_READS_UNMATCHED_EXPLANATION: RuleExplanation = {
  rule: 'security-action-handler-reads-unmatched',
  covers: 'a `handlerReads` mark that settles no warning',
  paragraphs: [
    'An action\'s `handlerReads` names the hidden fields its author checked the handler for, each with the ' +
      'reason its answer shows nothing of the field. An entry is there to settle one warning, ' +
      '`security-action-handler-reads-hidden-field`. This rule reports an entry with no such warning to ' +
      'settle: the handler does not name the field (or the name is misspelled), the action carries no ' +
      'handler code, the action is bound to no object, or no permission set that can run the action hides ' +
      'the field.',
    'Remove the entry. Left in place it would settle the warning on the day a set hides the field, when ' +
      'nobody has looked at the handler for it.',
    'Not reported: a field that a permission set of another package in the same artifact hides, when the ' +
      'packages are judged one by one; an entry ' +
      'for a name that a `handler` function does not hold before the build has bundled it, since the bundle can hold ' +
      'more names; and an action on an object this stack does not define.',
  ],
};

export const SECURITY_ACTION_WITHHELD_BY_HIDDEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'security-action-withheld-by-hidden-field',
  covers: 'what withholds an action from a caller, and from whom',
  paragraphs: [
    'An action is withheld from a caller for what that caller would be served of it. When a permission ' +
      'set hides a field (`readable: false`) and an action names that field anywhere outside its labels, ' +
      'its messages and its handler code (a param, a default value, a `visible` or `disabled` condition, ' +
      'a key of `patch`, the condition of a notice, `target` and every other key), holders of the set ' +
      'are not shown the action, and an action a caller is not shown cannot be run by that caller, from ' +
      'the console, the API or an agent.',
    'That is often what the author wants, and nothing says it happened: an author who tests as an ' +
      'administrator sees the button. So this is a note. It names the set, the field, the action and the ' +
      'keys of the action that name the field, as the served object document reads them.',
    'The handler of a script action is the exception. A handler runs as the system, so a field name ' +
      'in its code withholds nothing (`os explain security-action-handler-reads-hidden-field`). To keep ' +
      'the action for the set, move the read of the field out of the keys the note names and into the ' +
      'handler, or drop it.',
    'Read like the warning beside it: only sets that could otherwise run the action (by ' +
      '`requiredPermissions`, else by read on the action\'s object), each set on its own, only fields this ' +
      'stack declares, extends or has injected. A param that reads another object through ' +
      '`objectOverride` is judged against the same set\'s rows on that object.',
  ],
};
