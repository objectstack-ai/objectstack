// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #9612 — the publish gate judges a write against its PACKAGE's closure.
 *
 * The maintainer's ruling is the product decision under test, verbatim:
 *
 * > 大客户(420 个对象),就不应该出现在一个软件包中啊,这就是划分软件包的价值。
 * > 客户开发开发,校验是否也应该基于软件包
 * > 当然这里面要考虑系统对象
 *
 * So this file is NOT a performance test. It pins the four limbs of the
 * closure, the fallback direction when a package cannot be resolved, and — the
 * part that matters — that narrowing does not change the gate's ANSWER.
 *
 * ## Why the equivalence assertions are paired with ablations
 *
 * "The verdict is unchanged" is worth nothing from a fixture where nothing
 * could have changed it. Measured on the shipped rules: the OBJECT door has no
 * objects×objects coupling at all — none of its seven rules builds a
 * name→object index — so on that door a verdict-equivalence assertion passes
 * for a reason that has nothing to do with the closure being right. The FLOW
 * door does have the coupling, and that is where the ablations below live: drop
 * the written item's own package and a phantom reference finding appears; drop
 * system objects and real findings disappear. Both directions are asserted, so
 * an equivalence test that stopped being able to fail would be caught here
 * rather than read as a pass.
 */
import { describe, expect, it } from 'vitest';
import {
  fieldTargetsOutsideClosure,
  datasetBoundObjectNames,
  narrowObjectsToPackageClosure,
  runRuntimeAuthoringRules,
  type RuntimePackageScope,
} from './runtime-gate.js';
import { validateFlowTriggerReadiness } from './validate-flow-trigger-readiness.js';
import { validateListViewFieldRefs } from './validate-list-view-field-refs.js';
import { validateObjectReferences } from './validate-object-references.js';

type AnyRec = Record<string, any>;

const OWN = 'com.acme.crm';
const DEP = 'com.acme.core';
const STRANGER = 'com.other.analytics';
const PLATFORM = 'com.objectstack.platform';

const SCOPE: RuntimePackageScope = { packageId: OWN, dependencies: [DEP] };

/** A minimal, spec-shaped object declaration. */
function obj(name: string, packageId?: string | null, extra: AnyRec = {}): AnyRec {
  return {
    name,
    label: name,
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' } },
    ...(packageId === undefined ? {} : { _packageId: packageId }),
    ...extra,
  };
}

describe('narrowObjectsToPackageClosure — the four limbs (#9612)', () => {
  const collection = [
    obj('crm_account', OWN),
    obj('core_user', DEP),
    obj('analytics_cube', STRANGER),
    obj('sys_audit_log', PLATFORM),
    obj('tenant_overlay', undefined),
    obj('rehydrated_overlay', 'sys_metadata'),
    obj('flagged_system', STRANGER, { isSystem: true }),
  ];
  const kept = () =>
    (narrowObjectsToPackageClosure(collection, SCOPE) as AnyRec[]).map((o) => o.name);

  it('keeps the written package and its declared dependency', () => {
    expect(kept()).toContain('crm_account');
    expect(kept()).toContain('core_user');
  });

  it('drops a package that is neither the written one nor a declared dependency', () => {
    expect(kept()).not.toContain('analytics_cube');
  });

  it('keeps system objects unconditionally — by name prefix AND by isSystem flag', () => {
    // The card's named hazard: a package references a platform object it never
    // declares a dependency on. Judged against a closure that omitted it, the
    // gate would report an unresolved reference that is not there.
    expect(kept()).toContain('sys_audit_log');
    expect(kept()).toContain('flagged_system');
  });

  it('keeps unpackaged rows, including the `sys_metadata` rehydration sentinel', () => {
    // Nothing declares what a tenant-authored overlay row may reference, so
    // nothing bounds it. Keeping it is the conservative direction.
    expect(kept()).toContain('tenant_overlay');
    expect(kept()).toContain('rehydrated_overlay');
  });

  it('narrows NOTHING when no scope is stated', () => {
    expect(narrowObjectsToPackageClosure(collection, undefined)).toBe(collection);
  });

  it('narrows NOTHING when the scope carries an empty package id', () => {
    // The host returns `undefined` rather than an empty id, but the guard is
    // here too: an unresolvable package must buy MORE validation input, never
    // less. ⛔ There is no branch anywhere that skips rules or skips them past
    // a size — that is the fail-open at scale this card was forbidden to build.
    const empty = { packageId: '', dependencies: [] } as RuntimePackageScope;
    expect(narrowObjectsToPackageClosure(collection, empty)).toBe(collection);
  });

  it('keeps a non-object member rather than inspecting it', () => {
    const ragged = [null, 'not-an-object', obj('analytics_cube', STRANGER)];
    expect(narrowObjectsToPackageClosure(ragged, SCOPE)).toEqual([null, 'not-an-object']);
  });

  it('follows the dependency set the host resolved, not a graph of its own', () => {
    // The transitive walk lives in the host (it holds the package registry).
    // This function reads the set it is given and must not try to extend it.
    const transitive: RuntimePackageScope = { packageId: OWN, dependencies: [DEP, STRANGER] };
    const names = (narrowObjectsToPackageClosure(collection, transitive) as AnyRec[]).map((o) => o.name);
    expect(names).toContain('analytics_cube');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The gate's ANSWER under narrowing — flow door, where objects×objects coupling
// actually exists.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A flow that fires on a record trigger against `objectName`.
 *
 * The shape is the shipped one (`nodes[0].type: 'start'`, the object named in
 * `config.objectName`) — that is what `flow-trigger-unknown-object` reads, and
 * a fixture in any other shape produces no findings at all and would make every
 * assertion in this file pass vacuously.
 */
function flowOn(name: string, objectName: string): AnyRec {
  return {
    name,
    label: name,
    status: 'active',
    type: 'autolaunched',
    nodes: [
      {
        id: 'start',
        type: 'start',
        label: 'On update',
        config: { objectName, triggerType: 'record-after-update' },
      },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end', type: 'default', isDefault: false }],
  };
}

/** Targets an object in the written package — resolves under the closure. */
const FLOW_INTO_OWN_PACKAGE = flowOn('crm_account_touched', 'crm_account');
/**
 * Targets a PLATFORM object no package declares — the card's named hazard.
 *
 * `platform_ledger` rather than `sys_audit_log` on purpose:
 * `validateFlowTriggerReadiness` exempts any target whose NAME starts with
 * `sys_` (its own header calls such targets legitimate), so a `sys_`-named
 * fixture would make the ablation below unable to fail for a reason that has
 * nothing to do with the closure. `platform_ledger` carries `isSystem: true`
 * instead — the OTHER limb of the same predicate — so the rule still judges it
 * while the closure still keeps it.
 */
const FLOW_INTO_SYSTEM_OBJECT = flowOn('platform_ledger_touched', 'platform_ledger');
/** Targets an object that exists in NO package — a genuine finding, always. */
const FLOW_INTO_GHOST = flowOn('ghost_touched', 'ghost_object');
/** Targets a package the written one does NOT declare a dependency on. */
const FLOW_INTO_UNDECLARED = flowOn('stranger_touched', 'other_0_0');

/** A tenant of many packages — the shape the ruling says a big tenant really is. */
function packagedTenant(strangerPackages: number): AnyRec[] {
  const out: AnyRec[] = [
    obj('crm_account', OWN),
    obj('crm_contact', OWN),
    obj('core_user', DEP),
    obj('sys_audit_log', PLATFORM),
    obj('platform_ledger', PLATFORM, { isSystem: true }),
  ];
  for (let i = 0; i < strangerPackages; i++) {
    for (let k = 0; k < 5; k++) out.push(obj(`other_${i}_${k}`, `com.other.pkg_${i}`));
  }
  return out;
}

/** Every finding the write ADDED, as stable text. Array indices normalised. */
function verdict(result: { errors: AnyRec[]; advisories: AnyRec[] }): string[] {
  return [...result.errors, ...result.advisories]
    .map((f) => `${f.rule}|${f.where}|${String(f.path ?? '').replace(/\[\d+\]/g, '[i]')}|${f.message}`)
    .sort();
}

describe('the differential verdict survives package narrowing (#9612)', () => {
  const objects = packagedTenant(20);
  const scoped = (type: string, item: AnyRec) =>
    verdict(runRuntimeAuthoringRules({ type, item, context: { objects }, packageScope: SCOPE }));
  const whole = (type: string, item: AnyRec) =>
    verdict(runRuntimeAuthoringRules({ type, item, context: { objects } }));

  it('a REAL finding survives narrowing — the equivalence is not vacuous', () => {
    // Asserted first and by content: every other case in this block compares
    // two empty verdicts, which would also be equal if the gate had stopped
    // working. This one pins that the narrowed gate still FINDS things — at the
    // same rule and position. [#24669] Its severity is the one place it may
    // differ: under the closure an object found nowhere is outside it, so the
    // narrowed gate REFUSES what the whole-collection gate advises.
    const at = (r: { errors: AnyRec[]; advisories: AnyRec[] }) =>
      [...r.errors, ...r.advisories].map((f) => `${f.rule}|${f.path}`);
    const wholeRun = runRuntimeAuthoringRules({ type: 'flow', item: FLOW_INTO_GHOST, context: { objects } });
    const scopedRun = runRuntimeAuthoringRules({
      type: 'flow', item: FLOW_INTO_GHOST, context: { objects }, packageScope: SCOPE,
    });
    expect(whole('flow', FLOW_INTO_GHOST)).toHaveLength(1);
    expect(at(scopedRun)).toEqual(at(wholeRun));
    expect(wholeRun.advisories.map((f) => f.severity)).toEqual(['warning']);
    expect(scopedRun.errors.map((f) => f.severity)).toEqual(['error']);
  });

  it('reaches the whole-stack answer exactly for a flow into its own package', () => {
    expect(scoped('flow', FLOW_INTO_OWN_PACKAGE)).toEqual(whole('flow', FLOW_INTO_OWN_PACKAGE));
    expect(whole('flow', FLOW_INTO_OWN_PACKAGE)).toEqual([]);
  });

  it('reaches the whole-stack answer exactly for a flow into a PLATFORM object', () => {
    // The closure keeps `sys_audit_log` although no package declares it. The
    // ablation below is what proves this assertion could have failed.
    expect(scoped('flow', FLOW_INTO_SYSTEM_OBJECT)).toEqual(whole('flow', FLOW_INTO_SYSTEM_OBJECT));
    expect(whole('flow', FLOW_INTO_SYSTEM_OBJECT)).toEqual([]);
  });

  it('reaches the whole-stack answer exactly, object door', () => {
    const written = obj('crm_opportunity', OWN, {
      validations: [
        { name: 'shape', type: 'json_schema', schema: { type: 'not-a-type' }, message: 'bad' },
      ],
    });
    // Non-vacuous in the same way: the broken schema is a finding the narrowed
    // gate must still produce.
    expect(whole('object', written).length).toBeGreaterThan(0);
    expect(scoped('object', written)).toEqual(whole('object', written));
  });

  it('narrows nothing — byte-identical to the pre-#9612 gate — with no scope', () => {
    const written = obj('crm_opportunity', OWN);
    const before = runRuntimeAuthoringRules({ type: 'object', item: written, context: { objects } });
    const after = runRuntimeAuthoringRules({
      type: 'object',
      item: written,
      context: { objects },
      packageScope: undefined,
    });
    expect(verdict(after)).toEqual(verdict(before));
  });

  it('DOES judge a reference outside the declared dependencies — the ruling\'s intended consequence', () => {
    // ⭐ The one place the answer legitimately differs, pinned so it is a
    // decision on the record rather than a surprise. A package's declared
    // `dependencies` bound what it MAY reference; a flow reaching into a
    // package this one never declared is not resolvable BY DECLARATION, and
    // the closure says so. [#24669] It REFUSES (`error`), the verdict the
    // dataset and view doors give the same reference; it used to advise.
    expect(whole('flow', FLOW_INTO_UNDECLARED)).toEqual([]);
    const narrowed = scoped('flow', FLOW_INTO_UNDECLARED);
    expect(narrowed).toHaveLength(1);
    expect(narrowed[0]).toContain('flow-trigger-unknown-object');
    const run = runRuntimeAuthoringRules({
      type: 'flow', item: FLOW_INTO_UNDECLARED, context: { objects }, packageScope: SCOPE,
    });
    expect(run.advisories).toEqual([]);
    expect(run.errors.map((f) => [f.rule, f.severity])).toEqual([['flow-trigger-unknown-object', 'error']]);
  });
});

describe('ablations — the equivalence assertions above can fail (#9612)', () => {
  const objects = packagedTenant(20);

  it('DROPPING the written package manufactures a phantom the closure prevents', () => {
    // The #7886 mechanism reproduced on `objects` rather than `permissions`.
    // ⭐ #7886's phantoms came from narrowing `permissions`; the PM's original
    // premise that narrowing PER SE manufactures them was falsified on #9612.
    // What manufactures them is a closure missing a limb — this one.
    const broken = objects.filter((o) => o._packageId !== OWN);
    const mutilated = verdict(
      runRuntimeAuthoringRules({ type: 'flow', item: FLOW_INTO_OWN_PACKAGE, context: { objects: broken } }),
    );
    expect(mutilated).toHaveLength(1);
    expect(mutilated[0]).toContain('flow-trigger-unknown-object');
  });

  it('DROPPING system objects changes the answer — which is why that limb is unconditional', () => {
    const broken = objects.filter((o) => o.isSystem !== true && !String(o.name).startsWith('sys_'));
    const mutilated = verdict(
      runRuntimeAuthoringRules({ type: 'flow', item: FLOW_INTO_SYSTEM_OBJECT, context: { objects: broken } }),
    );
    expect(mutilated).toHaveLength(1);
    expect(mutilated[0]).toContain('flow-trigger-unknown-object');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #24563 — the VIEW door under a package closure: a list view bound outside the
// closure is reported, never skipped; one bound inside keeps its field verdict.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A flattened list overlay — the shape `PUT /api/v1/meta/view` carries and the
 * gate snapshots as `views: [item]` — bound to `object` with one known
 * (`name`, every fixture object declares it) and optionally one unknown column.
 */
function listViewOn(object: string, columns: readonly string[] = ['name', 'zzz_nope']): AnyRec {
  return {
    name: `${object}.probe_list`,
    object,
    viewKind: 'list',
    label: 'Probe',
    type: 'grid',
    data: { provider: 'object', object },
    columns: columns.map((field) => ({ field })),
  };
}

describe('the view door under a package closure (#24563)', () => {
  const OUTSIDE = 'list-view-object-outside-closure';
  const FIELD_UNKNOWN = 'list-view-field-unknown';
  const objects = [...packagedTenant(3), obj('tenant_overlay', undefined)];
  const scoped = (item: AnyRec, scope: RuntimePackageScope = SCOPE) =>
    runRuntimeAuthoringRules({ type: 'view', item, context: { objects }, packageScope: scope });
  const whole = (item: AnyRec) => runRuntimeAuthoringRules({ type: 'view', item, context: { objects } });
  const rules = (fs: AnyRec[]) => fs.map((f) => f.rule);

  it('REFUSES a binding into a package the written one never declared — at the binding, with the remedy', () => {
    const result = scoped(listViewOn('other_0_0'));

    // An `error`, so the door refuses the write: the dataset door's verdict
    // for an out-of-closure base object under the same closure, and [#24669]
    // the flow door's `flow-trigger-unknown-object` (pinned above and below).
    expect(result.advisories).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ severity: 'error', rule: OUTSIDE });
    expect(result.errors[0].path).toMatch(/^views(\[0\]|\.other_0_0\.probe_list)\.data\.object$/);
    // The fix names the remedy and the package it applies to.
    expect(result.errors[0].hint).toContain(OWN);
    expect(result.errors[0].hint).toContain('dependencies');
    // ⛔ The field positions stay unjudged: judging them against the whole
    // collection would judge the package against what ruling #9612 says it may
    // not reference.
    expect(rules(result.errors)).not.toContain(FIELD_UNKNOWN);
  });

  it('REFUSES a binding to an object that exists nowhere the same way', () => {
    const result = scoped(listViewOn('nosuch_obj'));

    expect(result.advisories).toEqual([]);
    expect(rules(result.errors)).toEqual([OUTSIDE]);
  });

  it('REFUSES it under a closure that carries no object at all — an empty graph is still a verdict', () => {
    const result = runRuntimeAuthoringRules({
      type: 'view',
      item: listViewOn('nosuch_obj'),
      context: { objects: [] },
      packageScope: SCOPE,
    });

    expect(rules(result.errors)).toEqual([OUTSIDE]);
  });

  it('REFUSES an unknown column on an object of the written package — the field verdict is unchanged', () => {
    const result = scoped(listViewOn('crm_account'));

    expect(rules(result.errors)).toEqual([FIELD_UNKNOWN]);
    expect(result.errors[0].path).toMatch(/columns\[1\]\.field$/);
    expect(result.advisories).toEqual([]);
  });

  it('admits a known column on an object of the written package', () => {
    const result = scoped(listViewOn('crm_account', ['name']));

    expect(result.errors).toEqual([]);
    expect(result.advisories).toEqual([]);
  });

  it('keeps a DECLARED DEPENDENCY inside the closure — known column admitted, unknown refused', () => {
    // The discriminating case: a refusal of the binding here would mean the
    // dependency limb never reached the rule.
    expect(scoped(listViewOn('core_user', ['name']))).toMatchObject({ errors: [], advisories: [] });
    expect(rules(scoped(listViewOn('core_user')).errors)).toEqual([FIELD_UNKNOWN]);
  });

  it('keeps system objects inside the closure — by name prefix and by isSystem flag', () => {
    for (const name of ['sys_audit_log', 'platform_ledger']) {
      expect(scoped(listViewOn(name, ['name'])), name).toMatchObject({ errors: [], advisories: [] });
      expect(rules(scoped(listViewOn(name)).errors), name).toEqual([FIELD_UNKNOWN]);
    }
  });

  it('keeps a provenance-less overlay object inside the closure — its field verdict is unchanged', () => {
    expect(rules(scoped(listViewOn('tenant_overlay')).errors)).toEqual([FIELD_UNKNOWN]);
    expect(scoped(listViewOn('tenant_overlay')).advisories).toEqual([]);
  });

  it('a write that names no package is judged against the whole collection — field verdict unchanged, no closure verdict', () => {
    // ⛔ The overlay door: the stranger's object is in the whole collection, so
    // its unknown column is refused exactly as before. An object that exists
    // nowhere gets no closure verdict (no scope); [#24668] it is refused as
    // existing nowhere instead (`runtime-gate.whole-collection.test.ts`).
    expect(rules(whole(listViewOn('other_0_0')).errors)).toEqual([FIELD_UNKNOWN]);
    expect(whole(listViewOn('other_0_0')).advisories).toEqual([]);
    expect(rules(whole(listViewOn('nosuch_obj')).errors)).toEqual(['list-view-object-unknown']);
    // An empty package id narrows nothing, so it states no closure either.
    const empty = { packageId: '', dependencies: [] } as RuntimePackageScope;
    expect(rules(scoped(listViewOn('nosuch_obj'), empty).errors)).toEqual(['list-view-object-unknown']);
  });

  it('the flow verdict is the closure\'s, and a stored object\'s out-of-closure list view is not charged to it', () => {
    // A context object of the written package whose built-in list view
    // retargets an object outside the closure: the rule now refuses that list
    // view, in the baseline and the candidate alike, so it cancels — a flow
    // publish is not refused for a stored sibling's binding (#4463 D4).
    const retargeting = obj('crm_board', OWN, {
      listViews: { foreign: { label: 'Foreign', data: { provider: 'object', object: 'other_0_0' }, columns: ['name'] } },
    });
    const withSibling = [...objects, retargeting];
    const flow = (item: AnyRec) =>
      verdict(runRuntimeAuthoringRules({ type: 'flow', item, context: { objects: withSibling }, packageScope: SCOPE }));

    // Non-vacuous: written itself, that object IS refused — the list view
    // rides the object door too, at the same verdict.
    const asWritten = runRuntimeAuthoringRules({ type: 'object', item: retargeting, context: { objects }, packageScope: SCOPE });
    expect(rules(asWritten.errors)).toContain(OUTSIDE);
    expect(rules(asWritten.advisories)).not.toContain(OUTSIDE);

    expect(flow(FLOW_INTO_OWN_PACKAGE)).toEqual([]);
    const undeclared = flow(FLOW_INTO_UNDECLARED);
    expect(undeclared).toHaveLength(1);
    expect(undeclared[0]).toContain('flow-trigger-unknown-object');
    // [#24669] Refused, not advised: the flow's own trigger object is outside
    // the closure. The stored sibling's list view still cancels.
    const run = runRuntimeAuthoringRules({
      type: 'flow', item: FLOW_INTO_UNDECLARED, context: { objects: withSibling }, packageScope: SCOPE,
    });
    expect(run.errors.map((f) => f.rule)).toEqual(['flow-trigger-unknown-object']);
    expect(run.advisories).toEqual([]);
  });

  it('the CLI reading is unchanged: no scope stated, skip 1 judges nothing', () => {
    // `os validate` / `os build` / `os lint` hand the rule no closure.
    expect(validateListViewFieldRefs({ objects, views: [listViewOn('nosuch_obj')] })).toEqual([]);
    // And the same stack under a stated closure is the verdict above.
    expect(
      validateListViewFieldRefs(
        { objects, views: [listViewOn('nosuch_obj')] },
        { packageScope: SCOPE },
      ).map((f) => f.rule),
    ).toEqual([OUTSIDE]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #24669 — the FLOW door under a package closure: a trigger object outside the
// closure is refused, at both positions the rule reads; one inside it, a
// platform object and a `sys_` name are admitted; with no closure stated the
// advisory is byte-identical to the CLI's.
// ─────────────────────────────────────────────────────────────────────────────

/** A daily time-relative sweep over `object` — the rule's second position. */
function sweepOf(name: string, object: string): AnyRec {
  return {
    name,
    label: name,
    status: 'active',
    type: 'schedule',
    runAs: 'system',
    nodes: [
      {
        id: 'start',
        type: 'start',
        label: 'Daily sweep',
        config: { timeRelative: { object, dateField: 'name', withinDays: 7 } },
      },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end', type: 'default', isDefault: false }],
  };
}

describe('the flow door under a package closure (#24669)', () => {
  const UNKNOWN = 'flow-trigger-unknown-object';
  const objects = [
    ...packagedTenant(3),
    obj('tenant_overlay', undefined),
    obj('stranger_flagged', STRANGER, { isSystem: true }),
  ];
  const run = (item: AnyRec, scope?: RuntimePackageScope) =>
    runRuntimeAuthoringRules({
      type: 'flow',
      item,
      context: { objects },
      ...(scope !== undefined ? { packageScope: scope } : {}),
    });
  const of = (fs: AnyRec[]) => fs.filter((f) => f.rule === UNKNOWN);
  /** The two positions, each as (flow body, the finding path's tail). */
  const positions: Array<[string, (object: string) => AnyRec, string]> = [
    ['config.objectName', (o) => flowOn(`on_${o}`, o), 'config.objectName'],
    ['config.timeRelative.object', (o) => sweepOf(`sweep_${o}`, o), 'config.timeRelative.object'],
  ];

  for (const [label, body, tail] of positions) {
    it(`REFUSES an object of a package the written one never declared — ${label}`, () => {
      const result = run(body('other_0_0'), SCOPE);
      expect(of(result.advisories)).toEqual([]);
      expect(of(result.errors)).toHaveLength(1);
      const [f] = of(result.errors);
      expect(f).toMatchObject({ severity: 'error', rule: UNKNOWN });
      expect(f.path.endsWith(tail)).toBe(true);
      // The fix names the remedy and the package it applies to.
      expect(f.hint).toContain(OWN);
      expect(f.hint).toContain('dependencies');
      expect(f.hint).toContain(tail);
      expect(f.message).toContain("'other_0_0'");
      expect(f.message).toContain(OWN);
    });

    it(`REFUSES an object that exists nowhere — the closure is all the snapshot sees — ${label}`, () => {
      const result = run(body('ghost_object'), SCOPE);
      expect(of(result.errors).map((f) => f.severity)).toEqual(['error']);
      expect(of(result.advisories)).toEqual([]);
    });

    it(`admits the own package, a declared dependency, platform objects and overlay rows — ${label}`, () => {
      for (const target of [
        'crm_account', // the written package
        'core_user', // its declared dependency
        'platform_ledger', // a platform object by `isSystem`
        'stranger_flagged', // `isSystem` although a stranger package owns it
        'sys_audit_log', // a platform object by prefix, carried
        'sys_never_carried', // a `sys_` name the snapshot does not carry: unjudged, as without a closure
        'tenant_overlay', // a provenance-less overlay row
      ]) {
        const result = run(body(target), SCOPE);
        expect([...of(result.errors), ...of(result.advisories)], target).toEqual([]);
      }
    });

    it(`a write that names no package keeps the advisory, byte-identical to the CLI's — ${label}`, () => {
      // The stranger's object is in the whole collection, so it is not
      // unknown at all; an object that exists nowhere is ADVISED, not refused.
      expect(of([...run(body('other_0_0')).errors, ...run(body('other_0_0')).advisories])).toEqual([]);
      const advised = run(body('ghost_object'));
      expect(of(advised.errors)).toEqual([]);
      expect(of(advised.advisories)).toHaveLength(1);
      const cli = validateFlowTriggerReadiness({ objects, flows: [body('ghost_object')] })
        .filter((f) => f.rule === UNKNOWN);
      expect(cli).toHaveLength(1);
      expect(cli[0]!.severity).toBe('warning');
      const [door] = of(advised.advisories);
      expect({ severity: door.severity, message: door.message, hint: door.hint }).toEqual({
        severity: cli[0]!.severity,
        message: cli[0]!.message,
        hint: cli[0]!.hint,
      });
      // An empty package id narrows nothing, so it states no closure either.
      const empty = { packageId: '', dependencies: [] } as RuntimePackageScope;
      expect(of(run(body('ghost_object'), empty).errors)).toEqual([]);
      expect(of(run(body('ghost_object'), empty).advisories)).toHaveLength(1);
    });
  }

  it('the CLI reading is unchanged: no scope stated, the advisory the rule always gave', () => {
    // `os validate` / `os build` / `os lint` hand the rule no closure.
    const [f] = validateFlowTriggerReadiness({ objects: [], flows: [flowOn('cli_probe', 'ghost_object')] });
    expect(f).toMatchObject({ severity: 'warning', rule: UNKNOWN });
    expect(f!.hint).toContain('ignore this if another installed package declares it');
    // And the same stack under a stated closure is the verdict above.
    const [g] = validateFlowTriggerReadiness(
      { objects: [], flows: [flowOn('cli_probe', 'ghost_object')] },
      { packageScope: SCOPE },
    );
    expect(g).toMatchObject({ severity: 'error', rule: UNKNOWN });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #27827 — the DATASET door under a package closure, and the one prescription
// the three doors share: a base object outside the closure is refused with the
// fix the flow and view doors print (ADR-0141 D1), from one builder.
// ─────────────────────────────────────────────────────────────────────────────

describe('the dataset door under a package closure, and the shared prescription (#27827)', () => {
  const objects = packagedTenant(3);
  const datasetOn = (object: string): AnyRec => ({
    name: `probe_${object}`,
    label: 'Probe',
    object,
    dimensions: [],
    measures: [],
  });
  const gate = (type: string, item: AnyRec, scope?: RuntimePackageScope) =>
    runRuntimeAuthoringRules({
      type,
      item,
      context: { objects },
      ...(scope !== undefined ? { packageScope: scope } : {}),
    });
  /** The one refusal each door gives for `other_0_0` under the closure. */
  const refusalOf = (type: string, item: AnyRec, rule: string): AnyRec => {
    const fs = gate(type, item, SCOPE).errors.filter((f) => f.rule === rule);
    expect(fs, `${type} door`).toHaveLength(1);
    return fs[0]!;
  };

  it('REFUSES a base object of a package the written one never declared — the fix names the declaration', () => {
    const f = refusalOf('dataset', datasetOn('other_0_0'), 'object-reference-unknown');
    expect(f.severity).toBe('error');
    expect(f.hint).toContain(OWN);
    expect(f.hint).toContain('`dependencies`');
    expect(f.hint).toContain('"other_0_0"');
    // Admitted: the written package, its declared dependency, a platform object.
    for (const inside of ['crm_account', 'core_user', 'platform_ledger', 'sys_audit_log']) {
      expect(gate('dataset', datasetOn(inside), SCOPE).errors, inside).toEqual([]);
    }
  });

  it('no closure stated: the stranger s object resolves, and a ghost keeps the stack-relative fix', () => {
    expect(gate('dataset', datasetOn('other_0_0')).errors).toEqual([]);
    const [f] = gate('dataset', datasetOn('ghost_object')).errors;
    expect(f).toMatchObject({ severity: 'error', rule: 'object-reference-unknown' });
    expect(f!.hint.startsWith('Point it at one of this stack\'s objects')).toBe(true);
  });

  it('the three doors print ONE prescription — the same declaration clause, each door s own alternative', () => {
    const flow = refusalOf('flow', flowOn('on_other', 'other_0_0'), 'flow-trigger-unknown-object');
    const view = refusalOf('view', listViewOn('other_0_0', ['name']), 'list-view-object-outside-closure');
    const dataset = refusalOf('dataset', datasetOn('other_0_0'), 'object-reference-unknown');
    const clause =
      `Declare a dependency on the package that defines "other_0_0" in the \`dependencies\` of "${OWN}"'s ` +
      'manifest, or ';
    expect(flow.hint).toBe(`${clause}set config.objectName to an object inside that closure`);
    expect(view.hint).toBe(`${clause}bind the view to an object inside that closure`);
    expect(dataset.hint).toBe(`${clause}point it at an object inside that closure`);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #30005 — a dashboard or report on ANOTHER package's dataset, under a closure.
// ─────────────────────────────────────────────────────────────────────────────

describe('a dataset outside the closure: its filter keys are judged against its object (#30005)', () => {
  /**
   * The filer's shape: a runtime package (`OWN`, which declares no dependency
   * on the showcase) builds on `showcase_task_metrics`, a dataset the showcase
   * package ships over its own `showcase_task`. `datasets` is never narrowed,
   * so the binding resolves; before this card the object fell out of the
   * closure and both filter-key rules took their "object absent" skip.
   */
  const SHOWCASE = 'com.example.showcase';
  const objects = [
    ...packagedTenant(2),
    obj('showcase_task', SHOWCASE, {
      fields: {
        name: { type: 'text', label: 'Name' },
        status: { type: 'select', label: 'Status', options: [{ label: 'Done', value: 'done' }] },
        estimate_hours: { type: 'number', label: 'Estimate' },
      },
    }),
  ];
  const datasets = [
    {
      name: 'showcase_task_metrics',
      label: 'Task Metrics',
      object: 'showcase_task',
      _packageId: SHOWCASE,
      dimensions: [{ name: 'status', label: 'Status', field: 'status', type: 'string' }],
      measures: [
        { name: 'task_count', label: 'Tasks', aggregate: 'count' },
        { name: 'est_hours', label: 'Estimated Hours', aggregate: 'sum', field: 'estimate_hours' },
      ],
    },
  ];
  const context = { objects, datasets };
  const board = (filter: AnyRec): AnyRec => ({
    name: 'runtime_ops_board',
    label: 'Runtime Ops',
    widgets: [
      { id: 'tasks', type: 'metric', title: 'Tasks', dataset: 'showcase_task_metrics', values: ['task_count'], filter },
    ],
  });
  const report = (runtimeFilter: AnyRec): AnyRec => ({
    name: 'runtime_task_report',
    label: 'Runtime Tasks',
    type: 'summary',
    dataset: 'showcase_task_metrics',
    rows: ['status'],
    values: ['est_hours'],
    runtimeFilter,
  });
  const gate = (type: string, item: AnyRec, scope: RuntimePackageScope | undefined = SCOPE) =>
    runRuntimeAuthoringRules({ type, item, context, ...(scope ? { packageScope: scope } : {}) });
  const at = (fs: AnyRec[]) => fs.map((f) => [f.rule, f.path]);

  it('⭐ LIT — the filer\'s repro: a widget key the dataset\'s object lacks is REFUSED at the widget path', () => {
    const result = gate('dashboard', board({ no_such_field: 'x' }));
    expect(at(result.errors)).toEqual([
      ['widget-filter-field-unknown', 'dashboards[0].widgets[0].filter.no_such_field'],
    ]);
    expect(result.errors[0]!.severity).toBe('error');
  });

  it('⭐ LIT — the same key on a report `runtimeFilter` is REFUSED at its path', () => {
    const result = gate('report', report({ no_such_field: 'x' }));
    expect(at(result.errors)).toEqual([
      ['report-filter-field-unknown', 'reports[0].runtimeFilter.no_such_field'],
    ]);
  });

  it('⭐ LIT — a joined block on that dataset: the block key and the container key are both judged', () => {
    const joined = {
      name: 'runtime_joined',
      label: 'Joined',
      type: 'joined',
      runtimeFilter: { nope: 1 },
      blocks: [
        { name: 'b1', type: 'summary', dataset: 'showcase_task_metrics', rows: ['status'], values: ['est_hours'], runtimeFilter: { also_nope: 1 } },
      ],
    };
    expect(at(gate('report', joined).errors)).toEqual([
      ['report-filter-field-unknown', 'reports[0].runtimeFilter.nope'],
      ['report-filter-field-unknown', 'reports[0].blocks[0].runtimeFilter.also_nope'],
    ]);
  });

  it('⭐ CONTROL — a key the dataset door binds still publishes, on the widget and on the report', () => {
    for (const filter of [{ status: 'done' }, { estimate_hours: { $gte: 1 } }, { created_at: { $gte: '{today}' } }]) {
      expect(gate('dashboard', board(filter)).errors, JSON.stringify(filter)).toEqual([]);
      expect(gate('report', report(filter)).errors, JSON.stringify(filter)).toEqual([]);
    }
  });

  it('the scoped verdict is now the whole-collection one — the closure no longer hides the finding', () => {
    for (const [type, item] of [['dashboard', board({ no_such_field: 'x' })], ['report', report({ no_such_field: 'x' })]] as const) {
      expect(verdict(gate(type, item))).toEqual(verdict(gate(type, item, undefined)));
      expect(verdict(gate(type, item))).toHaveLength(1);
    }
  });

  it('a dataset that resolves to nothing re-admits nothing — `widget-dataset-unknown` keeps the typo', () => {
    const dangling = { ...board({ no_such_field: 'x' }) };
    dangling.widgets = [{ ...dangling.widgets[0], dataset: 'no_such_dataset' }];
    expect(gate('dashboard', dangling).errors.map((f) => f.rule)).toEqual(['widget-dataset-unknown']);
  });

  it('DARK — only a dashboard or report re-admits: a flow or a list view outside the closure is still refused', () => {
    // Limb 5 is keyed on the written TYPE. A flow trigger and a list view name
    // their object directly, and the closure's verdict on them is the ruling's.
    const flow = gate('flow', flowOn('on_task', 'showcase_task'));
    expect(flow.errors.map((f) => f.rule)).toContain('flow-trigger-unknown-object');
    const view = listViewOn('showcase_task', ['name']);
    view.chart = { chartType: 'bar', dataset: 'showcase_task_metrics', dimensions: ['status'], values: ['task_count'] };
    expect(gate('view', view).errors.map((f) => f.rule)).toContain('list-view-object-outside-closure');
  });

  it('the public `narrowObjectsToPackageClosure` stays the four-limb closure — limb 5 is the write\'s', () => {
    const names = (narrowObjectsToPackageClosure(objects, SCOPE) as AnyRec[]).map((o) => o.name);
    expect(names).not.toContain('showcase_task');
  });

  it('datasetBoundObjectNames reads the two bound positions and nothing else', () => {
    expect([...datasetBoundObjectNames('dashboard', board({}), datasets)]).toEqual(['showcase_task']);
    expect([...datasetBoundObjectNames('report', report({}), datasets)]).toEqual(['showcase_task']);
    expect(datasetBoundObjectNames('view', { chart: { dataset: 'showcase_task_metrics' } }, datasets).size).toBe(0);
    expect(datasetBoundObjectNames('dashboard', board({}), undefined).size).toBe(0);
  });
});

/**
 * [#46731] The target of a field must be inside the written package's closure:
 * one rule for the fields of its own object and for those an extension adds,
 * asked of the real gate. A package whose dependencies the platform keeps fixed
 * is not asked for one it cannot declare.
 */
describe('the target of a field is inside the package\'s closure (#46731)', () => {
  const objects = [
    obj('crm_account', OWN), obj('analytics_cube', STRANGER), obj('sys_user', PLATFORM, { isSystem: true }),
    obj('hr_person', DEP), obj('free_thing', undefined), obj('kept_thing', 'sys_metadata'),
  ];
  const WRITES: Array<[string, (fields: AnyRec) => AnyRec, string]> = [
    ['object', (fields) => obj('crm_visit', OWN, { fields: { name: { type: 'text' }, ...fields } }), 'objects.crm_visit.fields'],
    ['object_extension', (fields) => ({ extend: 'sys_user', fields }), 'fields'],
  ];
  const KINDS: Array<[string, (target: string) => AnyRec, string]> = [
    ['lookup', (t) => ({ type: 'lookup', reference: t }), 'reference'],
    ['master_detail', (t) => ({ type: 'master_detail', reference: t }), 'reference'],
    ['summary', (t) => ({ type: 'summary', summaryOperations: { object: t, function: 'count' } }), 'summaryOperations.object'],
  ];
  const CASES = WRITES.flatMap(([type, body, at]) => KINDS.map(([kind, field, key]) => ({ type, kind, body, at, field, key })));
  const judge = (type: string, item: AnyRec, more: AnyRec = {}) =>
    runRuntimeAuthoringRules({ type, item, context: { objects }, packageScope: SCOPE, ...more }).errors
      .filter((e) => e.rule === 'field-target-outside-closure' || e.rule === 'object-reference-unknown');
  const added = (field: AnyRec) => ({ added__c: { label: 'Added', ...field } });

  it.each(CASES)('$type · $kind: an object of an undeclared package is refused at the key that names it, naming both packages', ({ type, body, at, field, key }) => {
    const errors = judge(type, body(added(field('analytics_cube'))));
    expect(errors.map((e) => e.rule)).toEqual(['field-target-outside-closure']);
    expect(errors[0]!.path.endsWith(`${at}.added__c.${key}`), errors[0]!.path).toBe(true);
    expect(errors[0]!.message).toContain(`"analytics_cube" is an object of package "${STRANGER}", which package "${OWN}" does not declare`);
    expect(errors[0]!.hint).toContain(`Add "${STRANGER}" to the \`dependencies\` of "${OWN}"'s manifest`);
  });

  it.each(CASES)('CONTROL $type · $kind: its own object, a declared package\'s, the platform\'s and one of no package are targets', ({ type, body, field }) => {
    for (const target of ['crm_account', 'hr_person', 'sys_user', 'free_thing', 'kept_thing']) {
      expect(judge(type, body(added(field(target)))), target).toEqual([]);
    }
  });

  it.each(CASES)('$type · $kind: with fixed dependencies every object that exists is a target, and one that does not is still refused', ({ type, body, field }) => {
    const fixed = { packageScope: { packageId: OWN, dependencies: [], dependenciesFixed: true } };
    for (const target of ['analytics_cube', 'hr_person', 'sys_user']) expect(judge(type, body(added(field(target))), fixed), target).toEqual([]);
    expect(judge(type, body(added(field('no_such_thing'))), fixed).map((e) => e.rule)).toEqual(['object-reference-unknown']);
  });

  it.each(CASES)('$type · $kind: a field that is live with that target stays saveable; a new or retargeted one is refused', ({ type, body, field }) => {
    const held = added(field('analytics_cube'));
    const live = (fields: AnyRec) => type === 'object'
      ? { context: { objects: [...objects, body(fields)] } }
      : { liveObjectExtension: { extend: 'sys_user', packageId: OWN, fields } };
    const both = { ...held, note__c: { type: 'text', label: 'Note' } };
    expect(judge(type, body(both), live(held))).toEqual([]);
    expect(judge(type, body(both), live(added(field('crm_account')))).map((e) => e.rule)).toEqual(['field-target-outside-closure']);
    expect(judge(type, body({ ...both, second__c: { label: 'Second', ...field('analytics_cube') } }), live(held)).map((e) => e.path))
      .toEqual([expect.stringContaining('second__c')]);
  });

  it.each(CASES)('$type · $kind: no closure in force, or an object the same install or copy writes, is not judged', ({ type, body, field }) => {
    const item = body(added(field('analytics_cube')));
    expect(judge(type, item, { packageScope: undefined })).toEqual([]);
    expect(judge(type, item, { plannedObjectNames: ['analytics_cube'] })).toEqual([]);
  });

  it('fieldTargetsOutsideClosure is what the closure leaves out, by the package that defines it', () => {
    expect([...fieldTargetsOutsideClosure(objects, SCOPE)]).toEqual([['analytics_cube', STRANGER]]);
    expect(fieldTargetsOutsideClosure(objects, undefined).size).toBe(0);
    expect(fieldTargetsOutsideClosure(objects, { ...SCOPE, dependenciesFixed: true }).size).toBe(0);
    // `dependenciesFixed` widens nothing else: the closure itself is the same.
    expect(narrowObjectsToPackageClosure(objects, { ...SCOPE, dependenciesFixed: true })).toEqual(narrowObjectsToPackageClosure(objects, SCOPE));
  });

  it('a build does not judge it: `os validate` and `os build` state no closure', () => {
    const stack = { objects: [obj('crm_account', OWN)], objectExtensions: [{ extend: 'sys_user', fields: added({ type: 'lookup', reference: 'analytics_cube' }) }] };
    expect(validateObjectReferences(stack)).toEqual([]);
  });
});

/**
 * [#46695] The other half of that question, answered for every package: the
 * object a field of an extension points at must EXIST. Asked of the real gate,
 * with and without a closure in force.
 */
describe('the target of a field an object extension adds must exist (#46695)', () => {
  const objects = [
    obj('crm_account', OWN), obj('analytics_cube', STRANGER), obj('sys_user', PLATFORM, { isSystem: true }),
  ];
  const judge = (fields: AnyRec, more: AnyRec = {}) => runRuntimeAuthoringRules({
    type: 'object_extension',
    item: { extend: 'sys_user', fields },
    context: { objects },
    packageScope: SCOPE,
    ...more,
  });
  const lookup = (reference: string) => ({ added__c: { type: 'lookup', label: 'Added', reference } });
  const KINDS: Array<[string, (target: string) => AnyRec, string]> = [
    ['lookup', (t) => ({ type: 'lookup', reference: t }), 'reference'],
    ['master_detail', (t) => ({ type: 'master_detail', reference: t }), 'reference'],
    ['summary', (t) => ({ type: 'summary', summaryOperations: { object: t, function: 'count' } }), 'summaryOperations.object'],
  ];

  it.each(KINDS)('a %s to an object nobody installed is refused at the key that names it', (_type, field, key) => {
    for (const target of ['crm_acount', 'sys_no_such_thing']) {
      const errors = judge({ added__c: { label: 'Added', ...field(target) } }).errors;
      expect(errors.map((e) => e.rule)).toEqual(['object-reference-unknown']);
      expect(errors[0]!.path).toMatch(new RegExp(`fields\\.added__c\\.${key.replace('.', '\\.')}$`));
      expect(errors[0]!.message).toContain(`"${target}" is not a published object of this deployment`);
    }
  });

  it.each(KINDS)('CONTROL: a %s to an object the deployment holds is not: its own, a platform one', (_type, field) => {
    for (const target of ['crm_account', 'sys_user']) {
      const rules = judge({ added__c: { label: 'Added', ...field(target) } }).errors.map((e) => e.rule);
      expect(rules, target).not.toContain('object-reference-unknown');
    }
  });

  it('is refused with no closure in force too, against the whole collection; an empty collection judges nothing', () => {
    expect(judge(lookup('no_such_thing'), { packageScope: undefined }).errors.map((e) => e.rule)).toEqual(['object-reference-unknown']);
    expect(judge(lookup('analytics_cube'), { packageScope: undefined }).errors).toEqual([]);
    expect(judge(lookup('no_such_thing'), { context: { objects: [] } }).errors).toEqual([]);
  });

  it('a field the published extension already points there is left alone; one that newly does is not', () => {
    const live = (fields: AnyRec) => ({ liveObjectExtension: { extend: 'sys_user', packageId: OWN, fields } });
    const both = { ...lookup('gone_thing'), note__c: { type: 'text', label: 'Note' } };
    expect(judge(both, live(lookup('gone_thing'))).errors).toEqual([]);
    expect(judge(both, live(lookup('crm_account'))).errors.map((e) => e.rule)).toEqual(['object-reference-unknown']);
    expect(judge(both, live({ note__c: { type: 'text', label: 'Note' } })).errors.map((e) => e.rule)).toEqual(['object-reference-unknown']);
  });

  it('a build does not judge it: the artifact need not carry the package the extension reaches', () => {
    const stack = { objects: [obj('crm_account', OWN)], objectExtensions: [{ extend: 'sys_user', fields: lookup('no_such_thing') }] };
    expect(validateObjectReferences(stack)).toEqual([]);
  });
});

/** [#46730] The same question about the fields of a package's OWN object, asked of the real gate. */
describe('the target of a field of a package\'s own object must exist (#46730)', () => {
  const objects = [obj('crm_account', OWN), obj('analytics_cube', STRANGER), obj('sys_user', PLATFORM, { isSystem: true })];
  const judge = (field: AnyRec, more: AnyRec = {}, name = 'crm_visit') => runRuntimeAuthoringRules({
    type: 'object',
    item: obj(name, OWN, { fields: { name: { type: 'text' }, added: { label: 'Added', ...field } } }),
    context: { objects },
    packageScope: SCOPE,
    ...more,
  }).errors.filter((e) => e.rule === 'object-reference-unknown');
  const lookup = (reference: string) => ({ type: 'lookup', reference });
  const KINDS: Array<[string, (target: string) => AnyRec, string]> = [
    ['lookup', (t) => ({ type: 'lookup', reference: t }), 'reference'],
    ['master_detail', (t) => ({ type: 'master_detail', reference: t }), 'reference'],
    ['summary', (t) => ({ type: 'summary', summaryOperations: { object: t, function: 'count' } }), 'summaryOperations.object'],
  ];

  it.each(KINDS)('a %s to an object nobody installed is refused at the key that names it, closure or none', (_type, field, key) => {
    for (const packageScope of [SCOPE, undefined]) for (const target of ['crm_acount', 'sys_no_such_thing']) {
      const errors = judge(field(target), { packageScope });
      expect(errors.map((e) => e.path)).toEqual([`objects.crm_visit.fields.added.${key}`]);
      expect(errors[0]!.message).toContain(`"${target}" is not a published object of this deployment`);
    }
  });

  it.each(KINDS)('CONTROL: a %s to an object the deployment holds is not: its own, a platform one, itself', (_type, field) => {
    for (const target of ['crm_account', 'sys_user', 'crm_visit']) expect(judge(field(target)), target).toEqual([]);
  });

  it('an object the same install writes next is a target; a planned name alone opens nothing else', () => {
    expect(judge(lookup('crm_route'), { plannedObjectNames: ['crm_route'] })).toEqual([]);
    expect(judge(lookup('crm_rout'), { plannedObjectNames: ['crm_route'] })).toHaveLength(1);
    expect(judge(lookup('crm_route'), { context: { objects: [] } })).toEqual([]);
  });

  it('a field the live object already points there is left alone; a new or retargeted one is not', () => {
    const live = (fields: AnyRec) => ({ context: { objects: [...objects, obj('crm_visit', OWN, { fields })] } });
    expect(judge(lookup('gone_thing'), live({ added: lookup('gone_thing') }))).toEqual([]);
    expect(judge(lookup('gone_thing'), live({ added: lookup('crm_account') }))).toHaveLength(1);
    expect(judge(lookup('gone_thing'), live({ other: lookup('gone_thing') }))).toHaveLength(1);
  });

  it('in a package publish the live object decides, never the draft being published', () => {
    const item = obj('crm_visit', OWN, { fields: { added: lookup('gone_thing') } });
    expect(judge(lookup('gone_thing'), { context: { objects: [...objects, item] }, subjectObjects: objects })).toHaveLength(1);
  });

  it('no other site of the rule is judged on an object write, and no other object is charged to it', () => {
    const other = obj('crm_other', OWN, { fields: { bad: lookup('gone_thing') } });
    expect(judge(lookup('crm_account'), { context: { objects: [...objects, other] } })).toEqual([]);
  });
});
