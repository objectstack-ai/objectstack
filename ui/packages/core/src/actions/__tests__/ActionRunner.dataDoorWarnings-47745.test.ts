/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An `api` action that creates, updates or clones one record through the data
 * door shows the write's warnings and notice as an `operation: 'update'`
 * action does (objectstack#37867, objectstack#38103, objectstack#47745).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionRunner, type ActionDef } from '../ActionRunner';

const SERVER = 'https://api.example.com';
const CONSOLE = 'https://console.example.com';
const RULE = {
  field: 'amount',
  code: 'rule_violation',
  message: 'The amount is over 100.',
  rule: 'amount_over_limit',
  severity: 'warning',
};
const NOTICE = 'Sent to your manager for approval.';

type Toast = { message: string; opts?: Parameters<Parameters<ActionRunner['setToastHandler']>[0]>[1] };

/** One click, its `api` target answered `data` the way the console's handler hands it on. */
async function click(action: Partial<ActionDef>, data: unknown, apiBase = ''): Promise<Toast[]> {
  const runner = new ActionRunner({ apiBase, record: { id: 'rec_1' } });
  const toasts: Toast[] = [];
  runner.setToastHandler((message, opts) => { toasts.push({ message, opts }); });
  const answer = async () => ({ success: true, data });
  for (const type of ['api', 'script', 'flow']) runner.registerHandler(type, answer);
  await runner.execute({ name: 'change', type: 'api', successMessage: 'Saved.', ...action } as ActionDef);
  return toasts;
}

const created = (extra: Record<string, unknown> = {}) => ({ object: 'b', id: 'b1', record: { id: 'b1' }, ...extra });

describe('an api action that writes one record through the data door (objectstack#47745)', () => {
  beforeEach(() => vi.stubGlobal('window', { location: { origin: CONSOLE, href: '' } }));
  afterEach(() => vi.unstubAllGlobals());

  it('shows the notice, then the warnings, under the success message of one warning toast', async () => {
    const toasts = await click({ target: '/api/v1/data/b' }, created({ warnings: [RULE], notice: NOTICE }));
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe('Saved.');
    expect(toasts[0].opts?.type).toBe('warning');
    expect(toasts[0].opts?.description).toBe(`${NOTICE}\n${RULE.message}`);
  });

  it('keeps the toast a success with a notice alone, and as it was with neither', async () => {
    const [told] = await click({ target: '/api/v1/data/b' }, created({ notice: NOTICE }));
    expect([told.opts?.type, told.opts?.description]).toEqual(['success', NOTICE]);
    const [plain] = await click({ target: '/api/v1/data/b' }, created());
    expect(plain.opts?.type).toBe('success');
    expect(plain.opts).not.toHaveProperty('description');
  });

  it.each<[string, string | undefined, string]>([
    ['a create', 'POST', '/api/v1/data/b'],
    ['a create with a query', 'POST', '/api/v1/data/b?source=button'],
    ['an update', 'PATCH', '/api/v1/data/b/${ctx.recordId}'],
    ['an update of the row, method in lower case', 'patch', '/api/v1/data/b/{id}'],
    ['a clone', 'POST', '/api/v1/data/b/${ctx.recordId}/clone'],
    ['a create in a named environment', 'POST', '/api/v1/environments/env_1/data/b'],
    ['an update at the server\'s address token', 'PATCH', '${ctx.apiBase}/api/v1/data/b/${param.id}'],
    ['a create at the console\'s address token', 'POST', '${ctx.origin}/api/v1/data/b'],
    ['a create at the server\'s address', 'POST', `${SERVER}/api/v1/data/b`],
    ['a create at the console\'s address', 'POST', `${CONSOLE}/api/v1/environments/env_1/data/b`],
  ])('reads the answer of %s', async (_what, method, target) => {
    const [toast] = await click({ method, target } as Partial<ActionDef>, created({ warnings: [RULE] }), SERVER);
    expect([toast.opts?.type, toast.opts?.description]).toEqual(['warning', RULE.message]);
  });

  it.each<[string, Partial<ActionDef>]>([
    ['a read of one record', { method: 'GET', target: '/api/v1/data/b/b1' }],
    ['a delete', { method: 'DELETE', target: '/api/v1/data/b/b1' }],
    ['a write of many records', { target: '/api/v1/data/b/updateMany' }],
    ['another route of a record', { target: '/api/v1/data/b/b1/shares' }],
    ['a route of the app\'s own', { target: '/api/v1/orders/submit' }],
    ['the data path inside a query', { target: '/api/v1/orders?next=/api/v1/data/b' }],
    ['another server', { target: 'https://other.example.com/api/v1/data/b' }],
    ['a server whose name starts with this one\'s', { target: `${SERVER}.evil.example/api/v1/data/b` }],
    ['a script action', { type: 'script', target: '/api/v1/data/b' }],
    ['a flow action', { type: 'flow', target: '/api/v1/data/b' }],
  ])('never reads the answer of %s', async (_what, action) => {
    const [toast] = await click(action, created({ warnings: [RULE], notice: NOTICE }), SERVER);
    expect(toast.opts?.type).toBe('success');
    expect(toast.opts).not.toHaveProperty('description');
  });

  it('shows the warning on its own when the author turned the success toast off', async () => {
    const [toast] = await click(
      { target: '/api/v1/data/b', toast: { showOnSuccess: false } } as Partial<ActionDef>,
      created({ warnings: [RULE] }),
    );
    expect([toast.message, toast.opts?.type]).toEqual([RULE.message, 'warning']);
  });

  it('reads it with no api handler registered too, the runner sending the request itself', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => created({ warnings: [RULE] }) })));
    const runner = new ActionRunner({});
    const toasts: Toast[] = [];
    runner.setToastHandler((message, opts) => { toasts.push({ message, opts }); });
    await runner.execute({ name: 'change', type: 'api', target: '/api/v1/data/b' } as ActionDef);
    expect(toasts[0].opts?.description).toBe(RULE.message);
  });
});
