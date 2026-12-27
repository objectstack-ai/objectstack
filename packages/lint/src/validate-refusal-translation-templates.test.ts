// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45979] The translated sentence of a hook's or an action's declared refusal
 * is judged as the declared sentence is: an error where the runtime could not
 * render it, or would render a blank, for the reader of that language.
 */

import { describe, it, expect } from 'vitest';
import { refusalTranslationTemplateIssues } from './validate-refusal-translation-templates.js';
import { validateStackExpressions } from './validate-expressions.js';

const REFUSALS = {
  NOT_ON_ITEM: {
    message: '{{ unit | unit }} is not a unit of this item.',
    params: ['unit', 'amount'],
    reasons: { retired: { message: '{{ unit | unit }} is retired.' } },
  },
  LOCKED: { message: 'The plan is locked.', reasons: { closed: { message: 'The plan is closed.' } } },
};

const hook = { name: 'plan_gate', object: 'plan', events: ['beforeUpdate'], handler: 'planGate', refusals: REFUSALS };
const zh = (data: unknown) => [{ 'zh-CN': data }];
const hookBundle = (refusals: unknown) => zh({ hooks: { plan_gate: { refusals } } });
const hookIssues = (refusals: unknown) => refusalTranslationTemplateIssues({ hooks: [hook], translations: hookBundle(refusals) });

describe('the translation of a hook refusal', () => {
  it.each([
    ['a declared param', '{{ unit }}不是单位。'],
    ['the `unit` formatter', '{{ unit | unit }}不是单位。'],
    ['`currency` with its code', '超出{{ amount | currency:EUR }}。'],
    ['no hole at all', '不是该物料的单位。'],
    ['the empty slot `os i18n extract` writes', ''],
  ])('CONTROL: accepts %s', (_label, message) => {
    expect(hookIssues({ NOT_ON_ITEM: { message } })).toEqual([]);
  });

  it.each([
    ['an unknown formatter', '{{ unit | uper }}不是单位。', 'uper'],
    ['a param the entry does not declare', '{{ item }}没有这个单位。', '{{ item }}'],
    ['logic', '{{ amount + 1 }}不是单位。', 'amount + 1'],
    ['an empty hole', '{{ }}不是单位。', 'invalid template'],
    ['`currency` with no code', '超出{{ amount | currency }}。', 'currency:EUR'],
    ['a single-brace token', '{unit}不是单位。', '{{ unit }}'],
  ])('refuses %s as an error, at the locale and the key', (_label, message, says) => {
    const issues = hookIssues({ NOT_ON_ITEM: { message } });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      severity: 'error',
      where: 'locale "zh-CN" · hook "plan_gate" refusals.NOT_ON_ITEM.message',
      path: 'translations[0]["zh-CN"].hooks.plan_gate.refusals.NOT_ON_ITEM.message',
      source: message,
    });
    expect(issues[0]!.message).toContain(says);
  });

  it('judges a reason over the params of the entry it sits under', () => {
    const issues = hookIssues({ NOT_ON_ITEM: { reasons: { retired: { message: '{{ unit | uper }}已停用。' } } } });
    expect(issues.map((i) => i.path)).toEqual([
      'translations[0]["zh-CN"].hooks.plan_gate.refusals.NOT_ON_ITEM.reasons.retired.message',
    ]);
  });

  it('refuses every hole where the entry declares no params: nothing fills one, in the message or in a reason', () => {
    const issues = hookIssues({ LOCKED: { message: '计划{{ state }}已锁定。', reasons: { closed: { message: '{{ state }}' } } } });
    expect(issues.map((i) => [i.where, i.severity])).toEqual([
      ['locale "zh-CN" · hook "plan_gate" refusals.LOCKED.message', 'error'],
      ['locale "zh-CN" · hook "plan_gate" refusals.LOCKED.reasons.closed.message', 'error'],
    ]);
  });

  it('does not judge a hook, a code or a reason the stack does not declare: its params are unknown', () => {
    const bad = { message: '{{ x | uper }}' };
    expect(hookIssues({ GONE: bad, NOT_ON_ITEM: { reasons: { gone: bad } } })).toEqual([]);
    expect(refusalTranslationTemplateIssues({ hooks: [hook], translations: zh({ hooks: { other: { refusals: { NOT_ON_ITEM: bad } } } }) })).toEqual([]);
    // A code spelled like an inherited member names no declaration either.
    expect(hookIssues({ constructor: bad, toString: bad })).toEqual([]);
  });

  it('judges each locale of each bundle, and survives a bundle of the wrong shape', () => {
    const bad = { hooks: { plan_gate: { refusals: { NOT_ON_ITEM: { message: '{{ unit | uper }}' } } } } };
    const issues = refusalTranslationTemplateIssues({ hooks: [hook], translations: [null, { de: 'x', fr: bad }, { 'zh-CN': bad }] });
    expect(issues.map((i) => i.path!.split('.hooks')[0])).toEqual(['translations[1].fr', 'translations[2]["zh-CN"]']);
  });
});

describe('the translation of an action refusal', () => {
  const action = (extra: object = {}) => ({ name: 'sign_off', type: 'script', refusals: REFUSALS, ...extra });
  const BAD = { sign_off: { refusals: { NOT_ON_ITEM: { message: '{{ unit | uper }}不是单位。' } } } };
  const bound = zh({ objects: { plan: { _actions: BAD } } });
  const global = zh({ globalActions: BAD });

  it.each([
    ['declared on its object', { objects: [{ name: 'plan', actions: [action()] }] }],
    ['declared top-level with `objectName`', { actions: [action({ objectName: 'plan' })] }],
    ['declared in both places', { actions: [action({ objectName: 'plan' })], objects: [{ name: 'plan', actions: [action()] }] }],
  ])('%s: judged once, under its object, and never under `globalActions`', (_label, stack) => {
    expect(refusalTranslationTemplateIssues({ ...stack, translations: bound })).toMatchObject([{
      severity: 'error',
      where: 'locale "zh-CN" · object "plan" · action "sign_off" refusals.NOT_ON_ITEM.message',
      path: 'translations[0]["zh-CN"].objects.plan._actions.sign_off.refusals.NOT_ON_ITEM.message',
    }]);
    expect(refusalTranslationTemplateIssues({ ...stack, translations: global })).toEqual([]);
  });

  it('with no object: judged under `globalActions` alone', () => {
    expect(refusalTranslationTemplateIssues({ actions: [action()], translations: global })).toMatchObject([
      { path: 'translations[0]["zh-CN"].globalActions.sign_off.refusals.NOT_ON_ITEM.message' },
    ]);
    expect(refusalTranslationTemplateIssues({ actions: [action()], translations: bound })).toEqual([]);
  });
});

it('is part of the stack expression pass `objectstack validate` and `compile` run', () => {
  const bad = { NOT_ON_ITEM: { message: '{{ unit | uper }}' } };
  const run = (translations: unknown) => validateStackExpressions({ hooks: [hook], translations } as never)
    .filter((i) => i.where.startsWith('locale '));
  expect(run(hookBundle(bad))).toMatchObject([{ severity: 'error' }]);
  expect(run(hookBundle({ NOT_ON_ITEM: { message: '{{ unit | unit }}' } }))).toEqual([]);
});
