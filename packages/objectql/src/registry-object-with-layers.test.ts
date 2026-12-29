// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46713] `SchemaRegistry.resolveObjectWithLayers`: the object as a write that
 * has not landed will leave it. The oracle is the registry itself: the same
 * layers, really registered, and what `resolveObject` then serves.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchemaRegistry } from './registry';

const OWNER = 'com.qa.layers.app';
const FIRST = 'com.qa.layers.first';
const SECOND = 'com.qa.layers.second';
const OBJECT = 'ql_deal';

const field = (type: string, more: Record<string, unknown> = {}) => ({ type, label: type, ...more });
const deal = (fields: Record<string, unknown>) => ({ name: OBJECT, label: 'Deal', fields: { title: field('text'), ...fields } });

type Layer = Parameters<SchemaRegistry['resolveObjectWithLayers']>[1][number];
type Drafted = { kind: Layer['ownership']; from: string; fields: Record<string, unknown>; priority?: number };

let registry: SchemaRegistry;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  registry = new SchemaRegistry({ multiTenant: false });
  (registry as unknown as { logLevel: string }).logLevel = 'silent';
  for (const id of [OWNER, FIRST, SECOND]) {
    registry.installPackage({ id, name: id, version: '1.0.0', type: id === OWNER ? 'app' : 'module', namespace: id === OWNER ? 'ql' : id.slice(-3) } as never, 'code');
  }
  registry.registerObject(deal({ stage: field('text') }) as never, OWNER, 'ql', 'own');
  registry.registerObject({ name: OBJECT, fields: { region: field('text'), code: field('text') } } as never, FIRST, 'ql', 'extend', 300);
  registry.registerObject({ name: OBJECT, fields: { gone: field('text') } } as never, SECOND, 'ql', 'extend');
});
afterEach(() => vi.restoreAllMocks());

const asLayer = ({ kind, from, fields, priority }: Drafted): Layer => ({
  ownership: kind, packageId: from, definition: (kind === 'extend' ? { fields } : deal(fields)) as Layer['definition'],
  ...(priority !== undefined ? { priority } : {}),
});
const register = ({ kind, from, fields, priority }: Drafted) =>
  registry.registerObject((kind === 'extend' ? { name: OBJECT, fields } : deal(fields)) as never, from, 'ql', kind, priority);
/** The field types, without the columns a registration injects into a base. */
const types = (object: { fields?: unknown } | undefined, injected: readonly string[] = []) =>
  Object.fromEntries(Object.entries((object?.fields ?? {}) as Record<string, { type: string }>)
    .filter(([name]) => !injected.includes(name)).map(([name, f]) => [name, f.type]));

describe('resolveObjectWithLayers', () => {
  it.each<[string, Drafted[], Record<string, string>]>([
    ['a redraft of the owner under a live extension', [
      { kind: 'own', from: OWNER, fields: { region: field('formula', { expression: 'record.title' }), local: field('number') } },
    ], { title: 'text', region: 'text', code: 'text', local: 'number', gone: 'text' }],
    ['a credential field the redraft declares keeps its type', [
      { kind: 'own', from: OWNER, fields: { code: field('password') } },
    ], { title: 'text', region: 'text', code: 'password', gone: 'text' }],
    ['an extension redrafted below another package\'s priority', [
      { kind: 'extend', from: SECOND, fields: { region: field('number'), fresh: field('text') }, priority: 250 },
    ], { title: 'text', stage: 'text', region: 'text', code: 'text', fresh: 'text' }],
    ['an extension redrafted above it', [
      { kind: 'extend', from: SECOND, fields: { region: field('number') }, priority: 350 },
    ], { title: 'text', stage: 'text', region: 'number', code: 'text' }],
    ['an owner and its own package\'s extension together', [
      { kind: 'own', from: OWNER, fields: { code: field('number'), mine: field('number') } },
      { kind: 'extend', from: OWNER, fields: { mine: field('text') } },
    ], { title: 'text', region: 'text', code: 'text', mine: 'text', gone: 'text' }],
    ['an overlay over the packaged owner', [
      { kind: 'overlay', from: OWNER, fields: { code: field('number'), stage: field('number') } },
    ], { title: 'text', region: 'text', code: 'text', stage: 'number', gone: 'text' }],
  ])('answers what is served once the layers register: %s', (_what, drafted, expected) => {
    const answer = registry.resolveObjectWithLayers(OBJECT, drafted.map(asLayer));
    for (const layer of drafted) register(layer);
    const served = registry.resolveObject(OBJECT);
    const injected = Object.keys(served!.fields).filter((name) => !(name in expected));
    expect(injected).toContain('created_at');
    expect(types(served, injected)).toEqual(expected);
    expect(types(answer, injected)).toEqual(expected);
  });

  it('withholds a disabled package\'s extension, drafted or live', () => {
    registry.disablePackage(FIRST);
    expect(types(registry.resolveObjectWithLayers(OBJECT, [asLayer({ kind: 'own', from: OWNER, fields: { region: field('number') } })])))
      .toEqual({ title: 'text', region: 'number', gone: 'text' });
    expect(types(registry.resolveObjectWithLayers(OBJECT, [asLayer({ kind: 'extend', from: FIRST, fields: { fresh: field('text') } })])))
      .not.toHaveProperty('fresh');
  });

  it('answers a new object, an emptied slot, and nothing for an object no owner serves', () => {
    const fresh = { ownership: 'own', packageId: OWNER, definition: { name: 'ql_new', fields: { title: field('text') } } } as unknown as Layer;
    expect(types(registry.resolveObjectWithLayers('ql_new', [fresh]))).toEqual({ title: 'text' });
    expect(types(registry.resolveObjectWithLayers(OBJECT, [{ ownership: 'extend', packageId: FIRST }]))).not.toHaveProperty('region');
    expect(registry.resolveObjectWithLayers(OBJECT, [{ ownership: 'own', packageId: OWNER }])).toBeUndefined();
    expect(registry.resolveObjectWithLayers('ql_new', [])).toBeUndefined();
  });

  it('registers nothing', () => {
    const before = [structuredClone(registry.resolveObject(OBJECT)), registry.objectRevision, registry.revision];
    registry.resolveObjectWithLayers(OBJECT, [asLayer({ kind: 'own', from: OWNER, fields: { region: field('number') } })]);
    expect([registry.resolveObject(OBJECT), registry.objectRevision, registry.revision]).toEqual(before);
    expect(registry.getObjectContributors(OBJECT).map((c) => c.priority)).toEqual([100, 200, 300]);
  });
});
