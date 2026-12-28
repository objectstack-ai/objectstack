// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0130 D4 — #18204] The per-package leg's resolution context, asserted
 * against the FUNCTION the commands call.
 *
 * `compile.ts` (step 3b-ii) and `lint.ts` both build one package's stack with
 * {@link packageBodyAsStack}, handing it the artifact's own `packages[]` so a
 * reference into a SIBLING package's object resolves (#16611). Two neighbours
 * already measure parts of that, and neither covers what this file does:
 *
 *   - `packages/lint/src/validate-object-references.test.ts` runs the rule
 *     against a local three-key REPLICA of this function's output. It stays
 *     green if the CLI stops producing that shape — which is the only way this
 *     defect can ever return.
 *   - `test/build-multi-package-artifact.e2e.test.ts` runs the real command end
 *     to end, and is the stronger reading — but it carries the `*.e2e` name, so
 *     `OS_TEST_TIERS` puts it in the NIGHTLY population (`../../vitest-tiers.ts`)
 *     and the merge queue never runs it. A regression lands green and is found
 *     the next morning.
 *
 * So this file is the queue-tier half: the real `artifactPackages` +
 * `packageBodyAsStack`, the real rule, and no replica anywhere in the chain.
 *
 * ## The two LEVELS, which is the card
 *
 * #18204 reported one reference accepted at the field level and the same name
 * refused at the action-param level in the same build. That is what
 * `@objectstack/cli@17.4.0` does — its `packageBodyAsStack(body)` takes no
 * context argument at all, so the action-param site is judged against one
 * package's objects while the field site is not judged at all by that release's
 * rule. Both halves moved since; this pins them MOVED TOGETHER, because a
 * platform that accepts `Field.lookup('x')` and refuses `reference: 'x'` on an
 * action param is contradicting itself inside one command.
 *
 * ⛔ Not a "skip the site per package" pin. The dangling name is asserted
 * present at BOTH levels in the same call, so a context that silences the
 * ladder fails here exactly as loudly as a context that never arrives.
 */

import { describe, expect, it } from 'vitest';
import { runAuthoringRules, validateObjectReferences } from '@objectstack/lint';

import { artifactPackages, packageBodyAsStack, runPerPackageAuthoringRules } from './artifact-packages.js';
import { authoringRuleUnionStack } from './stack-collections.js';

/**
 * A two-package artifact in the shape `composeStacks(…, { manifest: 'preserve' })`
 * writes and `ObjectStackDefinitionSchema` parses: each entry's assembled body
 * under `manifest`. Modelled on `examples/app-multi-package`, whose `orders`
 * package reads `crm_account` out of its `core` sibling.
 */
const CORE_BODY = {
  id: 'com.example.multi.core',
  objects: [{ name: 'crm_account', fields: { name: { type: 'text' } } }],
};

const ORDERS_BODY = {
  id: 'com.example.multi.orders',
  dependencies: { 'com.example.multi.core': '^1.0.0' },
  objects: [
    {
      name: 'crm_order',
      fields: {
        name: { type: 'text' },
        // Level 1 — `Field.lookup()`'s target, accepted across packages by
        // ADR-0130 §1.5.
        account: { type: 'lookup', reference: 'crm_account' },
        ghost: { type: 'lookup', reference: 'crm_nowhere' },
      },
      actions: [
        {
          name: 'link_account',
          type: 'script',
          locations: [],
          params: [
            // Level 2 — the record picker's search target, the card's level.
            { name: 'account', type: 'lookup', reference: 'crm_account' },
            { name: 'phantom', type: 'lookup', reference: 'crm_nowhere_param' },
          ],
          body: { language: 'js', source: 'return { ok: true };', capabilities: [] },
        },
      ],
    },
  ],
};

const ARTIFACT = {
  manifest: { id: 'com.example.multi.core' },
  objects: CORE_BODY.objects,
  packages: [{ manifest: ORDERS_BODY }, { manifest: CORE_BODY }],
} as Record<string, unknown>;

/**
 * Exactly what `compile.ts` step 3b-ii does for one entry.
 *
 * ⛔ `context` takes no DEFAULT: a default would be applied to the CONTROL
 * leg's explicit `undefined` — the exact value the pre-#16611 call site passes
 * — and that leg would silently measure the fixed shape and pass.
 */
const perPackageStack = (index: number, context: unknown) =>
  packageBodyAsStack(artifactPackages(ARTIFACT)[index].body, context);

describe('packageBodyAsStack — the per-package leg resolves a sibling package at BOTH reference levels (#18204)', () => {
  it('CONTROL — with no context the SAME body errors at both levels, so the context is what does the work', () => {
    // Without this leg a green assertion below is indistinguishable from a rule
    // that stopped judging these sites at all.
    const paths = validateObjectReferences(perPackageStack(0, undefined)).map((f) => f.path);
    expect(paths).toEqual([
      'objects[0].fields.account.reference',
      'objects[0].fields.ghost.reference',
      'objects[0].actions[0].params[0].reference',
      'objects[0].actions[0].params[1].reference',
    ]);
  });

  it('resolves the sibling\'s object at both levels, and still refuses a name no package provides', () => {
    const findings = validateObjectReferences(perPackageStack(0, ARTIFACT.packages));
    // One equality carries all four verdicts: `crm_account` is absent at BOTH
    // levels (resolved through `packages[]`) and the two dangling names are
    // present at BOTH levels (the refusal MOVED — it did not disappear).
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.ghost.reference',
      'objects[0].actions[0].params[1].reference',
    ]);
    expect(findings.map((f) => f.rule)).toEqual([
      'object-reference-unknown',
      'object-reference-unknown',
    ]);
    expect(findings.map((f) => f.severity)).toEqual(['error', 'error']);
  });

  it('judges the sibling from its own side unchanged', () => {
    // The context widens what a package can RESOLVE, never what it JUDGES: the
    // app package owns no reference, so it has nothing to report either way.
    expect(validateObjectReferences(perPackageStack(1, ARTIFACT.packages))).toEqual([]);
  });

  it('hands the rule the artifact\'s own entries — the body of each package is under `manifest`', () => {
    // The shape is the contract between this function and the rule: the rule
    // reads `packages[].manifest.<collection>`, so a context reduced to some
    // other entry shape resolves nothing while every type still checks.
    const stack = perPackageStack(0, ARTIFACT.packages) as { packages?: unknown; manifest?: unknown };
    expect(stack.packages).toBe(ARTIFACT.packages);
    expect(stack.manifest).toBe(artifactPackages(ARTIFACT)[0].body);
  });
});

/**
 * [#34616] The per-package pass judges a flow in package B on an object B's
 * declared dependency A owns. The runtime publish gate judges that write
 * against B's closure, which holds A's objects, and accepts it, so the
 * author-time door must not advise against it either: under `os lint --strict`
 * the advisory failed the build.
 */
describe('runPerPackageAuthoringRules — a flow on a declared dependency\'s object (#34616)', () => {
  const EXPENSE_BODY = {
    id: 'com.example.expense',
    objects: [{ name: 'exp_report', label: 'Expense report', fields: { name: { type: 'text' } } }],
  };
  const psaBody = (dependencies?: Record<string, string>) => ({
    id: 'com.example.psa',
    ...(dependencies ? { dependencies } : {}),
    flows: [
      {
        name: 'report_submitted',
        type: 'autolaunched',
        status: 'active',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'exp_report', triggerType: 'record-after-create' } },
          { id: 'end', type: 'end' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
      },
    ],
  });
  const triggerFindings = (dependencies?: Record<string, string>) =>
    runPerPackageAuthoringRules({
      command: 'lint',
      parsed: { packages: [{ manifest: EXPENSE_BODY }, { manifest: psaBody(dependencies) }] },
      unionFindings: [],
    }).findings.filter((f) => f.rule === 'flow-trigger-unknown-object');

  it('CONTROL — without the dependency the pass advises, at the dependent package', () => {
    expect(triggerFindings().map((f) => [f.severity, f.where])).toEqual([
      ['warning', "package 'com.example.psa' — flow \"report_submitted\" › start node"],
    ]);
  });

  it('with the dependency declared the pass has nothing to say about the trigger object', () => {
    expect(triggerFindings({ 'com.example.expense': '^1.0.0' })).toEqual([]);
  });
});

/**
 * [#45158] What the run over one package resolves a name against: the siblings'
 * views and forms, and the objects, views and forms only the TOP LEVEL of the
 * stack declares. Both stacks run in the app as written: the boot registers
 * every body and then the top-level items no body holds.
 *
 * `run` makes both runs a door makes, so a finding counted here is one an
 * author is shown.
 */
describe('runPerPackageAuthoringRules — a name the artifact holds outside the package (#45158)', () => {
  type Rec = Record<string, unknown>;
  const order = (name = 'pp_order') => ({
    name, label: 'Order', pluralLabel: 'Orders', sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Order Number' }, status: { type: 'text', label: 'Status' } },
  });
  const lists = (object: string, ...keys: string[]) => ({
    object,
    listViews: Object.fromEntries(keys.map((key) => [key, {
      label: key, type: 'grid', data: { provider: 'object', object }, columns: ['name', 'status'],
    }])),
  });
  const opens = (viewName: string, objectName = 'pp_order') => [{
    name: 'pp_desk', label: 'Desk',
    navigation: [{ id: 'nav_order', type: 'object', objectName, viewName, label: 'Orders' }],
  }];
  const manifest = (id: string, extra: Rec = {}) => ({
    id: `com.example.pp.${id}`, name: `pp ${id}`, namespace: 'pp', version: '1.0.0', type: 'module',
    engines: { protocol: '^19' }, ...extra,
  });
  const run = (parsed: Rec) => {
    const union = authoringRuleUnionStack(parsed);
    const unionFindings = runAuthoringRules('validate', { normalized: union, parsed: union });
    const { findings } = runPerPackageAuthoringRules({ command: 'validate', parsed, unionFindings });
    const all = [...unionFindings, ...findings];
    return { errors: all.filter((f) => f.severity === 'error'), perPackage: findings };
  };
  const refusals = (parsed: Rec) => run(parsed).errors.map((f) => f.rule);

  /** Stack 1: `orders` gives its object the list `mine`; `desk` adds `extra` and opens `mine`. */
  const siblings = (viewName: string, desk: Rec = { dependencies: { 'com.example.pp.orders': '^1.0.0' } }): Rec => ({
    manifest: manifest('desk'),
    packages: [
      { manifest: { ...manifest('orders'), objects: [order()], views: [lists('pp_order', 'mine')] } },
      { manifest: { ...manifest('desk', desk), views: [lists('pp_order', 'extra')], apps: opens(viewName) } },
    ],
  });
  /** Stack 2: the top level declares the object; the package gives it its lists. */
  const topLevel = (body: Rec, top: Rec = {}): Rec => ({
    manifest: manifest('app'),
    objects: [order()],
    ...top,
    packages: [{ manifest: { ...manifest('desk'), ...body } }],
  });

  it('a menu entry opens a list a sibling package gives the same object', () => {
    expect(run(siblings('mine')).errors).toEqual([]);
    expect(refusals(siblings('mnie'))).toEqual(['view-ref-nav-view-missing']);
  });

  it('answers the same whether or not the package declares the sibling: the object beside it does too', () => {
    // `dependencies` decides who may use whom in the rules that read it. The
    // rules that resolve a name against the artifact read none of it.
    const undeclared = siblings('mine', {});
    const desk = (undeclared.packages as Array<{ manifest: Rec }>)[1].manifest;
    desk.objects = [{ ...order('pp_note'), fields: { name: { type: 'text' }, order: { type: 'lookup', label: 'Order', reference: 'pp_order' } } }];
    expect(run(undeclared).errors).toEqual([]);
    expect(refusals(siblings('mnie', {}))).toEqual(['view-ref-nav-view-missing']);
  });

  it('a view, its lists and a menu entry on them use an object only the top level declares', () => {
    const body = (object: string, viewName: string): Rec => ({
      views: [{ ...lists(object, 'mine'), list: lists(object, 'all').listViews.all }],
      apps: opens(viewName),
    });
    expect(run(topLevel(body('pp_order', 'mine'))).errors).toEqual([]);
    expect(refusals(topLevel(body('pp_ordr', 'mine')))).toEqual(['object-reference-unknown']);
    expect(refusals(topLevel(body('pp_order', 'mnie')))).toEqual(['view-ref-nav-view-missing']);
  });

  it('a list on that object is still held to its fields', () => {
    const views = [lists('pp_order', 'mine')];
    (views[0].listViews.mine as Rec).columns = ['name', 'nope'];
    expect(refusals(topLevel({ views }))).toEqual(['list-view-field-unknown']);
  });

  it('a lookup, and a menu entry on a top-level list, resolve too', () => {
    const line = (reference: string) => ({
      ...order('pp_line'), fields: { ...order().fields, order: { type: 'lookup', label: 'Order', reference } },
    });
    const top = { views: [lists('pp_order', 'mine')] };
    expect(run(topLevel({ objects: [line('pp_order')], views: [lists('pp_line', 'all')], apps: opens('mine') }, top)).errors).toEqual([]);
    expect(refusals(topLevel({ objects: [line('pp_ordr')] }, top))).toEqual(['object-reference-unknown']);
    expect(refusals(topLevel({ apps: opens('mnie') }, top))).toEqual(['view-ref-nav-view-missing']);
  });

  it('⛔ a top-level container the boot does not register is no name to resolve against', () => {
    // A body gives `pp_order` a container, so the top level's for the same
    // object is never registered: `GET /meta/view?object=` does not answer it.
    const stack = topLevel(
      { views: [lists('pp_order', 'mine')], apps: opens('top') },
      { views: [lists('pp_order', 'top')] },
    );
    expect(run(stack).perPackage.map((f) => f.rule)).toContain('view-ref-nav-view-missing');
  });

  it('a finding of a sibling, or of the top level, is reported once', () => {
    // `pp_order` is a sibling's in the first stack and the top level's in the second; its
    // broken lookup is that owner's, whichever package reads the object.
    const broken = () => {
      const obj = order() as Rec;
      obj.fields = { ...(obj.fields as Rec), ghost: { type: 'lookup', label: 'Ghost', reference: 'pp_nowhere' } };
      return obj;
    };
    const first = siblings('mine');
    (first.packages as Array<{ manifest: Rec }>)[0].manifest.objects = [broken()];
    expect(refusals(first)).toEqual(['object-reference-unknown']);
    const second = topLevel({ views: [lists('pp_order', 'mine')], apps: opens('mine') }, { objects: [broken()] });
    expect(refusals(second)).toEqual(['object-reference-unknown']);
  });

  // [#44696] A container that names its object only in its `listViews` binds to it, so its lists are
  // names to resolve against wherever it sits. Handed to the rules as written, it made a right entry
  // refused where the object has another list, and let a misspelt one pass where it has none.
  const boundByLists = (...keys: string[]) => ({ listViews: lists('pp_order', ...keys).listViews });
  const ordersAndDesk = (orders: Rec, desk: Rec, top: Rec = {}): Rec => ({
    manifest: manifest('app'),
    ...top,
    packages: [{ manifest: { ...manifest('orders'), ...orders } }, { manifest: { ...manifest('desk'), ...desk } }],
  });

  it('knows the lists of a sibling\'s container that names its object only in them', () => {
    const orders = { objects: [order()], views: [boundByLists('mine')] };
    expect(refusals(ordersAndDesk(orders, { views: [lists('pp_order', 'extra')], apps: opens('mine') }))).toEqual([]);
    // The top level's own `views` keep the bodies' out of the run over the whole stack.
    const top = { objects: [order('pp_other')], views: [lists('pp_other', 'top')] };
    expect(run(ordersAndDesk(orders, { apps: opens('mine') }, top)).errors).toEqual([]);
    expect(refusals(ordersAndDesk(orders, { apps: opens('mnie') }, top))).toEqual(['view-ref-nav-view-missing']);
  });

  it('knows them for a menu entry of the top level, in the run over the whole stack', () => {
    const top = (viewName: string) => ({
      objects: [{ ...order(), listViews: lists('pp_order', 'extra').listViews }, order('pp_other')],
      views: [lists('pp_other', 'top')],
      apps: opens(viewName),
    });
    const stack = (viewName: string) => ordersAndDesk({ views: [boundByLists('mine')] }, {}, top(viewName));
    expect(run(stack('mine')).errors).toEqual([]);
    expect(refusals(stack('mnie'))).toEqual(['view-ref-nav-view-missing']);
  });

  it('knows the lists of a top-level container that names its object only in them', () => {
    const nested = { objects: [{ ...order(), listViews: lists('pp_order', 'extra').listViews }] };
    const top = { views: [boundByLists('mine')] };
    expect(run(ordersAndDesk(nested, { apps: opens('mine') }, top)).errors).toEqual([]);
    // The top level's own `apps` keep the bodies' out of the run over the whole stack.
    const topApps = { ...top, apps: [{ name: 'pp_top', label: 'Top', navigation: [] }] };
    expect(run(ordersAndDesk({ objects: [order()] }, { apps: opens('mine') }, topApps)).errors).toEqual([]);
    expect(refusals(ordersAndDesk({ objects: [order()] }, { apps: opens('mnie') }, topApps))).toEqual(['view-ref-nav-view-missing']);
  });

  // Three rules know the run over one package by its body being the very object its own entry of
  // `packages[]` holds. Stating the container has to keep that, or they take the run for the one over
  // the whole stack and leave the package to a run that never comes.
  const dashboard = (dataset: string) => ({
    dashboards: [{
      name: 'pp_board', label: 'Board',
      widgets: [{ id: 'total', title: 'Total', type: 'metric', dataset, values: ['order_count'], layout: { x: 0, y: 0, w: 6, h: 4 } }],
    }],
  });
  const totals = {
    name: 'order_totals', label: 'Orders', object: 'pp_order',
    measures: [{ name: 'order_count', label: 'Orders', aggregate: 'count' }], dimensions: [{ name: 'name', field: 'name' }],
  };
  const twice = (broken: Rec): [Rec, Rec] => [broken, broken];
  /** What is broken, how a package holds it, how the top level does, and the rule. */
  const BROKEN: Array<[string, Rec, Rec, string]> = [
    ['a page on an object nothing declares', ...twice({
      pages: [{ name: 'pp_home', label: 'Home', type: 'home', regions: [{ name: 'main', components: [{ type: 'object-grid', properties: { objectName: 'pp_ordr', columns: ['name'] } }] }] }],
    }), 'page-object-unknown'],
    ['a widget on a dataset of a package it does not depend on', dashboard('order_totals'), dashboard('nowhere_totals'), 'widget-dataset-unknown'],
    ['a tool record on a flow nothing declares', ...twice({
      tools: [{
        name: 'pp_close', label: 'Close', description: 'Closes an order', parameters: { type: 'object', properties: {} },
        binding: { type: 'flow', name: 'nowhere_flow' }, effect: 'write',
      }],
    }), 'ai-tool-binding-target-unknown'],
  ];

  it.each(BROKEN)('a package that holds such a container is still held to %s', (_what, broken, _atTop, rule) => {
    const orders = { objects: [order()], datasets: [totals] };
    // With no entry for the top level beside the packages, and with one: its container written both ways.
    for (const views of [undefined, [lists('pp_other', 'top')], [{ listViews: lists('pp_other', 'top').listViews }]]) {
      const top = views ? { objects: [order('pp_other')], views } : {};
      for (const container of [lists('pp_order', 'mine'), boundByLists('mine')]) {
        const stack = ordersAndDesk(orders, { views: [container], ...broken }, top);
        const alone = runPerPackageAuthoringRules({ command: 'validate', parsed: stack, unionFindings: [] });
        expect(alone.errors.map((f) => [f.package, f.rule])).toEqual([['com.example.pp.desk', rule]]);
        // Both runs of a door: the one over the whole stack adds nothing and hides nothing.
        expect(refusals(stack)).toEqual([rule]);
      }
    }
  });

  it.each(BROKEN)('the run over the whole stack still holds the top level to %s', (_what, _inPackage, broken, rule) => {
    const stack = authoringRuleUnionStack(ordersAndDesk(
      { objects: [order()], datasets: [totals] }, { views: [boundByLists('mine')] }, { views: [boundByLists('top')], ...broken },
    ));
    expect(runAuthoringRules('validate', { normalized: stack, parsed: stack }).filter((f) => f.severity === 'error').map((f) => f.rule)).toEqual([rule]);
  });

  // What this reading refuses and the run over `packages[]` alone did not. Each was silent or a
  // warning only where the top level has a collection of its own, which keeps the bodies' out of the
  // run over the whole stack.
  it('refuses a misspelt sibling list where the top level has views, or apps, of its own', () => {
    for (const top of [
      { objects: [order('pp_other')], views: [lists('pp_other', 'top')] },
      { apps: [{ name: 'pp_top', label: 'Top', navigation: [] }] },
    ]) {
      expect(run({ ...siblings('mine'), ...top }).errors).toEqual([]);
      expect(refusals({ ...siblings('mnie'), ...top })).toEqual(['view-ref-nav-view-missing']);
    }
  });

  it('refuses it too where the top level has only objects of its own and the list is nested in a sibling\'s object', () => {
    const nested = (viewName: string): Rec => {
      const stack = siblings(viewName);
      const [orders, desk] = (stack.packages as Array<{ manifest: Rec }>).map((p) => p.manifest);
      orders.objects = [{ ...order(), listViews: lists('pp_order', 'mine').listViews }];
      delete orders.views;
      delete desk.views;
      return { ...stack, objects: [order('pp_note')] };
    };
    expect(run(nested('mine')).errors).toEqual([]);
    expect(refusals(nested('mnie'))).toEqual(['view-ref-nav-view-missing']);
  });

  it('refuses two seed datasets of one package that set one record of a top-level object to different values', () => {
    const seed = (status: string) => ({ object: 'pp_order', externalId: 'name', mode: 'upsert', records: [{ name: 'A', status }] });
    expect(run(topLevel({ data: [seed('new'), seed('new')] })).errors).toEqual([]);
    expect(refusals(topLevel({ data: [seed('new'), seed('done')] }))).toEqual(['seed-record-key-repeated']);
  });

  it('refuses a form action on a list another package gives the object, which was a warning', () => {
    const stack = siblings('mine');
    (stack.packages as Array<{ manifest: Rec }>)[1].manifest.actions = [{ name: 'pp_go', label: 'Go', type: 'form', target: 'pp_order.mine' }];
    const other = { objects: [order('pp_other')], views: [lists('pp_other', 'top')] };
    expect(refusals({ ...stack, ...other })).toEqual(['view-ref-form-target-kind']);
  });

  it('refuses it too where the top level has only objects of its own and the action is nested in an object', () => {
    const stack = siblings('mine');
    const go = { name: 'pp_go', label: 'Go', type: 'form', target: 'pp_order.mine' };
    (stack.packages as Array<{ manifest: Rec }>)[1].manifest.objects = [{ ...order('pp_line'), actions: [go] }];
    expect(refusals({ ...stack, objects: [order('pp_note')] })).toEqual(['view-ref-form-target-kind']);
  });

  it('refuses a source, a write-back and a pull that a top-level object cannot serve', () => {
    const mapping = (targetObject: string, extra: Rec = {}) => ({
      name: `pull_${targetObject}`, label: 'Pull', targetObject, fieldMapping: [{ source: 'x', target: 'name' }], ...extra,
    });
    const source = (object: string, field: string) => ({ name: `src_${object}`, label: 'Source', source: { kind: 'object', object, content: [field] } });
    const agent = (object: string, field: string) => ({ name: `agent_${object}`, label: 'Agent', role: 'x', instructions: 'x', writeBack: { object, field } });
    const top = { objects: [order(), order('pp_note')] };
    // A dependency the artifact does not hold made the unknown object a warning.
    const unseen = { dependencies: { 'com.example.other': '^1.0.0' } };
    const pull = {
      mode: 'upsert', upsertKey: ['name'], connectorSource: { connector: 'shop', action: 'request', recordsPath: 'body.orders' },
    };
    expect(refusals(topLevel({ ...unseen, knowledgeSources: [source('pp_order', 'nope')] }, { ...top, knowledgeSources: [source('pp_note', 'name')] })))
      .toEqual(['knowledge-source-field-unknown']);
    expect(refusals(topLevel({ ...unseen, agents: [agent('pp_order', 'nope')] }, { ...top, agents: [agent('pp_note', 'name')] })))
      .toEqual(['agent-write-back-field-unknown']);
    expect(refusals(topLevel({ mappings: [mapping('pp_order', pull)] }, { ...top, mappings: [mapping('pp_note')] })))
      .toEqual(['sourced-mapping-refused']);
  });

  // [#45158] A top-level object is judged as the app serves it: the engine folds
  // a package's extension and the top level's own into it.
  it.each(['package', 'top level'])('a source and a pull take a field an extension of the %s adds to a top-level object', (from) => {
    const extension = { extend: 'pp_order', fields: { note: { type: 'text', label: 'Note' }, seen_at: { type: 'datetime', label: 'Seen' } } };
    const federated = {
      ...order(), datasource: 'erp', external: { remoteName: 'orders', columnMap: { order_no: 'id' } },
      fields: { ...order().fields, id: { type: 'text', label: 'Id' } },
    };
    const copy = { ...order('pp_copy'), managedBy: 'synced', fields: { key: { type: 'text', label: 'Key' }, seen_at: { type: 'datetime', label: 'Seen' } } };
    const stack = (body: Rec, top: Rec): Rec => topLevel(
      { dependencies: { 'com.example.other': '^1.0.0' }, ...body, ...(from === 'package' ? { objectExtensions: [extension] } : {}) },
      { objects: [federated, copy], ...top, ...(from === 'package' ? {} : { objectExtensions: [extension] }) },
    );
    const source = (field: string) => [{ name: 'src_orders', label: 'Source', source: { kind: 'object', object: 'pp_order', content: [field] } }];
    const pull = (field: string) => [{
      name: 'pull_orders', label: 'Pull', targetObject: 'pp_copy', mode: 'upsert', upsertKey: ['key'],
      fieldMapping: [{ source: 'id', target: 'key' }, { source: field, target: 'seen_at' }],
      datasourceSource: { object: 'pp_order', watermark: { field, start: '2026-01-01T00:00:00Z' }, full: true },
    }];
    const plain = [{ name: 'plain', label: 'Plain', targetObject: 'pp_copy', fieldMapping: [{ source: 'x', target: 'key' }] }];
    const judged = (body: Rec, top: Rec) => refusals(stack(body, top)).filter((rule) => /^(knowledge-source|sourced-mapping)-/.test(rule));
    expect(judged({ knowledgeSources: source('note') }, { knowledgeSources: source('name') })).toEqual([]);
    expect(judged({ knowledgeSources: source('nope') }, { knowledgeSources: source('name') })).toEqual(['knowledge-source-field-unknown']);
    expect(judged({ mappings: pull('seen_at') }, { mappings: plain })).toEqual([]);
    expect(judged({ mappings: pull('nope_at') }, { mappings: plain })).toEqual(['sourced-mapping-refused']);
  });

  it('a top-level extension is folded in, never judged in a package\'s run', () => {
    // No run on `main` judges it, and this one does not start to: it names a
    // group the object does not have, a cascade it cannot offer and a lookup to nothing.
    const extension = {
      extend: 'pp_order',
      fields: { ghost: { type: 'lookup', label: 'Ghost', reference: 'pp_nowhere', transferBehavior: 'cascade' } },
      place: [{ field: 'ghost', group: 'nowhere' }],
    };
    expect(run(topLevel({ views: [lists('pp_order', 'mine')] }, { objectExtensions: [extension] })).perPackage).toEqual([]);
  });

  // [#45158] What the top level gives resolves a name. It never makes a name the
  // run could not judge before one it refuses: such a name may be right.
  it.each<[string, Rec, Rec]>([
    ['a seed on an object an absent dependency owns', { data: [] },
      { data: [{ object: 'zz_absent', externalId: 'name', mode: 'upsert', records: [{ name: 'A' }] }] }],
    ['an action on such an object', { actions: [] },
      { actions: [{ name: 'pp_do', label: 'Do', type: 'script', target: 'fn', objectName: 'zz_absent' }] }],
    ['a page block on an object no part of the artifact declares', {},
      { pages: [{ name: 'pp_home', label: 'Home', type: 'home', regions: [{ name: 'main', components: [{ type: 'object-grid', properties: { objectName: 'zz_absent', columns: ['name'] } }] }] }] }],
    ['a menu entry on a list the platform gives its object, beside one the top level gives it', { views: [lists('sys_user', 'mine')], apps: [] },
      { apps: opens('all_users', 'sys_user') }],
    ['a translated field of a platform object the top level gives a list', { translations: [], views: [lists('sys_user', 'mine')] },
      { translations: [{ 'zh-CN': { objects: { sys_user: { label: 'x', fields: { email: { label: 'x' } } } } } }] }],
    ['a translated key of a top-level object the package extends', { translations: [] },
      {
        objectExtensions: [{ extend: 'pp_order', fields: { note: { type: 'text', label: 'Note' } } }],
        translations: [{ 'zh-CN': { objects: { pp_order: { label: 'x', fields: { other: { label: 'x' } } } } } }],
      }],
  ])('refuses no more than the run over the packages alone: %s', (_what, top, body) => {
    expect(run(topLevel(body, top)).errors).toEqual([]);
  });

  // [#45531] The object is another package's, and the field is one an extension adds to it.
  it.each(['the package that uses it', 'another package', 'the top level'])(
    'a source, a pull and a write-back take a field that %s adds to another package\'s object', (from) => {
      const extension = { extend: 'pp_order', fields: { note: { type: 'text', label: 'Note' }, seen_at: { type: 'datetime', label: 'Seen' } } };
      const federated = {
        ...order(), datasource: 'erp', external: { remoteName: 'orders', columnMap: { order_no: 'id' } },
        fields: { ...order().fields, id: { type: 'text', label: 'Id' } },
      };
      const copy = { ...order('pp_copy'), managedBy: 'synced', fields: { key: { type: 'text', label: 'Key' }, seen_at: { type: 'datetime', label: 'Seen' } } };
      const added = (place: string): Rec => (from === place ? { objectExtensions: [extension] } : {});
      const stack = (use: Rec, top: Rec = {}): Rec => ({
        manifest: manifest('app'),
        ...added('the top level'),
        ...top,
        packages: [
          { manifest: { ...manifest('orders'), objects: [federated, copy] } },
          { manifest: { ...manifest('desk', { dependencies: { 'com.example.pp.orders': '^1.0.0' } }), ...use, ...added('the package that uses it') } },
          { manifest: { ...manifest('more', { dependencies: { 'com.example.pp.orders': '^1.0.0' } }), ...added('another package') } },
        ],
      });
      const uses = (note: string, seen: string): Rec => ({
        knowledgeSources: [{ name: 'src_orders', label: 'Source', source: { kind: 'object', object: 'pp_order', content: [note] } }],
        mappings: [{
          name: 'pull_orders', label: 'Pull', targetObject: 'pp_copy', mode: 'upsert', upsertKey: ['key'],
          fieldMapping: [{ source: 'id', target: 'key' }, { source: seen, target: 'seen_at' }],
          datasourceSource: { object: 'pp_order', watermark: { field: seen, start: '2026-01-01T00:00:00Z' }, full: true },
        }],
        agents: [{ name: 'triage', label: 'Triage', role: 'x', instructions: 'x', writeBack: { object: 'pp_order', field: note } }],
      });
      const judged = (parsed: Rec) => refusals(parsed).filter((rule) => /^(knowledge-source|sourced-mapping|agent-write-back)-/.test(rule)).sort();
      const wrong = ['agent-write-back-field-unknown', 'knowledge-source-field-unknown', 'sourced-mapping-refused'];
      // Without collections of these kinds at the top level the run over the
      // whole stack judges the package's; with them, only the package's run does.
      const ofItsOwn = { knowledgeSources: [], mappings: [], agents: [] };
      for (const top of [{}, ofItsOwn, { objects: [order('pp_other')] }]) {
        expect(judged(stack(uses('note', 'seen_at'), top))).toEqual([]);
        expect(judged(stack(uses('nope', 'nope_at'), top))).toEqual(wrong);
      }
    },
  );

  it('a composed artifact, whose top level only repeats its bodies, gets no entry beside its own', () => {
    // The flattened copy is each body's own item, so the rules read the same
    // `packages[]` the artifact carries and report the same findings.
    const composed = siblings('mine');
    const bodies = (composed.packages as Array<{ manifest: Rec }>).map((p) => p.manifest);
    const flat = { ...composed, objects: bodies[0].objects, views: bodies.flatMap((b) => b.views as Rec[]), apps: bodies[1].apps };
    expect(run(flat)).toEqual(run(composed));
  });
});
