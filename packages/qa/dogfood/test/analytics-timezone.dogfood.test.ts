// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION for #1982 / #2018 — "organization timezone drives analytics
// date bucketing", exercised end-to-end through the real HTTP + service stack.
//
// @proof: analytics-tz-bucketing
// ADR-0054 runtime proof for the analytics high-risk class. Registered in
// proof-registry.mts but NOT yet ledger-bound: the authorable surface
// (dataset/report dimensions+measures) is not a GOVERNED liveness type yet, so
// there is no entry to carry the proof. Binds once dataset/report are governed.
//
// This is the test that would have caught #2018 before merge. That bug passed
// every static gate: it lived in the *integration* of NativeSQLStrategy routing
// + in-memory count + REST execution-context resolution. Only booting the app
// and comparing UTC vs non-UTC buckets surfaces it.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { bootStack, type VerifyStack } from '@objectstack/verify';

// 03:00 UTC on 2024-03-01 is still 2024-02-29 (19:00) in America/Los_Angeles
// (PST = UTC-8, before DST). So a *day* bucket labels this instant 2024-03-01
// under UTC but 2024-02-29 under LA — the exact boundary behavior #2018 fixed.
const BOUNDARY = '2024-03-01T03:00:00.000Z';
const N_LEADS = 3;

const leadByDay = {
  name: 'lead_by_day',
  label: 'Leads by day',
  object: 'crm_lead',
  dimensions: [
    { name: 'created', label: 'Created', field: 'created_at', type: 'date', dateGranularity: 'day' },
  ],
  measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }],
};

describe('dogfood: org timezone drives analytics date bucketing (#1982/#2018)', () => {
  let stack: VerifyStack;
  let token: string;

  beforeAll(async () => {
    stack = await bootStack(crmStack);

    // Deterministic fixture: N leads pinned to the tz-boundary instant, inserted
    // as system so the write path's defaults/validation don't fight the setup,
    // and with `preserveAudit` because a BACK-DATED `created_at` is exactly what
    // that flag exists to permit.
    //
    // [#15964] `preserveAudit` is REQUIRED here and is not decoration. The audit
    // binder's `beforeInsert` stamp used to be `record.created_at ?? now` — a
    // caller-supplied value won on EVERY insert, with no flag — which is the
    // hole a plain REST `POST` reached to forge the audit anchor. It is now the
    // same shape as `updated_at`, `preserveAudit ? (… ?? now) : now`, on the
    // maintainer ruling of 2026-09-06 (decision batch #54, option A). This
    // fixture is a LEGITIMATE back-dating consumer of the old behaviour — the
    // first one measured — so it moves to the explicit channel the same ruling
    // preserved rather than the accident it used to ride on.
    //
    // ⚠️ `isSystem` alone does NOT do this and never did: it exempts the engine's
    // readonly STRIP, not the audit binder's stamp, which is why this fixture
    // used to depend on the `??` rather than on its own elevation. Measured
    // both ways in `@objectstack/objectql`'s
    // `plugin-audit-created-at-create-side.test.ts`. `preserveAudit` is the flag
    // REST's `treatAsHistorical` import sets on the write context
    // (`packages/rest/src/import-runner.ts`), reaching this same hook.
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    for (let i = 0; i < N_LEADS; i++) {
      await ql.insert(
        'crm_lead',
        { name: `tz-lead-${i}`, status: 'new', created_at: BOUNDARY },
        { context: { isSystem: true, preserveAudit: true } },
      );
    }
    // Sanity: confirm created_at actually persisted as the boundary instant
    // (if a stamp hook overrode it the whole premise is void — fail loudly).
    const mine = (await ql.find('crm_lead', {
      where: { name: { $in: ['tz-lead-0', 'tz-lead-1', 'tz-lead-2'] } },
      context: { isSystem: true },
    })) as Array<Record<string, unknown>>;
    expect(mine).toHaveLength(N_LEADS);
    for (const r of mine) {
      expect(new Date(r.created_at as string).toISOString()).toBe(BOUNDARY);
    }

    token = await stack.signIn();
  }, 60_000);

  afterAll(async () => {
    await stack?.stop();
  });

  // Set the org-wide timezone via the real settings route (NO explicit per-query
  // tz), then bucket — exercising settings → REST exec-context → analytics.
  async function setOrgTz(tz: string): Promise<void> {
    const put = await stack.raw('/api/settings/localization', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ timezone: tz }),
    });
    expect(put.status).toBe(200);
  }

  async function bucketsForOrgTz(tz: string): Promise<Record<string, number>> {
    await setOrgTz(tz);
    const res = await stack.apiAs(token, 'POST', '/analytics/dataset/query', {
      dataset: leadByDay,
      selection: { dimensions: ['created'], measures: ['cnt'] },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows?: Array<{ created: string; cnt: number }> };
    const out: Record<string, number> = {};
    for (const row of body.rows ?? []) out[row.created] = row.cnt;
    return out;
  }

  it('buckets the boundary instant on the UTC calendar day with the correct count', async () => {
    const utc = await bucketsForOrgTz('UTC');
    // The 3 boundary leads land on 2024-03-01; cnt must be 3 (not 0 — the
    // count-all `*` in-memory bug), and not split across raw timestamps.
    expect(utc['2024-03-01']).toBe(N_LEADS);
    expect(utc['2024-02-29']).toBeUndefined();
  });

  it('shifts the bucket to the previous day under America/Los_Angeles', async () => {
    const la = await bucketsForOrgTz('America/Los_Angeles');
    // The regression: before #2018 this stayed on 2024-03-01 (tz dropped) or
    // returned cnt 0. The org timezone must move it to 2024-02-29.
    expect(la['2024-02-29']).toBe(N_LEADS);
    // 2024-03-01 now lies between the boundary leads and the seed's own, so it
    // comes back as an empty bucket (#26893): present, and no lead counted.
    expect(la['2024-03-01']).toBe(0);
  });

  // [#45463] A page chart over an object asks this door. One of the three records
  // was created on December 1 at 06:00 in Shanghai, which is November 30 in UTC.
  it('POST /data/:object/query cuts its date groups on the days its filter names', async () => {
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    for (const created_at of ['2023-11-30T22:00:00.000Z', '2023-12-10T04:00:00.000Z', '2023-12-20T04:00:00.000Z']) {
      await ql.insert(
        'crm_lead',
        { name: `month-end ${created_at}`, status: 'new', created_at },
        { context: { isSystem: true, preserveAudit: true } },
      );
    }
    const december = async (tz: string) => {
      await setOrgTz(tz);
      const res = await stack.apiAs(token, 'POST', '/data/crm_lead/query', {
        where: { created_at: { $gte: '2023-12-01', $lte: '2023-12-31' } },
        groupBy: [{ field: 'created_at', dateGranularity: 'month' }],
        aggregations: [{ function: 'count', alias: 'cnt' }],
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      return (body.data ?? body).records;
    };
    expect(await december('UTC')).toEqual([{ created_at: '2023-12', cnt: 2 }]);
    expect(await december('Asia/Shanghai')).toEqual([{ created_at: '2023-12', cnt: 3 }]);
  });
});
