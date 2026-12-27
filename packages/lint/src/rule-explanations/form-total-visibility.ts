// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── A total the form adds up (`validate-form-total-visibility.ts`) ──────────

export const FORM_TOTAL_AMOUNT_UNREADABLE_EXPLANATION: RuleExplanation = {
  rule: 'form-total-amount-unreadable',
  covers: 'why a total added up by a form can go stale',
  paragraphs: [
    'A `record:line_items` block, an `object-master-detail-form` detail entry and a React page\'s ' +
      '`<ObjectForm subforms>` entry can save a document total: the browser adds up `amountField` over the ' +
      'lines and writes the sum to the parent\'s `totalField`. A person who may not read the amount is never ' +
      'sent it, so their browser cannot add it up, and the form leaves the total out of what it saves. Their ' +
      'lines are stored in full while the document keeps its old total, or none on a new document, for ' +
      'everyone who reads it later.',
    'Use a roll-up instead: make the parent field `type: \'summary\'` with `summaryOperations: { object, ' +
      'function: \'sum\', field, relationshipField }` and delete `totalField` from the entry. Keep ' +
      '`amountField`: it draws the running total for people who may read the amounts. The server recomputes a ' +
      'summary over every line after each line write, whoever saves, and sends nobody an amount they may not ' +
      'read. A `sum` needs a stored number, so an amount that is a `formula` field first becomes a `currency` ' +
      'or `number` field with the same `expression`.',
    'That holds for an amount worked out from the line\'s own fields. A stored amount that reads a linked ' +
      'record (`record.product.cost`) is emptied when a person who may not read the linked field saves the ' +
      'line, and the roll-up then counts that line as nothing. Copy the value into a field of the line first, ' +
      'and let the amount read that field.',
    'Changing an existing number or currency field into a summary keeps the values already stored. Each ' +
      'record\'s total is recomputed when one of its lines next changes in a way that can move it, so to ' +
      'correct a total that is already stale, save a field the amount is computed from again on any one line. A ' +
      'summary is read-only: a value that an import, a flow or an API call sends for it is dropped, so ' +
      'remove those writes.',
    'Reported when a permission set lets its holder change the lines (it reads the child object and may ' +
      'create, edit or delete its records) but not read the amount: its field entry says `readable: false`, ' +
      'or the field\'s `requiredPermissions` names a capability the set does not hold. A field the amount\'s ' +
      '`expression` reads counts too, through other computed fields and one hop through a reference, because ' +
      'the server withholds a computed value from whoever may not read what it is computed from. When no set ' +
      'in the stack may change the lines, `requiredPermissions` alone decides.',
    'Each set is judged on its own: neither the read a holder gains from a second set, nor a second set that ' +
      'only hides the field, is counted with it. Not judged: a parent or child object this stack does not ' +
      'define, a total the server already computes (a `summary`, a `formula`, or a field with an ' +
      '`expression`), and a set that grants no read of a referenced object the amount reads through.',
    'This is a warning, not an error: the form works, and is right for everyone who may read the amount. The ' +
      'roll-up answers to the parent field\'s own permissions, so a set that reads the total without the ' +
      'amounts may then get `security-rollup-source-unreadable`; if that is meant, say so on the set with ' +
      '`rollupSourceUnreadableReason`. If it is not, set `readable: false` on the total for that set.',
    'Reach: `os validate`, `os build` and `os lint`. Publishing a page also reports the two page blocks; a ' +
      'React page\'s source is judged by the three commands only.',
  ],
};
