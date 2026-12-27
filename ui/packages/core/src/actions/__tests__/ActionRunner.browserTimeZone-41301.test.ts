// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41301 — a page action can send the viewer's browser time zone.
 *
 * `${ctx.browserTimeZone}` in an action `target` is the browser's IANA zone
 * (`Intl.DateTimeFormat().resolvedOptions().timeZone`). Run at a NON-UTC zone
 * (`Asia/Singapore`: the browser's report is stubbed, because a vitest worker
 * thread cannot move ICU's default zone through `TZ`): the runner fills the
 * hole on the road the browser fetches itself, and the action door's request
 * carries the zone as the `browserTimeZone` body member, so the door can fill
 * the same hole when it rebuilds a declared target.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ActionRunner, type ActionDef, type ActionRunnerHandler } from '../ActionRunner';
import { createServerActionHandler, readBrowserTimeZone } from '../serverActionHandler';

const ZONE = 'Asia/Singapore';
const TARGET = '/api/v1/auth/organization/create?timezone=${ctx.browserTimeZone}';

beforeEach(() => {
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...real.call(this), timeZone: ZONE };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('${ctx.browserTimeZone} (objectstack#41301)', () => {
  it('reads the browser zone, which is not UTC here', () => {
    expect(readBrowserTimeZone()).toBe(ZONE);
  });

  it('reads no zone when the browser reports none', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: '' } as Intl.ResolvedDateTimeFormatOptions);
    expect(readBrowserTimeZone()).toBeUndefined();
  });

  it.each(['+01:00', '-05:30', 'Etc/../admin', 'A'.repeat(65)])(
    'withholds a zone not shaped like an IANA name (%s): the door body carries none, so no door action is refused for it',
    async (zone) => {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: zone } as Intl.ResolvedDateTimeFormatOptions);
      expect(readBrowserTimeZone()).toBeUndefined();

      const bodies: unknown[] = [];
      const dispatch = createServerActionHandler({
        fetch: async (_url, init) => {
          bodies.push(JSON.parse(init.body));
          return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) };
        },
        resolveRecordId: () => ({}),
        browserTimeZone: readBrowserTimeZone,
      });
      await dispatch({ type: 'api', name: 'ping', objectName: 'sys_organization', params: {} });

      expect(bodies).toEqual([{ params: {} }]);
    },
  );

  it('fills an api target before the host handler sees it, percent-encoded', async () => {
    const runner = new ActionRunner({});
    const seen: ActionDef[] = [];
    const handler: ActionRunnerHandler = async (action) => {
      seen.push(action);
      return { success: true, silent: true };
    };
    runner.registerHandler('api', handler);

    await runner.execute({ type: 'api', name: 'create_workspace', target: TARGET, method: 'POST' });

    expect(seen).toHaveLength(1);
    expect(seen[0].target).toBe('/api/v1/auth/organization/create?timezone=Asia%2FSingapore');
  });

  it('fills a url target the same way', async () => {
    const runner = new ActionRunner({});
    const opened: string[] = [];
    runner.setNavigationHandler((url: string) => { opened.push(url); });

    await runner.execute({ type: 'url', name: 'open', target: '/reports/zone?tz=${ctx.browserTimeZone}' });

    expect(opened[0]).toContain('tz=Asia%2FSingapore');
  });

  it('fills a target the browser opens itself with an empty value for a withheld zone (objectstack#41475)', async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: '+01:00' } as Intl.ResolvedDateTimeFormatOptions);
    const runner = new ActionRunner({});
    const opened: string[] = [];
    runner.setNavigationHandler((url: string) => { opened.push(url); });

    await runner.execute({ type: 'url', name: 'open', target: '/reports/zone?tz=${ctx.browserTimeZone}&page=1' });

    expect(opened).toEqual(['/reports/zone?tz=&page=1']);
  });

  it('the action door body carries the zone when the host asks for it', async () => {
    const bodies: unknown[] = [];
    const dispatch = createServerActionHandler({
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) };
      },
      resolveRecordId: () => ({}),
      browserTimeZone: readBrowserTimeZone,
    });

    await dispatch({ type: 'api', name: 'create_workspace', objectName: 'sys_organization', params: { name: 'Acme' } });

    expect(bodies).toEqual([{ params: { name: 'Acme' }, browserTimeZone: ZONE }]);
  });

  it('without the option the door body stays { recordId, params }', async () => {
    const bodies: unknown[] = [];
    const dispatch = createServerActionHandler({
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) };
      },
      resolveRecordId: () => ({ recordId: 'r1' }),
    });

    await dispatch({ type: 'script', name: 'run', objectName: 'task', params: {} });

    expect(bodies).toEqual([{ recordId: 'r1', params: {} }]);
  });
});
