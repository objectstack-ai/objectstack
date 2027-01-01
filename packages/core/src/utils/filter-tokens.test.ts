// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { PERIOD_KEY_TOKENS, PhoneDigits, ReadableIds, SharedRecordIds, isFixedReadLeaf, isPhoneDigits, isReadableIds } from '@objectstack/spec/data';
import { bucketDateKey } from './datetime.js';
import {
  resolveFilterToken,
  resolveFilterTokens,
  filterTokenContextFrom,
  UnknownFilterTokenError,
  UnresolvedFilterTokenError,
} from './filter-tokens.js';

// A fixed instant so every expectation is deterministic: Wed 2026-07-15 18:30 UTC.
// Mid-month, mid-quarter (Q3), mid-week (Wednesday) — so week/month/quarter/year
// boundaries are all strictly inside the year and none coincide.
const NOW = new Date('2026-07-15T18:30:00.000Z');

describe('resolveFilterToken — date macros (framework#3582)', () => {
  const at = (token: string, extra = {}) => resolveFilterToken(token, { now: NOW, ...extra });

  it('resolves the instant tokens', () => {
    expect(at('today')).toBe('2026-07-15');
    expect(at('yesterday')).toBe('2026-07-14');
    expect(at('tomorrow')).toBe('2026-07-16');
    expect(at('now')).toBe('2026-07-15T18:30:00.000Z');
  });

  it('resolves current/last/next period starts', () => {
    expect(at('current_week_start')).toBe('2026-07-13'); // Monday
    expect(at('current_month_start')).toBe('2026-07-01');
    expect(at('current_quarter_start')).toBe('2026-07-01'); // Q3
    expect(at('current_year_start')).toBe('2026-01-01');

    expect(at('last_month_start')).toBe('2026-06-01');
    expect(at('last_quarter_start')).toBe('2026-04-01');
    expect(at('last_year_start')).toBe('2025-01-01');

    expect(at('next_month_start')).toBe('2026-08-01');
    expect(at('next_quarter_start')).toBe('2026-10-01');
    expect(at('next_year_start')).toBe('2027-01-01');
  });

  it('resolves period ends to the LAST CALENDAR DAY of the period', () => {
    // Documented half-open-range property: `_end` is a day, not the final
    // instant. A `datetime` column wants `< {next_*_start}` instead.
    expect(at('current_week_end')).toBe('2026-07-19'); // Sunday
    expect(at('current_month_end')).toBe('2026-07-31');
    expect(at('current_quarter_end')).toBe('2026-09-30');
    expect(at('current_year_end')).toBe('2026-12-31');
    expect(at('last_month_end')).toBe('2026-06-30');
    expect(at('last_year_end')).toBe('2025-12-31');
  });

  it('treats the bare aliases as the current period', () => {
    expect(at('week_start')).toBe(at('current_week_start'));
    expect(at('month_end')).toBe(at('current_month_end'));
    expect(at('quarter_start')).toBe(at('current_quarter_start'));
    expect(at('year_end')).toBe(at('current_year_end'));
  });

  it('resolves the parameterised grammar', () => {
    expect(at('30_days_ago')).toBe('2026-06-15');
    expect(at('1_day_ago')).toBe('2026-07-14');
    expect(at('2_weeks_ago')).toBe('2026-07-01');
    expect(at('12_months_ago')).toBe('2025-07-15');
    expect(at('1_year_ago')).toBe('2025-07-15');
    expect(at('90_days_from_now')).toBe('2026-10-13');
  });

  it('keeps sub-day units as full instants', () => {
    // A `{15_minutes_ago}` truncated to a date would silently widen the window
    // to the whole day — the exact class of bug this module exists to end.
    expect(at('15_minutes_ago')).toBe('2026-07-15T18:15:00.000Z');
    expect(at('2_hours_from_now')).toBe('2026-07-15T20:30:00.000Z');
  });

  it('anchors the calendar in the reference timezone', () => {
    // 18:30 UTC is already 2026-07-16 in Tokyo (+09:00) but still the 15th in
    // New York (-04:00). The token must follow the request's reference zone.
    expect(at('today', { timezone: 'Asia/Tokyo' })).toBe('2026-07-16');
    expect(at('today', { timezone: 'America/New_York' })).toBe('2026-07-15');
    // …and the period boundaries move with it.
    expect(at('current_week_start', { timezone: 'Asia/Tokyo' })).toBe('2026-07-13');
  });

  it('falls back to the UTC calendar for an unknown zone', () => {
    expect(at('today', { timezone: 'Mars/Olympus_Mons' })).toBe('2026-07-15');
  });

  it('returns undefined for a token outside the vocabulary', () => {
    expect(at('current_user')).toBeUndefined();
    expect(at('this_quarter_start')).toBeUndefined();
  });

  describe('end-of-month reference dates (calendar overflow)', () => {
    // The trap: naive `setUTCMonth(m - 1)` on the 31st rolls FORWARD ("Feb 31"
    // = Mar 3), so "last month" reads back as the current month and
    // `{1_month_ago}` lands AFTER today. Five days a year, silently.
    const eom = (token: string) =>
      resolveFilterToken(token, { now: new Date('2026-03-31T12:00:00.000Z') });

    it('last_month_* stays in February', () => {
      expect(eom('last_month_start')).toBe('2026-02-01');
      expect(eom('last_month_end')).toBe('2026-02-28');
    });

    it('current/next month boundaries are unaffected', () => {
      expect(eom('current_month_start')).toBe('2026-03-01');
      expect(eom('current_month_end')).toBe('2026-03-31');
      expect(eom('next_month_start')).toBe('2026-04-01');
      expect(eom('next_month_end')).toBe('2026-04-30');
    });

    it('quarter boundaries step by whole quarters', () => {
      expect(eom('current_quarter_start')).toBe('2026-01-01');
      expect(eom('last_quarter_start')).toBe('2025-10-01');
      expect(eom('last_quarter_end')).toBe('2025-12-31');
    });

    it('{1_month_ago} clamps to the last day of the shorter month', () => {
      expect(eom('1_month_ago')).toBe('2026-02-28');
      expect(eom('1_month_from_now')).toBe('2026-04-30');
    });

    it('a leap day one year out clamps rather than rolling into March', () => {
      expect(resolveFilterToken('1_year_from_now', { now: new Date('2028-02-29T00:00:00.000Z') }))
        .toBe('2029-02-28');
    });
  });
});

describe('resolveFilterToken — context tokens', () => {
  it('resolves the signed-in user and active org', () => {
    const ctx = { now: NOW, userId: 'usr_1', orgId: 'org_9' };
    expect(resolveFilterToken('current_user_id', ctx)).toBe('usr_1');
    expect(resolveFilterToken('current_org_id', ctx)).toBe('org_9');
  });

  it('throws rather than resolving to null when the request has no user', () => {
    // Resolving to null/undefined degrades to `IS NULL` on most drivers, which
    // hands back rows the filter was written to exclude.
    expect(() => resolveFilterToken('current_user_id', { now: NOW }))
      .toThrow(UnresolvedFilterTokenError);
    expect(() => resolveFilterToken('current_org_id', { now: NOW }))
      .toThrow(UnresolvedFilterTokenError);
  });
});

/**
 * `{record_id}` — the record-context token. The server never has a record in
 * context, so it refuses by name on every path, whatever the request carries.
 * The refusal is the same envelope as a session token the request has no value
 * for (`FILTER_TOKEN_UNRESOLVED` / 400): the spelling is right, the context is
 * missing, and `token` names which context.
 */
describe('[#25808] resolveFilterTokens — the `$now` anchor is pinned to the tree\'s instant', () => {
  const ctx = filterTokenContextFrom({ userId: 'u1' } as any, NOW);

  it('`$now: true` becomes the pinned ISO instant; the offset is kept as written', () => {
    const where = { opened_at: { $lt: { $now: true, addDays: { $field: 'sla_days' } } }, due_on: { $gte: { $now: true, addDays: -30 } } };
    expect(resolveFilterTokens(where, ctx)).toEqual({
      opened_at: { $lt: { $now: NOW.toISOString(), addDays: { $field: 'sla_days' } } },
      due_on: { $gte: { $now: NOW.toISOString(), addDays: -30 } },
    });
  });

  it('the anchor and a placeholder in one tree resolve from ONE instant', () => {
    const resolved = resolveFilterTokens({ $and: [{ a: { $gt: '{now}' } }, { b: { $lt: { $now: true, addDays: 0 } } }] }, ctx) as any;
    expect(resolved.$and[0].a.$gt).toBe(NOW.toISOString());
    expect(resolved.$and[1].b.$lt.$now).toBe(NOW.toISOString());
  });

  it('reaches an anchor under every combinator and in a list position', () => {
    const resolved = resolveFilterTokens({ $or: [{ $not: { a: { $ne: { $now: true, addDays: 1 } } } }, { b: { $in: [{ $now: true, addDays: 2 }] } }] }, ctx) as any;
    expect(resolved.$or[0].$not.a.$ne.$now).toBe(NOW.toISOString());
    expect(resolved.$or[1].b.$in[0].$now).toBe(NOW.toISOString());
  });

  it('an already-pinned anchor is left alone, and a tree with no token returns by reference', () => {
    const pinned = { a: { $lt: { $now: '2026-01-01T00:00:00.000Z', addDays: 1 } } };
    expect(resolveFilterTokens(pinned, ctx)).toBe(pinned);
    const plain = { a: { $lt: 1 } };
    expect(resolveFilterTokens(plain, ctx)).toBe(plain);
  });

  it('an anchor without addDays is refused — INVALID_FILTER / 400, pointing at `{now}`', () => {
    let err: any = null;
    try { resolveFilterTokens({ a: { $lt: { $now: true } } }, ctx); } catch (e) { err = e; }
    expect(err?.code).toBe('INVALID_FILTER');
    expect(err?.status).toBe(400);
    expect(err?.message).toContain('{now}');
  });

  it('a malformed offset is refused in addDays\' words', () => {
    for (const bad of [1.5, '5', { days: 5 }, null]) {
      let err: any = null;
      try { resolveFilterTokens({ a: { $lt: { $now: true, addDays: bad } } }, ctx); } catch (e) { err = e; }
      expect(err?.code, JSON.stringify(bad)).toBe('INVALID_FILTER');
    }
  });
});

describe('resolveFilterTokens — the record-context token refuses by name', () => {
  // A FULL context on purpose: the refusal must not depend on what the
  // request happens to carry.
  const full = { now: NOW, userId: 'usr_1', orgId: 'org_9', timezone: 'UTC' };

  function refusal(filter: unknown): UnresolvedFilterTokenError {
    let err: unknown;
    try {
      resolveFilterTokens(filter, full);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UnresolvedFilterTokenError);
    return err as UnresolvedFilterTokenError;
  }

  it.each([
    ['a MongoDB-style condition', { assignee: '{record_id}' }],
    ['an operator comparand', { assignee: { $eq: '{record_id}' } }],
    ['the `${…}` spelling', { assignee: '${record_id}' }],
    ['a rule-array filter', [{ field: 'assignee', operator: 'equals', value: '{record_id}' }]],
    ['a logical branch beside a resolvable token', { $and: [{ owner: '{current_user_id}' }, { account: '{record_id}' }] }],
  ])('%s: FILTER_TOKEN_UNRESOLVED / 400, the token named', (_label, filter) => {
    const err = refusal(filter);
    expect(err.code).toBe('FILTER_TOKEN_UNRESOLVED');
    expect(err.status).toBe(400);
    expect(err.name).toBe('UnresolvedFilterTokenError');
    expect(err.token).toBe('record_id');
    expect(err.message).toContain('{record_id}');
  });

  it('resolveFilterToken refuses it directly too — never `undefined`, never the literal', () => {
    expect(() => resolveFilterToken('record_id', full)).toThrow(UnresolvedFilterTokenError);
  });

  it('lit control — a session token in the same request still resolves', () => {
    expect(resolveFilterTokens({ owner: '{current_user_id}' }, full)).toEqual({ owner: 'usr_1' });
  });

  it.each([
    ['{recordid}', 'recordid'],
    ['{record-id}', 'record-id'],
    ['{recordId}', 'recordId'],
  ])('near miss %s stays FILTER_TOKEN_UNKNOWN, with {record_id} suggested', (value, token) => {
    let err: unknown;
    try {
      resolveFilterTokens({ assignee: value }, full);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UnknownFilterTokenError);
    const e = err as UnknownFilterTokenError;
    expect(e.code).toBe('FILTER_TOKEN_UNKNOWN');
    expect(e.status).toBe(400);
    expect(e.token).toBe(token);
    expect(e.suggestion).toBe('record_id');
  });
});

describe('[#34199] resolveFilterTokens — an unresolved { $record } comparand refuses by name', () => {
  // A FULL context, as for `{record_id}`: nothing a request carries resolves it.
  const full = { now: NOW, userId: 'usr_1', orgId: 'org_9', timezone: 'UTC' };

  function refusal(filter: unknown): { code?: string; status?: number; message: string } {
    let err: unknown;
    try {
      resolveFilterTokens(filter, full);
    } catch (e) {
      err = e;
    }
    expect(err, 'expected a refusal').toBeInstanceOf(Error);
    return err as { code?: string; status?: number; message: string };
  }

  it.each([
    // The eq shorthand is what a picker that does not resolve it sends (the card's market entry).
    ['the eq shorthand', { cb_market: { $record: 'account.cb_market' } }, 'cb_market', 'account.cb_market', 'filter.cb_market'],
    ['an operator comparand', { cb_market: { $eq: { $record: 'account.cb_market' } } }, 'cb_market', 'account.cb_market', 'filter.cb_market.$eq'],
    ['an ordering comparand', { valid_from: { $lte: { $record: 'quote_date' } } }, 'valid_from', 'quote_date', 'filter.valid_from.$lte'],
    ['inside $or beside a literal', { $or: [{ cb_market: 'export' }, { cb_market: { $record: 'account.cb_market' } }] }, 'cb_market', 'account.cb_market', 'filter.$or[1].cb_market'],
    ['under $not', { $not: { cb_market: { $ne: { $record: 'account.cb_market' } } } }, 'cb_market', 'account.cb_market', 'filter.$not.cb_market.$ne'],
    ['beside a string token it no longer depends on', { $and: [{ owner: '{current_user_id}' }, { cb_market: { $record: 'account.cb_market' } }] }, 'cb_market', 'account.cb_market', 'filter.$and[1].cb_market'],
    // A column literally named `value` beside one named `field` is two columns, not a rule entry.
    ['on a column named value beside one named field', { field: 'x', value: { $record: 'account.cb_market' } }, 'value', 'account.cb_market', 'filter.value'],
  ])('%s: INVALID_FILTER / 400 naming the field, the $record path and the position', (_label, filter, field, path, at) => {
    const err = refusal(filter);
    expect(err.code).toBe('INVALID_FILTER');
    expect(err.status).toBe(400);
    expect(err.message).toContain(`{ "$record": "${path}" }`);
    expect(err.message).toContain(`on field "${field}" at ${at} reached the server unresolved`);
  });

  it('walks an or-array from its second member: an object node there is still judged', () => {
    const err = refusal(['or', ['stage', '=', 'won'], { cb_market: { $record: 'account.cb_market' } }]);
    expect(err.code).toBe('INVALID_FILTER');
    expect(err.status).toBe(400);
    expect(err.message).toContain('on field "cb_market" at filter[2].cb_market reached');
  });

  it('bounds the echoed $record value, which came off the wire', () => {
    const err = refusal({ cb_market: { $record: 'x'.repeat(500) } });
    expect(err.code).toBe('INVALID_FILTER');
    expect(err.status).toBe(400);
    expect(err.message).not.toContain('x'.repeat(60));
    expect(err.message).toContain('on field "cb_market" at filter.cb_market reached');
  });

  it('refuses a malformed reference by its key too', () => {
    const malformed = refusal({ cb_market: { $record: 'account.cb_market', addDays: 1 } });
    expect(malformed.code).toBe('INVALID_FILTER');
    expect(malformed.status).toBe(400);
    expect(malformed.message).toContain('on field "cb_market" at filter.cb_market reached');
  });

  it.each([
    // A no-`$` object beneath a field is a deep-equality comparand (or a
    // nested-relation condition): the `$record` inside it is data to this pass.
    ['inside a deep-equality comparand', { attachment: { meta: { $record: 'x' } } }],
    ['inside a nested-relation condition', { account: { cb_market: { $record: 'account.cb_market' } } }],
    // A list member: the engine's comparand-type door refuses it first, and the
    // first string of the list is never read as a field name.
    ['as an $in list member', { region: { $in: ['NA', 'EU', { $record: 'account.region' }] } }],
    ['at the root, where no field names it', { $record: 'account.cb_market' }],
    ['as the third member of a [field, op, value] tuple', ['cb_market', '=', { $record: 'account.cb_market' }]],
    // The tuple's value is a comparand: the array spelling of the deep-equality
    // CONTROL above is the same literal, and the analytics service hands the
    // unlowered array to this pass.
    ['inside a deep-equality comparand in the array spelling', ['attachment', '=', { meta: { $record: 'x' } }]],
    ['inside a tuple under an and-array', ['and', ['stage', '=', 'won'], ['attachment', '=', { meta: { $record: 'x' } }]]],
    ['inside a tuple of a legacy list of tuples', [['stage', '=', 'won'], ['attachment', 'in', [{ meta: { $record: 'x' } }]]]],
  ])('control — %s: not a field\'s comparand, so it comes back by reference', (_label, filter) => {
    expect(resolveFilterTokens(filter, full)).toBe(filter);
  });

  it('control — a filter with no placeholder still returns by reference, nested objects included', () => {
    const plain = { cb_market: 'export', account: { region: 'NA' }, meta: { $eq: 'x' }, $or: [{ score: { $gt: 1 } }] };
    expect(resolveFilterTokens(plain, full)).toBe(plain);
  });

  it('control — string tokens and the $now anchor resolve as before, with `record` only as a value', () => {
    expect(resolveFilterTokens({ owner: '{current_user_id}', due: { $lt: '{today}' }, note: '$record', kind: 'record' }, full)).toEqual({
      owner: 'usr_1', due: { $lt: '2026-07-15' }, note: '$record', kind: 'record',
    });
    expect(resolveFilterTokens({ due: { $gte: { $now: true, addDays: -1 } } }, full)).toEqual({
      due: { $gte: { $now: NOW.toISOString(), addDays: -1 } },
    });
  });

  it('control — a deep { $record } beside a string token is resolved around, kept as written', () => {
    expect(resolveFilterTokens({ owner: '{current_user_id}', attachment: { meta: { $record: 'x' } } }, full)).toEqual({
      owner: 'usr_1', attachment: { meta: { $record: 'x' } },
    });
  });
});

describe('resolveFilterTokens — tree walk', () => {
  const ctx = { now: NOW, userId: 'usr_1', orgId: 'org_9' };

  it('expands placeholders in a MongoDB-style filter', () => {
    expect(
      resolveFilterTokens(
        { close_date: { $gte: '{current_year_start}' }, owner: '{current_user_id}' },
        ctx,
      ),
    ).toEqual({ close_date: { $gte: '2026-01-01' }, owner: 'usr_1' });
  });

  it('expands placeholders in the array/rule filter shape', () => {
    expect(
      resolveFilterTokens(
        [{ field: 'close_date', operator: 'greater_than', value: '{current_year_start}' }],
        ctx,
      ),
    ).toEqual([{ field: 'close_date', operator: 'greater_than', value: '2026-01-01' }]);
  });

  it('descends logical branches', () => {
    expect(
      resolveFilterTokens(
        { $and: [{ a: '{today}' }, { $or: [{ b: '{30_days_ago}' }, { c: 1 }] }] },
        ctx,
      ),
    ).toEqual({ $and: [{ a: '2026-07-15' }, { $or: [{ b: '2026-06-15' }, { c: 1 }] }] });
  });

  it('leaves non-placeholder values alone, including embedded braces', () => {
    const filter = { name: 'order {id}', qty: 3, flag: true, at: new Date(0) };
    expect(resolveFilterTokens(filter, ctx)).toBe(filter);
  });

  it('returns the input by reference when nothing resolves', () => {
    // The no-placeholder path is every internal query; it must not allocate.
    const filter = { status: 'open', $and: [{ qty: { $gt: 2 } }] };
    expect(resolveFilterTokens(filter, ctx)).toBe(filter);
  });

  it('never mutates the caller — metadata is shared across requests', () => {
    const filter = { owner: '{current_user_id}' };
    const first = resolveFilterTokens(filter, { ...ctx, userId: 'usr_a' });
    const second = resolveFilterTokens(filter, { ...ctx, userId: 'usr_b' });
    expect(filter).toEqual({ owner: '{current_user_id}' });
    expect(first).toEqual({ owner: 'usr_a' });
    expect(second).toEqual({ owner: 'usr_b' });
  });

  it('shares ONE instant across every token in a tree', () => {
    // Straddling boundaries between two `new Date()` calls would silently drop
    // rows from a `>= start` / `< next start` pair.
    const out = resolveFilterTokens(
      { $and: [{ a: '{now}' }, { b: '{now}' }] },
      { userId: 'usr_1' },
    ) as { $and: Array<Record<string, string>> };
    expect(out.$and[0].a).toBe(out.$and[1].b);
  });

  it('throws on an unknown placeholder and names the near miss', () => {
    // The #3582 headline: `{current_user}` used to reach SQL as a literal.
    let err: unknown;
    try {
      resolveFilterTokens({ owner: '{current_user}' }, ctx);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UnknownFilterTokenError);
    expect((err as UnknownFilterTokenError).token).toBe('current_user');
    expect((err as Error).message).toContain('{current_user_id}');
    // 400, not 500 — a malformed filter is the caller's to fix, and the REST
    // layer's generic 4xx passthrough keys on these two fields.
    expect((err as UnknownFilterTokenError).status).toBe(400);
    expect((err as UnknownFilterTokenError).code).toBe('FILTER_TOKEN_UNKNOWN');
  });

  it('throws on a near-miss period spelling', () => {
    expect(() => resolveFilterTokens({ d: '{this_quarter_start}' }, ctx))
      .toThrow(UnknownFilterTokenError);
  });

  it('accepts the `${token}` spelling', () => {
    expect(resolveFilterTokens({ d: '${30_days_ago}' }, ctx)).toEqual({ d: '2026-06-15' });
  });

  it('returns a PhoneDigits comparand beside a resolved placeholder by reference, brand intact', () => {
    const phone = PhoneDigits.of('2025550133');
    const filter = { $and: [{ owner_id: '{current_user_id}' }, { $or: [{ phone: { $icontains: phone } }] }] };
    const out = resolveFilterTokens(filter, { userId: 'usr_1' });
    expect(out.$and[0]).toEqual({ owner_id: 'usr_1' });
    const comparand = (out.$and[1] as { $or: Array<{ phone: { $icontains: unknown } }> }).$or[0].phone.$icontains;
    expect(comparand).toBe(phone);
    expect(isPhoneDigits(comparand)).toBe(true);
  });

  // [ADR-0139 D1] The tree around a placeholder is rebuilt; a `ReadableIds`
  // leaf in it is not. Its brand is a non-enumerable symbol key, so a copy of
  // it is an unbranded `{ object }` that the engine's executor boundary cannot
  // compose.
  it('returns a ReadableIds leaf beside a resolved placeholder by reference, brand intact', () => {
    const leaf = ReadableIds.of('cpz_doc');
    const out = resolveFilterTokens(
      { owner: '{current_user_id}', $or: [{ record_id: { $in: leaf } }, { note: 'x' }] },
      ctx,
    ) as { owner: string; $or: Array<{ record_id?: { $in: unknown } }> };
    expect(out.owner).toBe('usr_1');
    expect(out.$or[0].record_id!.$in).toBe(leaf);
    expect(isReadableIds(out.$or[0].record_id!.$in)).toBe(true);
  });

  // [ADR-0155 D1] The same for a fixed-read leaf: a read scope is an `$or` of
  // the owner match and the leaf, and an owner match spelled with a
  // placeholder rebuilds the tree around the leaf.
  it('returns a fixed-read leaf beside a resolved placeholder by reference, brand intact', () => {
    const read = SharedRecordIds.read('cpz_doc', 'usr_1');
    const write = SharedRecordIds.write('cpz_doc', 'usr_1', ['edit']);
    const where = { $or: [{ owner: '{current_user_id}' }, { id: { $in: read } }], $and: [{ id: { $in: write } }] };
    const out = resolveFilterTokens(where, ctx) as {
      $or: Array<{ owner?: string; id?: { $in: unknown } }>;
      $and: Array<{ id: { $in: unknown } }>;
    };
    // Control: the tree around the placeholder was rebuilt, so the leaf's identity is the walk's answer.
    expect(out).not.toBe(where);
    expect(out.$or[1]).not.toBe(where.$or[1]);
    expect(out.$or[0].owner).toBe('usr_1');
    expect(out.$or[1].id!.$in).toBe(read);
    expect(out.$and[0].id.$in).toBe(write);
    expect(isFixedReadLeaf(out.$or[1].id!.$in)).toBe(true);
  });

  it('reads no placeholder inside a fixed-read leaf: its inputs are data', () => {
    const leaf = SharedRecordIds.read('cpz_doc', '{current_user_id}');
    const where = { id: { $in: leaf } };
    expect(resolveFilterTokens(where, ctx)).toBe(where);
  });
});

/**
 * #5586 — a placeholder carrying a NON-WORD character used to bypass the
 * diagnostic entirely.
 *
 * Recognition was the token-NAME grammar, so `{TODAY()}` classified as "not a
 * placeholder", was handed to the driver verbatim and compared as a literal
 * string. Measured on 17.0.0-rc.2 against a four-row fixture: `due_date <
 * '{today}'` returned the 2 genuinely overdue rows, `due_date < '{TODAY()}'`
 * returned all 4 — lexicographic string order puts every `'2026-…'` before
 * `'{'`, so the window silently swallowed a row due a week later.
 *
 * The refusal is asserted on the ADR-0112 envelope (`code` + `status`) plus the
 * offending token, never on the bare fact of a throw: the resolver already
 * throws for other reasons, so a throw-only assertion cannot tell "refused with
 * the right identity" from "blew up somewhere else".
 */
describe('resolveFilterTokens — non-word placeholder shapes refuse loudly (#5586)', () => {
  const ctx = { now: NOW, userId: 'usr_1', orgId: 'org_9' };

  const shapes: Array<[label: string, value: string, token: string]> = [
    ['call syntax (Salesforce/Excel migrants)', '{TODAY()}', 'TODAY()'],
    ['kebab-case', '{current-user-id}', 'current-user-id'],
    ['natural language', '{30 days ago}', '30 days ago'],
    ['dotted path', '{user.id}', 'user.id'],
    ['the `${…}` prefix variant', '${TODAY()}', 'TODAY()'],
  ];

  it.each(shapes)('%s — %s refuses with the full error identity', (_label, value, token) => {
    let err: unknown;
    try {
      resolveFilterTokens({ due_date: { $lt: value } }, ctx);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UnknownFilterTokenError);
    const e = err as UnknownFilterTokenError;
    expect(e.name).toBe('UnknownFilterTokenError');
    // ADR-0112 envelope: the caller's filter is malformed, the server is fine.
    expect(e.code).toBe('FILTER_TOKEN_UNKNOWN');
    expect(e.status).toBe(400);
    // The author has to see what THEY wrote, not a normalised paraphrase.
    expect(e.token).toBe(token);
    expect(e.message).toContain(`{${token}}`);
  });

  it('still resolves the canonical spelling — the widening did not eat `{today}`', () => {
    expect(resolveFilterTokens({ due_date: { $lt: '{today}' } }, ctx))
      .toEqual({ due_date: { $lt: '2026-07-15' } });
  });

  it('still refuses the word-character near miss `{TODAY}`', () => {
    // The shape that ALREADY worked. It is the control: if this ever goes
    // quiet, the widening has replaced the diagnostic instead of extending it.
    let err: unknown;
    try {
      resolveFilterTokens({ due_date: { $lt: '{TODAY}' } }, ctx);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UnknownFilterTokenError);
    expect((err as UnknownFilterTokenError).token).toBe('TODAY');
    expect((err as UnknownFilterTokenError).code).toBe('FILTER_TOKEN_UNKNOWN');
  });

  // Decided, not emergent: recognition is ONE brace pair around the WHOLE
  // value. Anything else is ordinary text and reaches the driver untouched —
  // that is what keeps `titleFormat`-style strings and human prose out of the
  // rule, and it is the property that holds false positives at zero.
  it.each(['acme {x} deal', '{a}{b}', '{{x}}', '{}', '{a}b', 'x{a}'])(
    '%s is a literal and passes through unchanged',
    (value) => {
      const filter = { title: value };
      expect(resolveFilterTokens(filter, ctx)).toBe(filter);
    },
  );
});

describe('filterTokenContextFrom', () => {
  it('maps ExecutionContext onto the resolver inputs', () => {
    expect(
      filterTokenContextFrom({ userId: 'usr_1', tenantId: 'org_9', timezone: 'Asia/Tokyo' }, NOW),
    ).toEqual({ now: NOW, userId: 'usr_1', orgId: 'org_9', timezone: 'Asia/Tokyo' });
  });

  it('tolerates a missing context', () => {
    expect(filterTokenContextFrom(undefined)).toEqual({
      now: undefined, userId: undefined, orgId: undefined, timezone: undefined,
    });
  });
});

/**
 * `{current_iso_week}` — the period key (`PERIOD_KEY_TOKENS`): the ISO-8601
 * week of the reference day, the label `bucketDateKey` writes for an analytics
 * `week` bucket. The table is the client/server parity pin: the same rows are
 * asserted against `@object-ui/core`'s `resolvePeriodKeyTokens` in the
 * `resolvePeriodKeyTokens` block of
 * `ui/packages/core/src/utils/__tests__/date-macros.test.ts`, which writes the
 * same week rule again because it cannot import this package. Change a row in
 * one file and change it in the other.
 */
describe('resolveFilterToken — the period key {current_iso_week}', () => {
  /** instant · reference timezone (none = UTC) · ISO week key */
  const PARITY_TABLE: ReadonlyArray<readonly [string, string | undefined, string]> = [
    ['2026-11-19T12:00:00Z', undefined, '2026-W47'],
    // Year edges: the ISO week-numbering year is the year of the week's Thursday.
    ['2026-12-31T12:00:00Z', undefined, '2026-W53'],
    ['2027-01-01T12:00:00Z', undefined, '2026-W53'],
    ['2027-01-03T12:00:00Z', undefined, '2026-W53'],
    ['2027-01-04T12:00:00Z', undefined, '2027-W01'],
    ['2020-12-31T12:00:00Z', undefined, '2020-W53'],
    ['2021-01-03T12:00:00Z', undefined, '2020-W53'],
    ['2021-01-04T12:00:00Z', undefined, '2021-W01'],
    ['2025-12-29T12:00:00Z', undefined, '2026-W01'],
    ['2024-12-30T12:00:00Z', undefined, '2025-W01'],
    // The reference timezone decides the day, and so the week.
    ['2026-11-22T20:00:00Z', 'Asia/Tokyo', '2026-W48'],
    ['2026-11-22T20:00:00Z', 'America/New_York', '2026-W47'],
    ['2026-11-23T03:00:00Z', 'America/Los_Angeles', '2026-W47'],
    ['2026-11-23T03:00:00Z', undefined, '2026-W48'],
    ['2027-01-03T23:30:00Z', 'Asia/Shanghai', '2027-W01'],
    ['2027-01-03T23:30:00Z', undefined, '2026-W53'],
  ];

  it.each(PARITY_TABLE)('%s in %s is %s', (instant, timezone, key) => {
    const now = new Date(instant);
    expect(resolveFilterToken('current_iso_week', { now, timezone })).toBe(key);
    // One week rule: the analytics week bucket labels the same instant the same way.
    expect(bucketDateKey(now, 'week', timezone)).toBe(key);
  });

  it('every token in the spec list resolves to a key, never to a date', () => {
    expect(PERIOD_KEY_TOKENS.length).toBeGreaterThan(0);
    for (const token of PERIOD_KEY_TOKENS) {
      expect(resolveFilterToken(token, { now: NOW }), token).toMatch(/^\d{4}-W\d{2}$/);
    }
  });

  it('resolves through the tree walk, both wrappings, beside the other vocabularies on one instant', () => {
    const ctx = filterTokenContextFrom({ userId: 'usr_1', timezone: 'UTC' }, NOW);
    expect(resolveFilterTokens({
      $and: [
        { cost_week: '{current_iso_week}' },
        { supply_week: { $in: ['${current_iso_week}', '2026-W27'] } },
        { day: { $gte: '{current_week_start}' } },
        { owner: '{current_user_id}' },
        { note: 'plan {current_iso_week}' },
      ],
    }, ctx)).toEqual({
      $and: [
        { cost_week: '2026-W29' },
        { supply_week: { $in: ['2026-W29', '2026-W27'] } },
        { day: { $gte: '2026-07-13' } },
        { owner: 'usr_1' },
        // A placeholder embedded in a longer string is not one: left as written.
        { note: 'plan {current_iso_week}' },
      ],
    });
  });

  it('a near spelling is refused as unknown, and the refusal names the period key', () => {
    let refusal: unknown;
    try { resolveFilterTokens({ cost_week: '{current_week}' }, { now: NOW }); } catch (e) { refusal = e; }
    expect(refusal).toBeInstanceOf(UnknownFilterTokenError);
    expect((refusal as UnknownFilterTokenError).code).toBe('FILTER_TOKEN_UNKNOWN');
    expect((refusal as UnknownFilterTokenError).status).toBe(400);
    expect((refusal as Error).message).toContain('{current_iso_week}');
  });
});
