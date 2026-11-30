// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37909, ruling P3] A validation rule's `message`, and each of its
 * `objects.OBJECT._validations.RULE.message` translations, is a `{{ }}`
 * template over `record` / `previous`, judged at `objectstack validate` /
 * `compile` (`validateStackExpressions`) and at the runtime publish gate
 * (`runRuntimeAuthoringRules`) on an `object`, `object_extension` and
 * `translation` write. Every finding is an error.
 */
import { describe, expect, it } from 'vitest';

import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';
import {
  ruleMessageTemplateIssues,
  VALIDATION_MESSAGE_SLOT,
  VALIDATION_MESSAGE_TRANSLATION_SLOT,
} from './validate-rule-message-templates.js';

const FIELDS = ['total_price', 'received_amount', 'status', 'account'];

/** The messages one sentence draws, judged over an object declaring {@link FIELDS}. */
const judge = (text: string, fields: readonly string[] | 'unknown' = FIELDS) =>
  ruleMessageTemplateIssues(text, {
    where: 'w',
    slot: VALIDATION_MESSAGE_SLOT,
    objectName: 'sales_order',
    fields: fields === 'unknown' ? undefined : fields,
  }).map((i) => i.message);

const order = (validations: unknown[]) => ({
  name: 'sales_order',
  fields: {
    total_price: { type: 'currency' },
    received_amount: { type: 'currency' },
    status: { type: 'select', options: [{ value: 'draft', label: 'Draft' }, { value: 'confirmed', label: 'Confirmed' }] },
    account: { type: 'lookup', reference: 'account' },
  },
  validations,
});

const rule = (message: string, over: Record<string, unknown> = {}) => ({
  name: 'total_below_received',
  type: 'script',
  condition: 'record.total_price < record.received_amount',
  message,
  ...over,
});

/** The `expression-invalid` findings of `validateStackExpressions` located at a rule message. */
const messageFindings = (stack: Record<string, unknown>) =>
  validateStackExpressions(stack).filter((i) => / message$/.test(i.where));

describe('a validation rule message is judged as a template (#37909)', () => {
  it('DARK — plain text, holes over own fields under both roots, and whitelisted formatters pass', () => {
    expect(judge('Total price must not be below the received amount.')).toEqual([]);
    expect(judge('Order total {{ record.total_price | currency }} is below what was received '
      + '({{ record.received_amount | currency }}).')).toEqual([]);
    expect(judge('Status cannot move from {{ previous.status }} to {{ record.status }}.')).toEqual([]);
    expect(judge('Total {{ record.total_price | number }}')).toEqual([]);
  });

  it('⭐ LIT — a single-brace path token is refused with its `{{ }}` spelling', () => {
    const [message, ...rest] = judge('Total {record.total_price} is below {record.received_amount}.');
    expect(rest).toEqual([]);
    expect(message).toContain(VALIDATION_MESSAGE_SLOT);
    expect(message).toContain('Write `Total {record.total_price} is below {record.received_amount}.` as '
      + '`Total {{ record.total_price }} is below {{ record.received_amount }}.`');
  });

  it('⭐ LIT — a single-brace token over no bound root, and a `${…}` token, are refused', () => {
    expect(judge('Total {total_price} is too low.')[0]).toContain('`{total_price}` names `total_price`, which this slot does not bind');
    expect(judge('Must be { tier: standard|premium }.')).toHaveLength(1);
    expect(judge('Total ${record.total_price} is too low.')[0]).toContain('as `Total {{ record.total_price }} is too low.`');
  });

  it('⭐ LIT — a hole over another root is refused', () => {
    const [message] = judge('Hello {{ current_user.name }}, the total {{ amount }} is too low.');
    expect(message).toContain('binds only `record`, `previous`');
    expect(message).toContain('`{{ current_user.name }}`, `{{ amount }}`');
  });

  it('⭐ LIT — logic and an unknown formatter are refused by the template compile', () => {
    expect(judge('Total {{ record.total_price + 1 }}')).toHaveLength(1);
    expect(judge('Total {{ record.total_price | shout }}')).toHaveLength(1);
  });

  it('⭐ LIT — a hole must name one of the object\'s own fields, one segment deep', () => {
    expect(judge('The {{ record }} is wrong.')[0]).toContain('names the whole `record`');
    expect(judge('Account {{ record.account.name }} is closed.')[0]).toContain('reads through `account`');
    const [unknown] = judge('Total {{ record.total_prise }} is too low.');
    expect(unknown).toContain("names `total_prise`, which object 'sales_order' does not declare");
    expect(unknown).toContain('did you mean `record.total_price`?');
    // An object whose fields are not known here is judged on depth alone.
    expect(judge('Total {{ record.total_prise }} is too low.', 'unknown')).toEqual([]);
    expect(judge('Account {{ record.account.name }}', 'unknown')).toHaveLength(1);
  });
});

describe('objectstack validate judges every rule message (#37909)', () => {
  it('⭐ LIT — an object rule\'s message is refused at its key path', () => {
    const found = messageFindings({ objects: [order([rule('Total {record.total_price} is too low.')])] });
    expect(found).toHaveLength(1);
    expect(found[0]!.severity).toBe('error');
    expect(found[0]!.where).toBe("object 'sales_order' · validation 'total_below_received' message");
    expect(found[0]!.path).toBe('objects[0].validations[0].message');
  });

  it('⭐ LIT — a nested `conditional` branch\'s message is refused at the branch', () => {
    const found = messageFindings({
      objects: [order([{
        name: 'confirm_checks',
        type: 'conditional',
        when: "record.status == 'confirmed'",
        message: 'Confirmation checks.',
        then: rule('Total {{ record.totl }} is below what was received.'),
      }])],
    });
    expect(found.map((f) => [f.where, f.path])).toEqual([
      ["object 'sales_order' · validation 'confirm_checks' then → 'total_below_received' message",
        'objects[0].validations[0].then.message'],
    ]);
  });

  it('⭐ LIT — a rule an `objectExtensions` entry adds is judged against the target as served', () => {
    const stack = {
      objects: [order([])],
      objectExtensions: [{
        extend: 'sales_order',
        fields: { invoiced_amount: { type: 'currency' } },
        validations: [
          rule('Total {{ record.total_price | currency }} is below invoiced {{ record.invoiced_amount | currency }}.'),
          rule('Total {{ record.nope }}', { name: 'second' }),
        ],
      }],
    };
    const found = messageFindings(stack);
    expect(found.map((f) => f.path)).toEqual(['objectExtensions[0].validations[1].message']);
  });

  it('⭐ LIT — each translation of a rule message is judged too, per locale', () => {
    const found = messageFindings({
      objects: [order([rule('Total {{ record.total_price }} is too low.')])],
      translations: [{
        en: { objects: { sales_order: { _validations: { total_below_received: { message: 'Total {{ record.total_price }} is too low.' } } } } },
        'zh-CN': { objects: { sales_order: { _validations: { total_below_received: { message: '总价 {total_price} 过低。' } } } } },
      }],
    });
    expect(found.map((f) => [f.where, f.path])).toEqual([
      ['locale "zh-CN" · object "sales_order" · validation "total_below_received" message',
        'translations[0]["zh-CN"].objects.sales_order._validations.total_below_received.message'],
    ]);
    expect(found[0]!.message).toContain(VALIDATION_MESSAGE_TRANSLATION_SLOT);
  });

  it('DARK — a clean stack draws no message finding', () => {
    expect(messageFindings({
      objects: [order([rule('Total {{ record.total_price | currency }} is below {{ record.received_amount | currency }}.')])],
      translations: [{ 'zh-CN': { objects: { sales_order: { _validations: { total_below_received: { message: '总价 {{ record.total_price | currency }} 低于已收 {{ record.received_amount | currency }}。' } } } } } }],
    })).toEqual([]);
  });
});

describe('the runtime publish gate refuses a refused rule message (#37909)', () => {
  it('⭐ LIT — an object write answers with the error', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object',
      item: order([rule('Total {record.total_price} is too low.')]),
      context: { objects: [] },
    });
    const messages = result.errors.filter((e) => e.path.endsWith('.message'));
    expect(messages.map((e) => [e.rule, e.path])).toEqual([
      ['expression-invalid', 'objects.sales_order.validations[0].message'],
    ]);
  });

  it('⭐ LIT — a translation write answers with the error at the item\'s path', () => {
    const result = runRuntimeAuthoringRules({
      type: 'translation',
      item: {
        name: 'zh_cn',
        locale: 'zh-CN',
        objects: { sales_order: { _validations: { total_below_received: { message: '总价 {{ record.total_prise }} 过低。' } } } },
      },
      context: { objects: [order([rule('Total too low.')])], permissions: [], books: [], datasets: [] },
    });
    expect(result.errors.map((e) => [e.rule, e.path])).toEqual([
      ['expression-invalid', 'translations[0].objects.sales_order._validations.total_below_received.message'],
    ]);
    expect(result.errors[0]!.message).toContain('did you mean `record.total_price`?');
  });

  it('DARK — a translation write whose messages are clean answers with no error', () => {
    const result = runRuntimeAuthoringRules({
      type: 'translation',
      item: {
        name: 'zh_cn',
        locale: 'zh-CN',
        objects: { sales_order: { _validations: { total_below_received: { message: '总价 {{ record.total_price | currency }} 过低。' } } } },
      },
      context: { objects: [order([rule('Total too low.')])], permissions: [], books: [], datasets: [] },
    });
    expect(result.errors).toEqual([]);
  });
});
