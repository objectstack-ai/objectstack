// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37909, ruling P3, parameters 5–8] A validation rule's message is a `{{ }}`
 * template over the judged record: the refusal of a write fills its holes.
 * Driven through `evaluateValidationRules`, the evaluator every write path
 * runs, with the `rendering` the engine computes per write handed in by hand
 * (`engine-rule-message-rendering.test.ts` drives the engine's own).
 */

import { describe, expect, it } from 'vitest';
import '@objectstack/spec';
import '@objectstack/formula';

import { ValidationError, type ValidationMessageContext } from './record-validator.js';
import { evaluateValidationRules } from './rule-validator.js';
import type { RuleMessageRendering } from './rule-message-render.js';

const FIELDS = {
  total_price: { type: 'currency', label: 'Total' },
  received_amount: { type: 'currency', label: 'Received' },
  status: { type: 'select', label: 'Status', options: [{ value: 'draft', label: 'Draft' }, { value: 'confirmed', label: 'Confirmed' }] },
  account: { type: 'lookup', reference: 'crm_account', label: 'Account' },
  ssn: { type: 'text', label: 'SSN' },
  due: { type: 'date', label: 'Due' },
};

const ALL = new Set(Object.keys(FIELDS));

const order = (validations: unknown[]) => ({ name: 'sales_order', fields: FIELDS, validations });

const below = (message: string, over: Record<string, unknown> = {}) => ({
  name: 'total_below_received',
  type: 'script',
  condition: 'record.total_price < record.received_amount',
  message,
  ...over,
});

const rendering = (over: Partial<RuleMessageRendering> = {}): RuleMessageRendering => ({
  showable: ALL,
  currency: 'USD',
  ...over,
});

/** The messages the refusal of one write carries. */
function refusal(
  schema: unknown,
  data: Record<string, unknown>,
  options: { mode?: 'insert' | 'update'; previous?: Record<string, unknown>; messages?: ValidationMessageContext; related?: unknown } = {},
): string[] {
  try {
    evaluateValidationRules(schema as never, data, options.mode ?? 'insert', {
      ...(options.previous ? { previous: options.previous } : {}),
      ...(options.messages ? { messages: options.messages } : {}),
      ...(options.related ? { related: options.related as never } : {}),
    });
  } catch (error) {
    if (error instanceof ValidationError) return error.fields.map((f) => String(f.message));
    throw error;
  }
  throw new Error('expected the write to be refused');
}

const row = { total_price: 1200, received_amount: 1500, status: 'confirmed', account: 'acc_1', ssn: '123-45-6789' };

describe('a rule message renders the judged record (#37909)', () => {
  it('⭐ LIT — holes over `record` render the merged record, through the whitelisted formatters', () => {
    const messages = { locale: 'en-US', rendering: rendering() };
    expect(refusal(order([below(
      'Total {{ record.total_price | currency }} is below what was received ({{ record.received_amount | currency }}).',
    )]), row, { messages })).toEqual(['Total $1,200.00 is below what was received ($1,500.00).']);
    expect(refusal(order([below('Total {{ record.total_price | number }} for {{ record.status }}.')]), row, { messages }))
      .toEqual(['Total 1,200 for confirmed.']);
    expect(refusal(order([below('Total {{ record.total_price | currency:EUR }}.')]), row, { messages }))
      .toEqual(['Total €1,200.00.']);
  });

  it('⭐ LIT — the formatters render in the refusal\'s locale, and `currency` in the tenant default', () => {
    const messages = { locale: 'zh-CN', rendering: rendering({ currency: 'CNY' }) };
    expect(refusal(order([below('总价 {{ record.total_price | currency }}')]), row, { messages }))
      .toEqual(['总价 ¥1,200.00']);
  });

  it('⭐ LIT — on an update, `previous` is the stored row and `record` the merged one', () => {
    const rule = {
      name: 'no_reopen',
      type: 'script',
      condition: "previous.status == 'confirmed' && record.status == 'draft'",
      message: 'Status cannot move from {{ previous.status }} to {{ record.status }} (total {{ record.total_price }}).',
    };
    expect(refusal(order([rule]), { status: 'draft' }, {
      mode: 'update',
      previous: { id: 'o1', ...row },
      messages: { locale: 'en-US', rendering: rendering() },
    })).toEqual(['Status cannot move from confirmed to draft (total 1200).']);
  });

  it('DARK — on an insert `previous` is null, so a `previous.FIELD` hole renders empty', () => {
    expect(refusal(order([below('Was {{ previous.total_price }}, now {{ record.total_price }}.', { events: ['insert'] })]), row, {
      messages: { locale: 'en-US', rendering: rendering() },
    })).toEqual(['Was , now 1200.']);
  });

  it('DARK — a message carrying no hole is returned as written, a single brace included', () => {
    const messages = { locale: 'en-US', rendering: rendering() };
    expect(refusal(order([below('Support Config must be { tier: standard }.')]), row, { messages }))
      .toEqual(['Support Config must be { tier: standard }.']);
    expect(refusal(order([below('Total too low.')]), row)).toEqual(['Total too low.']);
  });
});

describe('a hole shows only what the caller may read, unmasked (#37909, parameter 6)', () => {
  const text = 'Total {{ record.total_price }} · SSN {{ record.ssn }} · was {{ previous.ssn }}.';

  it('⭐ LIT — a field outside `showable` renders empty, under both roots, and is never reported', () => {
    const warnings: string[] = [];
    const messages = {
      locale: 'en-US',
      rendering: rendering({ showable: new Set(['total_price', 'received_amount']), declared: ALL, warn: (w) => warnings.push(w) }),
    };
    expect(refusal(order([below(text)]), { total_price: 1200 }, {
      mode: 'update',
      previous: { id: 'o1', ...row },
      messages,
    })).toEqual(['Total 1200 · SSN  · was .']);
    expect(warnings).toEqual([]);
  });

  it('⭐ LIT — the scope holds showable values only: a hole the blanking builds reads nothing (L2 N5)', () => {
    // `{{ record.status }}` is blanked first, which leaves `{{ record.ssn }}}`:
    // a hole over a withheld field the engine then evaluates (its trailing
    // brace with it). The scope has no `ssn`.
    const messages = { locale: 'en-US', rendering: rendering({ showable: new Set(['total_price']) }) };
    const [message] = refusal(order([below('SSN {{ record.ssn }{{ record.status }}} end')]), row, { messages });
    expect(message).not.toContain('123-45-6789');
    expect(message).toBe('SSN  end');
  });

  it('⭐ LIT — when the field security could not be asked, every hole is empty and the cause is reported', () => {
    const warnings: string[] = [];
    const messages = {
      locale: 'en-US',
      rendering: rendering({ showable: new Set(), unanswered: 'no security service is registered', warn: (w) => warnings.push(w) }),
    };
    expect(refusal(order([below(text)]), row, { messages })).toEqual(['Total  · SSN  · was .']);
    expect(warnings[0]).toBe('rule message holes render empty on this write: no security service is registered.');
  });

  it('⭐ LIT — with no rendering handed in, every hole renders empty', () => {
    expect(refusal(order([below(text)]), row, { messages: { locale: 'en-US' } })).toEqual(['Total  · SSN  · was .']);
    expect(refusal(order([below(text)]), row)).toEqual(['Total  · SSN  · was .']);
  });

  it('⭐ LIT — a read through a field, a bare root, another root and an undeclared field render empty, each named with its rule (L2 S2)', () => {
    const warnings: string[] = [];
    const messages = {
      locale: 'en-US',
      rendering: rendering({ showable: new Set([...ALL, 'nope']), declared: ALL, warn: (w) => warnings.push(w) }),
      objectName: 'sales_order',
    };
    expect(refusal(order([below(
      '[{{ record.account.name }}][{{ record }}][{{ current_user.id }}][{{ amount }}][{{ record.nope }}][{{ record.account }}]',
    )]), row, { messages })).toEqual(['[][][][][][acc_1]']);
    const subject = "the message of validation rule 'total_below_received' on object 'sales_order': the hole";
    expect(warnings).toEqual([
      `${subject} {{ record.account.name }} reads through a field; a hole reads one of the object's own fields, one segment deep, so it renders empty for every reader. Rewrite it; \`objectstack validate\` names it.`,
      `${subject} {{ record }} names the root \`record\` alone, not one of its fields, so it renders empty for every reader. Rewrite it; \`objectstack validate\` names it.`,
      `${subject} {{ current_user.id }} reads \`current_user\`, which is not a root a rule message reads (\`record\`, \`previous\`), so it renders empty for every reader. Rewrite it; \`objectstack validate\` names it.`,
      `${subject} {{ amount }} reads \`amount\`, which is not a root a rule message reads (\`record\`, \`previous\`), so it renders empty for every reader. Rewrite it; \`objectstack validate\` names it.`,
      `${subject} {{ record.nope }} names \`nope\`, which the object does not declare, so it renders empty for every reader. Rewrite it; \`objectstack validate\` names it.`,
    ]);
  });

  it('⭐ LIT — a reference field renders its stored id, never the related row a predicate read through it', () => {
    const rule = {
      name: 'partner_cap',
      type: 'script',
      condition: "record.account.type == 'partner' && record.total_price > 1000",
      message: 'Account {{ record.account }} is a partner; total {{ record.total_price }}.',
    };
    expect(refusal(order([rule]), row, {
      messages: { locale: 'en-US', rendering: rendering() },
      related: { account: { object: 'crm_account', row: { id: 'acc_1', type: 'partner', credit_card: '4111' } } },
    })).toEqual(['Account acc_1 is a partner; total 1200.']);
  });

  it('⭐ LIT — no record value enters the violation\'s machine fields', () => {
    try {
      evaluateValidationRules(order([below('Total {{ record.total_price }} · {{ record.ssn }}')]) as never, row, 'insert', {
        messages: { locale: 'en-US', rendering: rendering() },
      });
    } catch (error) {
      const [violation] = (error as ValidationError).fields;
      expect(violation!.message).toBe('Total 1200 · 123-45-6789');
      const { message: _message, ...machine } = violation as unknown as Record<string, unknown>;
      expect(JSON.stringify(machine)).not.toContain('1200');
      expect(JSON.stringify(machine)).not.toContain('123-45-6789');
      return;
    }
    throw new Error('expected the write to be refused');
  });
});

describe('a nested branch, the field-scoped rules and the state machine fill their messages too (#37909)', () => {
  const messages = { locale: 'en-US', rendering: rendering() };

  it('⭐ LIT — a `conditional` branch\'s message', () => {
    const rule = {
      name: 'confirm_checks',
      type: 'conditional',
      when: "record.status == 'confirmed'",
      message: 'Confirmation checks.',
      then: below('Confirmed order total {{ record.total_price }} is below {{ record.received_amount }}.'),
    };
    expect(refusal(order([rule]), row, { messages })).toEqual(['Confirmed order total 1200 is below 1500.']);
  });

  it('⭐ LIT — a `format` rule\'s message', () => {
    const rule = { name: 'ssn_shape', type: 'format', field: 'ssn', regex: '^\\d{9}$', message: 'SSN for {{ record.status }} order must be nine digits.' };
    expect(refusal(order([rule]), row, { messages })).toEqual(['SSN for confirmed order must be nine digits.']);
  });

  it('⭐ LIT — a `state_machine` rule\'s message', () => {
    const rule = {
      name: 'status_flow',
      type: 'state_machine',
      field: 'status',
      transitions: { confirmed: [] },
      message: 'Status {{ previous.status }} cannot become {{ record.status }}.',
    };
    expect(refusal(order([rule]), { status: 'draft' }, { mode: 'update', previous: { id: 'o1', ...row }, messages }))
      .toEqual(['Status confirmed cannot become draft.']);
  });
});

describe('translation first, then filled (#37909, parameter 7)', () => {
  const bundle = (message: string) => ({
    'zh-CN': { objects: { sales_order: { _validations: { total_below_received: { message } } } } },
  });
  const context = (message: string, warnings: string[]): ValidationMessageContext => ({
    objectName: 'sales_order',
    locale: 'zh-CN',
    labelTranslation: () => ({ bundle: bundle(message) as never, options: { locale: 'zh-CN' } }),
    rendering: rendering({ currency: 'CNY', warn: (w) => warnings.push(w) }),
  });

  it('⭐ LIT — the translated template is picked, then filled', () => {
    const warnings: string[] = [];
    expect(refusal(order([below('Total {{ record.total_price | currency }} is too low.')]), row, {
      messages: context('总价 {{ record.total_price | currency }} 低于已收 {{ record.received_amount | currency }}。', warnings),
    })).toEqual(['总价 ¥1,200.00 低于已收 ¥1,500.00。']);
    expect(warnings).toEqual([]);
  });

  it('⭐ LIT — a translation that does not render falls back to the authored message, filled, and is named', () => {
    const warnings: string[] = [];
    expect(refusal(order([below('Total {{ record.total_price | currency }} is too low.')]), row, {
      messages: context('总价 {{ record.total_price + 1 }} 过低。', warnings),
    })).toEqual(['Total ¥1,200.00 is too low.']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("zh-CN translation of validation rule 'total_below_received' on object 'sales_order'");
    expect(warnings[0]).toContain('objects.sales_order._validations.total_below_received.message');
  });

  it('DARK — an authored message stored before the doors judged it is shown as written, and named', () => {
    const warnings: string[] = [];
    expect(refusal(order([below('Total {{ record.total_price | shout }} is too low.')]), row, {
      messages: { locale: 'en-US', rendering: rendering({ warn: (w) => warnings.push(w) }) },
    })).toEqual(['Total {{ record.total_price | shout }} is too low.']);
    expect(warnings[0]).toContain("the message of validation rule 'total_below_received'");
    expect(warnings[0]).toContain('shown as written');
  });
});

describe('a `currency` hole with no argument and no tenant default (#37909, parameter 8 — the fork, provisional)', () => {
  it('⭐ LIT — the hole renders empty, the rest of the sentence renders, and the setting is named', () => {
    const warnings: string[] = [];
    expect(refusal(order([below('Total {{ record.total_price | currency }} ({{ record.total_price | currency:EUR }}).')]), row, {
      messages: { locale: 'en-US', rendering: rendering({ currency: undefined, warn: (w) => warnings.push(w) }) },
    })).toEqual(['Total  (€1,200.00).']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("the message of validation rule 'total_below_received'");
    expect(warnings[0]).toContain('the organization has none set, or the write carried none');
    expect(warnings[0]).toContain('localization.currency');
  });
});
