// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateObjectReferences as validateObjectReferencesUnrecorded,
  OBJECT_REFERENCE_UNKNOWN,
  OBJECT_REFERENCE_UNREGISTERED_PLATFORM,
} from './validate-object-references.js';
import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { PLATFORM_OBJECT_PREFIXES } from '@objectstack/spec/system';
import { defineStack } from '@objectstack/spec';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

// [#22161] Each `object-reference-unregistered-platform` finding is one
// verdict sentence; the reasoning it used to carry is
// `os explain object-reference-unregistered-platform`. Every direct call below
// records what it fired, and the last cases in this file hold each recorded
// verdict to one line of at most 200 characters — every firing variant this
// suite exercises, not a chosen few. Run the whole file: those cases read what
// the cases above fired. (`object-reference-unknown` already prints one
// sentence of at most 175 characters here and is not converted.)
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateObjectReferences: typeof validateObjectReferencesUnrecorded = (...args) => {
  const findings = validateObjectReferencesUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/** Minimal stack with one own object, mirroring the HotCRM shape. */
const baseStack = () => ({
  objects: [
    { name: 'crm_lead', fields: { name: { type: 'text' }, status: { type: 'text' } } },
    { name: 'crm_account', fields: { name: { type: 'text' } } },
  ],
});

describe('validateObjectReferences — action params', () => {
  // The literal HotCRM instance: a bulk-action lookup pointing at `user`
  // instead of the platform object `sys_user`.
  it('errors on a bulk-action lookup param referencing `user`', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [
        {
          name: 'mass_reassign',
          params: [{ name: 'owner', type: 'lookup', reference: 'user' }],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
    expect(findings[0].path).toBe('actions[0].params[0].reference');
    expect(findings[0].message).toContain('"user"');
    // The fix-it must name the real platform object, since that is the actual mistake.
    expect(findings[0].hint).toContain('sys_user');
  });

  it('accepts a lookup param referencing a real platform object', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [
        { name: 'mass_reassign', params: [{ name: 'owner', type: 'lookup', reference: 'sys_user' }] },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('accepts a lookup param referencing an own object', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [
        { name: 'link', params: [{ name: 'account', type: 'lookup', reference: 'crm_account' }] },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('errors on an unknown objectOverride', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [{ name: 'a', params: [{ field: 'role', objectOverride: 'member' }] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('actions[0].params[0].objectOverride');
  });

  it('checks object-embedded actions too', () => {
    const stack = baseStack();
    (stack.objects[0] as Record<string, unknown>).actions = [
      { name: 'convert', params: [{ name: 'target', type: 'lookup', reference: 'accounts' }] },
    ];
    const findings = validateObjectReferences(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('objects[0].actions[0].params[0].reference');
    // `accounts` is one edit away from `crm_account`? No — but the suggester
    // should stay quiet rather than offer a bad guess.
    expect(findings[0].severity).toBe('error');
  });
});

describe('validateObjectReferences — field relationship targets (#16611)', () => {
  // The card's control probe, verbatim: on 17.3.0 `os validate`, `os lint` and
  // `os build` all exited 0 on it, with no diagnostic of any severity.
  it('errors on a lookup whose reference names an object declared nowhere', () => {
    const stack = baseStack();
    (stack.objects[0].fields as Record<string, unknown>).zzz_probe = {
      type: 'lookup',
      label: 'Control probe',
      reference: 'zzz_object_that_does_not_exist',
    };
    const findings = validateObjectReferences(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
    expect(findings[0].where).toBe('object "crm_lead" · field "zzz_probe"');
    expect(findings[0].path).toBe('objects[0].fields.zzz_probe.reference');
    expect(findings[0].message).toContain('lookup target "zzz_object_that_does_not_exist"');
    // What the miss costs at runtime, not just that it is a miss ([#22161]:
    // `os explain`, one line away from the `fix:` line).
    expect(explainRule(OBJECT_REFERENCE_UNKNOWN)!.paragraphs.join('\n')).toContain('the record picker has no object to query');
  });

  it('errors on a master_detail whose reference names an object declared nowhere', () => {
    const stack = baseStack();
    (stack.objects[0].fields as Record<string, unknown>).parent = {
      type: 'master_detail',
      required: true,
      reference: 'crm_led',
    };
    const findings = validateObjectReferences(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('objects[0].fields.parent.reference');
    expect(findings[0].message).toContain('master_detail target "crm_led"');
    // One edit away from an own object: the suggester names it.
    expect(findings[0].message).toContain('Did you mean "crm_lead"?');
  });

  it('accepts a lookup into an own object and the `Field.user()` shape (rungs ① and ③)', () => {
    const stack = baseStack();
    Object.assign(stack.objects[0].fields as Record<string, unknown>, {
      account: { type: 'lookup', reference: 'crm_account' },
      owner: { type: 'user', reference: 'sys_user' },
      watchers: { type: 'lookup', reference: 'sys_user', multiple: true },
    });
    expect(validateObjectReferences(stack)).toEqual([]);
  });

  it('warns (not errors) on a platform-shaped target no package registers (rung ④)', () => {
    const stack = baseStack();
    (stack.objects[0].fields as Record<string, unknown>).approval = {
      type: 'lookup',
      reference: 'sys_approval_process',
    };
    const findings = validateObjectReferences(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNREGISTERED_PLATFORM);
    expect(findings[0].path).toBe('objects[0].fields.approval.reference');
    expect(findings[0].hint).toContain('sys_approval_request');
  });

  it('leaves the `reference` key alone on `tree` and on non-relationship types', () => {
    // `tree`: the schema already refuses any target but the own name
    // (`refuseForeignTreeReference`), so a survivor always resolves.
    // `text`: the key is inert there; a finding would be about the wrong thing.
    const stack = baseStack();
    Object.assign(stack.objects[0].fields as Record<string, unknown>, {
      parent: { type: 'tree', reference: 'crm_lead' },
      note: { type: 'text', reference: 'zzz_object_that_does_not_exist' },
    });
    expect(validateObjectReferences(stack)).toEqual([]);
  });

  it('does not walk objectExtensions[].fields — cross-package by construction', () => {
    // An extension adds fields to an object ANOTHER package owns; its targets
    // are the cross-package case this ladder has no rung for, and the declared
    // escape is its own card. Pinned so the boundary is a decision, not a gap.
    const findings = validateObjectReferences({
      ...baseStack(),
      objectExtensions: [
        {
          object: 'crm_contract',
          fields: { clause: { type: 'lookup', reference: 'zzz_object_that_does_not_exist' } },
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('walks array-shaped and map-shaped field collections alike', () => {
    const findings = validateObjectReferences({
      objects: [
        { name: 'crm_lead', fields: [{ name: 'owner', type: 'lookup', reference: 'user' }] },
        { name: 'crm_account', fields: { rep: { type: 'lookup', reference: 'user' } } },
      ],
    });
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.owner.reference',
      'objects[1].fields.rep.reference',
    ]);
    for (const f of findings) {
      expect(f.severity).toBe('error');
      expect(f.hint).toContain('sys_user');
    }
  });

  it('reports the field site before the sites that hang off the same object', () => {
    const stack = baseStack();
    (stack.objects[0].fields as Record<string, unknown>).zzz_probe = {
      type: 'lookup',
      reference: 'zzz_object_that_does_not_exist',
    };
    (stack.objects[0] as Record<string, unknown>).actions = [
      { name: 'convert', params: [{ name: 'target', type: 'lookup', reference: 'accounts' }] },
    ];
    expect(validateObjectReferences(stack).map((f) => f.path)).toEqual([
      'objects[0].fields.zzz_probe.reference',
      'objects[0].actions[0].params[0].reference',
    ]);
  });
});

describe('validateObjectReferences — artifact packages[] as resolution context (#16611)', () => {
  /**
   * The shape `compile.ts`'s per-package leg hands the rules (ADR-0130 D4): ONE
   * package's collections at the top level, and the whole artifact's
   * `packages[]` beside them as context. Modelled on
   * `examples/app-multi-package`, whose `orders` package reads `crm_account`
   * out of its `core` sibling.
   */
  const ORDERS_BODY = {
    id: 'com.example.multi.orders',
    objects: [
      {
        name: 'crm_order',
        fields: {
          number: { type: 'text' },
          account: { type: 'lookup', reference: 'crm_account' },
        },
      },
    ],
  };
  const CORE_BODY = {
    id: 'com.example.multi.core',
    objects: [{ name: 'crm_account', fields: { name: { type: 'text' } } }],
  };
  const perPackageStack = (body: Record<string, unknown>, packages: unknown) => ({
    ...body,
    manifest: body,
    packages,
  });

  it('CONTROL — the same package judged ALONE still errors, so the context is what does the work', () => {
    // Without this leg "green" is indistinguishable from the rung having been
    // switched off: this is the exact finding that reds `Build Core` on
    // `examples/app-multi-package` when the ladder lands by itself.
    const findings = validateObjectReferences(perPackageStack(ORDERS_BODY, undefined));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
    expect(findings[0].path).toBe('objects[0].fields.account.reference');
    expect(findings[0].message).toContain('lookup target "crm_account"');
  });

  it('the lone package s refusal names the one-artifact route, and says `dependencies` is not it', () => {
    // The subjects only, not the sentence: the route that builds, and the
    // declaration an author reaches for first, which a build does not read.
    const declared = { ...ORDERS_BODY, dependencies: { 'com.example.multi.core': '*' } };
    for (const body of [ORDERS_BODY, declared]) {
      const [f, ...rest] = validateObjectReferences(perPackageStack(body, undefined));
      expect(rest).toEqual([]);
      expect(f).toMatchObject({ severity: 'error', rule: OBJECT_REFERENCE_UNKNOWN });
      expect(f!.hint).toContain("composeStacks(stacks, { manifest: 'preserve' })");
      expect(f!.hint).toContain('`dependencies`');
    }
  });

  it('CONTROL — the route is named on a build only, and only at the relationship site', () => {
    const scope = { packageId: 'com.example.multi.orders', dependencies: [] };
    const alone = perPackageStack(ORDERS_BODY, undefined);
    // A stated closure keeps the closure prescription; the whole served collection keeps the generic line.
    for (const options of [{ packageScope: scope }, { wholeCollection: true }]) {
      const [f] = validateObjectReferences(alone, options);
      expect(f).toMatchObject({ severity: 'error', path: 'objects[0].fields.account.reference' });
      expect(f!.hint).not.toContain('composeStacks');
    }
    // A platform-shaped miss keeps its own advisory hint.
    const shaped = { ...ORDERS_BODY, objects: [{ name: 'crm_order', fields: { p: { type: 'lookup', reference: 'sys_approval_process' } } }] };
    const [w] = validateObjectReferences(perPackageStack(shaped, undefined));
    expect(w).toMatchObject({ severity: 'warning' });
    expect(w!.hint).not.toContain('composeStacks');
    // Another site of the same build keeps the generic line.
    const seeded = { ...CORE_BODY, data: [{ object: 'crm_order', records: [] }] };
    const [s] = validateObjectReferences(perPackageStack(seeded, undefined));
    expect(s).toMatchObject({ severity: 'error', rule: OBJECT_REFERENCE_UNKNOWN });
    expect(s!.hint).not.toContain('composeStacks');
  });

  it('resolves a lookup into an object a SIBLING package of the same artifact provides', () => {
    const artifact = [{ manifest: ORDERS_BODY }, { manifest: CORE_BODY }];
    expect(validateObjectReferences(perPackageStack(ORDERS_BODY, artifact))).toEqual([]);
    // …and the sibling, judged from its own side, is unaffected.
    expect(validateObjectReferences(perPackageStack(CORE_BODY, artifact))).toEqual([]);
  });

  it('NON-DEGENERACY — a name NO package in the artifact provides still errors', () => {
    // The whole distinction between the ruled fix and "skip the field site per
    // package": the site is still judged, against a wider set. `crm_contract`
    // is the card's cross-REPO spelling — no entry here ships it.
    const dangling = {
      ...ORDERS_BODY,
      objects: [
        { name: 'crm_order', fields: { contract: { type: 'lookup', reference: 'crm_contract' } } },
      ],
    };
    const findings = validateObjectReferences(
      perPackageStack(dangling, [{ manifest: dangling }, { manifest: CORE_BODY }]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
    expect(findings[0].path).toBe('objects[0].fields.contract.reference');
    // The resolution set is what the ARTIFACT provides, not only this package's
    // own objects — that is the set the author actually has to choose from.
    // [#22161] The verdict's "Did you mean" reads it (a near miss of the
    // sibling's object below); the `fix:` line no longer echoes the list.
    expect(findings[0].hint).not.toContain('Defined objects');
    const near = {
      ...ORDERS_BODY,
      objects: [{ name: 'crm_order', fields: { account: { type: 'lookup', reference: 'crm_acount' } } }],
    };
    const [miss] = validateObjectReferences(perPackageStack(near, [{ manifest: near }, { manifest: CORE_BODY }]));
    expect(miss?.message).toContain('Did you mean "crm_account"?');
  });

  it('carries the context to every site on the rule, not only the field one', () => {
    const withNav = {
      ...ORDERS_BODY,
      navigation: [{ name: 'accounts', objectName: 'crm_account', requiresObject: 'crm_account' }],
      actions: [{ name: 'link', params: [{ name: 'a', type: 'lookup', reference: 'crm_account' }] }],
    };
    expect(
      validateObjectReferences(
        perPackageStack(withNav, [{ manifest: withNav }, { manifest: CORE_BODY }]),
      ),
    ).toEqual([]);
  });

  it('reads only names a package REALLY declares — an entry with no body contributes none', () => {
    // A future `{ ref, integrity }` external segment carries no manifest
    // content (ADR-0130 D4). Inventing a name for such an entry would silence
    // the ladder, which is the one mistake this context must not make.
    const findings = validateObjectReferences(
      perPackageStack(ORDERS_BODY, [{ ref: 'sha256-x' }, { manifest: { id: 'com.example.x' } }, 'not-an-entry']),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('objects[0].fields.account.reference');
  });

  it('CONTROL — `packages: undefined` (absent) stays silent — the only value this reader treats as absent', () => {
    const findings = validateObjectReferences(perPackageStack(ORDERS_BODY, undefined));
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.account.reference']);
  });

  // [#20206, ruling A on #15293 `5634034754`] Was "ignores a `packages` value
  // that is not a list of entries" — `null`, `42` and `'core'` used to fall
  // through `recordsOf` to `[]` and be silently treated as "no packages",
  // exactly the fall-through the ruling closes: PRESENT but not an array is
  // malformed, not absent, and every reader refuses it. `null` joins this set
  // in rework round 1 (ruling A on #19926, `5805260775`): it is present, not
  // absent, so it is no longer a control. `{}` and a keyed object join in
  // rework round 2, so this validator pins the same shape classes `packagesOf`
  // and the other two validators do.
  it('refuses a PRESENT non-array `packages` instead of silently ignoring it', () => {
    for (const packages of [null, 42, 'core', {}, { a: { manifest: {} } }]) {
      expect(() => validateObjectReferences(perPackageStack(ORDERS_BODY, packages))).toThrow(
        expect.objectContaining({ code: 'INVALID_ARTIFACT_PACKAGES', status: 422 }),
      );
    }
  });
});

describe('validateObjectReferences — dashboard global filters', () => {
  // The other HotCRM `object: 'user'` instance.
  it('errors on optionsFrom.object naming a nonexistent object', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      dashboards: [
        {
          name: 'sales_overview',
          globalFilters: [
            { name: 'owner', optionsFrom: { object: 'user', valueField: 'id', labelField: 'name' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('dashboards[0].globalFilters[0].optionsFrom.object');
  });

  it('accepts optionsFrom.object naming an own object', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      dashboards: [
        { name: 'd', globalFilters: [{ name: 'acct', optionsFrom: { object: 'crm_account' } }] },
      ],
    });
    expect(findings).toEqual([]);
  });
});

describe('validateObjectReferences — ADR-0021 dataset base object (#14105)', () => {
  // The measured row 6: `object: 'duly_tsk'` where the object is `duly_task`.
  // On published 17.2.0 this exited 0 with "Validation passed", and `build`
  // wrote the dangling dataset into `dist/objectstack.json`.
  it('errors on a dataset over an object that does not exist', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      datasets: [
        {
          name: 'lead_metrics',
          object: 'crm_led',
          dimensions: [{ name: 'status', field: 'status' }],
          measures: [{ name: 'n', aggregate: 'count' }],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
    expect(findings[0].path).toBe('datasets[0].object');
    expect(findings[0].where).toBe('dataset "lead_metrics"');
    expect(findings[0].message).toContain('Did you mean "crm_lead"?');
  });

  it('accepts a dataset over an own object', () => {
    expect(
      validateObjectReferences({
        ...baseStack(),
        datasets: [{ name: 'lead_metrics', object: 'crm_lead', dimensions: [], measures: [] }],
      }),
    ).toEqual([]);
  });

  it('accepts the platform datasets this stack cannot see (rung ③)', () => {
    // `system.datasets.ts` ships five of these. A local "not in this stack ⇒
    // error" check would have reported every one; the curated registry is the
    // whole reason this site lives on this rule.
    expect(
      validateObjectReferences({
        ...baseStack(),
        datasets: [
          { name: 'sys_user_metrics', object: 'sys_user', dimensions: [], measures: [] },
          { name: 'sys_organization_metrics', object: 'sys_organization', dimensions: [], measures: [] },
          { name: 'sys_session_metrics', object: 'sys_session', dimensions: [], measures: [] },
          { name: 'sys_audit_log_metrics', object: 'sys_audit_log', dimensions: [], measures: [] },
          {
            name: 'sys_package_installation_metrics',
            object: 'sys_package_installation',
            dimensions: [],
            measures: [],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('warns rather than errors on a platform-shaped base object nothing registers', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      datasets: [{ name: 'm', object: 'sys_approval_process', dimensions: [], measures: [] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNREGISTERED_PLATFORM);
  });
});

describe('[#35143] validateObjectReferences — the object a seed, a flow node or an action is bound to', () => {
  const flow = (nodes: Record<string, unknown>[]) => ({
    name: 'crm_flow',
    label: 'F',
    type: 'autolaunched',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes],
    edges: [],
  });

  it('errors on a seed dataset over an object that does not exist, and warns on a platform-shaped one', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      data: [
        { object: 'crm_led', externalId: 'name', records: [] },
        { object: 'sys_nothing_here', externalId: 'name', records: [] },
        { object: 'crm_lead', externalId: 'name', records: [] },
        { object: 'sys_user', externalId: 'name', records: [] },
      ],
    });
    expect(findings.map((f) => [f.severity, f.rule, f.path])).toEqual([
      ['error', OBJECT_REFERENCE_UNKNOWN, 'data[0].object'],
      ['warning', OBJECT_REFERENCE_UNREGISTERED_PLATFORM, 'data[1].object'],
    ]);
    expect(findings[0].message).toContain('Did you mean "crm_lead"?');
  });

  const crudFlowStack = () => ({
    ...baseStack(),
    flows: [
      flow([
        { id: 'g', type: 'get_record', label: 'Get', config: { objectName: 'crm_lead' } },
        { id: 'c', type: 'create_record', label: 'Make', config: { objectName: 'crm_nope', fields: {} } },
        { id: 'u', type: 'update_record', label: 'Upd', config: { objectName: 'crm_acount', fields: {} } },
        { id: 'd', type: 'delete_record', label: 'Del', config: { objectName: 'crm_gone' } },
        { id: 's', type: 'screen', label: 'Form', config: { objectName: 'crm_form_obj' } },
        { id: 't', type: 'create_record', label: 'Tpl', config: { objectName: '{target}' } },
        {
          id: 'loop',
          type: 'loop',
          label: 'Loop',
          config: { collection: 'xs', body: { nodes: [{ id: 'n', type: 'get_record', label: 'Inner', config: { objectName: 'crm_inner' } }] } },
        },
      ]),
    ],
  });
  const CRUD_MISS_PATHS = [
    'flows[0].nodes[2].config.objectName',
    'flows[0].nodes[3].config.objectName',
    'flows[0].nodes[4].config.objectName',
    'flows[0].nodes[5].config.objectName',
    'flows[0].nodes[7].config.body.nodes[0].config.objectName',
  ];

  it('advises (not refuses) on the CLI a flow CRUD or object-form screen node bound to a name the stack does not define', () => {
    // No closure and no whole collection: a dependency package the build cannot
    // see may define the name, so the trigger rule's split applies (#24669).
    const findings = validateObjectReferences(crudFlowStack());
    expect(findings.map((f) => [f.severity, f.rule])).toEqual(CRUD_MISS_PATHS.map(() => ['warning', OBJECT_REFERENCE_UNKNOWN]));
    expect(findings.map((f) => f.path)).toEqual(CRUD_MISS_PATHS);
    expect(findings[1].message).toContain('Did you mean "crm_account"?');
    expect(findings[0].hint).toContain('`dependencies`');
  });

  it('refuses the same nodes against the whole served collection, and under a closure', () => {
    for (const options of [
      { wholeCollection: true },
      { packageScope: { packageId: 'com.acme.crm', dependencies: [] } },
    ]) {
      const findings = validateObjectReferences(crudFlowStack(), options);
      expect(findings.map((f) => [f.severity, f.path])).toEqual(CRUD_MISS_PATHS.map((p) => ['error', p]));
    }
  });

  it('CLI: a stack that declares a dependency it does not carry builds, with the flow node advised and nothing refused', () => {
    // The dependency's object is not in the stack: `os validate` / `build` /
    // `lint` cannot see it, so the step bound to it must not fail the build.
    const stack = {
      ...baseStack(),
      manifest: { id: 'com.acme.ext', name: 'ext', version: '1.0.0', type: 'app', dependencies: { 'com.acme.billing': '^1.0.0' } },
      flows: [flow([{ id: 'c', type: 'create_record', label: 'Bill', config: { objectName: 'billing_invoice', fields: {} } }])],
    };
    for (const command of ['validate', 'build', 'lint'] as const) {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: stack as never }));
      expect(errors.filter((f) => f.rule === OBJECT_REFERENCE_UNKNOWN), command).toEqual([]);
      expect(advisories.filter((f) => f.rule === OBJECT_REFERENCE_UNKNOWN).map((f) => f.path), command)
        .toEqual(['flows[0].nodes[1].config.objectName']);
    }
  });

  it('leaves the start node to the trigger rule', () => {
    expect(
      validateObjectReferences({
        ...baseStack(),
        flows: [{ name: 'f', nodes: [{ id: 'start', type: 'start', config: { objectName: 'crm_nope' } }], edges: [] }],
      }),
    ).toEqual([]);
  });

  it('errors on a standalone action bound to an object that does not exist; an embedded one is not read', () => {
    const findings = validateObjectReferences({
      objects: [
        ...baseStack().objects,
        { name: 'crm_note', fields: { name: { type: 'text' } }, actions: [{ name: 'inline', objectName: 'crm_wrong' }] },
      ],
      actions: [
        { name: 'go', label: 'Go', objectName: 'crm_lead' },
        { name: 'bad', label: 'Bad', objectName: 'crm_laed' },
        { name: 'headless', label: 'H' },
      ],
    });
    expect(findings.map((f) => [f.rule, f.path, f.where])).toEqual([
      [OBJECT_REFERENCE_UNKNOWN, 'actions[1].objectName', 'action "bad"'],
    ]);
  });

  it("[#37838 N5] an action that writes the object-less key out is refused, and the fix is to leave `objectName` out", () => {
    const judge = (objectName: string, objects = baseStack().objects) =>
      validateObjectReferences({ objects, actions: [{ name: 'go', label: 'Go', objectName }] });
    const written = judge('global');
    expect(written.map((f) => [f.severity, f.rule, f.path])).toEqual([
      ['error', OBJECT_REFERENCE_UNKNOWN, 'actions[0].objectName'],
    ]);
    expect(written[0].hint.startsWith('Remove `objectName`')).toBe(true);
    // Any other miss keeps the generic fix, and a stack that really owns an
    // object of that name binds to it.
    expect(judge('crm_laed')[0].hint.startsWith('Remove `objectName`')).toBe(false);
    expect(judge('global', [...baseStack().objects, { name: 'global', fields: { name: { type: 'text' } } }])).toEqual([]);
  });

  describe('at the runtime publish doors', () => {
    const objects = baseStack().objects.map((o) => ({ ...o, sharingModel: 'private' }));
    const objectRefErrors = (r: { errors: Array<{ rule: string; path: string }> }) =>
      r.errors.filter((e) => e.rule === OBJECT_REFERENCE_UNKNOWN).map((e) => e.path);

    it('a `seed` write does not run the ladder: the save door owns a seed over an unknown object (#34864)', () => {
      // The save door refuses it with the draft and publish-promotion carve-outs
      // a snapshot of served objects cannot see, so the member stays off `seed`.
      const result = runRuntimeAuthoringRules({
        type: 'seed',
        item: { object: 'crm_led', externalId: 'name', records: [{ name: 'a' }] },
        context: { objects },
      });
      expect(objectRefErrors(result)).toEqual([]);
      expect(result.rulesRun).not.toContain('validateReferenceIntegrity');
    });

    it('an `action` write bound to an object the deployment does not serve is refused; bound to a served one it passes', () => {
      const write = (objectName: string) =>
        runRuntimeAuthoringRules({
          type: 'action',
          item: { name: 'go', label: 'Go', objectName, type: 'script', locations: ['record_page'], body: { language: 'js', source: 'return 1;' } },
          context: { objects },
        });
      expect(objectRefErrors(write('crm_laed'))).toEqual(['actions[0].objectName']);
      expect(objectRefErrors(write('global'))).toEqual(['actions[0].objectName']);
      expect(write('crm_lead').errors).toEqual([]);
    });

    it('an empty object set with no closure is no universe, so no verdict; under a closure it is one (#24668, #24563)', () => {
      const write = (packageScope?: { packageId: string; dependencies: string[] }) =>
        runRuntimeAuthoringRules({
          type: 'action',
          item: { name: 'go', label: 'Go', objectName: 'crm_lead', type: 'script', locations: ['record_page'], body: { language: 'js', source: 'return 1;' } },
          context: { objects: [] },
          ...(packageScope ? { packageScope } : {}),
        });
      expect(objectRefErrors(write())).toEqual([]);
      expect(objectRefErrors(write({ packageId: 'com.acme.ext', dependencies: [] }))).toEqual(['actions[0].objectName']);
    });

    it('an `action` saved into a package is judged against its closure: another package\'s object resolves only once declared', () => {
      // `crm_lead` is owned by `com.acme.crm`; the action is saved into `com.acme.ext`.
      const owned = objects.map((o) => ({ ...o, _packageId: 'com.acme.crm' }));
      const write = (dependencies: string[]) =>
        runRuntimeAuthoringRules({
          type: 'action',
          item: { name: 'go', label: 'Go', objectName: 'crm_lead', type: 'script', locations: ['record_page'], body: { language: 'js', source: 'return 1;' } },
          context: { objects: owned },
          packageScope: { packageId: 'com.acme.ext', dependencies },
        });
      const refused = write([]).errors.filter((e) => e.rule === OBJECT_REFERENCE_UNKNOWN);
      expect(refused.map((e) => [e.path, e.severity])).toEqual([['actions[0].objectName', 'error']]);
      expect(refused[0].hint).toContain('com.acme.ext');
      expect(write(['com.acme.crm']).errors).toEqual([]);
    });

    it('a `flow` write whose create_record node names an object the deployment does not serve is refused', () => {
      const write = (objectName: string) =>
        runRuntimeAuthoringRules({
          type: 'flow',
          item: flow([{ id: 'c', type: 'create_record', label: 'Make', config: { objectName, fields: { name: 'x' } } }]),
          context: { objects },
        });
      expect(objectRefErrors(write('crm_nope'))).toEqual(['flows[0].nodes[1].config.objectName']);
      expect(objectRefErrors(write('crm_lead'))).toEqual([]);
    });
  });

  it('resolves an object the stack extends at the three bindings', () => {
    expect(
      validateObjectReferences({
        ...baseStack(),
        objectExtensions: [{ extend: 'hr_employee', fields: {} }],
        data: [{ object: 'hr_employee', externalId: 'name', records: [] }],
        actions: [{ name: 'go', label: 'Go', objectName: 'hr_employee' }],
        flows: [flow([{ id: 'c', type: 'create_record', label: 'C', config: { objectName: 'hr_employee', fields: {} } }])],
      }),
    ).toEqual([]);
  });
});

describe('validateObjectReferences — `recordLink.object` of an action answer (#46181)', () => {
  const link = (object: string) => ({ object, recordId: 'id' });
  const bills = (object: string) => ({
    path: 'bills',
    format: 'table',
    columns: [{ path: 'supplier' }, { path: 'number', recordLink: link(object) }],
  });

  it('errors on an unknown object, on a field and on a table column, in both blocks', () => {
    const fields = [{ path: 'number', format: 'text', recordLink: link('crm_bil') }, bills('crm_bil')];
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [{ name: 'bill', resultDialog: { fields }, preflight: { fields } }],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [OBJECT_REFERENCE_UNKNOWN, 'error', 'actions[0].resultDialog.fields[0].recordLink.object'],
      [OBJECT_REFERENCE_UNKNOWN, 'error', 'actions[0].resultDialog.fields[1].columns[1].recordLink.object'],
      [OBJECT_REFERENCE_UNKNOWN, 'error', 'actions[0].preflight.fields[0].recordLink.object'],
      [OBJECT_REFERENCE_UNKNOWN, 'error', 'actions[0].preflight.fields[1].columns[1].recordLink.object'],
    ]);
    expect(findings[1].where).toBe('action "bill" · resultDialog field "bills" · column "number"');
  });

  it('checks an action written on an object', () => {
    const stack = baseStack();
    (stack.objects[0] as Record<string, unknown>).actions = [{ name: 'bill', resultDialog: { fields: [bills('crm_bil')] } }];
    expect(validateObjectReferences(stack).map((f) => f.path)).toEqual([
      'objects[0].actions[0].resultDialog.fields[0].columns[1].recordLink.object',
    ]);
  });

  it('resolves an own object, a platform object and an object the stack extends', () => {
    expect(validateObjectReferences({
      ...baseStack(),
      objectExtensions: [{ extend: 'hr_employee', fields: {} }],
      actions: [{ name: 'bill', resultDialog: { fields: ['crm_lead', 'sys_user', 'hr_employee'].map(bills) } }],
    })).toEqual([]);
  });

  it('warns on a platform-prefixed name no package registers', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [{ name: 'bill', resultDialog: { fields: [bills('sys_nothing_here')] } }],
    });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[OBJECT_REFERENCE_UNREGISTERED_PLATFORM, 'warning']]);
  });
});

describe('validateObjectReferences — the severity ladder', () => {
  // The `sys_approval_process` case: platform-shaped but registered by nothing.
  // ADR-0019 removed the process object when approval became a flow node.
  it('warns (not errors) on a platform-prefixed name no package registers', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      apps: [
        {
          name: 'crm',
          navigation: [
            { id: 'nav_approvals', type: 'object', label: 'Approvals', objectName: 'sys_approval_process', requiresObject: 'sys_approval_process' },
          ],
        },
      ],
    });
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(f.severity).toBe('warning');
      expect(f.rule).toBe(OBJECT_REFERENCE_UNREGISTERED_PLATFORM);
    }
    // Both the gate and the (gate-exempted) target are reported.
    expect(findings.map((f) => f.path)).toEqual([
      'apps[0].navigation[0].requiresObject',
      'apps[0].navigation[0].objectName',
    ]);
    expect(findings[0].hint).toContain('sys_approval_request');
  });

  it('accepts a requiresObject naming a real plugin object', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      apps: [
        {
          name: 'crm',
          navigation: [
            { id: 'nav_approvals', type: 'object', label: 'Approvals', objectName: 'sys_approval_request', requiresObject: 'sys_approval_request' },
          ],
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('accepts a cloud-only object name', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      apps: [
        {
          name: 'admin',
          navigation: [
            { id: 'nav_apps', type: 'object', label: 'Apps', objectName: 'sys_app', requiresObject: 'sys_app' },
          ],
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  // The built-in tasks and notes (`@objectstack/platform-objects`): an app in
  // any package puts both in its menu, declaring neither, and validate passes.
  //
  // The entry spells `requiresObject` beside `objectName`: `defineStack`
  // refuses a `type: 'object'` entry naming an object the stack does not
  // declare unless it does (the cross-reference check), and this rule then
  // judges the gate against the platform registry — rung ③, so the app needs
  // no `packages[]` context for them. Without the gate this rule never reads a
  // bare `objectName`, so an assertion over that shape would pass vacuously.
  it('accepts gated navigation entries naming the built-in sys_task and sys_note from an app that declares neither', () => {
    const navigation = [
      { id: 'nav_tasks', type: 'object', label: 'Tasks', objectName: 'sys_task', requiresObject: 'sys_task' },
      { id: 'nav_notes', type: 'object', label: 'Notes', objectName: 'sys_note', requiresObject: 'sys_note' },
    ];
    expect(() =>
      defineStack({
        manifest: { id: 'com.example.starter', name: 'starter', version: '0.1.0', type: 'app' },
        objects: [{ name: 'starter_company', label: 'Company', fields: { name: { type: 'text', label: 'Name' } } }],
        apps: [{ name: 'starter', label: 'Starter', navigation }],
      } as Parameters<typeof defineStack>[0]),
    ).not.toThrow();

    const findings = validateObjectReferences({ ...baseStack(), apps: [{ name: 'starter', navigation }] });
    expect(findings).toEqual([]);
  });

  it('walks area navigation and nested children', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      apps: [
        {
          name: 'crm',
          areas: [
            {
              id: 'area_sales',
              label: 'Sales',
              navigation: [
                {
                  id: 'nav_group',
                  type: 'group',
                  label: 'Group',
                  children: [{ id: 'nav_x', type: 'object', label: 'X', requiresObject: 'nope_object' }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('apps[0].areas[0].navigation[0].children[0].requiresObject');
  });
});

describe('validateObjectReferences — exemptions (false-positive floor)', () => {
  it('skips interpolated targets', () => {
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [
        { name: 'a', params: [{ name: 'p', reference: '${objectName}' }] },
        { name: 'b', params: [{ name: 'p', reference: '{current_object}' }] },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('is silent on a clean stack', () => {
    expect(validateObjectReferences(baseStack())).toEqual([]);
  });

  it('tolerates a non-object / empty input', () => {
    expect(validateObjectReferences({} as Record<string, unknown>)).toEqual([]);
    expect(validateObjectReferences(null as unknown as Record<string, unknown>)).toEqual([]);
  });

  it('accepts the map-shaped (normalized) stack form', () => {
    const findings = validateObjectReferences({
      objects: { crm_lead: { fields: {} } },
      actions: { link: { params: [{ name: 'p', reference: 'crm_lead' }] } },
    });
    expect(findings).toEqual([]);
  });
});

/**
 * [#18550] Both of this rule's carrier reads must refuse a `reference` they
 * cannot read, rather than saying nothing about it.
 *
 * Two of the measured residue sites of ruling letter E item 2 on #18095. Both
 * read `strName(field.reference)` / `strName(param.reference)`, and `check`
 * returns early on `undefined` — so the declaration that most needs a
 * resolvable target reported NOTHING: not this rule's unknown-object error
 * (there is no name to resolve), and not `relationship/missing-reference`
 * either (the target is not missing). Refused where it was written by
 * `ObjectSchema.safeParse`, read as absent where it was consumed, reported
 * nowhere.
 *
 * Absence keeps its answer, and that answer is deliberately silence HERE: an
 * absent target is `field/relationship-without-reference`'s subject (it names
 * the field and prescribes the key), not this rule's.
 */
describe('validateObjectReferences — an unreadable `reference` carrier is refused (#18550)', () => {
  const fieldCarrier = (carrier: Record<string, unknown>) => ({
    ...baseStack(),
    objects: [
      ...baseStack().objects,
      { name: 'crm_contact', fields: { name: { type: 'text' }, account: { type: 'lookup', ...carrier } } },
    ],
  });
  const paramCarrier = (carrier: Record<string, unknown>) => ({
    ...baseStack(),
    actions: [{ name: 'mass_reassign', params: [{ name: 'owner', type: 'lookup', ...carrier }] }],
  });

  it('control: a READABLE field carrier resolving to a known object is silent', () => {
    expect(validateObjectReferences(fieldCarrier({ reference: 'crm_account' }))).toHaveLength(0);
  });

  it('control: a READABLE field carrier naming an UNKNOWN object still errors — the rule still works', () => {
    const findings = validateObjectReferences(fieldCarrier({ reference: 'zzz_nope' }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
  });

  it('an OBJECT-valued FIELD carrier REFUSES — ⛔ not silence, and ⛔ not "unknown object"', () => {
    const run = () => validateObjectReferences(fieldCarrier({ reference: { object: 'crm_account' } }));
    expect(run).toThrow(TypeError);
    // [#19289] The reader is now `referenceTargetOf` — see the field-target
    // site for why this rule asks the TARGET question, not the carrier one.
    expect(run).toThrow(/referenceTargetOf/);
    expect(run).toThrow(/`reference` is an object/);
    expect(run).toThrow(/FieldSchema declares it as an optional STRING/);
  });

  it('an OBJECT-valued ACTION-PARAM carrier refuses too, and the reader that could not read it is named', () => {
    // `ActionParamSchema.reference`'s own docblock: the key name "deliberately
    // mirrors `FieldSchema.reference` so the same spelling" carries the target
    // object's name. One contract, so one reader.
    const run = () => validateObjectReferences(paramCarrier({ reference: { object: 'sys_user' } }));
    expect(run).toThrow(TypeError);
    expect(run).toThrow(/validate-object-references action param target/);
    expect(run).toThrow(/`reference` is an object/);
  });

  it('control: a READABLE action-param carrier naming an unknown object still errors', () => {
    const findings = validateObjectReferences(paramCarrier({ reference: 'user' }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('actions[0].params[0].reference');
  });

  it.each([
    ['undefined (the key omitted)', {}],
    ['null (`StrictField` declares it nullable)', { reference: null }],
    ["'' (names no object)", { reference: '' }],
  ])('absence stays SILENT here and does not throw: %s', (_label, carrier) => {
    // ⛔ Deliberate silence, not an oversight: an absent relationship target is
    // reported by `field/relationship-without-reference`, which names the field
    // and prescribes the key. This rule only judges targets that ARE named.
    expect(validateObjectReferences(fieldCarrier(carrier))).toHaveLength(0);
    expect(validateObjectReferences(paramCarrier(carrier))).toHaveLength(0);
  });
});

/**
 * [#19289] The FIELD target comes from the type; the ACTION-PARAM target
 * cannot, and the two halves of this file's census verdict are deliberately
 * different.
 *
 * `RELATIONSHIP_TARGET_FIELD_TYPES` admits `user`, so the field site DOES ask
 * the target question about a `user` field — and answered it from the carrier,
 * which for that type is not the target (`IMPLICIT_REFERENCE_TARGETS`: a
 * CONSTANT OF THE TYPE, `packages/spec/src/data/field-value.zod.ts`). The
 * OUTPUT was already right, for the wrong reason: absence answered `undefined`
 * and `check` returns early, which is the same silence the resolved target
 * produces, since `sys_user` is admitted at rung ③
 * (`isPlatformProvidedObjectName`). The field site now reaches that silence by
 * the same route for both legal spellings.
 *
 * ⛔ The PARAM site stays on the carrier, and the last case here is why.
 * `ActionParamSchema.type` is OPTIONAL — a field-backed param inherits its
 * type at runtime — so the target question is unanswerable from a param alone,
 * and asking it discards every carrier whose param declares no type. Nothing
 * is owed there in the other direction either: a carrier-less `user` param
 * already produces no finding.
 *
 * ⛔ No new finding is introduced for any spelling — an assertion that one
 * appeared would be a regression, not a fix.
 */
describe('[#19289] validateObjectReferences — a `user` target comes from the TYPE', () => {
  const userField = (extra: Record<string, unknown>) => ({
    ...baseStack(),
    objects: [
      ...baseStack().objects,
      { name: 'crm_task', fields: { name: { type: 'text' }, assignee: { type: 'user', ...extra } } },
    ],
  });
  const userParam = (extra: Record<string, unknown>) => ({
    ...baseStack(),
    actions: [{ name: 'mass_reassign', params: [{ name: 'owner', type: 'user', ...extra }] }],
  });

  it('a `user` FIELD with no `reference` produces no finding — the target is a constant of the type', () => {
    expect(validateObjectReferences(userField({}))).toHaveLength(0);
  });

  it('a `user` field and the same field with `reference: "sys_user"` agree exactly', () => {
    expect(validateObjectReferences(userField({}))).toEqual(validateObjectReferences(userField({ reference: 'sys_user' })));
  });

  it('a `user` PARAM with no `reference` produces no finding either — `check` returns early on absence', () => {
    expect(validateObjectReferences(userParam({}))).toHaveLength(0);
  });

  it('⛔ REGRESSION GUARD: a param with NO `type` still has its carrier checked', () => {
    // The case that refused the param-site swap, kept here beside the verdict
    // it produced. `reference-integrity-suite.test.ts` carries the same shape
    // in its corpus (`{ name: 'owner', reference: 'user' }` — 'user' being the
    // classic miss for 'sys_user'); asking `referenceTargetOf` here answered
    // `undefined` for it and `object-reference-unknown` vanished from that
    // suite's findings altogether.
    const findings = validateObjectReferences({
      ...baseStack(),
      actions: [{ name: 'mass_reassign', params: [{ name: 'owner', reference: 'zzz_nope' }] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
  });

  it('control: the rule still REPORTS a real miss — a `lookup` naming an unknown object errors', () => {
    // Without this, "no findings" above reads equally well as a rule that
    // stopped judging fields altogether. [#24952] A `user` field can no longer
    // carry the miss: its target is the type's constant whatever the carrier
    // says (`FieldSchema` refuses a foreign name), so the same field leg is
    // proven on a `lookup`, and a foreign carrier on `user` resolves to
    // `sys_user` and draws nothing.
    const lookup = validateObjectReferences(userField({ type: 'lookup', reference: 'zzz_nope' }));
    expect(lookup).toHaveLength(1);
    expect(lookup[0].rule).toBe(OBJECT_REFERENCE_UNKNOWN);
    expect(validateObjectReferences(userField({ reference: 'zzz_nope' }))).toEqual([]);
  });
});

/**
 * [#20216] A view CONTAINER's own `object` — the key `getViewsByObject()`
 * indexes by. Modelled on an `os init -t app` project (namespace `my_app`),
 * where the object is `my_app_order_line` and the pre-fix `os generate view`
 * template wrote the bare short name.
 */
describe('[#20216] validateObjectReferences — view container `object`', () => {
  const appStack = (views: unknown, extra: Record<string, unknown> = {}) => ({
    manifest: { id: 'com.example.my_app', namespace: 'my_app' },
    objects: [
      { name: 'my_app_order', fields: { name: { type: 'text' } } },
      { name: 'my_app_order_line', fields: { name: { type: 'text' } } },
    ],
    views,
    ...extra,
  });
  const container = (object: string, name = 'order_line') => ({
    name,
    label: 'Order Line',
    object,
    list: { type: 'grid', columns: [{ field: 'name' }] },
  });

  it('refuses a container bound to the un-prefixed short name, and names the prefixed object', () => {
    const findings = validateObjectReferences(appStack([container('order_line')]));
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.rule).toBe(OBJECT_REFERENCE_UNKNOWN);
    expect(f.where).toBe('view "order_line"');
    expect(f.path).toBe('views[0].object');
    expect(f.message).toContain('view container object "order_line"');
    // The namespace prescription names the ONE spelling that resolves…
    expect(f.hint).toContain('manifest.namespace "my_app"');
    expect(f.hint).toContain('write "my_app_order_line", not "order_line"');
    // [#22161] …as the whole `fix:` line; what the miss costs is `os explain`.
    expect(f.hint).toBe(
      'Object names carry the package namespace prefix (manifest.namespace "my_app"): write ' +
        '"my_app_order_line", not "order_line".',
    );
    expect(explainRule(OBJECT_REFERENCE_UNKNOWN)!.paragraphs.join('\n')).toContain('getViewsByObject()');
  });

  it('CONTROL — the correctly prefixed container is clean', () => {
    expect(validateObjectReferences(appStack([container('my_app_order_line')]))).toEqual([]);
  });

  it('reads the map form of `views` too, locating the finding by position', () => {
    const findings = validateObjectReferences(
      appStack({ order_line: { object: 'order_line', list: { type: 'grid', columns: ['name'] } } }),
    );
    expect(findings.map((f) => [f.path, f.where, f.rule])).toEqual([
      ['views[0].object', 'view "order_line"', OBJECT_REFERENCE_UNKNOWN],
    ]);
  });

  it('a miss that is NOT a missing prefix is refused without the namespace prescription', () => {
    const findings = validateObjectReferences(appStack([container('invoice')]));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('views[0].object');
    // `my_app_invoice` is not declared, so prefixing is not the fix and is not offered.
    expect(findings[0].hint).not.toContain('namespace prefix');
    expect(findings[0].hint).toContain('Point it at one of this stack\'s objects');
  });

  it('passes a container over an object a `packages[]` sibling provides (rung ①, artifact scope)', () => {
    const CORE_BODY = { id: 'com.example.core', objects: [{ name: 'crm_account', fields: {} }] };
    const UI_BODY = { id: 'com.example.ui', namespace: 'crm', views: [container('crm_account', 'crm_account')] };
    const perPackage = { ...UI_BODY, manifest: UI_BODY, packages: [{ manifest: UI_BODY }, { manifest: CORE_BODY }] };
    expect(validateObjectReferences(perPackage)).toEqual([]);
    // Control: the same package judged ALONE refuses it — the context is what resolves it.
    const alone = validateObjectReferences({ ...UI_BODY, manifest: UI_BODY });
    expect(alone.map((f) => [f.path, f.severity])).toEqual([['views[0].object', 'error']]);
  });

  it('keeps the platform ladder: a known platform object passes, an unregistered platform name advises', () => {
    expect(validateObjectReferences(appStack([container('sys_user', 'sys_user')]))).toEqual([]);
    const findings = validateObjectReferences(appStack([container('sys_approval_process', 'approvals')]));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(OBJECT_REFERENCE_UNREGISTERED_PLATFORM);
    expect(findings[0].path).toBe('views[0].object');
  });

  it('stays silent on a stack with no views, and on a container that carries no `object`', () => {
    expect(validateObjectReferences(appStack(undefined))).toEqual([]);
    expect(validateObjectReferences(appStack([]))).toEqual([]);
    // No top-level `object`: the binding falls back to `list.data.object` /
    // `name`, a different reference this leg does not own.
    const unbound = { list: { type: 'grid', data: { provider: 'object', object: 'order_line' }, columns: ['name'] } };
    expect(validateObjectReferences(appStack([unbound]))).toEqual([]);
  });
});

/**
 * [#20216] The same finding through the ONE rule table all three commands run
 * (`runAuthoringRules`), at the gating tier — so `os validate`, `os build` and
 * `os lint` exit 1 on it exactly as they do on the sibling relationship-target
 * leg, rather than the rule merely existing.
 */
describe('[#20216] a dangling view container `object` gates every CLI command', () => {
  const stack = (object: string) => ({
    manifest: { id: 'com.example.my_app', namespace: 'my_app' },
    objects: [{ name: 'my_app_order_line', fields: { name: { type: 'text' } } }],
    views: [{ name: 'order_line', object, list: { type: 'grid', columns: [{ field: 'name' }] } }],
  });
  const hits = (command: 'validate' | 'build' | 'lint', object: string) =>
    splitBySeverity(runAuthoringRules(command, { normalized: stack(object) as never }))
      .errors.filter((f) => f.rule === OBJECT_REFERENCE_UNKNOWN)
      .map((f) => f.path);

  for (const command of ['validate', 'build', 'lint'] as const) {
    it(`\`${command}\` refuses the un-prefixed binding and passes the prefixed one`, () => {
      expect(hits(command, 'order_line')).toEqual(['views[0].object']);
      expect(hits(command, 'my_app_order_line')).toEqual([]);
    });
  }
});

describe('[#22161] one-line verdicts — object-reference-unregistered-platform', () => {
  /** Every site the rule resolves, each naming the same platform-shaped miss. */
  const everySite = (name: string) => ({
    objects: [
      {
        name: 'crm_lead',
        fields: {
          approval: { type: 'lookup', reference: name },
          parent_approval: { type: 'master_detail', reference: name },
        },
        actions: [{ name: 'route', params: [{ name: 'target', type: 'lookup', reference: name }] }],
      },
    ],
    views: [{ object: name, list: { type: 'grid', columns: ['name'] } }],
    actions: [{ name: 'mass_route', params: [{ name: 'p', field: 'status', objectOverride: name }] }],
    dashboards: [{ name: 'd', globalFilters: [{ name: 'f', optionsFrom: { object: name } }] }],
    datasets: [{ name: 'm', object: name, dimensions: [], measures: [] }],
    apps: [{ name: 'a', navigation: [{ id: 'n', type: 'object', objectName: name, requiresObject: name }] }],
  });

  it('reads as one sentence, with the nearest platform name when one is close', () => {
    const findings = validateObjectReferencesUnrecorded({
      ...baseStack(),
      datasets: [{ name: 'm', object: 'sys_approval_process', dimensions: [], measures: [] }],
    });
    expect(findings.map((f) => f.message)).toEqual([
      'dataset base object "sys_approval_process" has a platform prefix, but no known package registers it '
        + 'and this stack does not define it, so it likely resolves to nothing. Did you mean "sys_app"?',
    ]);
  });

  it('`os explain` carries what the verdict no longer says', () => {
    const entry = explainRule(OBJECT_REFERENCE_UNREGISTERED_PLATFORM);
    expect(entry, 'no `os explain object-reference-unregistered-platform` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    for (const fact of [
      '`PLATFORM_PROVIDED_OBJECT_NAMES`',
      'official plugins and cloud runtime',
      '`packages[]`, ADR-0130 D4',
      '`object-reference-unknown`, an error',
      'third-party package still might',
      'fails silently',
      '`sys_approval_process`',
      'ADR-0019',
      'Interpolated names',
    ]) {
      expect(text, `explanation names ${fact}`).toContain(fact);
    }
    // The prefixes it names are the ones the ladder reads.
    expect(text).toContain(PLATFORM_OBJECT_PREFIXES.map((p) => `\`${p}\``).join(', '));
  });

  it('every verdict the cases in this file fired is one line of at most 200 characters', () => {
    validateObjectReferences(everySite('sys_approval_process'));
    const converted = fired.filter((f) => f.rule === OBJECT_REFERENCE_UNREGISTERED_PLATFORM);
    // The coverage control first: every site fired (the case just above, run
    // through the recorder like every case in this file).
    for (const subject of [
      'lookup target',
      'master_detail target',
      'view container object',
      'record-picker target',
      'field-backed param object',
      'filter options source',
      'dataset base object',
      'capability gate object',
      'navigation target',
    ]) {
      expect(converted.some((f) => f.message.startsWith(`${subject} "`)), subject).toBe(true);
    }
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });
});

// [#27827] Under a stated package closure (the runtime save door's
// `packageScope`), the rung-② fix line is the closure prescription the flow and
// view doors print — declare the dependency (ADR-0141 D1). Recorded like every
// case here, so the one-line cases below read it too.
describe('[#27827] the object-reference-unknown fix line under a package closure', () => {
  const SCOPE = { packageId: 'com.acme.crm', dependencies: ['com.acme.core'] };
  const withDataset = (object: string) => ({
    ...baseStack(),
    datasets: [{ name: 'm', object, dimensions: [], measures: [] }],
  });

  it('names the manifest `dependencies` declaration when a closure is stated', () => {
    const [f, ...rest] = validateObjectReferences(withDataset('other_cube'), { packageScope: SCOPE });
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ severity: 'error', rule: OBJECT_REFERENCE_UNKNOWN, path: 'datasets[0].object' });
    expect(f!.hint).toBe(
      'Declare a dependency on the package that defines "other_cube" in the `dependencies` of ' +
        '"com.acme.crm"\'s manifest, or point it at an object inside that closure',
    );
  });

  it('keeps today s hint, and the same verdict, when no closure is stated', () => {
    const [cli] = validateObjectReferences(withDataset('other_cube'));
    const [scoped] = validateObjectReferences(withDataset('other_cube'), { packageScope: SCOPE });
    expect(cli!.hint.startsWith('Point it at one of this stack\'s objects')).toBe(true);
    expect({ ...cli, hint: '' }).toEqual({ ...scoped, hint: '' });
  });

  it('a site s own sharper remedy still wins under a closure, and the platform rung is untouched', () => {
    const ns = validateObjectReferences(
      {
        manifest: { id: 'com.example.my_app', namespace: 'my_app' },
        objects: [{ name: 'my_app_order_line', fields: { name: { type: 'text' } } }],
        views: [{ name: 'order_line', object: 'order_line', list: { type: 'grid', columns: ['name'] } }],
      },
      { packageScope: SCOPE },
    );
    expect(ns.map((f) => f.hint.startsWith('Object names carry the package namespace prefix'))).toEqual([true]);
    const platform = validateObjectReferences(withDataset('sys_approval_process'), { packageScope: SCOPE });
    expect(platform.map((f) => f.rule)).toEqual([OBJECT_REFERENCE_UNREGISTERED_PLATFORM]);
    expect(platform[0]!.hint).not.toContain('dependencies');
  });
});

// [#22161] Slice 12: the `fix:` line, both ids. One remedy line each (the
// namespace prescription, where it applies, IS the line); what a miss costs at
// each site, the ladder and the approval-object example are the explanations'
// (`object-reference-unknown` gains one).
describe('[#22161] one-line fixes — the two object-reference ids', () => {
  const IDS = [OBJECT_REFERENCE_UNKNOWN, OBJECT_REFERENCE_UNREGISTERED_PLATFORM];

  it('every `fix:` line the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => IDS.includes(f.rule));
    // Coverage control: both ids fired, the unknown id with and without the
    // namespace prescription.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...IDS].sort());
    const unknown = converted.filter((f) => f.rule === OBJECT_REFERENCE_UNKNOWN).map((f) => f.hint);
    expect(unknown.some((h) => h.startsWith('Point it at one of'))).toBe(true);
    expect(unknown.some((h) => h.startsWith('Object names carry the package namespace prefix'))).toBe(true);
    expect(unknown.some((h) => h.startsWith('Declare a dependency on the package that defines'))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      expect(f.hint, 'no object list is echoed').not.toContain('Defined objects');
    }
  });

  it('`os explain` names what a miss costs at every site the rule judges', () => {
    for (const rule of IDS) {
      const entry = explainRule(rule);
      expect(entry, `no \`os explain ${rule}\` entry`).toBeDefined();
      const text = entry!.paragraphs.join('\n');
      for (const cost of [
        'the record picker has no object to query',
        'none of its views appears for any object',
        'the picker degrades to a raw record-id text input',
        'so it is left untyped',
        'the dropdown renders an always-empty filter',
        'every one of them queries nothing',
        'so a typo hides it for good',
        'so it is verified only here',
      ]) {
        expect(text, `${rule} explanation names ${cost}`).toContain(cost);
      }
    }
    expect(explainRule(OBJECT_REFERENCE_UNKNOWN)!.paragraphs.join('\n')).toContain(
      'the platform user object is `sys_user`, not `user`',
    );
    // [#27827] The closure case, so `os explain` agrees with the fix line the
    // save door prints under one.
    expect(explainRule(OBJECT_REFERENCE_UNKNOWN)!.paragraphs.join('\n')).toContain(
      'declare a dependency on the package that defines the object in the `dependencies` of the written ' +
        'package\'s manifest',
    );
    expect(explainRule(OBJECT_REFERENCE_UNREGISTERED_PLATFORM)!.paragraphs.join('\n')).toContain(
      'if a third-party package genuinely provides the name, the warning is expected',
    );
  });
});
