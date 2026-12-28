// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21464] Every `z.unknown()` member across `ComponentPropsMap` is typed, or
 * is listed here with its recorded reason — the family close-out pin.
 *
 * ## The defect class this file holds
 *
 * A member a renderer reads with a fixed shape, declared `z.unknown()` on its
 * page-component row, accepts any value at the component-props door, and the
 * renderer answers an off-shape value with a silent default. #21445 closed the
 * `object-grid` row's seven; this file enumerates the whole map, so the next
 * such member is caught by a test instead of filed as a single point.
 *
 * ## What is pinned, and why each half
 *
 * - §1 THE ENUMERATION: a walk over every row (into arrays, record values,
 *   union arms, lazy schemas and catchalls) finds each `z.unknown()` member,
 *   and each one must be in {@link LEDGER} with a reason. A new one fails until
 *   it carries one. The other direction holds too: a ledger line whose member
 *   is no longer `z.unknown()` fails, so typing a member deletes its line and
 *   the ledger cannot outlive the debt it records.
 * - §2 EACH REASON IS CHECKED AGAINST THE SCHEMA, where it can be: a slot is a
 *   declared slot position, and a runner-forwarded member and a member held
 *   opaque each say so in their own `.describe()`.
 * - §3 THE WALK CAN FAIL: it finds a `z.unknown()` in every position it claims
 *   to walk, so a green §1 is not a walk that saw nothing.
 * - §4 THE MEMBERS THIS CARD TYPES: `navigation` on `object-map`,
 *   `object-gantt` and `object-tree` is the list view's
 *   `NavigationConfigSchema`, by identity, and refuses an off-shape value with
 *   the code AND the path; its ADR-0087 D3 entry is registered.
 * - §5 THE HOLD THIS FILE RECORDED, EXITED: `object-kanban`
 *   `conditionalFormatting` is the list view's own member, by identity, the
 *   same way (the S-kanban-cf stage).
 * - §6 THE CLOSE-OUT: no stage is declared and no line is `staged` — the last
 *   three forks are typed (the S-final stage), with a firing control.
 *
 * Later stages pin the members they type in their own file, beside this one:
 * the list family (`object-grid` `columns` / `fields` / `selection` /
 * `selectable` / `rowActions` / `bulkActions` / `batchActions`,
 * `object-kanban` `columns`, `object-calendar` `calendar`) in
 * `component-list-family-typed-members.pin.test.ts` — `object-grid` `columns`
 * since stage 5, which exited its hold once objectui retired the grid's read of
 * a column `options`. The form family (`object-form` `contentLayout` /
 * `submitBehavior` / `navigateOnSuccess` / `mobile`) in
 * `component-form-family-typed-members.pin.test.ts`. The metric tile
 * (`object-metric` `aggregate` / `trend` / `drillDown` / `compareTo`) in
 * `component-metric-family-typed-members.pin.test.ts`. The objectui-held
 * contracts the last stage could type (`object-gantt` `markers`,
 * `object-timeline` `mapping`, and the field-name `fields` of `object-form`
 * and `object-master-detail-form`) in
 * `component-objectui-held-typed-members.pin.test.ts`; that stage held the
 * other five as forks, and the maintainer ruled all five. Two were typed in
 * the S-forms stage — the form's `customFields` and both forms' `sections` —
 * and are pinned in `component-form-custom-fields-sections-typed.pin.test.ts`;
 * the last three in the S-final stage — the drill-down's `report`, the
 * timeline's `items` and the action containers' members — and are pinned in
 * `component-report-items-action-members-typed.pin.test.ts`. The predicate
 * ASTs, the runner-forwarded members, the filters and the timeline entry's
 * opaque `content` inside those shapes are lines here, each with its reason.
 * The one member this ledger held for a ruling,
 * `object-kanban` `conditionalFormatting`, exited its hold once objectui's
 * kanban declared the list view's rule as its only dialect, and is pinned
 * in §5 below, where its hold was recorded.
 *
 * ## The STAGED reason is debt, not a verdict — and the debt is paid
 *
 * A `staged` member WAS read with a fixed shape by its renderer, its
 * reader cited on its line, and typing it was a later stage of #21464's
 * close-out (the census found more than one reviewable PR's worth), each stage
 * preceded by its own census of authored writers. The ledger could only lose
 * `staged` lines: a stage that typed a member deleted its line here (§1's
 * second half enforces that), and ⛔ a NEW renderer-read member is typed, never
 * added as `staged`.
 *
 * A `fork` line was a member the stage that owned it measured and did NOT type
 * under the stop valve: its contract had two or more viable shapes that no
 * ruling decided, so the line named the shapes (§2 checked there were at least
 * two) and the fork went to the card with its census. All five were ruled
 * (decision card #21704), and the S-final stage typed the last three.
 *
 * So {@link STAGES} is EMPTY, and §6 pins that: no member across the map is
 * staged. The machinery stays, so a line that tried to come back as `staged`
 * would have no stage to name and could not compile.
 *
 * ## The OPAQUE reason
 *
 * An `opaque` member is read with a fixed shape, and a RULING keeps it
 * unjudged on its row until a writer appears — the timeline feed entry's
 * `content` (child schema nodes), which the ruling on #21704's fork 4 holds
 * opaque rather than making it a slot position the page walks visit. The line
 * names the ruling record, and the member says so in its own `.describe()`
 * (§2).
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import {
  ComponentPropsMap,
  ObjectGanttPropsSchema,
  ObjectKanbanPropsSchema,
  ObjectMapPropsSchema,
  ObjectTreePropsSchema,
  pageComponentSlotPositions,
} from './component.zod';
import { ListViewSchema, NavigationConfigSchema } from './view.zod';
import { MIGRATIONS_BY_MAJOR } from '../migrations/registry';

// ───────────────────────────────────────────────────────────────────────────
// The walk
// ───────────────────────────────────────────────────────────────────────────

/** One `z.unknown()` member: its path inside the row, and the `.describe()` nearest it. */
interface UnknownMember {
  readonly path: string;
  readonly describe: string | undefined;
}

/** Wrapper types whose `innerType` is the member itself. */
const WRAPPERS = new Set(['optional', 'nullable', 'default', 'prefault', 'readonly', 'catch', 'nonoptional']);

/**
 * Every `z.unknown()` member reachable from `schema`. Paths spell an array
 * element `[]`, a record value `{}` and an object catchall `.*`; union arms are
 * walked without an index, so two arms carrying one key name one member.
 */
function unknownMembers(schema: unknown): UnknownMember[] {
  const found: UnknownMember[] = [];
  const onPath = new Set<unknown>();
  const visit = (node: unknown, path: string, describe: string | undefined): void => {
    const s = node as { _zod?: { def?: Record<string, any> }; description?: string } | undefined;
    const def = s?._zod?.def;
    if (!def || onPath.has(def)) return;
    const here = s!.description ?? describe;
    if (def.type === 'unknown') {
      found.push({ path, describe: here });
      return;
    }
    onPath.add(def);
    if (WRAPPERS.has(def.type)) visit(def.innerType, path, here);
    else if (def.type === 'pipe') visit(def.in, path, here);
    else if (def.type === 'lazy') visit(def.getter(), path, here);
    else if (def.type === 'array') visit(def.element, `${path}[]`, undefined);
    else if (def.type === 'record') visit(def.valueType, `${path}{}`, undefined);
    else if (def.type === 'union') for (const arm of def.options) visit(arm, path, undefined);
    else if (def.type === 'intersection') {
      visit(def.left, path, undefined);
      visit(def.right, path, undefined);
    } else if (def.type === 'object') {
      for (const [key, member] of Object.entries(def.shape as Record<string, unknown>)) {
        visit(member, path ? `${path}.${key}` : key, undefined);
      }
      if (def.catchall) visit(def.catchall, `${path}.*`, undefined);
    }
    onPath.delete(def);
  };
  visit(schema, '', undefined);
  return found;
}

// ───────────────────────────────────────────────────────────────────────────
// The ledger
// ───────────────────────────────────────────────────────────────────────────

/**
 * The stages the remaining renderer-read members are typed in, by row family.
 * Each stage runs its own census of authored writers first; a narrowing that
 * would refuse a measured writer is reported, not shipped.
 */
const STAGES = {} as const satisfies Record<string, string>;
type Stage = keyof typeof STAGES;

type Reason =
  /** A child-component list; every child is judged at its own node by the walks that read `pageComponentSlotPositions()`. */
  | { readonly kind: 'slot' }
  /** Handed to the action runner verbatim; checked: the member's own `.describe()` says so. */
  | { readonly kind: 'runner' }
  /** Record rows or field values: their shape is the bound object's fields, which no page-component row can know. */
  | { readonly kind: 'records' }
  /** A member of a schema another file owns and judges, carried here by reference. */
  | { readonly kind: 'shared'; readonly owner: string; readonly why: string }
  /** The renderer takes any value on purpose. */
  | { readonly kind: 'any-value'; readonly why: string }
  /** A deliberately open bag: the declared members are typed, the rest pass through. */
  | { readonly kind: 'open-bag'; readonly why: string }
  /**
   * Read with a fixed shape, and held unjudged on its row by a ruling until a
   * writer appears (`ruling` names the record); checked: the member's own
   * `.describe()` says it is held opaque.
   */
  | { readonly kind: 'opaque'; readonly ruling: string; readonly why: string }
  /**
   * Read with a fixed shape by a renderer (`reader`); typing it is a named later
   * stage. A `fork` line also names the viable shapes no ruling has chosen
   * between (`shapes`).
   */
  | { readonly kind: 'staged'; readonly stage: Stage; readonly reader: string; readonly shapes?: readonly string[] };

const EXPRESSION_AST: Reason = {
  kind: 'shared',
  owner: 'shared/expression.zod.ts `ExpressionSchema.ast`',
  why: 'the engine-native AST `objectstack compile` fills beside `source` — opaque at the spec layer by design; each engine validates its own shape',
};
// `HTTP_REQUEST` — the `data.read.params{}` / `data.read.body` /
// `data.write.*` members `HttpRequestSchema` carried into every record-source
// block — left this ledger with the view-level `api` data source (ADR-0049,
// maintainer ruling 2026-10-12 letter C): the `api` arm of `ViewDataSchema` is
// retired, so no `data` member reaches a request block any more.
const INLINE_JSON_SCHEMA: Reason = {
  kind: 'shared',
  owner: 'ui/view.zod.ts `ViewDataSchema` (`provider: \'schema\'`)',
  why: 'an inline JSON Schema (Draft 2020-12) document: its keywords are JSON Schema\'s, not this spec\'s',
};
const BULK_OPTION_ENTRY: Reason = {
  kind: 'shared',
  owner: 'ui/bulk-action.zod.ts `BulkActionDefSchema` `params[].options[]`',
  why: 'a deliberately open option entry (`.passthrough()`): the widget reads `color` / `icon` / `disabled` / `visibleWhen` beyond the declared `{ label, value }` pair',
};
const FILTER_CONDITION: Reason = {
  kind: 'shared',
  owner: 'data/filter.zod.ts `FilterConditionSchema`',
  why: 'a summary field\'s roll-up `filter` is a query `where` condition: each key names a field of the CHILD object and each value is its comparand, which the filter schema judges with its own refinement (`checkFilterConditionComparands`) and no page-component row can know',
};
const REPORT_RUNTIME_FILTER: Reason = {
  kind: 'shared',
  owner: 'ui/report.zod.ts `ReportSchema.runtimeFilter` / `JoinedReportBlockSchema.runtimeFilter` (`analyticsCarrierFilter`, over data/filter.zod.ts `FilterConditionSchema`)',
  why: 'a report\'s render-time scope filter is a query `where` condition over its dataset: each key names a field and each value is its comparand, which the filter schema and the analytics carrier\'s own refinement judge and no page-component row can know',
};
const RECORDS: Reason = { kind: 'records' };
const SLOT: Reason = { kind: 'slot' };
const RUNNER: Reason = { kind: 'runner' };

/**
 * The objectui read points a line's reason rests on are recorded in
 * `liveness/page.json`, row `regions`.
 */
const LEDGER = new Map<string, Reason>();
const on = (types: readonly string[], paths: readonly string[], reason: Reason): void => {
  for (const type of types) for (const path of paths) LEDGER.set(`${type} ${path}`, reason);
};

// `onSuccess` left this list when the rows took `ActionSchema`'s own
// post-success block, and `operation` when they took the action's own
// `operation` enum (`component-action-row-on-success-executor.test.ts`);
// `patch` left it when they took the action's own record of field values,
// and has since retired from every row outright
// (`component-action-row-patch-retirement.test.ts`).
const ACTION_RUNNER_PATHS = ['params', 'bodyExtra', 'bodyShape', 'toast', 'resultDialog'];
// [#22444] `list-view` is the list view itself, so its `data` member is the
// same view data source by reference.
const VIEW_DATA_TYPES = ['object-grid', 'object-map', 'object-gantt', 'object-tree', 'list-view'];

// Composition slots.
on(['page:tabs', 'page:accordion'], ['items[].children[]'], SLOT);
on(['page:card'], ['children[]', 'footer[]'], SLOT);
on(['page:footer', 'page:sidebar', 'page:section'], ['children[]'], SLOT);

// The engine AST beside every evaluated expression's `source`.
on(['page:tabs'], ['items[].visibleWhen.ast'], EXPRESSION_AST);
on(['record:alert', 'action:group', 'action:menu'], ['visible.ast'], EXPRESSION_AST);
// The S-final stage: each `action:group` / `action:menu` member carries the
// rows' own `visible` / `disabled` predicate.
on(['action:group', 'action:menu'], ['actions[].visible.ast', 'actions[].disabled.ast'], EXPRESSION_AST);
on(['action:button', 'action:icon'], ['visible.ast', 'disabled.ast'], EXPRESSION_AST);
on(['record:line_items'], ['columns[].visibleWhen.ast', 'columns[].readonlyWhen.ast', 'columns[].requiredWhen.ast'], EXPRESSION_AST);
on(['object-master-detail-form'], ['details[].columns[].visibleWhen.ast', 'details[].columns[].readonlyWhen.ast', 'details[].columns[].requiredWhen.ast'], EXPRESSION_AST);
// [#24798] A bulk def's `confirmText` is a `template` slot, so its envelope
// carries the same engine AST beside `source`.
on(['object-grid', 'list-view'], ['conditionalFormatting[].condition.ast', 'bulkActionDefs[].visible.ast', 'bulkActionDefs[].confirmText.ast'], EXPRESSION_AST);
on(['object-kanban'], ['conditionalFormatting[].condition.ast'], EXPRESSION_AST);
// [#24814] An action row's `confirmText` / `successMessage` / `errorMessage`
// is a `template` slot too, so each envelope carries the engine AST beside
// `source` — on the two button rows and on each container member.
const ACTION_COPY_AST = ['confirmText.ast', 'successMessage.ast', 'errorMessage.ast'];
on(['action:button', 'action:icon'], ACTION_COPY_AST, EXPRESSION_AST);
on(['action:group', 'action:menu'], ACTION_COPY_AST.map((path) => `actions[].${path}`), EXPRESSION_AST);
// The S-forms stage: an inline form field (`customFields[]`, and a section's
// inline entry) and the form view's `{ field }` entry carry the three `*When`
// predicates, an option's `visibleWhen` and a grid column's three rules; a
// section carries its own `visibleWhen`.
const FORM_FIELD_AST_PATHS = [
  'visibleWhen.ast', 'readonlyWhen.ast', 'requiredWhen.ast', 'options[].visibleWhen.ast',
  'columns[].visibleWhen.ast', 'columns[].readonlyWhen.ast', 'columns[].requiredWhen.ast',
];
on(['object-form'], FORM_FIELD_AST_PATHS.map((p) => `customFields[].${p}`), EXPRESSION_AST);
on(['object-form', 'object-master-detail-form'], [
  'sections[].visibleWhen.ast', ...FORM_FIELD_AST_PATHS.map((p) => `sections[].fields[].${p}`),
], EXPRESSION_AST);

// The action blocks' runner-forwarded members — and, since the S-final stage,
// each `action:group` / `action:menu` member's, which the container forwards
// the same way (`buildActionGroupMember` / `buildActionMenuMember`).
on(['action:button', 'action:icon'], ACTION_RUNNER_PATHS, RUNNER);
on(['action:group', 'action:menu'], ACTION_RUNNER_PATHS.map((p) => `actions[].${p}`), RUNNER);

// The data-source binding every record-source block shares.
on(VIEW_DATA_TYPES, ['data.items[]'], RECORDS);
on(VIEW_DATA_TYPES, ['data.schema{}'], INLINE_JSON_SCHEMA);

// Record rows and field values.
on(['object-grid', 'object-map', 'object-gantt', 'object-tree'], ['staticData[]'], RECORDS);
on(['object-kanban', 'object-timeline'], ['data[]'], RECORDS);
on(['object-calendar'], ['data[]', 'staticData[]'], RECORDS);
on(['object-form', 'object-master-detail-form'], ['initialValues{}', 'initialData{}'], RECORDS);
on(['object-grid', 'list-view'], ['bulkActionDefs[].patch{}', 'bulkActionDefs[].params[].default'], RECORDS);
// A page action row's `patch` has no line: it is a `retiredKey()` tombstone
// (the route writes the named action's own `patch`), so the row holds no
// record of field values to list (`component-action-row-patch-retirement.test.ts`).
// A static board's card is a record row: `id` and `title` are typed, the rest
// is the row's own values (the kanban's lane bucketing keeps them verbatim).
on(['object-kanban'], ['columns[].cards[].*'], RECORDS);
on(['object-grid', 'list-view'], ['bulkActionDefs[].params[].options[].*'], BULK_OPTION_ENTRY);
on(['object-form'], ['customFields[].summaryOperations.filter{}'], FILTER_CONDITION);
on(['object-form', 'object-master-detail-form'], ['sections[].fields[].summaryOperations.filter{}'], FILTER_CONDITION);
// The S-final stage: the drill-down's `report` is `ReportSchema`, by reference,
// and carries the report's own render-time filter on the report and on each
// joined block.
on(['object-metric'], ['drillDown.report.runtimeFilter{}', 'drillDown.report.blocks[].runtimeFilter{}'], REPORT_RUNTIME_FILTER);

// The rest, one line each.
on(['element:definition-list'], ['items[].description'], {
  kind: 'any-value',
  why: 'shown as-is — a string or number as text, an object as JSON (the definition list\'s `toText`)',
});
on(['object-grid'], ['pagination.*'], {
  kind: 'open-bag',
  why: '`z.looseObject` on purpose: `pageSize` and `pageSizeOptions` are typed and are the only members a read point names; the member\'s own docblock records why the bag stays open',
});

// Held opaque by a ruling. A timeline feed entry's `content` is child schema
// nodes the entry draws below its description (through `renderChildren`); the
// ruling on the decision card #21704's fork 4
// (letter B) keeps it unjudged on this row rather than making it a slot
// position the page walks visit, until a writer appears — the census found
// none.
on(['object-timeline'], ['items[].content'], {
  kind: 'opaque',
  ruling: 'decision card on the five members the last typing stage stopped on, fork 4, letter B (record 5979239990)',
  why: 'child schema nodes no measured writer authors; it becomes a slot position the page walks judge once one does',
});

/** Every `z.unknown()` member of every row, keyed as the ledger keys it. */
function census(): Map<string, UnknownMember> {
  const members = new Map<string, UnknownMember>();
  for (const [type, row] of Object.entries(ComponentPropsMap)) {
    for (const member of unknownMembers(row)) members.set(`${type} ${member.path}`, member);
  }
  return members;
}

// ───────────────────────────────────────────────────────────────────────────
// §1 the enumeration
// ───────────────────────────────────────────────────────────────────────────

describe('§1 every `z.unknown()` member across ComponentPropsMap is typed, or listed with its reason', () => {
  it('no `z.unknown()` member is missing from the ledger', () => {
    const unlisted = [...census().keys()].filter((key) => !LEDGER.has(key));
    expect(
      unlisted,
      'A `z.unknown()` member with no recorded reason. A member a renderer reads with a fixed shape is TYPED '
      + '(by reference where a schema already declares it, otherwise to the renderer\'s read point, recorded in '
      + '`liveness/page.json` row `regions`); a member handed verbatim to a runner keeps `z.unknown()` with that reason in its '
      + '`.describe()` and a `runner` line here.',
    ).toEqual([]);
  });

  it('no ledger line outlives its member — a typed member deletes its line', () => {
    const members = census();
    expect([...LEDGER.keys()].filter((key) => !members.has(key))).toEqual([]);
  });

  it('reaches every row: the walk visits the whole map', () => {
    // LIT CONTROL for the two above: a walk that saw no rows would pass both
    // only if the ledger were empty, and it is not.
    expect(LEDGER.size).toBeGreaterThan(0);
    expect(census().size).toBe(LEDGER.size);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// §2 each reason, checked against the schema where it can be
// ───────────────────────────────────────────────────────────────────────────

describe('§2 each recorded reason holds', () => {
  const members = census();
  const entries = [...LEDGER.entries()];

  it('a `slot` member is a declared slot position', () => {
    const positions = new Set(pageComponentSlotPositions().filter((p) => !p.retired)
      .map((p) => (p.panelKey ? `${p.key}[].${p.panelKey}` : p.key)));
    const notSlots = entries
      .filter(([, reason]) => reason.kind === 'slot')
      .map(([key]) => key)
      .filter((key) => !positions.has(key.slice(key.indexOf(' ') + 1).replace(/\[\]$/, '')));
    expect(notSlots).toEqual([]);
  });

  it('a `runner` member says so in its own `.describe()`', () => {
    const silent = entries
      .filter(([, reason]) => reason.kind === 'runner')
      .map(([key]) => key)
      .filter((key) => !/forwarded to the runner/.test(members.get(key)?.describe ?? ''));
    expect(silent).toEqual([]);
  });

  it('a `staged` member names a declared stage and a reader', () => {
    for (const [key, reason] of entries) {
      if (reason.kind !== 'staged') continue;
      expect(Object.keys(STAGES), key).toContain(reason.stage);
      expect(reason.reader, key).toMatch(/\.tsx?:\d/);
    }
  });

  it('a `fork` line names the two or more shapes no ruling has chosen between, and only a fork does', () => {
    for (const [key, reason] of entries) {
      if (reason.kind !== 'staged') continue;
      if (reason.stage === 'fork') {
        expect(reason.shapes?.length ?? 0, key).toBeGreaterThanOrEqual(2);
        expect(new Set(reason.shapes).size, `${key}: each shape is a different one`).toBe(reason.shapes!.length);
      } else {
        expect(reason.shapes, key).toBeUndefined();
      }
    }
  });

  it('an `opaque` member says so in its own `.describe()`, and its line names the ruling that holds it', () => {
    const opaque = entries.filter(([, reason]) => reason.kind === 'opaque');
    // LIT CONTROL: the timeline entry's `content` is the one opaque line, so
    // the two checks below cannot pass over an empty set.
    expect(opaque.map(([key]) => key)).toEqual(['object-timeline items[].content']);
    for (const [key, reason] of opaque) {
      expect(members.get(key)?.describe ?? '', key).toMatch(/Held opaque/);
      expect(reason.kind === 'opaque' && reason.ruling, key).toMatch(/the five members the last typing stage stopped on/);
    }
  });

  it('a `shared` member really is the owner\'s: an `ast` beside a `source`', () => {
    for (const [key, reason] of entries) {
      if (reason !== EXPRESSION_AST) continue;
      expect(key, 'an expression-AST line names the `ast` member').toMatch(/\.ast$/);
    }
    // No `data.read.*` / `data.write.*` line may come back: the request block
    // left the record-source blocks with the retired view-level `api` source.
    for (const [key] of entries) {
      expect(key, 'a request-block member on a record-source block means the retired `api` arm is being undone').not.toMatch(/ data\.(read|write)\./);
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────
// §3 the walk can fail
// ───────────────────────────────────────────────────────────────────────────

describe('§3 the walk finds a `z.unknown()` in every position it claims to walk', () => {
  it('a plain member, an array element, a record value, a union arm, a lazy schema and a catchall', () => {
    const probe = z.object({
      plain: z.unknown().optional().describe('said here'),
      list: z.array(z.unknown()),
      bag: z.record(z.string(), z.unknown()),
      either: z.union([z.string(), z.object({ deep: z.unknown() })]),
      later: z.lazy(() => z.object({ inner: z.unknown() })),
      open: z.looseObject({ typed: z.string() }),
      typed: z.string(),
    });
    expect(unknownMembers(probe)).toEqual([
      { path: 'plain', describe: 'said here' },
      { path: 'list[]', describe: undefined },
      { path: 'bag{}', describe: undefined },
      { path: 'either.deep', describe: undefined },
      { path: 'later.inner', describe: undefined },
      { path: 'open.*', describe: undefined },
    ]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// §4 the members this card types
// ───────────────────────────────────────────────────────────────────────────

describe('§4 `navigation` on object-map / object-gantt / object-tree is the list view\'s NavigationConfigSchema', () => {
  const ROWS = [
    ['object-map', ObjectMapPropsSchema],
    ['object-gantt', ObjectGanttPropsSchema],
    ['object-tree', ObjectTreePropsSchema],
  ] as const;
  const BASE = { objectName: 'account' } as const;

  /** The issue codes and paths a refusal carries, so a refusal for the WRONG reason reds. */
  const issues = (result: z.ZodSafeParseResult<unknown>): { code: string; path: string }[] =>
    result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.') }));

  for (const [type, schema] of ROWS) {
    const row = () => ComponentPropsMap[type];

    it(`${type}: unwraps to NavigationConfigSchema — the same def`, () => {
      expect(schema.shape.navigation.unwrap()._zod.def).toBe(NavigationConfigSchema._zod.def);
    });

    it(`${type}: parses a navigation block to exactly what NavigationConfigSchema answers`, () => {
      const navigation = { mode: 'drawer', size: 'lg' };
      const r = row().safeParse({ ...BASE, navigation });
      expect(issues(r)).toEqual([]);
      expect(r.success && (r.data as { navigation?: unknown }).navigation)
        .toStrictEqual(NavigationConfigSchema.parse(navigation));
    });

    for (const mode of NavigationConfigSchema.shape.mode.unwrap().options) {
      it(`${type}: parses mode '${mode}'`, () => {
        expect(issues(row().safeParse({ ...BASE, navigation: { mode } }))).toEqual([]);
      });
    }

    const REFUSED: ReadonlyArray<readonly [label: string, navigation: unknown, code: string, path: string]> = [
      ['a number', 42, 'invalid_type', 'navigation'],
      ['a bare mode string', 'drawer', 'invalid_type', 'navigation'],
      ['an unknown mode', { mode: 'tab' }, 'invalid_value', 'navigation.mode'],
      ['an undeclared key', { mode: 'drawer', target: '_blank' }, 'unrecognized_keys', 'navigation'],
    ];
    for (const [label, navigation, code, path] of REFUSED) {
      it(`${type}: refuses ${label} — ${code} at ${path}`, () => {
        const r = row().safeParse({ ...BASE, navigation });
        expect(r.success).toBe(false);
        expect(issues(r)).toEqual([{ code, path }]);
      });
    }

    it(`${type}: an absent navigation stays absent`, () => {
      const r = row().safeParse(BASE);
      expect(issues(r)).toEqual([]);
      expect(r.success && r.data).not.toHaveProperty('navigation');
    });
  }

  it('is registered as the ADR-0087 D3 entry step 18 carries', () => {
    expect(MIGRATIONS_BY_MAJOR[18]!.semantic.map((s) => s.id)).toContain('ui-object-map-gantt-tree-navigation-typed');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// §5 the hold this ledger recorded, exited
// ───────────────────────────────────────────────────────────────────────────

describe('§5 `conditionalFormatting` on object-kanban is the list view\'s own member', () => {
  const row = () => ComponentPropsMap['object-kanban'];
  const BASE = { objectName: 'deal' } as const;
  const RULE = { condition: "record.priority == 'high'", style: { backgroundColor: '#fee2e2' } } as const;

  /** The issue codes and paths a refusal carries, so a refusal for the WRONG reason reds. */
  const issues = (result: z.ZodSafeParseResult<unknown>): { code: string; path: string }[] =>
    result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.') }));

  it('unwraps to the list view\'s member — the same array def', () => {
    expect(ObjectKanbanPropsSchema.shape.conditionalFormatting.unwrap()._zod.def)
      .toBe(ListViewSchema.shape.conditionalFormatting.unwrap()._zod.def);
  });

  // The census writers' two spellings of a condition — the bare CEL string and
  // the `{ dialect, source }` envelope — and an empty list.
  const ACCEPTED: ReadonlyArray<readonly [label: string, rules: unknown]> = [
    ['a string condition', [RULE]],
    ['an envelope condition', [{ condition: { dialect: 'cel', source: "record.owner == 'ann'" }, style: { color: 'red' } }]],
    ['an empty list', []],
  ];
  for (const [label, rules] of ACCEPTED) {
    it(`parses ${label} to exactly what the list view's member answers`, () => {
      const r = row().safeParse({ ...BASE, conditionalFormatting: rules });
      expect(issues(r)).toEqual([]);
      expect(r.success && (r.data as { conditionalFormatting?: unknown }).conditionalFormatting)
        .toStrictEqual(ListViewSchema.shape.conditionalFormatting.parse(rules));
    });
  }

  const REFUSED: ReadonlyArray<readonly [label: string, rules: unknown, found: ReadonlyArray<{ code: string; path: string }>]> = [
    ['a number', 42, [{ code: 'invalid_type', path: 'conditionalFormatting' }]],
    ['one rule not in a list', RULE, [{ code: 'invalid_type', path: 'conditionalFormatting' }]],
    ['a rule with no `style`', [{ condition: RULE.condition }], [{ code: 'invalid_type', path: 'conditionalFormatting.0.style' }]],
    ['a blank condition', [{ ...RULE, condition: '' }], [{ code: 'invalid_union', path: 'conditionalFormatting.0.condition' }]],
    ['a non-string style value', [{ ...RULE, style: { width: 5 } }], [{ code: 'invalid_type', path: 'conditionalFormatting.0.style.width' }]],
    ['the native rule', [{ field: 'priority', operator: 'equals', value: 'high', backgroundColor: '#fee2e2' }], [
      { code: 'invalid_union', path: 'conditionalFormatting.0.condition' },
      { code: 'invalid_type', path: 'conditionalFormatting.0.style' },
      { code: 'unrecognized_keys', path: 'conditionalFormatting.0' },
    ]],
    ['a colour beside `condition`', [{ condition: RULE.condition, backgroundColor: '#fee2e2' }], [
      { code: 'invalid_type', path: 'conditionalFormatting.0.style' },
      { code: 'unrecognized_keys', path: 'conditionalFormatting.0' },
    ]],
    ['a colour beside `style`', [{ ...RULE, textColor: 'red' }], [{ code: 'unrecognized_keys', path: 'conditionalFormatting.0' }]],
  ];
  for (const [label, rules, found] of REFUSED) {
    it(`refuses ${label}`, () => {
      const r = row().safeParse({ ...BASE, conditionalFormatting: rules });
      expect(r.success).toBe(false);
      expect(issues(r)).toEqual(found);
    });
  }

  it('an absent conditionalFormatting stays absent', () => {
    const r = row().safeParse(BASE);
    expect(issues(r)).toEqual([]);
    expect(r.success && r.data).not.toHaveProperty('conditionalFormatting');
  });

  it('is registered as the ADR-0087 D3 entry step 18 carries', () => {
    expect(MIGRATIONS_BY_MAJOR[18]!.semantic.map((s) => s.id)).toContain('ui-object-kanban-conditional-formatting-typed');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// §6 the close-out: no member is staged
// ───────────────────────────────────────────────────────────────────────────

describe('§6 the `z.unknown()` member sweep is closed out — every renderer-read member is typed, or listed with a standing reason', () => {
  it('no stage is declared, and no ledger line is `staged`', () => {
    expect(Object.keys(STAGES)).toEqual([]);
    expect([...LEDGER.entries()].filter(([, reason]) => reason.kind === 'staged').map(([key]) => key)).toEqual([]);
  });

  it('the members the last three forks held are typed: none of them is a `z.unknown()` any more', () => {
    const members = census();
    for (const key of ['object-metric drillDown.report', 'object-timeline items[]', 'action:group actions[]{}', 'action:menu actions[]{}']) {
      expect(members.has(key), key).toBe(false);
    }
    // FIRING CONTROL: the census does key a member this way — the timeline
    // entry's opaque `content` is one.
    expect(members.has('object-timeline items[].content')).toBe(true);
  });
});
