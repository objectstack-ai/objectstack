// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43823 — the webhook write door runs `validateFunctionalCompleteness`.
 *
 * The rule judged a webhook with no `triggers` in the commands only, so a live
 * save of one was accepted and never fired. Every case here goes through the
 * real door, so a stack key the rule does not read reds it.
 */
import { describe, expect, it } from 'vitest';

import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor, stackKeyForType } from './runtime-gate.js';
import { validateFunctionalCompleteness } from './validate-functional-completeness.js';

const HOOK = { name: 'order_hook', label: 'Order hook', url: 'https://hooks.example.com/a' };
const write = (item: Record<string, unknown>, state: 'active' | 'draft' = 'active') =>
  runRuntimeAuthoringRules({ type: 'webhook', item, state, context: { objects: [] } } as never);

describe('#43823 — an active webhook with no trigger at the write door', () => {
  it('dispatches the rule over `webhooks`', () => {
    expect(stackKeyForType('webhook')).toBe('webhooks');
    expect(runtimeAuthoringRulesFor('webhook').map((rule) => rule.name)).toEqual(['validateFunctionalCompleteness']);
  });

  it.each([
    ['no `triggers`', HOOK],
    ['an empty list', { ...HOOK, triggers: [] }],
    ['stated active', { ...HOOK, isActive: true }],
  ])('refuses one with %s', (_what, item) => {
    const { errors, advisories } = write(item);
    expect(errors).toEqual([expect.objectContaining({ rule: 'webhook/without-triggers', path: 'webhooks[0].triggers' })]);
    expect(advisories).toEqual([]);
  });

  it('is silent on one with a trigger, and on one that is switched off', () => {
    for (const item of [{ ...HOOK, triggers: ['create'] }, { ...HOOK, isActive: false }]) {
      const { errors, advisories, rulesRun } = write(item);
      expect([...errors, ...advisories]).toEqual([]);
      expect(rulesRun).toContain('validateFunctionalCompleteness');
    }
  });

  it('CONTROL: the commands still judge a switched-off one', () => {
    expect(validateFunctionalCompleteness({ webhooks: [{ ...HOOK, isActive: false }] }).map((f) => f.rule))
      .toEqual(['webhook/without-triggers']);
    expect(validateFunctionalCompleteness({ webhooks: [{ ...HOOK, isActive: false }, HOOK] }, { activeWebhooksOnly: true }).map((f) => f.path))
      .toEqual(['webhooks[1].triggers']);
  });
});
