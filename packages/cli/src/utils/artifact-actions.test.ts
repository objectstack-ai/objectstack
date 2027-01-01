// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { composeStacks, defineStack } from '@objectstack/spec';
import { PUBLISH_SENDS_ACTIONS_ONCE, publishedBundle, takesActionsOnce, withoutRepeatedActions } from './artifact-actions.js';

const act = (name: string, objectName?: string, order?: number, extra: Record<string, unknown> = {}) =>
  ({ name, ...(objectName ? { objectName } : {}), ...(order === undefined ? {} : { order }), ...extra });
type Body = { objects: Array<{ name: string; actions?: unknown[] }> };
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

  /** An artifact of several packages, as `composeStacks` writes it: each body under `packages[].manifest`. */
  const pkg = (ns: string, objects: string[], actions: Array<[string, string]>, dependencies?: Record<string, string>) => defineStack({
    manifest: { id: `com.example.${ns}`, namespace: ns, name: ns, version: '1.0.0', type: 'app', ...(dependencies ? { dependencies } : {}) },
    objects: objects.map((name) => ({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } })),
    actions: actions.map(([name, objectName]) => ({ name, label: name, type: 'script', objectName, body: { language: 'js', source: 'return 1;' } })),
  } as never, { strict: false });
  const composed = (...stacks: unknown[]) => composeStacks(stacks as never, { manifest: 'preserve' }) as unknown as Record<string, unknown>;
  const bodies = (bundle: Record<string, unknown>) => (bundle.packages as Array<{ manifest: Body }>).map((entry) => entry.manifest);

  it('reads each package of the artifact by its own actions, and a name two packages use keeps both lists', () => {
    const bundle = composed(
      pkg('aa', ['aa_x', 'aa_p'], [['aa_go', 'aa_x'], ['twin', 'aa_p']]),
      pkg('bb', ['bb_y', 'bb_q'], [['bb_go', 'bb_y'], ['twin', 'bb_q']]),
    );
    expect(bodies(bundle).map(kept)).toEqual([['aa_x', 'aa_p'], ['bb_y', 'bb_q']]);
    const out = written(bundle) as unknown as Record<string, unknown>;
    expect(bodies(out).map(kept)).toEqual([['aa_p'], ['bb_q']]);
    expect(bodies(out).map((body) => (body as any).actions)).toEqual(bodies(bundle).map((body) => (body as any).actions));
  });

  it('keeps every list of an artifact that carries its collections at the top level and per package', () => {
    const bundle = composed(
      pkg('aa', ['aa_x'], [['aa_go', 'aa_x']]),
      pkg('bb', ['bb_y'], [['bb_go', 'bb_y'], ['bb_on', 'aa_x']], { 'com.example.aa': '^1.0.0' }),
    );
    expect(bundle).toHaveProperty('objects');
    expect(written(bundle)).toEqual(bundle);
  });
});

describe('[#47976] takesActionsOnce', () => {
  it.each(['19.1.0', '19.1.7', '19.10.0', '20.0.0'])('%s: yes', (version) => expect(takesActionsOnce(version)).toBe(true));
  it.each(['19.0.9', '18.6.0', '9.9.9', '19.1.0-rc', '20.0.0-rc.1', 'unknown', '', undefined, null, 19.1])('%s: the file as before', (version) => expect(takesActionsOnce(version)).toBe(false));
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
