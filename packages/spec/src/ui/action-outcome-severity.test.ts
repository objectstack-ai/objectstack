// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ActionSchema.outcomeSeverity` (#40960, ruling B, record 7636978050): the
 * toast tone per handler outcome, a sibling map beside `outcomeMessages`.
 *
 * HERE: the closed four-value set is accepted and carried through parse
 * untouched; a value outside it, an entry naming no `outcomeMessages` entry,
 * and the key wherever `outcomeMessages` is refused are refused at the key's
 * own path. THERE (`ui/packages/core`, `ActionRunner.outcomeSeverity-40960`):
 * the toast takes the declared tone, and an undeclared one stays `success`.
 *
 * Refusals are pinned on the issue `code` and `path`, never on prose.
 */
import { describe, it, expect } from 'vitest';
import { ActionSchema, InlineActionSchema } from './action.zod';

const SEND_TEST = {
  name: 'send_test',
  label: 'Send Test',
  objectName: 'sys_webhook',
  type: 'api' as const,
  target: '/api/v1/webhooks/test',
  outcomeMessages: {
    delivered: 'Test delivered.',
    not_delivered: 'Test not delivered. Reason: {{ result.error }}',
    sending: 'Test sent, no answer yet.',
  },
};

function located(result: { success: boolean; error?: { issues: Array<{ code: string; path: PropertyKey[] }> } }) {
  expect(result.success).toBe(false);
  return result.error!.issues.map((i) => ({ code: i.code, path: i.path.map(String).join('.') }));
}

describe('ActionSchema.outcomeSeverity — the four tones of the closed set', () => {
  it.each(['info', 'success', 'warning', 'error'])('accepts %s and carries it through parse untouched', (tone) => {
    const r = ActionSchema.safeParse({ ...SEND_TEST, outcomeSeverity: { not_delivered: tone } });
    expect(r.success).toBe(true);
    expect((r.data as { outcomeSeverity: unknown }).outcomeSeverity).toEqual({ not_delivered: tone });
  });

  it('accepts a partial map — an outcome left out is shown as success by the console', () => {
    const r = ActionSchema.safeParse({ ...SEND_TEST, outcomeSeverity: { not_delivered: 'error', sending: 'info' } });
    expect(r.success).toBe(true);
  });

  it('is optional: an action that declares none parses as before, with no key added', () => {
    const r = ActionSchema.safeParse(SEND_TEST);
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty('outcomeSeverity');
  });

  it.each(['danger', 'failure', 'red', 'Error', ''])('refuses %j, a value outside the set', (tone) => {
    const r = ActionSchema.safeParse({ ...SEND_TEST, outcomeSeverity: { not_delivered: tone } });
    expect(located(r)).toEqual([{ code: 'invalid_value', path: 'outcomeSeverity.not_delivered' }]);
  });

  it('refuses a key that is not a snake_case outcome name', () => {
    const r = ActionSchema.safeParse({ ...SEND_TEST, outcomeSeverity: { 'Not-Delivered': 'error' } });
    expect(located(r)).toContainEqual({ code: 'invalid_key', path: 'outcomeSeverity.Not-Delivered' });
  });
});

describe('ActionSchema.outcomeSeverity — refused where it would parse clean and never be read', () => {
  it('refuses an entry that names no `outcomeMessages` entry, at that entry', () => {
    const r = ActionSchema.safeParse({ ...SEND_TEST, outcomeSeverity: { not_delivered: 'error', failed: 'error' } });
    expect(located(r)).toEqual([{ code: 'custom', path: 'outcomeSeverity.failed' }]);
  });

  it('refuses every entry when the action declares no `outcomeMessages` at all', () => {
    const { outcomeMessages: _omitted, ...bare } = SEND_TEST;
    const r = ActionSchema.safeParse({ ...bare, outcomeSeverity: { not_delivered: 'error' } });
    expect(located(r)).toEqual([{ code: 'custom', path: 'outcomeSeverity.not_delivered' }]);
  });

  it.each([
    ['url', { target: '/apps/x' }],
    ['modal', { target: 'some_page' }],
    ['flow', { target: 'some_flow' }],
    ['form', { target: 'some_form' }],
  ])('refuses it on a type:%s action, beside the `outcomeMessages` refusal', (type, extra) => {
    const r = ActionSchema.safeParse({
      name: 'not_a_server_action',
      label: 'Not a server action',
      type,
      ...extra,
      outcomeMessages: { done: 'Done.' },
      outcomeSeverity: { done: 'warning' },
    });
    expect(located(r)).toEqual([
      { code: 'custom', path: 'outcomeMessages' },
      { code: 'custom', path: 'outcomeSeverity' },
    ]);
  });

  it('refuses it beside `resultDialog`, which suppresses the toast it styles', () => {
    const r = ActionSchema.safeParse({
      name: 'rotate_secret',
      label: 'Rotate secret',
      type: 'api',
      target: '/api/v1/rotate',
      resultDialog: { title: 'New secret', fields: [{ path: 'secret', format: 'secret' }] },
      outcomeMessages: { rotated: 'Secret rotated.' },
      outcomeSeverity: { rotated: 'info' },
    });
    expect(located(r)).toEqual([
      { code: 'custom', path: 'outcomeMessages' },
      { code: 'custom', path: 'outcomeSeverity' },
    ]);
  });

  it("refuses it beside `operation: 'update'` — one issue, from the declarative-update table", () => {
    const r = ActionSchema.safeParse({
      name: 'mark_done',
      label: 'Mark done',
      operation: 'update',
      patch: { status: 'done' },
      outcomeSeverity: { done: 'warning' },
    });
    expect(located(r)).toEqual([{ code: 'custom', path: 'outcomeSeverity' }]);
  });

  it('is not picked into the inline action shape — no inline host reads it', () => {
    const r = InlineActionSchema.safeParse({ type: 'api', target: '/api/v1/x', outcomeSeverity: { done: 'error' } });
    expect(located(r)).toEqual([{ code: 'unrecognized_keys', path: '' }]);
  });

  it('renames the tone spellings an author reaches for onto `outcomeSeverity`', () => {
    const r = ActionSchema.safeParse({ ...SEND_TEST, outcomeTone: { not_delivered: 'error' } });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).toContain('outcomeSeverity');
  });
});
