// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48282] A file whose list view, or whose object's own list view, charts a
// dataset of the same file installs, on a booted server and at the door an
// administrator uses (`POST /marketplace/install-local`): as an unmanaged copy
// of an app, and as an app's customization package, whose check before the first
// write answers what the install does. A chart on a dataset nobody holds is
// refused by both, and nothing of the file stays.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { pairOf } from './customization-pair.js';

const CRM = 'com.example.crm';
const CASE = 120_000;
type Item = Record<string, any>;

/** An object with a chart of its own, a list view that charts, and the dataset both read. */
const items = (ns: string, dataset = `${ns}_stops`): Item => {
  const list = { type: 'chart', label: 'Chart', columns: ['name'], chart: { chartType: 'bar', dataset, dimensions: ['by_name'], values: ['stops'] } };
  return {
    objects: [{
      name: `${ns}_stop`, label: 'Stop', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } },
      listViews: { by_name: { name: 'by_name', ...list } },
    }],
    viewItems: [{ name: `${ns}_stop.chart`, object: `${ns}_stop`, viewKind: 'list', label: 'Chart', config: list }],
    datasets: [{
      name: `${ns}_stops`, label: 'Stops', object: `${ns}_stop`,
      dimensions: [{ name: 'by_name', label: 'Name', field: 'name', type: 'string' }],
      measures: [{ name: 'stops', label: 'Stops', aggregate: 'count' }],
    }],
  };
};

describe('a file that charts its own dataset, at install-local', () => {
  let stack: VerifyStack;
  let admin: string;
  let dir: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'own-dataset-charts-'));
    stack = await bootStack(crmStack as never, { extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir })] });
    admin = await stack.signIn();
  }, 180_000);
  afterAll(async () => {
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body as never);
    return { status: res.status, body: (await res.json().catch(() => null)) as Item };
  };
  const copyOf = (ns: string, of: Item) => call('POST', '/marketplace/install-local', {
    manifest: { id: `com.vendor.${ns}`, name: ns, version: '1.0.0', type: 'app', namespace: ns, installModes: ['managed', 'unmanaged'], ...of },
    installMode: 'unmanaged',
  });
  const pair = (of: Item) => call('POST', '/marketplace/install-local', {
    manifest: { id: pairOf(CRM), name: 'CRM (custom)', version: '0.1.0', namespace: 'crm_custom', dependencies: { [CRM]: '*' }, ...of },
  });
  const served = async (type: string, name: string) => (await call('GET', `/meta/${type}/${encodeURIComponent(name)}`)).status;

  it('an unmanaged copy', async () => {
    const refused = await copyOf('odn', items('odn', 'odn_nowhere'));
    expect([refused.status, refused.body?.error?.code]).toEqual([422, 'INVALID_METADATA']);
    expect(refused.body.error.message).toContain('binds dataset "odn_nowhere", which resolves to no declared dataset');
    expect(await served('object', 'odn_stop')).toBe(404);

    const res = await copyOf('odc', items('odc'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.copied.map((c: Item) => `${c.type}/${c.name}`)).toEqual(['object/odc_stop', 'view/odc_stop.chart', 'dataset/odc_stops']);
    expect(await served('view', 'odc_stop.chart')).toBe(200);
  }, CASE);

  it("an app's customization package", async () => {
    const refused = await pair(items('crm_custom', 'crm_custom_nowhere'));
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(refused.body.error.details.refused.map((r: Item) => [r.type, r.issues?.[0]?.rule])).toEqual([
      ['object', 'chart-dataset-unknown'], ['view', 'chart-dataset-unknown'],
    ]);
    expect(refused.body.error.details.written).toEqual([]);

    const res = await pair(items('crm_custom'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await served('dataset', 'crm_custom_stops')).toBe(200);
  }, CASE);

  it('a customization package that replaces a dataset is judged by the dataset in the file', async () => {
    const first = await pair(items('crm_custom'));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const renamed = JSON.parse(JSON.stringify(items('crm_custom')).replaceAll('by_name', 'by_title')) as Item;
    const old = { ...items('crm_custom'), datasets: renamed.datasets };

    const refused = await pair(old);
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(refused.body.error.details.refused.map((r: Item) => [r.type, r.issues?.[0]?.rule])).toEqual([
      ['object', 'chart-dimension-unknown'], ['view', 'chart-dimension-unknown'],
    ]);

    // So is a dataset the file moves to another object, while a list of the old one still charts it.
    const other = { name: 'crm_custom_leg', label: 'Leg', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
    const of = items('crm_custom');
    const moved = await pair({ ...of, objects: [...of.objects, other], datasets: [{ ...of.datasets[0], object: other.name }] });
    expect(moved.status, JSON.stringify(moved.body)).toBe(422);
    expect(moved.body.error.details.refused.map((r: Item) => [r.type, r.issues?.[0]?.rule])).toEqual([
      ['object', 'list-view-chart-dataset-foreign-object'], ['view', 'list-view-chart-dataset-foreign-object'],
    ]);

    const res = await pair(renamed);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }, CASE);
});
