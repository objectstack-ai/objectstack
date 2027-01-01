/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `${ctx.apiBase}` and `${ctx.origin}` at the head of an action target are an
 * address, not a value (objectstack#46231).
 *
 * The console hands the runner `VITE_SERVER_URL` as `apiBase`. When the server
 * has an origin of its own, the percent-encoded origin was no address, and the
 * target was refused. Every value a person or a record supplies stays encoded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionRunner, type ActionDef } from '../ActionRunner';

const SERVER = 'https://api.example.com';
const CONSOLE = 'https://console.example.com';

/** `ActionProvider`'s context shape: the flat keys plus their `ctx` mirror. */
const runnerFor = (apiBase: string) => {
  const context = { apiBase, user: { id: 'u 1' }, record: { id: 'r1', host: '.evil.example' } };
  return new ActionRunner({ ...context, ctx: { ...context } });
};

/** Where a click on a `url` action goes: a full-page load or the host's navigator. */
async function opened(apiBase: string, target: string, params?: Record<string, unknown>) {
  const runner = runnerFor(apiBase);
  const navigate = vi.fn();
  runner.setNavigationHandler(navigate);
  const result = await runner.execute({ name: 'open', type: 'url', target, ...(params ? { params } : {}) } as ActionDef);
  return { success: result.success, url: window.location.href || navigate.mock.calls[0]?.[0] };
}

describe('the address at the head of an action target (objectstack#46231)', () => {
  beforeEach(() => vi.stubGlobal('window', { location: { origin: CONSOLE, href: '' } }));
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['${ctx.apiBase}/api/v1/report?by=${ctx.user.id}', `${SERVER}/api/v1/report?by=u%201`],
    ['/api/v1/report', `${SERVER}/api/v1/report`],
    ['${ctx.origin}/apps/crm', `${CONSOLE}/apps/crm`],
    ['/api/v1/login?back=${ctx.origin}', `${SERVER}/api/v1/login?back=${encodeURIComponent(CONSOLE)}`],
  ])('opens %s when the server has another origin', async (target, url) => {
    expect(await opened(SERVER, target)).toEqual({ success: true, url });
    expect(await opened(`${SERVER}/`, target)).toEqual({ success: true, url });
  });

  it('opens the same path as before when the server has the console\'s origin', async () => {
    expect(await opened('', '${ctx.apiBase}/api/v1/report?by=${ctx.user.id}'))
      .toEqual({ success: true, url: '/api/v1/report?by=u%201' });
  });

  it.each([
    // A value from the person or the record at the head is encoded, so it is no address.
    '${param.url}',
    '${param.url}/api/v1/report',
    // One directly behind the origin could lengthen its host: the origin is then a value too.
    '${ctx.apiBase}${ctx.record.host}/api/v1/report',
    '${ctx.origin}${param.host}/x',
  ])('still refuses %s', async (target) => {
    expect((await opened(SERVER, target, { url: 'https://evil.example', host: '.evil.example' })).success).toBe(false);
  });

  it('gives a registered api handler the address, and onSuccess.navigate opens it', async () => {
    const runner = runnerFor(SERVER);
    const navigate = vi.fn();
    const api = vi.fn(async () => ({ success: true, data: { id: 'j1' } }));
    runner.setNavigationHandler(navigate);
    runner.registerHandler('api', api);
    await runner.execute({
      name: 'start',
      type: 'api',
      target: '${ctx.apiBase}/api/v1/jobs',
      onSuccess: { navigate: '${ctx.origin}/jobs/${result.id}' },
    } as ActionDef);
    expect((api.mock.calls[0] as unknown as [ActionDef])[0].target).toBe(`${SERVER}/api/v1/jobs`);
    expect(navigate.mock.calls[0]?.[0] ?? window.location.href).toBe(`${CONSOLE}/jobs/j1`);
  });
});
