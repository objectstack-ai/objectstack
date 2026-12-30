// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * **Declared keys with no form row** (#19085).
 *
 * `field.relatedListFilter` and `object.validations` were DECLARED by the
 * served schema and offered by no form in {@link METADATA_FORM_REGISTRY}, so
 * the generic metadata form never rendered them and an author's only door was
 * the Source tab — free-text JSON, where a mis-spelled sibling key is written,
 * stored, and refused later by the runtime. The two rows landed with this
 * file; this pin keeps them, and keeps the FACE each one was given.
 *
 * ## Why a pin, when a reconciliation gate already exists
 *
 * `metadata-form-zod-reconciliation.test.ts` reconciles the two directions
 * asymmetrically, and only ONE of them at the top level:
 *
 * | direction | top level | nested lists |
 * |---|---|---|
 * | form-only (offered, not declared) | checked | checked |
 * | retired (offered, tombstoned) | checked | checked |
 * | zod-only (declared, not offered) | **unchecked** | checked (ledgerable) |
 *
 * So the class this card is about — a top-level key the Zod accepts and the
 * form does not offer — is exactly the one the gate does not read, which is
 * why both keys sat missing with every gate green. Closing that direction
 * generally is not a pin: at the commit that landed this file the top-level
 * zod-only set was **276 keys across the 17 forms**, each needing an offer or
 * a ledgered reason. That census is its own card; this file pins the two keys
 * measured on #19085 so they cannot silently regress in the meantime.
 *
 * ## The faces are load-bearing, not cosmetic
 *
 * `relatedListFilter` is pinned to `filter-condition` AND against
 * `filter-builder`. The two widgets speak different wires — `filter-builder`
 * consumes a rule ARRAY, while this key is a Query-DSL `FilterCondition`, an
 * object keyed by field with `$and`/`$or`/`$not` — so "upgrading" the row to
 * the visual builder would write metadata the runtime refuses, re-creating the
 * very trap the row closes. The negative half is therefore an assertion, not a
 * comment.
 */

import { describe, it, expect } from 'vitest';

import { METADATA_FORM_REGISTRY } from './metadata-form-registry';
import { ActionRefusalSchema, ActionTextSchema } from '../ui/action.zod';
import { HookSchema } from '../data/hook.zod';

type FormEntry = {
  field?: string;
  widget?: string;
  type?: string;
  colSpan?: number;
  language?: string;
  helpText?: string;
  visibleWhen?: string | { dialect?: string; source?: string };
  fields?: FormEntry[];
};

/**
 * Keys whose value is a canonical Query-DSL `FilterCondition` — an object
 * keyed by field with `$and`/`$or`/`$not`, NOT the rule array the visual
 * `filter-builder` writes. Named by key rather than resolved from the Zod so
 * the assertion below stays readable; both entries are pinned against their
 * schema declaration in `field.test.ts`.
 */
const FILTER_CONDITION_KEYS = new Set(['relatedListFilter', 'summaryOperations.filter']);

/** Every row of every registered form, at any depth, keyed by dotted path. */
function allRows(): Array<{ type: string; path: string; row: FormEntry }> {
  const out: Array<{ type: string; path: string; row: FormEntry }> = [];
  const walk = (type: string, entries: FormEntry[], prefix: string) => {
    for (const row of entries) {
      if (!row?.field) continue;
      const path = prefix ? `${prefix}.${row.field}` : row.field;
      out.push({ type, path, row });
      if (Array.isArray(row.fields)) walk(type, row.fields, path);
    }
  };
  for (const [type, form] of Object.entries(METADATA_FORM_REGISTRY)) {
    for (const section of ((form as any)?.sections ?? []) as Array<{ fields?: FormEntry[] }>) {
      walk(type, section.fields ?? [], '');
    }
  }
  return out;
}

/** Every top-level row of a form, across its sections. */
function topLevelRows(form: unknown): FormEntry[] {
  const rows: FormEntry[] = [];
  for (const section of ((form as any)?.sections ?? []) as Array<{ fields?: FormEntry[] }>) {
    for (const entry of section.fields ?? []) if (entry?.field) rows.push(entry);
  }
  return rows;
}

const rowsFor = (type: string) => topLevelRows(METADATA_FORM_REGISTRY[type]);
const rowFor = (type: string, key: string) => rowsFor(type).filter((r) => r.field === key);

describe('declared keys that now have a form row', () => {
  // The probe is only a reading if it can also report a zero. Both controls
  // run against the SAME helper the assertions use, so a helper that stopped
  // finding rows would fail here rather than passing everything vacuously.
  it('CONTROLS: the row probe finds a known row and reports a known absence', () => {
    expect(rowsFor('field').length, 'the field form has top-level rows at all').toBeGreaterThan(10);
    expect(rowFor('field', 'maxLength'), 'lit control: a row that has always been offered').toHaveLength(1);
    expect(rowFor('field', 'noSuchKeyAtAll'), 'dark control: a key no form offers').toHaveLength(0);
  });

  it('field.relatedListFilter is offered, and documented', () => {
    const [row, ...extra] = rowFor('field', 'relatedListFilter');
    expect(row, '`relatedListFilter` is declared by FieldSchema; the field form must offer it').toBeDefined();
    expect(extra, 'one row only — a split offer needs disjoint visibleWhen and its own reason').toEqual([]);
    // "Loud" is the point: a row with no help text sends the author back to
    // guessing the wire, which is the Source tab with extra steps.
    expect(row.helpText?.length ?? 0).toBeGreaterThan(20);
  });

  it('field.relatedListFilter is routed to the FilterCondition widget', () => {
    const [row] = rowFor('field', 'relatedListFilter');
    expect(row.widget, 'the key is a Query-DSL FilterCondition object').toBe('filter-condition');
  });

  it('NO registered form routes a FilterCondition-typed key to the rule-array builder', () => {
    // The negative half, written so it can actually fail: it reads every row
    // of every form at every depth, not just the one this card added. A
    // future author "upgrading" either key to the visual builder — the same
    // widget `view.filter` and `dataset.filter` legitimately use — would be
    // writing an array where the runtime reads an object.
    const rows = allRows();
    expect(rows.length, 'the walk reaches rows at all').toBeGreaterThan(100);

    const matched = rows.filter((r) => FILTER_CONDITION_KEYS.has(r.path));
    // Lit control: both keys are actually reachable by this walk, so an empty
    // `misrouted` below is a measured zero rather than a walk that found
    // nothing to judge.
    expect(matched.map((r) => `${r.type}.${r.path}`).sort()).toEqual([
      'field.relatedListFilter',
      'field.summaryOperations.filter',
    ]);

    expect(
      matched.filter((r) => r.row.widget === 'filter-builder').map((r) => `${r.type}.${r.path}`),
      '`filter-builder` consumes a rule ARRAY — routing a FilterCondition key there writes metadata the runtime refuses',
    ).toEqual([]);
    // And each one still names the widget that speaks its wire.
    expect(matched.every((r) => r.row.widget === 'filter-condition')).toBe(true);
  });

  it('field.relatedListFilter is gated to the field types its contract calls meaningful', () => {
    const [row] = rowFor('field', 'relatedListFilter');
    // FieldSchema accepts the key on every type — this is a meaningfulness
    // gate, not a parse gate. The related-list derivation only ever reads it
    // on the child-side FK, so offering it elsewhere would advertise a knob
    // the runtime does not deliver.
    // `defineMetadataForm` normalises a predicate into a `{ dialect, source }`
    // envelope, so the assertion reads the envelope rather than the string it
    // was authored as.
    expect(row.visibleWhen).toEqual({ dialect: 'cel', source: "data.type in ['lookup','master_detail']" });
  });

  it('object.validations is offered, and documented with a worked example', () => {
    const [row, ...extra] = rowFor('object', 'validations');
    expect(row, '`validations` is declared by ObjectSchema; the object form must offer it').toBeDefined();
    expect(extra).toEqual([]);
    expect(row.widget, 'a double-hop $ref onto a 6-member oneOf — the passthrough control, not a derived repeater').toBe(
      'json',
    );
    // The helpText carries the shape, because the control does not: a JSON
    // door with no example is the Source tab wearing a label.
    expect(row.helpText).toContain('"type"');
    expect(row.helpText).toContain('"name"');
  });
});

/**
 * **`object.imageField` is offered with `nameField`'s face, beside it** (#21765,
 * director ruling 5989738766, letter A).
 *
 * The record's picture pointer is `nameField`'s sibling: both name one of the
 * object's own fields, and the registry has no own-field picker. So the ruling
 * gives it the same plain `text` row, with no widget and no validator of its
 * own — the parse (`refuseNonPictureImageField`) stays the one judge of the
 * value. The reconciliation gate only proves the key is offered somewhere on
 * the form; it does not read the row's control or where it sits, so this pin
 * keeps both.
 */
describe('object.imageField is offered as a plain text row beside nameField, with the parse as the one judge of its value', () => {
  /** The section holding `key` on the object form, and the key's index in it. */
  const locate = (key: string) => {
    const sections = ((METADATA_FORM_REGISTRY.object as any)?.sections ?? []) as Array<{
      name?: string;
      fields?: FormEntry[];
    }>;
    for (const section of sections) {
      const index = (section.fields ?? []).findIndex((r) => r?.field === key);
      if (index >= 0) return { section: section.name, index, rows: section.fields! };
    }
    return undefined;
  };

  it('CONTROL: the locator finds nameField and reports a known absence', () => {
    expect(locate('nameField'), 'lit control: the ADR-0079 title pointer row').toBeDefined();
    expect(locate('noSuchKeyAtAll'), 'dark control: a key the object form does not offer').toBeUndefined();
  });

  it('is offered once, as a `text` row with no widget', () => {
    const [row, ...extra] = rowFor('object', 'imageField');
    expect(row, '`imageField` is declared by ObjectSchema and live; the object form must offer it').toBeDefined();
    expect(extra, 'one row only').toEqual([]);
    expect(row.type).toBe('text');
    expect(row.widget, 'no picker: the parse is the one judge of the value').toBeUndefined();
    expect(row.helpText?.length ?? 0).toBeGreaterThan(20);
  });

  it('sits directly after nameField, in the same section and at the same width', () => {
    const name = locate('nameField')!;
    const image = locate('imageField');
    expect(image?.section).toBe(name.section);
    expect(image?.index).toBe(name.index + 1);
    expect(image!.rows[image!.index].colSpan).toBe(name.rows[name.index].colSpan);
  });
});

/**
 * **A `type: 'code'` row's `language` must name the slot it actually edits**
 * (#20439).
 *
 * `hook.metadata-form.ts`'s `condition` row declared `language: 'javascript'` over
 * `HookSchema.condition`, which is `EvaluatedExpressionInputSchema` — a CEL
 * predicate, not a script. Every sibling predicate row (`field.metadata-form.ts` /
 * `object.metadata-form.ts`'s `visibleWhen` / `readonlyWhen` / `requiredWhen`, and the
 * formula `expression` row) already declares `language: 'expression'`; a
 * consumer keyed on the declared language (objectui#10963's `CodeWidget`
 * fix) cannot otherwise tell this row apart from a real script row
 * (`body.source`, `action.source`, both genuinely `'javascript'`).
 */
describe('hook.condition declares the CEL predicate language it edits', () => {
  it('hook.condition is a `code` row declaring language: expression, not javascript', () => {
    const [row, ...extra] = rowFor('hook', 'condition');
    expect(row, '`condition` is declared by HookSchema; the hook form must offer it').toBeDefined();
    expect(extra, 'one row only').toEqual([]);
    expect(row.type).toBe('code');
    expect(row.language).toBe('expression');
  });

  it('CONTROL: a sibling predicate row (field.visibleWhen) also declares expression', () => {
    // Proves the assertion above actually discriminates: run the identical
    // probe against a row known to already be correct, so a helper that
    // stopped reading `language` at all would fail here rather than passing
    // hook.condition vacuously.
    const [row] = rowFor('field', 'visibleWhen');
    expect(row.type).toBe('code');
    expect(row.language).toBe('expression');
  });
});

/**
 * **The action form edits the action's declared sentences beside its script
 * body** (ruling 6913660232, parameter 7: an action declares its sentences).
 *
 * `ActionSchema.texts` is a record keyed by the snake_case key the body asks
 * for with `ctx.text`, each entry `{ message, params? }` with no member that
 * echoes its key, so its row is the hook form's: a `key-only-record`, which
 * adds, renames and removes keys and never writes the key into the entry.
 * `ActionSchema.refusals` is the same record shape keyed by the
 * SCREAMING_SNAKE code the body throws, its entry the hook refusal entry
 * (`{ message, status?, reasons?, params? }`, `reasons` the same shape one
 * level down), so it takes the hook form's `refusals` row. The
 * reconciliation gate proves the keys and their entry keys are offered
 * somewhere on the form; it does not read the control, the gate or where the
 * rows sit, so this pin keeps all three.
 */
describe('action.refusals and action.texts are key-only records beside the script body', () => {
  type Section = { label?: string; fields?: FormEntry[] };
  const behaviorRows = () =>
    ((((METADATA_FORM_REGISTRY.action as any)?.sections ?? []) as Section[]).find((s) => s.label === 'Behavior')
      ?.fields ?? []) as FormEntry[];
  const indexOf = (key: string) => behaviorRows().findIndex((r) => r?.field === key);
  const REFUSAL_FACES = [
    'message:textarea!',
    'status:number',
    'reasons:record:key-only-record',
    'params:tags',
  ] as const;
  /** A row's entry controls, as `field:type[:widget][!]` (`!` = required). */
  const entryFaces = (row: FormEntry | undefined) =>
    (row?.fields ?? []).map(
      (f) => `${f.field}:${f.type}${f.widget ? `:${f.widget}` : ''}${(f as { required?: boolean }).required ? '!' : ''}`,
    );

  it('CONTROLS: the probe reads the hook form rows it mirrors, and reports a known absence', () => {
    const [hookRow] = rowFor('hook', 'texts');
    expect(hookRow?.widget, 'lit control: the hook form row this one copies').toBe('key-only-record');
    expect(entryFaces(hookRow)).toEqual(['message:textarea!', 'params:tags', 'locale:select']);
    const [hookRefusals] = rowFor('hook', 'refusals');
    expect(entryFaces(hookRefusals)).toEqual([...REFUSAL_FACES]);
    expect(rowFor('action', 'noSuchKeyAtAll'), 'dark control: a key the action form does not offer').toHaveLength(0);
    expect(indexOf('body'), 'the Behavior section holds the script body').toBeGreaterThanOrEqual(0);
  });

  it('offers texts once, as a key-only record whose entry controls are the served entry keys', () => {
    const [row, ...extra] = rowFor('action', 'texts');
    expect(row, '`texts` is declared by ActionSchema and live; the action form must offer it').toBeDefined();
    expect(extra, 'one row only').toEqual([]);
    expect(row.type).toBe('record');
    expect(row.widget).toBe('key-only-record');
    expect(row.helpText).toContain('ctx.text');
    expect(entryFaces(row)).toEqual(['message:textarea!', 'params:tags', 'locale:select']);
    expect((row.fields ?? []).map((f) => f.field)).toEqual(Object.keys((ActionTextSchema as any).shape));
  });

  it('offers refusals once, as a key-only record whose entry controls are the served entry keys', () => {
    const [row, ...extra] = rowFor('action', 'refusals');
    expect(row, '`refusals` is declared by ActionSchema and live; the action form must offer it').toBeDefined();
    expect(extra, 'one row only').toEqual([]);
    expect(row.type).toBe('record');
    expect(row.widget).toBe('key-only-record');
    expect(row.helpText).toContain('SCREAMING_SNAKE');
    expect(entryFaces(row)).toEqual([...REFUSAL_FACES]);
    expect((row.fields ?? []).map((f) => f.field)).toEqual(Object.keys((ActionRefusalSchema as any).shape));
    const reasons = (row.fields ?? []).find((f) => f.field === 'reasons');
    expect(entryFaces(reasons), 'a reason is `{ message }`, the hook row\'s nested record').toEqual(['message:textarea!']);
  });

  it('refusals is gated like the body, and sits between it and texts', () => {
    const [body] = rowFor('action', 'body');
    const [row] = rowFor('action', 'refusals');
    expect(row.visibleWhen).toEqual(body.visibleWhen);
    expect(indexOf('refusals')).toBe(indexOf('body') + 1);
    expect(indexOf('texts')).toBe(indexOf('refusals') + 1);
  });

  it('texts is gated like the body, and sits after it in the Behavior section', () => {
    const [body] = rowFor('action', 'body');
    const [row] = rowFor('action', 'texts');
    expect(row.visibleWhen).toEqual({ dialect: 'cel', source: "data.type == 'script'" });
    expect(row.visibleWhen).toEqual(body.visibleWhen);
    expect(indexOf('texts')).toBeGreaterThan(indexOf('body'));
    expect(indexOf('texts'), 'beside the body, before the param dialog rows').toBeLessThan(indexOf('params'));
  });
});

/**
 * **hook.refusals and hook.texts are shown where `HookSchema` accepts them.**
 *
 * `HookSchema` refuses both keys unless the hook has code that can throw a code
 * or ask for a text: a `js` body, or no body and a non-empty handler. The form
 * used to offer both rows on every hook, so an author writing an `expression`
 * hook was handed two sections that could only make the save fail. Each row
 * now carries the schema's own test as its `visibleWhen`; this pin reads the
 * two served predicates and holds them equal to the schema's verdict on each
 * draft shape the form can produce.
 *
 * The predicate is read by {@link evalFormPredicate}, a reader of exactly the
 * subset the predicate is written in (`||` over `&&` over `path ==|!= literal`,
 * no grouping, the Studio form evaluator's precedence and its loose
 * `null == undefined`). Any other shape throws, so a rewrite this reader does
 * not know fails the pin instead of being read as some verdict.
 */
describe('hook.refusals and hook.texts are shown exactly where HookSchema accepts them', () => {
  const SOURCE = "data.body.language == 'js' || data.body == null && data.handler != null && data.handler != ''";
  const base = { name: 'credit_guard', object: 'order', events: ['beforeInsert'] };
  const DRAFTS: Array<[string, Record<string, unknown>]> = [
    ['an expression body', { body: { language: 'expression', source: 'record.amount > 0' } }],
    ['a js body', { body: { language: 'js', source: 'return;' } }],
    ['a handler and no body', { handler: 'creditGuard' }],
    ['neither a body nor a handler', {}],
    ['an empty handler and no body', { handler: '' }],
  ];
  const DECLARED = {
    refusals: { CREDIT_LIMIT: { message: 'This order exceeds the customer credit limit.' } },
    texts: { follow_up_subject: { message: 'Follow up' } },
  } as const;

  const sourceOf = (p: FormEntry['visibleWhen']) => (typeof p === 'string' ? p : p?.source);

  function readPath(path: string, data: Record<string, unknown>): unknown {
    const [root, ...segs] = path.split('.');
    if (root !== 'data' || segs.length === 0) throw new Error(`unknown path shape: ${path}`);
    let cur: unknown = data;
    for (const seg of segs) {
      if (cur == null) return undefined;
      cur = (cur as Record<string, unknown>)[seg];
    }
    return cur;
  }

  function readLiteral(raw: string): unknown {
    if (raw === 'null') return null;
    const quoted = /^'([^']*)'$/.exec(raw);
    if (quoted) return quoted[1];
    throw new Error(`unknown literal shape: ${raw}`);
  }

  /** Read `source` against `{ data }`; throws on any shape outside the subset above. */
  function evalFormPredicate(source: string, data: Record<string, unknown>): boolean {
    if (/[()]/.test(source)) throw new Error(`grouping is outside the subset: ${source}`);
    return source.split(' || ').some((conj) =>
      conj.split(' && ').every((atom) => {
        const m = /^(data(?:\.[A-Za-z_]+)+) (==|!=) (null|'[^']*')$/.exec(atom.trim());
        if (!m) throw new Error(`unknown atom shape: ${atom}`);
        const left = readPath(m[1]!, data);
        const right = readLiteral(m[3]!);
        const equal = left == null && right == null ? true : left === right;
        return m[2] === '==' ? equal : !equal;
      }),
    );
  }

  const refusedAt = (key: 'refusals' | 'texts', draft: Record<string, unknown>) => {
    const parsed = HookSchema.safeParse({ ...base, ...draft, [key]: DECLARED[key] });
    return !parsed.success && parsed.error.issues.some((i) => i.path.length === 1 && i.path[0] === key);
  };

  it('CONTROLS: the reader refuses a shape it does not know, and the schema cut is real', () => {
    expect(() => evalFormPredicate(`(${SOURCE})`, {}), 'dark control: a grouped rewrite is not read').toThrow(
      /grouping/,
    );
    expect(() => evalFormPredicate("data.body.language in ['js']", {})).toThrow(/atom/);
    const verdicts = DRAFTS.map(([, draft]) => refusedAt('refusals', draft));
    expect(verdicts, 'the schema refuses the key on some drafts and accepts it on others').toContain(true);
    expect(verdicts).toContain(false);
  });

  it.each(['refusals', 'texts'] as const)('%s carries the schema\'s own test as its visibleWhen', (key) => {
    const [row, ...extra] = rowFor('hook', key);
    expect(row, `\`${key}\` is declared by HookSchema; the hook form must offer it`).toBeDefined();
    expect(extra, 'one row only').toEqual([]);
    expect(row!.visibleWhen).toEqual({ dialect: 'cel', source: SOURCE });
  });

  it.each(
    (['refusals', 'texts'] as const).flatMap((key) => DRAFTS.map(([what, draft]) => [key, what, draft] as const)),
  )('%s is shown on %s exactly when HookSchema accepts it there', (key, _what, draft) => {
    const [row] = rowFor('hook', key);
    const shown = evalFormPredicate(sourceOf(row!.visibleWhen) ?? '', draft);
    expect(shown).toBe(!refusedAt(key, draft));
  });
});
