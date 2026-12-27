// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0153 D11, #32063] A pull job saved through the metadata API runs, on a
// REAL booted stack: `PUT /meta/job/<name>` → the store → the job service →
// the connector's HTTP call → the import runner → the rows a client reads.
//
// Before, `job` was a code-only type: the save answered `403 NOT_CREATABLE`,
// because nothing carried a stored job to the scheduler.
//
// Pinned here, over one database file:
//
//   1. a saved job runs on its own schedule with no restart, and its rows land;
//   2. saved again with another cadence, the new one runs and the old one stops;
//   3. a draft changes nothing until it is published;
//   4. deleted, it never runs again;
//   5. after a restart it is scheduled again;
//   6. a job with a `body` or a `handler`, alone or beside a `pull`, is refused
//      and nothing is stored;
//   7. with scheduled work switched off the save answers 200, says the job is not
//      scheduled, and schedules nothing;
//   8. under each walled posture a job that declares no organization is refused,
//      as is one naming an organization that does not exist, which a draft may
//      name; its publish then answers that the job is not scheduled, and why;
//   9. under each walled posture an organization's own metadata author cannot
//      save a job at all, so none can write into another organization;
//  10. a row left over beside a packaged job of its name never runs, and no
//      delete removes it while a package ships the name;
//  11. two packages may each hold a job of one name: each write is answered for
//      its own, and the read, history and rollback serve the package they name;
//      they and the delete refuse the bare name and name both;
//  12. a package's draft publish names a published job that is not scheduled;
//  13. one name in one package is one job, whichever organization it names: a
//      save for a second organization moves it, and the answer says so.

import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type BootOptions, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.syncjobs';
const BASE = 'com.dogfood.syncjobsbase';
const JOB = 'syncjobs_orders';
const KEY = `runtime:${BASE}:${JOB}`;
const MAPPING = 'syncjobs_orders_pull';
const HOUR = 3_600_000;
const TICK = 300;
const SYS = { isSystem: true } as const;

/** The upstream every pull calls: one row per call, so each run leaves a row of its own. */
let upstream: Server;
let calls = 0;
let origin = '';

const app = (more: Record<string, unknown> = {}) => defineStack({
  manifest: { id: HOST, namespace: 'syncjobs', version: '0.0.0', type: 'app', name: 'Stored pull jobs fixture' },
  objects: [{
    name: 'syncjobs_order', label: 'Order', sharingModel: 'public_read_write', managedBy: 'synced',
    fields: { external_id: { type: 'text', label: 'External id' } },
  }],
  connectors: [{ name: 'syncjobs_api', label: 'Orders API', type: 'api', provider: 'rest', providerConfig: { baseUrl: origin } }],
  ...more,
} as never);

const mapping = {
  name: MAPPING, label: 'Orders', targetObject: 'syncjobs_order',
  fieldMapping: [{ source: 'id', target: 'external_id' }],
  mode: 'upsert', upsertKey: ['external_id'],
  connectorSource: { connector: 'syncjobs_api', action: 'request', input: { method: 'GET', path: '/orders' }, recordsPath: 'body.orders' },
};
const job = (intervalMs: number, more: Record<string, unknown> = {}) => ({
  name: JOB, label: 'Orders', schedule: { type: 'interval', intervalMs }, pull: { mapping: MAPPING }, ...more,
});

interface Answer { status: number; body: any }
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

let stack: VerifyStack | undefined;
let token = '';
let dir = '';
const saved: Record<string, string | undefined> = {};

async function call(method: string, path: string, body?: unknown, as = token): Promise<Answer> {
  const res = await stack!.apiAs(as, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const save = (body: unknown, query = '', as = token) => call('PUT', `/meta/job/${JOB}?package=${BASE}${query}`, body, as);
/** A refusal's code and sentence, whichever envelope the door answers in. */
const refusal = (answer: Answer) => ({
  code: answer.body?.error?.code ?? answer.body?.code,
  message: String(answer.body?.error?.message ?? answer.body?.message ?? answer.body?.error ?? ''),
});
const projection = (answer: Answer) => (answer.body?.data ?? answer.body)?.projectionApplied;
const scheduled = async (): Promise<string[]> =>
  (await (stack!.kernel.getService('job') as { listJobs(): Promise<string[]> }).listJobs()).filter((name) => name.startsWith('runtime:'));
const stored = async (): Promise<Array<Record<string, unknown>>> =>
  (await stack!.kernel.getServiceAsync('objectql') as any).find('sys_metadata', { where: { type: 'job', name: JOB }, context: SYS });
async function until(what: string, holds: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await settle(50)) if (await holds()) return;
  throw new Error(`timed out waiting for ${what}`);
}

async function boot(opts: BootOptions = {}, more: Record<string, unknown> = {}): Promise<void> {
  stack = await bootStack(app(more) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()], ...opts } as never);
  token = await stack.signIn();
}
async function author(): Promise<void> {
  const base = await call('POST', '/packages', { id: BASE, name: 'syncjobs', namespace: 'syncjobs', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
  expect(base.status, JSON.stringify(base.body)).toBe(201);
  const map = await call('PUT', `/meta/mapping/${MAPPING}?package=${BASE}`, mapping);
  expect(map.status, JSON.stringify(map.body)).toBe(200);
}

beforeAll(async () => {
  upstream = createServer((_req, res) => {
    calls += 1;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ orders: [{ id: `order-${calls}` }] }));
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});
afterAll(() => { upstream.close(); });

beforeEach(() => {
  for (const key of [SCHEDULED_WORK_ENV, 'OS_TENANCY_POSTURE']) saved[key] = process.env[key];
  process.env[SCHEDULED_WORK_ENV] = 'true';
  dir = mkdtempSync(join(tmpdir(), 'dogfood-stored-pull-jobs-'));
});
afterEach(async () => {
  await stack?.stop();
  stack = undefined;
  for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  rmSync(dir, { recursive: true, force: true });
});

describe('a pull job saved through the metadata API', () => {
  it('runs without a restart, follows its edits, stops on delete, and is scheduled again by a restart', async () => {
    const databaseFile = join(dir, 'app.db');
    await boot({ databaseFile });
    await author();

    // 1. Saved, it runs on its own schedule.
    const created = await save(job(TICK));
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(projection(created)).toEqual({ success: true });
    expect(await scheduled()).toEqual([KEY]);
    const before = calls;
    await until('two runs of the saved job', () => calls >= before + 2);
    await until('its rows', async () => {
      const rows = await call('GET', '/data/syncjobs_order');
      return JSON.stringify(rows.body).includes('order-');
    });

    // 3. A draft of another cadence changes nothing.
    const drafted = await save(job(HOUR), '&mode=draft');
    expect(drafted.status, JSON.stringify(drafted.body)).toBe(200);
    const atDraft = calls;
    await until('the published cadence to go on under a draft', () => calls >= atDraft + 2);

    // 2 + 3. Published, the slow cadence is the one that runs: the fast one stops.
    const published = await call('POST', `/meta/job/${JOB}/publish?package=${BASE}`, {});
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(projection(published)).toEqual({ success: true });
    await settle(TICK);
    const slow = calls;
    await settle(TICK * 5);
    expect(calls).toBe(slow);
    expect(await scheduled()).toEqual([KEY]);

    // …and back to the fast one.
    expect((await save(job(TICK))).status).toBe(200);
    await until('the new cadence', () => calls >= slow + 2);

    // 5. A restart over the same database schedules it with no write.
    await stack!.stop();
    stack = undefined;
    const down = calls;
    await settle(TICK * 3);
    expect(calls).toBe(down);
    await boot({ databaseFile });
    expect(await scheduled()).toEqual([KEY]);
    await until('a run after the restart', () => calls > down);

    // 4. Deleted, it never runs again.
    const deleted = await call('DELETE', `/meta/job/${JOB}?package=${BASE}`);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    expect(await scheduled()).toEqual([]);
    await settle(TICK);
    const gone = calls;
    await settle(TICK * 5);
    expect(calls).toBe(gone);
  }, 120_000);

  it('is refused when it runs code, and nothing is stored', async () => {
    await boot();
    await author();
    const body = { language: 'js', source: 'return 1;' };
    const { pull: _pull, ...bare } = job(HOUR);
    for (const [form, item] of [
      ['a body', { ...bare, body }],
      ['a handler', { ...bare, handler: 'sync_orders' }],
    ] as const) {
      for (const mode of ['', '&mode=draft']) {
        const answer = await save(item, mode);
        expect(answer.status, `${form} ${mode}: ${JSON.stringify(answer.body)}`).toBe(400);
        expect(refusal(answer).code).toBe('VALIDATION_ERROR');
        expect(refusal(answer).message).toContain('`pull` and nothing else');
      }
    }
    // Beside a `pull`, the job schema's own exclusion answers first.
    for (const extra of [{ body }, { handler: 'sync_orders' }]) {
      const answer = await save(job(HOUR, extra));
      expect(answer.status, JSON.stringify(answer.body)).toBe(422);
    }
    expect(await stored()).toEqual([]);
    expect(await scheduled()).toEqual([]);
  }, 60_000);

  it('is stored and not scheduled while the deployment runs no scheduled work, and the answer says so', async () => {
    const databaseFile = join(dir, 'app.db');
    process.env[SCHEDULED_WORK_ENV] = 'false';
    await boot({ databaseFile });
    await author();
    const answer = await save(job(HOUR));
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(projection(answer)).toEqual({ success: true, notice: expect.stringContaining(SCHEDULED_WORK_ENV) });
    expect(await stored()).toHaveLength(1);
    expect(await scheduled()).toEqual([]);

    await stack!.stop();
    process.env[SCHEDULED_WORK_ENV] = 'true';
    await boot({ databaseFile });
    expect(await scheduled()).toEqual([KEY]);
  }, 90_000);

  it('leaves a row from before, beside a packaged job of its name, at rest: it never runs and no delete removes it', async () => {
    const databaseFile = join(dir, 'app.db');
    const shipped = 'syncjobs_shipped';
    const free = 'syncjobs_free';
    await boot({ databaseFile });
    const ql = await stack!.kernel.getServiceAsync('objectql') as any;
    for (const name of [shipped, free]) {
      await ql.insert('sys_metadata', {
        type: 'job', name, state: 'active', scope: 'platform', package_id: null, metadata: JSON.stringify(job(HOUR, { name })),
      }, { context: SYS });
    }
    await stack!.stop();
    stack = undefined;

    await boot({ databaseFile }, {
      mappings: [mapping],
      jobs: [{ name: shipped, label: 'Packaged', schedule: { type: 'interval', intervalMs: HOUR }, pull: { mapping: MAPPING } }],
    });
    // The packaged job runs under its own key, and the row beside it does not. CONTROL: a row whose name no package ships runs.
    const jobs = await (stack!.kernel.getService('job') as { listJobs(): Promise<string[]> }).listJobs();
    expect(jobs.filter((key) => key.endsWith(shipped)), jobs.join()).toHaveLength(1);
    expect(await scheduled()).toEqual([`runtime:${free}`]);
    // Its bare name reads the packaged job, not the row.
    const read = await call('GET', `/meta/job/${shipped}`);
    expect([read.status, (read.body?.data ?? read.body).item?.label], JSON.stringify(read.body)).toEqual([200, 'Packaged']);

    const sealed = await call('DELETE', `/meta/job/${shipped}`);
    expect(sealed.status, JSON.stringify(sealed.body)).toBe(403);
    expect(refusal(sealed).code).toBe('NOT_OVERRIDABLE');
    const removed = await call('DELETE', `/meta/job/${free}`);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(await scheduled()).toEqual([]);
  }, 90_000);

  it('keeps two packages\' jobs of one name apart: each answer, history and rollback is its own package\'s', async () => {
    const B = 'com.dogfood.syncjobsother';
    const BAD = { type: 'cron', expression: '99 99 * * *' };
    await boot();
    await author();
    const second = await call('POST', '/packages', { id: B, name: 'syncother', namespace: 'syncother', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const saveIn = (pkg: string, body: unknown, query = '') => call('PUT', `/meta/job/${JOB}?package=${pkg}${query}`, body);
    const label = async (pkg: string) => JSON.parse(String((await stored()).find((row) => row.package_id === pkg && row.state === 'active')?.metadata)).label;

    // Two versions each, A's first and last.
    for (const [pkg, name] of [[BASE, 'A1'], [B, 'B1'], [B, 'B2'], [BASE, 'A2']] as const) {
      const answer = await saveIn(pkg, job(HOUR, { label: name }));
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      expect(projection(answer)).toEqual({ success: true, ...(pkg === B ? { notice: expect.stringContaining(MAPPING) } : {}) });
    }
    expect((await scheduled()).sort()).toEqual([KEY, `runtime:${B}:${JOB}`].sort());

    // Named bare, every door refuses the name and names both; nothing moves.
    for (const answer of [await call('GET', `/meta/job/${JOB}`), await call('GET', `/meta/job/${JOB}/published`), await call('DELETE', `/meta/job/${JOB}`), await call('GET', `/meta/job/${JOB}/history`), await call('POST', `/meta/job/${JOB}/rollback`, { toVersion: 1 })]) {
      expect(answer.status, JSON.stringify(answer.body)).toBe(409);
      expect(refusal(answer).code).toBe('RESOURCE_CONFLICT');
      expect(refusal(answer).message).toContain(BASE);
      expect(refusal(answer).message).toContain(B);
    }
    expect([await label(BASE), await label(B)]).toEqual(['A2', 'B2']);
    for (const [pkg, name] of [[BASE, 'A2'], [B, 'B2']] as const) {
      const read = await call('GET', `/meta/job/${JOB}?package=${pkg}`);
      expect(read.status, JSON.stringify(read.body)).toBe(200);
      expect((read.body?.data ?? read.body)?.item?.label).toBe(name);
    }

    // Named with its package, each serves its own versions, and another package's version is not one of them.
    const versions = async (pkg: string): Promise<number[]> => {
      const answer = await call('GET', `/meta/job/${JOB}/history?package=${pkg}`);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      const events = (answer.body?.data ?? answer.body)?.events as Array<{ version: number }>;
      return events.map((event) => event.version).sort((a, b) => a - b);
    };
    const [ofA, ofB] = [await versions(BASE), await versions(B)];
    expect([ofA.length, ofB.length]).toEqual([2, 2]);
    expect(ofA.filter((version) => ofB.includes(version))).toEqual([]);
    const crossed = await call('POST', `/meta/job/${JOB}/rollback?package=${B}`, { toVersion: ofA[0] });
    expect(crossed.status, JSON.stringify(crossed.body)).toBe(404);
    const back = await call('POST', `/meta/job/${JOB}/rollback?package=${B}`, { toVersion: ofB[0] });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect([await label(BASE), await label(B)]).toEqual(['A2', 'B1']);

    // B's job gets a cron the job service does not accept: B is told, A is not.
    const bad = await saveIn(B, { ...job(HOUR), schedule: BAD });
    expect(projection(bad), JSON.stringify(bad.body)).toEqual({ success: false, error: expect.stringContaining(`of package '${B}'`) });
    const good = await saveIn(BASE, job(HOUR, { label: 'A3' }));
    expect(projection(good)).toEqual({ success: true });
    const gone = await call('DELETE', `/meta/job/${JOB}?package=${BASE}`);
    expect(projection(gone)).toEqual({ success: true });
    expect(await scheduled()).toEqual([]);

    // A package's draft publish says it on the job's own element.
    for (const [name, schedule] of [[JOB, BAD], ['syncjobs_nightly', { type: 'interval', intervalMs: HOUR }]] as const) {
      const draft = await call('PUT', `/meta/job/${name}?package=${BASE}&mode=draft`, { ...job(HOUR), name, schedule });
      expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    }
    const batch = await call('POST', `/packages/${BASE}/publish-drafts`, {});
    const published = (batch.body?.data ?? batch.body) as { outcome: string; published: Array<{ name: string; advisories?: Array<{ rule: string; severity: string; message: string }> }> };
    expect(published.outcome, JSON.stringify(batch.body)).toBe('published');
    const element = (name: string) => published.published.find((item) => item.name === name);
    expect(element(JOB)?.advisories).toEqual([expect.objectContaining({ rule: 'job-not-scheduled', severity: 'warning', message: expect.stringContaining('NOT scheduled') })]);
    expect(element('syncjobs_nightly')).toBeDefined();
    expect(element('syncjobs_nightly')?.advisories).toBeUndefined();
    expect(await scheduled()).toEqual([`runtime:${BASE}:syncjobs_nightly`]);
  }, 90_000);

  it('declares an existing organization under isolated, and only the platform operator saves it', async () => {
    const posture = 'isolated';
    process.env.OS_TENANCY_POSTURE = posture;
    await boot({ multiTenant: 'posture-only' });
    await author();

    const undeclared = await save(job(HOUR));
    expect(undeclared.status, JSON.stringify(undeclared.body)).toBe(422);
    expect(refusal(undeclared).message).toContain('no `organization`');
    expect(refusal(undeclared).message).toContain(`'${posture}'`);

    const unknown = await save(job(HOUR, { organization: 'org_missing' }));
    expect(unknown.status, JSON.stringify(unknown.body)).toBe(422);
    expect(refusal(unknown).message).toContain("no organization has that id");
    expect(await stored()).toEqual([]);

    // A draft may name it; its publish stores the job and says why it does not run.
    const draft = await save(job(HOUR, { organization: 'org_missing' }), '&mode=draft');
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const published = await call('POST', `/meta/job/${JOB}/publish?package=${BASE}`, {});
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(projection(published)).toEqual({ success: false, error: expect.stringContaining('no organization has that id') });
    expect(await scheduled()).toEqual([]);

    // Organization A's own metadata author is refused at the door, whichever organization the job names.
    const member = await stack!.signUp(`author-${posture}@syncjobs.test`);
    const org = await call('POST', '/auth/organization/create', { name: posture, slug: posture }, member);
    expect(org.status, JSON.stringify(org.body)).toBe(200);
    await call('POST', '/auth/organization/set-active', { organizationSlug: posture }, member);
    const ql = await stack!.kernel.getServiceAsync('objectql') as any;
    const grant = await call('PUT', `/meta/permission/syncjobs_author?package=${BASE}`, { name: 'syncjobs_author', label: 'Author', objects: {}, systemPermissions: ['manage_metadata'] });
    expect(grant.status, JSON.stringify(grant.body)).toBe(200);
    const [user] = await ql.find('sys_user', { where: { email: `author-${posture}@syncjobs.test` }, context: SYS });
    await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: 'syncjobs_author', organization_id: org.body.id }, { context: { ...SYS, positions: [], permissions: [] } });
    const foreign = await save(job(HOUR, { organization: org.body.id }), '', member);
    expect(foreign.status, JSON.stringify(foreign.body)).toBe(403);

    // The operator names a real organization, and it is scheduled.
    const real = await save(job(HOUR, { organization: org.body.id }));
    expect(real.status, JSON.stringify(real.body)).toBe(200);
    expect(projection(real)).toEqual({ success: true });
    expect(await scheduled()).toEqual([KEY]);

    // The same name for a second organization is an edit of the one job, not a second job: it moves, and the answer says so.
    const second = await call('POST', '/auth/organization/create', { name: `${posture}-2`, slug: `${posture}-2` }, member);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    const moved = await save(job(HOUR, { organization: second.body.id }));
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(projection(moved)).toEqual({ success: true, notice: expect.stringContaining(`no longer in '${org.body.id}'`) });
    expect(await stored()).toHaveLength(1);
    expect(await scheduled()).toEqual([KEY]);
  }, 120_000);
});
