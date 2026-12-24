// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The records verify writes for an object that requires a user, or a field only
// in one state (#44232), read on a real stack, in every family that writes.
//
// A `user` field references `sys_user`, which no app declares. The sample
// writer had no value for it, so an object requiring one was skipped, every
// object requiring THAT one was skipped with it, and neither's access rules
// were proven. A field whose `requiredWhen` held on the sample was left empty,
// the engine refused the create, and the report asked for a fixture that no
// flag or file takes.
//
// `derive.test.ts` holds what the writer derives. Here the engine answers.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { defineStack } from '@objectstack/spec';

import { bootStack, type VerifyStack } from './harness.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/service-automation';
import { warmUpBoot } from './boot-warm-up.testkit.js';
import { runCrudVerification, formatReport, type VerifyReport } from './verify.js';
import { provisionRlsPositionPersona, provisionRlsProbePersona, rlsProbeSecurity, runRlsProofs, type RlsPositionPersona, type RlsReport } from './rls.js';
import { formatReferenceShapeReport, runReferenceShapeProofs } from './reference-shape.js';
import { formatDeleteBehaviorReport, runDeleteBehaviorProofs } from './delete-behavior.js';
import { formatUniqueScopeReport, runUniqueScopeProofs } from './unique-scope.js';
import { formatParentWriteReachReport, parentWriteReachSecurity, runParentWriteReachProofs } from './parent-write-reach.js';
import { formatDashboardWindowReport, runDashboardWindowProofs } from './dashboard-window.js';

await warmUpBoot();

const BOOT_TIMEOUT = 120_000;
const RUN_TIMEOUT = 180_000;

const OPEN = "record.status == 'open'";
const CLOSED = "record.status == 'closed'";
const OF_PARENT = "parent.title == 'verify-sample'";

const title = { type: 'text', label: 'Title' };
const user = (label: string, more: Record<string, unknown> = {}) => ({ type: 'user', label, ...more });
/** The sample holds the first option, so `OPEN` holds on it and `CLOSED` does not. */
const status = {
  type: 'select', label: 'Status', required: true,
  options: [{ label: 'Open', value: 'open' }, { label: 'Closed', value: 'closed' }],
};
const object = (name: string, fields: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  ({ name, label: name, sharingModel: 'public_read_write', fields, ...more });

const task = object(
  'vrf_task',
  { title, opened_at: { type: 'datetime', label: 'Opened at' }, assignee: user('Assignee', { required: true }), watcher: user('Watcher') },
  { sharingModel: 'private' },
);
const crew = object('vrf_crew', { title, members: user('Members', { required: true, multiple: true }) });
const note = object('vrf_note', {
  title,
  task: { type: 'lookup', label: 'Task', reference: 'vrf_task', required: true, deleteBehavior: 'cascade' },
  code: { type: 'text', label: 'Code', unique: true },
});
const step = object(
  'vrf_step',
  { title, task: { type: 'master_detail', label: 'Task', reference: 'vrf_task', required: true }, doer: user('Doer', { required: true }) },
  { sharingModel: 'controlled_by_parent' },
);
const visit = object('vrf_visit', { title, host: { type: 'lookup', label: 'Host', reference: 'sys_user', required: true } });
const deal = object('vrf_deal', { title, owner: user('Owner', { required: true }) });
const caseObject = object('vrf_case', {
  title, status, resolver: user('Resolver', { requiredWhen: OPEN }), closer: user('Closer', { requiredWhen: CLOSED }),
});
// Declared before the object it references, which must then be created first.
const claim = object('vrf_claim', {
  title, status, zone: { type: 'lookup', label: 'Zone', reference: 'vrf_zone', requiredWhen: OPEN },
});
const zone = object('vrf_zone', { title });
const badge = object('vrf_badge', { title, status, photo: { type: 'image', label: 'Photo', requiredWhen: OPEN } });
const check = object(
  'vrf_check',
  { title, crew: { type: 'master_detail', label: 'Crew', reference: 'vrf_crew', required: true }, checker: user('Checker', { requiredWhen: OF_PARENT }) },
  { sharingModel: 'controlled_by_parent' },
);
const price = object('vrf_price', { title, currency: { type: 'text', label: 'Currency', required: true, valueDomain: 'iso_4217_currency' } });
// Negative controls: each requires a user, and the app refuses the create for a reason of its own.
const locked = object('vrf_locked', { title, assignee: user('Assignee', { required: true }) });
const ruled = object('vrf_ruled', { title, assignee: user('Assignee', { required: true }) });

const refuse = (target: string, code: string, statusCode: number) => ({
  name: `${target}_refuses`,
  object: target,
  events: ['beforeInsert'],
  handler: async () => {
    throw Object.assign(new Error(`${target} takes no record`), { code, status: statusCode });
  },
});

const source = {
  manifest: { id: 'com.example.verify-required-user', namespace: 'vrf', version: '0.0.1', type: 'app', name: 'Required User Fixture' },
  hooks: [refuse('vrf_locked', 'PERMISSION_DENIED', 403), refuse('vrf_ruled', 'VALIDATION_FAILED', 400)],
  objects: [task, crew, note, step, visit, deal, caseObject, claim, zone, badge, check, price, locked, ruled],
  permissions: [
    {
      name: 'vrf_doer',
      label: 'Doer',
      objects: Object.fromEntries(['vrf_crew', 'vrf_deal'].map((name) => [name, { allowRead: true, allowEdit: true }])),
      // The app's own rule: a record is seen by the user it names.
      rowLevelSecurity: [
        { name: 'vrf_crew_members', object: 'vrf_crew', operation: 'select', using: 'current_user.id in members' },
        { name: 'vrf_deal_owner', object: 'vrf_deal', operation: 'select', using: 'owner == current_user.id' },
      ],
    },
  ],
  positions: [{ name: 'vrf_doer', label: 'Doer', permissionSets: ['vrf_doer'] }],
  datasets: [
    {
      name: 'vrf_tasks', label: 'Tasks', object: 'vrf_task', dimensions: [],
      measures: [{ name: 'task_count', label: 'Tasks', aggregate: 'count' }],
    },
  ],
  dashboards: [
    {
      name: 'vrf_desk', label: 'Desk', dateRange: { field: 'opened_at', defaultRange: 'last_30_days' },
      widgets: [{ id: 'tasks', type: 'metric', dataset: 'vrf_tasks', values: ['task_count'] }],
    },
  ],
};
const app = defineStack(source as never) as unknown as typeof source;

const callerOf = async (stack: VerifyStack, token: string): Promise<string> => String((await stack.contextFor(token)).userId);
const only = <T extends { object: string; field?: string }>(results: T[], name: string, field?: string): T => {
  const found = results.filter((r) => r.object === name && (field === undefined || r.field === field));
  expect(found, `${name}${field ? `.${field}` : ''}`).toHaveLength(1);
  return found[0]!;
};

describe('objectstack verify fills a required reference to a user with the user it writes as', () => {
  let stack: VerifyStack;
  let token: string;
  let admin: string;
  let crud: VerifyReport;

  beforeAll(async () => {
    stack = await bootStack(app as never);
    token = await stack.signIn();
    admin = await callerOf(stack, token);
    crud = await runCrudVerification(stack, token, app);
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    await stack?.stop();
  });

  const status = (name: string) => only(crud.results, name);

  it('the engine refuses these records without the field, so a pass below is not a check that is off', async () => {
    for (const [name, body, field] of [
      ['vrf_task', { title: 'x' }, 'assignee'],
      ['vrf_case', { title: 'x', status: 'open' }, 'resolver'],
    ] as const) {
      const res = await stack.apiAs(token, 'POST', `/data/${name}`, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field, code: 'required' }] });
    }
  });

  it('CRUD: an object that requires a user is verified, and so is each that requires it', async () => {
    for (const name of ['vrf_task', 'vrf_crew', 'vrf_note', 'vrf_step', 'vrf_visit', 'vrf_deal']) {
      expect(status(name), formatReport(crud)).toMatchObject({ status: 'verified' });
    }
    expect((await stack.rows('vrf_task'))[0]).toMatchObject({ assignee: admin });
    expect((await stack.rows('vrf_crew'))[0]?.members).toEqual([admin]);
    expect((await stack.rows('vrf_visit'))[0]).toMatchObject({ host: admin });
    expect((await stack.rows('vrf_deal'))[0]).toMatchObject({ owner: admin });
  });

  it('CRUD: an optional user is left empty', async () => {
    expect((await stack.rows('vrf_task'))[0]?.watcher ?? null).toBeNull();
  });

  it('CRUD: a field required in the state the sample is in is filled, and one required in another state is not', async () => {
    expect(status('vrf_case'), formatReport(crud)).toMatchObject({ status: 'verified' });
    const [row] = await stack.rows('vrf_case');
    expect(row).toMatchObject({ status: 'open', resolver: admin });
    expect(row?.closer ?? null).toBeNull();
    // A lookup too: its target is created first, wherever it is declared.
    expect(status('vrf_claim'), formatReport(crud)).toMatchObject({ status: 'verified' });
    expect((await stack.rows('vrf_claim'))[0]?.zone).toBe((await stack.rows('vrf_zone'))[0]?.id);
  });

  it('CRUD: a field it has no value for, or a condition it cannot decide, is named with the condition', () => {
    const photo = `image field "photo" is required when \`${OPEN}\`, and the sample record holds no value for it`;
    const checker = `user field "checker" is required when \`${OF_PARENT}\`, and the sample record holds no value for it`;
    expect(status('vrf_badge')).toMatchObject({ status: 'needs-fixture', code: 400, reason: photo });
    expect(status('vrf_check')).toMatchObject({ status: 'needs-fixture', code: 400, reason: checker });
    const printed = formatReport(crud);
    expect(printed).toContain(photo);
    expect(printed).toContain(checker);
  });

  it('CRUD: a code of a declared value domain is one of its members', async () => {
    expect(status('vrf_price'), formatReport(crud)).toMatchObject({ status: 'verified', checked: 2 });
    expect((await stack.rows('vrf_price'))[0]).toMatchObject({ currency: 'USD' });
  });

  it('NEGATIVE CONTROL: a create the app refuses for another reason keeps its verdict, and no condition is named', () => {
    expect(status('vrf_locked')).toMatchObject({ status: 'create-failed', code: 403 });
    expect(status('vrf_locked').reason).toBeUndefined();
    expect(status('vrf_ruled')).toMatchObject({ status: 'needs-fixture', code: 400 });
    expect(status('vrf_ruled').reason).toBeUndefined();
    expect(crud.summary).toMatchObject({ createFailed: 1, needsFixture: 3, skipped: 0 });
  });

  it('NEGATIVE CONTROL: a token no user stands behind fills nothing, and the reason names the user it lacks', async () => {
    const nobody = new Proxy(stack, {
      get: (target, key) => (key === 'contextFor' ? async () => { throw new Error('no session'); } : Reflect.get(target, key)),
    });
    const report = await runCrudVerification(nobody, token, { ...app, objects: [visit, zone] });
    expect(only(report.results, 'vrf_visit')).toMatchObject({ status: 'skipped' });
    expect(only(report.results, 'vrf_visit').reason).toContain('sys_user');
    expect(only(report.results, 'vrf_zone')).toMatchObject({ status: 'verified' });
  });

  it('reference shapes: the field is probed on a record that names a user', async () => {
    const report = await runReferenceShapeProofs(stack, token, { ...app, objects: [task, crew, step, visit, caseObject] });
    for (const [name, field] of [
      ['vrf_task', 'assignee'], ['vrf_crew', 'members'], ['vrf_step', 'task'], ['vrf_visit', 'host'], ['vrf_case', 'resolver'], ['vrf_case', 'closer'],
    ] as const) {
      expect(only(report.results, name, field), formatReferenceShapeReport(report)).toMatchObject({ status: 'proven' });
    }
    expect(report.summary.hardFailures).toBe(0);
  }, RUN_TIMEOUT);

  it('delete behaviour: a record that requires a user is deleted, and its holder answers', async () => {
    const report = await runDeleteBehaviorProofs(stack, token, { ...app, objects: [task, note] });
    expect(only(report.results, 'vrf_note', 'task'), formatDeleteBehaviorReport(report)).toMatchObject({ status: 'proven' });
  }, RUN_TIMEOUT);

  it('unique scope: a unique field beside a reference to such a record is proven', async () => {
    const report = await runUniqueScopeProofs(stack, token, { ...app, objects: [task, note] });
    expect(only(report.results, 'vrf_note', 'code'), formatUniqueScopeReport(report)).toMatchObject({ status: 'proven' });
  }, RUN_TIMEOUT);

  it('dashboard windows: the rows a widget counts are written', async () => {
    const report = await runDashboardWindowProofs(stack, token, { ...app, objects: [task] });
    expect(report.results.map((r) => [r.widget, r.status]), formatDashboardWindowReport(report)).toEqual([['tasks', 'proven']]);
  }, RUN_TIMEOUT);
});

describe('the access-rule probes run on rows that name the admin, never the persona', () => {
  let stack: VerifyStack;
  let admin: string;
  let doer: RlsPositionPersona;
  let personas: string[];
  let rls: RlsReport;

  beforeAll(async () => {
    // The composition `os verify --rls` boots.
    stack = await bootStack(app as never, { security: rlsProbeSecurity(app) });
    const token = await stack.signIn();
    const base = await provisionRlsProbePersona(stack, app);
    doer = await provisionRlsPositionPersona(stack, 'vrf_doer');
    admin = await callerOf(stack, token);
    personas = [await callerOf(stack, base.token), doer.userId];
    rls = await runRlsProofs(stack, token, base.token, app, {
      positionPersonas: [{ position: doer.position, token: doer.token, label: 'holds vrf_doer' }],
    });
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    await stack?.stop();
  });

  it('every row probed names the admin, whatever the field is called', async () => {
    expect(new Set([admin, ...personas]).size).toBe(3);
    const named: unknown[] = [];
    for (const [name, field] of [
      ['vrf_task', 'assignee'], ['vrf_crew', 'members'], ['vrf_step', 'doer'], ['vrf_visit', 'host'], ['vrf_deal', 'owner'], ['vrf_case', 'resolver'],
    ] as const) {
      const rows = await stack.rows(name);
      expect(rows.length, name).toBeGreaterThan(0);
      for (const row of rows) named.push(...[row[field]].flat());
    }
    expect(new Set(named)).toEqual(new Set([admin]));
  });

  it('the objects that require a user, and those that require them, are proven', () => {
    for (const name of ['vrf_task', 'vrf_crew', 'vrf_note', 'vrf_step', 'vrf_visit', 'vrf_deal', 'vrf_case', 'vrf_claim', 'vrf_price']) {
      expect(only(rls.results, name)).toMatchObject({ status: 'rls-consistent', target: 'created' });
    }
    expect(rls.totals.holes).toBe(0);
  });

  it('a rule that shows a record to the user it names does not show the probe its row', () => {
    const { results } = rls.positionRuns[0]!;
    expect(only(results, 'vrf_crew')).toMatchObject({ status: 'rls-consistent' });
    expect(only(results, 'vrf_deal')).toMatchObject({ status: 'rls-consistent' });
  });

  it('CONTROL: that rule does show the persona a row that names it, so the verdicts above depend on whom the row names', async () => {
    const [mine] = await stack.seed('vrf_deal', [{ title: 'mine', owner: doer.userId, owner_id: admin }]);
    expect((await stack.apiAs(doer.token, 'GET', `/data/vrf_deal/${mine?.id}`)).status).toBe(200);
  });

  it('an object whose create is refused for a conditional field is skipped, and the reason names the condition', () => {
    const row = only(rls.results, 'vrf_badge');
    expect(row.status).toBe('skipped');
    expect(row.detail).toContain(`admin create failed (400: image field "photo" is required when \`${OPEN}\``);
    // Another refusal is reported by its status, as before.
    expect(only(rls.results, 'vrf_locked')).toMatchObject({ status: 'skipped' });
    expect(only(rls.results, 'vrf_locked').detail).toContain('admin create failed (403)');
  });
});

describe('the families that sign in users of their own', () => {
  it('parent write reach: a detail that requires a user, under a master that requires one, is proven', async () => {
    const parentApp = { ...app, objects: [task, step] };
    const stack = await bootStack(parentApp as never, { security: parentWriteReachSecurity(parentApp) });
    try {
      const report = await runParentWriteReachProofs(stack, parentApp);
      expect(only(report.results, 'vrf_step'), formatParentWriteReachReport(report)).toMatchObject({ status: 'proven' });
      expect(report.summary.hardFailures).toBe(0);
    } finally {
      await stack.stop();
    }
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  it('unique scope over two organizations: each one names its own member', async () => {
    const uniqueApp = { ...app, objects: [task, note] };
    const stack = await bootStack(uniqueApp as never, { multiTenant: 'posture-only' });
    try {
      const report = await runUniqueScopeProofs(stack, await stack.signIn(), uniqueApp);
      expect(report.boot.legs.across).toBe('run');
      expect(only(report.results, 'vrf_note', 'code'), formatUniqueScopeReport(report)).toMatchObject({ status: 'proven' });
      const members = new Map<string, Set<unknown>>();
      for (const row of await stack.rows('vrf_task')) {
        const organization = String(row.organization_id);
        members.set(organization, (members.get(organization) ?? new Set()).add(row.assignee));
      }
      expect([...members.values()].map((of) => of.size)).toEqual([1, 1]);
      expect(new Set([...members.values()].flatMap((of) => [...of])).size).toBe(2);
    } finally {
      await stack.stop();
    }
  }, BOOT_TIMEOUT + RUN_TIMEOUT);
});
