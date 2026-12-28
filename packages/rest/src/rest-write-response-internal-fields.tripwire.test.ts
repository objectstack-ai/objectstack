// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #8497 — THE TRIPWIRE, REST HALF: no response body an HTTP caller receives
// from a write carries an `internal: true` value.
//
// ## The property, and why it needed a second guard
//
// #7823 shipped `protocol.write-response-internal-fields.tripwire.test.ts`,
// which walks the protocol class's prototype for `*Data` faces. That guard is
// strong and is NOT replaced here — its runtime enumeration and its `leakyData`
// negative control stay exactly as they are. What it cannot do is see a write
// mouth that is not ON that class, and this server owns one: the cross-object
// transactional batch (`POST /batch`) reaches `ql.update` DIRECTLY, by a
// deliberate #3835-era choice, and pushes the returned row into `results`.
// The shared strip is applied there today — nothing leaks — but a prototype
// walk over another package's class is structurally incapable of proving it,
// and equally incapable of noticing the NEXT direct mouth.
//
// So the guarded property is stated at the boundary where it is actually true:
//
//     no response body an external caller receives from a write carries an
//     `internal: true` value
//
// …rather than "every `*Data` face on one class". Those two were the same set
// on the day the first tripwire was written; `POST /batch` is the standing
// proof they are not the same set by construction.
//
// ## How the enumeration catches a NEW route
//
// The route list is NOT hand-written. It is read off `RestServer.getRoutes()`
// at runtime — the same enumeration `rest-route-ledger.conformance.test.ts`
// audits this package's surface with. Every write-method route must carry a
// DISPOSITION below; a write route with no disposition FAILS the suite with
// instructions, so a new write surface cannot ship unexamined. Three
// dispositions, and the distinction between them is the whole point:
//
//   - `driven`         — a recipe below drives the route against a fixture
//                        whose stored rows carry a flagged sentinel, and the
//                        suite deep-scans the response body. MEASURED.
//   - `protocol-ingress` — the route's write goes through a protocol `*Data`
//                        face, so the strip is held by the #7823 tripwire.
//                        A reviewed claim about the code, recorded so it is
//                        visible and can be re-checked.
//   - `no-record-echo` — the body carries no record of a user data object
//                        (metadata items, receipts, verdicts, per-row import
//                        results, sharing grants). Reviewed claim.
//
// ⚠️ Only `driven` is a measurement. The other two are declarations, and they
// are here so that adding a write route forces an explicit decision rather
// than silently widening the surface — which is exactly the failure this file
// exists to prevent. When in doubt, DRIVE it.
//
// ## What each recipe proves
//
// The driver stores a flagged column on every row holding SENTINEL — the real
// shape of `sys_api_key.key` / `sys_session.token`, a stored secret the caller
// never sent. The engine's READ path strips it (unchanged by #7823); the
// engine's WRITE results carry it whole (that is #7823's whole point), so every
// write body below is one un-run strip away from leaking. Each driven route is
// scanned:
//
//   - SENTINEL anywhere in the response  → a mouth skipped the helper → RED
//   - CONTROL missing where a record was promised → the probe went blind → RED
//     (falsifiability: an exposure refusal or a 501 would otherwise satisfy
//     "no sentinel" with an empty body)
//
// Reverse-verified at authoring time, both halves, against the real code:
// deleting the strip from the `POST /batch` update arm turned this suite RED on
// exactly that route, and adding a SECOND unstripped direct `ql.insert` mouth
// to the batch create arm turned it RED again — then `git hash-object` proved
// the restored files byte-identical to their committed state.

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { omitInternalFieldsFromWriteResponse } from '@objectstack/core';
import { RestServer } from './rest-server.js';

/** The value that must NEVER appear in any write response. */
const SENTINEL = 'INTERNAL-SENTINEL-8497-NEVER-SERIALIZED';
/** The value that MUST appear wherever a record was promised (falsifiability). */
const CONTROL = 'CONTROL-VALUE-8497-RECORD-FLOWED';

/** The flagged column every stored row carries — the caller never sends it. */
const SECRET_FIELD = 'vault_secret';
/**
 * Credential-class columns every stored row carries, holding what the engine
 * would store: a `password` field's plaintext and a `secret` field's handle
 * ref. The engine masks both on read; every write response owes the same mask.
 */
const PASSWORD_FIELD = 'vault_password';
const TOKEN_FIELD = 'vault_token';
const CREDENTIAL_SENTINELS = ['PASSWORD-SENTINEL-NEVER-SERIALIZED', 'secret:HANDLE-SENTINEL-NEVER-SERIALIZED'];
const STORED_CREDENTIALS = { [PASSWORD_FIELD]: CREDENTIAL_SENTINELS[0], [TOKEN_FIELD]: CREDENTIAL_SENTINELS[1] };
const NEVER_SERIALIZED = [SENTINEL, ...CREDENTIAL_SENTINELS];
const leaks = (wire: string) => NEVER_SERIALIZED.filter((v) => wire.includes(v));

const VAULT = {
  name: 'vault',
  label: 'Vault',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text', primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' },
    [SECRET_FIELD]: { name: SECRET_FIELD, label: 'Secret', type: 'text', internal: true },
    [PASSWORD_FIELD]: { name: PASSWORD_FIELD, label: 'Password', type: 'password' },
    [TOKEN_FIELD]: { name: TOKEN_FIELD, label: 'Token', type: 'secret' },
  },
  // `clone` so the clone route is reachable; no `api`/`bulk` narrowing so the
  // ADR-0049 exposure gate resolves unrestricted and every bulk route is
  // reachable. A refusal here would show up as a BLIND probe (no CONTROL), not
  // as a false pass.
  enable: { clone: true, bulk: true },
};

/**
 * In-memory driver that stamps the flagged column on every stored row, the way
 * a hook or the platform mints `sys_api_key.key`. Copy-on-read, `RETURNING *`
 * write semantics — the same shape `rest-write-response-formula.test.ts` uses.
 */
function memoryDriver() {
  const rows = new Map<string, Map<string, Record<string, unknown>>>();
  const table = (o: string) => {
    let t = rows.get(o);
    if (!t) { t = new Map(); rows.set(o, t); }
    return t;
  };
  let seq = 0;
  const matches = (row: Record<string, unknown>, where: unknown) => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
      if (k.startsWith('$')) continue;
      const want = (v && typeof v === 'object' && '$eq' in (v as Record<string, unknown>))
        ? (v as Record<string, unknown>).$eq
        : v;
      if ((row[k] ?? null) !== (want ?? null)) return false;
    }
    return true;
  };
  const driver = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(object: string, ast: { where?: unknown }) {
      return Array.from(table(object).values()).filter((r) => matches(r, ast?.where)).map((r) => ({ ...r }));
    },
    async findOne(object: string, ast: { where?: unknown }) {
      for (const r of table(object).values()) if (matches(r, ast?.where)) return { ...r };
      return null;
    },
    async create(object: string, data: Record<string, unknown>) {
      seq += 1;
      const id = (data.id as string) ?? `r_${seq}`;
      // The stored secret the caller never sent — present on every row.
      const row = { ...data, id, [SECRET_FIELD]: SENTINEL, ...STORED_CREDENTIALS };
      table(object).set(id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const t = table(object);
      const cur = t.get(id);
      if (!cur) return null;
      const next = { ...cur, ...data, id, [SECRET_FIELD]: SENTINEL, ...STORED_CREDENTIALS };
      t.set(id, next);
      return { ...next };
    },
    async delete(object: string, id: string) { return table(object).delete(id); },
    async upsert(object: string, data: Record<string, unknown>) { return this.create(object, data); },
    async count(object: string, ast: { where?: unknown }) { return (await this.find(object, ast)).length; },
    async bulkCreate(object: string, list: Record<string, unknown>[]) {
      const out = [];
      for (const r of list) out.push(await this.create(object, r));
      return out;
    },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return driver;
}

function createMockServer() {
  return {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
    listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
}

function makeRes() {
  const res: Record<string, unknown> = { statusCode: 200, body: undefined };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn((b: unknown) => { res.body = b; return res; });
  res.header = vi.fn(() => res);
  res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn(); res.send = vi.fn();
  return res;
}

/**
 * A REAL engine, a REAL protocol, and the REAL registered routes. Nothing about
 * the write path is hand-built here: the point is to measure what an HTTP
 * caller receives, so every layer between the driver and `res.json` must be the
 * shipped one. `objectQLProvider` (positional arg #8) is what makes
 * `POST /batch` — the direct-`ql.update` mouth this file exists for — reachable
 * rather than answering 501.
 */
async function bootRest() {
  const engine = new ObjectQL();
  engine.registerDriver(memoryDriver() as never, true);
  await engine.init();
  engine.registry.registerObject(VAULT as never, 'tripwire-8497');
  const protocol = new ObjectStackProtocolImplementation(engine as never);
  const rest = new RestServer(
    createMockServer() as never,
    protocol as never,
    { api: { requireAuth: false } } as never,
    undefined, undefined, undefined, undefined,
    (async () => engine) as never,
  );
  (rest as unknown as { resolveExecCtx: () => Promise<unknown> }).resolveExecCtx =
    async () => ({ userId: 'u1' });
  rest.registerRoutes();
  return { rest, engine };
}

type Booted = Awaited<ReturnType<typeof bootRest>>;

async function call(booted: Booted, method: string, path: string, req: Record<string, unknown>) {
  const route = (booted.rest.getRoutes() as Array<{
    method: string; path: string; handler: (rq: unknown, rs: unknown) => Promise<void>;
  }>).find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`${method} ${path} route not registered`);
  const res = makeRes();
  await route.handler({ method, params: {}, query: {}, body: {}, headers: {}, ...req }, res);
  return res as unknown as { statusCode: number; body: unknown };
}

/** Seed one stored row (secret included, by the driver) and return its id. */
async function seed(booted: Booted, id = 'row-1') {
  await (booted.engine as unknown as {
    insert: (o: string, d: unknown) => Promise<unknown>;
  }).insert('vault', { id, name: CONTROL });
  return id;
}

const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

type Disposition =
  /** Driven below and scanned. `expectRecord`: the body promises a record. */
  | { kind: 'driven'; expectRecord: boolean; invoke: (b: Booted) => Promise<{ body: unknown }> }
  /** Writes through a protocol `*Data` face — held by the #7823 tripwire. */
  | { kind: 'protocol-ingress'; why: string }
  /** Body carries no record of a user data object. */
  | { kind: 'no-record-echo'; why: string };

const D = '/api/v1/data';

const DISPOSITIONS: Record<string, Disposition> = {
  // ── DRIVEN: the data plane, where a user-object record rides the body ─────
  [`POST ${D}/:object`]: {
    kind: 'driven', expectRecord: true,
    invoke: (b) => call(b, 'POST', `${D}/:object`, {
      params: { object: 'vault' }, body: { name: CONTROL },
    }),
  },
  [`PATCH ${D}/:object/:id`]: {
    kind: 'driven', expectRecord: true,
    invoke: async (b) => call(b, 'PATCH', `${D}/:object/:id`, {
      params: { object: 'vault', id: await seed(b) }, body: { name: CONTROL },
    }),
  },
  [`POST ${D}/:object/:id/clone`]: {
    kind: 'driven', expectRecord: true,
    invoke: async (b) => call(b, 'POST', `${D}/:object/:id/clone`, {
      params: { object: 'vault', id: await seed(b) }, body: {},
    }),
  },
  [`POST ${D}/:object/createMany`]: {
    kind: 'driven', expectRecord: true,
    // Body IS the records array on this route.
    invoke: (b) => call(b, 'POST', `${D}/:object/createMany`, {
      params: { object: 'vault' }, body: [{ name: CONTROL }, { name: 'second' }],
    }),
  },
  [`POST ${D}/:object/updateMany`]: {
    kind: 'driven', expectRecord: true,
    invoke: async (b) => call(b, 'POST', `${D}/:object/updateMany`, {
      params: { object: 'vault' },
      body: { records: [{ id: await seed(b), data: { name: CONTROL } }] },
    }),
  },
  [`POST ${D}/:object/batch`]: {
    kind: 'driven', expectRecord: true,
    invoke: (b) => call(b, 'POST', `${D}/:object/batch`, {
      params: { object: 'vault' },
      body: { operation: 'create', records: [{ data: { name: CONTROL } }], options: {} },
    }),
  },
  // ⭐ THE MOUTH THIS FILE EXISTS FOR: cross-object batch, whose update arm
  //    calls `ql.update` DIRECTLY (not through a protocol `*Data` face) and
  //    pushes the returned row into `results`.
  'POST /api/v1/batch': {
    kind: 'driven', expectRecord: true,
    invoke: async (b) => {
      const id = await seed(b);
      return call(b, 'POST', '/api/v1/batch', {
        body: {
          operations: [
            { object: 'vault', action: 'create', data: { name: CONTROL } },
            { object: 'vault', action: 'update', id, data: { name: CONTROL } },
          ],
        },
      });
    },
  },
  // Receipts, driven anyway: a future receipt that starts echoing the row is
  // caught the day it does.
  [`DELETE ${D}/:object/:id`]: {
    kind: 'driven', expectRecord: false,
    invoke: async (b) => call(b, 'DELETE', `${D}/:object/:id`, {
      params: { object: 'vault', id: await seed(b) },
    }),
  },
  [`POST ${D}/:object/deleteMany`]: {
    kind: 'driven', expectRecord: false,
    invoke: async (b) => call(b, 'POST', `${D}/:object/deleteMany`, {
      params: { object: 'vault' }, body: { ids: [await seed(b)] },
    }),
  },
  // A READ over POST. Driven because it is the one place the engine's read-path
  // strip is asserted from this boundary: if that strip ever regressed, the
  // write-side result would be indistinguishable from a read-side one.
  [`POST ${D}/:object/query`]: {
    kind: 'driven', expectRecord: true,
    invoke: async (b) => {
      await seed(b);
      return call(b, 'POST', `${D}/:object/query`, { params: { object: 'vault' }, body: {} });
    },
  },
  // [#44103] A READ over POST too. The rows leave on the stream, not through
  // `res.json`, so what was written is what is scanned.
  [`POST ${D}/:object/export`]: {
    kind: 'driven', expectRecord: true,
    invoke: async (b) => {
      await seed(b);
      const res = await call(b, 'POST', `${D}/:object/export`, { params: { object: 'vault' }, body: { format: 'json' } });
      const { write } = res as unknown as { write: ReturnType<typeof vi.fn> };
      return { body: [res.body, ...write.mock.calls.map(([chunk]) => chunk)] };
    },
  },
  // [#27627] A READ over POST as well: the record page payload's `record` is
  // `getData`'s answer, so the same read-path strip is asserted here.
  [`POST ${D}/:object/:id/page`]: {
    kind: 'driven', expectRecord: true,
    invoke: async (b) => {
      const id = await seed(b);
      return call(b, 'POST', `${D}/:object/:id/page`, { params: { object: 'vault', id }, body: {} });
    },
  },

  // ── PROTOCOL INGRESS: the body's values come off a protocol `*Data` answer ─
  // [#22437] This route used to 201 `createData`'s whole answer. It now answers
  // the created id, plus (#28005) the values of the engine-generated fields the
  // form's thank-you panel names, read off `createData`'s `record` — the row
  // that face already strips of `internal: true` fields (#7823). Both are
  // pinned in `public-form-submit-answer.test.ts`; no other stored value rides
  // the body.
  'POST /api/v1/forms/:slug/submit': {
    kind: 'protocol-ingress',
    why: 'Public form submit answers the created id plus the panel-named runtime-owned values, read off createData\'s stripped record.',
  },

  // ── NO RECORD ECHO: no user-object record in the body ─────────────────────
  // Metadata plane: bodies carry metadata ITEMS. `internal: true` is a field
  // flag on a data object's field, and a metadata item is not a data record.
  'POST /api/v1/meta/_migrate-stored': { kind: 'no-record-echo', why: 'Metadata plane: migration receipt.' },
  // [#37770] A READ over POST: each entry is the asked id plus the lock's two
  // closed enums (`lockSource`, `lockReason`) or `locked: false | null`.
  [`POST ${D}/:object/locks`]: {
    kind: 'no-record-echo',
    why: 'Record lock page read: the asked ids and closed lock enums, never a stored field value.',
  },
  // [#30675] Writes a data object's rows, but answers only the run's report:
  // counts, a few record ids, and per-row failure sentences — no stored value.
  'POST /api/v1/meta/_migrate-record-currency-codes': {
    kind: 'no-record-echo',
    why: 'Backfill report: counts, sample record ids and failure sentences, never a stored field value.',
  },
  // [ADR-0158 U7 R1] Its twin answers the same shape, plus each distinct stored
  // unit text of the field it converts (the operator maps those): a unit code
  // field's own value, never another field's, and no row.
  'POST /api/v1/meta/_migrate-unit-codes': {
    kind: 'no-record-echo',
    why: 'Backfill report: counts, sample record ids, failure sentences and the converted unit code field\'s distinct stored texts, never a row.',
  },
  'PUT /api/v1/meta/:type/:name': { kind: 'no-record-echo', why: 'Metadata plane: metadata item, not a data record.' },
  'DELETE /api/v1/meta/:type/:name': { kind: 'no-record-echo', why: 'Metadata plane: delete receipt.' },
  'POST /api/v1/meta/:type/:name/publish': { kind: 'no-record-echo', why: 'Metadata plane: publish receipt.' },
  'POST /api/v1/meta/:type/:name/rollback': { kind: 'no-record-echo', why: 'Metadata plane: rollback receipt.' },
  // [commit 7986d973f] `PUT /api/v1/meta/:type/:section/:name` had a disposition here
  // until the compound-name arity was retired. Removed rather than kept: this
  // file's own stale-entry check treats a disposition for a route that no
  // longer exists as a defect, which is exactly the right reading.

  'POST /api/v1/email/send': { kind: 'no-record-echo', why: 'Send receipt (message id / status), no object row.' },
  'POST /api/v1/email/render': {
    kind: 'no-record-echo',
    why: 'Rendered email template faces (subject, html, text) over the caller\'s own sample values, plus the version and draft verdict; reads no record and writes nothing.',
  },

  // Sharing: the bodies are SHARE GRANTS on the sharing surface, not rows of
  // the `:object` in the path — `svc.grant(...)`'s return, 201'd verbatim.
  [`POST ${D}/:object/:id/shares`]: { kind: 'no-record-echo', why: 'Sharing service grant row, not a row of `:object`.' },
  [`DELETE ${D}/:object/:id/shares/:shareId`]: { kind: 'no-record-echo', why: 'Revoke receipt.' },
  'POST /api/v1/sharing/rules': { kind: 'no-record-echo', why: 'Sharing RULE (metadata), not a data record.' },
  'DELETE /api/v1/sharing/rules/:idOrName': { kind: 'no-record-echo', why: 'Rule delete receipt.' },
  'POST /api/v1/sharing/rules/:idOrName/evaluate': { kind: 'no-record-echo', why: 'Evaluation verdict (ids/counts).' },

  // Approvals: every arm answers the approval REQUEST/step state machine.
  'POST /api/v1/approvals/requests/:id/approve': { kind: 'no-record-echo', why: 'Approval request state, not the target row.' },
  'POST /api/v1/approvals/requests/:id/reject': { kind: 'no-record-echo', why: 'Approval request state.' },
  'POST /api/v1/approvals/requests/:id/recall': { kind: 'no-record-echo', why: 'Approval request state.' },
  'POST /api/v1/approvals/requests/:id/revise': { kind: 'no-record-echo', why: 'Approval request state.' },
  'POST /api/v1/approvals/requests/:id/resubmit': { kind: 'no-record-echo', why: 'Approval request state.' },
  'POST /api/v1/approvals/requests/:id/reassign': { kind: 'no-record-echo', why: 'Approval request state.' },
  'POST /api/v1/approvals/requests/:id/remind': { kind: 'no-record-echo', why: 'Reminder receipt.' },
  'POST /api/v1/approvals/requests/:id/request-info': { kind: 'no-record-echo', why: 'Approval request state.' },
  'POST /api/v1/approvals/requests/:id/comment': { kind: 'no-record-echo', why: 'Approval comment row.' },
  'POST /api/v1/approvals/records/:object/locks': { kind: 'no-record-echo', why: 'A READ over POST: `{ recordId, locked, lockSource? }` per id, no field of the row.' },

  'POST /api/v1/analytics/dataset/query': { kind: 'no-record-echo', why: 'A READ (aggregated dataset) over POST.' },
  'POST /api/v1/analytics/dataset/query/batch': { kind: 'no-record-echo', why: 'A READ (aggregated datasets, one answer entry per query) over POST.' },

  'POST /api/v1/security/suggested-bindings/:id/confirm': { kind: 'no-record-echo', why: 'Binding receipt.' },
  'POST /api/v1/security/suggested-bindings/:id/dismiss': { kind: 'no-record-echo', why: 'Dismissal receipt.' },
  'POST /api/v1/security/suggested-bindings/:id/reopen': { kind: 'no-record-echo', why: 'Re-open receipt.' },
  'POST /api/v1/security/explain': { kind: 'no-record-echo', why: 'Permission explanation verdict.' },
  'POST /api/v1/security/company-coverage': { kind: 'no-record-echo', why: 'Names the companies posts cover: business-unit ids and names the caller may read. Writes nothing.' },
  // [#30205] The hand-over answers per-field counts and failed row ids, never a record.
  'POST /api/v1/security/users/:id/assigned-work/transfer': { kind: 'no-record-echo', why: 'Transfer report: per-field counts and failed row ids (id, code, refusal sentence), never a record body.' },

  // [#35402] The Change Owner doors answer the record's new owner, or a
  // per-row report of failed ids — never the record they wrote.
  [`POST ${D}/:object/:id/change-owner`]: { kind: 'no-record-echo', why: 'Change Owner receipt: object, id, the new owner id or queue and whether the owner was notified; never a record body.' },
  [`POST ${D}/:object/move-company`]: { kind: 'no-record-echo', why: 'Company move report: counts, moved ids with the company each was in, and failed row ids (id, code, refusal sentence), never a record body.' },
  [`POST ${D}/:object/move-company/preview`]: { kind: 'no-record-echo', why: 'Company move preview: counts per company and the companies on offer (id, name); writes nothing and answers no record.' },
  [`POST ${D}/:object/move-company/default`]: { kind: 'no-record-echo', why: 'The company a new record would be given and the ones on offer (id, name); writes nothing and answers no record, the posted one included.' },
  [`POST ${D}/sys_business_unit/company-change/preview`]: { kind: 'no-record-echo', why: 'What another kind or parent of business units would do: company names, people ids and counts per object; writes nothing and answers no record.' },
  [`POST ${D}/:object/change-owner`]: { kind: 'no-record-echo', why: 'Change Owner report: per-field count and failed row ids (id, code, refusal sentence), never a record body.' },

  // [#30237] The recycle bin's acts answer receipts: the restore's is read
  // field by field (`restoreReceipt`), so a row written back is named by its
  // object and id, never served.
  [`POST ${D}/:object/recycle-bin/:entryId/restore`]: { kind: 'no-record-echo', why: 'Restore receipt: the entry, the master row id, every row written back as { object, id }, and the re-linked count; never a record body.' },
  [`DELETE ${D}/:object/recycle-bin/:entryId`]: { kind: 'no-record-echo', why: 'Purge receipt.' },
  [`DELETE ${D}/:object/recycle-bin`]: { kind: 'no-record-echo', why: 'Empty receipt: the removed count.' },

  // Import: per-row RECEIPTS (row number, action, id, warnings/errors) plus
  // counts — measured, the written row is never spread into a result.
  [`POST ${D}/:object/import`]: { kind: 'no-record-echo', why: 'Import summary: counts + per-row receipts, never the written row.' },
  [`POST ${D}/:object/import/jobs`]: { kind: 'no-record-echo', why: 'Job handle (id/status).' },
  [`POST ${D}/import/jobs/:jobId/cancel`]: { kind: 'no-record-echo', why: 'Job state receipt.' },
  [`POST ${D}/import/jobs/:jobId/undo`]: { kind: 'no-record-echo', why: 'Undo summary: counts + per-row `failures` (record id, action, code, refusal sentence), never a record body.' },
};

const keyOf = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

describe('#8497 tripwire: no REST write response carries an `internal: true` value or a credential-class stored value', () => {
  it('the enumeration is real: it sees the direct-engine mouth this guard exists for', async () => {
    const { rest } = await bootRest();
    const writes = (rest.getRoutes() as Array<{ method: string; path: string }>)
      .filter((r) => WRITE_METHODS.includes(r.method))
      .map(keyOf);
    expect(writes).toEqual(expect.arrayContaining([
      'POST /api/v1/batch',        // the cross-object direct `ql.update` mouth
      `POST ${D}/:object`,
      `PATCH ${D}/:object/:id`,
    ]));
    // A surface this small would mean the boot registered almost nothing and
    // every "no sentinel" below would be vacuous.
    expect(writes.length).toBeGreaterThan(20);
  }, 60_000);

  it('every write route has a disposition — a NEW write surface must register here', async () => {
    const { rest } = await bootRest();
    const writes = (rest.getRoutes() as Array<{ method: string; path: string }>)
      .filter((r) => WRITE_METHODS.includes(r.method))
      .map(keyOf);
    const missing = writes.filter((k) => !(k in DISPOSITIONS));
    expect(
      missing,
      `New REST write route(s) with no #8497 disposition: ${missing.join(', ')}. `
      + 'Every route that answers an external caller with a write response owes '
      + 'the `internal: true` guarantee (#7728/#7823). If the body can carry a '
      + 'record of a user data object, route it through '
      + '`omitInternalFieldsFromWriteResponse` (@objectstack/core) and add a '
      + '`driven` recipe here. If it cannot, say so with a `no-record-echo` / '
      + '`protocol-ingress` disposition and a reason — an explicit decision, '
      + 'never silence.',
    ).toEqual([]);
    // …and no dead entries for routes that no longer exist.
    const stale = Object.keys(DISPOSITIONS).filter((k) => !writes.includes(k));
    expect(stale, `Dispositions for write routes that no longer exist: ${stale.join(', ')}`).toEqual([]);
  }, 60_000);

  for (const [key, disposition] of Object.entries(DISPOSITIONS)) {
    if (disposition.kind !== 'driven') continue;
    it(`${key}: response never carries the internal or credential sentinels${disposition.expectRecord ? ', and really returned a record' : ''}`, async () => {
      const booted = await bootRest();
      const res = await disposition.invoke(booted);
      const wire = JSON.stringify(res.body ?? null);
      expect(leaks(wire), `${key} leaked an internal or credential-class field: ${wire}`).toEqual([]);
      if (disposition.expectRecord) {
        expect(
          wire.includes(CONTROL),
          `${key} returned no record at all — the probe is blind (refusal? 501?): ${wire}`,
        ).toBe(true);
      }
    }, 60_000);
  }

  it('the fixture is honest: the stored row really does carry the flagged value', async () => {
    // Without this, every "no sentinel" above could be true because the secret
    // was never stored — the blindness that makes a guard worthless.
    const booted = await bootRest();
    const id = await seed(booted);
    const raw = await (booted.engine as unknown as {
      update: (o: string, d: unknown, opt: unknown) => Promise<Record<string, unknown>>;
    }).update('vault', { name: CONTROL }, { where: { id } });
    // The engine's WRITE result is whole — that is exactly what #7823 chose,
    // and exactly why every mouth above must strip.
    expect(raw[SECRET_FIELD]).toBe(SENTINEL);
    expect(raw[PASSWORD_FIELD]).toBe(CREDENTIAL_SENTINELS[0]);
    expect(raw[TOKEN_FIELD]).toBe(CREDENTIAL_SENTINELS[1]);
  }, 60_000);

  it('POST /api/v1/batch update arm applies the rules even when the protocol has no helper method', async () => {
    // The arm must not depend on an optional protocol method: a protocol
    // occupant without it would otherwise skip both rules silently.
    const booted = await bootRest();
    const protocol = (booted.rest as unknown as { protocol: Record<string, unknown> }).protocol;
    Object.defineProperty(protocol, 'omitInternalWriteFields', { value: undefined, configurable: true });
    const id = await seed(booted);
    const res = await call(booted, 'POST', '/api/v1/batch', {
      body: { operations: [{ object: 'vault', action: 'update', id, data: { name: CONTROL } }] },
    });
    const wire = JSON.stringify(res.body ?? null);
    expect(leaks(wire), wire).toEqual([]);
    expect(wire.includes(CONTROL), wire).toBe(true);
  }, 60_000);

  it('NEGATIVE CONTROL: the machinery goes red on a direct engine mouth that skips the helper', async () => {
    // A future author adds a second direct `ql.*` write mouth beside the batch
    // arm and forgets the strip. Reproduce that mouth here — same engine, same
    // object, same response shape — and prove both halves without touching the
    // shipped server.
    const booted = await bootRest();
    const id = await seed(booted);
    const leakyMouth = async () => {
      const updated = await (booted.engine as unknown as {
        update: (o: string, d: unknown, opt: unknown) => Promise<Record<string, unknown>>;
      }).update('vault', { name: CONTROL }, { where: { id } });
      return { results: [updated] }; // straight into the response body
    };

    const leaked = await leakyMouth();
    expect(leaks(JSON.stringify(leaked))).toEqual(NEVER_SERIALIZED); // half 1: the scan bites

    // half 2: the shared helper is exactly what closes it.
    omitInternalFieldsFromWriteResponse(VAULT, leaked.results);
    expect(leaks(JSON.stringify(leaked))).toEqual([]);
    expect(JSON.stringify(leaked).includes(CONTROL)).toBe(true); // …and the record survives
  }, 60_000);
});
