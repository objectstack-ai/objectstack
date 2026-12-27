// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { installAuditWriters } from './audit-writers.js';
// STATIC on purpose (#4186). These were `await import(...)` inside the first
// localized test's helper, so that one test paid the whole cold-start cost of
// resolving + transforming @objectstack/core and the translation bundle, while
// every later case ran warmed in ~1ms. That is a per-test timeout budget spent
// on module loading: it grew past the 20s override this file used to carry and
// failed the suite under parallel load. As module-level imports the same work
// happens during collection, which no single test's timeout is charged for.
// Do not make these lazy again.
import { createMemoryI18n } from '@objectstack/core';
import { AuditTranslations } from './translations/index.js';
import { summaryAsRead } from './__tests__/summary-as-read.js';

/**
 * Regression coverage for #1532 — on single-tenant stacks the
 * SchemaRegistry does NOT auto-inject `organization_id` into
 * `sys_audit_log` / `sys_activity`, so the audit writer must not emit that
 * column. Previously it stamped `organization_id` unconditionally, making
 * every audit INSERT fail with "table sys_audit_log has no column named
 * organization_id" (swallowed → audit logging silently non-functional).
 */

interface CapturedRow {
  object: string;
  row: Record<string, any>;
}

/**
 * Build a fake ObjectQL engine that records hook registrations and the rows
 * written through `api.sudo().object(name).create(row)`.
 *
 * @param schemas Map of object short-name → declared field set. Mirrors what
 *   `engine.getSchema(name)` returns after `applySystemFields` has (or has
 *   not) injected `organization_id`.
 */
function makeEngine(
  schemas: Record<string, string[] | Record<string, any>>,
  objectDefs: Record<string, any> = {},
) {
  const hooks = new Map<string, Array<(ctx: any) => any>>();
  const created: CapturedRow[] = [];

  const sudoApi = {
    object(name: string) {
      return {
        async create(row: Record<string, any>) {
          created.push({ object: name, row });
          return { id: 'generated-id', ...row };
        },
      };
    },
  };
  // `writeAudit` calls `ctx.api.sudo()` to get the object accessor above.
  const api = { sudo: () => sudoApi };

  const engine = {
    getSchema(name: string) {
      const fields = schemas[name];
      if (!fields) return undefined;
      const fieldMap = Array.isArray(fields)
        ? Object.fromEntries(fields.map((f) => [f, { type: 'text' }]))
        : fields;
      return { name, fields: fieldMap, ...(objectDefs[name] || {}) };
    },
    registerHook(event: string, fn: (ctx: any) => any) {
      const list = hooks.get(event) ?? [];
      list.push(fn);
      hooks.set(event, list);
    },
    unregisterHooksByPackage() {
      /* no-op */
    },
    logger: { warn() {} },
  };

  async function fire(event: string, ctx: any) {
    for (const fn of hooks.get(event) ?? []) {
      await fn({ ...ctx, event, api });
    }
  }

  return { engine, fire, created };
}

const SINGLE_TENANT = {
  // No `organization_id` — single-tenant stacks skip the auto-injection.
  sys_audit_log: ['id', 'action', 'user_id', 'actor', 'object_name', 'record_id', 'old_value', 'new_value', 'tenant_id'],
  sys_activity: ['id', 'type', 'timestamp', 'summary', 'actor_id', 'object_name', 'record_id', 'record_label', 'metadata'],
};

const MULTI_TENANT = {
  // [ADR-0131 D7] The ledger has no organization column on ANY posture
  // (`systemFields: { tenant: false }`): the organization a row is about is
  // its attribution field `tenant_id`. The activity stream keeps the column.
  sys_audit_log: SINGLE_TENANT.sys_audit_log,
  sys_activity: [...SINGLE_TENANT.sys_activity, 'organization_id'],
};

describe('audit writers — organization_id stamping (#1532)', () => {
  it('omits organization_id on single-tenant tables that lack the column', async () => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: {},
    });

    const audit = created.find((c) => c.object === 'sys_audit_log');
    const activity = created.find((c) => c.object === 'sys_activity');
    expect(audit).toBeDefined();
    expect(activity).toBeDefined();
    // The fix: no undeclared column is emitted, so the INSERT would succeed.
    expect('organization_id' in audit!.row).toBe(false);
    expect('organization_id' in activity!.row).toBe(false);
    // tenant_id is schema-declared and still written.
    expect('tenant_id' in audit!.row).toBe(true);
  });

  it('stamps the activity row\'s organization_id, and the ledger row\'s organization into tenant_id alone (ADR-0131 D7)', async () => {
    const { engine, fire, created } = makeEngine(MULTI_TENANT);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-9' },
      session: { organizationId: 'org-9', userId: 'user-1' },
    });

    const audit = created.find((c) => c.object === 'sys_audit_log');
    const activity = created.find((c) => c.object === 'sys_activity');
    expect(audit?.row.tenant_id).toBe('org-9');
    expect('organization_id' in audit!.row).toBe(false);
    expect(activity?.row.organization_id).toBe('org-9');
  });
});

describe('audit writers — actor attribution (ADR-0014 D2, cloud#340)', () => {
  it('records a real user id on actor + user_id', async () => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: { userId: 'user-7' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.user_id).toBe('user-7');
    expect(audit?.row.actor).toBe('user-7');
  });

  it('attributes a service-token write (no userId) via session.actor → actor, user_id stays null', async () => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    // The os-790m7q class: a service-token delete with no real user.
    await fire('afterDelete', {
      object: 'sys_environment',
      input: { id: 'os-790m7q' },
      previous: { id: 'os-790m7q', name: 'test' },
      result: { id: 'os-790m7q' },
      session: { actor: 'svc:cloud-control' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.action).toBe('delete');
    // user_id (sys_user lookup) stays null — a service principal isn't a user…
    expect(audit?.row.user_id).toBeNull();
    // …but the action is now ATTRIBUTABLE on actor.
    expect(audit?.row.actor).toBe('svc:cloud-control');
  });

  it('leaves actor null when neither a user nor a service principal is present', async () => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-2' },
      result: { id: 'lead-2', name: 'Beta' },
      session: {},
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.actor).toBeNull();
    expect(audit?.row.user_id).toBeNull();
  });

  /**
   * [#4586] The `sys_member` case the issue is about: better-auth authorizes
   * identity writes as the SYSTEM on purpose, so the session names no caller
   * and every grade change used to record as "system". The human arrives on
   * PROVENANCE instead — attribution, never authorization.
   */
  it('credits the attributed human when the write authorized as the system', async () => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'sys_member',
      input: { id: 'mem-1' },
      previous: { id: 'mem-1', role: 'member' },
      result: { id: 'mem-1', role: 'admin' },
      // Exactly the envelope `withSystemContext` produces for an
      // `organization/update-member-role` call.
      session: { isSystem: true },
      provenance: { attributedUserId: 'user-admin' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.action).toBe('update');
    // WHO changed the grade — a real sys_user id, so the lookup still joins
    // (ADR-0118 D1: an id or null, never a sentinel like 'system').
    expect(audit?.row.user_id).toBe('user-admin');
    expect(audit?.row.actor).toBe('user-admin');
  });

  it('a genuinely machine-originated write still records as the system (null)', async () => {
    // Boot sync / migration / the kernel:ready backfill: no scope, no actor.
    // Absence must stay absence — never upgraded into some ambient user.
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'sys_member',
      input: { id: 'mem-2' },
      result: { id: 'mem-2', role: 'member' },
      session: { isSystem: true },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.user_id).toBeNull();
    expect(audit?.row.actor).toBeNull();
  });

  it('a real caller outranks attribution — the session subject wins', async () => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-3' },
      result: { id: 'lead-3', name: 'Gamma' },
      session: { userId: 'user-7' },
      provenance: { attributedUserId: 'user-admin' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.user_id).toBe('user-7');
  });
});

describe('audit writers — operational plumbing is excluded (#5193, ADR-0057 D5)', () => {
  // The queue table as `DbQueueAdapter` writes it, alongside the two audit
  // sinks. Everything here goes through the SAME wildcard hooks a business
  // object does — `SKIP_OBJECTS` is the only thing standing between the queue
  // and the ledger (there is no "system context writes are not audited" rule).
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    sys_job_queue: ['id', 'queue', 'status', 'attempts', 'locked_by', 'locked_until', 'completed_at'],
    crm_lead: ['id', 'name'],
  };
  // Every write `service-queue` performs for ONE message, in order: publish,
  // lease (`pending→running`), terminal (`→completed`), and the #5192 reaper's
  // periodic DELETE of completed rows.
  const QUEUE_MESSAGE_LIFECYCLE: Array<[string, Record<string, any>]> = [
    [
      'afterInsert',
      {
        input: { id: 'msg-1' },
        result: { id: 'msg-1', queue: 'email_delivery', status: 'pending', attempts: 0 },
      },
    ],
    [
      'afterUpdate',
      {
        input: { id: 'msg-1', status: 'running' },
        previous: { id: 'msg-1', queue: 'email_delivery', status: 'pending', attempts: 0 },
        result: { id: 'msg-1', queue: 'email_delivery', status: 'running', attempts: 1, locked_by: 'worker-1' },
      },
    ],
    [
      'afterUpdate',
      {
        input: { id: 'msg-1', status: 'completed' },
        previous: { id: 'msg-1', queue: 'email_delivery', status: 'running', attempts: 1, locked_by: 'worker-1' },
        result: { id: 'msg-1', queue: 'email_delivery', status: 'completed', attempts: 1, completed_at: '2026-08-04T00:00:00.000Z' },
      },
    ],
    [
      'afterDelete',
      {
        input: { id: 'msg-1' },
        previous: { id: 'msg-1', queue: 'email_delivery', status: 'completed', attempts: 1 },
        result: { id: 'msg-1' },
      },
    ],
  ];

  it('writes NO audit/activity row for a full sys_job_queue message lifecycle', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    for (const [event, ctx] of QUEUE_MESSAGE_LIFECYCLE) {
      await fire(event, { object: 'sys_job_queue', session: { isSystem: true }, ...ctx });
    }

    // Not "fewer rows" — zero. One email used to cost ≥3 audit + ≥3 activity
    // rows here, and the reaper's sweep another delete row apiece (#5160).
    expect(created).toEqual([]);
  });

  it('pins sys_job_queue and sys_sync_run in the same exemption group as their siblings sys_job / sys_job_run', async () => {
    const SIBLINGS = ['sys_job', 'sys_job_run', 'sys_job_queue', 'sys_automation_run', 'sys_sync_run'];
    for (const object of SIBLINGS) {
      const { engine, fire, created } = makeEngine({ ...SCHEMA, [object]: ['id', 'status'] });
      installAuditWriters(engine as any, 'test.audit');
      await fire('afterInsert', {
        object,
        input: { id: 'row-1' },
        result: { id: 'row-1', status: 'pending' },
        session: { isSystem: true },
      });
      expect(created, `${object} must not reach the audit ledger`).toEqual([]);
    }
  });

  it('writes NO audit/activity row for the lifecycle sweeper\'s watermark, first insert or hourly update (ADR-0057 §3.3)', async () => {
    // `LifecycleService` inserts the `sys_lifecycle_state` row after its first
    // completed sweep and updates it after every one since. Audited, each
    // sweep fed the ledger a row the next sweep archives: cleanup re-feeding
    // the table it drains.
    const { engine, fire, created } = makeEngine({ ...SCHEMA, sys_lifecycle_state: ['id', 'last_swept_at'] });
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'sys_lifecycle_state',
      input: { id: 'lifecycle', last_swept_at: '2026-11-06T00:00:00.000Z' },
      result: { id: 'lifecycle', last_swept_at: '2026-11-06T00:00:00.000Z' },
      session: { isSystem: true },
    });
    await fire('afterUpdate', {
      object: 'sys_lifecycle_state',
      input: { id: 'lifecycle', last_swept_at: '2026-11-06T01:00:00.000Z' },
      previous: { id: 'lifecycle', last_swept_at: '2026-11-06T00:00:00.000Z' },
      result: { id: 'lifecycle', last_swept_at: '2026-11-06T01:00:00.000Z' },
      session: { isSystem: true },
    });
    expect(created).toEqual([]);
  });

  it('writes NO audit/activity row for the place a sharing rule\'s recompute keeps', async () => {
    const { engine, fire, created } = makeEngine({ ...SCHEMA, sys_sharing_rule_pass: ['id', 'rule', 'settled_through'] });
    installAuditWriters(engine as any, 'test.audit');
    const row = (settled_through: string | null) => ({ id: 'p1', rule: 'srule_1', settled_through });
    const at = { object: 'sys_sharing_rule_pass', session: { isSystem: true } };
    await fire('afterInsert', { ...at, input: row(null), result: row(null) });
    await fire('afterUpdate', { ...at, input: { settled_through: 'rec_1000' }, previous: row(null), result: row('rec_1000') });
    await fire('afterDelete', { ...at, input: { id: 'p1' }, previous: row('rec_1000'), result: { id: 'p1' } });
    expect(created).toEqual([]);
  });

  it("writes NO audit/activity row for a knowledge source's sync-state writes, while the same writes on a business object do (ADR-0161)", async () => {
    // The knowledge service's writes to one source's row, in order: the row
    // at boot, a build's start, its progress, its end, a counted failure, a
    // reconcile's clear, and the row's removal with its source.
    const row = (extra: Record<string, unknown>) => ({ id: 'kb', source: 'kb', failure_count: 0, ...extra });
    const lifecycle = (object: string): Array<[string, Record<string, any>]> => [
      ['afterInsert', { object, input: row({}), result: row({}) }],
      ['afterUpdate', { object, input: { build_status: 'running' }, previous: row({}), result: row({ build_status: 'running' }) }],
      ['afterUpdate', { object, input: { build_indexed: 40 }, previous: row({ build_status: 'running' }), result: row({ build_status: 'running', build_indexed: 40 }) }],
      ['afterUpdate', { object, input: { build_status: 'done' }, previous: row({ build_status: 'running' }), result: row({ build_status: 'done' }) }],
      ['afterUpdate', { object, input: { failure_count: 1 }, previous: row({ build_status: 'done' }), result: row({ build_status: 'done', failure_count: 1 }) }],
      ['afterUpdate', { object, input: { failure_count: 0 }, previous: row({ failure_count: 1 }), result: row({ failure_count: 0 }) }],
      ['afterDelete', { object, input: { id: 'kb' }, previous: row({}), result: { id: 'kb' } }],
    ];
    const COLUMNS = ['id', 'source', 'build_status', 'build_indexed', 'failure_count'];
    const { engine, fire, created } = makeEngine({ ...SCHEMA, sys_knowledge_sync_state: COLUMNS, crm_lead: COLUMNS });
    installAuditWriters(engine as any, 'test.audit');
    for (const [event, ctx] of lifecycle('sys_knowledge_sync_state')) await fire(event, { ...ctx, session: { isSystem: true } });
    expect(created).toEqual([]);

    // The control: the same seven writes on a business object are audited.
    for (const [event, ctx] of lifecycle('crm_lead')) await fire(event, { ...ctx, session: { isSystem: true } });
    expect(created.length).toBeGreaterThan(0);
  });

  it('pays no before-phase snapshot read — for the skipped object OR the business one (#6656)', async () => {
    // [#6656] This case used to assert the saving for `sys_job_queue` only,
    // with `crm_lead` as the CONTROL that still paid — because #5860 could
    // only narrow the scope of a read the plugin was still issuing. The read
    // itself is now retired for every object (the engine binds `previous`
    // before each `before*` dispatch), so the control's direction inverts: the
    // business object must pay nothing either.
    //
    // The case therefore still bites, and on a strictly larger surface —
    // restoring `captureBefore` turns it red on `crm_lead` where the old
    // version REQUIRED that read. What replaces the control is the two cases
    // above: `crm_lead` still reaches the ledger, so this zero is a read that
    // disappeared, not a hook that stopped running.
    const { engine, fire } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    const reads: string[] = [];
    const ql = {
      async findOne(object: string) {
        reads.push(object);
        return { id: 'msg-1' };
      },
    };

    await fire('beforeUpdate', { object: 'sys_job_queue', input: { id: 'msg-1', status: 'running' }, ql });
    await fire('beforeDelete', { object: 'sys_job_queue', input: { id: 'msg-1' }, ql });
    await fire('beforeUpdate', { object: 'crm_lead', input: { id: 'lead-1', name: 'Acme' }, ql });
    await fire('beforeDelete', { object: 'crm_lead', input: { id: 'lead-1' }, ql });
    expect(reads).toEqual([]);
  });

  it('still audits ordinary business writes (the skip stays narrow)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: { userId: 'user-1' },
    });
    expect(created.map((c) => c.object)).toEqual(['sys_audit_log', 'sys_activity']);
  });
});

describe('audit writers — chunked upload sessions are excluded (#5202, ADR-0057 D5)', () => {
  // The upload-session table as `StorageMetadataStore` writes it, plus
  // `sys_file` (its sibling, deliberately NOT exempted) and a business object.
  // Same wildcard hooks a business object goes through — `SKIP_OBJECTS` is the
  // only thing between an upload and the ledger.
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    sys_upload_session: ['id', 'file_id', 'status', 'uploaded_chunks', 'uploaded_size', 'parts', 'started_at', 'expires_at', 'updated_at'],
    sys_file: ['id', 'name', 'size', 'status'],
    crm_lead: ['id', 'name'],
  };

  /**
   * Every write `StorageMetadataStore` performs for ONE chunked upload of
   * `chunks` parts, in order: `createSession()` insert, one `updateSession()`
   * per chunk, the terminal `updateSession()`, and the row's removal.
   *
   * `updateSession()` writes the MERGED FULL record, so `parts` — the JSON blob
   * that grows by one entry per chunk — is in every single diff. The fixture
   * grows it for real rather than sending a placeholder, because the size of
   * those `old_value`/`new_value` payloads is half of what #5202 is about.
   */
  function uploadLifecycle(
    chunks: number,
    terminal: { status: string; via: 'afterUpdate' | 'afterDelete' },
  ): Array<[string, Record<string, any>]> {
    const partsAfter = (n: number) =>
      JSON.stringify(Array.from({ length: n }, (_, i) => ({ part: i + 1, etag: `etag-${i + 1}` })));
    const snapshot = (n: number, status: string) => ({
      id: 'ups-1',
      file_id: 'file-1',
      status,
      uploaded_chunks: n,
      uploaded_size: n * 5_242_880,
      parts: partsAfter(n),
      updated_at: `2026-08-04T00:00:${String(n).padStart(2, '0')}.000Z`,
    });

    const writes: Array<[string, Record<string, any>]> = [
      // createSession() — engine.insert with the full seeded record.
      ['afterInsert', { input: { id: 'ups-1' }, result: snapshot(0, 'in_progress') }],
    ];
    // updateSession() — ONE per chunk, each carrying the whole grown record.
    for (let n = 1; n <= chunks; n += 1) {
      writes.push([
        'afterUpdate',
        {
          input: snapshot(n, 'in_progress'),
          previous: snapshot(n - 1, 'in_progress'),
          result: snapshot(n, 'in_progress'),
        },
      ]);
    }
    // complete() / abort() — a final updateSession() flipping status…
    writes.push([
      'afterUpdate',
      {
        input: { id: 'ups-1', status: terminal.status },
        previous: snapshot(chunks, 'in_progress'),
        result: snapshot(chunks, terminal.status),
      },
    ]);
    // …then deleteSession(), or the ADR-0057 TTL/retention reaper.
    if (terminal.via === 'afterDelete') {
      writes.push([
        'afterDelete',
        { input: { id: 'ups-1' }, previous: snapshot(chunks, terminal.status), result: { id: 'ups-1' } },
      ]);
    }
    return writes;
  }

  it('writes NO audit/activity row for a completed 8-chunk upload (create → 8 × update → complete → delete)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    const writes = uploadLifecycle(8, { status: 'completed', via: 'afterDelete' });
    // Sanity-check the fixture itself: 1 insert + 8 chunk updates + 1 terminal
    // update + 1 delete. Without the exemption that is 2 × 11 = 22 ledger rows
    // for one file — the 2 × (1 + N) amplifier #5202 names.
    expect(writes).toHaveLength(11);

    for (const [event, ctx] of writes) {
      await fire(event, { object: 'sys_upload_session', session: { isSystem: true }, ...ctx });
    }

    // Not "fewer rows" — zero.
    expect(created).toEqual([]);
  });

  it('writes NO audit/activity row when the session is aborted and reaped instead', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    // Abandoned mid-upload: the terminal write is the TTL reaper's DELETE of a
    // row 1d past `expires_at`, not a user action.
    for (const [event, ctx] of uploadLifecycle(3, { status: 'expired', via: 'afterDelete' })) {
      await fire(event, { object: 'sys_upload_session', session: { isSystem: true }, ...ctx });
    }
    expect(created).toEqual([]);
  });

  it('does not re-read the growing session row before every chunk update', async () => {
    const { engine, fire } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    const reads: string[] = [];
    const ql = {
      async findOne(object: string) {
        reads.push(object);
        return { id: 'ups-1' };
      },
    };

    // `captureBefore` would otherwise snapshot the row — `parts` blob and all —
    // once per chunk, on top of the write the store is already doing.
    for (let n = 1; n <= 4; n += 1) {
      await fire('beforeUpdate', { object: 'sys_upload_session', input: { id: 'ups-1', uploaded_chunks: n }, ql });
    }
    await fire('beforeDelete', { object: 'sys_upload_session', input: { id: 'ups-1' }, ql });
    // [#6656] `crm_lead` was the control that still paid this read. The read is
    // retired for every object now, so it joins the assertion instead of
    // opposing it — see the twin case in the `sys_job_queue` group for why
    // that makes the pin stronger rather than weaker.
    await fire('beforeUpdate', { object: 'crm_lead', input: { id: 'lead-1', name: 'Acme' }, ql });
    expect(reads).toEqual([]);
  });

  it('still audits sys_file — mostly permanent business truth, deliberately NOT exempted', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    // `sys_file` also declares `lifecycle.class: 'transient'`, but only to reap
    // tombstones and unfinished uploads; the rows themselves are business truth
    // with compliance value. #5202 exempts the SESSION, never the FILE — if a
    // later "finish the sweep" change adds `sys_file` to `SKIP_OBJECTS`, this
    // is the test that says no.
    await fire('afterInsert', {
      object: 'sys_file',
      input: { id: 'file-1' },
      result: { id: 'file-1', name: 'contract.pdf', size: 41_943_040, status: 'ready' },
      session: { userId: 'user-1' },
    });
    expect(created.map((c) => c.object)).toEqual(['sys_audit_log', 'sys_activity']);
  });

  it('still audits ordinary business writes (the skip stays narrow)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: { userId: 'user-1' },
    });
    expect(created.map((c) => c.object)).toEqual(['sys_audit_log', 'sys_activity']);
  });
});

describe('audit writers — recycle-bin entries are excluded (ADR-0148 D4, ADR-0057 §3.3)', () => {
  // An entry as the engine writes it: `snapshot` holds every declared column of
  // the deleted rows, `internal: true` ones included. Nothing here may reach
  // the ledger through the generic writer.
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    sys_recycle_bin: ['id', 'object_name', 'record_id', 'record_count', 'snapshot', 'deleted_by', 'deleted_at', 'retention_days', 'purge_after', 'organization_id'],
    crm_lead: ['id', 'name'],
  };
  const entry = (deletedBy: string | null) => ({
    id: 'rb-1',
    object_name: 'crm_lead',
    record_id: 'lead-1',
    record_count: 1,
    snapshot: { rows: [{ object: 'crm_lead', id: 'lead-1', values: { id: 'lead-1', name: 'Acme', scoring_notes: 'internal only' } }], clearedReferences: [] },
    deleted_by: deletedBy,
    deleted_at: '2026-11-06T00:00:00.000Z',
    retention_days: 30,
    purge_after: '2026-12-06T00:00:00.000Z',
    organization_id: 'org-1',
  });

  it('writes NO audit/activity row for the lifecycle reap of an entry', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterDelete', {
      object: 'sys_recycle_bin',
      input: { id: 'rb-1' },
      previous: entry('user-1'),
      result: { id: 'rb-1' },
      session: { isSystem: true },
    });
    expect(created).toEqual([]);
  });

  it("writes NO audit/activity row when a user's delete clears an entry's deleted_by", async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'sys_recycle_bin',
      input: { id: 'rb-1', deleted_by: null },
      previous: entry('user-1'),
      result: entry(null),
      session: { userId: 'user-admin' },
    });
    expect(created).toEqual([]);
  });

  it('still audits the business delete the entry was taken for (the skip stays narrow)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterDelete', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      previous: { id: 'lead-1', name: 'Acme' },
      result: { id: 'lead-1' },
      session: { userId: 'user-1' },
    });
    expect(created.map((c) => c.object)).toEqual(['sys_audit_log', 'sys_activity']);
  });
});

describe('audit writers — declarative trackHistory activity (ADR-0052 §5b)', () => {
  // crm_opportunity with a tracked select field (Stage) carrying option labels.
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    crm_opportunity: {
      id: { type: 'text' },
      name: { type: 'text', label: 'Name' },
      // [#36290] Values are on unless turned off: this one is turned off.
      amount: { type: 'currency', label: 'Amount', fieldHistory: false },
      stage: {
        type: 'select',
        label: 'Stage',
        trackHistory: true,
        options: [
          { value: 'proposal', label: 'Proposal' },
          { value: 'closed_won', label: 'Closed Won' },
        ],
      },
    },
  };

  it('renders a tracked field change as "<label>: <old> → <new>" with option labels', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'crm_opportunity',
      input: { id: 'opp-1', stage: 'closed_won' },
      result: { id: 'opp-1', name: 'Acme Renewal', stage: 'closed_won' },
      previous: { id: 'opp-1', name: 'Acme Renewal', stage: 'proposal' },
      session: {},
    });

    const activity = created.find((c) => c.object === 'sys_activity');
    // Platform-generated, human-readable — no app code wrote this.
    expect(activity?.row.summary).toBe('Stage: Proposal → Closed Won');
  });

  it('falls back to the generic summary, naming the untracked field that changed', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'crm_opportunity',
      input: { id: 'opp-1', amount: 200 },
      result: { id: 'opp-1', name: 'Acme Renewal', amount: 200, stage: 'proposal' },
      previous: { id: 'opp-1', name: 'Acme Renewal', amount: 100, stage: 'proposal' },
      session: {},
    });

    const activity = created.find((c) => c.object === 'sys_activity');
    // The label, never the value: `amount` turns its values off (`fieldHistory: false`).
    expect(activity?.row.summary).toBe('Updated crm_opportunity "Acme Renewal": Amount');
  });
});

describe('[#36290] a changed field shows old → new unless the object or the field turns it off', () => {
  const DEAL_FIELDS: Record<string, any> = {
    id: { type: 'text' },
    name: { type: 'text', label: 'Name' },
    amount: { type: 'currency', label: 'Amount' },
    note: { type: 'textarea', label: 'Note' },
    quiet: { type: 'text', label: 'Quiet', fieldHistory: false },
    // What the field designer wrote on every save while the key meant nothing.
    designer_saved: { type: 'text', label: 'Designer Saved', trackHistory: false },
    api_token: { type: 'secret', label: 'API Token' },
    payload: { type: 'json', label: 'Payload' },
    payload_opted: { type: 'json', label: 'Payload Opted', trackHistory: true },
    payload_on: { type: 'json', label: 'Payload On', fieldHistory: true },
    insisted: { type: 'text', label: 'Insisted', fieldHistory: true },
  };
  const schemaWith = (summary: Record<string, any> = { type: 'text' }) => ({
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: {
      ...Object.fromEntries(SINGLE_TENANT.sys_activity.map((f) => [f, { type: 'text' }])),
      summary,
    },
    deal: DEAL_FIELDS,
  });

  async function updateDeal(
    previous: Record<string, any>,
    result: Record<string, any>,
    { objectDef = {}, summary }: { objectDef?: Record<string, any>; summary?: Record<string, any> } = {},
  ) {
    const { engine, fire, created } = makeEngine(schemaWith(summary), { deal: { label: 'Deal', ...objectDef } });
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'deal',
      input: { id: 'deal-1' },
      result: { id: 'deal-1', name: 'D-1', ...result },
      previous: { id: 'deal-1', name: 'D-1', ...previous },
      session: {},
    });
    const activity = created.find((c) => c.object === 'sys_activity');
    expect(activity).toBeDefined();
    return { summary: activity!.row.summary as string, metadata: JSON.parse(activity!.row.metadata) };
  }

  it('an object and a field that say nothing show the values', async () => {
    const { summary, metadata } = await updateDeal({ amount: 100 }, { amount: 200 });
    expect(summary).toBe('Amount: 100 → 200');
    expect(metadata.summary_message).toEqual({
      key: 'fieldChanges',
      object: 'deal',
      changes: [{ field: 'amount', from: { text: '100' }, to: { text: '200' } }],
    });
  });

  it('an object that sets enable.fieldHistory: false names the field, never its values', async () => {
    const { summary, metadata } = await updateDeal({ amount: 100 }, { amount: 200 }, { objectDef: { enable: { fieldHistory: false } } });
    expect(summary).toBe('Updated Deal "D-1": Amount');
    expect(metadata.summary_message.key).toBe('activityUpdatedFields');
  });

  it('enable.trackHistory: false alone no longer turns the values off', async () => {
    // A parsed body writes it on every object with an `enable` block.
    const { summary } = await updateDeal({ amount: 100 }, { amount: 200 }, { objectDef: { enable: { trackHistory: false } } });
    expect(summary).toBe('Amount: 100 → 200');
  });

  it('a field that sets trackHistory: false still shows its values: that false is not an off switch', async () => {
    const { summary } = await updateDeal({ designer_saved: 'd-before' }, { designer_saved: 'd-after' });
    expect(summary).toBe('Designer Saved: d-before → d-after');
  });

  it('enable.fieldHistory: false wins over a field that sets fieldHistory: true', async () => {
    const { summary } = await updateDeal({ insisted: 'i1' }, { insisted: 'i2' }, { objectDef: { enable: { fieldHistory: false } } });
    expect(summary).toBe('Updated Deal "D-1": Insisted');
  });

  it('a field that sets fieldHistory: false is named by label only, beside a field that shows its values', async () => {
    const quietOnly = await updateDeal({ quiet: 'q-before' }, { quiet: 'q-after' });
    expect(quietOnly.summary).toBe('Updated Deal "D-1": Quiet');
    expect(quietOnly.summary).not.toContain('q-after');
    const mixed = await updateDeal({ quiet: 'q-before', amount: 1 }, { quiet: 'q-after', amount: 2 });
    expect(mixed.summary).toBe('Amount: 1 → 2');
    expect(JSON.stringify(mixed.metadata.summary_message)).not.toContain('q-after');
  });

  it('a credential field is named by label only, never by its mask', async () => {
    const { summary, metadata } = await updateDeal({ api_token: 'tok-before' }, { api_token: 'tok-after' });
    expect(summary).toBe('Updated Deal "D-1": API Token');
    expect(JSON.stringify(metadata.summary_message)).not.toContain('•');
    expect(JSON.stringify({ summary, metadata })).not.toContain('tok-after');
  });

  it('a structured-JSON field shows values only when it opts in with trackHistory: true or fieldHistory: true', async () => {
    const plain = await updateDeal({ payload: { a: 1 } }, { payload: { a: 2 } });
    expect(plain.summary).toBe('Updated Deal "D-1": Payload');
    const opted = await updateDeal({ payload_opted: 'p1' }, { payload_opted: 'p2' });
    expect(opted.summary).toBe('Payload Opted: p1 → p2');
    const on = await updateDeal({ payload_on: 'p1' }, { payload_on: 'p2' });
    expect(on.summary).toBe('Payload On: p1 → p2');
  });

  it('a long value still fits a bounded summary column, and the code keeps a bounded copy of each side', async () => {
    const before = 'b'.repeat(3000);
    const after = 'a'.repeat(3000);
    const { summary, metadata } = await updateDeal({ note: before }, { note: after }, { summary: { type: 'text', maxLength: 500 } });
    expect(summary.length).toBeLessThanOrEqual(500);
    expect(summary.startsWith('Note: ')).toBe(true);
    const [change] = metadata.summary_message.changes;
    expect(change.field).toBe('note');
    expect(change.to.text.length).toBe(1000);
    expect(change.to.text.endsWith('…')).toBe(true);
  });

  it('many changes fit a bounded summary column by leaving trailing changes out of the stored sentence only', async () => {
    const fields = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, { type: 'text', label: `Field ${i}` }]));
    const { engine, fire, created } = makeEngine(
      { ...schemaWith({ type: 'text', maxLength: 500 }), many: { id: { type: 'text' }, name: { type: 'text' }, ...fields } },
      { many: { label: 'Many' } },
    );
    installAuditWriters(engine as any, 'test.audit');
    const prev = Object.fromEntries(Object.keys(fields).map((k) => [k, `old-value-of-${k}`]));
    const next = Object.fromEntries(Object.keys(fields).map((k) => [k, `new-value-of-${k}`]));
    await fire('afterUpdate', {
      object: 'many',
      input: { id: 'm-1' },
      result: { id: 'm-1', name: 'M', ...next },
      previous: { id: 'm-1', name: 'M', ...prev },
      session: {},
    });
    const row = created.find((c) => c.object === 'sys_activity')!.row;
    expect(row.summary.length).toBeLessThanOrEqual(500);
    expect(row.summary.endsWith('; …')).toBe(true);
    expect(JSON.parse(row.metadata).summary_message.changes).toHaveLength(30);
  });
});

describe('audit writers — the generic update summary names the changed fields (#25787)', () => {
  // A campaign whose roll-up counters a hook bumps once per enrolled member —
  // plain number fields, none `trackHistory`'d (the measured HotCRM shape).
  const CAMPAIGN_FIELDS: Record<string, any> = {
    id: { type: 'text' },
    name: { type: 'text', label: 'Name' },
    num_sent: { type: 'number', label: 'Number Sent' },
    num_responses: { type: 'number', label: 'Responses' },
    num_leads: { type: 'number', label: 'Leads' },
    budget_code: { type: 'text', label: 'Budget Code' },
    api_token: { type: 'secret', label: 'API Token' },
  };
  const schemaWith = (fields: Record<string, any>, summary: Record<string, any> = { type: 'text' }) => ({
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: {
      ...Object.fromEntries(SINGLE_TENANT.sys_activity.map((f) => [f, { type: 'text' }])),
      summary,
    },
    campaign: fields,
  });

  async function updateCampaign(
    schema: Record<string, any>,
    previous: Record<string, any>,
    result: Record<string, any>,
  ) {
    // [#36290] Values off for the object: this describe pins the label-only branch.
    const { engine, fire, created } = makeEngine(schema, { campaign: { label: 'Campaign', enable: { fieldHistory: false } } });
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'campaign',
      input: { id: 'cpg-1' },
      result: { id: 'cpg-1', name: 'CPG-0001', ...result },
      previous: { id: 'cpg-1', name: 'CPG-0001', ...previous },
      session: {},
    });
    const activity = created.find((c) => c.object === 'sys_activity');
    expect(activity).toBeDefined();
    return { summary: activity!.row.summary as string, metadata: JSON.parse(activity!.row.metadata) };
  }

  it('names every changed field, in declaration order, as a list', async () => {
    const { summary } = await updateCampaign(
      schemaWith(CAMPAIGN_FIELDS),
      { num_leads: 3, num_responses: 1, num_sent: 12 },
      { num_leads: 4, num_responses: 2, num_sent: 13 },
    );
    expect(summary).toBe('Updated Campaign "CPG-0001": Number Sent, Responses, and Leads');
  });

  it('never carries a value: neither an untracked one nor a credential', async () => {
    const { summary } = await updateCampaign(
      schemaWith(CAMPAIGN_FIELDS),
      { budget_code: 'BC-OLD-7731', api_token: 'tok-before-5512' },
      { budget_code: 'BC-NEW-9924', api_token: 'tok-after-8843' },
    );
    expect(summary).toBe('Updated Campaign "CPG-0001": Budget Code and API Token');
    for (const value of ['BC-OLD-7731', 'BC-NEW-9924', 'tok-before-5512', 'tok-after-8843']) {
      expect(summary).not.toContain(value);
    }
  });

  it('declares each named field as a summary source, so the read-side redaction drops the text for a reader not served one', async () => {
    const { metadata } = await updateCampaign(
      schemaWith(CAMPAIGN_FIELDS),
      { num_sent: 12, budget_code: 'A' },
      { num_sent: 13, budget_code: 'B' },
    );
    expect(metadata.text_sources.summary).toEqual(['name', 'num_sent', 'budget_code']);
    expect(metadata.text_sources.record_label).toEqual(['name']);
  });

  it('names at most five fields and counts the rest, and declares the counted ones too', async () => {
    const fields: Record<string, any> = { id: { type: 'text' }, name: { type: 'text', label: 'Name' } };
    const previous: Record<string, any> = {};
    const result: Record<string, any> = {};
    for (let i = 1; i <= 8; i += 1) {
      fields[`f${i}`] = { type: 'number', label: `Field ${i}` };
      previous[`f${i}`] = 0;
      result[`f${i}`] = 1;
    }
    const { summary, metadata } = await updateCampaign(schemaWith(fields), previous, result);
    expect(summary).toBe(
      'Updated Campaign "CPG-0001": Field 1, Field 2, Field 3, Field 4, Field 5, and 3 more',
    );
    expect(metadata.text_sources.summary).toEqual(['name', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']);
  });

  it('keeps a wide update of long labels inside the declared sys_activity.summary bound (500)', async () => {
    const fields: Record<string, any> = { id: { type: 'text' }, name: { type: 'text', label: 'Name' } };
    const previous: Record<string, any> = {};
    const result: Record<string, any> = {};
    for (let i = 1; i <= 40; i += 1) {
      fields[`f${i}`] = { type: 'number', label: `A Very Long Field Label Number ${i} `.repeat(4).trim() };
      previous[`f${i}`] = 0;
      result[`f${i}`] = 1;
    }
    const { summary } = await updateCampaign(
      schemaWith(fields, { type: 'text', maxLength: 500 }),
      previous,
      result,
    );
    expect(summary.length).toBeLessThanOrEqual(500);
    // Fewer than five names fit, and the rest is still counted, not dropped.
    expect(summary).toMatch(/^Updated Campaign "CPG-0001": A Very Long Field Label Number 1 /);
    expect(summary).toMatch(/, and 3[6-9] more$/);
  });

  it('falls back to the field-less frame when not even one name fits the bound', async () => {
    const { summary, metadata } = await updateCampaign(
      schemaWith({ ...CAMPAIGN_FIELDS, num_sent: { type: 'number', label: 'N'.repeat(60) } }, {
        type: 'text',
        maxLength: 40,
      }),
      { num_sent: 1 },
      { num_sent: 2 },
    );
    expect(summary).toBe('Updated Campaign "CPG-0001"');
    expect(metadata.text_sources.summary).toEqual(['name']);
  });
});

describe('audit writers — declarative milestones (ADR-0052 §5b.2)', () => {
  const FIELDS = {
    id: { type: 'text' },
    name: { type: 'text', label: 'Name' },
    stage: {
      type: 'select',
      label: 'Stage',
      trackHistory: true,
      options: [
        { value: 'negotiation', label: 'Negotiation' },
        { value: 'closed_won', label: 'Closed Won' },
      ],
    },
  };
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    crm_opportunity: FIELDS,
  };
  // Object-level milestone: when stage enters closed_won → "Deal won: {name}".
  const OBJECT_DEFS = {
    crm_opportunity: {
      activityMilestones: [
        { field: 'stage', value: 'closed_won', summary: 'Deal won: {name}', type: 'completed' },
      ],
    },
  };

  it('emits the interpolated milestone summary (precedence over field-change) on transition', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA, OBJECT_DEFS);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'crm_opportunity',
      input: { id: 'opp-1', stage: 'closed_won' },
      result: { id: 'opp-1', name: 'Acme Renewal', stage: 'closed_won' },
      previous: { id: 'opp-1', name: 'Acme Renewal', stage: 'negotiation' },
      session: {},
    });

    const activity = created.find((c) => c.object === 'sys_activity');
    // Milestone summary wins over the "Stage: Negotiation → Closed Won" diff.
    expect(activity?.row.summary).toBe('Deal won: Acme Renewal');
    expect(activity?.row.type).toBe('completed');
  });

  it('does not fire the milestone when the field does not transition into the value', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA, OBJECT_DEFS);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'crm_opportunity',
      input: { id: 'opp-1', stage: 'negotiation' },
      result: { id: 'opp-1', name: 'Acme Renewal', stage: 'negotiation' },
      previous: { id: 'opp-1', name: 'Acme Renewal', stage: 'proposal' },
      session: {},
    });

    const activity = created.find((c) => c.object === 'sys_activity');
    // Falls back to the field-change render (trackHistory), not the milestone.
    // `proposal` has no option entry here → raw value; `negotiation` → its label.
    expect(activity?.row.summary).toBe('Stage: proposal → Negotiation');
  });
});

describe('audit writers — enable.activities opt-out gate (#2707)', () => {
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    crm_lead: ['id', 'name'],
  };

  it('mirrors CRUD into sys_activity by default (absent enable block)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: {},
    });

    expect(created.some((c) => c.object === 'sys_audit_log')).toBe(true);
    expect(created.some((c) => c.object === 'sys_activity')).toBe(true);
  });

  it('skips ONLY the sys_activity mirror on explicit activities:false — audit row still written', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA, {
      crm_lead: { enable: { activities: false } },
    });
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: {},
    });

    // Compliance ledger is NOT gated by the capability flag…
    expect(created.some((c) => c.object === 'sys_audit_log')).toBe(true);
    // …but the timeline mirror is.
    expect(created.some((c) => c.object === 'sys_activity')).toBe(false);
  });
});

/**
 * [#22961, #23804 (ruling record 6212163130)] A user's own write to their own
 * per-user UI-state row writes neither the ledger row nor the activity row.
 * Every other writer keeps both rows.
 *
 * The rows below are the console's "recently visited" write as the real engine
 * hands it to this hook: the session subject is the owner, and both `result`
 * and the bound `previous` carry the full row with its `user_id`. The real
 * engine's own shapes are pinned in `audit-writers.own-ui-state.integration.test.ts`.
 */
describe('audit writers — a user\'s own per-user UI-state write is not recorded (#22961, #23804)', () => {
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    sys_user_preference: ['id', 'user_id', 'key', 'value'],
    crm_lead: ['id', 'name'],
  };
  const OWNER = 'u_alice';
  const PREF = { id: 'pref-1', user_id: OWNER, key: 'ui.recent', value: [] as unknown[] };
  const rowsOn = (created: CapturedRow[], table: string, object: string) =>
    created.filter((c) => c.object === table && c.row.object_name === object);

  const OWN_WRITES = [
    { event: 'afterInsert', action: 'create', ctx: { input: { id: PREF.id }, result: PREF } },
    {
      event: 'afterUpdate',
      action: 'update',
      ctx: { input: { id: PREF.id }, previous: PREF, result: { ...PREF, value: [{ id: 'acc-1' }] } },
    },
    { event: 'afterDelete', action: 'delete', ctx: { input: { id: PREF.id }, previous: PREF, result: { id: PREF.id } } },
  ] as const;

  for (const w of OWN_WRITES) {
    it(`the owner's own ${w.action} writes no sys_audit_log row and no sys_activity row`, async () => {
      const { engine, fire, created } = makeEngine(SCHEMA);
      installAuditWriters(engine as any, 'test.audit');

      await fire(w.event, { object: 'sys_user_preference', ...w.ctx, session: { userId: OWNER } });

      expect(created.filter((c) => c.object === 'sys_audit_log')).toHaveLength(0);
      expect(created.filter((c) => c.object === 'sys_activity')).toHaveLength(0);
    });
  }

  it('CONTROL: the same user\'s write to an ordinary audited object keeps its activity row', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      previous: { id: 'lead-1', name: 'Acme' },
      result: { id: 'lead-1', name: 'Acme Corp' },
      session: { userId: OWNER },
    });

    expect(rowsOn(created, 'sys_audit_log', 'crm_lead')).toHaveLength(1);
    const activity = rowsOn(created, 'sys_activity', 'crm_lead');
    expect(activity).toHaveLength(1);
    expect(activity[0].row.actor_id).toBe(OWNER);
  });

  const OTHER_WRITERS = [
    // An organization admin editing the row from Setup's User Preferences grid.
    { who: 'a write by another user (an admin)', session: { userId: 'u_admin' }, previous: PREF, result: PREF, actor: 'u_admin' },
    // A system or service write: no acting user at all.
    { who: 'a system write with no user', session: { isSystem: true }, previous: PREF, result: PREF, actor: null },
    // The owner moving the row to someone else: not purely their own row.
    {
      who: 'the owner moving the row to another user',
      session: { userId: OWNER },
      previous: PREF,
      result: { ...PREF, user_id: 'u_bob' },
      actor: OWNER,
    },
  ] as const;

  for (const w of OTHER_WRITERS) {
    it(`CONTROL: on a user's preference row, ${w.who} keeps its ledger row and its activity row`, async () => {
      const { engine, fire, created } = makeEngine(SCHEMA);
      installAuditWriters(engine as any, 'test.audit');

      await fire('afterUpdate', {
        object: 'sys_user_preference',
        input: { id: PREF.id },
        previous: w.previous,
        result: { ...w.result, value: [{ id: 'acc-2' }] },
        session: w.session,
      });

      expect(rowsOn(created, 'sys_audit_log', 'sys_user_preference')).toHaveLength(1);
      const activity = rowsOn(created, 'sys_activity', 'sys_user_preference');
      expect(activity).toHaveLength(1);
      expect(activity[0].row.actor_id).toBe(w.actor);
    });
  }
});

describe('audit writers — enable.feeds server-side enforcement (#2707)', () => {
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    crm_lead: ['id', 'name'],
  };

  const commentInsert = (threadId?: unknown) => ({
    object: 'sys_comment',
    input: { data: { thread_id: threadId, body: 'hello' } },
    session: {},
  });

  it('rejects sys_comment creation targeting an object with explicit feeds:false (403 FEEDS_DISABLED)', async () => {
    const { engine, fire } = makeEngine(SCHEMA, {
      crm_lead: { enable: { feeds: false } },
    });
    installAuditWriters(engine as any, 'test.audit');

    await expect(fire('beforeInsert', commentInsert('crm_lead:rec-1'))).rejects.toMatchObject({
      code: 'FEEDS_DISABLED',
      status: 403,
      object: 'crm_lead',
    });
  });

  it('allows comments when feeds is absent (opt-out default) or explicitly true', async () => {
    const absent = makeEngine(SCHEMA);
    installAuditWriters(absent.engine as any, 'test.audit');
    await expect(absent.fire('beforeInsert', commentInsert('crm_lead:rec-1'))).resolves.toBeUndefined();

    const explicit = makeEngine(SCHEMA, { crm_lead: { enable: { feeds: true } } });
    installAuditWriters(explicit.engine as any, 'test.audit');
    await expect(explicit.fire('beforeInsert', commentInsert('crm_lead:rec-1'))).resolves.toBeUndefined();
  });

  it('[#46129] a comment on an attachment asks the object of the record the file is on', async () => {
    const attachments: Record<string, unknown> = {
      a1: { parent_object: 'crm_lead', parent_id: 'rec-1' },
      a2: { parent_object: 'crm_deal', parent_id: 'rec-2' },
    };
    const { engine, fire } = makeEngine(SCHEMA, { crm_lead: { enable: { feeds: false } } });
    (engine as any).findOne = async (_object: string, options: any) => attachments[options.where.id] ?? null;
    installAuditWriters(engine as any, 'test.audit');

    await expect(fire('beforeInsert', commentInsert('sys_attachment:a1'))).rejects.toMatchObject({
      code: 'FEEDS_DISABLED',
      status: 403,
      object: 'crm_lead',
    });
    await expect(fire('beforeInsert', commentInsert('sys_attachment:a2'))).resolves.toBeUndefined();
    await expect(fire('beforeInsert', commentInsert('sys_attachment:gone'))).resolves.toBeUndefined();
  });

  it('lets unconventional/missing thread_id through (capability gate, not access control)', async () => {
    const { engine, fire } = makeEngine(SCHEMA, {
      crm_lead: { enable: { feeds: false } },
    });
    installAuditWriters(engine as any, 'test.audit');

    await expect(fire('beforeInsert', commentInsert(undefined))).resolves.toBeUndefined();
    await expect(fire('beforeInsert', commentInsert('free-form-thread'))).resolves.toBeUndefined();
    // Unknown target object → no def → allowed.
    await expect(fire('beforeInsert', commentInsert('ghost_object:rec-9'))).resolves.toBeUndefined();
  });
});

describe('audit writers — enable.files server-side enforcement (#2727)', () => {
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    crm_lead: ['id', 'name'],
  };

  const attachmentInsert = (parentObject?: unknown) => ({
    object: 'sys_attachment',
    input: { data: { parent_object: parentObject, parent_id: 'rec-1', file_id: 'file-1' } },
    session: {},
  });

  it('allows sys_attachment creation when the parent object declares files: true', async () => {
    const { engine, fire } = makeEngine(SCHEMA, {
      crm_lead: { enable: { files: true } },
    });
    installAuditWriters(engine as any, 'test.audit');

    await expect(fire('beforeInsert', attachmentInsert('crm_lead'))).resolves.toBeUndefined();
  });

  it('rejects when the flag is absent — opt-in means explicit (403 FILES_DISABLED)', async () => {
    const noBlock = makeEngine(SCHEMA);
    installAuditWriters(noBlock.engine as any, 'test.audit');
    await expect(noBlock.fire('beforeInsert', attachmentInsert('crm_lead'))).rejects.toMatchObject({
      code: 'FILES_DISABLED',
      status: 403,
      object: 'crm_lead',
    });

    const explicitFalse = makeEngine(SCHEMA, { crm_lead: { enable: { files: false } } });
    installAuditWriters(explicitFalse.engine as any, 'test.audit');
    await expect(explicitFalse.fire('beforeInsert', attachmentInsert('crm_lead'))).rejects.toMatchObject({
      code: 'FILES_DISABLED',
    });
  });

  it('rejects an unknown parent object (fail-closed, unlike the opt-out feeds gate)', async () => {
    const { engine, fire } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await expect(fire('beforeInsert', attachmentInsert('ghost_object'))).rejects.toMatchObject({
      code: 'FILES_DISABLED',
      object: 'ghost_object',
    });
  });

  it('leaves a missing parent_object to schema validation (no gate error)', async () => {
    const { engine, fire } = makeEngine(SCHEMA, { crm_lead: { enable: { files: false } } });
    installAuditWriters(engine as any, 'test.audit');
    await expect(fire('beforeInsert', attachmentInsert(undefined))).resolves.toBeUndefined();
  });
});

describe('audit writers — update diff hygiene (objectui detail-history report)', () => {
  // gantt_plan-shaped object: a formula helper alongside real fields. The diff
  // must not record a computed field as a change, whichever way the two sides
  // disagree. The contexts below keep the ORIGINAL asymmetry (`before` from the
  // query path carries the formula, `after` does not) because that is the shape
  // the objectui History tab reported — #5504 later made the real write path
  // hydrate `after` as well, and the exclusion is keyed on the field TYPE, so it
  // holds in both worlds.
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    gantt_plan: {
      id: { type: 'text' },
      name: { type: 'text', label: 'Name' },
      plan_start: { type: 'datetime', label: 'Plan Start' },
      deps_rendered: { type: 'formula', label: 'Deps (rendered)' },
    },
  };

  it('excludes computed (formula) fields from the update diff', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'gantt_plan',
      input: { id: 'p-1', plan_start: '2026-08-04T12:00:00.000Z' },
      // before: query-path snapshot carries the computed formula value…
      previous: { id: 'p-1', name: 'Plan C', plan_start: '2026-07-26T00:00:00.000Z', deps_rendered: ['LnLJIsTwXbv1E2gF'] },
      // …after: raw write result does not.
      result: { id: 'p-1', name: 'Plan C', plan_start: '2026-08-04T12:00:00.000Z' },
      session: { userId: 'user-1' },
    });

    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit).toBeDefined();
    const oldValue = JSON.parse(audit!.row.old_value);
    const newValue = JSON.parse(audit!.row.new_value);
    expect(newValue).toEqual({ plan_start: '2026-08-04T12:00:00.000Z' });
    expect(oldValue).toEqual({ plan_start: '2026-07-26T00:00:00.000Z' });
    expect('deps_rendered' in oldValue).toBe(false);
    expect('deps_rendered' in newValue).toBe(false);
  });

  it('writes NO audit row when only computed fields differ', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'gantt_plan',
      input: { id: 'p-1' },
      previous: { id: 'p-1', name: 'Plan C', deps_rendered: ['LnLJIsTwXbv1E2gF'] },
      result: { id: 'p-1', name: 'Plan C' },
      session: { userId: 'user-1' },
    });

    expect(created.find((c) => c.object === 'sys_audit_log')).toBeUndefined();
    expect(created.find((c) => c.object === 'sys_activity')).toBeUndefined();
  });

  it('treats an absent key (undefined) and an explicit null as equal — no noise row', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'gantt_plan',
      input: { id: 'p-1', plan_start: null },
      // `plan_start` key absent before, explicit null after: not a change.
      previous: { id: 'p-1', name: 'Plan C' },
      result: { id: 'p-1', name: 'Plan C', plan_start: null },
      session: { userId: 'user-1' },
    });

    expect(created.find((c) => c.object === 'sys_audit_log')).toBeUndefined();
  });

  it('still records a real transition to null (value cleared)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'gantt_plan',
      input: { id: 'p-1', plan_start: null },
      previous: { id: 'p-1', name: 'Plan C', plan_start: '2026-07-26T00:00:00.000Z' },
      result: { id: 'p-1', name: 'Plan C', plan_start: null },
      session: { userId: 'user-1' },
    });

    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(JSON.parse(audit!.row.old_value)).toEqual({ plan_start: '2026-07-26T00:00:00.000Z' });
    expect(JSON.parse(audit!.row.new_value)).toEqual({ plan_start: null });
  });
});

// No timeout override: the cold-start cost that used to need one moved to this
// file's static imports (#4186). Every case here runs in ~1ms, so the default
// timeout is the honest bound — a case that exceeds it is a real hang.
describe('audit writers — localized activity summaries (framework#3039)', () => {
  // Real memory i18n (what the kernel registers as the 'i18n' fallback) loaded
  // with this plugin's shipped bundle plus an app-contributed object label —
  // exercises the actual key shapes (`messages.activityCreated`,
  // `objects.{name}.label`) end to end.
  function makeI18n() {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(AuditTranslations)) {
      i18n.loadTranslations(locale, data as Record<string, any>);
    }
    i18n.loadTranslations('zh-CN', {
      objects: { person_qualification: { label: '人员资质' } },
    });
    return i18n;
  }

  // [#21878] The object the records below belong to is DECLARED, titled by
  // `name`: the label is read from the object's ADR-0079 title field, and a
  // real engine writes only objects its registry holds.
  const WITH_QUALIFICATION = { ...SINGLE_TENANT, person_qualification: ['id', 'name'] };

  function setup(
    locale: string | undefined,
    i18n?: { t: Function },
    objectDefs: Record<string, any> = {},
    schemas: Record<string, string[] | Record<string, any>> = WITH_QUALIFICATION,
  ) {
    const { engine, fire, created } = makeEngine(schemas, objectDefs);
    let localeCalls = 0;
    installAuditWriters(engine as any, 'test.audit', {
      getI18n: () => i18n as any,
      getLocale: async () => {
        localeCalls += 1;
        return locale;
      },
    });
    return { engine, fire, created, localeCalls: () => localeCalls };
  }

  const insertCtx = (object = 'person_qualification') => ({
    object,
    input: { id: 'q-1' },
    result: { id: 'q-1', name: 'OC-00001' },
    session: { organizationId: 'org-1', userId: 'user-1' },
  });

  // [#26167] A summary is STORED in English (the authored labels in the English
  // catalog) beside its code, and composed in each READER's language on the
  // read side; `summaryIn` applies that read side's overlay to a written row.
  const activityRows = (created: CapturedRow[]) => created.filter((c) => c.object === 'sys_activity').map((c) => c.row);
  const summaryIn = (row: Record<string, any> | undefined, locale: string, i18n: unknown, engine: unknown) =>
    summaryAsRead(row, i18n, locale, engine as any);

  it('stores the English sentence; a zh-CN reader is served verb + object label in zh-CN', async () => {
    const i18n = makeI18n();
    const { engine, fire, created } = setup('zh-CN', i18n);

    await fire('afterInsert', insertCtx());
    await fire('afterDelete', { ...insertCtx(), result: null, previous: { id: 'q-1', name: 'OC-00001' } });

    const rows = activityRows(created);
    expect(rows.map((r) => r.summary)).toEqual([
      'Created person_qualification "OC-00001"',
      'Deleted person_qualification "OC-00001"',
    ]);
    expect(rows.map((r) => summaryIn(r, 'zh-CN', i18n, engine))).toEqual([
      '创建了 人员资质 "OC-00001"',
      '删除了 人员资质 "OC-00001"',
    ]);
  });

  it('localizes the generic update fallback for the reader', async () => {
    const i18n = makeI18n();
    const { engine, fire, created } = setup('zh-CN', i18n);
    await fire('afterUpdate', {
      ...insertCtx(),
      previous: { id: 'q-1', name: 'OC-00001', status: 'draft' },
      result: { id: 'q-1', name: 'OC-00001', status: 'active' },
    });
    const [activity] = activityRows(created);
    // [#25787] `status` is undeclared here, so it is named by its key; the
    // list and its frame are both the reader's bundle's.
    expect(activity.summary).toBe('Updated person_qualification "OC-00001": status');
    expect(summaryIn(activity, 'zh-CN', i18n, engine)).toBe('更新了 人员资质 "OC-00001"：status');
  });

  it('keeps a locale\'s field-less frame when its bundle has no named-field frame', async () => {
    // An app-shipped locale that predates `activityUpdatedFields` gets its own
    // localized sentence, never an English one with its field names.
    const i18n = createMemoryI18n();
    i18n.loadTranslations('fr-FR', {
      objects: { person_qualification: { label: 'Qualification' } },
      messages: { activityUpdated: 'A mis à jour {{object}} « {{label}} »' },
    });
    const { engine, fire, created } = setup('fr-FR', i18n);
    await fire('afterUpdate', {
      ...insertCtx(),
      previous: { id: 'q-1', name: 'OC-00001', status: 'draft' },
      result: { id: 'q-1', name: 'OC-00001', status: 'active' },
    });
    const [activity] = activityRows(created);
    expect(summaryIn(activity, 'fr-FR', i18n, engine)).toBe('A mis à jour Qualification « OC-00001 »');
  });

  it('localizes the named-field list and its "more" item for the reader (zh-CN)', async () => {
    const fields: Record<string, any> = { id: { type: 'text' }, name: { type: 'text' } };
    const previous: Record<string, any> = { id: 'q-1', name: 'OC-00001' };
    const result: Record<string, any> = { id: 'q-1', name: 'OC-00001' };
    for (let i = 1; i <= 7; i += 1) {
      fields[`f${i}`] = { type: 'number', label: `F${i}` };
      previous[`f${i}`] = 0;
      result[`f${i}`] = 1;
    }
    const i18n = makeI18n();
    // [#36290] Values off for the object, so the named-field list is what is written.
    const { engine, fire, created } = setup(
      'zh-CN', i18n, { person_qualification: { enable: { fieldHistory: false } } }, { ...SINGLE_TENANT, person_qualification: fields },
    );
    await fire('afterUpdate', { ...insertCtx(), previous, result });
    const [activity] = activityRows(created);
    expect(activity.summary).toBe('Updated person_qualification "OC-00001": F1, F2, F3, F4, F5, and 2 more');
    expect(summaryIn(activity, 'zh-CN', i18n, engine)).toBe(
      '更新了 人员资质 "OC-00001"：F1、F2、F3、F4、F5和另外 2 个字段',
    );
  });

  it('falls back to the object def label, then English, when a translation misses', async () => {
    // The reader's locale resolves but the object has no zh-CN label entry →
    // the verb is localized, the label falls back to the authored def label.
    const i18n = makeI18n();
    const { engine, fire, created } = setup(
      'zh-CN',
      i18n,
      { crm_lead: { label: 'Lead' } },
      { ...SINGLE_TENANT, crm_lead: ['id', 'name'] },
    );
    await fire('afterInsert', { ...insertCtx('crm_lead'), result: { id: 'q-1', name: 'Acme' } });
    const [activity] = activityRows(created);
    expect(activity.summary).toBe('Created Lead "Acme"');
    expect(summaryIn(activity, 'zh-CN', i18n, engine)).toBe('创建了 Lead "Acme"');
  });

  it('keeps English summaries when no i18n service is resolvable', async () => {
    const { fire, created } = setup('zh-CN', undefined);
    await fire('afterInsert', insertCtx());
    expect(created.find((c) => c.object === 'sys_activity')!.row.summary).toBe(
      'Created person_qualification "OC-00001"',
    );
  });

  it('keeps English summaries without a locale resolver (status quo)', async () => {
    const { engine, fire, created } = makeEngine(WITH_QUALIFICATION);
    installAuditWriters(engine as any, 'test.audit', { getI18n: () => undefined });
    await fire('afterInsert', insertCtx());
    expect(created.find((c) => c.object === 'sys_activity')!.row.summary).toBe(
      'Created person_qualification "OC-00001"',
    );
  });

  it('[#26167] an audited write asks for no locale at all (hot-path guard)', async () => {
    const { fire, localeCalls } = setup('zh-CN', makeI18n());
    await fire('afterInsert', insertCtx());
    await fire('afterInsert', { ...insertCtx(), result: { id: 'q-2', name: 'OC-00002' } });
    expect(localeCalls()).toBe(0);
  });

  // The held write locale now localizes only the @mention notification title
  // ([#26167]: a summary asks for none), so its memo and its #24235 retirement
  // are pinned on that title.
  const mentionCtx = (id: string, organizationId = 'org-1') => ({
    object: 'sys_comment',
    input: {},
    result: {
      id,
      thread_id: 'crm_lead:l-1',
      author_id: 'user-1',
      author_name: 'Alice',
      body: 'hello',
      mentions: '["user-2"]',
    },
    session: { organizationId, userId: 'user-1' },
  });
  function setupMentions(getLocale: () => Promise<string | undefined>) {
    const { engine, fire } = makeEngine(WITH_QUALIFICATION);
    const titles: string[] = [];
    installAuditWriters(engine as any, 'test.audit', {
      getI18n: () => makeI18n() as any,
      getLocale,
      getMessaging: () => ({
        emit: async (e: any) => {
          if ((e.topic === 'collab.mention' && !e.channels)) titles.push(e.payload.title);
          return {};
        },
      }),
      admitMentionRecipients: async ({ mentions }) => [...mentions],
    });
    return { fire, titles };
  }

  it('memoizes the locale lookup per tenant/user scope (hot-path guard)', async () => {
    let calls = 0;
    const { fire, titles } = setupMentions(async () => {
      calls += 1;
      return 'zh-CN';
    });
    await fire('afterInsert', mentionCtx('c-1'));
    await fire('afterInsert', mentionCtx('c-2'));
    expect(titles).toEqual(['Alice 提到了你', 'Alice 提到了你']);
    expect(calls).toBe(1);
  });

  // [#24235] The held locale is retired by a write to either settings store;
  // the real-engine pin is `audit-write-locale-settings-seam.integration.test.ts`.
  // These two hold what it cannot reach: the global rung's own store, and a
  // write landing while a lookup is still in flight.
  const settingsWrite = (object: string) => ({
    object,
    input: {},
    result: { id: 's-1', namespace: 'localization', key: 'locale' },
    previous: { id: 's-1', namespace: 'localization', key: 'locale' },
    session: {},
  });

  it('[#24235] a write to either settings store retires the held locale; without one it is held', async () => {
    for (const store of [undefined, 'sys_setting', 'sys_platform_setting']) {
      let locale: string | undefined;
      const { fire, titles } = setupMentions(async () => locale);
      await fire('afterInsert', mentionCtx('c-1'));
      locale = 'zh-CN';
      if (store) await fire('afterUpdate', settingsWrite(store));
      await fire('afterInsert', mentionCtx('c-2'));
      expect(titles[0], String(store)).toBe('Alice mentioned you');
      // The control (`undefined`: no settings write) still answers from the held locale.
      expect(titles[1], String(store)).toBe(store ? 'Alice 提到了你' : 'Alice mentioned you');
    }
  });

  it('[#24235] a settings write landing while the lookup is in flight leaves the pre-write answer unheld', async () => {
    let entered!: () => void;
    const lookupStarted = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const { fire, titles } = setupMentions(async () => {
      calls += 1;
      if (calls === 1) {
        entered();
        await inFlight; // read before the write below, answered after it
        return undefined;
      }
      return 'zh-CN';
    });
    const first = fire('afterInsert', mentionCtx('c-1'));
    await lookupStarted;
    await fire('afterUpdate', settingsWrite('sys_setting'));
    release();
    await first;
    await fire('afterInsert', mentionCtx('c-2'));
    expect(titles).toEqual(['Alice mentioned you', 'Alice 提到了你']);
  });

  // Collaboration notification titles (assignment / @mention) are localized to
  // the RECIPIENT's locale with the same key shapes, and fall back to the
  // authored object label (not the API name) in English.
  function setupWithMessaging(
    locale: string | undefined,
    i18n: { t: Function } | undefined,
    objectDefs: Record<string, any> = {},
    schemas: Record<string, string[] | Record<string, any>> = SINGLE_TENANT,
  ) {
    const { engine, fire } = makeEngine(schemas, objectDefs);
    const emits: any[] = [];
    installAuditWriters(engine as any, 'test.audit', {
      getI18n: () => i18n as any,
      getLocale: async () => locale,
      getMessaging: () => ({
        emit: async (e: any) => {
          emits.push(e);
          return {};
        },
      }),
      // Recipient admission is pinned in `mention-recipient-gate.integration.test.ts`.
      admitMentionRecipients: async ({ mentions }) => [...mentions],
    });
    return { fire, emits };
  }

  it('localizes the @mention notification title to the recipient locale', async () => {
    const { fire, emits } = setupWithMessaging('zh-CN', makeI18n());
    await fire('afterInsert', {
      object: 'sys_comment',
      input: {},
      result: {
        id: 'c-1',
        thread_id: 'crm_lead:l-1',
        author_id: 'user-1',
        author_name: 'Alice',
        body: 'hello',
        mentions: '["user-2"]',
      },
      session: { organizationId: 'org-1', userId: 'user-1' },
    });
    const mention = emits.find((e) => (e.topic === 'collab.mention' && !e.channels));
    expect(mention).toBeDefined();
    expect(mention.audience).toEqual(['user-2']);
    expect(mention.payload.title).toBe('Alice 提到了你');
  });

  // framework#3403 — the kernel no longer emits assignment notifications from
  // owner/assignee field changes (that policy moved to user-space automation
  // flows). Setting owner_id must NOT produce a `collab.assignment` emit.
  it('does NOT emit an assignment notification when an owner field is set (framework#3403)', async () => {
    const { fire, emits } = setupWithMessaging(
      undefined,
      undefined,
      { crm_lead: { label: 'Lead' } },
      { ...SINGLE_TENANT, crm_lead: ['id', 'name', 'owner_id'] },
    );
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'l-1' },
      result: { id: 'l-1', name: 'Acme', owner_id: 'user-2' },
      session: { organizationId: 'org-1', userId: 'user-1' },
    });
    expect(emits.find((e) => e.topic === 'collab.assignment')).toBeUndefined();
  });
});

/**
 * #5226 — a lost audit row is a DURABILITY degradation, so it is reported at
 * `error`, not `warn`.
 *
 * The `warn` this replaces is the exact #4420 shape one table over: the audited
 * write itself succeeds and returns 200, its row is on disk, and every counter
 * reads clean — only the compliance ledger entry that records WHO did it never
 * landed, and nothing retries it. By AGENTS.md's one question ("does the system
 * still look normal from the outside, while something it claims is persisted
 * has not actually landed?") that is `error`, and `pnpm check:durability-log-level`
 * now holds the level there (`persistAuditTrailRow` is in its vocabulary).
 *
 * The failure these tests inject is the real one from the #5226 repro: on a
 * `os dev --fresh` stack, ADR-0057 §3.6 routes `sys_audit_log` to the dedicated
 * `telemetry` datasource, so an audited write running inside a transaction on
 * the PRIMARY datasource reaches a connection where that table does not exist.
 * 50 of 52 audit inserts in that boot succeeded; the 2 that ran inside a
 * transaction raised exactly this SqliteError.
 */
describe('audit writers — a lost audit row is reported at error (#5226)', () => {
  interface LogLine { level: string; message: string; meta?: any }

  /** Engine whose `sys_audit_log` insert always fails, capturing every log line. */
  function makeFailingEngine(failWith = 'no such table: sys_audit_log', omitError = false) {
    const hooks = new Map<string, Array<(ctx: any) => any>>();
    const logs: LogLine[] = [];
    const sudoApi = {
      object(name: string) {
        return {
          async create(_row: Record<string, any>) {
            if (name === 'sys_audit_log') throw new Error(failWith);
            return { id: 'generated-id' };
          },
        };
      },
    };
    const api = { sudo: () => sudoApi };
    const engine = {
      getSchema(name: string) {
        const fields = (SINGLE_TENANT as Record<string, string[]>)[name];
        if (!fields) return undefined;
        return { name, fields: Object.fromEntries(fields.map((f) => [f, { type: 'text' }])) };
      },
      registerHook(event: string, fn: (ctx: any) => any) {
        const list = hooks.get(event) ?? [];
        list.push(fn);
        hooks.set(event, list);
      },
      unregisterHooksByPackage() { /* no-op */ },
      logger: {
        // `omitError` reproduces the sink a host may legitimately inject: the
        // kernel `Logger` requires `error`, but this reporter reaches its sink
        // through `(engine as any).logger`, so nothing checks. #9657.
        ...(omitError
          ? {}
          : { error(message: string, _err?: unknown, meta?: any) { logs.push({ level: 'error', message, meta }); } }),
        warn(message: string, meta?: any) { logs.push({ level: 'warn', message, meta }); },
        debug(message: string, meta?: any) { logs.push({ level: 'debug', message, meta }); },
        info() { /* unused */ },
      },
    };
    async function fire(event: string, ctx: any) {
      for (const fn of hooks.get(event) ?? []) await fn({ ...ctx, event, api });
    }
    return { engine, fire, logs };
  }

  const aWrite = (id: string) => ({
    object: 'crm_lead',
    input: { id },
    result: { id, name: 'Acme' },
    session: { organizationId: 'org-1', userId: 'user-1' },
  });

  it('logs at error — never warn — when the audit row cannot be written', async () => {
    const { engine, fire, logs } = makeFailingEngine();
    installAuditWriters(engine as any);

    await fire('afterInsert', aWrite('l-1'));

    // The whole point of the change: this used to be the ONLY line, at `warn`.
    expect(logs.filter((l) => l.level === 'warn')).toEqual([]);
    const errors = logs.filter((l) => l.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].meta).toMatchObject({ object: 'crm_lead', action: 'create' });
  });

  it('still reports the lost row when the sink has NO `error` — at warn, never in silence (#9657)', async () => {
    // The regression this pins: the report used to be spelled
    // `logger?.error?.(…)`, an optional call that emits NOTHING against a sink
    // without `error`. The compliance trail was then incomplete AND unreported.
    // ⛔ Asserting only "did not throw" would pass on the silent version too,
    // so this asserts the MESSAGE lands, and that it is the same one.
    const { engine, fire, logs } = makeFailingEngine('no such table: sys_audit_log', true);
    installAuditWriters(engine as any);

    await fire('afterInsert', aWrite('l-1'));

    const warns = logs.filter((l) => l.level === 'warn');
    expect(warns).toHaveLength(1);
    expect(warns[0].message).toMatch(/compliance trail is now INCOMPLETE/);
    expect(warns[0].message).toMatch(/OS_TELEMETRY_DB=0/);
    expect(warns[0].meta).toMatchObject({ object: 'crm_lead', action: 'create' });
  });

  it('names both the CONSEQUENCE and the FIX in the first line it prints', async () => {
    const { engine, fire, logs } = makeFailingEngine();
    installAuditWriters(engine as any);

    await fire('afterInsert', aWrite('l-1'));

    const msg = logs.find((l) => l.level === 'error')!.message;
    // Consequence: the audited write SUCCEEDED, so nothing looks broken, while
    // the ledger entry is missing and nothing retries it.
    expect(msg).toMatch(/compliance trail is now INCOMPLETE/);
    expect(msg).toMatch(/SUCCEEDED/);
    expect(msg).toMatch(/nothing retries it/);
    // Fix: where the table actually lives, and the opt-out that collapses the split.
    expect(msg).toMatch(/telemetry/);
    expect(msg).toMatch(/OS_TELEMETRY_DB=0/);
  });

  it('says it ONCE, not once per failed write (AGENTS.md)', async () => {
    const { engine, fire, logs } = makeFailingEngine();
    installAuditWriters(engine as any);

    // An audit write runs on EVERY mutation, so a systemic cause would emit one
    // `error` per write and train everyone to skim the channel — the reflex
    // that made #4420's warn unreadable in the first place.
    for (const id of ['l-1', 'l-2', 'l-3', 'l-4', 'l-5']) {
      await fire('afterInsert', aWrite(id));
    }

    expect(logs.filter((l) => l.level === 'error')).toHaveLength(1);
    // The rest stay recoverable at a higher log level rather than vanishing.
    expect(logs.filter((l) => l.level === 'debug')).toHaveLength(4);
    expect(logs.filter((l) => l.level === 'warn')).toEqual([]);
  });

  it('never lets a logging failure break the audited write', async () => {
    const { engine, fire } = makeFailingEngine();
    // A logger that throws must not turn a swallowed audit failure into a
    // user-facing 500 — the audited write already succeeded.
    (engine as any).logger = { error() { throw new Error('logger exploded'); } };
    installAuditWriters(engine as any);

    await expect(fire('afterInsert', aWrite('l-1'))).resolves.toBeUndefined();
  });
});

/**
 * [#15166] The dedupe key is the failure's CAUSE, not the process.
 *
 * The block above pins that a lost audit row is reported at `error`, and that
 * it is reported ONCE rather than once per failed write. Both still hold. What
 * this block pins is the COUNTING UNIT of that "once", and the two defects the
 * process-wide version had:
 *
 *  1. after the first failure of ANY cause, every later failure of every OTHER
 *     cause degraded to `debug` for the life of the process — a server could
 *     keep losing rows for hours to a second fault with one `error` line at the
 *     top of the log describing the first;
 *  2. that one line named the telemetry-datasource remedy unconditionally. The
 *     cause commit ab489388b records was `ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED` and
 *     the text said "datasource" — the operator was sent to check something
 *     that was not broken.
 *
 * ⚠️ The anti-noise choice these must not undo is AGENTS.md's, and #4420 is
 * what it was invented against: an unbounded per-write line nobody could read.
 * `keys on the error CODE, never its message` below is the pin that keeps
 * "once per cause" from decaying into it — ⛔ do not relax it to a message.
 */
describe('audit writers — reported once per CAUSE, not once per process (#15166)', () => {
  interface LogLine { level: string; message: string; meta?: any }

  /** Engine whose `sys_audit_log` insert fails with a caller-chosen error each time. */
  function makeCauseEngine(nextError: (object: string, n: number) => unknown) {
    const hooks = new Map<string, Array<(ctx: any) => any>>();
    const logs: LogLine[] = [];
    let n = 0;
    const sudoApi = {
      object(name: string) {
        return {
          async create(row: Record<string, any>) {
            if (name === 'sys_audit_log') throw nextError(String(row.object_name), n++);
            return { id: 'generated-id' };
          },
        };
      },
    };
    const api = { sudo: () => sudoApi };
    const engine = {
      getSchema(name: string) {
        const fields = (SINGLE_TENANT as Record<string, string[]>)[name];
        if (fields) return { name, fields: Object.fromEntries(fields.map((f) => [f, { type: 'text' }])) };
        return { name, fields: { id: { type: 'text' }, name: { type: 'text' } } };
      },
      registerHook(event: string, fn: (ctx: any) => any) {
        const list = hooks.get(event) ?? [];
        list.push(fn);
        hooks.set(event, list);
      },
      unregisterHooksByPackage() { /* no-op */ },
      logger: {
        error(message: string, _err?: unknown, meta?: any) { logs.push({ level: 'error', message, meta }); },
        warn(message: string, meta?: any) { logs.push({ level: 'warn', message, meta }); },
        debug(message: string, meta?: any) { logs.push({ level: 'debug', message, meta }); },
        info() { /* unused */ },
      },
    };
    installAuditWriters(engine as any, 'test.audit');
    const fire = async (object: string, id: string) => {
      for (const fn of hooks.get('afterInsert') ?? []) {
        await fn({
          event: 'afterInsert',
          api,
          object,
          input: { id },
          result: { id, name: 'Acme' },
          session: { organizationId: 'org-1', userId: 'user-1' },
        });
      }
    };
    const at = (level: string) => logs.filter((l) => l.level === level);
    return { fire, at, logs };
  }

  const driverError = (message: string, code?: string): Error => {
    const e = new Error(message) as Error & { code?: string };
    if (code !== undefined) e.code = code;
    return e;
  };

  const NO_SUCH_TABLE = () => driverError('no such table: sys_audit_log', 'SQLITE_ERROR');
  const ORG_REQUIRED = () =>
    driverError('system write requires an organization', 'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED');

  it('reports a SECOND, DIFFERENT cause at error — a new cause is a new degradation', async () => {
    // THE DEFECT. On the process-wide key this was one `error` (the first
    // cause) and one `debug`; the organization refusal — a completely
    // different fault, with a different remedy — was never reported at all.
    let phase = 0;
    const { fire, at } = makeCauseEngine(() => (phase === 0 ? NO_SUCH_TABLE() : ORG_REQUIRED()));

    await fire('crm_lead', 'l-1');
    phase = 1;
    await fire('crm_lead', 'l-2');

    const errors = at('error');
    expect(errors).toHaveLength(2);
    expect(errors[0].message).toMatch(/no such table: sys_audit_log/);
    expect(errors[1].message).toMatch(/ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED/);
    expect(at('debug')).toHaveLength(0);
    expect(at('warn')).toEqual([]);
  });

  it('still degrades a REPEAT of an already-reported cause to debug', async () => {
    // Unchanged from the process-wide version, and the half that must not
    // regress: the same cause on the same object says it once.
    const { fire, at } = makeCauseEngine(() => NO_SUCH_TABLE());

    for (const id of ['l-1', 'l-2', 'l-3', 'l-4', 'l-5']) await fire('crm_lead', id);

    expect(at('error')).toHaveLength(1);
    expect(at('debug')).toHaveLength(4);
    // The repeats name the cause they were folded into, so a `debug` sweep can
    // tell "the same fault, 4 more times" from "four different faults".
    expect(at('debug')[0].meta?.cause).toBe(at('debug')[3].meta?.cause);
  });

  it('keys on the error CODE, never its message, so a per-row fault cannot flood `error`', async () => {
    // ⚠️ THE ANTI-NOISE PIN (AGENTS.md; #4420). A driver names the offending
    // ROW in its message, so a message-keyed dedupe would grow one `error`
    // line per failed write — #4420 again, wearing the word "cause". 200
    // writes, 200 distinct messages, ONE code ⇒ one line.
    const WRITES = 200;
    const { fire, at } = makeCauseEngine((_object, i) =>
      driverError(`UNIQUE constraint failed: sys_audit_log.id (row aud_${i})`, 'SQLITE_CONSTRAINT_UNIQUE'));

    for (let i = 0; i < WRITES; i += 1) await fire('crm_lead', `l-${i}`);

    expect(at('error')).toHaveLength(1);
    expect(at('debug')).toHaveLength(WRITES - 1);
  });

  it('folds a fault carrying NO code into ONE bucket rather than growing one', async () => {
    // The other half of the bound: "the code, or its ABSENCE" is a single key
    // value, so an uncoded driver — the shape with nothing bounded to key on —
    // still says it once instead of once per write.
    const WRITES = 200;
    const { fire, at } = makeCauseEngine((_object, i) => driverError(`insert failed for record aud_${i}`));

    for (let i = 0; i < WRITES; i += 1) await fire('crm_lead', `l-${i}`);

    expect(at('error')).toHaveLength(1);
    expect(at('debug')).toHaveLength(WRITES - 1);
  });

  it('carries the underlying code and message in the first line it prints', async () => {
    // The information was computed one line above the branch and dropped on the
    // floor: the `error` path built a fixed string and never read `err`.
    const { fire, at } = makeCauseEngine(() => ORG_REQUIRED());

    await fire('crm_lead', 'l-1');

    const msg = at('error')[0].message;
    expect(msg).toMatch(/ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED/);
    expect(msg).toMatch(/system write requires an organization/);
    // The consequence half is unchanged — it is still owed, and still first.
    expect(msg).toMatch(/compliance trail is now INCOMPLETE/);
  });

  it('prints the datasource remedy for the cause it is the remedy FOR, and not for others', async () => {
    // ⛔ Not a deletion: the ADR-0057 §3.6 routing text is genuinely correct for
    // the "no such table" cause it was written for, so it must still print
    // there. What is fixed is that it used to print for EVERY cause.
    const missing = makeCauseEngine(() => NO_SUCH_TABLE());
    await missing.fire('crm_lead', 'l-1');
    const forMissingTable = missing.at('error')[0].message;
    expect(forMissingTable).toMatch(/telemetry/);
    expect(forMissingTable).toMatch(/OS_TELEMETRY_DB=0/);

    // The misdirection commit ab489388b records: the cause was an organization refusal
    // and the text said "datasource".
    const refused = makeCauseEngine(() => ORG_REQUIRED());
    await refused.fire('crm_lead', 'l-1');
    const forRefusal = refused.at('error')[0].message;
    expect(forRefusal).not.toMatch(/OS_TELEMETRY_DB/);
    expect(forRefusal).not.toMatch(/telemetry/i);
    // It still owes a fix — it just owes the RIGHT one.
    expect(forRefusal).toMatch(/Fix:/);
  });

  it('asks the missing-table question about `sys_activity` too — the same writer writes both', async () => {
    // `persistAuditTrailRow` writes the ledger row AND its activity mirror, and
    // ADR-0057 §3.6 routes both, so the datasource remedy is the remedy for
    // either table going missing.
    const { fire, at } = makeCauseEngine(() =>
      driverError('no such table: sys_activity', 'SQLITE_ERROR'));

    await fire('crm_lead', 'l-1');

    expect(at('error')[0].message).toMatch(/OS_TELEMETRY_DB=0/);
  });

  it('separates causes per OBJECT as well as per code, and stays bounded by both', async () => {
    // The key is (object, code). Two objects failing the same way are two
    // lines — that is the ruling's granularity — and the count is bounded by
    // the DECLARED object set, never by traffic: 3 objects x 40 writes each,
    // all with distinct per-row messages, is still 3 lines.
    const objects = ['crm_lead', 'crm_account', 'crm_contact'];
    const { fire, at } = makeCauseEngine((object, i) =>
      driverError(`insert failed for ${object} record aud_${i}`, 'SQLITE_CONSTRAINT_UNIQUE'));

    for (const object of objects) for (let i = 0; i < 40; i += 1) await fire(object, `r-${i}`);

    expect(at('error')).toHaveLength(objects.length);
    expect(at('debug')).toHaveLength(objects.length * 40 - objects.length);
  });
});

/**
 * [#44844] The ledger row and its activity row are sent together, so that an
 * audited write waits for a remote database once and not twice. In a
 * transaction they share its connection and still go one after the other. In
 * both the write waits for the two of them.
 */
describe('audit writers — the two rows of one write are sent together (#44844)', () => {
  /** Fires one insert against tables that answer late, and tells what happened in order. */
  async function timeline(transaction?: object): Promise<string[]> {
    const { engine } = makeEngine(SINGLE_TENANT);
    const afterInsert: Array<(ctx: any) => any> = [];
    engine.registerHook = (event, fn) => { if (event === 'afterInsert') afterInsert.push(fn); };
    const events: string[] = [];
    const sudoApi = {
      object: (name: string) => ({
        async create() {
          events.push(`${name} sent`);
          await new Promise((resolve) => setTimeout(resolve, name === 'sys_audit_log' ? 10 : 30));
          events.push(`${name} stored`);
        },
      }),
    };
    installAuditWriters(engine as any, 'test.audit');
    for (const fn of afterInsert) {
      await fn({
        event: 'afterInsert',
        api: { sudo: () => sudoApi },
        object: 'crm_lead',
        input: { id: 'l-1' },
        result: { id: 'l-1', name: 'Acme' },
        session: { organizationId: 'org-1', userId: 'user-1' },
        transaction,
      });
    }
    events.push('the write returns');
    return events;
  }

  it('outside a transaction: both on their way before either is stored, and the write waits for both', async () => {
    expect(await timeline()).toEqual([
      'sys_audit_log sent', 'sys_activity sent', 'sys_audit_log stored', 'sys_activity stored', 'the write returns',
    ]);
  });

  it('inside a transaction: the activity row is sent when the ledger row is stored', async () => {
    expect(await timeline({})).toEqual([
      'sys_audit_log sent', 'sys_audit_log stored', 'sys_activity sent', 'sys_activity stored', 'the write returns',
    ]);
  });
});

/**
 * [#21262] The line names the table whose insert was REFUSED, and the row that
 * is lost.
 *
 * Measured on MySQL: `sys_activity` was never created because its DDL was
 * refused at boot, every `sys_audit_log` row LANDED, and the line said "only
 * the `sys_audit_log` row that records who did it never landed", sent the
 * operator to the telemetry-datasource split, and printed four times under the
 * words "reported ONCE" — once per audited object.
 *
 * The fixture refuses ONE table's insert, from that table's own `create`, the
 * way a real driver does — unlike the #15166 block above, whose engine refuses
 * the ledger insert whatever the error names. Its pins stay as they are.
 */
describe('audit writers — the line names the refused table and the lost row (#21262)', () => {
  interface LogLine { level: string; message: string; meta?: any }

  /**
   * Engine whose `refusing` table rejects every insert with `nextError(n)`; the
   * other table accepts. Records which rows LANDED, so a line's claim about
   * them can be checked against what happened.
   */
  function makeRefusingEngine(
    refusing: 'sys_audit_log' | 'sys_activity' | 'both' | ((n: number) => 'sys_audit_log' | 'sys_activity'),
    nextError: (n: number, table: string) => unknown,
    objectDefs: Record<string, any> = {},
  ) {
    const hooks = new Map<string, Array<(ctx: any) => any>>();
    const logs: LogLine[] = [];
    const landed: string[] = [];
    let n = 0;
    const sudoApi = {
      object(name: string) {
        return {
          async create(_row: Record<string, any>) {
            const refused = typeof refusing === 'function' ? refusing(n) : refusing;
            if (refused === 'both' || name === refused) throw nextError(n++, name);
            landed.push(name);
            return { id: 'generated-id' };
          },
        };
      },
    };
    const api = { sudo: () => sudoApi };
    const engine = {
      getSchema(name: string) {
        const fields = (SINGLE_TENANT as Record<string, string[]>)[name];
        const base = fields
          ? { name, fields: Object.fromEntries(fields.map((f) => [f, { type: 'text' }])) }
          : { name, fields: { id: { type: 'text' }, name: { type: 'text' } } };
        return { ...base, ...(objectDefs[name] || {}) };
      },
      registerHook(event: string, fn: (ctx: any) => any) {
        const list = hooks.get(event) ?? [];
        list.push(fn);
        hooks.set(event, list);
      },
      unregisterHooksByPackage() { /* no-op */ },
      logger: {
        error(message: string, _err?: unknown, meta?: any) { logs.push({ level: 'error', message, meta }); },
        warn(message: string, meta?: any) { logs.push({ level: 'warn', message, meta }); },
        debug(message: string, meta?: any) { logs.push({ level: 'debug', message, meta }); },
        info() { /* unused */ },
      },
    };
    installAuditWriters(engine as any, 'test.audit');
    const fire = async (object: string, id: string, name = 'Acme', transaction?: object) => {
      for (const fn of hooks.get('afterInsert') ?? []) {
        await fn({
          event: 'afterInsert',
          api,
          object,
          input: { id },
          result: { id, name },
          session: { organizationId: 'org-1', userId: 'user-1' },
          transaction,
        });
      }
    };
    const at = (level: string) => logs.filter((l) => l.level === level);
    const landedIn = (table: string) => landed.filter((t) => t === table).length;
    return { fire, at, logs, landedIn };
  }

  /** The measured shape: mysql2's `ER_NO_SUCH_TABLE` (errno 1146) naming the table. */
  const mysqlNoSuchTable = (table: string) => () => {
    const e = new Error(`Table 'objectstack.${table}' doesn't exist`) as Error & { code?: string; errno?: number };
    e.code = 'ER_NO_SUCH_TABLE';
    e.errno = 1146;
    return e;
  };
  const coded = (message: string, code: string) => () => {
    const e = new Error(message) as Error & { code?: string };
    e.code = code;
    return e;
  };

  it('names `sys_activity` when its insert is refused, and says the ledger row LANDED', async () => {
    const { fire, at, landedIn } = makeRefusingEngine('sys_activity', mysqlNoSuchTable('sys_activity'));

    await fire('crm_lead', 'l-1');

    // What happened: the ledger row is on disk, only the activity row is lost.
    expect(landedIn('sys_audit_log')).toBe(1);
    expect(landedIn('sys_activity')).toBe(0);
    const [line] = at('error');
    expect(line.meta).toMatchObject({ object: 'crm_lead', action: 'create', table: 'sys_activity' });
    expect(line.message).toMatch(/^Audit write FAILED on `sys_activity` \(ER_NO_SUCH_TABLE: /);
    // The lost row is the activity row; the ledger row is said to have landed.
    expect(line.message).toMatch(/only the `sys_activity` row/);
    expect(line.message).toMatch(/so did its `sys_audit_log` row/);
    // ⛔ The measured falsehood, by the subject it names.
    expect(line.message).not.toMatch(/`sys_audit_log` row that records who did it never landed/);
    expect(line.message).not.toMatch(/compliance trail is now INCOMPLETE/);
  });

  it('names `sys_audit_log` when its insert is refused in a transaction, and the activity row due after it as lost too', async () => {
    const { fire, at, landedIn } = makeRefusingEngine('sys_audit_log', mysqlNoSuchTable('sys_audit_log'));

    await fire('crm_lead', 'l-1', 'Acme', {});

    // In a transaction the activity row is written only after the ledger row, so it never ran.
    expect(landedIn('sys_audit_log')).toBe(0);
    expect(landedIn('sys_activity')).toBe(0);
    const [line] = at('error');
    expect(line.meta).toMatchObject({ object: 'crm_lead', action: 'create', table: 'sys_audit_log' });
    expect(line.message).toMatch(/^Audit write FAILED on `sys_audit_log` \(ER_NO_SUCH_TABLE: /);
    expect(line.message).toMatch(/compliance trail is now INCOMPLETE/);
    expect(line.message).toMatch(/`sys_audit_log` row that records who did it never landed/);
    expect(line.message).toMatch(/neither did its `sys_activity` timeline row/);
  });

  it('[#44844] outside a transaction a refused ledger row leaves its activity row stored, and the line names the ledger row alone', async () => {
    const { fire, at, landedIn } = makeRefusingEngine('sys_audit_log', mysqlNoSuchTable('sys_audit_log'));

    await fire('crm_lead', 'l-1');

    expect(landedIn('sys_activity')).toBe(1);
    expect(at('error')).toHaveLength(1);
    const [line] = at('error');
    expect(line.meta).toMatchObject({ object: 'crm_lead', action: 'create', table: 'sys_audit_log' });
    expect(line.message).toMatch(/`sys_audit_log` row that records who did it never landed/);
    expect(line.message).not.toContain('sys_activity');
  });

  it('[#44844] both rows refused: a line for each, and neither calls the ledger whole', async () => {
    const { fire, at } = makeRefusingEngine('both', (_n, table) => mysqlNoSuchTable(table)());

    await fire('crm_lead', 'l-1');
    await fire('crm_lead', 'l-2');

    const errors = at('error');
    expect(errors.map((l) => l.meta.table)).toEqual(['sys_audit_log', 'sys_activity']);
    for (const { message, meta } of errors) {
      expect(message).toContain(`Table 'objectstack.${meta.table}' doesn't exist`);
      expect(message).toMatch(/`sys_audit_log` row/);
      expect(message).not.toMatch(/ledger is whole/);
    }
    expect(errors[1].message).toMatch(/neither did its `sys_audit_log` row/);
    // The second write repeats both losses, at `debug`.
    expect(at('debug').map((l) => l.meta.table)).toEqual(['sys_audit_log', 'sys_activity']);
  });

  it('[#44844] a loss of both rows is not folded into a line that named one', async () => {
    // The same fault, first outside a transaction, where the activity row is
    // stored, then inside one, where it is never tried.
    const { fire, at, landedIn } = makeRefusingEngine('sys_audit_log', mysqlNoSuchTable('sys_audit_log'));

    for (let i = 0; i < 2; i += 1) {
      await fire('crm_lead', `out-${i}`);
      await fire('crm_lead', `in-${i}`, 'Acme', {});
    }

    expect(landedIn('sys_activity')).toBe(2);
    expect(at('error').map((l) => /neither did its `sys_activity` timeline row/.test(l.message))).toEqual([false, true]);
    expect(at('debug')).toHaveLength(2);
  });

  it('does not claim an activity row was lost for an object that writes none', async () => {
    // `enable.activities: false` — no activity row was ever due.
    const { fire, at } = makeRefusingEngine('sys_audit_log', mysqlNoSuchTable('sys_audit_log'), {
      crm_lead: { enable: { activities: false } },
    });

    await fire('crm_lead', 'l-1', 'Acme', {});

    const [line] = at('error');
    expect(line.message).toMatch(/`sys_audit_log` row that records who did it never landed/);
    expect(line.message).not.toMatch(/neither did its `sys_activity`/);
  });

  it('gives a missing table BOTH causes it cannot tell apart, naming that table in each', async () => {
    // A table is as missing when schema sync's DDL for it was refused at boot
    // as when it was created on another datasource, and nothing in hand tells
    // the two apart — so the remedy names both, the boot's own line first.
    const { fire, at } = makeRefusingEngine('sys_activity', mysqlNoSuchTable('sys_activity'));

    await fire('crm_lead', 'l-1');

    const msg = at('error')[0].message;
    expect(msg).toMatch(/`sys_activity` does not exist on the connection this write reached/);
    expect(msg).toMatch(/Schema sync FAILED for object 'sys_activity'/);
    expect(msg).toMatch(/OS_TELEMETRY_DB=0/);
    expect(msg.indexOf('Schema sync FAILED')).toBeLessThan(msg.indexOf('OS_TELEMETRY_DB=0'));
  });

  it('gives any other refusal the driver-fault remedy, with neither missing-table cause', async () => {
    const { fire, at } = makeRefusingEngine(
      'sys_activity',
      coded('NOT NULL constraint failed: sys_activity.summary', 'SQLITE_CONSTRAINT_NOTNULL'),
    );

    await fire('crm_lead', 'l-1');

    const msg = at('error')[0].message;
    expect(msg).toMatch(/^Audit write FAILED on `sys_activity` \(SQLITE_CONSTRAINT_NOTNULL: /);
    expect(msg).toMatch(/Fix: resolve the driver fault/);
    expect(msg).not.toMatch(/Schema sync/);
    expect(msg).not.toMatch(/telemetry/i);
  });

  it('reads the missing table from the REFUSED write, not from a list, when the code alone says "missing"', async () => {
    // SQLSTATE 42P01 with no phrase naming a relation is a missing-table
    // verdict for ANY table name. Asked in list order, the ledger table would
    // answer first and be named for a refused `sys_activity` insert.
    const { fire, at } = makeRefusingEngine('sys_activity', coded('statement refused', '42P01'));

    await fire('crm_lead', 'l-1');

    const msg = at('error')[0].message;
    expect(msg).toMatch(/`sys_activity` does not exist on the connection this write reached/);
    expect(msg).not.toMatch(/`sys_audit_log` does not exist/);
  });

  it('prints once per audited object, refused table, code and set of lost rows it names — and the line says so', async () => {
    // The measured boot: one missing table, four audited objects, four lines.
    // That count is the declared key, not a defect — what was wrong was the
    // sentence calling it "reported ONCE".
    const objects = ['crm_lead', 'crm_account', 'crm_contact', 'crm_opportunity'];
    const { fire, at } = makeRefusingEngine('sys_activity', mysqlNoSuchTable('sys_activity'));

    for (const object of objects) for (let i = 0; i < 3; i += 1) await fire(object, `r-${i}`);

    const errors = at('error');
    expect(errors).toHaveLength(objects.length);
    expect(errors.map((l) => l.meta.object)).toEqual(objects);
    expect(at('debug')).toHaveLength(objects.length * 3 - objects.length);
    expect(errors[0].message).toMatch(/ONCE per audited object, refused table, error code and set of lost rows it names/);
  });

  it('keys on the refused TABLE too: the other table refusing with the same code is its own line', async () => {
    // Same object, same code, the two tables refusing in turn. Without the
    // table in the key the second refusal folds into a line naming the first
    // table and the first table's lost row.
    const { fire, at } = makeRefusingEngine(
      (n) => (n === 0 ? 'sys_activity' : 'sys_audit_log'),
      coded('constraint failed', 'SQLITE_CONSTRAINT'),
    );

    await fire('crm_lead', 'l-1');
    await fire('crm_lead', 'l-2');

    const errors = at('error');
    expect(errors.map((l) => l.meta.table)).toEqual(['sys_activity', 'sys_audit_log']);
    expect(at('debug')).toEqual([]);
  });

  it('carries no stored value — operator text only', async () => {
    const STORED = 'stored-value-7f3c';
    const { fire, logs } = makeRefusingEngine('sys_activity', mysqlNoSuchTable('sys_activity'));

    await fire('crm_lead', 'l-1', STORED);
    await fire('crm_lead', 'l-2', STORED);

    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(STORED);
  });
});

/**
 * [commit 1408fe385] Which organization an audit row is stamped with — the RECORD'S own,
 * honouring the maintainer's ruling on #8287.
 *
 * The precedence these cases pin is `recordOrgId ?? sess.organizationId`. Read the
 * pair together: the first four cases are the flip itself, the next three are
 * the RLS fallback the flip must not weaken (it is why the fallback exists at
 * all — an audit row with a NULL organization is hidden from everyone forever),
 * and the last three are the column-resolution rules, including the one
 * derivation that is deliberately NOT used.
 */
describe('audit writers — the record\'s own organization stamps the row (#8707, #8287)', () => {
  /** `sys_audit_log` / `sys_activity` with the tenant column, + one audited object. */
  const withObject = (fields: string[], defs: Record<string, any> = {}) => ({
    schemas: {
      ...MULTI_TENANT,
      crm_lead: ['id', 'name', ...fields],
    },
    defs,
  });

  const stampOf = (created: CapturedRow[]) => ({
    audit: created.find((c) => c.object === 'sys_audit_log')?.row,
    activity: created.find((c) => c.object === 'sys_activity')?.row,
  });

  it('stamps the record\'s organization, NOT the actor\'s active one', async () => {
    const { schemas } = withObject(['organization_id']);
    const { engine, fire, created } = makeEngine(schemas);
    installAuditWriters(engine as any, 'test.audit');

    // The geometry the card names: the actor is acting from org-B while the
    // record belongs to org-A. Before this change the row was stamped `org-B`,
    // so the tenant admin of org-A — the only party the row concerns — could
    // not read it, while org-B, which has no claim to the record, could.
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    const { audit, activity } = stampOf(created);
    expect(audit?.tenant_id).toBe('org-A');
    expect('organization_id' in (audit ?? {})).toBe(false);
    // The activity mirror is read through the same wall and must agree.
    expect(activity?.organization_id).toBe('org-A');
  });

  it('takes the record\'s organization from the pre-image on delete', async () => {
    const { schemas } = withObject(['organization_id']);
    const { engine, fire, created } = makeEngine(schemas);
    installAuditWriters(engine as any, 'test.audit');

    // A delete has no `result` row to read, so the org must come off the bound
    // pre-image — the side that carries the record's last known organization.
    await fire('afterDelete', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: true,
      previous: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-A');
  });

  it('stamps the record\'s organization on update too', async () => {
    const { schemas } = withObject(['organization_id']);
    const { engine, fire, created } = makeEngine(schemas);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      previous: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      result: { id: 'lead-1', name: 'Acme Corp', organization_id: 'org-A' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-A');
  });

  it('agrees with the session on the ordinary write, where both name one org', async () => {
    const { schemas } = withObject(['organization_id']);
    const { engine, fire, created } = makeEngine(schemas);
    installAuditWriters(engine as any, 'test.audit');

    // The overwhelming majority of writes, and the case the `isolated` posture
    // makes structural: Layer 0 (`organization_id = activeOrganizationId`)
    // cannot be satisfied by a cross-org write, so the two sides agree by
    // construction and the flip is a no-op.
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: { organizationId: 'org-A', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-A');
  });

  // ── the RLS fallback the flip must not weaken ──────────────────────────

  it('falls back to the session tenant when the record carries no organization', async () => {
    const { schemas } = withObject(['organization_id']);
    const { engine, fire, created } = makeEngine(schemas);
    installAuditWriters(engine as any, 'test.audit');

    // A NULL organization column must never reach the row: the SecurityPlugin's
    // RLS predicate then hides the audit row from everyone, permanently.
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: null },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-B');
  });

  it('falls back to the session tenant when the object has no organization column', async () => {
    const { schemas } = withObject([]);
    const { engine, fire, created } = makeEngine(schemas);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-B');
  });

  it('still uses the record\'s organization when the session carries no tenant', async () => {
    const { schemas } = withObject(['organization_id']);
    const { engine, fire, created } = makeEngine(schemas);
    installAuditWriters(engine as any, 'test.audit');

    // The two cases the fallback was originally written for — a background job
    // or sudo path with no active organization, and better-auth's `activeOrganizationId`
    // cache miss right after sign-in. Behaviour here is byte-identical to
    // before the flip: those sessions carry no tenant either way.
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: {},
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-A');
  });

  // ── which column carries the organization ──────────────────────────────

  it('leaves an ADR-0066 platform-global object on the actor\'s organization', async () => {
    const { schemas } = withObject(['organization_id'], {});
    const { engine, fire, created } = makeEngine(schemas, {
      crm_lead: { tenancy: { enabled: false } },
    });
    installAuditWriters(engine as any, 'test.audit');

    // `tenancy.enabled: false` (e.g. `sys_sso_provider`) keeps an optional org
    // FK while explicitly NOT being tenant-scoped. Stamping the audit row from
    // that FK would scope a global object's trail into one organization and
    // hide it from the platform admin who acted — strictly LESS visible than
    // before the flip, which is the one outcome the flip must not produce.
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-B');
  });

  it('honours a declared `tenancy.tenantField`, and only when the field exists', async () => {
    const { schemas } = withObject(['workspace_id']);
    const { engine, fire, created } = makeEngine(schemas, {
      crm_lead: { tenancy: { enabled: true, tenantField: 'workspace_id' } },
    });
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', workspace_id: 'ws-1' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });
    expect(stampOf(created).audit?.tenant_id).toBe('ws-1');

    // A declared name pointing at a column the object does not have falls
    // through to the canonical one — the same guard `computeTenantField`
    // applies (#5315), rather than resolving to nothing.
    const missing = makeEngine(
      { ...MULTI_TENANT, crm_lead: ['id', 'name', 'organization_id'] },
      { crm_lead: { tenancy: { enabled: true, tenantField: 'workspace_id' } } },
    );
    installAuditWriters(missing.engine as any, 'test.audit');
    await missing.fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });
    expect(stampOf(missing.created).audit?.tenant_id).toBe('org-A');
  });

  it('⛔ never reads a `sys_organization` lookup that is not the tenant column', async () => {
    const { engine, fire, created } = makeEngine({
      ...MULTI_TENANT,
      // `sys_organization` as it really ships: no `organization_id` of its own,
      // and exactly ONE lookup to `sys_organization` — `parent_organization_id`.
      sys_organization: ['id', 'name', 'parent_organization_id'],
    });
    installAuditWriters(engine as any, 'test.audit');

    // This is why the writer resolves the column from the tenancy declaration
    // instead of scanning for "a lookup whose reference is sys_organization":
    // that scan would stamp every organization's audit rows with its PARENT's
    // id, hiding them from the very tenant they concern. It would also read
    // `parent_organization_id` for a visibility decision — an ADR-0105 D6 red
    // line that `validateOrgAxisRedLines` makes a build error for RLS policies,
    // sharing rules and scopes.
    await fire('afterUpdate', {
      object: 'sys_organization',
      input: { id: 'org-self' },
      previous: { id: 'org-self', name: 'Sub', parent_organization_id: 'org-parent' },
      result: { id: 'org-self', name: 'Subsidiary', parent_organization_id: 'org-parent' },
      session: { organizationId: 'org-self', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-self');
    expect(stampOf(created).audit?.tenant_id).not.toBe('org-parent');
  });

  // ── the platform stamp column — `sys_api_key` (commit 7901b2dd2, #19054) ──
  //
  // The former ⛔ KNOWN GAP case lived here: it pinned that
  // `sys_api_key.active_organization_id` was UNREACHABLE and stamped the
  // ACTOR's org, and was written to go red the day the divergence became
  // expressible. That day came with commit 7901b2dd2 (maintainer-ruled option A); the cases
  // below are its rewrite, expecting `org-key`. #19054 moved the divergence
  // off the authorable `tenancy.organizationField` key and into
  // `PLATFORM_STAMP_ORGANIZATION_COLUMNS`, keyed by object name — so these
  // fixtures declare nothing and the expectations are unchanged.

  it('stamps the platform stamp column — the #8707 repro, closed (#8778, #19054)', async () => {
    const { engine, fire, created } = makeEngine(
      {
        ...MULTI_TENANT,
        // As it really ships since #8287: no `organization_id` (better-auth
        // managed tables get no injected system columns), and the org the key
        // authenticates into under a deliberately different name.
        sys_api_key: ['id', 'name', 'user_id', 'active_organization_id', 'revoked'],
      },
      // The shipped shape (sys-api-key.object.ts): the credential table stays
      // unwalled (`enabled: false` — `active_organization_id` is NOT a
      // tenant-scope column and must never become one), while the platform
      // stamp column routes the audit trail to the key's own organization. The
      // stamp column WINS over the ADR-0066 opt-out limb: the trail follows the
      // record even though no wall does.
      { sys_api_key: { tenancy: { enabled: false } } },
    );
    installAuditWriters(engine as any, 'test.audit');

    // The card's repro: revoking a key whose organization differs from the
    // revoker's active one. The row now lands behind the wall of the KEY's
    // organization — where the tenant admin who can act on it reads it — not
    // the revoker's.
    await fire('afterUpdate', {
      object: 'sys_api_key',
      input: { id: 'key-1' },
      previous: { id: 'key-1', name: 'ci', active_organization_id: 'org-key', revoked: false },
      result: { id: 'key-1', name: 'ci', active_organization_id: 'org-key', revoked: true },
      session: { organizationId: 'org-actor', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-key');
  });

  it('honours the platform stamp column only when the field exists (#5315 guard), falling through intact', async () => {
    // A stamp column the object does not have must fall through to the rest of
    // the precedence — the same guard `tenantField` carries — and for an
    // `enabled: false` object the fall-through is the ADR-0066 limb: actor's
    // org, exactly the pre-divergence behaviour.
    const { engine, fire, created } = makeEngine(
      {
        ...MULTI_TENANT,
        sys_api_key: ['id', 'name', 'user_id', 'revoked'],
      },
      { sys_api_key: { tenancy: { enabled: false } } },
    );
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'sys_api_key',
      input: { id: 'key-1' },
      previous: { id: 'key-1', name: 'ci', revoked: false },
      result: { id: 'key-1', name: 'ci', revoked: true },
      session: { organizationId: 'org-actor', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-actor');
  });

  it('⛔ the stamp table is a CLOSED SET: an application object stamps from its own wall (#19054)', async () => {
    // This case used to pin `organizationField` outranking `tenantField` on an
    // object declaring both — the precedence between the stamp-only key and the
    // wall key. Protocol 18 retires that key (ADR-0049), so no application can
    // declare a stamp column at all and the precedence question is closed
    // rather than answered: limb 0 is keyed by OBJECT NAME against
    // `PLATFORM_STAMP_ORGANIZATION_COLUMNS`, whose only row is the platform's
    // own credential table.
    //
    // The fixture keeps the discriminating shape — an object carrying BOTH a
    // declared tenant column and a second organization-ish column — so the
    // assertion still fails the day something starts inferring a stamp column
    // from the record's shape instead of from the closed table.
    const { engine, fire, created } = makeEngine(
      { ...MULTI_TENANT, crm_lead: ['id', 'name', 'workspace_id', 'active_organization_id'] },
      { crm_lead: { tenancy: { enabled: true, tenantField: 'workspace_id' } } },
    );
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', workspace_id: 'ws-1', active_organization_id: 'org-about' },
      session: { organizationId: 'org-actor', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('ws-1');
  });

  it('control: the stamp follows the OBJECT, not a declaration — a tenancy block is no longer part of it (#19054)', async () => {
    // This case used to feed `sys_api_key` with NO `tenancy` block at all and
    // pin the actor's org, proving the stamp came from the DECLARATION rather
    // than from a heuristic over the column name. That control is retired with
    // the key it controlled: since #19054 the answer is keyed by object NAME,
    // so the declaration is not an input and the shape it removed is no longer
    // reachable for the shipped table (`sys_api_key` is `managedBy:
    // 'better-auth'` and protection-locked, so its block cannot be dropped).
    //
    // Recorded as a real, deliberate change of behaviour on that unreachable
    // shape: an engine returning a bare `sys_api_key` schema now stamps
    // `active_organization_id` where it used to stamp the actor's org.
    const { engine, fire, created } = makeEngine({
      ...MULTI_TENANT,
      sys_api_key: ['id', 'name', 'user_id', 'active_organization_id', 'revoked'],
    });
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterUpdate', {
      object: 'sys_api_key',
      input: { id: 'key-1' },
      previous: { id: 'key-1', name: 'ci', active_organization_id: 'org-key', revoked: false },
      result: { id: 'key-1', name: 'ci', active_organization_id: 'org-key', revoked: true },
      session: { organizationId: 'org-actor', userId: 'user-1' },
    });

    expect(stampOf(created).audit?.tenant_id).toBe('org-key');

    // The column still has to EXIST — the #5315 guard is the half that did not
    // move. Without it the credential table falls through to the actor's org,
    // exactly as before.
    const bare = makeEngine({ ...MULTI_TENANT, sys_api_key: ['id', 'name', 'user_id', 'revoked'] });
    installAuditWriters(bare.engine as any, 'test.audit');
    await bare.fire('afterUpdate', {
      object: 'sys_api_key',
      input: { id: 'key-2' },
      previous: { id: 'key-2', name: 'ci', revoked: false },
      result: { id: 'key-2', name: 'ci', revoked: true },
      session: { organizationId: 'org-actor', userId: 'user-1' },
    });
    expect(stampOf(bare.created).audit?.tenant_id).toBe('org-actor');
  });
});

/**
 * [#9516] The detector this file was missing: the writer must read the session
 * key the ENGINE ACTUALLY EMITS.
 *
 * `ObjectQL.buildSession` (`packages/objectql/src/engine.ts`) builds the hook
 * session as an object literal with a fixed key set — `userId`,
 * `organizationId`, `positions`, `accessToken`, plus the conditional
 * `isSystem` / `actor` / `skipTriggers` / `skipAutomations` / `preserveAudit`.
 * There is no spread, so no other key can arrive. `session.tenantId` was a
 * deprecated alias (#3280) REMOVED repo-wide in the v16 major (#3290).
 *
 * The writer nevertheless read `sess.tenantId` for the RLS fallback, so the
 * fallback could never fire: on an object with no organization column, or a
 * row whose organization column is NULL, the audit row was stamped
 * `organization_id: null` — and the SecurityPlugin's RLS predicate then hides
 * it from everyone, permanently, while the write itself succeeds.
 *
 * Nothing went red for two reasons, and BOTH are closed here:
 *   • every `sys_audit_log` field is `readonly: true`, so `validateRecord`
 *     skips it and a null tenant is accepted silently; the write path is
 *     additionally wrapped in swallow-and-report;
 *   • every fixture in this file hand-built its session with `tenantId`, a
 *     dialect the engine cannot produce. The fallback cases passed because the
 *     TEST spoke the removed alias, not because the code worked. Those
 *     fixtures now spell `organizationId`, so they exercise the real shape.
 *
 * Read the two halves together: the non-null pins are the guard the card is
 * about, and the "alias is not resolved" pin is what goes red the day someone
 * reintroduces `sess.tenantId` as a belt-and-braces fallback — a phantom read
 * that would silently mask a genuinely broken caller.
 */
describe('audit writers — the writer reads the session key the engine emits (#9516, #3290)', () => {
  const AUDITED = {
    ...MULTI_TENANT,
    // No organization column of its own: a single-tenant stack, or an
    // ADR-0066 platform-global object. `resolveRecordOrganizationField`
    // returns null for both, so `recordOrgId` is undefined and the SESSION
    // arm is the only thing standing between this row and a null stamp.
    crm_lead: ['id', 'name'],
  };

  it('stamps a non-null organization on an object with NO organization column', async () => {
    const { engine, fire, created } = makeEngine(AUDITED);
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      // Exactly what `buildSession` emits for an org-bearing caller.
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    const audit = created.find((c) => c.object === 'sys_audit_log')?.row;
    // The assertion the card is about, stated as the consequence rather than
    // the mechanism: a null here is the permanently-invisible ledger row.
    expect(audit?.tenant_id).not.toBeNull();
    expect(audit?.tenant_id).toBe('org-B');
    // The activity mirror is read through the same wall and must agree.
    expect(created.find((c) => c.object === 'sys_activity')?.row.organization_id).toBe('org-B');
  });

  it('stamps a non-null organization when the record\'s organization column is NULL', async () => {
    const { engine, fire, created } = makeEngine({
      ...MULTI_TENANT,
      crm_lead: ['id', 'name', 'organization_id'],
    });
    installAuditWriters(engine as any, 'test.audit');

    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: null },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    const audit = created.find((c) => c.object === 'sys_audit_log')?.row;
    expect(audit?.tenant_id).not.toBeNull();
    expect(audit?.tenant_id).toBe('org-B');
  });

  it('keeps #8707\'s precedence — the record\'s own organization still wins', async () => {
    const { engine, fire, created } = makeEngine({
      ...MULTI_TENANT,
      crm_lead: ['id', 'name', 'organization_id'],
    });
    installAuditWriters(engine as any, 'test.audit');

    // This case is GREEN before and after the #9516 fix on purpose: it pins
    // that fixing WHICH KEY the fallback arm reads did not disturb the ORDER
    // commit 1408fe385 set (honouring the maintainer's ruling on #8287).
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });

    expect(created.find((c) => c.object === 'sys_audit_log')?.row.tenant_id).toBe('org-A');
  });

  it('⛔ does not resolve the v16-removed `tenantId` alias', async () => {
    const { engine, fire, created } = makeEngine(AUDITED);
    installAuditWriters(engine as any, 'test.audit');

    // A session in the REMOVED dialect. The engine cannot produce one, so the
    // only way this shape reaches the writer is a caller that is itself broken
    // — and honouring it here would hide that. This pin goes red the day
    // `sess.tenantId` is reintroduced as a fallback arm. It used to be the ONLY
    // thing that would: `pnpm check:org-identifier` was anchored on the literal
    // receiver name `session` and scored zero on `sess`. Since #9691 that gate
    // resolves the receiver's PROVENANCE instead — a local filled from a
    // `.session` expression is a session whatever it is called — so the
    // reintroduction is caught in both places now. Keep this pin anyway: the
    // gate cannot see a wrong VALUE, only a removed-alias read.
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: { tenantId: 'org-B', userId: 'user-1' } as any,
    });

    expect(created.find((c) => c.object === 'sys_audit_log')?.row.tenant_id).toBeNull();
  });

  // ── the second site: the @mention notification scope ──────────────────
  //
  // Lower stakes than the audit stamp — it feeds `resolveWriteLocale` and the
  // emitted envelope's `organizationId` rather than a row behind an RLS wall —
  // but the same removed key, dead the same way. Note the ORDER here is
  // session-first and stays that way: commit 1408fe385 reasons about an AUDIT
  // ROW read through the record's own tenant wall, which is not what a mention
  // notification is. Only the key changes at this site.
  const setupMentions = (schemas: Record<string, string[] | Record<string, any>> = SINGLE_TENANT) => {
    const { engine, fire } = makeEngine(schemas);
    const emits: any[] = [];
    installAuditWriters(engine as any, 'test.audit', {
      getMessaging: () => ({
        emit: async (e: any) => {
          emits.push(e);
          return {};
        },
      }),
      // Recipient admission is pinned in `mention-recipient-gate.integration.test.ts`.
      admitMentionRecipients: async ({ mentions }) => [...mentions],
    });
    return { fire, emits };
  };

  const aComment = (extra: Record<string, any> = {}) => ({
    object: 'sys_comment',
    input: {},
    result: {
      id: 'c-1',
      thread_id: 'crm_lead:l-1',
      author_id: 'user-1',
      author_name: 'Alice',
      body: 'hello',
      mentions: '["user-2"]',
      ...extra,
    },
  });

  it('scopes the @mention notification to the session\'s organization', async () => {
    const { fire, emits } = setupMentions();

    await fire('afterInsert', {
      ...aComment(),
      session: { organizationId: 'org-1', userId: 'user-1' },
    });

    const mention = emits.find((e) => (e.topic === 'collab.mention' && !e.channels));
    expect(mention).toBeDefined();
    expect(mention.organizationId).toBe('org-1');
  });

  it('falls back to the comment row\'s organization when the session carries none', async () => {
    const { fire, emits } = setupMentions();

    // GREEN before and after — the fallback limb's order is unchanged.
    await fire('afterInsert', {
      ...aComment({ organization_id: 'org-2' }),
      session: {},
    });

    expect(emits.find((e) => (e.topic === 'collab.mention' && !e.channels))?.organizationId).toBe('org-2');
  });

  // The writer never decides who may see a mention on its own: with no
  // recipient gate composed, or a gate that fails, nothing is emitted.
  it('emits no @mention notification when no recipient gate is composed', async () => {
    const { engine, fire } = makeEngine(SINGLE_TENANT);
    const emits: any[] = [];
    installAuditWriters(engine as any, 'test.audit', {
      getMessaging: () => ({ emit: async (e: any) => { emits.push(e); return {}; } }),
    });
    await fire('afterInsert', { ...aComment(), session: { organizationId: 'org-1', userId: 'user-1' } });
    expect(emits.filter((e) => e.topic === 'collab.mention')).toEqual([]);
  });

  it('emits no @mention notification when the recipient gate fails', async () => {
    const { engine, fire } = makeEngine(SINGLE_TENANT);
    const emits: any[] = [];
    installAuditWriters(engine as any, 'test.audit', {
      getMessaging: () => ({ emit: async (e: any) => { emits.push(e); return {}; } }),
      admitMentionRecipients: async () => {
        throw new Error('permission store unavailable');
      },
    });
    await fire('afterInsert', { ...aComment(), session: { organizationId: 'org-1', userId: 'user-1' } });
    expect(emits.filter((e) => e.topic === 'collab.mention')).toEqual([]);
  });

  it('emits only to the recipients the gate admits, with the record as the gate\'s input', async () => {
    const { engine, fire } = makeEngine(SINGLE_TENANT);
    const emits: any[] = [];
    const asked: any[] = [];
    installAuditWriters(engine as any, 'test.audit', {
      getMessaging: () => ({ emit: async (e: any) => { emits.push(e); return {}; } }),
      admitMentionRecipients: async (input) => {
        asked.push(input);
        return ['user-2'];
      },
    });
    await fire('afterInsert', {
      ...aComment({ mentions: '["user-2","user-3"]' }),
      session: { organizationId: 'org-1', userId: 'user-1' },
    });
    // `onWithheld` is how the gate hands back whom it withheld (#27703); the
    // writer forwards that to the write's own listener, pinned beside the real gate.
    expect(asked).toEqual([
      {
        mentions: ['user-2', 'user-3'], threadId: 'crm_lead:l-1', actorId: 'user-1', organizationId: 'org-1', commentId: 'c-1',
        onWithheld: expect.any(Function),
      },
    ]);
    expect(emits.filter((e) => (e.topic === 'collab.mention' && !e.channels)).map((e) => e.audience)).toEqual([['user-2']]);
    // [#34729] The e-mail emit carries the same preview outside the platform: the same admitted audience.
    expect(emits.filter((e) => e.topic === 'collab.mention' && e.channels).map((e) => [e.audience, e.channels])).toEqual([
      [['user-2'], ['email']],
    ]);
  });
});

describe('[#21120] stored metadata body copies are redacted at write time', () => {
  const CRED = 'writer-cred-5d02';
  const dsBody = (cred = CRED) =>
    JSON.stringify({ name: 'ds', driver: 'turso', config: { url: 'libsql://db.turso.io', authToken: cred } });

  // sys_metadata is a stored-metadata-body table: a `type` + `metadata` row.
  const SCHEMAS = {
    ...SINGLE_TENANT,
    sys_metadata: ['id', 'name', 'type', 'scope', 'metadata'],
    sys_metadata_history: ['id', 'name', 'type', 'metadata'],
  };

  it('a sys_metadata create withholds the stored credential from new_value and the activity copy', async () => {
    const { engine, fire, created } = makeEngine(SCHEMAS);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'sys_metadata',
      input: { id: 'meta-1' },
      result: { id: 'meta-1', name: 'ds', type: 'datasource', scope: 'platform', metadata: dsBody() },
      session: { userId: 'admin-1' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    const activity = created.find((c) => c.object === 'sys_activity');
    expect(audit).toBeDefined();
    expect(JSON.stringify(audit!.row)).not.toContain(CRED);
    // The audit copy still records the change: type survives, the projected body is present.
    const newValue = JSON.parse(audit!.row.new_value);
    expect(newValue.type).toBe('datasource');
    expect(JSON.parse(newValue.metadata).config.authToken).toBeUndefined();
    expect(JSON.parse(newValue.metadata).config.url).toBe('libsql://db.turso.io');
    expect(JSON.stringify(activity!.row)).not.toContain(CRED);
  });

  it('a sys_metadata update records the change but withholds the rotated credential', async () => {
    const { engine, fire, created } = makeEngine(SCHEMAS);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'sys_metadata',
      input: { id: 'meta-1', data: { metadata: dsBody() } },
      previous: { id: 'meta-1', name: 'ds', type: 'datasource', metadata: dsBody('old-cred-0000') },
      result: { id: 'meta-1', name: 'ds', type: 'datasource', metadata: dsBody() },
      session: { userId: 'admin-1' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    // A credential rotation still produces a row (the values differ)…
    expect(audit).toBeDefined();
    // …with neither the old nor the new credential in it.
    expect(JSON.stringify(audit!.row)).not.toContain(CRED);
    expect(JSON.stringify(audit!.row)).not.toContain('old-cred-0000');
  });

  it('a credential-free sys_metadata body is copied intact (nothing to withhold)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMAS);
    installAuditWriters(engine as any, 'test.audit');
    const clean = JSON.stringify({ name: 'v', type: 'view', columns: ['a'] });
    await fire('afterInsert', {
      object: 'sys_metadata',
      input: { id: 'meta-2' },
      result: { id: 'meta-2', name: 'v', type: 'view', scope: 'platform', metadata: clean },
      session: { userId: 'admin-1' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(JSON.parse(audit!.row.new_value).metadata).toBe(clean);
  });
});

/**
 * [#21207] Exit two, fork three: a COPY never carries the stored content hash.
 *
 * The ledger snapshot and diff, and the activity copy, of a `sys_metadata` /
 * `sys_metadata_history` write used to copy the row's `checksum` (and the
 * history row's `previous_checksum`) whole — a hash over the stored body,
 * withheld credential material included, i.e. an offline verifier, at rest and
 * served to every ledger reader. The copy now drops both columns; the history
 * table itself remains the lineage. Every other column, and every other
 * object's `checksum`, is copied as before.
 */
describe('[#21207] stored metadata copies carry no content hash', () => {
  const HASH = `sha256:${'a'.repeat(64)}`;
  const PARENT = `sha256:${'b'.repeat(64)}`;
  const NEXT = `sha256:${'c'.repeat(64)}`;
  const SCHEMAS = {
    ...SINGLE_TENANT,
    sys_metadata: ['id', 'name', 'type', 'scope', 'metadata', 'checksum'],
    sys_metadata_history: ['id', 'name', 'type', 'metadata', 'checksum', 'previous_checksum'],
    file_blob: ['id', 'name', 'checksum'],
  };
  const view = (label: string) => JSON.stringify({ name: 'v', type: 'grid', label });
  const hashFree = (text: string) => {
    expect(text).not.toContain(HASH);
    expect(text).not.toContain(PARENT);
    expect(text).not.toContain(NEXT);
    expect(text).not.toMatch(/\\?"(previous_)?checksum\\?"/);
  };

  it('a sys_metadata create: neither the ledger snapshot nor the activity copy carries the hash', async () => {
    const { engine, fire, created } = makeEngine(SCHEMAS);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'sys_metadata',
      input: { id: 'meta-1' },
      result: { id: 'meta-1', name: 'v', type: 'view', scope: 'platform', metadata: view('one'), checksum: HASH },
      session: { userId: 'admin-1' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    const activity = created.find((c) => c.object === 'sys_activity');
    hashFree(JSON.stringify(audit!.row));
    hashFree(JSON.stringify(activity!.row));
    // The copy still records the change: the other columns survive.
    const newValue = JSON.parse(audit!.row.new_value);
    expect(newValue.type).toBe('view');
    expect(newValue.metadata).toBe(view('one'));
  });

  it('a sys_metadata update: the diff carries the body change and not the hash change', async () => {
    const { engine, fire, created } = makeEngine(SCHEMAS);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'sys_metadata',
      input: { id: 'meta-1', data: { metadata: view('two') } },
      previous: { id: 'meta-1', name: 'v', type: 'view', metadata: view('one'), checksum: HASH },
      result: { id: 'meta-1', name: 'v', type: 'view', metadata: view('two'), checksum: NEXT },
      session: { userId: 'admin-1' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit).toBeDefined();
    hashFree(JSON.stringify(audit!.row));
    expect(JSON.parse(audit!.row.new_value).metadata).toBe(view('two'));
    hashFree(JSON.stringify(created.find((c) => c.object === 'sys_activity')!.row));
  });

  it('a sys_metadata_history append: neither hash column is copied', async () => {
    const { engine, fire, created } = makeEngine(SCHEMAS);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'sys_metadata_history',
      input: { id: 'h-1' },
      result: { id: 'h-1', name: 'v', type: 'view', metadata: view('one'), checksum: NEXT, previous_checksum: PARENT },
      session: { userId: 'admin-1' },
    });
    for (const c of created) hashFree(JSON.stringify(c.row));
  });

  it('a history append whose change note quotes a hash: the copy keeps the note and withholds the quote', async () => {
    const { engine, fire, created } = makeEngine({ ...SCHEMAS, sys_metadata_history: [...SCHEMAS.sys_metadata_history, 'change_note'] });
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'sys_metadata_history',
      input: { id: 'h-2' },
      result: { id: 'h-2', name: 'v', type: 'view', metadata: view('one'), checksum: NEXT, change_note: `publish draft (hash ${NEXT})` },
      session: { userId: 'admin-1' },
    });
    for (const c of created) hashFree(JSON.stringify(c.row));
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(JSON.parse(audit!.row.new_value).change_note).toBe('publish draft (hash (withheld))');
  });

  it('a decision-audit note that quotes a hash (its rewrite, or a row written before) is copied withheld', async () => {
    const { engine, fire, created } = makeEngine({ ...SCHEMAS, sys_metadata_audit: ['id', 'code', 'note'] });
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'sys_metadata_audit',
      input: { id: 'd-1', data: { note: 'expected parent (withheld) but current is (withheld)' } },
      // adr0112-ok: D6b persisted audit column
      previous: { id: 'd-1', code: 'metadata_conflict', note: `expected parent ${PARENT} but current is ${HASH}` },
      // adr0112-ok: D6b persisted audit column
      result: { id: 'd-1', code: 'metadata_conflict', note: 'expected parent (withheld) but current is (withheld)' },
      session: {},
    });
    expect(created.length).toBeGreaterThan(0);
    for (const c of created) hashFree(JSON.stringify(c.row));
  });

  it('control: another object keeps its own checksum column in the copy', async () => {
    const { engine, fire, created } = makeEngine(SCHEMAS);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'file_blob',
      input: { id: 'f-1' },
      result: { id: 'f-1', name: 'blob', checksum: HASH },
      session: { userId: 'admin-1' },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(JSON.parse(audit!.row.new_value).checksum).toBe(HASH);
  });
});

/**
 * [ADR-0131 D9] An activity row about a record with no organization of its own
 * (a `sys_user`, a platform setting), written with no session organization (a
 * sign-up), takes the one the host derives — the `tenancy` service's Default
 * Organization under `single`. Under a wall none is derivable, and then no
 * activity row is written at all — never a NULL one (ruling 6257510973 item 3,
 * Q3 A); the ledger row still is. The ledger row's `tenant_id` is an
 * attribution of what the row is ABOUT (D7) and is not touched; a known
 * organization is never overridden.
 */
describe('audit writers — the activity row of an org-less record names the derivable organization (ADR-0131 D9)', () => {
  const ORG_LESS = { ...MULTI_TENANT, sys_user: ['id', 'name', 'email'] };
  const signUp = {
    object: 'sys_user',
    input: { id: 'usr-1' },
    result: { id: 'usr-1', name: 'Ada', email: 'ada@example.com' },
    session: {},
  };

  it('stamps the Default Organization under single, and leaves the ledger attribution alone', async () => {
    const { engine, fire, created } = makeEngine(ORG_LESS);
    installAuditWriters(engine as any, 'test.audit', { getDefaultOrganizationId: async () => 'org-default' });
    await fire('afterInsert', signUp);

    expect(created.find((c) => c.object === 'sys_activity')?.row.organization_id).toBe('org-default');
    expect(created.find((c) => c.object === 'sys_audit_log')?.row.tenant_id).toBeNull();
  });

  it('writes no activity row under a wall, nor when the host derives nothing or cannot answer — the ledger row still lands', async () => {
    for (const getDefaultOrganizationId of [async () => null, undefined, async () => { throw new Error('no tenancy'); }]) {
      const { engine, fire, created } = makeEngine(ORG_LESS);
      installAuditWriters(engine as any, 'test.audit', getDefaultOrganizationId ? { getDefaultOrganizationId } : {});
      await fire('afterInsert', signUp);
      expect(created.filter((c) => c.object === 'sys_activity')).toEqual([]);
      const ledger = created.filter((c) => c.object === 'sys_audit_log');
      expect(ledger).toHaveLength(1);
      expect(ledger[0]!.row).toMatchObject({ object_name: 'sys_user', record_id: 'usr-1', tenant_id: null });
    }
  });

  it('a record that names its organization still has its activity row under a wall, with that organization', async () => {
    const { engine, fire, created } = makeEngine({ ...ORG_LESS, crm_lead: ['id', 'name', 'organization_id'] });
    installAuditWriters(engine as any, 'test.audit', { getDefaultOrganizationId: async () => null });
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: {},
    });
    expect(created.filter((c) => c.object === 'sys_activity').map((c) => c.row.organization_id)).toEqual(['org-A']);
  });

  it('never overrides a known organization — the record\'s, then the session\'s — nor asks for one', async () => {
    let asked = 0;
    const getDefaultOrganizationId = async () => { asked += 1; return 'org-default'; };
    const { engine, fire, created } = makeEngine({ ...MULTI_TENANT, crm_lead: ['id', 'name', 'organization_id'] });
    installAuditWriters(engine as any, 'test.audit', { getDefaultOrganizationId });
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme', organization_id: 'org-A' },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-2' },
      result: { id: 'lead-2', name: 'Beta', organization_id: null },
      session: { organizationId: 'org-B', userId: 'user-1' },
    });
    const activities = created.filter((c) => c.object === 'sys_activity').map((c) => c.row.organization_id);
    expect(activities).toEqual(['org-A', 'org-B']);
    expect(asked).toBe(0);
  });
});

/**
 * [#30960] A SCIM connection's write names the connection, and only that write.
 *
 * plugin-auth hands every write of a SCIM protocol request to the engine as
 * `{ isSystem: true, actor: 'svc:scim:CONNECTION_ID' }` with no
 * `attributedUserId` (pinned at the engine by plugin-auth's
 * `scim-transaction-scope.test.ts`, which spells the same label), and the
 * engine surfaces it as `session.actor`. The ledger row then carries the
 * label on `actor`, the connection id alone as `metadata.scim_connection_id`,
 * and a null `user_id`: no human acted.
 */
describe('audit writers — a SCIM connection is the actor of its writes (#30960)', () => {
  const SCIM_ACTOR = 'svc:scim:okta-30960';

  it.each([
    ['the SCIM create', 'afterInsert', 'create', { result: { id: 'u_1', email: 'ann@example.com' } }],
    [
      'the deactivation’s ban update',
      'afterUpdate',
      'update',
      { previous: { id: 'u_1', banned: false }, result: { id: 'u_1', banned: true } },
    ],
    ['the delete', 'afterDelete', 'delete', { previous: { id: 'su_1', user_name: 'ann' }, result: { id: 'su_1' } }],
  ])('%s: actor names the connection, metadata carries its id, user_id stays null', async (_label, event, action, rows) => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    await fire(event, {
      object: action === 'delete' ? 'sys_scim_user' : 'sys_user',
      input: { id: (rows.result as { id: string }).id },
      ...rows,
      session: { isSystem: true, actor: SCIM_ACTOR },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.action).toBe(action);
    expect(audit?.row.actor).toBe(SCIM_ACTOR);
    expect(audit?.row.user_id).toBeNull();
    expect(JSON.parse(audit?.row.metadata)).toEqual({ scim_connection_id: 'okta-30960' });
  });

  it('another service principal’s row is unchanged: actor recorded, no metadata', async () => {
    for (const actor of ['svc:cloud-control', 'svc:flow:mirror_status', 'svc:scim']) {
      const { engine, fire, created } = makeEngine(SINGLE_TENANT);
      installAuditWriters(engine as any, 'test.audit');
      await fire('afterInsert', {
        object: 'crm_lead',
        input: { id: 'lead-1' },
        result: { id: 'lead-1', name: 'Acme' },
        session: { isSystem: true, actor },
      });
      const audit = created.find((c) => c.object === 'sys_audit_log');
      expect(audit?.row.actor, actor).toBe(actor);
      expect(audit?.row.metadata, actor).toBeUndefined();
    }
  });

  it('a user’s write carries no SCIM key even beside a SCIM label: the user is the actor', async () => {
    const { engine, fire, created } = makeEngine(SINGLE_TENANT);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'crm_lead',
      input: { id: 'lead-1' },
      result: { id: 'lead-1', name: 'Acme' },
      session: { userId: 'user-7', actor: SCIM_ACTOR },
    });
    const audit = created.find((c) => c.object === 'sys_audit_log');
    expect(audit?.row.actor).toBe('user-7');
    expect(audit?.row.user_id).toBe('user-7');
    expect(audit?.row.metadata).toBeUndefined();
  });
});

describe('audit writers — the ledger\'s own tamper evidence is excluded (ADR-0154 D4)', () => {
  // A checkpoint, an amendment or a signing key written through the generic
  // writer would write a ledger row, which the next sealing pass would seal
  // into a new checkpoint, which would write a row again; an expiry would
  // write ledger rows about its own deletes.
  const OBJECTS = {
    sys_audit_checkpoint: ['id', 'sealed_object', 'chain_key', 'tenant_id', 'sequence', 'root', 'seed_handle', 'signature'],
    sys_audit_amendment: ['id', 'kind', 'sealed_object', 'chain_key', 'tenant_id', 'row_id', 'signature'],
    sys_audit_signing_key: ['id', 'fingerprint', 'public_key', 'status', 'private_handle'],
  };
  const SCHEMA = {
    sys_audit_log: SINGLE_TENANT.sys_audit_log,
    sys_activity: SINGLE_TENANT.sys_activity,
    ...OBJECTS,
    crm_lead: ['id', 'name'],
  };

  it.each(Object.keys(OBJECTS))('writes NO audit/activity row for an insert or delete of %s', async (object) => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', { object, input: { id: 'x-1' }, result: { id: 'x-1' }, session: { isSystem: true } });
    await fire('afterDelete', { object, input: { id: 'x-1' }, previous: { id: 'x-1' }, result: { id: 'x-1' }, session: { isSystem: true } });
    expect(created, `${object} must not reach the audit ledger`).toEqual([]);
  });

  it('still audits a business write fired the same way (the skip stays narrow)', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', { object: 'crm_lead', input: { id: 'lead-1' }, result: { id: 'lead-1', name: 'Acme' }, session: { isSystem: true } });
    expect(created.map((c) => c.object)).toContain('sys_audit_log');
  });
});

describe('audit writers — an activity row never carries a platform-maintained column', () => {
  // The measured line was an organization rename on the workbench feed:
  // 「名称：Default Organization → 星海贸易有限公司; Search Index：空 → xinghai…」.
  // The `__search` companion (`provisionSearchCompanion`, objectql) is filled
  // by plugin-pinyin-search's `beforeUpdate` hook, so the write's after-row
  // carries it, and every hidden + readonly + system column the platform
  // stamps (the tenant column, the sync provenance columns) rides the diff the
  // same way. The activity row is what person-facing feeds draw; the ledger
  // row is the compliance record and keeps recording the change.
  const companion = { type: 'text', label: 'Search Index', hidden: true, readonly: true, system: true };
  const syncedAt = { type: 'datetime', label: 'Sync Pulled At', hidden: true, readonly: true, system: true };
  const SCHEMA = {
    ...SINGLE_TENANT,
    sys_activity: [...SINGLE_TENANT.sys_activity, 'changed_fields', 'milestone_key'],
    crm_account: {
      id: { type: 'text' },
      name: { type: 'text', label: 'Name' },
      queue: { type: 'text', label: 'Queue', hidden: true, readonly: false, system: true },
      __search: companion,
      _sync_pulled_at: syncedAt,
    },
  };

  async function renameWithCompanion() {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', {
      object: 'crm_account',
      input: { id: 'acc-1' },
      previous: { id: 'acc-1', name: 'Default Organization', __search: null, _sync_pulled_at: null, queue: null },
      result: {
        id: 'acc-1',
        name: '星海贸易有限公司',
        __search: 'xinghaimaoyiyouxiangongsi xhmyyxgs',
        _sync_pulled_at: '2026-12-08T02:44:57.206Z',
        queue: 'support',
      },
      session: { userId: 'user-1' },
    });
    const activity = created.find((c) => c.object === 'sys_activity')!.row;
    const audit = created.find((c) => c.object === 'sys_audit_log')!.row;
    return { activity, audit, metadata: JSON.parse(activity.metadata) };
  }

  it('leaves the companion and its kin out of the change, the code, the sentence and the stamp', async () => {
    const { activity, metadata } = await renameWithCompanion();
    for (const side of [metadata.old, metadata.new]) {
      expect(Object.keys(side)).not.toContain('__search');
      expect(Object.keys(side)).not.toContain('_sync_pulled_at');
    }
    const fields = metadata.summary_message.changes.map((c: { field: string }) => c.field);
    expect(fields).not.toContain('__search');
    expect(fields).not.toContain('_sync_pulled_at');
    expect(activity.summary).not.toContain('Search Index');
    expect(activity.summary).not.toContain('xhmyyxgs');
    expect(activity.changed_fields).not.toContain('__search');
  });

  it('keeps every other changed field, a hidden but writable system column included', async () => {
    const { activity, metadata } = await renameWithCompanion();
    expect(metadata.summary_message.changes.map((c: { field: string }) => c.field).sort()).toEqual(['name', 'queue']);
    expect(activity.changed_fields).toEqual(['name', 'queue']);
  });

  it('the ledger row still records the companion change', async () => {
    const { audit } = await renameWithCompanion();
    expect(JSON.parse(audit.new_value).__search).toBe('xinghaimaoyiyouxiangongsi xhmyyxgs');
  });

  it('a create snapshot carries no companion value either', async () => {
    const { engine, fire, created } = makeEngine(SCHEMA);
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterInsert', {
      object: 'crm_account',
      input: { id: 'acc-2' },
      result: { id: 'acc-2', name: '张伟', __search: 'zhangwei zw' },
      session: { userId: 'user-1' },
    });
    const activity = created.find((c) => c.object === 'sys_activity')!.row;
    expect(Object.keys(JSON.parse(activity.metadata).new)).not.toContain('__search');
  });
});

describe('audit writers — the working state of an import job (#44861)', () => {
  const JOB = { id: 'job-1', object_name: 'crm_lead', status: 'running', processed_rows: 200, undo_log: { created: ['a'], updated: [] } };
  const update = async (result: Record<string, unknown>, object = 'sys_import_job') => {
    const { engine, fire, created } = makeEngine({
      ...SINGLE_TENANT, sys_import_job: Object.keys(JOB), crm_lead: Object.keys(JOB),
    });
    installAuditWriters(engine as any, 'test.audit');
    await fire('afterUpdate', { object, input: { id: JOB.id }, previous: JOB, result: { ...JOB, ...result }, session: { userId: 'u_alice' } });
    return created.filter((c) => c.object === 'sys_audit_log').map((c) => c.row);
  };

  it('a write that only stores the undo log so far writes no row', async () => {
    expect(await update({ undo_log: { created: ['a', 'b'], updated: [] } })).toEqual([]);
  });

  it('a progress write records its counts and status, not the log', async () => {
    const [row] = await update({ processed_rows: 400, status: 'succeeded', undo_log: { created: ['a', 'b'], updated: [] } });
    expect(JSON.parse(row.old_value)).toEqual({ processed_rows: 200, status: 'running' });
    expect(JSON.parse(row.new_value)).toEqual({ processed_rows: 400, status: 'succeeded' });
  });

  it('a field of that name on another object is recorded', async () => {
    const [row] = await update({ undo_log: { created: [], updated: [] } }, 'crm_lead');
    expect(JSON.parse(row.new_value)).toEqual({ undo_log: { created: [], updated: [] } });
  });
});
