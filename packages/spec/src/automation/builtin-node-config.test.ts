// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CRUD / `screen` / `map` config contracts — the #4001 批 9 closure (#4045).
 *
 * Live execute-time contracts (`parse-config.ts`), so these assertions are
 * about behaviour, not documentation: an accepted shape runs and a rejected
 * one refuses the node as a guard.
 *
 * Most of the file is about the PROSE. `service-automation`'s registration-time
 * rejection already carried a curated table (`FLOW_NODE_UNKNOWN_KEY_GUIDANCE`),
 * and this campaign's second finding is that a bespoke guard's DETECTION
 * generalizes for free the moment a default flips while its prescriptions do
 * not — so the prose was copied to this door and is pinned here. The two
 * entries that door never had (`recordId`, and `outputVariable` on
 * update/delete) were measured against every flow payload in the repo first.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  ASSIGNMENT_ARRAY_FORM_PRESCRIPTION,
  ASSIGNMENT_VALUE_ENVELOPE_REFUSAL,
  AssignmentConfigSchema,
  AssignmentExpressionValueSchema,
  AssignmentValueSchema,
  CreateRecordConfigSchema,
  DeleteRecordConfigSchema,
  FlowValueSlotSchema,
  GetRecordConfigSchema,
  MapConfigSchema,
  SCREEN_FIELD_LOOKUP_REFERENCE_REQUIRED,
  ScreenConfigSchema,
  ScreenFieldConfigSchema,
  UpdateRecordConfigSchema,
  VALUE_ENVELOPE_REFUSAL,
} from './builtin-node-config.zod.js';
import { FlowSchema } from './flow.zod.js';
import { EVALUATED_EXPRESSION_SOURCE_REQUIRED, ExpressionSchema } from '../shared/expression.zod.js';
import {
  LEDGER_DECLARED_NODE_CONFIG_SCHEMAS,
  SCHEMALESS_NODE_CONFIG_SCHEMAS,
  getSchemalessNodeConfigJsonSchemas,
} from './schemaless-node-config.zod.js';
import { VALUE_SLOT_TEMPLATE_REFUSAL } from './flow-value-slot-template.js';
import { flowNodeConfigRefusals } from './flow-node-config-refusals.js';

interface Parseable { safeParse(v: unknown): { success: boolean; error?: { issues: ReadonlyArray<{ code: string; message: string }> } } }

/** The unknown-key message, or `undefined` when the shape was accepted. */
function unknownKeyMessage(schema: Parseable, value: unknown): string | undefined {
  const result = schema.safeParse(value);
  if (result.success) return undefined;
  return result.error!.issues.find((i) => i.code === 'unrecognized_keys')?.message;
}

describe('CRUD config contracts — an unknown key is refused, not stripped', () => {
  it('accepts every declared key on each of the four', () => {
    expect(GetRecordConfigSchema.parse({
      objectName: 'lead', filter: { status: 'new' }, fields: ['id'], sort: [{ field: 'name', order: 'desc' }], limit: 5, outputVariable: 'leads',
    })).toEqual({
      objectName: 'lead', filter: { status: 'new' }, fields: ['id'], sort: [{ field: 'name', order: 'desc' }], limit: 5, outputVariable: 'leads',
    });
    expect(CreateRecordConfigSchema.parse({ objectName: 'task', fields: { subject: 'hi' }, outputVariable: 'task' }).objectName).toBe('task');
    expect(UpdateRecordConfigSchema.parse({ objectName: 'lead', filter: { id: '1' }, fields: { status: 'won' } }).objectName).toBe('lead');
    expect(DeleteRecordConfigSchema.parse({ objectName: 'lead', filter: { status: 'stale' } }).objectName).toBe('lead');
  });

  it.each([
    ['get_record', GetRecordConfigSchema, { objectName: 'lead' }],
    ['create_record', CreateRecordConfigSchema, { objectName: 'task' }],
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead' }],
    ['delete_record', DeleteRecordConfigSchema, { objectName: 'lead' }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: prescribes `objectName` for the retired `object` spelling — which edit distance cannot reach',
    (nodeType, schema, base) => {
      const message = unknownKeyMessage(schema, { ...base, object: 'lead' })!;
      expect(message).toContain(`this ${nodeType} node config`);
      expect(message).toContain('`objectName`');
      // The upgrade prescription since the conversion left the load path at 18.
      expect(message).toContain('`object` was removed in @objectstack/spec 18');
      expect(message).toContain('Use `objectName`. Rename the key');
      // The distance claim in the schema's comment, pinned: without the
      // curated entry this key would get NO suggestion at all.
      expect(message).not.toContain('`object` → ');
    },
  );

  it.each([
    ['get_record', GetRecordConfigSchema, { objectName: 'lead' }],
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead' }],
    ['delete_record', DeleteRecordConfigSchema, { objectName: 'lead' }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: prescribes `filter` for the retired `filters` spelling, and names the match-everything-write hazard',
    (_nodeType, schema, base) => {
      const message = unknownKeyMessage(schema, { ...base, filters: { status: 'stale' } })!;
      expect(message).toContain('`filters` was removed in @objectstack/spec 18');
      expect(message).toContain('Use `filter`. Rename the key');
      expect(message).toContain('match-everything write');
      expect(message, 'the prescription names the hazard, never a tracker id').not.toMatch(/#\d{3,5}/);
    },
  );

  it('create_record does NOT prescribe `filter` — it has no match map to point at', () => {
    // Finding 12 generalized: never point an author at a key this shape does
    // not declare. `create_record` is outside `flow-node-crud-filter-alias`'s
    // node-type set precisely because it has no filter.
    const message = unknownKeyMessage(CreateRecordConfigSchema, { objectName: 'task', filters: {} })!;
    expect(message).not.toContain('Use `filter`');
    expect(message).not.toContain('`filter` (singular)');
  });

  it.each([
    ['create_record', CreateRecordConfigSchema, { objectName: 'task' }],
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead' }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: `fieldValues` gets the rejected-alias prescription, not a runtime alias',
    (_nodeType, schema, base) => {
      const message = unknownKeyMessage(schema, { ...base, fieldValues: { subject: 'hi' } })!;
      expect(message).toContain('never had a runtime reader');
      expect(message).toContain('`fields`');
      expect(message, 'the prescription names the write map, never a tracker id').not.toMatch(/#\d{3,5}/);
    },
  );

  it.each([
    ['get_record', GetRecordConfigSchema, { objectName: 'lead' }],
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead' }],
    ['delete_record', DeleteRecordConfigSchema, { objectName: 'lead' }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: `recordId` — the shape the repo\'s own fixtures teach and no executor reads',
    (_nodeType, schema, base) => {
      const message = unknownKeyMessage(schema, { ...base, recordId: '{record.id}' })!;
      expect(message).toContain('`filter`');
      expect(message).toContain('match-everything delete');
      expect(message, 'the prescription names the hazard, never a tracker id').not.toMatch(/#\d{3,5}/);
    },
  );

  it.each([
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead', filter: { id: '1' } }],
    ['delete_record', DeleteRecordConfigSchema, { objectName: 'lead', filter: { id: '1' } }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: `outputVariable` is a DOCUMENTED absence, so the rejection says so rather than staying silent',
    (_nodeType, schema, base) => {
      const message = unknownKeyMessage(schema, { ...base, outputVariable: 'updated' })!;
      expect(message).toContain('binds no output');
      expect(message).toContain('get_record');
    },
  );

  it('the siblings that DO bind an output still accept it', () => {
    expect(GetRecordConfigSchema.safeParse({ objectName: 'lead', outputVariable: 'lead' }).success).toBe(true);
    expect(CreateRecordConfigSchema.safeParse({ objectName: 'task', outputVariable: 'task' }).success).toBe(true);
  });

  // ── bulk intent (#5393) ────────────────────────────────────────────

  it.each([
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead', filter: { stage: 'stale' }, fields: { stage: 'archived' } }],
    ['delete_record', DeleteRecordConfigSchema, { objectName: 'lead', filter: { stage: 'stale' } }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: `multi` is authorable — the declaration a predicate write needs to be reachable at all',
    (_nodeType, schema, base) => {
      expect(schema.safeParse({ ...base, multi: true }).success).toBe(true);
      expect(schema.safeParse({ ...base, multi: false }).success).toBe(true);
      // Absent is the default and still valid: the engine then refuses a
      // predicate write, which is the contract this key makes declarable.
      expect(schema.safeParse(base).success).toBe(true);
      // Typed, so `multi: 'yes'` is a guard, not a truthy surprise.
      expect(schema.safeParse({ ...base, multi: 'yes' }).success).toBe(false);
    },
  );

  it.each([
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead' }],
    ['delete_record', DeleteRecordConfigSchema, { objectName: 'lead' }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: the measured wrong spellings of bulk intent get named, not a bare "unknown key"',
    (_nodeType, schema, base) => {
      for (const key of ['bulk', 'all', 'multiple']) {
        const message = unknownKeyMessage(schema, { ...base, [key]: true })!;
        expect(message, key).toContain('`multi: true`');
        expect(message, key).toContain('NO spelling of');
        expect(message, key).not.toMatch(/#\d{3,5}/);
        // The distance claim, pinned: none of these reaches `multi`, so
        // without the curated entry the rejection would offer nothing.
        expect(message, key).not.toContain(`\`${key}\` → `);
      }
    },
  );

  it.each([
    ['update_record', UpdateRecordConfigSchema, { objectName: 'lead' }],
    ['delete_record', DeleteRecordConfigSchema, { objectName: 'lead' }],
  ] as ReadonlyArray<[string, Parseable, Record<string, unknown>]>)(
    '%s: `options: { multi: true }` is answered as a wrong LAYER, not a typo',
    (_nodeType, schema, base) => {
      const message = unknownKeyMessage(schema, { ...base, options: { multi: true } })!;
      expect(message).toContain('NODE config');
      expect(message).toContain('executor');
    },
  );

  it('the read-only and single-row siblings do NOT declare `multi`', () => {
    // `get_record` bounds rows with `limit`; `create_record` writes one row.
    // Neither dispatches on bulk intent, so the key would be inert there —
    // the #3528 shape (a declared key nothing reads).
    expect(GetRecordConfigSchema.safeParse({ objectName: 'lead', multi: true }).success).toBe(false);
    expect(CreateRecordConfigSchema.safeParse({ objectName: 'task', multi: true }).success).toBe(false);
  });
});

describe('GetRecordConfigSchema — `sort` is the query\'s own order', () => {
  const parse = (sort: unknown) => GetRecordConfigSchema.safeParse({ objectName: 'line', sort });
  const pathsOf = (sort: unknown) => parse(sort).error?.issues.map((i) => i.path.join('.'));

  it('takes one or more `{ field, order }` entries, and `order` defaults to `asc`', () => {
    expect(parse([{ field: 'line_no' }, { field: 'name', order: 'desc' }]).data?.sort).toEqual([
      { field: 'line_no', order: 'asc' },
      { field: 'name', order: 'desc' },
    ]);
  });

  it('is absent when it is not authored — no order is invented', () => {
    expect(GetRecordConfigSchema.parse({ objectName: 'line' })).toEqual({ objectName: 'line' });
  });

  it('refuses an empty list, an entry with no field, and a direction that is not one', () => {
    expect(pathsOf([])).toEqual(['sort']);
    expect(pathsOf([{ order: 'asc' }])).toEqual(['sort.0.field']);
    expect(pathsOf([{ field: 'line_no', order: 'up' }])).toEqual(['sort.0.order']);
    expect(pathsOf('line_no')).toEqual(['sort']);
  });

  it('takes one field name per entry, a platform column included', () => {
    for (const field of ['line_no', 'id', 'created_at', '_sync_pulled_at']) {
      expect(parse([{ field }]).success, field).toBe(true);
    }
  });

  it('refuses any string that is not one field name, at the entry', () => {
    for (const field of ['', ' ', 'account.name', 'line.line_no', ' line_no', 'line_no ', 'Line_No', '-line_no', 'line_no desc']) {
      const { error } = parse([{ field: 'name' }, { field }]);
      expect(error?.issues.map((i) => i.path.join('.')), JSON.stringify(field)).toEqual(['sort.1.field']);
      expect(error?.issues[0]!.message, 'the field-name rule states itself').toContain('must match pattern');
    }
  });

  it('names `order` for the `direction` spelling, inside the entry', () => {
    const issue = parse([{ field: 'line_no', direction: 'desc' }]).error!.issues.find((i) => i.code === 'unrecognized_keys')!;
    expect(issue.path).toEqual(['sort', 0]);
    expect(issue.message).toContain('`order`');
  });

  it.each(['orderBy', 'sortBy'])('names `sort` for the `%s` spelling', (key) => {
    const message = unknownKeyMessage(GetRecordConfigSchema, { objectName: 'line', [key]: [{ field: 'line_no', order: 'asc' }] })!;
    expect(message).toContain('orders its records with `sort`');
    expect(message, 'a prescription names no tracker id').not.toMatch(/#\d{3,5}/);
  });

  it('only the reading node declares it', () => {
    const sort = [{ field: 'line_no', order: 'asc' }];
    expect(CreateRecordConfigSchema.safeParse({ objectName: 'line', sort }).success).toBe(false);
    expect(UpdateRecordConfigSchema.safeParse({ objectName: 'line', sort }).success).toBe(false);
    expect(DeleteRecordConfigSchema.safeParse({ objectName: 'line', sort }).success).toBe(false);
  });
});

describe('CreateRecordConfigSchema — `collection` creates one record per item', () => {
  const base = { objectName: 'crm_member', fields: { person: { dialect: 'cel', source: 'person.id' } } };
  const issuesOf = (config: unknown) => {
    const parsed = CreateRecordConfigSchema.safeParse(config);
    return parsed.success ? [] : parsed.error.issues;
  };

  it('takes a CEL envelope or an inline list, with the item and index names', () => {
    const list = { ...base, collection: { dialect: 'cel', source: 'people' }, iteratorVariable: 'person', indexVariable: 'i' };
    expect(CreateRecordConfigSchema.parse(list)).toEqual(list);
    expect(issuesOf({ ...base, collection: [{ id: 'a' }, 'b', 3] })).toEqual([]);
    expect(issuesOf({ ...base, collection: [] })).toEqual([]);
  });

  it('adds no key to a config that creates one record', () => {
    expect(CreateRecordConfigSchema.parse(base)).toEqual(base);
  });

  it('refuses a list slot that is neither, as `loop` and `map` do', () => {
    for (const collection of ['people', '{{ people }}', '{people}', { rows: [] }, 5]) {
      expect(issuesOf({ ...base, collection }).map((issue) => issue.path[0]), JSON.stringify(collection)).toContain('collection');
    }
  });

  it('refuses an item or index name without a list, and says what to do', () => {
    for (const key of ['iteratorVariable', 'indexVariable']) {
      const issues = issuesOf({ ...base, [key]: 'person' });
      expect(issues.map((issue) => issue.path), key).toEqual([[key]]);
      expect(issues[0].message, key).toContain('declares no `collection`, so nothing would be bound');
    }
  });

  // The save doors read a config's refusals by path: one without a path would
  // let the flow through, to fail at every run.
  it.each(['iteratorVariable', 'indexVariable'])('refuses a FLOW whose `create_record` has `%s` and no list, at that key', (key) => {
    const flow = (config: Record<string, unknown>) => FlowSchema.safeParse({
      name: 'enroll', label: 'Enroll', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'enroll', type: 'create_record', label: 'Enroll', config: { ...base, ...config } },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'enroll' }],
    });
    const refused = flow({ [key]: 'person' });
    expect(refused.success).toBe(false);
    expect(refused.error!.issues.map((issue) => issue.path.join('.'))).toEqual([`nodes.1.config.${key}`]);
    expect(refused.error!.issues[0].message).toContain('declares no `collection`, so nothing would be bound');
    expect(flow({ [key]: 'person', collection: { dialect: 'cel', source: 'people' } }).success).toBe(true);
  });
});

describe('ScreenConfigSchema / ScreenFieldConfigSchema — an unknown key is refused, not stripped', () => {
  it('accepts the flat and object-form shapes in full', () => {
    expect(ScreenConfigSchema.safeParse({
      title: 'Details', description: 'Fill this in', waitForInput: true,
      fields: [{ name: 'amount', label: 'Amount', type: 'number', required: true, defaultValue: 0, placeholder: '0.00', visibleWhen: "type == 'x'" }],
    }).success).toBe(true);
    expect(ScreenConfigSchema.safeParse({
      // [#19939] `recordId` is a value slot: the id is a string, or a CEL envelope.
      objectName: 'showcase_task', mode: 'edit', recordId: { dialect: 'cel', source: 'record.id' }, idVariable: 'savedId', defaults: { status: 'open' },
    }).success).toBe(true);
  });

  it('rejects an undeclared key on the screen and on a field item', () => {
    expect(unknownKeyMessage(ScreenConfigSchema, { title: 'x', heading: 'y' }))
      .toContain('this screen node config');
    expect(unknownKeyMessage(ScreenFieldConfigSchema, { name: 'amount', hint: 'x' }))
      .toContain('this screen field');
  });

  it('`visibleIf` on a field carries its prescription — the typo the whole ladder descends from', () => {
    const message = unknownKeyMessage(ScreenFieldConfigSchema, { name: 'amount', visibleIf: "type == 'x'" })!;
    expect(message).toContain('`visibleWhen`');
    expect(message).toContain('the whole undeclared-key ladder descends from');
    expect(message, 'the prescription names the right key, never a tracker id').not.toMatch(/#\d{3,5}/);
  });

  it('`object` on a screen names `objectName`, which no other layer would tell the author', () => {
    // `screen` is NOT in `flow-node-crud-object-alias`'s node-type set, so
    // nothing rewrites it at load, and four edits is past the suggester's
    // threshold. The alias entry is the only channel that carries it.
    expect(unknownKeyMessage(ScreenConfigSchema, { object: 'showcase_task' }))
      .toContain('`object` → `objectName`');
  });

  it('closes the select-option item too — the eighth site', () => {
    expect(ScreenFieldConfigSchema.safeParse({
      name: 'stage', options: [{ value: 'won', label: 'Won' }],
    }).success).toBe(true);
    const message = unknownKeyMessage(ScreenFieldConfigSchema, {
      name: 'stage', options: [{ value: 'won', label: 'Won', disabled: true }],
    });
    expect(message).toContain('this screen field option');
    expect(message).toContain('`disabled`');
  });
});

describe('ScreenFieldConfigSchema — the bound pair, help text and lookup target', () => {
  const BASE = { name: 'discount', type: 'number' };

  // ── Direction 1: the three intents are now expressible ──────────────────
  it('accepts the bound pair, the help text and the lookup target', () => {
    expect(ScreenFieldConfigSchema.safeParse({ ...BASE, min: 0, max: 20 }).success).toBe(true);
    expect(ScreenFieldConfigSchema.safeParse({ ...BASE, inlineHelpText: 'Ceiling is 20%.' }).success).toBe(true);
    expect(ScreenFieldConfigSchema.safeParse({
      name: 'article', type: 'lookup', reference: 'crm_knowledge_article',
    }).success).toBe(true);
  });

  it('reproduces the reference app\'s two prose workarounds as declared metadata', () => {
    // hotcrm `quote_generation`: the discount ceiling lived in the label and
    // the placeholder because no key carried it.
    expect(ScreenFieldConfigSchema.safeParse({
      name: 'discount', type: 'number', label: 'Discount', min: 0, max: 20,
      inlineHelpText: 'Above 20% the quote is refused — this is a hard ceiling.',
    }).success).toBe(true);
    // hotcrm `close_case`: the picker asked a human to type a record id.
    expect(ScreenFieldConfigSchema.safeParse({
      name: 'resolved_by_article', type: 'lookup', label: 'Resolved by Article',
      reference: 'crm_knowledge_article',
    }).success).toBe(true);
  });

  // ── REVERSED (ruling A′, 2026-09-13): this pin used to assert the OPPOSITE ──
  // It read `leaves a \`lookup\` field with no \`reference\` parsing, as it did
  // before`, and its comment argued that shipped flows declare a bare `lookup`
  // so refusing one would be a breaking change. The maintainer ruled the other
  // way: ADR-0078's own example of silently-inert metadata IS a `lookup` with
  // no `reference`, and a degraded shipped twin is not a reason to bend the
  // contract. The assertion is inverted in place rather than deleted, so a
  // later re-widening has to come back through this case.
  it('refuses a `lookup` field with no `reference` — and names the key', () => {
    const r = ScreenFieldConfigSchema.safeParse({ name: 'article', type: 'lookup' });
    expect(r.success).toBe(false);
    const issue = r.error?.issues.find((i) => i.path[0] === 'reference');
    expect(issue, 'the refusal must be ADDRESSED to `reference`').toBeDefined();
    expect(issue!.message).toBe(SCREEN_FIELD_LOOKUP_REFERENCE_REQUIRED);
    // The wording is the contract an author meets: it must name the key and
    // show the spelling, and ⛔ must not carry a tracker id (check:doc-authoring).
    expect(SCREEN_FIELD_LOOKUP_REFERENCE_REQUIRED).toContain('`reference`');
    expect(SCREEN_FIELD_LOOKUP_REFERENCE_REQUIRED).not.toMatch(/#\d{3,5}\b/);
    // An empty or blank target is the same absence, not a declared one.
    for (const blank of ['', '   ']) {
      expect(ScreenFieldConfigSchema.safeParse({ name: 'article', type: 'lookup', reference: blank }).success,
        `reference: ${JSON.stringify(blank)}`).toBe(false);
    }
  });

  it('requires it on `lookup` ONLY — every other type is untouched', () => {
    // The requirement reads one member of `type`. A field
    // with no `type`, or any other one, still parses with no `reference`.
    for (const type of [undefined, 'text', 'number', 'select']) {
      expect(ScreenFieldConfigSchema.safeParse({ name: 'article', ...(type ? { type } : {}) }).success,
        `type: ${String(type)}`).toBe(true);
    }
  });

  it('keeps `.shape` enumerable — the refinement did not change the key set', () => {
    // `superRefine` is a CHECK, not a wrapper: the ledger test and the pin
    // below both read `.shape`, and a ZodEffects here would break them
    // silently by making the key set unreadable rather than wrong.
    expect(Object.keys((ScreenFieldConfigSchema as unknown as z.ZodObject<z.ZodRawShape>).shape))
      .toContain('reference');
  });

  // ── Direction 2: what must STILL be refused ─────────────────────────────
  it('still refuses an undeclared key by name — the strict guard did not widen past these four', () => {
    const message = unknownKeyMessage(ScreenFieldConfigSchema, { ...BASE, sparkles: true });
    expect(message).toContain('this screen field');
    expect(message).toContain('`sparkles`');
  });

  it('pins the declared key set exactly — four added, nothing else', () => {
    // A `.strict` object that quietly grew a fifth key is the regression this
    // catches; the enumeration is the only thing that can see it.
    const declared = Object.keys(
      (ScreenFieldConfigSchema as unknown as z.ZodObject<z.ZodRawShape>).shape,
    ).sort();
    expect(declared).toEqual([
      'defaultValue', 'inlineHelpText', 'label', 'max', 'min', 'name',
      'options', 'placeholder', 'reference', 'required', 'type', 'visibleWhen',
    ]);
  });

  it('refuses a bound that is not a number', () => {
    // A string ceiling is the shape that would otherwise reach the client and
    // compare as text.
    const r = ScreenFieldConfigSchema.safeParse({ ...BASE, max: '20' });
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.code === 'invalid_type')).toBe(true);
    expect(ScreenFieldConfigSchema.safeParse({ ...BASE, min: 'zero' }).success).toBe(false);
  });

  // A lookup target is the target object's NAME, so every non-string SHAPE has to
  // be refused, not just the array this once spelled inline. Tabled for two
  // reasons. It widens the pin — `{ object: 'x' }` is the exact carrier shape
  // #13053 was filed for, and it was untested here. And the table was, at the
  // time, the only spelling available: `check:reference-carrier-shape` judged a
  // `reference` whose value was a LITERAL and could place THIS holder under
  // neither of its readings, so it refused rather than guess. That gate has since
  // been RETIRED by maintainer ruling, so the table is no longer forced — it is
  // kept because it is the stricter assertion, which is why it was written this
  // way in the first place.
  const NON_STRING_LOOKUP_TARGETS: readonly unknown[] = [['a'], { object: 'crm_account' }, 42, true];

  it('refuses help text and a lookup target that are not strings', () => {
    expect(ScreenFieldConfigSchema.safeParse({ ...BASE, inlineHelpText: 42 }).success).toBe(false);
    for (const target of NON_STRING_LOOKUP_TARGETS) {
      const r = ScreenFieldConfigSchema.safeParse({ ...BASE, reference: target });
      expect(r.success, `reference: ${JSON.stringify(target)} must be refused`).toBe(false);
      expect(
        r.error?.issues.some((i) => i.path[0] === 'reference' && i.code === 'invalid_type'),
        `reference: ${JSON.stringify(target)} must be refused ON \`reference\`, not incidentally`,
      ).toBe(true);
    }
  });

  // ── Direction 3: the neighbouring spellings are refused WITH their target ─
  it('sends the four help spellings to `inlineHelpText`, the object field\'s own key', () => {
    for (const spelling of ['help', 'helpText', 'hint', 'tooltip']) {
      const message = unknownKeyMessage(ScreenFieldConfigSchema, { ...BASE, [spelling]: 'x' })!;
      expect(message, `${spelling} must name its landing key`).toContain('`inlineHelpText`');
    }
  });

  it('sends every lookup-target spelling to `reference`', () => {
    for (const spelling of ['object', 'referenceTo', 'targetObject', 'lookupObject', 'relatedTo', 'target']) {
      const message = unknownKeyMessage(ScreenFieldConfigSchema, {
        name: 'article', type: 'lookup', [spelling]: 'crm_knowledge_article',
      })!;
      expect(message, `${spelling} must name its landing key`).toContain('`reference`');
    }
  });

  it('keeps the two levels apart: `object` means `objectName` on the node, `reference` on the field', () => {
    // The same spelling, one level apart, with different answers — the trap the
    // alias rows exist to disambiguate.
    expect(unknownKeyMessage(ScreenConfigSchema, { object: 'showcase_task' }))
      .toContain('`object` → `objectName`');
    expect(unknownKeyMessage(ScreenFieldConfigSchema, { name: 'a', object: 'showcase_task' }))
      .toContain('`object` → `reference`');
  });
});

describe('MapConfigSchema — an unknown key is refused, not stripped', () => {
  it('accepts every declared key', () => {
    expect(MapConfigSchema.parse({
      collection: { dialect: 'cel', source: 'tasks' }, flowName: 'one_task_signoff', iteratorVariable: 'item',
      // [#19939] `input.*` is a value slot: the item's id is a CEL envelope.
      indexVariable: 'i', itemObject: 'showcase_task', input: { id: { dialect: 'cel', source: 'item.id' } }, outputVariable: 'results',
    }).flowName).toBe('one_task_signoff');
  });

  it('prescribes `flowName` for the undeclared `flow` fallback', () => {
    const message = unknownKeyMessage(MapConfigSchema, { collection: { dialect: 'cel', source: 'tasks' }, flowName: 'per_row', flow: 'ignored' })!;
    expect(message).toContain('this map node config');
    expect(message).toContain('`flow` was removed in @objectstack/spec 18');
    expect(message).toContain('Use `flowName`');
    expect(message).toMatch(/delete/i);
  });

  it('rejects the AMBIGUOUS pair the ADR-0087 conversion deliberately leaves behind', () => {
    // Since #4923 `renameConfigKey` resolves `{ flowName, flow }` itself when
    // the two agree, so the pair that survives the load-path conversion to
    // reach this parse is the one naming two DIFFERENT flows. Under `.strip`
    // the loser was then deleted in silence — the whole point of #4001: the
    // author wrote two names for one thing and the platform picked one without
    // saying so. This is the case where picking would be a guess, so the
    // refusal names both keys instead.
    expect(MapConfigSchema.safeParse({ collection: { dialect: 'cel', source: 'r' }, flowName: 'per_row', flow: 'per_row_v2' }).success)
      .toBe(false);
    const message = unknownKeyMessage(MapConfigSchema, { collection: { dialect: 'cel', source: 'r' }, flowName: 'per_row', flow: 'per_row_v2' })!;
    expect(message).toContain('`flow`');
    expect(message).toContain('`flowName`');
  });
});

// ─── assignment (#14149) ─────────────────────────────────────────────

describe('assignment value contract — a CEL envelope beside literals; the `{token}` dialect retired', () => {
  const DIGEST_SOURCE = 'joinNonEmpty(overdue_tasks.map(t, t.subject), "\\n")';
  const DIGEST_ENVELOPE = { dialect: 'cel', source: DIGEST_SOURCE };

  /** Every `custom` issue at exactly `assignments.<key>` (or beneath it). */
  function envelopeIssues(config: unknown, key: string) {
    const result = AssignmentConfigSchema.safeParse(config);
    if (result.success) return [];
    return result.error!.issues.filter((i) => i.path[0] === 'assignments' && i.path[1] === key);
  }

  it('accepts a CEL value envelope as a variable value — the ruling\'s `joinNonEmpty` example, verbatim', () => {
    const result = AssignmentConfigSchema.safeParse({ assignments: { digest: DIGEST_ENVELOPE } });
    expect(result.success).toBe(true);
    // No transform: the stored shape IS the envelope `validateExpression` and
    // the executor half read, so nothing has to un-normalize it later.
    expect((result.data as { assignments: Record<string, unknown> }).assignments.digest).toEqual(DIGEST_ENVELOPE);
    expect(AssignmentExpressionValueSchema.safeParse(DIGEST_ENVELOPE).success).toBe(true);
  });

  it('accepts the two forms side by side in one node', () => {
    expect(AssignmentConfigSchema.safeParse({
      assignments: { owner_name: 'Ada Lovelace', digest: DIGEST_ENVELOPE },
    }).success).toBe(true);
  });

  it('PRESERVATION: every literal still parses — strings, scalars, arrays, plain objects', () => {
    expect(AssignmentConfigSchema.safeParse({
      assignments: {
        decision: 'approved',                 // the showcase's own assignment
        cel_looking_text: 'a + b',            // a STRING is never CEL here
        n: 3, ok: true, nothing: null,
        list: ['a', 2],
        obj: { nested: 'x', source: 'not an envelope without a dialect' },
        empty: '',
      },
    }).success).toBe(true);
    // No `{…}` spelling is kept (#19939 pass 3): a date macro is refused, and
    // its CEL string form is the envelope that writes the same text.
    expect(AssignmentConfigSchema.safeParse({ assignments: { due: '{TODAY() + 7}' } }).success).toBe(false);
    expect(AssignmentConfigSchema.safeParse({
      assignments: { due: { dialect: 'cel', source: 'isoDate(daysFromNow(7))' } },
    }).success).toBe(true);
    // An envelope-shaped object with a non-string `dialect` is a literal, as it always was.
    expect(AssignmentConfigSchema.safeParse({ assignments: { weird: { dialect: 1 } } }).success).toBe(true);
    // An empty node is valid (the descriptor declares no `required`).
    expect(AssignmentConfigSchema.safeParse({}).success).toBe(true);
    expect(AssignmentConfigSchema.safeParse({ assignments: {} }).success).toBe(true);
  });

  it('bare legacy keys (no `assignments` wrapper) still parse, untouched — an envelope there is a literal', () => {
    expect(AssignmentConfigSchema.safeParse({ decision: 'approved', digest: { dialect: 'cel' } }).success).toBe(true);
  });

  it('REFUSES the retired `{token}` dialect at the value\'s path — in the map, nested, and in a bare legacy key', () => {
    const result = AssignmentConfigSchema.safeParse({
      assignments: {
        owner: '{record.owner}',              // sole token
        greeting: 'Hi {record.name}!',        // text with holes
        list: ['{a}', 2],
        obj: { nested: '{x}' },
      },
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.code, i.path.join('.')])).toEqual([
      ['custom', 'assignments.owner'],
      ['custom', 'assignments.greeting'],
      ['custom', 'assignments.list.0'],
      ['custom', 'assignments.obj.nested'],
    ]);
    for (const issue of result.error!.issues) expect(issue.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    // The bare legacy config is no way around it — an envelope-shaped literal there included.
    const bare = AssignmentConfigSchema.safeParse({ total: '{amount}', lit: { dialect: 'cel', source: '{a}' } });
    expect(bare.success).toBe(false);
    expect(bare.error!.issues.map((i) => i.path.join('.'))).toEqual(['total', 'lit.source']);
  });

  it.each([
    // Flipped by #15430: `{ dialect: 'cel' }` used to be refused by the
    // persistence contract's source-or-ast rule at the envelope's own path; the
    // evaluated-slot rule now answers first, at `source`, with its one sentence.
    ['no `source` (and no `ast`)', { dialect: 'cel' }, ['assignments', 'digest', 'source'], 'non-blank `source`'],
    ['an empty `source`', { dialect: 'cel', source: '' }, ['assignments', 'digest', 'source'], 'non-blank `source`'],
    ['a non-string `source`', { dialect: 'cel', source: 42 }, ['assignments', 'digest', 'source'], ''],
    ['an unknown dialect', { dialect: 'javascript', source: '1 + 1' }, ['assignments', 'digest', 'dialect'], ''],
  ] as ReadonlyArray<[string, unknown, ReadonlyArray<string>, string]>)(
    'REFUSES a malformed envelope with %s — code `custom`, the value\'s path, the refusal sentence first',
    (_what, envelope, path, detail) => {
      const issues = envelopeIssues({ assignments: { digest: envelope } }, 'digest');
      expect(issues.length).toBeGreaterThan(0);
      const issue = issues.find((i) => i.path.join('.') === path.join('.'))!;
      expect(issue, `an issue at ${path.join('.')}`).toBeDefined();
      expect(issue.code).toBe('custom');
      expect(issue.message.startsWith(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL)).toBe(true);
      if (detail) expect(issue.message).toContain(detail);
    },
  );

  it('REFUSES a `template` / `cron` envelope: only `cel` is evaluated to a value', () => {
    for (const dialect of ['template', 'cron']) {
      const issues = envelopeIssues({ assignments: { body: { dialect, source: 'x' } } }, 'body');
      expect(issues.map((i) => i.path.join('.'))).toEqual(['assignments.body.dialect']);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.message.startsWith(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL)).toBe(true);
      expect(issues[0]!.message).toContain('only the `cel` dialect');
    }
  });

  it('a malformed envelope is refused wherever it sits in the map — the path names the variable', () => {
    const result = AssignmentConfigSchema.safeParse({
      assignments: { fine: DIGEST_ENVELOPE, broken: { dialect: 'cel' }, alsoFine: 'x' },
    });
    expect(result.success).toBe(false);
    // `{ dialect: 'cel' }` is refused by the evaluated-slot rule at its `source`
    // (#15430) — one segment deeper than the envelope, still naming the variable.
    expect(result.error!.issues.map((i) => i.path.join('.'))).toEqual(['assignments.broken.source']);
  });

  it('refuses the legacy array form as a type error carrying the map as the prescription', () => {
    const result = AssignmentConfigSchema.safeParse({ assignments: [{ variable: 'digest', value: DIGEST_ENVELOPE }] });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_type', 'assignments']]);
    expect(result.error!.issues[0]!.message).toBe(ASSIGNMENT_ARRAY_FORM_PRESCRIPTION);
    expect(ASSIGNMENT_ARRAY_FORM_PRESCRIPTION).toContain('`[{ variable, value }]`');
    // The prescription is scoped to the array: any other wrong type keeps Zod's own message.
    expect(AssignmentConfigSchema.safeParse({ assignments: 'nope' }).error!.issues[0]!.message)
      .not.toBe(ASSIGNMENT_ARRAY_FORM_PRESCRIPTION);
  });

  it('declares the slot to the expression ledger: `xExpression: \'value\'` rides onto the map value', () => {
    // The channel `FLOW_NODE_EXPRESSION_PATHS`'s `assignment` entry
    // (`assignments.*`) is derived from: a ratchet walking the map's
    // `additionalProperties` finds the marker there, the same way it finds
    // `loop.collection`'s `'template'` marker on a property.
    const json = z.toJSONSchema(AssignmentConfigSchema, {
      target: 'draft-2020-12', io: 'input', unrepresentable: 'any',
    }) as { properties?: Record<string, { additionalProperties?: Record<string, unknown> }> };
    expect(json.properties?.assignments?.additionalProperties?.xExpression).toBe('value');
    expect(String(json.properties?.assignments?.additionalProperties?.description)).toContain('joinNonEmpty');
  });

  it('reaches the reconciliation ratchet through the JSON map it already walks', () => {
    // `service-automation`'s `config-expression-ledger.test.ts` derives its
    // expectation from `getSchemalessNodeConfigJsonSchemas()`; `assignment`
    // is carried there by `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS` — NOT by
    // `SCHEMALESS_NODE_CONFIG_SCHEMAS`, whose meaning ("publishes no
    // descriptor") other readers depend on.
    // #19938 — the CRUD write map joined through the same channel; #19939 —
    // the `map` node's per-item `input` map, then the `screen`'s prefill and
    // record id, then the `notify` node's computed values, then the `http`
    // node's body, then (stage S6) the CRUD filter operands — `update_record`
    // was here already, so `get_record` and `delete_record` join.
    expect(Object.keys(LEDGER_DECLARED_NODE_CONFIG_SCHEMAS)).toEqual([
      'assignment', 'create_record', 'update_record', 'map', 'screen', 'notify', 'http', 'get_record', 'delete_record',
      'approval_reassign',
    ]);
    expect(Object.keys(SCHEMALESS_NODE_CONFIG_SCHEMAS).sort()).toEqual(['decision', 'script', 'subflow']);
    const projected = getSchemalessNodeConfigJsonSchemas().assignment as
      { properties?: Record<string, { additionalProperties?: Record<string, unknown> }> };
    expect(projected.properties?.assignments?.additionalProperties?.xExpression).toBe('value');
  });
});

/**
 * The `value` slot is EVALUATED (#15430): `AssignmentExpressionValueSchema`
 * composes `EvaluatedExpressionSchema`, so the two shapes the persistence
 * contract accepts while no engine can run them — an `ast`-only envelope and a
 * whitespace-only `source` — are refused at authoring, by ONE rule with one
 * message, at the value's own `source` path. Before this they validated,
 * registered, and faulted at run time (the `ast`-only one with the engine's
 * own prescription; the blank one with a parse error on `"   "`).
 */
describe('assignment value envelope — an evaluated slot requires what the engine can evaluate', () => {
  const AST_ONLY = { dialect: 'cel', ast: { kind: 'const', value: 1 } };
  const BLANK_SOURCE = { dialect: 'cel', source: '   ' };

  /** Every issue beneath `assignments.<key>`, flattened to what a pin asserts. */
  function issuesAt(key: string, value: unknown) {
    const result = AssignmentConfigSchema.safeParse({ assignments: { [key]: value } });
    if (result.success) return [];
    return result.error!.issues
      .filter((i) => i.path[0] === 'assignments' && i.path[1] === key)
      .map((i) => ({ code: i.code, path: i.path.map(String).join('.'), message: i.message }));
  }

  it.each([
    ['an `ast`-only envelope', AST_ONLY],
    ['a whitespace-only `source`', BLANK_SOURCE],
  ])('REFUSES %s through the node config: ONE issue, code `custom`, at the value\'s `source`, refusal sentence first', (_label, value) => {
    const issues = issuesAt('digest', value);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe('custom');
    expect(issues[0]!.path).toBe('assignments.digest.source');
    expect(issues[0]!.message.startsWith(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL)).toBe(true);
    expect(issues[0]!.message).toContain(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
  });

  it('REFUSES both spellings on the narrowed schema directly, with the same sentence at `source`', () => {
    for (const value of [AST_ONLY, BLANK_SOURCE]) {
      const result = AssignmentExpressionValueSchema.safeParse(value);
      expect(result.success).toBe(false);
      expect(result.error!.issues).toHaveLength(1);
      expect(result.error!.issues[0]!.path).toEqual(['source']);
      expect(result.error!.issues[0]!.message).toBe(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
    }
  });

  it('ACCEPTS a well-formed envelope unchanged — `source` present, even beside an `ast`', () => {
    const good = { dialect: 'cel', source: 'a > 1' };
    expect(issuesAt('digest', good)).toEqual([]);
    expect(AssignmentExpressionValueSchema.safeParse({ ...good, ast: { kind: 'x' } }).success).toBe(true);
  });

  it('CONTROL — `ExpressionSchema`, the persistence contract, still ACCEPTS both shapes', () => {
    expect(ExpressionSchema.safeParse(AST_ONLY).success).toBe(true);
    expect(ExpressionSchema.safeParse(BLANK_SOURCE).success).toBe(true);
  });
});

/**
 * `AssignmentConfigSchema.assignments` — the `__proto__` half of #17852,
 * filed on its own as #18847 and folded back into this ruling once PR #18688
 * released this file (maintainer ruling A/narrow, comment 5725370319).
 *
 * `__proto__` ONLY. This slot's key type is `z.string().min(1)` — no
 * grammar — so unlike `ObjectSchema.fields` there is no key-refusal half to
 * add: `constructor` and `prototype` are legal flow-VARIABLE names today and
 * this ruling does not narrow that accept set. `__proto__` is refused for the
 * same structural reason as the sibling slot: `z.record()`'s open-key branch
 * skips it before any key schema — including `.min(1)` — ever runs.
 */
describe('AssignmentConfigSchema.assignments — __proto__ pre-parse guard, constructor/prototype UNCHANGED', () => {
  it('refuses `assignments` carrying a `__proto__` own key, named at `assignments.__proto__`', () => {
    // `JSON.parse` is what makes `__proto__` an OWN enumerable key — an
    // object literal's `{ __proto__: ... }` sets the actual prototype
    // instead, and would never reach `z.record()`'s open-key loop as a key
    // at all.
    const config = JSON.parse('{"assignments":{"total":"{amount}","__proto__":"{evil}"}}');
    const result = AssignmentConfigSchema.safeParse(config);
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues.find((i) => i.path.join('.') === 'assignments.__proto__');
    expect(issue).toBeDefined();
    expect(issue?.code).toBe('custom');
    expect(issue?.message).toMatch(/__proto__/);
  });

  it('refuses `assignments` that is `__proto__` ALONE — no sibling key masks the drop', () => {
    const config = JSON.parse('{"assignments":{"__proto__":"{evil}"}}');
    const result = AssignmentConfigSchema.safeParse(config);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.some((i) => i.path.join('.') === 'assignments.__proto__')).toBe(true);
  });

  it.each(['constructor', 'prototype'])(
    'PRESERVATION: `%s` remains a legal flow-variable name — no ruling narrowed this slot\'s accept set',
    (name) => {
      const result = AssignmentConfigSchema.safeParse({ assignments: { [name]: 'x' } });
      expect(result.success).toBe(true);
      if (!result.success) return;
      expect((result.data.assignments as Record<string, unknown> | undefined)?.[name]).toBe('x');
    },
  );

  it('an absent `assignments` key still parses (the slot stays optional)', () => {
    expect(AssignmentConfigSchema.safeParse({}).success).toBe(true);
  });

  it('an ordinary `assignments` map with no reserved names still parses', () => {
    expect(AssignmentConfigSchema.safeParse({ assignments: { total: { dialect: 'cel', source: 'amount' } } }).success).toBe(true);
  });
});

/**
 * `AssignmentConfigSchema`'s OWN `.catchall()` — the third `__proto__` site
 * of the #17852 family and the one maintainer ruling A-narrow (comment
 * 5725370319) said would be «its own card when measured» (#19151).
 *
 * Different parser, different depth from the `assignments` guard above:
 * `z.record()`'s open-key branch skips `__proto__` above the KEY schema,
 * `handleCatchall` skips it above the CATCHALL schema (zod 4.4.3,
 * `v4/core/schemas.js` — the two `continue`s are one function apart). Neither
 * guard covers the other, and this object's top-level keys are an authoring
 * surface for flow-variable names BY DESIGN (the schema's own docblock:
 * «its top-level keys may be variables»), so the drop landed on data an
 * author wrote on purpose.
 *
 * The pins below assert BEHAVIOUR, not field presence: an authored top-level
 * `__proto__` must be refused LOUDLY — told apart here from the two silent
 * outcomes it could otherwise have (silently dropped, silently kept).
 */
describe('AssignmentConfigSchema — top-level __proto__ refused at the catchall', () => {
  /**
   * The three outcomes an authored key can meet, discriminated by one
   * function so a test cannot accidentally assert the wrong one. A bare
   * `success === false` would pass for a schema that refused EVERY config,
   * and a bare key check would pass for one that kept the key and reported
   * success — the defect and its over-correction both.
   */
  function classify(config: unknown, key: string): 'refused' | 'silently-dropped' | 'silently-kept' {
    const result = AssignmentConfigSchema.safeParse(config);
    if (!result.success) return 'refused';
    return Object.prototype.hasOwnProperty.call(result.data as object, key)
      ? 'silently-kept'
      : 'silently-dropped';
  }

  // `JSON.parse` is what makes `__proto__` an OWN enumerable key — an object
  // literal's `{ __proto__: ... }` sets the actual prototype instead and
  // never reaches `handleCatchall`'s `for (const key in input)` as a key at
  // all. Stored flow metadata arrives through exactly this door.
  const AUTHORED = '{"total":"{amount}","__proto__":"{evil}","other":1}';

  it('REFUSES it — neither silently dropped nor silently kept', () => {
    expect(classify(JSON.parse(AUTHORED), '__proto__')).toBe('refused');
  });

  it('names the key and locates it at the document root', () => {
    const result = AssignmentConfigSchema.safeParse(JSON.parse(AUTHORED));
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues.find((i) => i.path.join('.') === '__proto__');
    expect(issue).toBeDefined();
    expect(issue?.code).toBe('custom');
    expect(issue?.message).toContain('__proto__');
    // The refusal names the parser that would have dropped it. An author sent
    // to `z.record()` here would go looking at `assignments`, a different slot
    // with a different guard.
    expect(issue?.message).toContain('catchall');
    expect(issue?.message).toContain('assignment');
  });

  it('refuses a config that is `__proto__` ALONE — no sibling key masks the drop', () => {
    expect(classify(JSON.parse('{"__proto__":"{evil}"}'), '__proto__')).toBe('refused');
  });

  it('CONTROL — the same parse WITHOUT the guard silently drops it, on this exact zod', () => {
    // The instrument can see the defect: an unguarded object of the same
    // shape accepts the document and returns a different one. Without this
    // leg the pin above could be green because nothing ever reached the
    // catchall at all.
    const Unguarded = z.object({ assignments: z.record(z.string().min(1), z.unknown()).optional() })
      .catchall(z.unknown());
    const result = Unguarded.safeParse(JSON.parse(AUTHORED));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(Object.keys(result.data)).toEqual(['total', 'other']);
  });

  it.each(['constructor', 'prototype', 'toString'])(
    'PRESERVATION: `%s` remains a legal TOP-LEVEL variable name — only `__proto__` is refused',
    (name) => {
      // These reach the catchall unskipped and round-trip intact, so no
      // ruling narrows them. The guard refusing them would be a narrowing
      // nobody ordered.
      expect(classify(JSON.parse(JSON.stringify({ [name]: 'x', keep: 1 })), name)).toBe('silently-kept');
    },
  );

  it('PRESERVATION: every previously accepted shape still parses', () => {
    expect(AssignmentConfigSchema.safeParse({}).success).toBe(true);
    expect(AssignmentConfigSchema.safeParse({ assignments: {} }).success).toBe(true);
    expect(AssignmentConfigSchema.safeParse({ assignments: { total: { dialect: 'cel', source: 'amount' } } }).success).toBe(true);
    // The bare legacy config (no `assignments` wrapper) — the shape that makes
    // this top level an authoring surface in the first place.
    expect(AssignmentConfigSchema.safeParse({ decision: 'approved', digest: { dialect: 'cel' } }).success).toBe(true);
    // The canonical map's CEL envelope, and its malformed counterpart.
    expect(AssignmentConfigSchema.safeParse({ assignments: { d: { dialect: 'cel', source: 'a + b' } } }).success).toBe(true);
    expect(AssignmentConfigSchema.safeParse({ assignments: { d: { dialect: 'cel' } } }).success).toBe(false);
  });

  it('leaves the `assignments` slot\'s OWN guard and prescriptions untouched', () => {
    // Two guards, two depths: the nested one still fires at its own path, and
    // the array-form prescription still rides the record's `invalid_type`.
    const nested = AssignmentConfigSchema.safeParse(JSON.parse('{"assignments":{"__proto__":"{evil}"}}'));
    expect(nested.success).toBe(false);
    if (nested.success) return;
    expect(nested.error.issues.some((i) => i.path.join('.') === 'assignments.__proto__')).toBe(true);
    expect(AssignmentConfigSchema.safeParse({ assignments: [{ variable: 'digest', value: 1 }] }).error!.issues[0]!.message)
      .toBe(ASSIGNMENT_ARRAY_FORM_PRESCRIPTION);
  });

  it('the JSON projection is UNCHANGED — the guard adds no structure the Studio or the ledger can see', () => {
    // The wrapper is a `z.preprocess` pipe, which every spec walker resolves
    // through (`pipeAuthorableSide`). If it did not, the expression ledger
    // would lose `assignments.*` and the authorable surface would lose the
    // `assignments` row — silently, in both cases.
    const json = z.toJSONSchema(AssignmentConfigSchema, {
      target: 'draft-2020-12', io: 'input', unrepresentable: 'any',
    }) as { type?: string; properties?: Record<string, { additionalProperties?: Record<string, unknown> }> };
    expect(json.type).toBe('object');
    expect(Object.keys(json.properties ?? {})).toEqual(['assignments']);
    expect(json.properties?.assignments?.additionalProperties?.xExpression).toBe('value');
    const projected = getSchemalessNodeConfigJsonSchemas().assignment as
      { properties?: Record<string, { additionalProperties?: Record<string, unknown> }> };
    expect(projected.properties?.assignments?.additionalProperties?.xExpression).toBe('value');
  });
});

// ─── CRUD `fields` — a value slot (#19938) ────────────────────────────

/**
 * #19938 (the contract half of #11182 ruling D) — the `create_record` /
 * `update_record` `fields` map carries the value contract `assignments` has:
 * a field value may be a CEL value envelope beside a literal. The widening is
 * the valid envelope; the one shape it newly refused is a malformed envelope
 * (an object naming a string `dialect` that is not a valid CEL value
 * envelope), the edge #14149 accepted on `assignments.*`. #19939 (the C half)
 * then retired the `{token}` template dialect from the slot.
 */
describe('CRUD `fields` value contract — the CEL value envelope beside literals', () => {
  const PRICE_ENVELOPE = { dialect: 'cel', source: 'round(price * 100) / 100.0' };
  const configs = [
    ['create_record', CreateRecordConfigSchema, (fields: unknown) => ({ objectName: 'quote', fields })],
    ['update_record', UpdateRecordConfigSchema, (fields: unknown) => ({ objectName: 'quote', filter: { id: { dialect: 'cel', source: 'quoteId' } }, fields })],
  ] as const;

  it.each(configs)('%s: accepts a valid CEL value envelope as a field value, stored verbatim', (_type, schema, wrap) => {
    const result = schema.safeParse(wrap({ total: PRICE_ENVELOPE }));
    expect(result.success).toBe(true);
    // No transform: the stored shape IS the envelope the executor evaluates.
    expect((result.data as { fields: Record<string, unknown> }).fields.total).toEqual(PRICE_ENVELOPE);
  });

  it.each(configs)('%s PRESERVATION: every literal still parses, unchanged', (_type, schema, wrap) => {
    const fields = {
      subject: 'Follow up',                    // text
      due_date: '2026-10-17',                  // an ISO date, written as it is (a date macro is refused, #19939)
      cel_looking_text: 'a + b',               // a STRING is never CEL here
      n: 3, ok: true, nothing: null, empty: '',
      tags: ['a', 2, { dialect: 'cel' }],      // arrays are data, envelope-shaped members included
      payload: { nested: { dialect: 'cel' }, source: 'not an envelope without a dialect' },
      weird: { dialect: 1 },                   // a non-string `dialect` is a literal
    };
    const result = schema.safeParse(wrap(fields));
    expect(result.success).toBe(true);
    expect((result.data as { fields: Record<string, unknown> }).fields).toEqual(fields);
  });

  it.each(configs.flatMap(([type, schema, wrap]) => [
    [type, schema, wrap, 'no `source`', { dialect: 'cel' }, 'fields.total.source'],
    [type, schema, wrap, 'a whitespace-only `source`', { dialect: 'cel', source: '   ' }, 'fields.total.source'],
    [type, schema, wrap, 'an `ast`-only envelope', { dialect: 'cel', ast: { kind: 'const', value: 1 } }, 'fields.total.source'],
    // A `template` envelope is the field's TEXT form (ruling 6913660232 on
    // #34062): its dialect is taken, and its text is judged as a text slot, so
    // a single-brace token is refused at the source.
    [type, schema, wrap, 'a `template` text holding a single-brace token', { dialect: 'template', source: 'Hi {name}' }, 'fields.total.source'],
    [type, schema, wrap, 'an unknown dialect', { dialect: 'javascript', source: '1 + 1' }, 'fields.total.dialect'],
  ] as const))('%s REFUSES a malformed envelope with %s — code `custom`, at the field\'s path, led by the slot-neutral sentence', (_type, schema, wrap, _what, envelope, path) => {
    const result = schema.safeParse(wrap({ subject: 'x', total: envelope }));
    expect(result.success).toBe(false);
    const issues = result.error!.issues.filter((i) => i.path[0] === 'fields');
    expect(issues.map((i) => i.path.join('.'))).toEqual([path]);
    expect(issues[0]!.code).toBe('custom');
    expect(issues[0]!.message.startsWith(VALUE_ENVELOPE_REFUSAL)).toBe(true);
    // Q2: a refused FIELD value is not told it is an assignment.
    expect(issues[0]!.message).not.toMatch(/assignment/i);
  });

  it('the refusal sentence is slot-neutral, and the published assignment-era name IS it', () => {
    expect(ASSIGNMENT_VALUE_ENVELOPE_REFUSAL).toBe(VALUE_ENVELOPE_REFUSAL);
    expect(VALUE_ENVELOPE_REFUSAL).not.toMatch(/assignment/i);
    // One rule under two descriptions: the assignment map and the CRUD map
    // refuse the same envelope with the same issues.
    const bad = { dialect: 'template', source: 'x' };
    const a = AssignmentValueSchema.safeParse(bad);
    const f = FlowValueSlotSchema.safeParse(bad);
    expect(a.success).toBe(false);
    expect(f.success).toBe(false);
    expect(f.error!.issues.map((i) => [i.code, i.path.join('.'), i.message]))
      .toEqual(a.error!.issues.map((i) => [i.code, i.path.join('.'), i.message]));
    expect(AssignmentExpressionValueSchema.safeParse(bad).error!.issues[0]!.message).not.toMatch(/assignment/i);
  });

  it.each(configs)('%s declares the slot to the expression ledger: `xExpression: \'value\'` rides onto `fields`\' map value', (type, schema) => {
    const direct = z.toJSONSchema(schema, {
      target: 'draft-2020-12', io: 'input', unrepresentable: 'any',
    }) as { properties?: Record<string, { additionalProperties?: Record<string, unknown> }> };
    expect(direct.properties?.fields?.additionalProperties?.xExpression).toBe('value');
    // …and through the JSON map the reconciliation ratchet walks.
    const projected = getSchemalessNodeConfigJsonSchemas()[type] as
      { properties?: Record<string, { additionalProperties?: Record<string, unknown> }> };
    expect(projected.properties?.fields?.additionalProperties?.xExpression).toBe('value');
    // [#19939, stage S6] RE-JUDGED IN PLACE: `update_record.filter` carried no
    // marker as a match map. Its OPERANDS are value slots since S6, declared
    // once on `filter` itself (the ledger entry's `filterOperands` makes the
    // walks emit each operand) — never on its map value, a second slot.
    expect(projected.properties?.filter?.additionalProperties?.xExpression).toBeUndefined();
    expect((projected.properties?.filter as { xExpression?: string } | undefined)?.xExpression)
      .toBe(type === 'update_record' ? 'value' : undefined);
  });
});

/**
 * [#19939, stage S6] A `get_record` / `update_record` / `delete_record` node's
 * `filter` is a match condition whose OPERANDS are value slots (Fork R17 → A):
 * a CEL value envelope evaluated before the query, a query placeholder the
 * query engine resolves, or a literal. A flow `{…}` token at an operand is
 * refused, located at the operand, with its CEL spelling.
 */
describe('CRUD `filter` operands — value slots; the query placeholders stay (#19939, S6)', () => {
  const ENV = { dialect: 'cel', source: 'record.id' };
  const contracts = [
    ['get_record', GetRecordConfigSchema],
    ['update_record', UpdateRecordConfigSchema],
    ['delete_record', DeleteRecordConfigSchema],
  ] as const;
  const issuesOf = (schema: Parseable, filter: unknown) => {
    const result = schema.safeParse({ objectName: 'deal', filter });
    return result.success ? [] : (result.error!.issues as ReadonlyArray<{ code: string; path: PropertyKey[]; message: string }>);
  };

  it.each(contracts.flatMap(([type, schema]) => [
    [type, 'a field\'s value', schema, { id: '{record.id}' }, 'filter.id'],
    [type, 'an operator\'s comparand', schema, { amount: { $gt: '{record.amount}' } }, 'filter.amount.$gt'],
    [type, 'an `$in` element', schema, { id: { $in: ['r1', '{record.id}'] } }, 'filter.id.$in.1'],
    [type, 'a `$or` member\'s value', schema, { $or: [{ status: 'open' }, { owner: '{record.owner}' }] }, 'filter.$or.1.owner'],
    [type, 'a nested relation\'s value', schema, { account: { industry: '{record.industry}' } }, 'filter.account.industry'],
  ] as const))('%s REFUSES a flow token at %s — code `custom`, at the operand, with its envelope', (_type, _where, schema, filter, path) => {
    const issues = issuesOf(schema, filter);
    expect(issues.map((i) => [i.code, ['filter', ...i.path.slice(1)].join('.')])).toEqual([['custom', path]]);
    expect(issues[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(issues[0]!.message).toContain('an operand envelope is evaluated before the query');
    expect(issues[0]!.message).toContain('An operand that evaluates to `null` refuses the node');
  });

  it.each(contracts)('%s ACCEPTS an envelope at every operand position, stored verbatim', (_type, schema) => {
    const filter = {
      id: ENV, amount: { $gt: ENV }, ref: { $in: [ENV, 'r2'] }, $or: [{ owner: ENV }], account: { industry: ENV },
    };
    const result = schema.safeParse({ objectName: 'deal', filter });
    expect(result.success).toBe(true);
    expect((result.data as { filter: unknown }).filter).toEqual(filter);
  });

  it.each(contracts)('%s ACCEPTS a literal and hands a query placeholder on untouched, at any depth', (_type, schema) => {
    const filter = {
      status: 'open',
      owner_id: '{current_user_id}',
      org: '${current_org_id}',
      due: { $lt: '{today}', $gte: '{30_days_ago}' },
      $and: [{ closed_at: { $between: ['{last_month_start}', '{last_month_end}'] } }],
      note: { $contains: 'quarterly review' },
      n: { $gte: 3 }, flag: true, gone: null,
    };
    const result = schema.safeParse({ objectName: 'deal', filter });
    expect(result.success).toBe(true);
    expect((result.data as { filter: unknown }).filter).toEqual(filter);
  });

  it.each(contracts)('%s REFUSES a malformed envelope at an operand — led by the slot-neutral sentence, at its source', (_type, schema) => {
    const issues = issuesOf(schema, { owner: { $eq: { dialect: 'cel', source: '   ' } } });
    expect(issues.map((i) => [i.code, ['filter', ...i.path.slice(1)].join('.')])).toEqual([['custom', 'filter.owner.$eq.source']]);
    expect(issues[0]!.message.startsWith(VALUE_ENVELOPE_REFUSAL)).toBe(true);
  });

  it.each(contracts)('%s: the build doors\' value arm leaves an operand\'s envelope and token to their own judges — one finding, never two', (type) => {
    const extra = type === 'update_record' ? { fields: { stage: 'x' } } : {};
    // The envelope pass (`registerFlow`, `objectstack validate`) refuses the
    // malformed envelope, and the value-slot judge the token; the contract arm
    // must not report either a second time. What holds it: the `filter` ledger
    // rows make every issue under the filter one inside a value slot, which the
    // contract arm leaves to those judges.
    expect(flowNodeConfigRefusals(type, { objectName: 'deal', filter: { owner: { $eq: { dialect: 'cel', source: '   ' } } }, ...extra })).toEqual([]);
    expect(flowNodeConfigRefusals(type, { objectName: 'deal', filter: { owner: '{record.owner}' }, ...extra })).toEqual([]);
    // CONTROL: a filter that is not a map is still the contract's to refuse.
    expect(flowNodeConfigRefusals(type, { objectName: 'deal', filter: 'open', ...extra }).map((r) => [r.code, r.path]))
      .toEqual([['node-config-refused-by-contract', 'filter']]);
  });

  it.each(contracts)('%s declares the operands to the expression ledger on `filter`, once', (type, schema) => {
    const direct = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }) as
      { properties?: Record<string, { xExpression?: string; additionalProperties?: Record<string, unknown> }> };
    expect(direct.properties?.filter?.xExpression).toBe('value');
    expect(direct.properties?.filter?.additionalProperties?.xExpression).toBeUndefined();
    const projected = getSchemalessNodeConfigJsonSchemas()[type] as typeof direct;
    expect(projected.properties?.filter?.xExpression).toBe('value');
  });
});

/**
 * [#19939, stage S2] A `screen`'s three positions that hand a value to the
 * client are VALUE slots: an object form's `defaults.*`, a field's
 * `defaultValue` and an object form's `recordId`. Each takes a CEL value
 * envelope (evaluated by the executor before the screen is served) or a
 * literal; the `{token}` dialect is refused at all three. `recordId`'s literal
 * stays what it was — a string — and it gains the envelope arm.
 */
describe('screen value slots — `defaults.*`, a field\'s `defaultValue`, `recordId`', () => {
  const REC = { dialect: 'cel', source: 'rec' };
  const ROWS = { dialect: 'cel', source: 'rows' };
  const ID = { dialect: 'cel', source: 'record.id' };
  const issuesOf = (config: unknown) => {
    const result = ScreenConfigSchema.safeParse(config);
    return result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
  };

  it('accepts an envelope at each position, stored verbatim — the executor evaluates it', () => {
    const config = {
      objectName: 'account', mode: 'edit', recordId: ID,
      defaults: { parent: REC, contacts: ROWS },
      fields: [{ name: 'note', defaultValue: { dialect: 'cel', source: "'Hi ' + rec.name" } }],
    };
    const result = ScreenConfigSchema.safeParse(config);
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject(config);
  });

  it('PRESERVATION: every literal still parses, unchanged — a string id, any prefill value', () => {
    const literals = {
      objectName: 'account', mode: 'edit', recordId: 'acc_1',
      defaults: { stage: 'qualification', amount: 0, active: false, nothing: null, tags: ['a', { dialect: 'cel' }], meta: { source: 'x' } },
      fields: [
        { name: 'priority', defaultValue: 'normal' }, { name: 'n', defaultValue: 0 },
        { name: 'b', defaultValue: false }, { name: 'list', defaultValue: ['x'] }, { name: 'none' },
      ],
    };
    const result = ScreenConfigSchema.safeParse(literals);
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject(literals);
  });

  it.each([
    ['recordId', { objectName: 'account', mode: 'edit', recordId: '{record.id}' }, 'recordId', "{ dialect: 'cel', source: 'record.id' }"],
    ['defaults', { objectName: 'account', defaults: { name: '{lead.company}' } }, 'defaults.name', "{ dialect: 'cel', source: 'lead.company' }"],
    ['defaults, nested', { objectName: 'account', defaults: { tags: ['{lead.tag}'] } }, 'defaults.tags.0', "source: '[lead.tag]'"],
    ['defaultValue', { fields: [{ name: 'email', defaultValue: '{lead.email}' }] }, 'fields.0.defaultValue', "{ dialect: 'cel', source: 'lead.email' }"],
  ] as const)('refuses a `{token}` in %s, at its path, naming the CEL spelling', (_what, config, path, spelling) => {
    const issues = issuesOf(config);
    expect(issues.map((i) => [i.code, i.path])).toEqual([['custom', path]]);
    expect(issues[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(issues[0]!.message).toContain(spelling);
  });

  it.each([
    ['a number', 42], ['null', null], ['a list', ['acc_1']], ['a plain object', { id: 'acc_1' }], ['a boolean', true],
  ] as const)('recordId: refuses %s — an id is a string, or an envelope that evaluates to one', (_what, recordId) => {
    const issues = issuesOf({ objectName: 'account', mode: 'edit', recordId });
    expect(issues.map((i) => i.path)).toEqual(['recordId']);
    expect(issues[0]!.message).toBe(
      '`recordId` names the record an `edit` form opens: write the record\'s id as a string, or compute it with a CEL '
      + 'value envelope that evaluates to one, `{ dialect: \'cel\', source: \'record.id\' }`.',
    );
  });

  it.each([
    ['recordId', (e: unknown) => ({ objectName: 'a', mode: 'edit', recordId: e }), 'recordId'],
    ['defaults', (e: unknown) => ({ objectName: 'a', defaults: { k: e } }), 'defaults.k'],
    ['defaultValue', (e: unknown) => ({ fields: [{ name: 'k', defaultValue: e }] }), 'fields.0.defaultValue'],
  ] as const)('%s: a malformed envelope is refused, led by the slot-neutral envelope sentence', (_what, configOf, at) => {
    for (const envelope of [{ dialect: 'cel' }, { dialect: 'template', source: 'Hi {{ name }}' }]) {
      const issues = issuesOf(configOf(envelope));
      expect(issues.length, JSON.stringify(envelope)).toBeGreaterThan(0);
      for (const issue of issues) {
        expect(issue.path.startsWith(at), JSON.stringify(envelope)).toBe(true);
        expect(issue.message.startsWith(VALUE_ENVELOPE_REFUSAL), JSON.stringify(envelope)).toBe(true);
      }
    }
  });

  it('declares the three slots to the expression ledger — `xExpression: \'value\'` on the spec Zod, never on `visibleWhen`', () => {
    type Node = { properties?: Record<string, Node>; items?: Node; additionalProperties?: Node; anyOf?: Node[]; type?: string; xExpression?: string };
    for (const json of [
      z.toJSONSchema(ScreenConfigSchema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }) as Node,
      getSchemalessNodeConfigJsonSchemas().screen as Node,
    ]) {
      expect(json.properties?.defaults?.additionalProperties?.xExpression).toBe('value');
      expect(json.properties?.fields?.items?.properties?.defaultValue?.xExpression).toBe('value');
      expect(json.properties?.recordId?.xExpression).toBe('value');
      // The id's literal stays a string in the published shape, beside the envelope arm.
      expect(json.properties?.recordId?.anyOf?.map((arm) => arm.type)).toEqual(['string', 'object']);
      // `visibleWhen` keeps arriving through the descriptor channel alone.
      expect(json.properties?.fields?.items?.properties?.visibleWhen?.xExpression).toBeUndefined();
    }
  });
});
