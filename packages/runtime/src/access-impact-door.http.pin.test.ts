// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] The access-impact door answers OVER HTTP:
 * `POST /api/v1/security/access-impact`, on a real engine with seeded holders.
 *
 * The dispatcher's `/security` arms are answered only where
 * `dispatcher-plugin.ts` mounts them (`registerSecurityActivationRoutes`);
 * unmounted, the door answers `404 ENDPOINT_NOT_FOUND`. This file is the wire
 * reading, with the composition of the adjustment door's own HTTP pin
 * (`permission-set-adjustment-door.http.pin.test.ts`).
 *
 * The application ships positions and sets shaped like the scenarios the card
 * names: two positions carrying one sales set (S23), a set that shows a field
 * beside one that hides it (S24), and a declared sharing rule to a position
 * whose set grants the object's read (S26). The people are seeded straight
 * into the engine: memberships, position rows.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AccessImpactAnswerSchema } from '@objectstack/spec/security';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { createDispatcherPlugin } from './dispatcher-plugin.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const DOOR = '/security/access-impact';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const MEMBER = { email: 'pin-impact-member@example.com', password: 'pin-impact-member-123' };

const SALES = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };

/**
 * Row-level rules, one position per case. `base` is what a holder has today and
 * `add` is the set the proposal adds. `notices` is what the answer says to the
 * whole change: on adding the set, and on taking it off again.
 */
const OWN_ROWS = { name: 'pin_own_rows', object: 'pin_task', operation: 'select', using: "assignee == 'ada'" };
const SCOPED = { object: 'pin_scoped_task' };
/** The kinds of object whose row-level rules a View All holder reads past. */
const BYPASSED: Record<string, any> = {
  private: { access: { default: 'private' } },
  deployment: { tenancy: { enabled: false } },
  untenanted: { systemFields: { tenant: false } },
  auth_managed: { managedBy: 'better-auth' },
};
const BYPASSED_KINDS = Object.keys(BYPASSED);
const RULE_SETS: Record<string, any> = {
  pin_rule_reader: { objects: { pin_task: { allowRead: true } } },
  pin_rule_view_all: { objects: { pin_task: { allowRead: true, viewAllRecords: true } } },
  pin_rule_held: { objects: { pin_task: { allowRead: true } }, rowLevelSecurity: [{ ...OWN_ROWS, name: 'pin_team_rows', using: "team == 'a'" }] },
  pin_rule_own: { objects: { pin_task: { allowRead: true } }, rowLevelSecurity: [OWN_ROWS] },
  pin_rule_all_ops: { rowLevelSecurity: [{ ...OWN_ROWS, operation: 'all' }] },
  pin_rule_off: { rowLevelSecurity: [{ ...OWN_ROWS, enabled: false }] },
  pin_rule_writes: { rowLevelSecurity: [{ ...OWN_ROWS, operation: 'update' }] },
  pin_rule_checks: { rowLevelSecurity: [{ name: 'pin_own_check', object: 'pin_task', operation: 'all', check: 'assignee == current_user.email' }] },
  pin_rule_elsewhere: { rowLevelSecurity: [{ ...OWN_ROWS, positions: ['pin_manager'] }] },
  pin_rule_every: { rowLevelSecurity: [{ ...OWN_ROWS, object: '*' }] },
  ...Object.fromEntries(BYPASSED_KINDS.flatMap((kind) => [
    [`pin_${kind}_reader`, { objects: { [`pin_${kind}_task`]: { allowRead: true } } }],
    [`pin_${kind}_view_all`, { objects: { [`pin_${kind}_task`]: { allowRead: true, viewAllRecords: true } } }],
    [`pin_${kind}_own`, { rowLevelSecurity: [{ ...OWN_ROWS, object: `pin_${kind}_task` }] }],
  ])),
  pin_scoped_reader: { objects: { pin_scoped_task: { allowRead: true } } },
  pin_scoped_own: { rowLevelSecurity: [{ ...OWN_ROWS, ...SCOPED }] },
  pin_scoped_checks: { rowLevelSecurity: [{ ...SCOPED, name: 'pin_scoped_check', operation: 'all', check: "assignee == 'ada'" }] },
};
const FIRST = ['record_rule_limits_records', 'record_rule_lifted'];
const RULE_CASES: ReadonlyArray<{ id: string; what: string; object?: string; named?: string; base: string; add: string; notices: ReadonlyArray<string | null> }> = [
  { id: 'first', what: 'the first read rule to reach a reader', base: 'pin_rule_reader', add: 'pin_rule_own', notices: FIRST },
  { id: 'all_ops', what: 'a rule for every operation', base: 'pin_rule_reader', add: 'pin_rule_all_ops', notices: FIRST },
  { id: 'view_all', what: 'a View All holder on an object that is not private', base: 'pin_rule_view_all', add: 'pin_rule_own', notices: FIRST },
  ...BYPASSED_KINDS.flatMap((kind) => [
    { id: kind, what: `a reader of a ${kind} object`, object: `pin_${kind}_task`, base: `pin_${kind}_reader`, add: `pin_${kind}_own`, notices: FIRST },
    { id: `${kind}_view_all`, what: `a View All holder on a ${kind} object`, object: `pin_${kind}_task`, base: `pin_${kind}_view_all`, add: `pin_${kind}_own`, notices: [null, null] },
  ]),
  { id: 'every', what: 'a rule written for every object', named: '*', base: 'pin_rule_reader', add: 'pin_rule_every', notices: FIRST },
  { id: 'second', what: 'a second rule beside one already held', base: 'pin_rule_held', add: 'pin_rule_own', notices: [null, 'record_rules_changed'] },
  { id: 'same', what: 'the same predicate from another set', base: 'pin_rule_own', add: 'pin_rule_all_ops', notices: [null, null] },
  { id: 'off', what: 'a rule switched off', base: 'pin_rule_reader', add: 'pin_rule_off', notices: [null, null] },
  { id: 'writes', what: 'a rule for writes', base: 'pin_rule_reader', add: 'pin_rule_writes', notices: [null, null] },
  { id: 'checks', what: 'a rule that only checks what is written', base: 'pin_rule_reader', add: 'pin_rule_checks', notices: [null, null] },
  { id: 'elsewhere', what: 'a rule for a position the holder does not have', base: 'pin_rule_reader', add: 'pin_rule_elsewhere', notices: [null, null] },
  { id: 'scoped', what: 'a rule in place of the object\'s default row scope', ...SCOPED, base: 'pin_scoped_reader', add: 'pin_scoped_own', notices: ['record_rules_changed', 'record_rules_changed'] },
  { id: 'scoped_checks', what: 'a rule for writes only, which silences the default row scope', ...SCOPED, base: 'pin_scoped_reader', add: 'pin_scoped_checks', notices: [null, 'record_rules_changed'] },
];
/** One row each rule matches, and one no rule does: what a person sees of these is what the rules leave them. */
const RULE_ROWS = [{ assignee: 'ada', team: 'b' }, { assignee: 'bo', team: 'a' }, { assignee: 'bo', team: 'b' }];

const COMPANY_MODELS = ['company_read', 'company_read_write', 'public_read_company_write'];

const PIN_APP: any = {
  // A namespace, so an adjustment can be saved to the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: 'com.pin.impact', name: 'Access-impact door pins', version: '1.0.0', namespace: 'pin' },
  objects: [
    { name: 'pin_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'pin_opportunity', label: 'Opportunity', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'pin_lead', label: 'Lead', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    ...COMPANY_MODELS.map((sharingModel) => (
      { name: `pin_${sharingModel}`, label: sharingModel, sharingModel, fields: { name: { type: 'text', label: 'Name' } } })),
    // An owner of its own and no company: adjustable, and "own company" has nothing to go by.
    { name: 'pin_no_company', label: 'No company', sharingModel: 'private', ownership: 'none',
      fields: { name: { type: 'text', label: 'Name' }, owner_id: { type: 'lookup', label: 'Owner', reference: 'sys_user' } } },
    { name: 'pin_upgraded', label: 'Upgraded', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'pin_contact', label: 'Contact', sharingModel: 'private', fields: { stage: { type: 'text', label: 'Stage' } } },
    {
      name: 'pin_project', label: 'Project', sharingModel: 'private',
      fields: { name: { type: 'text', label: 'Name' }, budget: { type: 'number', label: 'Budget' } },
    },
    {
      name: 'pin_task', label: 'Task', sharingModel: 'public_read',
      fields: { assignee: { type: 'text', label: 'Assignee' }, team: { type: 'text', label: 'Team' } },
    },
    ...BYPASSED_KINDS.map((kind) => ({
      name: `pin_${kind}_task`, label: `Task (${kind})`, sharingModel: 'public_read', ...BYPASSED[kind],
      fields: { assignee: { type: 'text', label: 'Assignee' }, team: { type: 'text', label: 'Team' } },
    })),
    {
      name: 'pin_scoped_task', label: 'Scoped task', sharingModel: 'public_read',
      fields: { assignee: { type: 'text', label: 'Assignee' }, team: { type: 'text', label: 'Team' } },
      defaultRowScope: { name: 'pin_team_scope', operation: 'select', using: "team == 'a'" },
    },
  ],
  permissions: [
    { name: 'pin_sales_user', label: 'Sales user', objects: { pin_account: SALES, pin_opportunity: SALES, pin_lead: SALES } },
    // The member baseline (the app's default set): read of accounts.
    { name: 'pin_company_reader', label: 'Company reader', objects: Object.fromEntries(['pin_account', 'pin_upgraded', ...COMPANY_MODELS.map((m) => `pin_${m}`)]
      .map((object) => [object, { allowRead: true, allowEdit: true }])) },
    { name: 'pin_read_only', label: 'Read only', isDefault: true, objects: { pin_account: { allowRead: true } } },
    {
      name: 'pin_contributor', label: 'Contributor',
      objects: { pin_project: { allowRead: true, allowEdit: true } },
      fields: { 'pin_project.budget': { readable: true, editable: false } },
    },
    { name: 'pin_project_finance', label: 'Project finance', fields: { 'pin_project.budget': { readable: true, editable: false } } },
    { name: 'pin_liaison', label: 'Liaison', fields: { 'pin_project.budget': { readable: false, editable: false } } },
    { name: 'pin_manager', label: 'Manager', objects: { pin_contact: { allowRead: true } } },
    ...Object.entries(RULE_SETS).map(([name, body]) => ({ name, label: name, ...body })),
  ],
  positions: [
    { name: 'pin_finance_approver', label: 'Finance approver', permissionSets: ['pin_sales_user'] },
    { name: 'pin_sales_manager', label: 'Sales manager', permissionSets: ['pin_sales_user'] },
    { name: 'pin_contributor_role', label: 'Contributor role', permissionSets: ['pin_contributor'] },
    { name: 'pin_manager', label: 'Manager', permissionSets: ['pin_manager'] },
    // Each case twice: as the position is today, and as the proposal would leave it.
    ...RULE_CASES.flatMap(({ id, base, add }) => [
      { name: `pin_rule_${id}_now`, label: `${id} now`, permissionSets: [base] },
      { name: `pin_rule_${id}_after`, label: `${id} after`, permissionSets: [base, add] },
    ]),
  ],
  sharingRules: [{
    type: 'criteria', name: 'pin_share_contacts_with_managers', label: 'Contacts to managers',
    object: 'pin_contact', condition: "record.stage == 'qualified'", accessLevel: 'read',
    sharedWith: { type: 'position', value: 'pin_manager' }, active: true,
  }],
};

let kernel: any;
let httpServer: any;
let app: any;
let engine: any;
let adminToken: string;
let memberToken: string;
let org: string;
let prevNodeEnv: string | undefined;
const sys = { context: { isSystem: true } } as any;

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
async function as(token: string, method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res: Response = await req(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function signIn(who: { email: string; password: string }): Promise<string> {
  const res = await req('/auth/sign-in/email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(who),
  });
  if (!res.ok) throw new Error(`pin signIn failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as any).token;
}

async function signUpMember(who: { email: string; password: string }): Promise<string> {
  const auth: any = await kernel.getServiceAsync('auth');
  const ticket = auth.stageOperatorProvisioning(who.email);
  let res: Response;
  try {
    res = await req('/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: who.email, password: who.password, name: 'pin impact member', [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
    });
  } finally {
    auth.clearOperatorProvisioning(who.email);
  }
  if (!res.ok) throw new Error(`pin signUp failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as any).token;
}

/** One person in the organization: a user row, a membership, the positions they hold. */
async function seedPerson(id: string, name: string, role: 'member' | 'external', positions: readonly string[]): Promise<void> {
  await engine.insert('sys_user', { id, name, email: `${id}@example.com` }, sys);
  await engine.insert('sys_member', { organization_id: org, user_id: id, role }, sys);
  for (const position of positions) await engine.insert('sys_user_position', { user_id: id, position, organization_id: org }, sys);
}

async function impact(payload: unknown): Promise<{ status: number; body: any }> {
  return as(adminToken, 'POST', DOOR, payload);
}
const personOf = (answer: any, id: string) => answer.people.find((p: any) => p.userId === id);

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // the dev-admin seed, as `objectstack dev` / bootStack arm it

  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(PIN_APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'access-impact-door-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  engine = await kernel.getServiceAsync('objectql');
  adminToken = await signIn(ADMIN);
  memberToken = await signUpMember(MEMBER);

  // The administrator acts in one organization: the people are seeded there.
  const admin = await engine.findOne('sys_user', { where: { email: ADMIN.email }, ...sys });
  const sessions = await engine.find('sys_session', { where: { user_id: admin.id }, ...sys });
  org = sessions.map((s: any) => s.active_organization_id).find((o: unknown) => typeof o === 'string' && o !== '');
  if (!org) {
    const orgs = await engine.find('sys_organization', { limit: 1, ...sys });
    org = orgs[0]?.id;
    for (const s of sessions) await engine.update('sys_session', { active_organization_id: org }, { where: { id: s.id }, ...sys });
  }
  if (!org) throw new Error('precondition: the administrator acts in no organization');

  // S23: three holders of the finance approver position.
  await seedPerson('usr_li_na', 'Li Na', 'external', ['pin_finance_approver']);
  await seedPerson('usr_zhang_wei', 'Zhang Wei', 'member', ['pin_finance_approver', 'pin_sales_manager']);
  await seedPerson('usr_chen_jing', 'Chen Jing', 'member', ['pin_finance_approver']);
  // S24: contributors; one also holds the set that shows the field, one the set that hides it.
  await seedPerson('usr_project_plain', 'Plain Contributor', 'member', ['pin_contributor_role']);
  await seedPerson('usr_project_finance', 'Finance Contributor', 'member', ['pin_contributor_role']);
  await engine.insert('sys_user_permission_set', { user_id: 'usr_project_finance', permission_set: 'pin_project_finance', organization_id: org }, sys);
  await seedPerson('usr_project_liaison', 'Liaison Contributor', 'member', ['pin_contributor_role']);
  await engine.insert('sys_user_permission_set', { user_id: 'usr_project_liaison', permission_set: 'pin_liaison', organization_id: org }, sys);
  await seedPerson('usr_company_reader', 'Company Reader', 'member', []);
  await engine.insert('sys_user_permission_set', { user_id: 'usr_company_reader', permission_set: 'pin_company_reader', organization_id: org }, sys);
  // S26: a manager.
  await seedPerson('usr_manager', 'Manager One', 'member', ['pin_manager']);
  // Row-level rules: one holder of each case's position as it is, and one of it as proposed.
  for (const { id } of RULE_CASES) {
    await seedPerson(`usr_rule_${id}_now`, `Rule ${id} now`, 'member', [`pin_rule_${id}_now`]);
    await seedPerson(`usr_rule_${id}_after`, `Rule ${id} after`, 'member', [`pin_rule_${id}_after`]);
  }
  for (const object of ['pin_task', ...BYPASSED_KINDS.map((kind) => `pin_${kind}_task`), SCOPED.object]) {
    const stamp = engine.registry.getObject(object).fields.organization_id ? { organization_id: org } : {};
    for (const [i, row] of RULE_ROWS.entries()) await engine.insert(object, { id: `${object}_${i}`, ...stamp, ...row }, sys);
  }
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

describe('[ADR-0168] the access-impact door over HTTP', () => {
  it('S23: removing the sales set from the finance approver position gives its three holders three different answers', async () => {
    const res = await impact({ positionExtension: { extend: 'pin_finance_approver', removeSets: ['pin_sales_user'] } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const answer = res.body.data;
    expect(AccessImpactAnswerSchema.safeParse(answer).success).toBe(true);
    expect(answer.change).toMatchObject({ kind: 'position_extension', target: 'pin_finance_approver', permissionSetsRemoved: ['pin_sales_user'] });
    // Zhang Wei is the unchanged keeper, Chen Jing the changed one: two counts that cannot overlap.
    expect(answer.counts).toEqual({ holders: 3, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 1 });
    expect(answer.total).toBe(2);

    // Li Na: loses read, create, edit (and export) everywhere; nothing remains.
    const li = personOf(answer, 'usr_li_na');
    expect(li.changed).toBe(true);
    expect(li.lost.objects).toEqual([
      { object: 'pin_account', cells: ['allowCreate', 'allowEdit', 'allowExport', 'allowRead'] },
      { object: 'pin_lead', cells: ['allowCreate', 'allowEdit', 'allowExport', 'allowRead'] },
      { object: 'pin_opportunity', cells: ['allowCreate', 'allowEdit', 'allowExport', 'allowRead'] },
    ]);
    expect(li.remaining).toEqual([]);

    // Zhang Wei: no change; the other position still carries the set (and
    // the member baseline still gives the read of accounts).
    const zhang = personOf(answer, 'usr_zhang_wei');
    expect(zhang.changed).toBe(false);
    expect(zhang.remaining.map((r: any) => [r.permissionSet, r.source])).toEqual([
      ['pin_sales_user', { kind: 'position', position: 'pin_sales_manager' }],
      ['pin_read_only', { kind: 'baseline' }],
    ]);

    // Chen Jing: loses create and edit; keeps read of accounts through the member baseline.
    const chen = personOf(answer, 'usr_chen_jing');
    expect(chen.changed).toBe(true);
    expect(chen.lost.objects.find((o: any) => o.object === 'pin_account').cells).toEqual(['allowCreate', 'allowEdit', 'allowExport']);
    expect(chen.remaining).toEqual([expect.objectContaining({
      permissionSet: 'pin_read_only', source: { kind: 'baseline' }, objects: [{ object: 'pin_account', cells: ['allowRead'] }],
    })]);

    // The changed come first; and an external member holds the position.
    expect(answer.people.slice(0, 2).every((p: any) => p.changed)).toBe(true);
    expect(answer.notices).toContainEqual({ code: 'external_member_holders', params: { position: 'pin_finance_approver', people: 1 } });
  });

  it('S24: hiding the field names the set that still shows it; showing it names the set it outvotes', async () => {
    const hide = await impact({
      permissionSet: {
        name: 'pin_contributor',
        content: { objects: { pin_project: { allowRead: true, allowEdit: true } }, fields: { 'pin_project.budget': { readable: false, editable: false } } },
      },
    });
    expect(hide.status, JSON.stringify(hide.body)).toBe(200);
    const h = hide.body.data;
    expect(personOf(h, 'usr_project_plain').lost.fields).toEqual([{ field: 'pin_project.budget', cells: ['readable'] }]);
    const still = personOf(h, 'usr_project_finance');
    expect(still.changed).toBe(false);
    expect(still.remaining).toEqual([expect.objectContaining({
      permissionSet: 'pin_project_finance', source: { kind: 'direct' }, fields: [{ field: 'pin_project.budget', cells: ['readable'] }],
    })]);
    // Hiding the field changes nobody who keeps it: the finance holder is an unchanged keeper.
    expect(h.counts).toEqual({ holders: 3, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 });

    // The reverse: the liaison set shows the field it hides today.
    const show = await impact({
      permissionSet: { name: 'pin_liaison', content: { fields: { 'pin_project.budget': { readable: true, editable: false } } } },
    });
    expect(show.status, JSON.stringify(show.body)).toBe(200);
    // The liaison holder already reads it through the contributor set: nothing changes for them.
    expect(personOf(show.body.data, 'usr_project_liaison').changed).toBe(false);
  });

  it('S26: removing contact read from the manager set returns the sharing-rule notice', async () => {
    const res = await impact({ permissionSet: { name: 'pin_manager', content: { objects: { pin_contact: { allowRead: false } } } } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(personOf(res.body.data, 'usr_manager').lost.objects).toEqual([{ object: 'pin_contact', cells: ['allowRead'] }]);
    expect(res.body.data.notices).toContainEqual({
      code: 'sharing_rule_without_read',
      params: { rule: 'pin_share_contacts_with_managers', object: 'pin_contact', position: 'pin_manager', people: 1 },
    });
  });

  it('a default visibility change answers the record baseline each reader meets', async () => {
    const res = await impact({ sharingModel: { object: 'pin_account', sharingModel: 'public_read' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const chen = personOf(res.body.data, 'usr_chen_jing');
    expect(chen.gained.records).toEqual([{ object: 'pin_account', from: 'private', to: 'read' }]);
    // An external member meets the owner-only floor whatever the default.
    expect(personOf(res.body.data, 'usr_li_na')?.changed ?? false).toBe(false);
  });

  // This organization has no company, so "own company" is everyone (two companies: the dogfood file
  // `own-company-default-46270`, beside what each person then reads and changes).
  for (const [value, met] of [['company_read', 'read'], ['company_read_write', 'public'], ['public_read_company_write', 'public']] as const) {
    it(`a default visibility of ${value} is previewed: from it, to it, and back to the app's`, async () => {
      const readerAfter = async (object: string, sharingModel: string | null) => {
        const res = await impact({ sharingModel: { object, sharingModel } });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(AccessImpactAnswerSchema.safeParse(res.body.data).success).toBe(true);
        return personOf(res.body.data, 'usr_company_reader');
      };
      expect((await readerAfter('pin_account', value)).gained.records).toEqual([{ object: 'pin_account', from: 'private', to: met }]);
      const object = `pin_${value}`;
      expect((await readerAfter(object, 'private')).lost.records).toEqual([{ object, from: met, to: 'private' }]);
      expect((await readerAfter(object, null)).changed).toBe(false);
    });
  }

  it('⛔ an "own company" value the save refuses is no preview either: the records name no company', async () => {
    for (const sharingModel of COMPANY_MODELS) {
      const preview = await impact({ sharingModel: { object: 'pin_no_company', sharingModel } });
      expect(preview.status, JSON.stringify(preview.body)).toBe(400);
      expect(preview.body.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { reason: 'records_name_no_company' } });
      const save = await as(adminToken, 'PUT', '/security/object-default-visibility/pin_no_company', { sharingModel, confirmWidening: true, changeNote: 'pin' });
      expect(save.status, JSON.stringify(save.body)).toBe(400);
      expect(save.body.error.message).toBe(`${preview.body.error.message} Nothing was saved.`);
    }
    // The object itself is adjustable: every other value is previewed.
    expect((await impact({ sharingModel: { object: 'pin_no_company', sharingModel: 'public_read' } })).status).toBe(200);
  });

  it('a value still in force after an upgrade took the company off the records is compared as it is enforced', async () => {
    const save = await as(adminToken, 'PUT', '/security/object-default-visibility/pin_upgraded', { sharingModel: 'company_read', confirmWidening: true, changeNote: 'pin' });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    const readerAfter = async (sharingModel: string | null) => {
      const res = await impact({ sharingModel: { object: 'pin_upgraded', sharingModel } });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return personOf(res.body.data, 'usr_company_reader');
    };
    // CONTROL: with a company on the records, and none in the organization, "own company" is everyone.
    expect((await readerAfter(null)).lost.records).toEqual([{ object: 'pin_upgraded', from: 'read', to: 'private' }]);

    const owner = engine.registry.getObjectOwner('pin_upgraded');
    engine.registry.registerObject({
      name: 'pin_upgraded', label: 'Upgraded', sharingModel: 'private', ownership: 'none',
      fields: { name: { type: 'text', label: 'Name' }, owner_id: { type: 'lookup', label: 'Owner', reference: 'sys_user' } },
    }, owner.packageId, owner.namespace, 'own');
    const entry = await as(adminToken, 'GET', '/security/object-default-visibility/pin_upgraded');
    expect(entry.body.data, JSON.stringify(entry.body)).toMatchObject({ effective: 'company_read', appDefault: 'private', adjustable: true });
    expect((await readerAfter(null)).changed).toBe(false);
    expect((await readerAfter('public_read')).gained.records).toEqual([{ object: 'pin_upgraded', from: 'private', to: 'read' }]);
  });

  it('pages: the first page names the total and says it is truncated', async () => {
    const res = await impact({ positionExtension: { extend: 'pin_finance_approver', removeSets: ['pin_sales_user'] }, limit: 1 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ total: 2, limit: 1, offset: 0, truncated: true, holdersComplete: true });
    expect(res.body.data.people).toHaveLength(1);
  });

  it('writes nothing: no metadata row, no history row', async () => {
    const before = {
      meta: (await engine.find('sys_metadata', { ...sys })).length,
      history: (await engine.find('sys_metadata_history', { ...sys })).length,
    };
    await impact({ positionExtension: { extend: 'pin_finance_approver', removeSets: ['pin_sales_user'] } });
    await impact({ permissionSet: { name: 'pin_manager', content: { objects: { pin_contact: { allowRead: false } } } } });
    expect((await engine.find('sys_metadata', { ...sys })).length).toBe(before.meta);
    expect((await engine.find('sys_metadata_history', { ...sys })).length).toBe(before.history);
  });

  it('reads the saved state: after a real save through the adjustment door, the reverse change names the set it outvotes', async () => {
    // Save: the contributor set hides the field (ADR-0168 D3.3 door, a narrowing).
    const saved = await as(adminToken, 'PUT', '/security/permission-sets/pin_contributor/adjustment', {
      permissionSet: {
        objects: { pin_project: { allowRead: true, allowEdit: true } },
        fields: { 'pin_project.budget': { readable: false, editable: false } },
      },
      note: 'pin: hide the budget',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data.outcome).toBe('saved');

    // The reverse, proposed: show it again.
    const res = await impact({
      permissionSet: {
        name: 'pin_contributor',
        content: { objects: { pin_project: { allowRead: true, allowEdit: true } }, fields: { 'pin_project.budget': { readable: true, editable: false } } },
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const liaison = personOf(res.body.data, 'usr_project_liaison');
    expect(liaison.gained.fields).toEqual([{ field: 'pin_project.budget', cells: ['readable'], overriding: ['pin_liaison'] }]);
    expect(personOf(res.body.data, 'usr_project_plain').gained.fields).toEqual([{ field: 'pin_project.budget', cells: ['readable'] }]);
    // The finance holder reads it today through their own set: unchanged.
    expect(personOf(res.body.data, 'usr_project_finance').changed).toBe(false);
  });

  it('explain names a denial the organization\'s adjustment decides, with the app\'s value (S15)', async () => {
    const saved = await as(adminToken, 'PUT', '/security/permission-sets/pin_sales_user/adjustment', {
      permissionSet: { objects: { pin_account: { ...SALES, allowExport: false }, pin_opportunity: SALES, pin_lead: SALES } },
      note: 'pin: no account export',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const res = await as(adminToken, 'POST', '/security/explain', { object: 'pin_account', operation: 'export', userId: 'usr_zhang_wei' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const decision = res.body.data ?? res.body;
    expect(decision.allowed).toBe(false);
    const crud = decision.layers.find((l: any) => l.layer === 'object_crud');
    expect(crud.contributors).toContainEqual(expect.objectContaining({
      name: 'pin_sales_user',
      adjustment: { kind: 'cell_adjusted', permissionSet: 'pin_sales_user', cell: 'allowExport', appValue: true },
    }));
    // A granted operation the app's own cell decides carries no adjustment.
    const read = await as(adminToken, 'POST', '/security/explain', { object: 'pin_account', operation: 'read', userId: 'usr_zhang_wei' });
    const readCrud = (read.body.data ?? read.body).layers.find((l: any) => l.layer === 'object_crud');
    for (const c of readCrud.contributors) expect(c, c.name).not.toHaveProperty('adjustment');
  });

  it('explain names a set the organization took off a held position', async () => {
    // [ADR-0168 D3.2] Through Setup's position door, the only write of the row.
    const saved = await as(adminToken, 'PUT', '/security/positions/pin_finance_approver/adjustment', {
      removeSets: ['pin_sales_user'],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const res = await as(adminToken, 'POST', '/security/explain', { object: 'pin_account', operation: 'read', userId: 'usr_chen_jing' });
    const principal = (res.body.data ?? res.body).layers.find((l: any) => l.layer === 'principal');
    expect(principal.contributors).toContainEqual(expect.objectContaining({
      kind: 'permission_set', name: 'pin_sales_user', state: 'removed',
      adjustment: { kind: 'set_removed_from_position', permissionSet: 'pin_sales_user', position: 'pin_finance_approver' },
    }));
  });

  it('a body naming two changes, or none, is refused 400 VALIDATION_FAILED', async () => {
    for (const body of [{}, { sharingModel: { object: 'pin_account', sharingModel: null }, positionExtension: { extend: 'pin_manager' } }]) {
      const res = await impact(body);
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body?.error?.code).toBe('VALIDATION_FAILED');
    }
  });

  it('a position no adjustment may target is refused 400 VALIDATION_ERROR', async () => {
    const res = await impact({ positionExtension: { extend: 'everyone', removeSets: ['pin_read_only'] } });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
  });

  it('a signed-in caller without manage_metadata is refused 403 PERMISSION_DENIED', async () => {
    const res = await as(memberToken, 'POST', DOOR, { positionExtension: { extend: 'pin_finance_approver', removeSets: ['pin_sales_user'] } });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body?.error?.code).toBe('PERMISSION_DENIED');
  });
});

/**
 * What the answer says about the row-level rules on an object, before the save.
 * The door reads which rules apply on its own and evaluates none, so every case
 * is held against the enforcement: the rows its read filter (as the explain door
 * reports it) leaves a person whose position is as it is today, and one whose
 * position is as proposed.
 */
describe('[ADR-0168] the access-impact door says where row-level rules change what people see', () => {
  /** The seeded rows of `object` the enforcement leaves this person: its own composed read filter, run over them. */
  async function seen(object: string, userId: string): Promise<string[]> {
    const res = await as(adminToken, 'POST', '/security/explain', { object, operation: 'read', userId });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { allowed, readFilter } = res.body.data ?? res.body;
    expect(allowed).toBe(true);
    const rows = await engine.find(object, { ...(readFilter ? { where: readFilter } : {}), ...sys });
    return rows.map((r: any) => r.id);
  }

  it.each(RULE_CASES)('$what: the answer agrees with the records seen, both ways', async ({ id, object = 'pin_task', named = object, add, notices }) => {
    const now = await seen(object, `usr_rule_${id}_now`);
    const after = await seen(object, `usr_rule_${id}_after`);
    expect(now.length).toBeGreaterThan(0);
    const hidden = now.some((r) => !after.includes(r));
    const shown = after.some((r) => !now.includes(r));

    const proposals = [
      { holder: `usr_rule_${id}_now`, extension: { extend: `pin_rule_${id}_now`, addSets: [{ name: add }] }, fewer: hidden, more: shown },
      // The reverse: taking the same set off the position that carries it.
      { holder: `usr_rule_${id}_after`, extension: { extend: `pin_rule_${id}_after`, removeSets: [add] }, fewer: shown, more: hidden },
    ];
    for (const [i, { holder, extension, fewer, more }] of proposals.entries()) {
      const res = await impact({ positionExtension: extension });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(AccessImpactAnswerSchema.safeParse(res.body.data).success).toBe(true);
      const person = personOf(res.body.data, holder);
      const entry = { object: named, permissionSets: [add] };
      const said = res.body.data.notices.filter((n: any) => n.code.startsWith('record_rule')).map((n: any) => [n.code, n.params]);
      const notice = notices[i] ? [notices[i], { ...entry, people: 1 }] : undefined;
      expect(person.changed).toBe(fewer || more);
      if (named === '*') {
        // Such a rule also takes the place of the platform objects' own default
        // scopes, which the answer says beside it: only what it does to an
        // object no rule reached is read here.
        expect(fewer).not.toBe(more);
        expect((fewer ? person.lost : person.gained).recordRules).toContainEqual(entry);
        expect(said).toContainEqual(notice);
        continue;
      }
      expect(person.lost.recordRules).toEqual(fewer ? [entry] : undefined);
      expect(person.gained.recordRules).toEqual(more ? [entry] : undefined);
      expect(said).toEqual(notice ? [notice] : []);
    }
  });
});

/**
 * The card's measurement: 1,000 seeded holders, the first page and the total.
 * Opt-in (`OS_TEST_ACCESS_IMPACT_SCALE=1`): seeding a thousand people through
 * the engine costs tens of seconds of wall on its own, far over a test file's
 * line, and the reading it prints is the one the PR records. Every behaviour
 * it reads is pinned above at a handful of holders.
 */
describe.runIf(process.env.OS_TEST_ACCESS_IMPACT_SCALE === '1')('[ADR-0168] the access-impact door at 1,000 holders', () => {
  const HOLDERS = 1000;
  it('answers the first page and the total for 1,000 seeded holders of one position', async () => {
    const seedStart = Date.now();
    for (let i = 0; i < HOLDERS; i++) {
      const id = `usr_scale_${String(i).padStart(4, '0')}`;
      await engine.insert('sys_user', { id, name: `Scale ${i}`, email: `${id}@example.com` }, sys);
      await engine.insert('sys_member', { organization_id: org, user_id: id, role: 'member' }, sys);
      await engine.insert('sys_user_position', { user_id: id, position: 'pin_contributor_role', organization_id: org }, sys);
    }
    const seeded = Date.now() - seedStart;
    const start = Date.now();
    const res = await impact({ positionExtension: { extend: 'pin_contributor_role', removeSets: ['pin_contributor'] } });
    const answered = Date.now() - start;
    console.log(`[access-impact scale] seeded ${HOLDERS} holders in ${seeded} ms; first page + total answered in ${answered} ms`);
    expect(res.status, JSON.stringify(res.body).slice(0, 500)).toBe(200);
    // The 1,000 seeded holders and the three contributors seeded above.
    expect(res.body.data.counts.holders).toBe(HOLDERS + 3);
    expect(res.body.data.people).toHaveLength(50);
    expect(res.body.data).toMatchObject({ truncated: true, holdersComplete: true });
  }, 300_000);
});
