// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { defineStack } from '@objectstack/spec';
import { PUBLISH_SENDS_ACTIONS_ONCE, publishedBundle, withoutRepeatedActions } from './artifact-actions.js';

const act = (name: string, objectName?: string, order?: number, extra: Record<string, unknown> = {}) =>
  ({ name, ...(objectName ? { objectName } : {}), ...(order === undefined ? {} : { order }), ...extra });
type Body = { objects: Array<{ name: string; actions?: unknown[] }>; packages?: Body[] };
const written = (bundle: Record<string, unknown>) => withoutRepeatedActions(bundle) as unknown as Body;
const kept = (body: Body) => body.objects.filter((object) => 'actions' in object).map((object) => object.name);

describe('[#47976] withoutRepeatedActions', () => {
  it('leaves out the copies, keeps the top-level actions, and does not change the bundle it is given', () => {
    const a = act('a', 'x', 2), b = act('b', 'x', 1);
    const bundle = { objects: [{ name: 'x', label: 'X', actions: [b, a] }, { name: 'y' }], actions: [a, b] };
    const before = structuredClone(bundle);
    expect(withoutRepeatedActions(bundle)).toEqual({ objects: [{ name: 'x', label: 'X' }, { name: 'y' }], actions: [a, b] });
    expect(bundle).toEqual(before);
  });

  it.each([
    ['the object has an action of its own', [act('own'), act('a', 'x')], [act('a', 'x')]],
    ['the list stands in another order than a server puts it back in', [act('b', 'x'), act('a', 'x')], [act('a', 'x'), act('b', 'x')]],
    ['a copy differs from the top-level action', [act('a', 'x', undefined, { label: 'other' })], [act('a', 'x')]],
    ['another object has an action of the name', [act('a', 'x')], [act('a', 'x'), act('a', 'y')]],
    ['an action bound to no object has the name', [act('a', 'x')], [act('a', 'x'), act('a')]],
    ['no top-level action is bound to it', [act('own')], [act('a')]],
    ['it declares an empty list', [], [act('a')]],
  ])('keeps the whole list when %s', (_why, own, actions) => {
    expect(kept(written({ objects: [{ name: 'x', actions: own }], actions }))).toEqual(['x']);
  });

  it('reads each package of the artifact by its own actions, and a name two packages use keeps both lists', () => {
    const a = act('a', 'x'), b = act('b', 'y'), twin = act('twin', 'p'), twinB = act('twin', 'q');
    const out = written({
      objects: [{ name: 'x', actions: [a] }, { name: 'p', actions: [twin] }],
      actions: [a, twin],
      packages: [{ manifest: { id: 'm' }, objects: [{ name: 'y', actions: [b] }, { name: 'q', actions: [twinB] }], actions: [b, twinB] }, { manifest: { id: 'n' } }],
    });
    expect(kept(out)).toEqual(['p']);
    expect(kept(out.packages![0]!)).toEqual(['q']);
  });
});

describe('[#47976] publishedBundle', () => {
  const bundle = { objects: [{ name: 'x', actions: [act('a', 'x')] }], actions: [act('a', 'x')] };

  it('sends the artifact as built while the switch is off, and each action once with it on', () => {
    expect(PUBLISH_SENDS_ACTIONS_ONCE).toBe(false);
    expect(publishedBundle(bundle)).toBe(bundle);
    expect(publishedBundle(bundle, true)).toEqual({ objects: [{ name: 'x' }], actions: [act('a', 'x')] });
  });
});

describe('[#47976] the registration of a body that carries each bound action once', () => {
  const script = (name: string, objectName?: string, order?: number) => act(name, objectName, order, {
    label: name, type: 'script', locations: objectName ? ['record_page'] : [],
    body: { language: 'js', source: 'return 1;', capabilities: [] },
  });
  const object = (name: string, actions?: unknown[]) => ({
    name, label: name, sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } }, ...(actions ? { actions } : {}),
  });
  const stack = defineStack({
    manifest: { id: 'com.example.once', name: 'once', version: '1.0.0', type: 'app', namespace: 'once' },
    objects: [object('once_plain'), object('once_ordered'), object('once_mixed', [script('once_late', undefined, 5), script('once_own')]), object('once_twin'), object('once_other'), object('once_none')],
    actions: [
      script('once_b', 'once_plain'), script('once_a', 'once_plain'),
      script('once_third', 'once_ordered', 3), script('once_first', 'once_ordered', 1), script('once_tied', 'once_ordered', 1),
      script('once_bound', 'once_mixed', 2), script('once_shared', 'once_twin'), script('once_shared', 'once_other'), script('once_headless'),
    ],
  } as never) as unknown as Record<string, unknown> & Body;

  /** What a server lists on each object, without the envelope a top-level action wears. */
  const served = (bundle: Record<string, unknown>) => {
    const engine = new ObjectQL();
    engine.registry.logLevel = 'silent';
    engine.registerApp(structuredClone({ ...bundle, ...(bundle.manifest as object) }) as never);
    return Object.fromEntries(stack.objects.map(({ name }) => [
      name,
      ((engine.registry.getObject(name) as { actions?: Array<Record<string, unknown>> } | undefined)?.actions ?? [])
        .map(({ _packageId: _p, _packageVersion: _v, _provenance: _o, ...action }) => action),
    ]));
  };

  it('serves every object the actions the full stack serves, in the same order', () => {
    expect(kept(written(stack))).toEqual(['once_mixed', 'once_twin', 'once_other']);
    const lists = served(withoutRepeatedActions(stack));
    expect(lists).toEqual(served(stack));
    expect(Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list.map((action) => action.name)]))).toEqual({
      once_plain: ['once_b', 'once_a'],
      once_ordered: ['once_first', 'once_tied', 'once_third'],
      once_mixed: ['once_own', 'once_bound', 'once_late'],
      once_twin: ['once_shared'],
      once_other: ['once_shared'],
      once_none: [],
    });
  });
});
