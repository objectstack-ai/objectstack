// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20331] `findViewContainerNameRefusals` — the WALK `os validate` runs the
 * boot registrar's view-container `name` judgment over.
 *
 * The verdict is `@objectstack/objectql`'s `viewContainerNameRefusal`, the
 * function the boot loop throws the answer of; its own file pins that. What
 * this module owns, and what is pinned here, is which `views:` entries it hands
 * that judge and under which package id — the load path's answer:
 *
 *   - no `packages[]` → the top-level `views`, owned by `manifest.id`;
 *   - `packages[]`    → each body's own `views`, owned by that package, then
 *     the top-level entries NO body declares — the residual the config boot
 *     registers (and refuses) under the stack's manifest id — and never a
 *     top-level entry a body already declares.
 *
 * Every row's message is asserted EQUAL to the judge's answer for the same
 * entry, source label and id — never re-spelled — so this file cannot drift
 * into a second copy of the words it exists to repeat.
 */

import { describe, expect, it } from 'vitest';
import { viewContainerNameRefusal } from '@objectstack/objectql';
import { findUnboundViewContainers, findViewContainerNameRefusals, VIEW_CONTAINER_UNBOUND } from './view-container-names.js';
import { lintConfig } from '../commands/lint.js';
import { authoringRuleUnionStack, stateViewContainerObjects } from './stack-collections.js';

const ID = 'com.example.vcn';

const view = (extra: Record<string, unknown>) => ({
  object: 'vcn_order_line',
  list: { type: 'grid', columns: [{ field: 'name' }] },
  ...extra,
});

const divergent = view({ name: 'order_line' });

const manifest = (id: string) => ({ id, name: id, version: '1.0.0', type: 'app' });

describe('#20331 — findViewContainerNameRefusals walks what the load path registers', () => {
  it('a one-package stack: the top-level `views`, under the manifest id, in the judge\'s words', () => {
    const rows = findViewContainerNameRefusals({ manifest: manifest(ID), views: [divergent] });
    expect(rows).toHaveLength(1);
    const expected = viewContainerNameRefusal(divergent, 'manifest', ID);
    expect(expected).toBeDefined();
    expect(rows[0]).toEqual({
      path: 'views[0]',
      code: 'VALIDATION_ERROR',
      httpStatus: 400,
      message: expected!.message,
    });
    expect(rows[0].message).toContain(`from manifest '${ID}'`);
  });

  it('reports EVERY divergent container, located, and none of the others', () => {
    const rows = findViewContainerNameRefusals({
      manifest: manifest(ID),
      views: [
        view({ name: 'vcn_order_line' }),
        divergent,
        view({}),
        view({ name: 'order_line_two' }),
      ],
    });
    expect(rows.map((r) => r.path)).toEqual(['views[1]', 'views[3]']);
  });

  it('CONTROL: a matching `name`, an absent one, and no `views` at all report nothing', () => {
    expect(findViewContainerNameRefusals({ manifest: manifest(ID), views: [view({ name: 'vcn_order_line' })] }))
      .toEqual([]);
    expect(findViewContainerNameRefusals({ manifest: manifest(ID), views: [view({})] })).toEqual([]);
    expect(findViewContainerNameRefusals({ manifest: manifest(ID) })).toEqual([]);
  });

  it('a `packages[]` stack: each body\'s own `views`, under THAT package\'s id', () => {
    const rows = findViewContainerNameRefusals({
      packages: [
        { manifest: { ...manifest('com.example.core'), views: [view({ name: 'vcn_order_line' })] } },
        { manifest: { ...manifest('com.example.orders'), views: [divergent] } },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].path).toBe('packages[1].manifest.views[0]');
    expect(rows[0].message).toBe(viewContainerNameRefusal(divergent, 'manifest', 'com.example.orders')!.message);
  });

  it('a `packages[]` stack: a top-level container a body already declares is NOT judged', () => {
    // The residual rule skips a top-level entry whose slot a body registers —
    // `composeStacks(…, { manifest: 'preserve' })` repeats every body at the
    // top level — so no boot ever judges this copy. Judging it here would
    // refuse a stack the server loads.
    const rows = findViewContainerNameRefusals({
      manifest: manifest(ID),
      views: [divergent],
      packages: [{ manifest: { ...manifest('com.example.core'), views: [view({ name: 'vcn_order_line' })] } }],
    });
    expect(rows).toEqual([]);
  });

  it('[#22521] a `packages[]` stack: an UNCLAIMED top-level container is judged, under the stack\'s manifest id', () => {
    // No body declares `vcn_order_line`, so the config boot registers this
    // container as the stack's residual — and refuses it, in these words.
    const RELEASE = 'com.example.vcn.release';
    const rows = findViewContainerNameRefusals({
      manifest: manifest(RELEASE),
      views: [view({ name: 'vcn_order_line', object: 'vcn_other' }), divergent],
      packages: [{ manifest: { ...manifest('com.example.core'), views: [view({ object: 'vcn_other', name: 'vcn_other' })] } }],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      path: 'views[1]',
      code: 'VALIDATION_ERROR',
      httpStatus: 400,
      message: viewContainerNameRefusal(divergent, 'manifest', RELEASE)!.message,
    });
  });

  it('[#22521] a divergent container a body declares AND the top level repeats is judged ONCE, as the body\'s', () => {
    const rows = findViewContainerNameRefusals({
      manifest: manifest('com.example.vcn.release'),
      views: [divergent],
      packages: [{ manifest: { ...manifest('com.example.orders'), views: [divergent] } }],
    });
    expect(rows.map((r) => r.path)).toEqual(['packages[0].manifest.views[0]']);
    expect(rows[0].message).toBe(viewContainerNameRefusal(divergent, 'manifest', 'com.example.orders')!.message);
  });
});

const reads = (object: string) => ({ type: 'grid', columns: [{ field: 'name' }], data: { provider: 'object', object } });
/** Two objects, so no one answer: the boot drops both views. */
const unbound = { listViews: { orders: reads('vcn_order'), lines: reads('vcn_order_line') } };

describe('findUnboundViewContainers — a container that binds to no object', () => {
  it('is a warning at its own index, and a bound container is silent', () => {
    const rows = findUnboundViewContainers({
      manifest: manifest(ID),
      views: [{ listViews: { orders: reads('vcn_order') } }, unbound],
    });
    expect(rows.map(({ severity, rule, path }) => ({ severity, rule, path }))).toEqual([
      { severity: 'warning', rule: VIEW_CONTAINER_UNBOUND, path: 'views[1]' },
    ]);
  });

  it('`os lint` carries it as a warning, which `--strict` counts', () => {
    const issues = lintConfig({ manifest: manifest(ID), views: [unbound] }).filter((issue) => issue.rule === VIEW_CONTAINER_UNBOUND);
    expect(issues.map(({ severity, path }) => ({ severity, path }))).toEqual([{ severity: 'warning', path: 'views[0]' }]);
  });

  it('a `packages[]` stack: a body\'s container is said once, as the body\'s; the top level\'s own is said too', () => {
    const own = { listViews: { a: reads('vcn_a'), b: reads('vcn_b') } };
    const rows = findUnboundViewContainers({
      manifest: manifest('com.example.vcn.release'),
      views: [structuredClone(unbound), own],
      packages: [{ manifest: { ...manifest('com.example.orders'), views: [unbound] } }],
    });
    expect(rows.map((row) => row.path)).toEqual(['packages[0].manifest.views[0]', 'views[1]']);
    expect(rows[0].where).toContain('com.example.orders');
  });
});

describe('authoringRuleUnionStack — a container bound through its `listViews` states its object to the rules', () => {
  it('states it on that container alone, declared object or not, and returns every other stack by identity', () => {
    const objects = [{ name: 'vcn_order' }, { name: 'vcn_order_line' }];
    const bound = { listViews: { orders: reads('vcn_order') } };
    const elsewhere = { listViews: { waiting: reads('sys_approval_request') } };
    const own = { object: 'vcn_order_line', list: reads('vcn_order_line') };
    const stack = { manifest: manifest(ID), objects, views: [own, bound, unbound, elsewhere] };
    expect(authoringRuleUnionStack(stack).views).toEqual([
      own, { ...bound, object: 'vcn_order' }, unbound, { ...elsewhere, object: 'sys_approval_request' },
    ]);
    expect(stack.views[1]).toBe(bound);
    expect('object' in bound).toBe(false);
    const untouched = { manifest: manifest(ID), objects, views: [own, unbound] };
    expect(authoringRuleUnionStack(untouched)).toBe(untouched);
  });

  it('keeps one object one object: what the stack holds twice is stated once', () => {
    const bound = { listViews: { orders: reads('vcn_order') } };
    const body = { ...manifest(ID), views: [bound] };
    const sibling = { ...manifest('com.example.sibling'), views: [structuredClone(bound)] };
    // The run over one package: its body as `manifest`, and as one entry of `packages[]`.
    const stated = stateViewContainerObjects({ ...body, manifest: body, packages: [{ manifest: sibling }, { manifest: body }] });
    expect(stated.views).toEqual([{ ...bound, object: 'vcn_order' }]);
    expect(stated.manifest).toBe(stated.packages[1].manifest);
    expect(stated.manifest.views).toBe(stated.views);
    // Equal is not the same: a sibling written alike stays another object.
    expect(stated.packages[0].manifest).not.toBe(stated.manifest);
    // A manifest that is no body of the list stays none.
    const apart = stateViewContainerObjects({ manifest: { ...body }, packages: [{ manifest: body }] });
    expect(apart.packages[0].manifest.views).toEqual(stated.views);
    expect(apart.packages[0].manifest).not.toBe(apart.manifest);
  });

  it('so `os lint` refuses the one name no object carries, and says nothing of a declared or a platform object', () => {
    const views = ['vcn_order', 'sys_approval_request', 'order'].map((object) => ({ listViews: { mine: { ...reads(object), label: 'Mine' } } }));
    const issues = lintConfig({ manifest: manifest(ID), objects: [{ name: 'vcn_order', fields: { name: { type: 'text' } } }], views });
    expect(issues.filter(({ path }) => path?.startsWith('views')).map(({ severity, rule, path }) => ({ severity, rule, path }))).toEqual([
      { severity: 'error', rule: 'object-reference-unknown', path: 'views[2].object' },
    ]);
  });

  it('`os lint` refuses that name in a package body beside top-level `views`, once, as it refuses a written `object`', () => {
    const refused = (container: Record<string, unknown>) => lintConfig({
      views: [{ object: 'vcn_order', list: reads('vcn_order') }],
      packages: [{ manifest: { ...manifest(ID), namespace: 'vcn', objects: [{ name: 'vcn_order', fields: { name: { type: 'text' } } }], views: [container] } }],
    }).filter(({ rule }) => rule === 'object-reference-unknown').map(({ severity, path }) => ({ severity, path }));
    const mine = { listViews: { mine: { ...reads('order'), label: 'Mine' } } };
    expect(refused(mine)).toEqual([{ severity: 'error', path: 'views[0].object' }]);
    expect(refused({ object: 'order', ...mine })).toEqual(refused(mine));
  });
});
