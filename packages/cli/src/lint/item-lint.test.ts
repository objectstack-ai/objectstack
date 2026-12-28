// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34777] `judgeItemAlone` — the classification `os lint --item` runs: a rule-table
 * entry that resolves against nothing but the item judges it and its findings
 * are reported; one that resolves against any other stack key is named, with the
 * keys it read, and its findings are dropped. [#44108] An entry with parts is
 * classified part by part.
 *
 * Measured on two real table entries, chosen for what they read, not for a
 * hand-kept list: `validateTitleFormatRetired` reads `objects` and nothing else
 * (its body opens and closes on `recordsOf(stack.objects)`), and
 * `validateStackExpressions` walks every authored-expression collection. The
 * same object carries a finding for each, so one run shows both halves.
 */

import { describe, it, expect } from 'vitest';
import { authoringRulesFor } from '@objectstack/lint';
import { normalizeStackInput, ObjectStackDefinitionSchema } from '@objectstack/spec';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { SINGULAR_TO_PLURAL } from '@objectstack/spec/shared';
import { judgeItemAlone, resolveItemType, itemLintTypes, siblingsOf, stackFormOf } from './item-lint.js';

/** An object carrying a retired `titleFormat` and a formula that does not parse. */
const OBJECT = {
  name: 'invoice',
  label: 'Invoice',
  sharingModel: 'private',
  titleFormat: '{title}',
  fields: {
    title: { type: 'text', label: 'Title' },
    total: { type: 'formula', label: 'Total', expression: '1 +' },
  },
};

describe('[#34777] resolveItemType', () => {
  it('takes a singular type or its collection plural, and places it under the stack key', () => {
    expect(resolveItemType('view')).toEqual({ ok: true, type: 'view', stackKey: 'views' });
    expect(resolveItemType('views')).toEqual({ ok: true, type: 'view', stackKey: 'views' });
    expect(resolveItemType('email_template')).toEqual({ ok: true, type: 'email_template', stackKey: 'emailTemplates' });
  });

  it('refuses a type with no stack collection, naming every type it takes', () => {
    const refused = resolveItemType('widget');
    expect(refused.ok).toBe(false);
    const message = (refused as { message: string }).message;
    expect(message).toContain("'widget'");
    for (const type of itemLintTypes()) expect(message).toContain(type);
  });
});

describe('[#34777] judgeItemAlone — what a rule reads decides whether it judged the item', () => {
  it('reports the finding of an entry that read only `objects`, and names the entry that read more', () => {
    const result = judgeItemAlone(OBJECT, 'object', 'objects');

    expect(result.judged).toContain('validateTitleFormatRetired');
    expect(result.findings.map((f) => f.rule)).toContain('title-format-retired');

    const expressions = result.notJudged.find((n) => n.rule === 'validateStackExpressions');
    expect(expressions).toBeDefined();
    expect(expressions!.reads).toContain('objects');
    expect(expressions!.reads.some((key) => key !== 'objects')).toBe(true);
    // Its finding on this item is not reported: the verdict needs the rest.
    expect(result.findings.map((f) => f.rule)).not.toContain('expression-invalid');
  });

  it('POSITIVE CONTROL: the dropped entry does find the formula when run on the same stack', () => {
    const result = judgeItemAlone(OBJECT, 'object', 'objects');
    const entry = authoringRulesFor('lint').find((r) => r.name === 'validateStackExpressions')!;
    expect(entry.run(result.stack, {}).length).toBeGreaterThan(0);
  });

  it('classifies every entry at most once, in table order, and never an entry that did not read the item', () => {
    const result = judgeItemAlone(OBJECT, 'object', 'objects');
    const order = authoringRulesFor('lint').map((r) => r.name);
    const named = [...result.judged, ...result.notJudged.map((n) => n.rule)];
    expect(new Set(named).size).toBe(named.length);
    expect(result.judged).toEqual(order.filter((name) => result.judged.includes(name)));
    // A flow-only entry never reads `objects` on an object item.
    expect(named).not.toContain('validateFlowRegionShape');
  });

  it('names `os lint`\'s own families that judge the package or the stack', () => {
    expect(judgeItemAlone(OBJECT, 'object', 'objects').familiesNotRun.map((f) => f.family)).toEqual([
      'naming/namespace-prefix',
      'i18n coverage',
      'data-model best practices',
    ]);
    expect(judgeItemAlone({ name: 'v', label: 'V' }, 'view', 'views').familiesNotRun.map((f) => f.family)).toEqual([
      'naming/namespace-prefix',
      'i18n coverage',
    ]);
  });
});

/** What every shared rule says of a stack, by rule id, as `os lint` runs them. */
const wholeRun = (stack: Record<string, unknown>) => authoringRulesFor('lint').flatMap((rule) => [...rule.run(stack, {})]);
const idsOf = (findings: readonly { rule: string }[]) => findings.map((f) => f.rule);

/** A whole app, normalized as `judgeItemAlone` normalizes an item. */
const judgeableStack = (stack: Record<string, unknown>) =>
  normalizeStackInput(structuredClone(stack)) as Record<string, unknown>;

const BULK = (confirmText: string) => ({ type: 'grid', label: 'All', columns: ['title'], bulkActionDefs: [{ name: 'go', label: 'Go', confirmText }] });

describe('[#44108] judgeItemAlone — an entry with parts gives the verdict of the parts that need only the item', () => {
  it('a view: the pass over its own bulk action copy judges, the rest of the entry is named', () => {
    const result = judgeItemAlone({ name: 'invoice_views', list: BULK('Do {{ nope }}?') }, 'view', 'views');
    expect(idsOf(result.findings)).toContain('expression-invalid');
    expect(result.judgedParts.map((p) => p.rule)).toContain('validateStackExpressions');
    expect(result.judged).not.toContain('validateStackExpressions');
    expect(result.notJudged.find((n) => n.rule === 'validateStackExpressions')!.reads).toContain('objects');
  });

  it('an app: a suite member that reads only the app judges, a member that resolves against another collection is named with it', () => {
    const app = { name: 'sales', label: 'Sales', navigation: [{ id: 'n', type: 'dashboard', label: 'Board', dashboardName: 'board' }] };
    const result = judgeItemAlone(app, 'app', 'apps');
    const suite = result.notJudged.find((n) => n.rule === 'validateReferenceIntegrity')!;
    expect(suite.parts!.find((p) => p.part === 'validateNavTargetRefs')!.reads).toEqual(expect.arrayContaining(['apps', 'dashboards']));
    const judgedMembers = result.judgedParts.filter((p) => p.rule === 'validateReferenceIntegrity').map((p) => p.part);
    expect(judgedMembers.length).toBeGreaterThan(0);
    expect(judgedMembers.filter((member) => suite.parts!.some((p) => p.part === member))).toEqual([]);
  });

  it('a rule that walks many collections judges the item in one of them', () => {
    const board = { name: 'board', label: 'Board', widgets: [{ id: 'w', type: 'metric', dataset: 'd', values: ['v'], filter: { owner: '{bogus_token}' } }] };
    const result = judgeItemAlone(board, 'dashboard', 'dashboards');
    expect(idsOf(result.findings)).toContain('filter-token-unknown');
    expect(result.judged).toContain('validateFilterTokens');
  });
});

describe('[#44108] judgeItemAlone — no finding is made up from an item alone', () => {
  // Each run of the table over the one-item stack DOES raise the id: the name
  // resolves to nothing there. In its app it may resolve.
  it.each([
    ['app', { name: 'sales', label: 'Sales', navigation: [{ id: 'n', type: 'dashboard', label: 'B', dashboardName: 'board' }] }, 'nav-target-unresolved'],
    ['dashboard', { name: 'board', label: 'B', widgets: [{ id: 'w', type: 'metric', dataset: 'd', values: ['v'] }] }, 'widget-dataset-unknown'],
    ['object', { name: 'line', label: 'L', fields: { inv: { type: 'lookup', label: 'I', reference: 'invoice' } } }, 'object-reference-unknown'],
    ['object', { name: 'line', label: 'L', requiredPermissions: ['close_books'], fields: { t: { type: 'text', label: 'T' } } }, 'capability-reference-unknown'],
    ['flow', { name: 'f', label: 'F', type: 'autolaunched', nodes: [{ id: 's', type: 'start', label: 'S', config: { objectName: 'invoice', triggerType: 'record-after-create' } }], edges: [] }, 'flow-trigger-unknown-object'],
  ])('%s: a reference to the rest of the app is not judged (%#)', (type, item, rule) => {
    const result = judgeItemAlone(item, type, SINGULAR_TO_PLURAL[type]);
    expect(idsOf(wholeRun(result.stack))).toContain(rule);
    expect(idsOf(result.findings)).not.toContain(rule);
  });

  it('an object that reads another object is not judged by a rule that reads objects alone', () => {
    const tree = (object?: string) => ({
      name: 'invoice', label: 'Invoice', fields: { title: { type: 'text', label: 'T' } },
      listViews: { t: { type: 'tree', label: 'T', columns: ['title'], ...(object ? { data: { provider: 'object', object } } : {}) } },
    });
    const other = judgeItemAlone(tree('account'), 'object', 'objects');
    expect(other.notJudged.find((n) => n.rule === 'validateFunctionalCompleteness')).toEqual({
      rule: 'validateFunctionalCompleteness', reads: ['objects'], otherItems: true,
    });
    expect(judgeItemAlone(tree(), 'object', 'objects').judged).toContain('validateFunctionalCompleteness');
  });

  // Without a name of its own the item still names others, and the rule still
  // finds nothing under those names in a one-item stack: its silence is no verdict.
  it.each([['no name', undefined], ['a name that is not a string', 5]])('an object with %s that reads another object is not judged by that rule either', (_, name) => {
    const nameless = {
      ...(name === undefined ? {} : { name }), label: 'Invoice',
      fields: { title: { type: 'text', label: 'T' }, account: { type: 'lookup', label: 'A', reference: 'account' } },
      listViews: { t: { type: 'tree', label: 'T', columns: ['title'], data: { provider: 'object', object: 'account' } } },
    };
    const result = judgeItemAlone(nameless, 'object', 'objects');
    expect(result.judged).not.toContain('validateFunctionalCompleteness');
    expect(result.notJudged.find((n) => n.rule === 'validateFunctionalCompleteness')).toEqual({
      rule: 'validateFunctionalCompleteness', reads: ['objects'], otherItems: true,
    });
  });

  // The two `view` bodies the metadata door takes and a stack's `views` does not.
  const LIST = { type: 'grid', columns: ['title'], data: { provider: 'object', object: 'task' } };
  const STANDALONE: Array<[string, Record<string, unknown>, (list: object) => Record<string, unknown>]> = [
    ['a ViewItem record', { name: 'task.all', object: 'task', viewKind: 'list', label: 'All', config: LIST }, (list) => ({ name: 'task.all', object: 'task', viewKind: 'list', label: 'All', config: list })],
    ['a flattened overlay', { name: 'task.mine', object: 'task', viewKind: 'list', ...LIST }, (list) => ({ name: 'task.mine', object: 'task', viewKind: 'list', ...list })],
    // The body `commands/meta/register-draft.test.ts` registers from a `view.json`.
    ['the overlay `os meta register` is tested with', { name: 'task_list', label: 'Tasks', object: 'task', viewKind: 'list', columns: [{ field: 'name', label: 'Name' }] }, (list) => ({ name: 'task_list', object: 'task', viewKind: 'list', ...list })],
  ];
  it.each(STANDALONE)('a view: %s the metadata door takes gets no finding for standing outside a container', (_, body, around) => {
    expect(getMetadataTypeSchema('view')!.safeParse(body).success).toBe(true);
    const result = judgeItemAlone(structuredClone(body), 'view', 'views');
    expect(idsOf(wholeRun(result.stack))).toContain('view-container-shape');
    expect(result.findings).toEqual([]);
    expect(result.notJudged.find((n) => n.rule === 'validateViewContainers')).toEqual({
      rule: 'validateViewContainers', reads: ['views'], placement: true,
    });
    expect(result.conventionsApply).toBe(false);
    expect(result.familiesNotRun.map((f) => f.family)).toContain('per-entry conventions');
    // Its own faults are found, at their own path.
    const faulty = judgeItemAlone(around({ ...LIST, filter: { owner: '{bogus_token}' } }), 'view', 'views');
    expect(idsOf(faulty.findings)).toEqual(['filter-token-unknown']);
  });

  it('a view container is a stack entry: it is judged where it stands', () => {
    const result = judgeItemAlone({ name: 'task_views', list: LIST }, 'view', 'views');
    expect(result.judged).toContain('validateViewContainers');
    expect(result.conventionsApply).toBe(true);
    expect(idsOf(judgeItemAlone({ name: 'task_views', listViews: {} }, 'view', 'views').findings)).toContain('view-container-shape');
  });

  // `stackFormOf` knows `view` alone. A second type whose door takes what its
  // collection refuses needs a stack form there.
  it('`view` is the one type whose metadata door is wider than its stack collection', () => {
    const inner = (schema: any): any => {
      let at = schema;
      for (let i = 0; i < 20; i++) {
        const def = at?._zod?.def;
        if (def?.innerType) at = def.innerType;
        else if (def?.type === 'pipe') at = def.in._zod.def.type === 'transform' ? def.out : def.in;
        else if (def?.type === 'lazy') at = def.getter();
        else break;
      }
      return at;
    };
    const keysOf = (schema: any): string => Object.keys(inner(schema)?.shape ?? {}).sort().join();
    const entryOf = (collection: any): any => {
      const def = inner(collection)?._zod?.def;
      return def?.element ?? def?.options?.map(inner).find((o: any) => o?._zod?.def?.element)?._zod.def.element;
    };
    const stackShape = inner(ObjectStackDefinitionSchema).shape;
    const wider: string[] = [];
    let compared = 0;
    for (const [type, stackKey] of Object.entries(SINGULAR_TO_PLURAL)) {
      const door = getMetadataTypeSchema(type);
      if (!door) continue;
      compared++;
      const entry = keysOf(entryOf(stackShape[stackKey]));
      if (entry === '' || entry !== keysOf(door)) wider.push(type);
    }
    expect(compared).toBeGreaterThan(30);
    expect(wider).toEqual(['view']);
  });

  it('an action judged without its twin gets the verdict its own body has', () => {
    const copy = (capabilities: string[]) => ({
      name: 'sync', label: 'Sync', type: 'script',
      body: { language: 'js', source: "await ctx.api.object('task').insert({ title: 'x' });", capabilities },
    });
    const object = (capabilities: string[]) => ({ name: 'task', label: 'Task', fields: { title: { type: 'text', label: 'T' } }, actions: [copy(capabilities)] });
    const capability = (findings: ReturnType<typeof wholeRun>) => findings.filter((f) => /capabilit/.test(f.rule));
    const ungranted = capability(judgeItemAlone(object([]), 'object', 'objects').findings);
    expect(ungranted.map((f) => f.path)).toEqual(['objects[0].actions[0].body.capabilities']);
    // The merged copy `defineStack` makes is the same action: the app reports it once.
    const merged = capability(wholeRun(judgeableStack({ objects: [object([])], actions: [{ ...copy([]), objectName: 'task' }] })));
    expect(merged.map((f) => [f.rule, f.message])).toEqual(ungranted.map((f) => [f.rule, f.message]));
    expect(capability(judgeItemAlone(object(['api.write']), 'object', 'objects').findings)).toEqual([]);
  });

  it('siblingsOf: one other item per name the item mentions, which refers back to it', () => {
    const [sibling, ...rest] = siblingsOf({ name: 'line', label: 'A line', fields: { inv: { reference: 'invoice' } } });
    expect(rest).toEqual([]);
    expect(sibling).toEqual({ name: 'invoice', label: 'A line', fields: { inv: { reference: 'line' } } });
    expect(siblingsOf({ label: 'A line', fields: { inv: { reference: 'invoice' } } })).toEqual([
      { name: 'invoice', label: 'A line', fields: { inv: { reference: 'unnamed_item' } } },
    ]);
  });

  // The declaration at each read (`subjectCollection`) is what lets a rule be
  // judged here; this holds it to what the rule does in an app, over the whole
  // table, with a fault planted at every place an item has one to plant.
  it('whatever is reported of an item, the whole app reports of it too', { timeout: 60_000 }, () => {
    const APP: Record<string, any> = {
      objects: [
        { name: 'account', label: 'Account', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' }, parent: { type: 'lookup', label: 'Parent', reference: 'account' } } },
        {
          name: 'invoice', label: 'Invoice', sharingModel: 'private',
          fields: { title: { type: 'text', label: 'Title' }, account: { type: 'lookup', label: 'Account', reference: 'account' }, status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open', color: 'red' }] } },
          validations: [{ name: 'code', type: 'format', field: 'title', regex: '^A', message: 'No' }],
          actions: [{ name: 'close', label: 'Close', type: 'script', body: { language: 'js', source: 'return 1;', capabilities: [] } }],
          listViews: { all: { type: 'grid', label: 'All', columns: ['title'], filter: { status: 'open' } } },
        },
      ],
      objectExtensions: [{ extend: 'invoice', fields: { note: { type: 'text', label: 'Note' } } }],
      views: [{ name: 'invoice_views', objectName: 'invoice', list: BULK('Do it?') }],
      actions: [{ name: 'purge', label: 'Purge', objectName: 'invoice', type: 'script', locations: ['record_page'], body: { language: 'js', source: 'return 2;', capabilities: [] } }],
      hooks: [{ name: 'stamp', object: 'invoice', events: ['beforeInsert'], body: { language: 'js', source: 'ctx.input.title = "x";', capabilities: [] } }],
      datasets: [{ name: 'invoices', label: 'Invoices', object: 'invoice', dimensions: [{ name: 'status', label: 'Status', field: 'status' }], measures: [{ name: 'n', label: 'N', aggregate: 'count' }] }],
      dashboards: [{ name: 'board', label: 'Board', widgets: [{ id: 'w', type: 'metric', title: 'W', dataset: 'invoices', values: ['n'], filter: { status: 'open' } }] }],
      apps: [{ name: 'sales', label: 'Sales', navigation: [{ id: 'n', type: 'object', label: 'Invoices', objectName: 'invoice', visible: 'true' }, { id: 'b', type: 'dashboard', label: 'Board', dashboardName: 'board' }] }],
      permissions: [{ name: 'clerk', label: 'Clerk', objects: { invoice: { allowRead: true } } }],
      pages: [{
        name: 'desk', label: 'Desk', type: 'home', variables: [{ name: 'picked', type: 'string' }],
        regions: [{ name: 'main', components: [
          { type: 'element:text', visibleWhen: "page.picked != ''", properties: { content: 'Hello' } },
          { type: 'element:button', label: 'Go', properties: { label: 'Go' } },
        ] }],
      }],
      flows: [{ name: 'f', label: 'F', type: 'autolaunched', nodes: [{ id: 's', type: 'start', label: 'S' }, { id: 'e', type: 'end', label: 'E' }], edges: [{ id: 'a', source: 's', target: 'e', condition: 'true' }] }],
    };
    // View bodies no stack holds: the app they are compared with holds the same
    // list view in a container.
    const STANDALONE_VIEWS = STANDALONE.map(([, body]) => body);
    const FAULTS = ['{bogus_token}', 'role_x', '1 +', '[', { $or: [] }, undefined];
    const leaves = (node: unknown, at: string[] = []): string[][] =>
      node && typeof node === 'object'
        ? Object.entries(node).flatMap(([key, child]) => [[...at, key], ...leaves(child, [...at, key])])
        : [];
    const saidOf = (f: { severity: string; rule: string; message: string; hint: string }) => JSON.stringify([f.severity, f.rule, f.message, f.hint]);

    const reported = new Set<string>();
    const madeUp: string[] = [];
    for (const [stackKey, items] of Object.entries(APP)) {
      if (stackKey === 'objectExtensions') continue;
      const type = Object.keys(SINGULAR_TO_PLURAL).find((t) => SINGULAR_TO_PLURAL[t] === stackKey)!;
      [...items, ...(stackKey === 'views' ? STANDALONE_VIEWS : [])].forEach((item: any, i: number) => {
        for (const path of leaves(item)) {
          if (path.length === 1 && path[0] === 'name') continue;
          for (const fault of FAULTS) {
            const faulty = structuredClone(item);
            const owner = path.slice(0, -1).reduce((node: any, key) => node[key], faulty);
            // A value is replaced by its own kind: several rules throw on a list
            // or a reference that is of another, in a project run as well.
            const kindOf = (value: unknown) => (Array.isArray(value) ? 'list' : value && typeof value === 'object' ? 'record' : 'scalar');
            if (fault !== undefined && kindOf(owner[path.at(-1)!]) !== kindOf(fault)) continue;
            if (fault === undefined && Array.isArray(owner)) owner.splice(Number(path.at(-1)), 1);
            else if (fault === undefined) delete owner[path.at(-1)!];
            else owner[path.at(-1)!] = structuredClone(fault);
            const result = judgeItemAlone(faulty, type, stackKey);
            if (result.findings.length === 0) continue;
            const entry = stackFormOf(faulty, stackKey) ?? faulty;
            const app = judgeableStack({ ...APP, [stackKey]: i < items.length ? items.map((other: any, j: number) => (j === i ? entry : other)) : [...items, entry] });
            const said = new Set(wholeRun(app).map(saidOf));
            for (const f of result.findings) {
              reported.add(f.rule);
              if (!said.has(saidOf(f))) madeUp.push(`${type} ${path.join('.')} ${JSON.stringify(fault)}: ${f.rule} ${f.message}`);
            }
          }
        }
      });
    }
    expect(madeUp).toEqual([]);
    // Not vacuous: rules of several families did report.
    for (const rule of ['filter-token-unknown', 'filter-empty-combinator', 'security-role-word', 'expression-invalid', 'visibility-predicate-syntax', 'validation-rule-regex-uncompilable']) {
      expect([...reported]).toContain(rule);
    }
  });
});
