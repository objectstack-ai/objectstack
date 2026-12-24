// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// What an app declares is no failure of the app (#45083).
//
// `verify` ended with exit 1 on an app without a fault: it created a record of
// a ledger the app closes to everybody, wrote a field the administrator may not
// write, met the app's own declared refusal, read back a value the app's own
// hook had changed, and dropped every seed row that names one of the app's
// demo staff. Nobody could put the run into a CI gate.
//
// Each of these has its red twin here: the same answer WITHOUT the declaration
// is still a failure, and so is a declaration the server does not honour. The
// first half runs on a real stack; the second on a double, which can give the
// answers a sound server does not give.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { defineStack } from '@objectstack/spec';

import { bootStack, type VerifyStack } from './harness.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/service-automation';
import { warmUpBoot } from './boot-warm-up.testkit.js';
import { runCrudVerification, formatReport, type ObjectVerifyResult, type VerifyReport } from './verify.js';
import { provisionRlsProbePersona, rlsProbeSecurity, runRlsProofs, type RlsReport } from './rls.js';
import { readSeedOutcome } from './seed-outcome.js';

await warmUpBoot();

const BOOT_TIMEOUT = 120_000;

const title = { type: 'text', label: 'Title', required: true };
const cost = { type: 'number', label: 'Cost', requiredPermissions: ['vad_see_costs'] };
const object = (name: string, fields: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  ({ name, label: name, sharingModel: 'public_read_write', fields, ...more });
const hook = (name: string, target: string, source: string, more: Record<string, unknown> = {}) =>
  ({ name, label: name, object: target, events: ['beforeInsert'], body: { language: 'js', source, capabilities: [] }, ...more });
const refusals = { VAD_UNIT_TAKEN: { message: 'That unit is taken.', status: 400 } };

const app = defineStack({
  manifest: { id: 'com.example.verify-app-declared', namespace: 'vad', version: '0.0.1', type: 'app', name: 'App Declared Fixture' },
  objects: [
    object('vad_ledger', { title }, { managedBy: 'append-only' }),
    object('vad_balance', { title }, { managedBy: 'engine-owned' }),
    object('vad_notice', { title }, { enable: { apiEnabled: false } }),
    object('vad_listed', { title }, { enable: { apiMethods: ['get', 'list'] } }),
    // Closed, and requiring a record nobody creates: the closure is the reason.
    object('vad_entry', { title, ledger: { type: 'lookup', label: 'Ledger', reference: 'vad_ledger', required: true } }, { managedBy: 'append-only' }),
    object('vad_line', { title, cost }),
    object('vad_quote', { title, cost: { ...cost, required: true } }),
    object('vad_unit', { title }),
    object('vad_item', { code: { type: 'text', label: 'Code', required: true } }),
    object('vad_house', { title, keeper: { type: 'user', label: 'Keeper', required: true } }),
    // Red twins: refused by a hook that declares no refusal, with and without a code.
    object('vad_mute', { title }),
    object('vad_other', { title }),
  ],
  capabilities: [{ name: 'vad_see_costs', label: 'See costs' }],
  permissions: [{ name: 'vad_costs', label: 'Costs', systemPermissions: ['vad_see_costs'], objects: { vad_line: { allowRead: true } } }],
  positions: [{ name: 'vad_keeper', label: 'Keeper', permissionSets: ['vad_costs'] }],
  hooks: [
    hook('vad_unit_gate', 'vad_unit', "throw { code: 'VAD_UNIT_TAKEN' };", { refusals }),
    hook('vad_item_caps', 'vad_item', 'ctx.input.code = ctx.input.code.toUpperCase();'),
    hook('vad_mute_gate', 'vad_mute', "throw new Error('no');"),
    hook('vad_other_gate', 'vad_other', "throw { code: 'VAD_NOT_DECLARED' };"),
  ],
  data: [
    {
      object: 'vad_house',
      externalId: 'title',
      records: [{ title: 'North', keeper: 'Dana Whitfield' }, { title: 'South', keeper: 'Nobody Declared' }],
    },
  ],
  demoStaff: [{ name: 'Dana Whitfield', email: 'dana@example.com', position: 'vad_keeper' }],
} as never) as any;

const rowOf = <T extends { object: string }>(results: T[], name: string): T => {
  const found = results.filter((r) => r.object === name);
  expect(found, name).toHaveLength(1);
  return found[0]!;
};

describe('objectstack verify reads what the app declares (real stack)', () => {
  let stack: VerifyStack;
  let token: string;
  let crud: VerifyReport;
  let rls: RlsReport;

  beforeAll(async () => {
    stack = await bootStack(app, { security: rlsProbeSecurity(app) });
    token = await stack.signIn();
    crud = await runCrudVerification(stack, token, app);
    const persona = await provisionRlsProbePersona(stack, app);
    rls = await runRlsProofs(stack, token, persona.token, app);
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    await stack?.stop();
  });

  it.each([
    ['vad_ledger', 403, "`managedBy: 'append-only'`"],
    ['vad_balance', 403, "`managedBy: 'engine-owned'`"],
    ['vad_notice', 404, '`enable.apiEnabled: false`'],
    ['vad_listed', 405, '`enable.apiMethods` without `create`'],
  ])('%s, closed by its declaration, is skipped (%i) with the declaration as the reason, in both stages', (name, code, declaration) => {
    expect(rowOf(crud.results, name)).toEqual({
      object: name, status: 'skipped', code, reason: `the object closes creates through the data API (${declaration})`,
    });
    const probe = rowOf(rls.results, name);
    expect(probe.status).toBe('skipped');
    expect(probe.detail).toContain(`admin create failed (${code}: the object closes creates through the data API (${declaration}))`);
  });

  it('a closed object that needs a record nobody creates names its closure, not the missing record', () => {
    expect(rowOf(crud.results, 'vad_entry')).toMatchObject({ status: 'skipped', reason: expect.stringContaining("`managedBy: 'append-only'`") });
  });

  it('a field the caller may not write is left out, and the row says so', () => {
    expect(rowOf(crud.results, 'vad_line')).toEqual({
      object: 'vad_line',
      status: 'verified',
      checked: 1,
      reason: 'field "cost" not written: the user verify signs in as may not write it (requiredPermissions: vad_see_costs)',
    });
    expect(rowOf(rls.results, 'vad_line').status).toBe('rls-consistent');
  });

  it('a REQUIRED field the caller may not write makes the object not proven, with the field named', () => {
    const blocked = 'required field "cost": the user verify signs in as may not write it (requiredPermissions: vad_see_costs)';
    expect(rowOf(crud.results, 'vad_quote')).toEqual({ object: 'vad_quote', status: 'skipped', reason: blocked });
    expect(rowOf(rls.results, 'vad_quote')).toMatchObject({ status: 'skipped', detail: expect.stringContaining(blocked) });
  });

  it("the app's declared refusal is needs-fixture, naming the hook and the code", () => {
    expect(rowOf(crud.results, 'vad_unit')).toMatchObject({
      status: 'needs-fixture',
      code: 400,
      reason: 'hook "vad_unit_gate" refused it with its declared refusal VAD_UNIT_TAKEN: That unit is taken.',
    });
    expect(rowOf(rls.results, 'vad_unit').detail).toContain('declared refusal VAD_UNIT_TAKEN');
  });

  it("a value the app's own hook changed before it was stored is no fidelity gap, and the row shows the change", () => {
    expect(rowOf(crud.results, 'vad_item')).toMatchObject({
      status: 'verified',
      reason: 'field "code": the app\'s hook changed "verify-sample" to "VERIFY-SAMPLE" before it was stored',
    });
    expect(formatReport(crud)).toContain('✓ vad_item  (1 fields) field "code": the app\'s hook changed');
  });

  it('red: a hook that refuses without declaring the refusal is still a failure', () => {
    expect(rowOf(crud.results, 'vad_mute').status).toBe('create-failed');
    expect(rowOf(crud.results, 'vad_other').status).toBe('create-failed');
    expect(crud.summary).toMatchObject({ createFailed: 2, fidelityGaps: 0, readFailed: 0 });
  });

  it('leaves no observer behind on the engine', async () => {
    const engine = await stack.kernel.getServiceAsync<any>('objectql');
    expect(engine.unregisterHooksByPackage('objectstack.verify.insert-observer')).toBe(0);
  });

  it('a seed row that names one of the demo staff lands; red: one that names nobody declared is still dropped', async () => {
    const seed = await readSeedOutcome(stack);
    expect(seed.totals).toMatchObject({ inserted: 1 });
    expect(seed.hardFailures).toBeGreaterThan(0);
    const list = (await (await stack.apiAs(token, 'GET', '/data/vad_house')).json()) as any;
    const titles = (list.records ?? list.data ?? []).map((r: any) => r.title);
    expect(titles).toContain('North');
    expect(titles).not.toContain('South');
  });
});

// ── The answers a sound server does not give ─────────────────────────────

const OBJECT = 'vad_row';
const answered = (body: unknown, status: number) => () => Response.json(body as object, { status });
const denied = { error: 'Access denied', code: 'PERMISSION_DENIED' };

/** The verdict on one object declared with `declares`, whose create is answered by `create`. */
async function verdict(
  declares: Record<string, unknown>,
  create: () => Response,
  opts: { hooks?: unknown[]; record?: Record<string, unknown>; left?: Record<string, unknown> } = {},
): Promise<ObjectVerifyResult> {
  const config = {
    manifest: { id: 'com.example.verify-app-declared-double', namespace: 'vad', version: '0.0.1', type: 'app', name: 'Double' },
    objects: [{ name: OBJECT, label: 'Row', fields: { title: { type: 'text', label: 'Title' } }, ...declares }],
    hooks: opts.hooks ?? [],
  };
  const observers: Array<(ctx: unknown) => Promise<void>> = [];
  const stack = {
    async apiAs(_token: string, method: string) {
      if (method === 'GET') return Response.json({ record: opts.record });
      const ctx = { input: { data: opts.left } };
      for (const observe of observers) await observe(ctx);
      return create();
    },
    kernel: {
      async getServiceAsync() {
        return {
          registerHook: (_event: string, handler: (ctx: unknown) => Promise<void>) => observers.push(handler),
          unregisterHooksByPackage: () => observers.splice(0).length,
        };
      },
    },
  } as unknown as VerifyStack;
  const report = await runCrudVerification(stack, 'token', config);
  expect(report.results).toHaveLength(1);
  return report.results[0]!;
}

describe('objectstack verify takes no refusal on the status alone (red controls)', () => {
  it.each([
    ['403', answered(denied, 403)],
    ['404', answered({ error: 'x', code: 'OBJECT_API_DISABLED' }, 404)],
    ['405', answered({ error: 'x', code: 'OBJECT_API_METHOD_NOT_ALLOWED' }, 405)],
  ])('an object that declares no closure and is refused with %s fails', async (_status, create) => {
    expect((await verdict({}, create)).status).toBe('create-failed');
  });

  it('a `platform` or `config` bucket closes nothing on the server, so its refusal fails', async () => {
    expect((await verdict({ managedBy: 'platform', userActions: { create: false } }, answered(denied, 403))).status).toBe('create-failed');
    expect((await verdict({ managedBy: 'config' }, answered(denied, 403))).status).toBe('create-failed');
  });

  it('a closed object that answers with a fault, or with another refusal, fails', async () => {
    const ledger = { managedBy: 'append-only' };
    expect((await verdict(ledger, answered({ error: 'x', code: 'INTERNAL_ERROR' }, 500))).status).toBe('create-failed');
    expect((await verdict(ledger, answered({ error: 'x', code: 'UNAUTHORIZED' }, 403))).status).toBe('create-failed');
    expect((await verdict({ enable: { apiEnabled: false } }, answered(denied, 403))).status).toBe('create-failed');
  });

  it('a closed object that ADMITS the create fails: the declaration does not hold', async () => {
    const r = await verdict({ managedBy: 'append-only' }, answered({ id: 'r1' }, 201), { record: { title: 'verify-sample' } });
    expect(r).toMatchObject({ status: 'create-failed', code: 201, detail: expect.stringContaining("although the object closes creates") });
  });

  it('a refusal declared for another object, for another event, or answered as a 5xx fails', async () => {
    const wire = { error: 'Taken.', code: 'VALIDATION_ERROR', declaredCode: 'VAD_UNIT_TAKEN' };
    const gate = { name: 'gate', object: OBJECT, events: ['beforeInsert'], refusals };
    expect((await verdict({}, answered(wire, 409), { hooks: [gate] })).status).toBe('needs-fixture');
    expect((await verdict({}, answered(wire, 409), { hooks: [{ ...gate, object: '*' }] })).status).toBe('needs-fixture');
    expect((await verdict({}, answered(wire, 409), { hooks: [{ ...gate, object: 'vad_elsewhere' }] })).status).toBe('create-failed');
    expect((await verdict({}, answered(wire, 409), { hooks: [{ ...gate, events: ['beforeUpdate'] }] })).status).toBe('create-failed');
    expect((await verdict({}, answered(wire, 500), { hooks: [gate] })).status).toBe('create-failed');
  });

  it("a value that comes back changed is a gap unless the app's hook left exactly that value", async () => {
    const created = answered({ id: 'r1' }, 201);
    const caps = { name: 'caps', object: OBJECT, events: ['beforeInsert'] };
    const upper = { title: 'VERIFY-SAMPLE' };
    expect((await verdict({}, created, { hooks: [caps], left: upper, record: upper })).status).toBe('verified');
    // The hook emptied it: absent and null are both an empty field.
    expect((await verdict({}, created, { hooks: [caps], left: {}, record: { title: null } })).status).toBe('verified');
    // No hook of the app runs on this insert.
    expect((await verdict({}, created, { left: upper, record: upper })).status).toBe('fidelity-gaps');
    // The hook left the value alone, and the store changed it.
    expect((await verdict({}, created, { hooks: [caps], left: { title: 'verify-sample' }, record: upper })).status).toBe('fidelity-gaps');
    // The hook changed it to one value, and the store holds another.
    expect((await verdict({}, created, { hooks: [caps], left: upper, record: { title: 'Verify' } })).status).toBe('fidelity-gaps');
  });
});
