// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The calendar-link arm every reset runs (`calendar-feed-revocation.ts`):
 * it deletes every link of the account, a page at a time, and never reports a
 * link that still reads as ended. The reset routes themselves are driven in
 * `password-reset-ends-added-access.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { CALENDAR_FEED_REVOKE_OBJECT, endCalendarFeeds } from './calendar-feed-revocation.js';
import { revokeSessionsAndApiKeys } from './forced-reset-revocation.js';

/** A store of link rows: `keep` names the ids a delete hook keeps. */
function store(rows: Array<{ id: string; user_id: string }>, keep: ReadonlySet<string> = new Set()) {
  const held = [...rows];
  return {
    held,
    async find(object: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
      if (object !== 'sys_calendar_feed') return [];
      const where = Object.entries(opts?.where ?? {});
      const rows = held.filter((row) => where.every(([key, value]) => (row as Record<string, unknown>)[key] === value));
      const page = typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
      return page;
    },
    async delete(object: string, options?: unknown) {
      const id = (options as { where: { id: string } }).where.id;
      if (object !== CALENDAR_FEED_REVOKE_OBJECT || keep.has(id)) return;
      held.splice(held.findIndex((row) => row.id === id), 1);
    },
  };
}

describe('a reset deletes every calendar link of the account', () => {
  it('every link past one page, and no other account\'s', async () => {
    const rows = Array.from({ length: 1203 }, (_, i) => ({ id: `cal_${i}`, user_id: 'usr_a' }));
    const s = store([...rows, { id: 'cal_other', user_id: 'usr_b' }]);
    let counted = 0;
    expect(await endCalendarFeeds(s, 'usr_a', () => { counted += 1; })).toBe(1203);
    expect(counted).toBe(1203);
    expect(s.held).toEqual([{ id: 'cal_other', user_id: 'usr_b' }]);
  });

  it('a link that still reads after its delete is a failure, never a loop', async () => {
    const s = store([{ id: 'cal_kept', user_id: 'usr_a' }, { id: 'cal_gone', user_id: 'usr_a' }], new Set(['cal_kept']));
    let counted = 0;
    await expect(endCalendarFeeds(s, 'usr_a', () => { counted += 1; })).rejects.toThrow(/cal_kept still reads/);
    expect(counted, 'the link that was deleted is counted; the one kept is not').toBe(1);
  });

  it('a deployment whose database never created the table holds no link', async () => {
    const missing = {
      find: async () => { throw Object.assign(new Error('no such table: sys_calendar_feed'), { code: 'SQLITE_ERROR' }); },
    };
    expect(await endCalendarFeeds(missing, 'usr_a')).toBe(0);
  });

  it('a forced reset counts a link that survives as a failure, not as deleted, and never reports complete', async () => {
    const s = store([{ id: 'cal_kept', user_id: 'usr_a' }], new Set(['cal_kept']));
    const engine = { ...s, update: async () => undefined };
    const outcome = await revokeSessionsAndApiKeys(engine, 'usr_a');
    expect(outcome).toMatchObject({ calendarLinks: 0, complete: false });
    expect(outcome.failed).toBeGreaterThan(0);
  });
});
