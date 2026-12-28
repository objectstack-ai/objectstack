// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] The `company` depth of a person: which companies their posts
 * bring, beside what other depths, and that nothing that fails brings more.
 */

import { describe, expect, it, vi } from 'vitest';
import type { RecordDepth } from '@objectstack/spec/contracts';
import type { ObjectAccessScope, PermissionSet, TenancyPosture } from '@objectstack/spec/security';
import { CompanyDepth } from './company-depth.js';
import { PermissionEvaluator } from './permission-evaluator.js';
import { depthName, describeDepthCompanies, resolveCeilingDepth, resolveRecordDepth, type HeldPost, type RecordDepthHost } from './record-depth.js';

const DEAL = 'deal';
const ORG = 'org_a';
const evaluator = new PermissionEvaluator();
type Row = Record<string, unknown>;

const set = (name: string, bits: Row = {}): PermissionSet =>
  ({ name, label: name, objects: { [DEAL]: { allowRead: true, allowEdit: true, ...bits } } }) as unknown as PermissionSet;
const depthSet = (name: string, scope: ObjectAccessScope) => set(name, { readScope: scope, writeScope: scope });
const COMPANY = depthSet('company', 'company');
const at = (unit: string | null, position: string | null = unit === null ? null : `at_${unit}`): HeldPost => ({ position, unit });

/** Group: Finance beside East (Sales, Suzhou) and South (Shop). */
const unitsOf = (organization: string, rows: ReadonlyArray<readonly [string, string, string | null]>): Row[] =>
  rows.map(([id, kind, parent]) => ({ id, kind, parent_business_unit_id: parent, organization_id: organization, active: true }));
const GROUP = unitsOf(ORG, [
  ['group', 'division', null], ['finance', 'department', 'group'],
  ['east', 'company', 'group'], ['sales', 'department', 'east'], ['suzhou', 'company', 'east'],
  ['south', 'company', 'group'], ['shop', 'department', 'south'],
]);
const ONE_COMPANY = unitsOf(ORG, [['group', 'division', null], ['east', 'company', 'group'], ['sales', 'department', 'east']]);

function world(options: {
  units?: Row[];
  memberOf?: string[];
  posture?: TenancyPosture;
  onlyOrganization?: string | null;
  broken?: string;
  schema?: unknown;
} = {}) {
  const tables: Record<string, Row[]> = {
    sys_business_unit: options.units ?? GROUP,
    sys_business_unit_member: (options.memberOf ?? []).map((unit) => ({ user_id: 'zhang', business_unit_id: unit, organization_id: ORG })),
  };
  // Reads plain equality and `$in`, and refuses a query with a combinator.
  const readRows = vi.fn(async (object: string, query: { where: Record<string, any> }) => {
    if (object === options.broken) throw new Error('connection refused');
    return (tables[object] ?? []).filter((row) => Object.entries(query.where).every(([key, want]) => {
      if (key.startsWith('$')) throw new Error('this double reads no combinator');
      return Array.isArray(want?.$in) ? want.$in.includes(row[key]) : row[key] === want;
    }));
  });
  const warn = vi.fn();
  const epoch = { current: 1 };
  const ql = { find: readRows, getSchema: () => options.schema ?? { name: DEAL, fields: { name: { type: 'text' } } } };
  const companyDepth = new CompanyDepth({
    ql, logger: { warn }, epoch, tenancyPosture: options.posture ?? 'single',
    resolveKernelService: (name) => (name === 'tenancy' ? { defaultOrgId: async () => options.onlyOrganization ?? null } : undefined),
  });
  const host: RecordDepthHost = { permissionEvaluator: evaluator, ql, logger: { warn }, companyDepth };
  return { readRows, warn, epoch, host };
}

type Held = Array<[PermissionSet, ...HeldPost[]]>;
const contextOf = (held: Held, more: Row = {}): Row => ({
  userId: 'zhang', tenantId: ORG, positions: [],
  permissionSetAddresses: held.map(([{ name }, ...posts]) => ({ packageId: null, name, posts })),
  ...more,
});
const ask = (w: ReturnType<typeof world>, opClass: 'read' | 'write', held: Held, more: Row = {}) =>
  resolveRecordDepth(w.host, opClass, DEAL, contextOf(held, more), held.map(([one]) => one));
const reach = (withoutCompany: boolean, ...companies: string[]) => ({ companies, withoutCompany });
const AT_TOP = { ...reach(true, 'east', 'group', 'south', 'suzhou'), countedUnits: ['east', 'group', 'south', 'suzhou'], topOf: ['group'] };
const AT_SALES: Held = [[COMPANY, at('sales')]];
const EAST: RecordDepth = { scope: 'own', companies: reach(false, 'east', 'group') };

describe('[ADR-0117 D6] the companies a person\'s posts bring', () => {
  it('a post reaches the companies it covers and the group\'s records; one at the top reaches every company', async () => {
    expect(await ask(world(), 'read', AT_SALES)).toEqual(EAST);
    expect(await ask(world(), 'write', AT_SALES)).toEqual(EAST);
    expect(await ask(world(), 'read', [[COMPANY, at('group')]])).toEqual({ scope: 'own', companies: AT_TOP });
    // A head-office department has no company.
    expect(await ask(world(), 'read', [[COMPANY, at('finance')]])).toEqual({ scope: 'own' });
  });

  it('only the post that declares it brings its companies, and several add up', async () => {
    expect(await ask(world(), 'read', [[COMPANY, at('sales')], [set('plain'), at('shop')]])).toEqual(EAST);
    expect(await ask(world(), 'read', [[COMPANY, at('sales'), at('shop')]])).toEqual({ scope: 'own', companies: reach(false, 'east', 'group', 'south') });
  });

  it('reading and writing are apart, and a write depth counts where the post grants a write', async () => {
    const reader = set('reader', { readScope: 'company', writeScope: 'own' });
    expect(await ask(world(), 'read', [[reader, at('sales')]])).toEqual(EAST);
    expect(await ask(world(), 'write', [[reader, at('sales')]])).toEqual({ scope: 'own' });
    const noGrant = set('no_grant', { allowEdit: false, writeScope: 'company' });
    const writer = set('writer', { writeScope: 'own' });
    expect(await ask(world(), 'write', [[noGrant, at('sales')], [writer, at('shop')]])).toEqual({ scope: 'own' });
    expect(await ask(world(), 'write', [[noGrant, at('sales')], [writer, at('sales')]])).toEqual(EAST);
  });

  it('stands beside a depth that goes by owners, and `org`, View All and Modify All cover it', async () => {
    expect(await ask(world(), 'read', [[COMPANY, at('sales')], [depthSet('unit', 'unit'), at('shop')]]))
      .toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['shop'] }], companies: reach(false, 'east', 'group') });
    for (const wide of [depthSet('org', 'org'), set('all', { viewAllRecords: true }), set('mod', { modifyAllRecords: true })]) {
      const w = world();
      expect(await ask(w, 'read', [[COMPANY, at('sales')], [wide, at('shop')]])).toEqual({ scope: 'org' });
      expect(w.readRows).not.toHaveBeenCalled();
    }
  });

  it('a set held without a unit counts for the units of the person', async () => {
    expect(await ask(world({ memberOf: ['shop'] }), 'read', [[COMPANY, at(null)]])).toEqual({ scope: 'own', companies: reach(false, 'group', 'south') });
    expect(await ask(world(), 'read', [[COMPANY, at(null)]])).toEqual({ scope: 'own' });
  });

  it('an organization with fewer than two companies: it is `org`', async () => {
    expect(await ask(world({ units: ONE_COMPANY }), 'read', AT_SALES)).toEqual({ scope: 'org', companies: 'every' });
    expect(await ask(world({ units: [] }), 'write', [[COMPANY, at(null)]])).toEqual({ scope: 'org', companies: 'every' });
  });

  it('nobody who does not hold it pays for it', async () => {
    const w = world();
    expect(await ask(w, 'read', [[depthSet('unit', 'unit'), at('sales')]])).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['sales'] }] });
    expect(w.readRows).not.toHaveBeenCalled();
  });

  it('an object whose records name no company: it adds nothing, unless the organization has one company', async () => {
    for (const schema of [{ name: DEAL, fields: {}, ownership: 'org' }, { name: DEAL, fields: {}, external: { remoteName: 'r' } }]) {
      expect(await ask(world({ schema }), 'read', AT_SALES)).toEqual({ scope: 'own' });
      expect(await ask(world({ schema, units: ONE_COMPANY }), 'read', AT_SALES)).toEqual({ scope: 'org', companies: 'every' });
    }
  });
});

describe('[ADR-0117 D6] the organization, an agent, and what fails', () => {
  it('a request without an organization is the only organization\'s; with none it adds nothing', async () => {
    expect(await ask(world({ onlyOrganization: ORG }), 'read', AT_SALES, { tenantId: undefined })).toEqual(EAST);
    expect(await ask(world(), 'read', AT_SALES, { tenantId: undefined })).toEqual({ scope: 'own' });
  });

  it('a request that reads several organizations judges each record by its own', async () => {
    const more = { accessible_org_ids: [ORG, 'org_b'] };
    const two = [...ONE_COMPANY, ...unitsOf('org_b', [['b1', 'company', null], ['b2', 'company', null]])];
    expect(await ask(world({ posture: 'group', units: two }), 'read', AT_SALES, more))
      .toEqual({ scope: 'own', companies: { ...reach(false, 'east', 'group'), wholeOrganizations: [ORG] } });
    // The records without a company are those of the organization the post is in.
    expect(await ask(world({ posture: 'group' }), 'read', [[COMPANY, at('group')]], more))
      .toEqual({ scope: 'own', companies: { ...AT_TOP, organization: ORG, wholeOrganizations: ['org_b'] } });
    // Records that cannot be told by organization: the marks alone.
    expect(await ask(world({ posture: 'group', schema: { name: DEAL, fields: {}, external: { remoteName: 'r' } } }), 'read', AT_SALES, more)).toEqual({ scope: 'own' });
    expect(await ask(world({ posture: 'group', units: ONE_COMPANY }), 'read', AT_SALES, more)).toEqual({ scope: 'org', companies: 'every' });
    // Without that posture a request reads its own organization alone.
    expect(await ask(world({ units: two }), 'read', AT_SALES, more)).toEqual({ scope: 'org', companies: 'every' });
  });

  it('units or memberships that cannot be read add nothing, and the log says so', async () => {
    for (const broken of ['sys_business_unit', 'sys_business_unit_member']) {
      const w = world({ broken });
      expect(await ask(w, 'read', [[COMPANY, at('sales'), at(null)]])).toEqual({ scope: 'own' });
      expect(w.warn).toHaveBeenCalledTimes(1);
    }
  });

  it('a context that does not state its posts has them read: this one holds none, so nothing is added', async () => {
    const context = { userId: 'zhang', tenantId: ORG, permissions: ['company'], permissionSetAddresses: [{ packageId: null, name: 'company' }] };
    expect(await resolveRecordDepth(world().host, 'read', DEAL, context, [COMPANY])).toEqual({ scope: 'own' });
  });

  it('on an agent\'s own sets it is a ceiling: the companies of the units the person belongs to', async () => {
    const context = { userId: 'agent', tenantId: ORG, positions: ['org_owner'], onBehalfOf: { userId: 'zhang' } };
    const ceiling = (w: ReturnType<typeof world>, one: PermissionSet) => resolveCeilingDepth(w.host, 'read', DEAL, context, [one]);
    expect(await ceiling(world({ memberOf: ['sales'] }), COMPANY)).toEqual(EAST);
    expect(await ceiling(world(), COMPANY)).toEqual({ scope: 'own' });
    expect(await ceiling(world({ units: ONE_COMPANY }), COMPANY)).toEqual({ scope: 'org', companies: 'every' });
    expect(await ceiling(world(), set('silent'))).toEqual({ scope: 'org' });
    expect(await ceiling(world(), depthSet('unit', 'unit'))).toEqual({ scope: 'unit' });
  });

  it('one request reads the companies once, for every object and both classes; a write in between reads them again', async () => {
    const w = world();
    const context = contextOf(AT_SALES);
    const again = (opClass: 'read' | 'write') => resolveRecordDepth(w.host, opClass, DEAL, context, [COMPANY]);
    await again('read');
    const reads = w.readRows.mock.calls.length;
    await again('write');
    await again('read');
    expect(w.readRows).toHaveBeenCalledTimes(reads);
    w.epoch.current += 1;
    await again('read');
    expect(w.readRows).toHaveBeenCalledTimes(reads * 2);
  });

  it('has a name to compare and to show, and says its companies', async () => {
    expect(depthName(EAST)).toBe('company');
    expect(depthName({ scope: 'org', companies: 'every' })).toBe('org');
    expect(depthName({ scope: 'unit' })).toBe('unit');
    const ql = { find: async () => [{ id: 'east', name: 'East' }, { id: 'group', name: 'Group' }] };
    expect(await describeDepthCompanies(ql, EAST)).toContain('marked with East, Group');
    expect(await describeDepthCompanies(ql, { scope: 'org', companies: 'every' })).toContain('fewer than two companies');
    expect(await describeDepthCompanies(ql, { scope: 'unit' })).toBe('');
  });
});
