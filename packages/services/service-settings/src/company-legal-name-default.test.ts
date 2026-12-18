// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup › Company info: on an instance whose company settings were never
 * saved, the legal name reads the caller organization's own name as its
 * default (`source: 'default'`, nothing written); once saved, the stored value
 * wins (objectstack#41378).
 */

import { describe, it, expect, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { SettingsService, type SettingsOrganizationSource } from './settings-service.js';
import { wrapEngineAsSettingsEngine } from './settings-service-plugin.js';
import type { SettingsEngine } from './settings-service.types.js';
import { companySettingsManifest } from './manifests/company.manifest.js';

type Row = Record<string, unknown>;

/**
 * A data-engine double over plain arrays (equality `where` only), handed to the
 * service through the production adapter, `wrapEngineAsSettingsEngine`. Its
 * `update` binds rows by the real engine's dispatch verdict.
 */
function makeEngine(organizations: Row[]) {
  const tables = new Map<string, Row[]>([['sys_organization', organizations.map((o) => ({ ...o }))]]);
  const rowsOf = (object: string) => {
    let rows = tables.get(object);
    if (!rows) tables.set(object, (rows = []));
    return rows;
  };
  const matches = (row: Row, where: Record<string, unknown> | undefined): boolean =>
    !where || Object.entries(where).every(([k, v]) => {
      if (k === '$or') return (v as Record<string, unknown>[]).some((branch) => matches(row, branch));
      if (k.startsWith('$')) throw new Error(`engine double: unsupported operator ${k}`);
      if (v !== null && typeof v === 'object') throw new Error(`engine double: unsupported condition on '${k}'`);
      return (row[k] ?? null) === (v ?? null);
    });
  let nextId = 0;
  const engine = {
    async find(object: string, query: { where?: Record<string, unknown>; limit?: number }) {
      const hits = rowsOf(object).filter((r) => matches(r, query?.where));
      return (typeof query?.limit === 'number' ? hits.slice(0, query.limit) : hits).map((r) => ({ ...r }));
    },
    async insert(object: string, data: Row) {
      const row = { id: `row_${++nextId}`, ...data };
      rowsOf(object).push(row);
      return { ...row };
    },
    async update(object: string, data: Row, options?: Record<string, unknown>) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      const { id: _id, ...fields } = data;
      for (const r of rowsOf(object)) {
        const hit = dispatch.kind === 'by-id'
          ? r.id === dispatch.id
          : matches(r, options?.where as Record<string, unknown> | undefined);
        if (hit) Object.assign(r, fields);
      }
      return { ...data };
    },
  };
  return {
    engine: wrapEngineAsSettingsEngine(engine as unknown as IDataEngine),
    settingRows: () => rowsOf('sys_setting'),
  };
}

function rig(
  organizations: Row[],
  derived: Awaited<ReturnType<SettingsOrganizationSource>> = { kind: 'no-organization-object' },
) {
  const { engine, settingRows } = makeEngine(organizations);
  const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const svc = new SettingsService({ env: {}, logger } as any);
  svc.registerManifest(companySettingsManifest);
  svc.bindEngine(engine, undefined, { organization: async () => derived });
  return { svc, settingRows, logger };
}

const ORGS = [
  { id: 'org_a', name: 'Acme Industries' },
  { id: 'org_b', name: 'Globex' },
];

describe('Company legal name defaults to the organization name until saved (objectstack#41378)', () => {
  it('never saved: the legal name reads the organization name, as the default, and nothing is written', async () => {
    const { svc, settingRows } = rig(ORGS);

    expect(await svc.get('company', 'legal_name', { tenantId: 'org_a' }))
      .toMatchObject({ value: 'Acme Industries', source: 'default' });
    const page = await svc.getNamespace('company', { tenantId: 'org_a' });
    expect(page.values.legal_name).toMatchObject({ value: 'Acme Industries', source: 'default' });
    // Each organization reads its own name.
    expect((await svc.get('company', 'legal_name', { tenantId: 'org_b' })).value).toBe('Globex');
    expect(settingRows()).toHaveLength(0);
  });

  it('once saved, the stored value wins; a clear returns to the organization name', async () => {
    const { svc } = rig(ORGS);

    await svc.set('company', 'legal_name', 'Acme Industries GmbH', { tenantId: 'org_a' });
    expect(await svc.get('company', 'legal_name', { tenantId: 'org_a' }))
      .toMatchObject({ value: 'Acme Industries GmbH', source: 'tenant' });
    // Another organization's unsaved page is untouched by that save.
    expect(await svc.get('company', 'legal_name', { tenantId: 'org_b' }))
      .toMatchObject({ value: 'Globex', source: 'default' });

    await svc.setMany('company', { legal_name: null }, { tenantId: 'org_a' });
    expect(await svc.get('company', 'legal_name', { tenantId: 'org_a' }))
      .toMatchObject({ value: 'Acme Industries', source: 'default' });
  });

  it('CONTROL: the other company keys keep their manifest defaults', async () => {
    const { svc } = rig(ORGS);
    const page = await svc.getNamespace('company', { tenantId: 'org_a' });
    expect(page.values.registration_number?.value ?? null).toBeNull();
    expect(page.values.address_line1?.value ?? null).toBeNull();
  });

  it('with no organization to name, or one with no name, the legal name stays empty', async () => {
    const { svc } = rig([{ id: 'org_blank', name: '' }]);
    expect((await svc.get('company', 'legal_name', { tenantId: 'org_missing' })).value ?? null).toBeNull();
    expect((await svc.get('company', 'legal_name', { tenantId: 'org_blank' })).value ?? null).toBeNull();
    expect((await svc.get('company', 'legal_name', {})).value ?? null).toBeNull();
  });

  it('a caller with no organization of its own reads the derived organization name, and empty where none is derived', async () => {
    // ADR-0131 D9: with no wall and one organization, the deployment derives
    // that organization for a caller that names none.
    const solo = rig([{ id: 'org_solo', name: 'Solo Trading' }], { kind: 'derived', organizationId: 'org_solo' });
    expect(await solo.svc.get('company', 'legal_name', {}))
      .toMatchObject({ value: 'Solo Trading', source: 'default' });
    // Several organizations: D9 derives none, so nothing is named.
    const several = rig(ORGS, { kind: 'refuse', reason: 'ambiguous-organization', organizationCount: 2 });
    expect((await several.svc.get('company', 'legal_name', {})).value ?? null).toBeNull();
  });

  it('an organization read that fails leaves the legal name empty and says so once', async () => {
    const { svc, logger } = rig(ORGS);
    const engine = (svc as any).engine as SettingsEngine;
    const find = engine.find.bind(engine);
    engine.find = async (object, opts) => {
      if (object === 'sys_organization') throw new Error('store offline');
      return find(object, opts);
    };
    expect((await svc.get('company', 'legal_name', { tenantId: 'org_a' })).value ?? null).toBeNull();
    expect((await svc.get('company', 'legal_name', { tenantId: 'org_a' })).value ?? null).toBeNull();
    const said = logger.warn.mock.calls.filter(([m]) => String(m).includes('company.legal_name'));
    expect(said).toHaveLength(1);
  });
});
