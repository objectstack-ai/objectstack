// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37904] On a host that registers no `protocol` service, the stdio
 * transport's object view (`stdioObjectView`) reads the metadata service's
 * `listObjects()` / `getObject()`, and that copy cannot say its package is
 * disabled. Before the fix, a disabled package's object was still listed by
 * `list_objects`, described by `describe_object`, and served by the
 * `objectstack://objects` resources there, while every data call on it was
 * refused `404 OBJECT_PACKAGE_DISABLED` (#36689): an AI client planned a query
 * against an object it could not read.
 *
 * The view now asks the same predicate the data gate asks
 * (`isObjectPackageDisabled`, the engine registry's, through
 * `engineObjectPackageDisabled`) on that fallback, so the object is absent from
 * both tools and both resources on every host. Driven against a REAL `ObjectQL`
 * over in-memory SQLite, with the package disabled and re-enabled on the real
 * registry; each absence has its re-enable control. The protocol host keeps its
 * merged listing, untouched.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql/core';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { buildObjectListResource, buildObjectSchemaResource } from './mcp-server-runtime.js';
import {
  createStdioDataBridge,
  engineObjectPackageDisabled,
  stdioObjectView,
  type StdioProtocolObjectReads,
} from './stdio-data-bridge.js';

const PKG_OPEN = 'dl37904_open';
const PKG_OFF = 'dl37904_off';

const text = (name: string) => ({ name, label: name, type: 'text' });
const KEPT = { name: 'dl_kept', label: 'Kept', fields: { name: text('name') } };
const GONE = { name: 'dl_gone', label: 'Gone', fields: { name: text('name'), note: text('note') } };

const MEMBER = { userId: 'dl_member', organizationId: 'org_default', isSystem: false, positions: [], permissions: [] } as unknown as ExecutionContext;

const manifest = (id: string) => ({ id, name: id, version: '1.0.0', type: 'app' }) as any;

const live: ObjectQL[] = [];
afterEach(async () => {
  while (live.length) {
    try { await live.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** A metadata service holding a copy of both objects: a copy never says its package is disabled. */
function makeMetadata() {
  const copies = [KEPT, GONE];
  return {
    listObjects: vi.fn(async () => copies),
    getObject: vi.fn(async (name: string) => copies.find((o) => o.name === name)),
    listDiagnosed: vi.fn(async () => ({ data: copies, degraded: false, errors: [] as string[] })),
    getDiagnosed: vi.fn(async (_type: string, name: string) => ({
      data: copies.find((o) => o.name === name),
      degraded: false,
      errors: [] as string[],
    })),
  };
}

async function makeHarness(protocol?: StdioProtocolObjectReads) {
  const engine = new ObjectQL();
  live.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
  await engine.init();
  engine.registry.installPackage(manifest(PKG_OPEN), 'code');
  engine.registry.installPackage(manifest(PKG_OFF), 'code');
  engine.registry.registerObject(KEPT as any, PKG_OPEN, undefined, 'own');
  engine.registry.registerObject(GONE as any, PKG_OFF, undefined, 'own');
  const metadata = makeMetadata();
  const metadataService = metadata as unknown as IMetadataService;
  const bridge = createStdioDataBridge({
    engine: engine as unknown as IDataEngine,
    metadataService,
    protocol: () => protocol,
    resolvePrincipal: async () => MEMBER,
  });
  // The view the `objectstack://objects` resources read, as `plugin.ts` builds it.
  const view = stdioObjectView({
    metadataService,
    protocol: () => protocol,
    isObjectPackageDisabled: engineObjectPackageDisabled(engine),
  });
  return { engine, bridge, view, metadata, metadataService };
}

type Harness = Awaited<ReturnType<typeof makeHarness>>;

const parsed = (result: { contents: Array<{ text: string }> }) => JSON.parse(result.contents[0].text);

/** What each of the four surfaces says about the two objects. */
async function surfaces(h: Harness) {
  const tools = (await h.bridge.listObjects()).map((o) => o.name);
  const described = (await h.bridge.describeObject(GONE.name)) as { name?: string } | null;
  const listed = (parsed(await buildObjectListResource(h.metadataService, undefined, h.view)).objects as Array<{ name: string }>)
    .map((o) => o.name);
  const schema = parsed(await buildObjectSchemaResource(h.metadataService, GONE.name, undefined, h.view));
  return { tools, described: described?.name ?? null, listed, schema };
}

describe('[#37904] a host that registers no protocol service: a disabled package\'s object is absent everywhere', () => {
  it('list_objects, describe_object and both resources omit it; re-enabled, all four serve it again', async () => {
    const h = await makeHarness();

    // CONTROL, before: both objects on every surface.
    const before = await surfaces(h);
    expect(before.tools).toEqual([KEPT.name, GONE.name]);
    expect(before.described).toBe(GONE.name);
    expect(before.listed).toEqual([KEPT.name, GONE.name]);
    expect(before.schema.name).toBe(GONE.name);

    h.engine.registry.disablePackage(PKG_OFF);
    const off = await surfaces(h);
    expect(off.tools).toEqual([KEPT.name]);
    expect(off.described).toBeNull();
    expect(off.listed).toEqual([KEPT.name]);
    expect(off.schema.name).toBeUndefined();
    expect(off.schema.status).toBe(404);
    // The other package's object is still described: the absence is the package's.
    expect(((await h.bridge.describeObject(KEPT.name)) as { name?: string } | null)?.name).toBe(KEPT.name);

    h.engine.registry.enablePackage(PKG_OFF);
    expect(await surfaces(h)).toEqual(before);
  });

  it('the data gate and the listing agree: the object it refuses is the object it no longer lists', async () => {
    const h = await makeHarness();
    h.engine.registry.disablePackage(PKG_OFF);
    const err = await h.bridge.query(GONE.name, { limit: 1 }).then(() => undefined, (e: unknown) => e as { code?: string });
    expect(err?.code).toBe('OBJECT_PACKAGE_DISABLED');
    expect((await h.bridge.listObjects()).map((o) => o.name)).not.toContain(GONE.name);
  });
});

describe('[#37904] a host with a protocol service: unchanged, the merged listing answers', () => {
  it('lists and describes from the protocol and never reads the metadata copy', async () => {
    // The protocol's merged listing omits a disabled package's object by itself (#25138).
    const protocol = { getMetaItems: vi.fn(async (_r: { type: string }) => ({ type: 'object', items: [KEPT] })) };
    const h = await makeHarness(protocol);
    h.engine.registry.disablePackage(PKG_OFF);

    expect((await h.bridge.listObjects()).map((o) => o.name)).toEqual([KEPT.name]);
    expect(await h.bridge.describeObject(GONE.name)).toBeNull();
    expect(protocol.getMetaItems).toHaveBeenCalledWith({ type: 'object' });
    expect(h.metadata.listObjects).not.toHaveBeenCalled();
    expect(h.metadata.getObject).not.toHaveBeenCalledWith(GONE.name);
  });
});
