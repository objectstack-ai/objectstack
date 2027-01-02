// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rule these pins hold: a package answer carries no credential, at the
 * position the item's own metadata type withholds or at one no schema can
 * judge; and a served package saved back keeps what the read withheld.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLURAL_TO_SINGULAR } from '../meta-spelling/manifest-collection-spelling';
import { AssembledPackageBodySchema } from '../stack.zod';
import { InstalledPackageSchema } from './package-registry.zod';
import {
  getMetadataTypeRedactor,
  listMetadataTypeRedactorTypes,
  registerMetadataTypeRedactor,
  restoreWithheldPackageValues,
} from './metadata-type-redaction';
import {
  PACKAGE_MANIFEST_SERVED_KEYS,
  PACKAGE_RECORD_SERVED_KEYS,
} from './package-manifest-redaction';

const redact = (item: Record<string, unknown>) => getMetadataTypeRedactor('package')!(item);

const manifest = () => ({
  id: 'com.example.crm',
  name: 'CRM',
  namespace: 'crm',
  version: '1.0.0',
  type: 'app',
  dependencies: { 'com.example.base': '^1.0.0' },
  datasources: [
    { name: 'pg', driver: 'postgres', config: { host: 'h', password: 'S3', url: 'postgres://u:S3@h/db' } },
    { name: 'own', driver: 'com.example.driver', config: { host: 'h', secretThing: 'S3', nested: { a: 'S3' } } },
    'src/datasources/*.ts',
  ],
  connectors: [{ name: 'c', type: 'api', provider: 'rest', auth: { type: 'bearer', token: 'S3' } }],
  webhooks: [{ name: 'w', url: 'https://x.test', secret: 'S3', headers: { Authorization: 'S3' } }],
  picklistExtensions: [{ extend: 'stage', options: [] }],
  data: [{ object: 'crm_lead', externalId: 'name', records: [{ name: 'S3' }] }],
  server: { apiKey: 'S3' },
  devLogins: [{ email: 'a@b.test', password: 'S3' }],
  configuration: { properties: { k: { default: 'S3' } } },
});
const record = () => ({
  manifest: manifest(),
  status: 'installed',
  enabled: true,
  source: 'marketplace',
  settings: { apiKey: 'S3' },
  unknownRecordKey: 'S3',
  writable: true,
  _packageId: 'com.example.crm',
  _diagnostics: { valid: true },
});

describe('the package redactor', () => {
  it('is a built-in, so every composition that serves a package has it', () => {
    expect(listMetadataTypeRedactorTypes()).toContain('package');
  });

  it.each([['a record', record()], ['a bare manifest', manifest()]])('serves %s with no credential in it', (_n, body) => {
    const { item, redactedKeys } = redact(body as Record<string, unknown>);
    expect(JSON.stringify(item)).not.toContain('S3');
    expect(redactedKeys.length).toBeGreaterThan(0);
    expect(redactedKeys).toEqual([...redactedKeys].sort());
  });

  it('keeps the identity, the lifecycle and the parts a package screen reads', () => {
    const { item } = redact(record());
    const served = item.manifest as Record<string, any>;
    expect(item).toMatchObject({
      status: 'installed', enabled: true, source: 'marketplace', writable: true,
      _packageId: 'com.example.crm', _diagnostics: { valid: true },
    });
    expect(served).toMatchObject({
      id: 'com.example.crm', name: 'CRM', namespace: 'crm', version: '1.0.0', type: 'app',
      dependencies: { 'com.example.base': '^1.0.0' },
      picklistExtensions: [{ extend: 'stage', options: [] }],
    });
    expect(served.datasources[0]).toMatchObject({ name: 'pg', driver: 'postgres', config: { host: 'h' } });
    expect(served.datasources[2]).toBe('src/datasources/*.ts');
    expect(served.data).toEqual([{ object: 'crm_lead', externalId: 'name', records: [] }]);
  });

  it('withholds the whole config of a driver whose contract the platform does not hold', () => {
    const { item, redactedKeys } = redact(record());
    expect((item.manifest as any).datasources[1]).toEqual({ name: 'own', driver: 'com.example.driver', config: {} });
    expect(redactedKeys).toContain('manifest.datasources.1.config');
  });

  it('judges a collection written as a map as it judges one written as a list', () => {
    const { item } = redact({ id: 'a', version: '1.0.0', webhooks: { w: { url: 'https://x.test', secret: 'S3' } } });
    expect(item).toEqual({ id: 'a', version: '1.0.0', webhooks: { w: { url: 'https://x.test' } } });
  });

  it('withholds an entry it cannot judge where the entry\'s type has something to withhold', () => {
    const { item } = redact({ id: 'a', version: '1.0.0', webhooks: [[{ secret: 'S3' }], 7], connectors: 'S3' });
    expect(JSON.stringify(item)).not.toContain('S3');
  });

  it('never touches its input, answers a clean one by reference, and is idempotent', () => {
    const body = record();
    const before = structuredClone(body);
    const once = redact(body).item;
    expect(body).toEqual(before);
    expect(redact(once)).toEqual({ item: once, redactedKeys: [] });
    expect(redact(once).item).toBe(once);
  });

  it('serves exactly the declared manifest keys, so a new one is a decision taken here', () => {
    const declared = Object.entries((AssembledPackageBodySchema as unknown as { shape: Record<string, unknown> }).shape)
      .filter(([, schema]) => {
        let node: any = schema;
        while (node?.def?.innerType) node = node.def.innerType;
        return node?.def?.type !== 'never';
      })
      .map(([key]) => key);
    expect([...PACKAGE_MANIFEST_SERVED_KEYS].sort()).toEqual(declared.sort());
    for (const collection of Object.keys(PLURAL_TO_SINGULAR)) {
      expect(PACKAGE_MANIFEST_SERVED_KEYS, collection).toContain(collection);
    }
  });

  it('serves the declared record keys but the settings, and but the one a door adds by its reader', () => {
    const withheld = ['settings', 'defaultDatasourceNotFollowed'];
    const declared = Object.keys(InstalledPackageSchema.shape).filter((key) => !withheld.includes(key));
    expect(PACKAGE_RECORD_SERVED_KEYS).toEqual(expect.arrayContaining(declared));
    for (const key of withheld) expect(PACKAGE_RECORD_SERVED_KEYS).not.toContain(key);
  });
});

describe('a served package saved back', () => {
  const stored = manifest();
  const served = redact(manifest()).item as any;

  it('keeps every withheld value when nothing was changed', () => {
    // The one exception is the connector's own: an undeclared `auth` key is not carried forward.
    const connectors = [{ ...stored.connectors[0], auth: { type: 'bearer' } }];
    expect(restoreWithheldPackageValues(structuredClone(served), stored, served)).toEqual({ ...stored, connectors });
  });

  it('keeps the author\'s changes, and the withheld value beside each', () => {
    const edited = structuredClone(served);
    edited.name = 'CRM 2';
    edited.datasources[0].config.host = 'h2';
    edited.datasources.reverse();
    const kept = restoreWithheldPackageValues(edited, stored, served) as any;
    expect(kept.name).toBe('CRM 2');
    const pg = kept.datasources.find((d: any) => d.name === 'pg');
    expect(pg.config).toEqual({ host: 'h2', password: 'S3', url: 'postgres://u:S3@h/db' });
  });

  it('takes a new value the author sends, and lets an entry the author removed go', () => {
    const edited = structuredClone(served);
    edited.connectors = [];
    edited.webhooks[0].secret = 'NEW';
    const kept = restoreWithheldPackageValues(edited, stored, served) as any;
    expect(kept.connectors).toEqual([]);
    expect(kept.webhooks[0]).toEqual({ name: 'w', url: 'https://x.test', secret: 'NEW', headers: { Authorization: 'S3' } });
  });

  it('keeps a whole part or entry this caller was not served', () => {
    const { datasources: _none, ...narrowed } = structuredClone(served);
    narrowed.webhooks = [];
    const kept = restoreWithheldPackageValues(structuredClone(narrowed), stored, narrowed) as any;
    expect(kept.datasources).toEqual(stored.datasources);
    expect(kept.webhooks).toEqual(stored.webhooks);
  });

  it('carries no credential of one driver to another, nor beside a bound reference', () => {
    const edited = structuredClone(served);
    edited.datasources[0] = { name: 'pg', driver: 'mysql', config: { host: 'h' } };
    edited.datasources[1].driver = 'com.example.other';
    const moved = restoreWithheldPackageValues(edited, stored, served) as any;
    expect(JSON.stringify(moved.datasources)).not.toContain('S3');

    const bound = structuredClone(served);
    bound.datasources[0].external = { credentialsRef: 'sys_secret:1' };
    const kept = restoreWithheldPackageValues(bound, stored, served) as any;
    expect(kept.datasources[0].config).not.toHaveProperty('password');
  });

  it('mutates none of its three inputs', () => {
    const incoming = structuredClone(served);
    const before = structuredClone([incoming, stored, served]);
    restoreWithheldPackageValues(incoming, stored, served);
    expect([incoming, stored, served]).toEqual(before);
  });
});

/**
 * What a redactor withholds follows from the item, and the author may have
 * changed that. The rule: a value given back is given back only where the next
 * read withholds it again. `flow` has its redactor from service-automation; the
 * stand-in here emits the same paths.
 */
describe('a value given back is withheld again by the next read', () => {
  const flowRedactor = (item: Record<string, unknown>) => {
    const redactedKeys: string[] = [];
    const serve = (nodes: any[], at: string): any[] => nodes.map((node, index) => {
      const config = { ...node.config };
      if (node.type === 'start' && 'secret' in config) {
        delete config.secret;
        redactedKeys.push(`${at}.${index}.config.secret`);
      }
      if (Array.isArray(config.nodes)) config.nodes = serve(config.nodes, `${at}.${index}.config.nodes`);
      return { ...node, config };
    });
    const nodes = serve(item.nodes as any[], 'nodes');
    return redactedKeys.length === 0 ? { item, redactedKeys } : { item: { ...item, nodes }, redactedKeys };
  };
  const before = getMetadataTypeRedactor('flow');
  beforeEach(() => registerMetadataTypeRedactor('flow', flowRedactor));
  afterEach(() => registerMetadataTypeRedactor('flow', before ?? ((item) => ({ item, redactedKeys: [] }))));

  const stored = () => ({
    id: 'a', version: '1.0.0',
    flows: [{
      name: 'f',
      nodes: [
        { id: 'end', type: 'end', config: {} },
        { id: 'begin', type: 'start', config: { hookId: 'h', secret: 'S3' } },
        { id: 'loop', type: 'loop', config: { nodes: [{ id: 'inner', type: 'script', config: {} }] } },
      ],
    }],
  });
  /** Edit the served package, save it, and read it again. */
  const save = (body: Record<string, any>, edit: (served: any) => void) => {
    const served = redact(structuredClone(body)).item as any;
    const edited = structuredClone(served);
    edit(edited);
    const kept = restoreWithheldPackageValues(edited, body, served) as any;
    return { kept, read: JSON.stringify(redact(kept).item) };
  };

  it('an unchanged save keeps the value, and so does an edit beside it', () => {
    expect(save(stored(), () => {}).kept).toEqual(stored());
    const { kept, read } = save(stored(), (p) => { p.flows[0].label = 'F'; p.flows[0].nodes.reverse(); });
    expect(kept.flows[0].nodes[1].config).toEqual({ hookId: 'h', secret: 'S3' });
    expect(read).not.toContain('S3');
  });

  it('a node that changed its kind gets nothing back', () => {
    const { kept, read } = save(stored(), (p) => { p.flows[0].nodes[1].type = 'script'; });
    expect(kept.flows[0].nodes[1]).toEqual({ id: 'begin', type: 'script', config: { hookId: 'h' } });
    expect(read).not.toContain('S3');
  });

  it('a node moved into a region keeps the value, unless it changed its kind too', () => {
    const move = (type: string) => (p: any) => {
      const [begin] = p.flows[0].nodes.splice(1, 1);
      p.flows[0].nodes[1].config.nodes.push({ ...begin, type });
    };
    const moved = save(stored(), move('start'));
    expect(moved.kept.flows[0].nodes[1].config.nodes[1]).toEqual({ id: 'begin', type: 'start', config: { hookId: 'h', secret: 'S3' } });
    expect(moved.read).not.toContain('S3');
    expect(JSON.stringify(save(stored(), move('script')).kept)).not.toContain('S3');
  });

  it('two nodes sharing the id get nothing back', () => {
    const { kept } = save(stored(), (p) => { p.flows[0].nodes.push({ ...p.flows[0].nodes[1] }); });
    expect(JSON.stringify(kept)).not.toContain('S3');
  });

  const pool = { name: 'own', driver: 'com.example.driver', config: { foo: 'S3' } };
  it.each([
    ['a list', { id: 'a', version: '1.0.0', datasources: [pool] }, (p: any) => p.datasources[0]],
    ['a map', { id: 'a', version: '1.0.0', datasources: { own: { driver: pool.driver, config: pool.config } } }, (p: any) => p.datasources.own],
  ])('a datasource in %s that names another driver gets nothing back', (_form, body, at) => {
    expect(save(body, () => {}).kept).toEqual(body);
    for (const driver of ['postgres', 'com.example.other']) {
      const { kept, read } = save(body, (p) => { at(p).driver = driver; });
      expect(at(kept)).toMatchObject({ driver, config: {} });
      expect(JSON.stringify(kept)).not.toContain('S3');
      expect(read).not.toContain('S3');
    }
  });

  it('a position a type never carries forward is dropped, and what the caller was not served is kept', () => {
    const body = {
      id: 'a', version: '1.0.0',
      connectors: [{ name: 'c', type: 'api', provider: 'rest', auth: { type: 'bearer', token: 'S3' }, providerConfig: { headers: { A: 'S3' } } }],
      skills: [{ name: 's', label: 'S', instructions: 'I' }],
    };
    const served = redact(structuredClone(body)).item as any;
    delete served.skills[0].instructions;
    const edited = structuredClone(served);
    edited.skills[0].label = 'S2';
    const kept = restoreWithheldPackageValues(edited, body, served) as any;
    expect(kept.connectors[0]).toMatchObject({ auth: { type: 'bearer' }, providerConfig: { headers: { A: 'S3' } } });
    expect(kept.connectors[0].auth).not.toHaveProperty('token');
    expect(kept.skills).toEqual([{ name: 's', label: 'S2', instructions: 'I' }]);
  });
});

/** The rule: what a caller's own answer did not carry is not completed for them, whatever they send there. */
describe('a part the caller was not served', () => {
  const stored = {
    id: 'a', version: '1.0.0',
    datasources: [{ name: 'pg', driver: 'postgres', config: { host: 'h', password: 'S3' } }],
    webhooks: [{ name: 'w', url: 'https://x.test', secret: 'S3' }, { name: 'v', url: 'https://y.test', secret: 'S4' }],
  };
  const masked = redact(structuredClone(stored)).item as any;

  it.each([
    ['as its own door would serve it', (entry: any) => entry],
    ['with an edit', (entry: any) => ({ ...entry, label: 'L' })],
  ])('is stored as sent when the caller sends it %s', (_how, edit) => {
    const { datasources, ...served } = structuredClone(masked);
    served.webhooks.shift();
    const sent = { ...structuredClone(served), datasources: datasources.map(edit), webhooks: [edit(structuredClone(masked.webhooks[0])), served.webhooks[0]] };
    const kept = restoreWithheldPackageValues(sent, stored, served) as any;
    expect(kept.datasources).toEqual(sent.datasources);
    expect(kept.webhooks[0]).toEqual(sent.webhooks[0]);
    expect(kept.webhooks[1]).toEqual(stored.webhooks[1]);
  });

  it('is stored as sent in a map too, and kept whole when nothing is sent there', () => {
    const { name: _name, ...pg } = stored.datasources[0]!;
    const body = { id: 'a', version: '1.0.0', datasources: { pg, other: pg } };
    const served = redact(structuredClone(body)).item as any;
    delete served.datasources.pg;
    const sent = structuredClone(served);
    expect(restoreWithheldPackageValues(structuredClone(sent), body, served)).toEqual(body);
    sent.datasources.pg = { driver: 'postgres', config: { host: 'h' } };
    const kept = restoreWithheldPackageValues(sent, body, served) as any;
    expect(kept.datasources).toEqual({ pg: sent.datasources.pg, other: pg });

    // The whole collection left out, and sent all the same.
    const { datasources: _none, ...without } = served;
    const whole = restoreWithheldPackageValues({ ...without, datasources: sent.datasources }, body, without) as any;
    expect(whole.datasources).toEqual(sent.datasources);
    expect(restoreWithheldPackageValues(structuredClone(without), body, without)).toEqual(body);
  });
});

/** The rule: an entry sent back exactly as served keeps what was withheld from it, wherever it stands. */
describe('a list entry nothing tells from another', () => {
  const hook = (secret: string, url = 'https://x.test') => ({ url, secret });
  const list = (...webhooks: unknown[]) => ({ id: 'a', version: '1.0.0', webhooks });
  const save = (body: Record<string, any>, edit: (webhooks: any[]) => any[]) => {
    const served = redact(structuredClone(body)).item as any;
    return (restoreWithheldPackageValues({ ...served, webhooks: edit(structuredClone(served.webhooks)) }, body, served) as any).webhooks;
  };
  const [a, b] = [hook('S3'), hook('S4', 'https://y.test')];

  it('keeps its value beside an added, a removed, an edited or a moved entry', () => {
    expect(save(list(a, b), (w) => [...w, { url: 'n' }])).toEqual([a, b, { url: 'n' }]);
    expect(save(list(a, b), ([, y]) => [y])).toEqual([b]);
    expect(save(list(a, b), ([x, y]) => [y, x])).toEqual([b, a]);
    expect(save(list(a, b), ([x, y]) => [{ ...x, label: 'L' }, y])).toEqual([{ url: 'https://x.test', label: 'L' }, b]);
  });

  it('keeps its value under a name two entries share', () => {
    const [x, y] = [{ name: 'w', ...a }, { name: 'w', ...b }];
    expect(save(list(x, y), (w) => [...w, { name: 'n', url: 'n' }])).toEqual([x, y, { name: 'n', url: 'n' }]);
  });

  it('gets no value that could be the other one\'s', () => {
    const twins = list(hook('S3'), hook('S4'));
    expect(save(twins, (w) => [...w, { url: 'n' }])).toEqual([...twins.webhooks, { url: 'n' }]);
    expect(save(twins, ([x]) => [x])).toEqual([{ url: 'https://x.test' }]);
    expect(save(list(a), ([x]) => [x, x])).toEqual([{ url: 'https://x.test' }, { url: 'https://x.test' }]);
  });

  it('withheld whole, is kept in its place, as in a map', () => {
    expect(save(list(a, 42, b), (w) => [...w, { url: 'n' }])).toEqual([a, 42, b, { url: 'n' }]);
    const map = { id: 'a', version: '1.0.0', webhooks: { a, x: 42 } };
    const served = redact(structuredClone(map)).item as any;
    expect(restoreWithheldPackageValues({ ...served, webhooks: { ...served.webhooks, n: { url: 'n' } } }, map, served))
      .toEqual({ ...map, webhooks: { a, x: 42, n: { url: 'n' } } });
  });

  it('withheld from one caller only, is kept in its place', () => {
    const body = { id: 'a', version: '1.0.0', views: [{ label: 'X' }, { label: 'Y' }, { label: 'Z' }] };
    const served = { ...body, views: [{ label: 'X' }, { label: 'Z' }] };
    const sent = { ...body, views: [{ label: 'X' }, { label: 'Z', type: 'grid' }] };
    expect((restoreWithheldPackageValues(sent, body, served) as any).views)
      .toEqual([{ label: 'X' }, { label: 'Y' }, { label: 'Z', type: 'grid' }]);
  });

  it.each([
    ['without a name', {}],
    ['under one name', { name: 'v' }],
  ])('is never lost to one the caller was not served, %s', (_how, name) => {
    const [wide, narrow, other] = [{ ...name, label: 'X', closed: true }, { ...name, label: 'X' }, { label: 'Z' }];
    for (const views of [[wide, narrow, other], [narrow, wide, other]]) {
      const body = { id: 'a', version: '1.0.0', views };
      const served = { ...body, views: [narrow, other] };
      const sent = { ...body, views: [narrow, { label: 'Z', type: 'grid' }] };
      expect((restoreWithheldPackageValues(sent, body, served) as any).views).toEqual([views[0], views[1], { label: 'Z', type: 'grid' }]);
    }
  });

  it('is followed in a list of any length the save door takes', () => {
    const views = Array.from({ length: 40_000 }, (_, index) => ({ label: `V${index}`, closed: index % 2 === 0 }));
    const webhooks = Array.from({ length: 20_000 }, (_, index) => hook(`S3-${index}`, `https://x.test/${index}`));
    const body = { id: 'a', version: '1.0.0', views, webhooks };
    const served = { ...redact(body).item, views: views.filter(({ closed }) => !closed) } as any;
    const sent = { ...served, views: [...served.views, { label: 'N' }], webhooks: [...served.webhooks].reverse() };
    sent.webhooks[0] = { ...sent.webhooks[0], label: 'L' };
    const kept = restoreWithheldPackageValues(sent, body, served) as any;
    // Every entry is there once, in its place, and no value stands at another entry.
    expect(kept.views).toEqual([...views, { label: 'N' }]);
    expect(kept.webhooks).toEqual([{ url: 'https://x.test/19999', label: 'L' }, ...[...webhooks].reverse().slice(1)]);
  });
});
