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
      'or `number` field with the same `expression`. The server refuses a roll-up of an amount in each line\'s own ' +
      'currency (`currencyMode: \'record\'` with a `currencyField` on the line): roll up its home amount, as ' +
      '`form-total-several-currencies` tells.',
    'That holds for a stored amount that reads a linked record (`record.product.cost`) too: the server ' +
      'computes it with the platform\'s rights, whoever saves the line, so the roll-up counts every line.',
    'Changing an existing number or currency field into a summary keeps the values already stored. Each ' +
      'record\'s total is recomputed when one of its lines next changes in a way that can move it, so to ' +
      'correct a total that is already stale, save a field the amount is computed from again on any one line. A ' +
      'summary is read-only: a value that an import, a flow or an API call sends for it is dropped, so ' +
      'remove those writes.',
    'Reported when a permission set lets its holder change the lines (it reads the child object and may ' +
      'create, edit or delete its records) but not read the amount: its field entry says `readable: false`, ' +
      'or the field\'s `requiredPermissions` names a capability the set does not hold. A field the amount\'s ' +
      '`expression` reads counts too, through other computed fields and one hop through a reference, because ' +
      'the server withholds a computed value from whoever may not read what it is computed from. A stored ' +
      'home amount or base quantity is computed from the amount or quantity that declares it, so that field ' +
      'counts for it in the same way. When no set in the stack may change the lines, `requiredPermissions` ' +
      'alone decides.',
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

export const FORM_TOTAL_SEVERAL_CURRENCIES_EXPLANATION: RuleExplanation = {
  rule: 'form-total-several-currencies',
  covers: 'why a total added up by a form is empty for some documents',
  paragraphs: [
    'A `record:line_items` block, an `object-master-detail-form` detail entry and a React page\'s ' +
      '`<ObjectForm subforms>` entry can save a document total: the browser adds up `amountField` over the ' +
      'lines and writes the sum to the parent\'s `totalField`. When the amount is in `currencyMode: \'record\'` ' +
      'with a `currencyField` on the line, each line names its own currency. 1,200 yen and 100 dollars do not ' +
      'add up to 1,300 of anything, so the form empties the total and says so under the lines. A list, a ' +
      'report or a condition that reads the total then finds none, and a total that is `required` refuses the ' +
      'save. On a new document, a `required` total with a default keeps the default, and the form says that the ' +
      'total could not be updated.',
    'For one total in the organization\'s currency, let the server convert: give the amount a home amount ' +
      '(`currencyConfig.homeAmount`), make the ' +
      'parent field `type: \'summary\'` with `summaryOperations: { object, function: \'sum\', field, ' +
      'relationshipField }` over that field and `currencyConfig: { currencyMode: \'dynamic\' }`, and delete ' +
      '`totalField` from the entry. Keep `amountField`: it draws one running total for each currency.',
    '`homeAmount` takes three field names, all required and all on the line: `field`, a `currency` field in ' +
      '`currencyMode: \'dynamic\'` that receives the converted amount; `rateDate`, the `date` or `datetime` ' +
      'field whose day picks the rate; and `rateField`, a `number` field that receives the rate used. Declare ' +
      '`field` and `rateField` with `readonly: true`: the server alone writes them. ' +
      'Give `rateField` the same field permissions as the amount; the home amount follows the amount by itself.',
    'If a document and its lines are always in one currency, keep the code on the document alone and let the ' +
      'amount follow it: `currencyField: \'MASTER_DETAIL_FIELD.CODE_FIELD\'`. Let the total follow it too, with ' +
      '`currencyConfig: { currencyMode: \'record\', currencyField: \'CODE_FIELD\' }`: a total that stays in the ' +
      'organization\'s currency is empty for a document in another one. A roll-up of the amount is then legal ' +
      'too, in the document\'s currency.',
    'A roll-up of the amount as it stands is no way out: the server refuses a `summary` over an amount in each ' +
      'line\'s own currency.',
    'Not reported: an amount that follows the document\'s currency, or that of another record it names, a ' +
      '`fixed` one, one in the organization\'s currency, a total the server already computes (a `summary`, a `formula`, or a field with an ' +
      '`expression`), and an object this stack does not define. An amount that keeps its currency code in a ' +
      'plain field, and does not declare it with `currencyMode: \'record\'`, cannot be told apart here.',
    'This is a warning, not an error: a document whose lines are all in the total\'s currency stores its total. ' +
      'Reach: `os validate`, `os build` and `os lint`. Publishing a page also reports the two page blocks; a ' +
      'React page\'s source is judged by the three commands only.',
  ],
};
