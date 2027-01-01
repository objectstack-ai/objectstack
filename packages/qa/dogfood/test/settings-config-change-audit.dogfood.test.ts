// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#8145, from #7675] `PUT /api/settings/branding` must land on `sys_audit_log`
 * as a `config_change` row — the parent bug's reproduction, INVERTED.
 *
 * ## The reproduction this file owns
 *
 * #7675 step 2, verbatim: *"`PUT /api/settings/branding {"workspace_name":"X"}`
 * → 200, then filter `{"action":"config_change"}` → **total 0**; the event went
 * to `sys_setting_audit` with action `set` instead."* Every declared
 * `config_change` surface was therefore permanently empty — the enum member, the
 * shipped `config_changes` list view, and the console filter that offers the
 * value.
 *
 * The maintainer's 2026-08-12 ruling allowed a dual-write or a reroute and left
 * the choice to the implementation (以实现定契约). This lane chose **dual-write**,
 * so this file asserts BOTH halves of one settings write:
 *
 *   A. a `sys_audit_log` row with `action: 'config_change'` now exists — the
 *      inverted repro, red on `origin/main` at the very first assertion;
 *   B. the `sys_setting_audit` row is STILL written, unchanged — the half that
 *      would silently disappear under a reroute, and the one the platform QA
 *      checklist (`docs/qa/platform-checklist/areas/platform-core.json`) reads.
 *
 * ## Why it has to be here rather than in `service-settings`
 *
 * `sys_audit_log` is `@objectstack/plugin-audit`'s object, and service-settings
 * must not depend on that plugin — the write is best-effort precisely because
 * the plugin is OPTIONAL. So the package's own suite
 * (`packages/services/service-settings/src/config-change-audit.test.ts`) pins
 * the WIRING and the ROW SHAPE at the engine seam, and can see neither the real
 * object, nor its real `action` enum, nor the shipped list view. Only a booted
 * stack with plugin-audit installed can, and only through the real routes is
 * this the reported bug rather than a restatement of the fix. Neither file is
 * sufficient alone.
 *
 * Harness notes:
 *  - `bootStack` installs no audit plugin, so `AuditPlugin` is added here — the
 *    same reason `admin-identity-audit-trail.dogfood.test.ts` adds it.
 *  - The settings route and the audit insert are both awaited inside the
 *    request, but the row is written through a separate engine call, so reads
 *    poll rather than reading once (same shape as the sibling audit fixture).
 *  - NOT eligible for the shared showcase project: it writes org-wide settings.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { AuditPlugin } from '@objectstack/plugin-audit';

const SYSTEM_CTX = { isSystem: true };

async function findRows(ql: any, object: string, where: any, limit = 200): Promise<any[]> {
  const rows = await ql.find(object, { where, limit }, { context: SYSTEM_CTX });
  return Array.isArray(rows) ? rows : (rows?.records ?? []);
}

/** Poll until `predicate` holds over the rows, then return them. */
async function waitForRows(
  load: () => Promise<any[]>,
  predicate: (rows: any[]) => boolean,
  what: string,
): Promise<any[]> {
  let rows: any[] = [];
  for (let i = 0; i < 40; i++) {
    rows = await load();
    if (predicate(rows)) return rows;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${what} — last saw ${rows.length} row(s)`);
}

describe('#8145: a settings write reaches sys_audit_log as config_change', () => {
  let stack: VerifyStack;
  let ql: any;
  let token: string;
  const WORKSPACE_NAME = 'ObjectStack 8145';

  beforeAll(async () => {
    stack = await bootShowcase({ extraPlugins: [new AuditPlugin()] });
    token = await stack.signIn(); // the seeded dev admin (platform admin)
    ql = await stack.kernel.getServiceAsync<any>('objectql');

    // The parent's step 2, unchanged.
    const put = await stack.raw('/api/settings/branding', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ workspace_name: WORKSPACE_NAME }),
    });
    expect(put.status, await put.clone().text()).toBe(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  // ── A. The inverted reproduction ────────────────────────────────────────

  it('the `{"action":"config_change"}` filter returns the event (was total 0)', async () => {
    // Read it exactly as the bug report did: the real REST data route, the real
    // filter, as the real admin — not through the engine.
    const rows = await waitForRows(
      async () => {
        const res = await stack.apiAs(
          token,
          'GET',
          `/data/sys_audit_log?$filter=${encodeURIComponent(JSON.stringify({ action: 'config_change' }))}`,
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as any;
        return (body?.data ?? body?.records ?? []) as any[];
      },
      (r) => r.length >= 1,
      'expected at least one config_change row after PUT /api/settings/branding',
    );

    // `total 0` on `origin/main` — this is the assertion the card inverts.
    expect(rows.length).toBeGreaterThanOrEqual(1);

    const mine = rows.filter((r) => String(r.metadata ?? '').includes('"key":"workspace_name"'));
    expect(mine.length).toBeGreaterThanOrEqual(1);
    const row = mine[0];
    expect(row.action).toBe('config_change');
    expect(row.object_name).toBe('sys_setting');
    // The admin who made the call is attributed on both channels (ADR-0014 D2).
    expect(row.user_id).toBeTruthy();
    expect(row.actor).toBe(row.user_id);

    const meta = JSON.parse(String(row.metadata));
    expect(meta).toMatchObject({
      event: 'settings.set',
      namespace: 'branding',
      key: 'workspace_name',
      encrypted: false,
    });
    // [#30923] The after, readable — `workspace_name` is not secret-valued —
    // beside its digest (ADR-0007 § Audit & history).
    expect(JSON.parse(String(row.new_value))).toMatchObject({ value: WORKSPACE_NAME });
    expect(JSON.parse(String(row.new_value)).digest).toBeTruthy();
    // Generous timeout so a REGRESSION reports `waitForRows`'s own message
    // ("expected at least one config_change row…") rather than vitest's 5s
    // default cutting the poll short and reporting a timeout instead. Measured
    // on `origin/main`, where this case is red: with the default it failed as a
    // bare timeout, which names neither the object nor the filter.
  }, 30_000);

  it('[#30209] the config_change row names the settings row it changed, and the mirror\'s row about that row carries the value', async () => {
    const [change] = await waitForRows(
      async () =>
        (await findRows(ql, 'sys_audit_log', { action: 'config_change' })).filter((r) =>
          String(r.metadata ?? '').includes('"key":"workspace_name"'),
        ),
      (r) => r.length >= 1,
      'expected the config_change row for workspace_name',
    );
    const settingRows = await findRows(ql, String(change.object_name), { namespace: 'branding', key: 'workspace_name' });
    expect(settingRows).toHaveLength(1);
    // The pointer pair: object_name names the store, record_id the row in it.
    expect(change.record_id).toBe(String(settingRows[0].id));
    // The record page's same-record list keys on record_id: beside the
    // config_change row it finds the CRUD mirror's row about the same write.
    // [#30923] Both now carry the non-secret value: the config_change row
    // records it readable, as ADR-0007 § Audit & history decides.
    const mirror = (await findRows(ql, 'sys_audit_log', { record_id: change.record_id })).filter((r) =>
      ['create', 'update'].includes(String(r.action)),
    );
    expect(mirror.length).toBeGreaterThanOrEqual(1);
    expect(mirror.every((r) => r.object_name === change.object_name)).toBe(true);
    expect(mirror.some((r) => String(r.new_value ?? '').includes(WORKSPACE_NAME))).toBe(true);
    expect(JSON.parse(String(change.new_value)).value).toBe(WORKSPACE_NAME);
  }, 30_000);

  it('the shipped `config_changes` list view — its OWN declared filter — now matches', async () => {
    // The view's filter is read off the registered object rather than retyped,
    // so this cannot pass against a filter that agrees only with this test. It
    // is `action IN ['config_change','import']` today; whatever it becomes, the
    // question stays "does the shipped view return rows".
    const schema: any = ql.getSchema('sys_audit_log');
    const view = schema?.listViews?.config_changes;
    expect(view, 'the config_changes list view must still be declared').toBeTruthy();

    const clause = (view.filter ?? []).find((f: any) => f.field === 'action');
    expect(clause?.operator).toBe('in');
    expect(clause.value).toContain('config_change');

    const rows = await findRows(ql, 'sys_audit_log', { action: { $in: clause.value } });
    // Empty for the whole life of the enum member before this card.
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.some((r) => r.action === 'config_change')).toBe(true);
  });

  // ── B. Dual-write: the settings-specific ledger is untouched ─────────────

  it('`sys_setting_audit` still records the same write (dual-write, not reroute)', async () => {
    const rows = await waitForRows(
      () => findRows(ql, 'sys_setting_audit', { namespace: 'branding', key: 'workspace_name' }),
      (r) => r.length >= 1,
      'expected the pre-existing sys_setting_audit row to still be written',
    );

    // Asserted as a PRESENCE against real stored rows: a reroute would empty
    // this table, and an "unchanged" claim measured on a fixture that never
    // wrote here would pass emptily.
    const row = rows[0];
    expect(row.action).toBe('set');
    expect(row.source).toBe('api');
    expect(row.scope).toBeTruthy();
    expect(row.new_hash).toBeTruthy();

    // The two rows are complements, not copies: each carries what the other's
    // columns cannot hold.
    const ledger = await findRows(ql, 'sys_audit_log', { action: 'config_change' });
    expect(ledger.length).toBeGreaterThanOrEqual(1);
    expect(row.object_name).toBeUndefined();
    expect(ledger[0].new_hash).toBeUndefined();
  }, 30_000);

  it('the setting itself is readable back — the audit is a complement, not the write', async () => {
    // The settings routes are mounted at `/api/settings`, outside `/api/v1`.
    const res = await stack.raw('/api/settings/branding', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.values.workspace_name.value).toBe(WORKSPACE_NAME);
  });

  // ── C. Both ledgers name the request ─────────────────────────────────────

  it('[#46348] a change and a reset record the id of their request on both ledgers, the id the answer carries', async () => {
    const write = async (value: string | null, sent?: string): Promise<string> => {
      const res = await stack.raw('/api/settings/branding', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(sent ? { 'X-Request-Id': sent } : {}),
        },
        body: JSON.stringify({ workspace_name: value }),
      });
      expect(res.status, await res.clone().text()).toBe(200);
      return String(res.headers.get('x-request-id'));
    };

    const MINTED = /^req_[0-9a-f]{32}$/;
    const set = await write('Named by the caller', 'caller-46348-set');
    expect(set).toBe('caller-46348-set');
    const unsent = await write('Named by the server');
    const fits = await write('Sent 128 characters', 'a'.repeat(128));
    expect(fits).toBe('a'.repeat(128));
    // The audit row keeps a valid request id of up to 128 characters, or none.
    const unfit = [await write('Sent 129 characters', 'b'.repeat(129)), await write('Sent 200 characters', 'c'.repeat(200))];
    expect(unfit).toEqual(['b'.repeat(129), 'c'.repeat(200)]);
    const replaced = await write('Sent 201 characters', 'd'.repeat(201));
    for (const id of [unsent, replaced]) expect(id).toMatch(MINTED);
    const reset = await write(null, 'caller-46348-reset');

    const expected = [
      [set, 'set'], [unsent, 'set'], [fits, 'set'], [replaced, 'set'], [reset, 'reset'],
    ];
    await waitForRows(
      () => findRows(ql, 'sys_setting_audit', { request_id: reset }),
      (r) => r.length >= 1,
      'expected the reset to name its request in sys_setting_audit',
    );
    for (const [id, action] of expected) {
      const rows = await findRows(ql, 'sys_setting_audit', { request_id: id });
      expect(rows.map((r) => r.action), id).toEqual([action]);
    }
    // Every write has its row: the two that name no request are the two whose
    // id did not fit (the file's first write was given a minted one).
    const all = await findRows(ql, 'sys_setting_audit', { namespace: 'branding', key: 'workspace_name' });
    expect(all).toHaveLength(1 + expected.length + unfit.length);
    expect(all.filter((r) => r.request_id == null)).toHaveLength(unfit.length);
    const ledger = await waitForRows(
      () => findRows(ql, 'sys_audit_log', { action: 'config_change' }),
      (rows) => rows.some((r) => JSON.parse(String(r.metadata)).requestId === reset),
      'expected the reset to name its request in sys_audit_log',
    );
    for (const [id, action] of [...expected, ...unfit.map((id) => [id, 'set'])]) {
      const events = ledger.map((r) => JSON.parse(String(r.metadata))).filter((m) => m.requestId === id);
      expect(events.map((m) => m.event), id).toEqual([`settings.${action}`]);
    }
  }, 30_000);

  it('[#46348] the audit row keeps a valid request id of up to 128 characters, or none, whoever hands it over', async () => {
    const settings = await stack.kernel.getServiceAsync<any>('settings');
    const where = { namespace: 'branding', key: 'workspace_name' };
    const before = await findRows(ql, 'sys_setting_audit', where);
    const known = new Set(before.map((r) => r.id));
    const ctx = { userId: before[0].actor_id, tenantId: before[0].organization_id, permissions: ['setup.access', 'setup.write'] };
    for (const requestId of ['e'.repeat(129), 'bell\u0007', 42, { id: 'x' }, 'unchecked-but-valid']) {
      await settings.set('branding', 'workspace_name', `Sent ${typeof requestId} ${String(requestId).length}`, { ...ctx, requestId });
    }
    const added = (await findRows(ql, 'sys_setting_audit', where)).filter((r) => !known.has(r.id));
    expect(added).toHaveLength(5);
    expect(added.map((r) => r.request_id).filter((id) => id != null)).toEqual(['unchecked-but-valid']);
  }, 30_000);
});
