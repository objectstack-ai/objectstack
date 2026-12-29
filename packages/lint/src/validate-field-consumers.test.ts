// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CubeSchema, ObjectSchema, deriveInlineRowFormFields, isInlineRowFormOffered } from '@objectstack/spec/data';
import { DatasetSchema, FormSchema } from '@objectstack/spec/ui';
import { PermissionSetSchema } from '@objectstack/spec/security';
import {
  CARRIER_ROOTS,
  CONSUMER_ROOTS,
  FIELD_NO_CONSUMERS,
  validateFieldConsumers as validateFieldConsumersUnrecorded,
} from './validate-field-consumers.js';
import { AUTHORING_COMMANDS, AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Every direct call below records what it fired, and the last cases
// in this file hold each recorded verdict to one line of at most 200
// characters — every firing variant this suite exercises, not a chosen few.
// Run the whole file: those cases read what the cases above fired.
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateFieldConsumers: typeof validateFieldConsumersUnrecorded = (...args) => {
  const findings = validateFieldConsumersUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

type AnyRec = Record<string, unknown>;

/**
 * objectstack#35889 (maintainer ruling B): a parent's form inlines a child's
 * grid only where one of the PARENT's field groups names the child. The
 * inline-grid fixtures below were written as "a relationship that sets
 * `inlineEdit`", so this spells that the new way: every relationship whose
 * `inlineEdit` is set (not `false`) gets a parent field group naming
 * `child.field` (#41413: a group places a lookup list as it places a
 * master_detail one). [#41414] The grid's layout keys moved onto that group
 * in spec 19.1.0, so this moves them the way the ADR-0087 conversion does:
 * `inlineEdit` (a `'grid'` / `'form'`) stays `inlineEdit`, `inlineColumns`
 * becomes `formColumns` and `inlineAmountField` `amountField`, and the FK
 * keeps none of them. The fixtures that set no `inlineEdit` (or `false`) are
 * the no-group controls.
 */
function placeInlineEdited(stack: AnyRec): AnyRec {
  const objects = Array.isArray(stack.objects) ? (stack.objects as AnyRec[]) : [];
  const groups = new Map<string, AnyRec[]>();
  const moved = new Map<AnyRec, AnyRec>();
  for (const obj of objects) {
    const fields = (obj.fields ?? {}) as Record<string, AnyRec>;
    let changed = false;
    const nextFields: Record<string, AnyRec> = { ...fields };
    for (const [name, def] of Object.entries(fields)) {
      const relationship = def && (def.type === 'lookup' || def.type === 'master_detail') && typeof def.reference === 'string';
      if (relationship && def.inlineEdit !== undefined && def.inlineEdit !== false) {
        const { inlineEdit, inlineColumns, inlineAmountField, ...rest } = def;
        const list = groups.get(def.reference as string) ?? [];
        list.push({
          key: `lines_${String(obj.name)}_${name}`,
          relatedList: `${String(obj.name)}.${name}`,
          ...(inlineEdit === 'grid' || inlineEdit === 'form' ? { inlineEdit } : {}),
          ...(inlineColumns !== undefined ? { formColumns: inlineColumns } : {}),
          ...(inlineAmountField !== undefined ? { amountField: inlineAmountField } : {}),
        });
        groups.set(def.reference as string, list);
        nextFields[name] = rest;
        changed = true;
      }
    }
    if (changed) moved.set(obj, { ...obj, fields: nextFields });
  }
  return {
    ...stack,
    objects: objects.map((original) => {
      const obj = moved.get(original) ?? original;
      const placed = groups.get(String(obj.name));
      return placed ? { ...obj, fieldGroups: [...((obj.fieldGroups as AnyRec[]) ?? []), ...placed] } : obj;
    }),
  };
}

/**
 * [ADR-0159 D7] Protocol 19 refuses a form a view container holds (`form`,
 * `formViews`) at parse: a form is its own `form` item under `forms:`, bound
 * by `object`. The suites below keep the form bodies they always judged and
 * lay each out as that item, the way the 19 conversion moves it: named
 * `OBJECT.KEY` after the slot that held it (the default slot is `form`, as
 * the parse's prescription names it), its `data` binding lifted to `object`.
 */
function formItems(object: string, slots: { form?: AnyRec; formViews?: Record<string, AnyRec> } = {}): AnyRec {
  const item = (key: string, body: AnyRec): AnyRec => {
    const { data: _binding, ...rest } = body;
    return { name: `${object}.${key}`, object, ...rest };
  };
  const forms = [
    ...(slots.form ? [item('form', slots.form)] : []),
    ...Object.entries(slots.formViews ?? {}).map(([key, body]) => item(key, body)),
  ];
  return forms.length > 0 ? { forms } : {};
}

/**
 * The HotCRM shape, reduced: two objects sharing a field NAME (`tax_rate`),
 * consumed on one and merely carried on the other, plus one field of every
 * verdict the rule distinguishes and one of every exemption it derives.
 */
function corpus(): AnyRec {
  return {
    objects: [
      {
        name: 'inv_product',
        label: 'Product',
        fields: {
          name: { type: 'text', label: 'Name' }, // title field → exempt
          sku: { type: 'text', label: 'SKU' }, // display-only: a view column
          list_price: { type: 'currency', label: 'List Price' }, // live: a formula reads it
          discount: { type: 'formula', expression: 'record.list_price * 0.1' }, // display-only: drawn
          tax_rate: { type: 'percent', label: 'Tax Rate' }, // carrier-only: translation + seed
          is_taxable: { type: 'boolean', label: 'Taxable' }, // inert: nothing at all
          weight: { type: 'number', label: 'Weight' }, // carrier-only: a flow WRITES it
          color: { type: 'text', label: 'Color' }, // carrier-only: a permission grants it
          owner_id: { type: 'lookup', reference: 'sys_user' }, // injected column re-declared → exempt
        },
      },
      {
        name: 'inv_line',
        label: 'Line',
        fields: {
          name: { type: 'text', label: 'Name' },
          product: { type: 'lookup', reference: 'inv_product', displayField: 'sku' },
          qty: { type: 'number', label: 'Qty' },
          tax_rate: { type: 'percent', label: 'Tax Rate' }, // live: its own formula reads it
          total: { type: 'formula', expression: 'record.qty * record.tax_rate' }, // display-only: a page draws it
          status: { type: 'select', label: 'Status' }, // live: a flow filter key
          memo: { type: 'text', label: 'Memo' }, // live: a hook handler reads it
          stage: { type: 'select', label: 'Stage' }, // live: a widget filter through its dataset
          amount: { type: 'currency', label: 'Amount' }, // live: a dataset measure
          order: { type: 'master_detail', reference: 'inv_order' }, // relationship → exempt
        },
      },
    ],
    views: [
      {
        list: {
          type: 'grid',
          data: { provider: 'object', object: 'inv_product' },
          columns: [{ field: 'sku' }, { field: 'discount' }],
        },
      },
    ],
    pages: [
      {
        name: 'line_detail',
        object: 'inv_line',
        regions: [
          {
            name: 'main',
            components: [
              { type: 'record:details', properties: { sections: [{ title: 'Main', fields: ['total', 'product'] }] } },
            ],
          },
        ],
      },
    ],
    flows: [
      {
        name: 'line_flow',
        type: 'record_change',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'inv_line', triggerType: 'record-created' } },
          { id: 'get', type: 'get_record', config: { objectName: 'inv_line', filter: { status: 'open' } } },
          {
            id: 'upd',
            type: 'update_record',
            config: { objectName: 'inv_product', fields: { weight: '{record.qty}' } },
          },
        ],
      },
    ],
    hooks: [
      {
        name: 'line_memo',
        object: 'inv_line',
        events: ['beforeInsert'],
        // Object-aware text scan: `tax_rate` here belongs to inv_line, and must
        // NOT rescue inv_product.tax_rate.
        handler: (ctx: { input: AnyRec }) => {
          ctx.input.memo = `rate ${ctx.input.tax_rate}`;
        },
      },
    ],
    datasets: [
      {
        name: 'line_metrics',
        object: 'inv_line',
        dimensions: [{ name: 'stage', field: 'stage', type: 'string' }],
        measures: [{ name: 'sum_amount', aggregate: 'sum', field: 'amount' }],
      },
    ],
    dashboards: [
      {
        name: 'board',
        widgets: [{ id: 'w', type: 'metric', dataset: 'line_metrics', filter: { stage: 'won' }, values: ['sum_amount'] }],
      },
    ],
    translations: [
      { en: { objects: { inv_product: { fields: { tax_rate: { label: 'Tax Rate' }, is_active: { label: 'x' } } } } } },
    ],
    data: [{ object: 'inv_product', records: [{ name: 'Widget', tax_rate: 0.2 }] }],
    // The spec's shape: a field-level grant is keyed `"<object>.<field>"` on
    // the set's `fields` (`PermissionSetSchema.fields`), never nested under
    // an object grant, whose schema is strict and has no `fields` key.
    permissions: [
      { name: 'ps', objects: { inv_product: { allowRead: true } }, fields: { 'inv_product.color': { readable: true, editable: false } } },
    ],
  };
}

const byPath = (findings: ReturnType<typeof validateFieldConsumers>) =>
  Object.fromEntries(findings.map((f) => [f.path, f]));

describe('validateFieldConsumers (#15922)', () => {
  it('reports exactly the carrier-only and inert fields, by rule id and declaration path', () => {
    const findings = validateFieldConsumers(corpus());
    expect(findings.map((f) => f.rule)).toEqual(Array(findings.length).fill(FIELD_NO_CONSUMERS));
    expect(findings.every((f) => f.severity === 'warning')).toBe(true);
    expect(findings.map((f) => f.path)).toEqual([
      'objects[0].fields.tax_rate',
      'objects[0].fields.is_taxable',
      'objects[0].fields.weight',
      'objects[0].fields.color',
    ]);
  });

  it('is object-aware: the same name is live on one object and carrier-only on the other', () => {
    const f = byPath(validateFieldConsumers(corpus()));
    const product = f['objects[0].fields.tax_rate'];
    expect(product).toBeDefined();
    expect(product.object).toBe('inv_product');
    expect(product.field).toBe('tax_rate');
    expect(product.verdict).toBe('carrier-only');
    expect(product.message).toContain('a consumer of the same name on "inv_line" does not count');
    expect(f['objects[1].fields.tax_rate']).toBeUndefined();
  });

  it("the corpus's permission set is one the spec accepts, field grant and all", () => {
    expect(PermissionSetSchema.safeParse((corpus().permissions as AnyRec[])[0]).success).toBe(true);
  });

  it('lists the carrier sites a removal must clean, with their config paths', () => {
    const f = byPath(validateFieldConsumers(corpus()));
    expect(f['objects[0].fields.tax_rate'].carriers).toEqual([
      'translations[0].en.objects.inv_product.fields.tax_rate',
      'data[0].records[0].tax_rate',
    ]);
    // A flow that only WRITES the field carries it.
    expect(f['objects[0].fields.weight'].verdict).toBe('carrier-only');
    expect(f['objects[0].fields.weight'].carriers).toEqual(['flows[0].nodes[2].config.fields.weight']);
    // A field-level permission grant carries it.
    expect(f['objects[0].fields.color'].verdict).toBe('carrier-only');
    expect(f['objects[0].fields.color'].carriers).toEqual(['permissions[0].fields["inv_product.color"]']);
    // Nothing at all.
    const inert = f['objects[0].fields.is_taxable'];
    expect(inert.verdict).toBe('inert');
    expect(inert.carriers).toEqual([]);
    expect(inert.message).toBe('declared, but nothing in this stack displays or reads it (inert)');
    expect(inert.message).not.toContain('same name');
  });

  // [#22161] The finding is printed on every validate / build / dev run, so it
  // carries ONE verdict sentence and ONE fix; the long reasoning lives in the
  // rule's explanation (`os explain field-no-consumers`), and the CLI's `rule:`
  // line names that command (pinned in packages/cli, where the line is drawn).
  describe('the printed shape: a verdict line, a fix line, the reasoning in the explanation', () => {
    it('inert: the verdict and the fix, each one line, neither restating the location', () => {
      const inert = byPath(validateFieldConsumers(corpus()))['objects[0].fields.is_taxable'];
      expect(inert.where).toBe('object "inv_product" · field "is_taxable"');
      expect(inert.message).toBe('declared, but nothing in this stack displays or reads it (inert)');
      expect(inert.hint).toBe('add it to a view column or a form section, or remove the declaration');
      for (const line of [inert.message, inert.hint]) {
        expect(line).not.toContain('\n');
        expect(line).not.toContain('inv_product');
      }
    });

    it('carrier-only: the verdict counts the carriers, the fix names each one a removal must clean', () => {
      const color = byPath(validateFieldConsumers(corpus()))['objects[0].fields.color'];
      expect(color.message).toBe(
        'declared, but nothing in this stack displays or reads it ' +
          '(carrier-only: 1 site(s) name it without reading it)',
      );
      expect(color.hint).toBe(
        'add it to a view column or a form section, or remove the declaration together with its ' +
          '1 carrier site(s): permissions[0].fields["inv_product.color"]',
      );
    });

    it('the reasoning is in the explanation, not on the finding', () => {
      const findings = validateFieldConsumers(corpus());
      const explanation = explainRule(FIELD_NO_CONSUMERS);
      expect(explanation?.rule).toBe(FIELD_NO_CONSUMERS);
      expect(explanation?.covers).toBe('what counts as a consumer');
      const text = explanation!.paragraphs.join('\n');
      // What the message used to enumerate inline now lives here, once.
      expect(text).toContain('A CARRIER names a field without reading it');
      expect(text).toContain('Verdicts are per object');
      expect(text).toContain('Test fixtures are never scanned');
      for (const finding of findings) {
        expect(finding.message).not.toContain('carrier, not a consumer');
        expect(finding.hint).not.toContain('Roots scanned');
      }
    });
  });

  it('names the roots it scanned on every finding and in the explanation', () => {
    const [first] = validateFieldConsumers(corpus());
    expect(first.rootsScanned).toEqual([...CONSUMER_ROOTS, ...CARRIER_ROOTS]);
    // Interpolated from the rule's own constants, never retyped.
    const text = explainRule(FIELD_NO_CONSUMERS)!.paragraphs.join('\n');
    expect(text).toContain(`Roots scanned: ${CONSUMER_ROOTS.join(', ')} (consumers) · ${CARRIER_ROOTS.join(', ')}`);
  });

  it('carries the positional path on the array-shaped field map', () => {
    const findings = validateFieldConsumers({
      objects: [{ name: 'o', fields: [{ name: 'name', type: 'text' }, { name: 'orphan', type: 'text' }] }],
      views: [{ list: { data: { object: 'o' }, columns: [{ field: 'name' }] } }],
    });
    expect(findings.map((f) => f.path)).toEqual(['objects[0].fields[1]']);
  });

  it('negative control: a stack whose every field is consumed yields no finding', () => {
    const findings = validateFieldConsumers({
      objects: [{ name: 'o', fields: { name: { type: 'text' }, a: { type: 'text' }, b: { type: 'number' } } }],
      views: [{ list: { data: { object: 'o' }, columns: [{ field: 'a' }], filter: { b: 1 } } }],
    });
    expect(findings).toEqual([]);
  });

  describe('skip gate — consumers declared elsewhere', () => {
    it('does not judge a stack with no consumer root', () => {
      expect(validateFieldConsumers({ objects: [{ name: 'o', fields: { x: { type: 'text' } } }] })).toEqual([]);
      expect(
        validateFieldConsumers({
          objects: [{ name: 'o', fields: { x: { type: 'text' } } }],
          translations: [{ en: { objects: { o: { fields: { x: { label: 'X' } } } } } }],
          data: [{ object: 'o', records: [{ x: 1 }] }],
        }),
      ).toEqual([]);
    });

    it('does judge once any consumer root is present, even an unrelated one', () => {
      const findings = validateFieldConsumers({
        objects: [{ name: 'o', fields: { name: { type: 'text' }, x: { type: 'text' } } }],
        apps: [{ name: 'app', navigation: [] }],
      });
      expect(findings.map((f) => f.path)).toEqual(['objects[0].fields.x']);
    });

    it('is silent on an empty or non-record input', () => {
      expect(validateFieldConsumers({})).toEqual([]);
      expect(validateFieldConsumers(null as unknown as AnyRec)).toEqual([]);
      expect(validateFieldConsumers({ objects: [null, { name: 'o' }], views: [{}] })).toEqual([]);
    });
  });

  describe('exemptions, each derived from the spec', () => {
    const withView = (fields: AnyRec, extra: AnyRec = {}): AnyRec => ({
      objects: [{ name: 'o', fields, ...extra }],
      views: [{ list: { data: { object: 'o' }, columns: [] } }],
    });

    it('the derived title field (ADR-0079 ladder) and an explicit nameField', () => {
      expect(validateFieldConsumers(withView({ title: { type: 'text' } }))).toEqual([]);
      expect(validateFieldConsumers(withView({ code: { type: 'text' } }, { nameField: 'code' }))).toEqual([]);
      // A non-title field on the same object is still judged.
      expect(validateFieldConsumers(withView({ title: { type: 'text' }, x: { type: 'text' } })).map((f) => f.field)).toEqual(['x']);
    });

    it('a re-declared registry-injected system column, per object', () => {
      expect(validateFieldConsumers(withView({ name: { type: 'text' }, created_at: { type: 'datetime' } }))).toEqual([]);
      // `ownership: 'none'` injects no owner_id, so a declared one is an ordinary field.
      expect(
        validateFieldConsumers(withView({ name: { type: 'text' }, owner_id: { type: 'lookup' } }, { ownership: 'none' })).map((f) => f.field),
      ).toEqual(['owner_id']);
    });

    it('a master_detail relationship (ADR-0035 readers), never a plain lookup', () => {
      expect(validateFieldConsumers(withView({ name: { type: 'text' }, parent: { type: 'master_detail', reference: 'p' } }))).toEqual([]);
      expect(
        validateFieldConsumers(withView({ name: { type: 'text' }, parent: { type: 'lookup', reference: 'p' } })).map((f) => f.field),
      ).toEqual(['parent']);
    });
  });

  describe('what credits a consumer, per root', () => {
    const one = (extra: AnyRec, field = 'x', type = 'text'): string[] =>
      validateFieldConsumers({
        objects: [{ name: 'o', fields: { name: { type: 'text' }, [field]: { type } } }, { name: 'other', fields: { name: { type: 'text' }, [field]: { type } } }],
        views: [{ list: { data: { object: 'other' }, columns: [{ field }] } }],
        ...extra,
      }).map((f) => `${f.object}.${f.field}`);

    it('a form section field on the `form` item bound to the object', () => {
      expect(one(formItems('o', { form: { data: { object: 'o' }, sections: [{ fields: ['x'] }] } }))).toEqual([]);
    });

    it('a page component binding through the page object', () => {
      expect(one({ pages: [{ name: 'p', object: 'o', regions: [{ components: [{ type: 'record:highlights', properties: { fields: ['x'] } }] }] }] })).toEqual([]);
    });

    it('a flow template token resolved through the trigger object', () => {
      expect(one({ flows: [{ name: 'f', nodes: [{ id: 's', type: 'start', config: { objectName: 'o' } }, { id: 'n', type: 'notify', config: { message: 'value {record.x}' } }] }] })).toEqual([]);
      // The same token under a flow bound to the OTHER object credits nothing here.
      expect(one({ flows: [{ name: 'f', nodes: [{ id: 's', type: 'start', config: { objectName: 'other' } }, { id: 'n', type: 'notify', config: { message: '{record.x}' } }] }] })).toEqual(['o.x']);
    });

    it('a validation predicate and a formula inside the object itself', () => {
      expect(
        one({
          objects: [{ name: 'o', fields: { name: { type: 'text' }, x: { type: 'number' }, y: { type: 'formula', expression: 'record.x * 2' } } }, { name: 'other', fields: { name: { type: 'text' } } }],
          views: [{ list: { data: { object: 'o' }, columns: [{ field: 'y' }] } }],
        }),
      ).toEqual([]);
      expect(one({ objects: [{ name: 'o', fields: { name: { type: 'text' }, x: { type: 'number' } }, validations: [{ name: 'v', condition: 'record.x > 0' }] }, { name: 'other', fields: { name: { type: 'text' } } }] })).toEqual([]);
    });

    it('a bare identifier inside an expression is a read; inside prose it is not', () => {
      // The showcase shape: a flow trigger condition naming the field with no `record.` prefix.
      expect(one({ flows: [{ name: 'f', nodes: [{ id: 's', type: 'start', config: { objectName: 'o', condition: 'x >= 5000' } }] }] })).toEqual([]);
      expect(one({ flows: [{ name: 'f', nodes: [{ id: 's', type: 'start', config: { objectName: 'o' }, description: 'fires when x is large' }] }] })).toEqual(['o.x']);
    });

    it('a roll-up reads the CHILD object field it aggregates', () => {
      const findings = validateFieldConsumers({
        objects: [
          { name: 'parent', fields: { name: { type: 'text' }, total: { type: 'summary', summaryOperations: { object: 'child', field: 'amount', function: 'sum' } } } },
          { name: 'child', fields: { name: { type: 'text' }, amount: { type: 'currency' } } },
        ],
        views: [{ list: { data: { object: 'parent' }, columns: [{ field: 'total' }] } }],
      });
      expect(findings).toEqual([]);
    });

    it('a hook body scanned as text, credited to the object the hook declares', () => {
      expect(one({ hooks: [{ name: 'h', object: 'o', events: ['beforeInsert'], body: "if (ctx.input.x) { ctx.input.x = 'v'; }", language: 'js' }] })).toEqual([]);
      expect(one({ hooks: [{ name: 'h', object: 'other', events: ['beforeInsert'], body: 'ctx.input.x' }] })).toEqual(['o.x']);
    });

    it('a text blob that names the object before the token credits that object', () => {
      expect(one({ actions: [{ name: 'a', object: 'other', body: "ctx.api.object('o').update({ x: 1 })" }] })).toEqual([]);
    });

    it('a dataset dimension, and a widget filter resolved through the dataset', () => {
      expect(one({ datasets: [{ name: 'd', object: 'o', dimensions: [{ name: 'dim', field: 'x' }] }] })).toEqual([]);
      expect(one({ datasets: [{ name: 'd', object: 'o' }], dashboards: [{ name: 'b', widgets: [{ id: 'w', dataset: 'd', filter: { x: 'v' } }] }] })).toEqual([]);
    });

    it('a carrier never rescues: translation, seed, mapping, permission grant, flow write', () => {
      expect(one({ translations: [{ en: { objects: { o: { fields: { x: { label: 'X' } } } } } }] })).toEqual(['o.x']);
      expect(one({ data: [{ object: 'o', records: [{ x: 1 }] }] })).toEqual(['o.x']);
      expect(one({ mappings: [{ name: 'm', targetObject: 'o', fieldMapping: [{ source: 'X', target: 'x' }] }] })).toEqual(['o.x']);
      expect(one({ permissions: [{ name: 'p', objects: { o: { allowRead: true } }, fields: { 'o.x': { readable: true } } }] })).toEqual(['o.x']);
      expect(one({ flows: [{ name: 'f', nodes: [{ id: 'u', type: 'update_record', config: { objectName: 'o', fields: { x: '1' } } }] }] })).toEqual(['o.x']);
    });

    it('prose naming the field is a carrier, and a vocabulary literal is nothing', () => {
      // `x` inside a description is not a read …
      expect(one({ apps: [{ name: 'app', description: 'shows x to everyone', navigation: [{ type: 'object', objectName: 'o' }] }] })).toEqual(['o.x']);
      // … and `type: 'summary'` never references a field named `summary`.
      expect(one({ apps: [{ name: 'app', navigation: [{ type: 'object', objectName: 'o' }] }] }, 'summary')).toEqual(['o.summary']);
    });
  });

  describe('the synthesized layout is a display consumer (#17135)', () => {
    /** An object whose only consumer root is an empty view — nothing NAMES a field. */
    const grouped = (fields: AnyRec, fieldGroups: unknown): AnyRec => ({
      objects: [{ name: 'o', fieldGroups, fields }],
      views: [{ list: { data: { object: 'o' }, columns: [] } }],
    });
    const reported = (stack: AnyRec): string[] => validateFieldConsumers(stack).map((f) => f.field);

    it('a field a declared group places on the layout is drawn, so it is not reported', () => {
      expect(
        validateFieldConsumers(
          grouped(
            { name: { type: 'text' }, street: { type: 'text', group: 'address' } },
            [{ key: 'address', label: 'Address' }],
          ),
        ),
      ).toEqual([]);
    });

    it('only a DECLARED group places anything — an undeclared key is not a placement', () => {
      expect(
        reported(
          grouped(
            { name: { type: 'text' }, street: { type: 'text', group: 'no_such_group' } },
            [{ key: 'address', label: 'Address' }],
          ),
        ),
      ).toEqual(['street']);
    });

    it('never the trailing flat bucket: an ungrouped field beside a grouped one is still judged', () => {
      expect(
        reported(
          grouped(
            { name: { type: 'text' }, street: { type: 'text', group: 'address' }, loose: { type: 'text' } },
            [{ key: 'address', label: 'Address' }],
          ),
        ),
      ).toEqual(['loose']);
    });

    it('an object declaring no field groups keeps every verdict it had', () => {
      expect(reported(grouped({ name: { type: 'text' }, loose: { type: 'text' } }, undefined))).toEqual(['loose']);
      expect(reported(grouped({ name: { type: 'text' }, loose: { type: 'text' } }, []))).toEqual(['loose']);
    });

    it('a hidden field earns nothing here — the derivation never draws one', () => {
      expect(
        reported(
          grouped(
            {
              name: { type: 'text' },
              street: { type: 'text', group: 'address' },
              secret: { type: 'text', group: 'address', hidden: true },
            },
            [{ key: 'address', label: 'Address' }],
          ),
        ),
      ).toEqual(['secret']);
    });

    it('reaches the array-shaped field map too', () => {
      expect(
        validateFieldConsumers({
          objects: [
            {
              name: 'o',
              fieldGroups: [{ key: 'address', label: 'Address' }],
              fields: [{ name: 'name', type: 'text' }, { name: 'street', type: 'text', group: 'address' }],
            },
          ],
          views: [{ list: { data: { object: 'o' }, columns: [] } }],
        }),
      ).toEqual([]);
    });
  });

  describe('an upsert identity inside a carrier root is a read (#17135)', () => {
    /** `x` is declared, `hidden` and `readonly` — the seeder-only identity shape. */
    const seeded = (extra: AnyRec): AnyRec => ({
      objects: [{ name: 'o', fields: { name: { type: 'text' }, x: { type: 'text', hidden: true, readonly: true } } }],
      views: [{ list: { data: { object: 'o' }, columns: [] } }],
      ...extra,
    });
    const reported = (stack: AnyRec): string[] => validateFieldConsumers(stack).map((f) => f.field);

    it("a seed's externalId names the column the loader matches on", () => {
      expect(reported(seeded({ data: [{ object: 'o', mode: 'upsert', externalId: 'x', records: [{ x: 'k1' }] }] }))).toEqual([]);
    });

    it('a composite externalId credits every member', () => {
      expect(
        validateFieldConsumers({
          objects: [{ name: 'o', fields: { name: { type: 'text' }, a: { type: 'text' }, b: { type: 'text' } } }],
          views: [{ list: { data: { object: 'o' }, columns: [] } }],
          data: [{ object: 'o', mode: 'upsert', externalId: ['a', 'b'], records: [{ a: '1', b: '2' }] }],
        }),
      ).toEqual([]);
    });

    it("an import mapping's upsertKey is the same read", () => {
      expect(
        reported(seeded({ mappings: [{ name: 'm', targetObject: 'o', mode: 'upsert', upsertKey: ['x'] }] })),
      ).toEqual([]);
    });

    it('⛔ hidden is not exempt — the matched pair differs only in the identity role', () => {
      // Same declaration, same object, no upsert matching on it.
      expect(reported(seeded({ data: [{ object: 'o', records: [{ x: 'k1' }] }] }))).toEqual(['x']);
      // A seeded VALUE stays a carrier even when an upsert matches on ANOTHER column.
      expect(
        reported(seeded({ data: [{ object: 'o', mode: 'upsert', externalId: 'name', records: [{ x: 'k1' }] }] })),
      ).toEqual(['x']);
    });
  });

  describe('registry wiring', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateFieldConsumers');

    it('is registered advisory, on all three commands, CLI-only with the full-snapshot reason', () => {
      expect(entry).toBeDefined();
      expect(entry!.tier).toBe('advisory');
      expect(entry!.commands).toEqual(AUTHORING_COMMANDS);
      expect(entry!.surfaces).toEqual(['cli']);
      expect(entry!.surfaceReason).toContain('per-write snapshot');
    });

    it('reaches every command through runAuthoringRules', () => {
      for (const command of AUTHORING_COMMANDS) {
        const found = runAuthoringRules(command, { normalized: corpus() }).filter((f) => f.rule === FIELD_NO_CONSUMERS);
        expect(found.map((f) => f.path), command).toEqual([
          'objects[0].fields.tax_rate',
          'objects[0].fields.is_taxable',
          'objects[0].fields.weight',
          'objects[0].fields.color',
        ]);
      }
    });
  });
});

/**
 * [#18550] The `displayField` consumer edge must refuse a `reference` carrier
 * it cannot read, rather than recording no edge at all.
 *
 * One of the measured residue sites of ruling letter E item 2 on #18095. The
 * read was `strName(field.reference)`, which answers `undefined` for an
 * unreadable carrier exactly as it does for an absent one — so a field a
 * lookup DOES display was recorded as consumed by nobody, and this rule then
 * reported it as carrier-only. The ledger under-reported, and the finding
 * pointed at the displayed field instead of the unreadable carrier.
 *
 * Absence keeps its answer: with no target there is no object to look a
 * `displayField` up on, so no edge is recorded and nothing throws.
 */
describe('validateFieldConsumers — an unreadable `reference` carrier is refused (#18550)', () => {
  const stackWith = (carrier: AnyRec): AnyRec => ({
    objects: [
      { name: 'crm_account', fields: { name: { type: 'text' }, legal_name: { type: 'text' } } },
      {
        name: 'crm_contact',
        fields: {
          name: { type: 'text' },
          account: { type: 'lookup', displayField: 'legal_name', ...carrier },
        },
      },
    ],
    // A consumer root OTHER than `objects` is this rule's entry condition
    // (`hasConsumerRoot`): with only `objects` present it returns early and
    // never walks a field, so a fixture without one would make every case
    // below vacuous.
    views: [{ name: 'contact_list', object: 'crm_contact', viewKind: 'list', columns: ['name'] }],
  });

  it('control: a READABLE carrier records the `displayField` edge, so the target is not carrier-only', () => {
    const findings = validateFieldConsumers(stackWith({ reference: 'crm_account' }));
    expect(findings.map((f) => f.path)).not.toContain('objects[0].fields.legal_name');
  });

  it('an OBJECT-valued carrier REFUSES — ⛔ not a silent missing edge', () => {
    const run = () => validateFieldConsumers(stackWith({ reference: { object: 'crm_account' } }));
    expect(run).toThrow(TypeError);
    // [#19289] `walkObject` asks `referenceTargetOf`, which reads the carrier
    // through `referenceCarrierOf` and so names itself in the refusal.
    expect(run).toThrow(/referenceTargetOf/);
    expect(run).toThrow(/`reference` is an object/);
    expect(run).toThrow(/FieldSchema declares it as an optional STRING/);
  });

  it.each([
    ['undefined (the key omitted)', {}],
    ['null (`StrictField` declares it nullable)', { reference: null }],
    ["'' (names no object)", { reference: '' }],
  ])('absence records no edge and does NOT throw: %s', (_label, carrier) => {
    // With no target there is no object to resolve `displayField` against, so
    // the displayed field is genuinely unconsumed here — the rule's ordinary
    // answer, reached without a throw.
    const findings = validateFieldConsumers(stackWith(carrier as AnyRec));
    expect(findings.map((f) => f.path)).toContain('objects[0].fields.legal_name');
  });
});

/**
 * [#19289] The `displayField` consumer edge of a `{ type: 'user' }` field lands
 * on `sys_user` even when no `reference` is written — the fourth defect of the
 * implicit-target census.
 *
 * This walk has NO type gate, so a `user` field reaches it, and the read went
 * through `referenceCarrierOf` — what the CARRIER says.
 * `IMPLICIT_REFERENCE_TARGETS` (`packages/spec/src/data/field-value.zod.ts`)
 * declares a `user` field's target "a CONSTANT OF THE TYPE", with metadata
 * authored without `reference` "fully specified, not under-specified", so the
 * carrier answered `undefined` and the edge onto `sys_user.<displayField>` was
 * never recorded. The field that column DOES display was then reported
 * consumed by nobody — the same silent under-record #19198 and #19264 repaired
 * at their own consumers.
 *
 * ⛔ Materiality, stated so the pin is not read wider than it is: the edge is
 * only recordable where `sys_user` is compiled INTO the linted stack, which is
 * what this fixture arranges. Where it is not, the ledger never declared the
 * target and the outcome is unchanged.
 *
 * The repair is not an arbiter swap at the call — the synthesized
 * `{ reference: field.reference }` literal threw `type` away before the arbiter
 * could see it. The field is now passed through whole.
 */
describe('[#19289] validateFieldConsumers — a `user` field displays a field on `sys_user`', () => {
  const stackWithUser = (assignee: AnyRec): AnyRec => ({
    objects: [
      { name: 'sys_user', fields: { name: { type: 'text' }, full_name: { type: 'text' } } },
      {
        name: 'crm_task',
        fields: {
          name: { type: 'text' },
          assignee: { type: 'user', displayField: 'full_name', ...assignee },
        },
      },
    ],
    views: [{ name: 'task_list', object: 'crm_task', viewKind: 'list', columns: ['name'] }],
  });

  /** Paths this rule reports — the displayed field appearing here IS the defect. */
  const pathsFor = (assignee: AnyRec) => validateFieldConsumers(stackWithUser(assignee)).map((f) => f.path);

  it('THE DEFECT: with no `reference`, `sys_user.full_name` is no longer reported as consumed by nobody', () => {
    expect(pathsFor({})).not.toContain('objects[0].fields.full_name');
  });

  it('the two legal spellings of one fully-specified field record the same edge', () => {
    expect(pathsFor({})).toEqual(pathsFor({ reference: 'sys_user' }));
  });

  it('control: an UNREADABLE carrier still REFUSES — the implicit target does not swallow it', () => {
    const run = () => validateFieldConsumers(stackWithUser({ reference: { object: 'sys_user' } }));
    expect(run).toThrow(TypeError);
    expect(run).toThrow(/`reference` is an object/);
  });
});

/**
 * [#20929] An inline grid column's `name` names a field of the CHILD object.
 *
 * `name` is a `LITERAL_KEYS` literal, so the general walk never read a column's
 * `name`, and the recommended identity-only column (`{ name: 'qty' }`) says
 * nothing else. `os validate` then warned that a field the grid draws was
 * inert. The fix reads `name` at that one position, against the child object
 * each carrier resolves. It does not drop `name` from the literals.
 *
 * One fixture carries every assertion. `inv` is the parent and `line` the
 * child, related by `line.invoice`. On `line`, `qty` is named only by the grid
 * column under test, and `memo` is named nowhere: `memo` is the control, still
 * reported. The parent declares a `qty` of its own that nothing reads, so it is
 * reported too. A column credited to the wrong object shows up as `inv.qty`
 * going quiet while `line.qty` stays reported.
 */
describe('[#20929] validateFieldConsumers — an inline grid column names a field of the CHILD object', () => {
  const data = { provider: 'object', object: 'inv' };
  const columns = [{ name: 'qty' }];

  const stack = (relationship: AnyRec, slots: Parameters<typeof formItems>[1] = {}, extra: AnyRec = {}): AnyRec => placeInlineEdited({
    objects: [
      { name: 'inv', fields: { name: { type: 'text' }, qty: { type: 'number' } } },
      {
        name: 'line',
        fields: {
          name: { type: 'text' },
          invoice: { type: 'master_detail', reference: 'inv', ...relationship },
          qty: { type: 'number' },
          // [#41581] `hidden`: no derivation draws it, so it stays the control
          // under a grid whose derived row form draws every other child field.
          memo: { type: 'text', hidden: true },
        },
      },
    ],
    views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    ...formItems('inv', slots),
    ...extra,
  });

  /** `object.field` → verdict, for every field the rule reports. */
  const verdicts = (s: AnyRec): Record<string, string> =>
    Object.fromEntries(validateFieldConsumers(s).map((f) => [`${f.object}.${f.field}`, f.verdict]));

  /** The child's `qty` credited; the parent's `qty` and the control still reported. */
  const CREDITED = { 'inv.qty': 'inert', 'line.memo': 'inert' };

  it('baseline: with no grid anywhere, all three fields are reported inert', () => {
    expect(verdicts(stack({}))).toEqual({ 'inv.qty': 'inert', 'line.qty': 'inert', 'line.memo': 'inert' });
  });

  it("a placing group's `formColumns`: the child is the object that declares the relationship, not the parent", () => {
    expect(verdicts(stack({ inlineEdit: 'grid', inlineColumns: columns }))).toEqual(CREDITED);
  });

  it("a `form` item's `subforms[].columns`: the child is the entry's `childObject`, not the form's object", () => {
    const form = { type: 'simple', data, subforms: [{ childObject: 'line', columns }] };
    expect(verdicts(stack({}, { form }))).toEqual(CREDITED);
  });

  it("a `form` item under any other key (an 18 `formViews` entry), `subforms[].columns` the same way", () => {
    const edit = { type: 'simple', data, subforms: [{ childObject: 'line', columns }] };
    expect(verdicts(stack({}, { formViews: { edit } }))).toEqual(CREDITED);
  });

  it('[#41414] a placing group\'s `formColumns` on a relationship no group may place draws no grid: its columns are a carrier', () => {
    const unplaced: AnyRec = {
      objects: [
        { name: 'inv', fields: { name: { type: 'text' }, qty: { type: 'number' } }, fieldGroups: [{ key: 'lines', relatedList: 'line', formColumns: columns }] },
        {
          name: 'line',
          fields: {
            name: { type: 'text' },
            invoice: { type: 'master_detail', reference: 'inv', relatedList: false },
            qty: { type: 'number' },
            memo: { type: 'text', hidden: true },
          },
        },
      ],
      views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    };
    const findings = validateFieldConsumers(unplaced);
    expect(Object.fromEntries(findings.map((f) => [`${f.object}.${f.field}`, f.verdict]))).toEqual({
      'inv.qty': 'inert',
      'line.qty': 'carrier-only',
      'line.memo': 'inert',
    });
    expect(findings.find((f) => f.object === 'line' && f.field === 'qty')?.carriers).toEqual([
      'objects[0].fieldGroups[0].formColumns[0].name',
    ]);
    // Control: a relationship the group may place draws the grid, and the
    // group's columns are read against the CHILD, not the parent's `qty`.
    const placedLine = { ...(unplaced.objects as AnyRec[])[1], fields: { ...((unplaced.objects as AnyRec[])[1].fields as AnyRec), invoice: { type: 'master_detail', reference: 'inv' } } };
    const placed = { ...unplaced, objects: [(unplaced.objects as AnyRec[])[0], placedLine] };
    expect(verdicts(placed)).toEqual(CREDITED);
  });

  it('[#41414] a placing group\'s `amountField` names a field of the CHILD', () => {
    const lines: AnyRec = {
      objects: [
        { name: 'inv', fields: { name: { type: 'text' }, qty: { type: 'number' } }, fieldGroups: [{ key: 'lines', relatedList: 'line', inlineEdit: 'form', formColumns: [{ name: 'name' }], amountField: 'qty' }] },
        {
          name: 'line',
          fields: {
            name: { type: 'text' },
            invoice: { type: 'master_detail', reference: 'inv' },
            qty: { type: 'number' },
            memo: { type: 'text', hidden: true },
          },
        },
      ],
      views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    };
    expect(verdicts(lines)).toEqual(CREDITED);
  });

  it('`name` anywhere else stays a literal: a dataset measure named like the field credits nothing', () => {
    const datasets = [{ name: 'line_stats', object: 'line', measures: [{ name: 'qty', aggregate: 'count' }] }];
    expect(verdicts(stack({}, {}, { datasets }))).toEqual({ 'inv.qty': 'inert', 'line.qty': 'inert', 'line.memo': 'inert' });
  });
});

/**
 * [#20951] Two more positions where an inline child collection names a CHILD
 * field without the walk crediting it there.
 *
 * Site 1 — a `subforms` entry's child-field keys, read per key. `amountField`
 * ("Numeric child column summed for the running total") and
 * `relationshipField` ("FK on the child pointing back to the parent") name
 * fields of the entry's `childObject`; `totalField` ("Parent field to receive
 * the rolled-up sum") names a field of the PARENT. The walk carried the
 * parent's context into the entry, so the child's amount column read as inert
 * while a same-named parent field was credited in its place.
 *
 * Site 2 — a DERIVED inline grid. A relationship field with `inlineEdit` and
 * no `inlineColumns`, or a `subforms` entry with no `columns`, draws the
 * columns `deriveInlineGridColumns` (`@objectstack/spec/data`) derives from
 * the child object. The rule credits exactly those, and nothing the derivation
 * leaves out.
 *
 * `inv` is the parent, `line` the child. Each declares a field the other's
 * key names, so a key read against the wrong object shows up as the wrong
 * one of the pair going quiet.
 */
describe('[#20951] validateFieldConsumers — a child collection credits its child fields per key, and a derived grid its derived columns', () => {
  const data = { provider: 'object', object: 'inv' };
  const MASTER_DETAIL = { type: 'master_detail', reference: 'inv' };

  const stack = (lineFields: AnyRec, slots: Parameters<typeof formItems>[1] = {}, invoice: AnyRec = MASTER_DETAIL): AnyRec => placeInlineEdited({
    objects: [
      { name: 'inv', fields: { name: { type: 'text' }, total: { type: 'number' }, line_total: { type: 'number' } } },
      { name: 'line', fields: { name: { type: 'text' }, invoice, ...lineFields } },
    ],
    views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    ...formItems('inv', slots),
  });

  /** `object.field` → verdict, for every field the rule reports. */
  const verdicts = (s: AnyRec): Record<string, string> =>
    Object.fromEntries(validateFieldConsumers(s).map((f) => [`${f.object}.${f.field}`, f.verdict]));

  describe('site 1: `amountField` and `relationshipField` on the child, `totalField` on the parent', () => {
    const lineFields = { qty: { type: 'number' }, line_total: { type: 'number' }, total: { type: 'number' }, memo: { type: 'text' } };
    const entry = (extra: AnyRec): AnyRec => ({ childObject: 'line', columns: [{ name: 'qty' }], ...extra });

    it('baseline: with neither key, every field but the grid column is reported', () => {
      const form = { type: 'simple', data, subforms: [entry({})] };
      expect(verdicts(stack(lineFields, { form }))).toEqual({
        'inv.total': 'inert',
        'inv.line_total': 'inert',
        'line.line_total': 'inert',
        'line.total': 'inert',
        'line.memo': 'inert',
      });
    });

    // [ADR-0049] Protocol 19 retired a form's `subforms`: the `forms:` door
    // refuses the key whole, at `subforms`, whatever its entries carry. The
    // suites here hand the rule that entry on unparsed input, where its key
    // walk reads `subforms` by name; without the key the item is one the spec
    // accepts, so the rest of the fixture is still a form the door takes.
    it('[ADR-0159 D7] the fixture is a `form` item: the spec refuses its `subforms`, and accepts the item without it', () => {
      const laidOut = formItems('inv', {
        form: { type: 'simple', data, subforms: [entry({ amountField: 'line_total', totalField: 'total', relationshipField: 'link' })] },
      });
      const [item] = laidOut.forms as AnyRec[];
      const parsed = FormSchema.safeParse(item);
      expect(parsed.success).toBe(false);
      expect(parsed.error!.issues.map((issue) => issue.path.join('.'))).toEqual(['subforms']);
      const { subforms: _retired, ...withoutTheKey } = item;
      const accepted = FormSchema.safeParse(withoutTheKey);
      expect(accepted.success, JSON.stringify(accepted.error?.issues)).toBe(true);
    });

    it("`amountField` credits the CHILD's field, `totalField` the PARENT's — each same-named counterpart stays reported", () => {
      const form = { type: 'simple', data, subforms: [entry({ amountField: 'line_total', totalField: 'total' })] };
      expect(verdicts(stack(lineFields, { form }))).toEqual({
        'inv.line_total': 'inert',
        'line.total': 'inert',
        'line.memo': 'inert',
      });
    });

    it('a `form` item under any other key (an 18 `formViews` entry), the same way', () => {
      const edit = { type: 'simple', data, subforms: [entry({ amountField: 'line_total', totalField: 'total' })] };
      expect(verdicts(stack(lineFields, { formViews: { edit } }))).toEqual({
        'inv.line_total': 'inert',
        'line.total': 'inert',
        'line.memo': 'inert',
      });
    });

    it('`relationshipField` credits the child FK the rows are loaded and saved by', () => {
      const link = { type: 'lookup', reference: 'inv' };
      const without = { type: 'simple', data, subforms: [entry({ amountField: 'line_total', totalField: 'total' })] };
      const withKey = { type: 'simple', data, subforms: [entry({ amountField: 'line_total', totalField: 'total', relationshipField: 'link' })] };
      expect(verdicts(stack({ ...lineFields, link }, { form: without }))['line.link']).toBe('inert');
      expect(verdicts(stack({ ...lineFields, link }, { form: withKey }))['line.link']).toBeUndefined();
    });

    it('control: each key is read against its own object, so swapped keys credit the swapped pair', () => {
      const form = { type: 'simple', data, subforms: [entry({ amountField: 'total', totalField: 'line_total' })] };
      // `amountField: 'total'` names the CHILD's `total`, `totalField:
      // 'line_total'` the PARENT's `line_total` — what the keys literally say.
      expect(verdicts(stack(lineFields, { form }))).toEqual({
        'inv.total': 'inert',
        'line.line_total': 'inert',
        'line.memo': 'inert',
      });
    });
  });

  describe('site 2: a grid with no authored columns draws the derived ones', () => {
    /** Three the derivation draws, and three it leaves out: JSON, `hidden`, `readonly`. */
    const lineFields = {
      qty: { type: 'number' },
      line_total: { type: 'currency' },
      memo: { type: 'text' },
      blob: { type: 'json' },
      secret: { type: 'text', hidden: true },
      frozen: { type: 'number', readonly: true },
    };
    /**
     * The parent's two fields (nothing reads them) and the one child field no
     * derivation draws: the `hidden` one. The grid leaves out the JSON and
     * `readonly` fields too, but [#21091] its per-row expand form draws them.
     */
    const DERIVED = {
      'inv.total': 'inert',
      'inv.line_total': 'inert',
      'line.secret': 'inert',
    };
    /** {@link DERIVED} plus the two the grid alone leaves out: reported wherever no derived row form is drawn. */
    const NO_ROW_FORM = { ...DERIVED, 'line.blob': 'inert', 'line.frozen': 'inert' };

    it('baseline: without `inlineEdit` no grid is drawn, and every child field is reported', () => {
      expect(verdicts(stack(lineFields))).toEqual({
        ...NO_ROW_FORM,
        'line.qty': 'inert',
        'line.line_total': 'inert',
        'line.memo': 'inert',
      });
    });

    it.each([['grid'], ['form'], [true]])('`inlineEdit: %s` with no `inlineColumns` credits the derived columns and row form, and only them', (inlineEdit) => {
      expect(verdicts(stack(lineFields, {}, { ...MASTER_DETAIL, inlineEdit }))).toEqual(DERIVED);
    });

    it('an empty `inlineColumns` is no authored list: the grid is derived', () => {
      expect(verdicts(stack(lineFields, {}, { ...MASTER_DETAIL, inlineEdit: 'grid', inlineColumns: [] }))).toEqual(DERIVED);
    });

    it('an authored `inlineColumns` replaces the derived COLUMNS: with `inlineEdit: form` only the named column is credited', () => {
      expect(verdicts(stack(lineFields, {}, { ...MASTER_DETAIL, inlineEdit: 'form', inlineColumns: [{ name: 'qty' }] }))).toEqual({
        ...NO_ROW_FORM,
        'line.line_total': 'inert',
        'line.memo': 'inert',
      });
    });

    it('[#41581] with `inlineEdit: grid` the derived row form is still offered, so the fields outside the named column are credited through it', () => {
      expect(verdicts(stack(lineFields, {}, { ...MASTER_DETAIL, inlineEdit: 'grid', inlineColumns: [{ name: 'qty' }] }))).toEqual(DERIVED);
    });

    it('`inlineEdit` on a field that is not a relationship draws no grid', () => {
      expect(verdicts(stack({ ...lineFields, tag: { type: 'text', inlineEdit: 'grid' } }))).toEqual({
        ...NO_ROW_FORM,
        'line.qty': 'inert',
        'line.line_total': 'inert',
        'line.memo': 'inert',
        'line.tag': 'inert',
      });
    });

    it('a column the budget collapses into the chooser is credited too: it is drawn on demand, never dropped', () => {
      const wide = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, { type: 'text' }]));
      const findings = verdicts(stack(wide, {}, { ...MASTER_DETAIL, inlineEdit: 'grid' }));
      expect(findings).toEqual({ 'inv.total': 'inert', 'inv.line_total': 'inert' });
    });

    it('a `subforms` entry with no `columns` credits the derived columns of its `childObject`', () => {
      const form = { type: 'simple', data, subforms: [{ childObject: 'line' }] };
      expect(verdicts(stack(lineFields, { form }))).toEqual(DERIVED);
    });

    it("a `subforms` entry's derivation excludes the `relationshipField` it names, which that key credits instead", () => {
      const link = { type: 'lookup', reference: 'inv' };
      const form = { type: 'simple', data, subforms: [{ childObject: 'line', relationshipField: 'link' }] };
      const findings = validateFieldConsumers(stack({ ...lineFields, link }, { form }));
      expect(findings.find((f) => f.object === 'line' && f.field === 'link')).toBeUndefined();
      expect(Object.fromEntries(findings.map((f) => [`${f.object}.${f.field}`, f.verdict]))).toEqual(DERIVED);
    });
  });
});

/**
 * [#20928] The third carrier of an inline grid: an `object-master-detail-form`
 * page block's `details` entries. Each entry names its child in `childObject`
 * and its grid in `columns`, exactly as a `subforms` entry does, so it is read
 * as a child collection: a column `name` and `amountField` /
 * `relationshipField` against the child, `totalField` against the parent the
 * block's `objectName` binds, and an entry with no `columns` credits the grid
 * the child derives.
 *
 * `inv` is the parent and `line` the child; each declares a field the other's
 * key names, so a key read against the wrong object shows up as the wrong one
 * of the pair going quiet. `memo` is named nowhere: the control.
 */
describe('[#20928] validateFieldConsumers — an `object-master-detail-form` detail entry is a child collection', () => {
  const data = { provider: 'object', object: 'inv' };

  const stack = (details: unknown[], slots?: AnyRec): AnyRec => ({
    objects: [
      { name: 'inv', fields: { name: { type: 'text' }, qty: { type: 'number' }, total: { type: 'number' } } },
      {
        name: 'line',
        fields: {
          name: { type: 'text' },
          invoice: { type: 'master_detail', reference: 'inv' },
          qty: { type: 'number' },
          total: { type: 'number' },
          line_total: { type: 'number' },
          memo: { type: 'text' },
        },
      },
    ],
    views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    pages: [{
      name: 'inv_entry',
      regions: [{
        name: 'main',
        components: [{ type: 'object-master-detail-form', properties: { objectName: 'inv', details } }],
      }],
      ...(slots ? { kind: 'slotted', slots } : {}),
    }],
  });

  /** `object.field` → verdict, for every field the rule reports. */
  const verdicts = (s: AnyRec): Record<string, string> =>
    Object.fromEntries(validateFieldConsumers(s).map((f) => [`${f.object}.${f.field}`, f.verdict]));

  /** Every non-name field of both objects, reported: what a block with no detail entry leaves. */
  const NOTHING_READ = {
    'inv.qty': 'inert',
    'inv.total': 'inert',
    'line.qty': 'inert',
    'line.total': 'inert',
    'line.line_total': 'inert',
    'line.memo': 'inert',
  };

  it('baseline: a block with no detail entry reads no field of either object', () => {
    expect(verdicts(stack([]))).toEqual(NOTHING_READ);
  });

  it("an authored column credits the CHILD's field, not the parent's same-named one", () => {
    const { 'line.qty': _credited, ...rest } = NOTHING_READ;
    expect(verdicts(stack([{ childObject: 'line', columns: [{ name: 'qty' }] }]))).toEqual(rest);
  });

  it("`amountField` credits the CHILD's field and `totalField` the PARENT's — each same-named counterpart stays reported", () => {
    const entry = { childObject: 'line', columns: [{ name: 'qty' }], amountField: 'line_total', totalField: 'total' };
    expect(verdicts(stack([entry]))).toEqual({
      'inv.qty': 'inert',
      'line.total': 'inert',
      'line.memo': 'inert',
    });
  });

  it('an entry with no `columns` credits the columns its child derives', () => {
    // `deriveInlineGridColumns` draws every editable child field but the
    // relationship back to the parent, so only the parent's two stay reported.
    expect(verdicts(stack([{ childObject: 'line' }]))).toEqual({ 'inv.qty': 'inert', 'inv.total': 'inert' });
  });

  it("control: the page slot map's own `details` key holds components, and one read as an entry is read exactly as anywhere else", () => {
    const component = { type: 'record:details', properties: { objectName: 'line', fields: ['memo'] } };
    const elsewhere = verdicts(stack([], { header: [component] }));
    // Non-vacuity: the component does read a field, so a slot that skipped it would show.
    expect(elsewhere['line.memo']).toBeUndefined();
    expect(verdicts(stack([], { details: [component] }))).toEqual(elsewhere);
  });
});

/**
 * [#21091] The family's closeout: the last positions where an inline child
 * collection reads a CHILD field that the rule called inert.
 *
 * Position 1 — the join key. A `lookup` or `master_detail` field that sets
 * `inlineEdit` is the key the renderer loads the child rows by and stamps on
 * every row it saves, whatever columns the grid draws. `master_detail` was
 * exempt already; `lookup` now reads the same.
 *
 * Position 2 — the per-row expand form. Each row of a derived grid can open a
 * full form whose fields `deriveInlineRowFormFields` (`@objectstack/spec/data`)
 * derives: it keeps the `richtext`, `json` and `readonly` fields the grid
 * leaves out. It is offered when `isInlineRowFormOffered` says so.
 *
 * Position 3 — an `object-master-detail-form` detail entry's authored
 * `formFields`, read against its `childObject` rather than the parent.
 *
 * `ord` is the parent and `itm` the child. `ord.notes` is a parent twin of the
 * child's `notes`, so a list read against the wrong object shows up as the
 * wrong one of the pair going quiet. `itm.secret` is `hidden`: no derivation
 * draws it and nothing names it — the control every case keeps reported.
 */
describe('[#21091] validateFieldConsumers — an inline collection reads its join key and its per-row expand form', () => {
  const data = { provider: 'object', object: 'ord' };
  const LOOKUP = { type: 'lookup', reference: 'ord' };
  const MASTER_DETAIL = { type: 'master_detail', reference: 'ord' };

  /** Drawn by the grid (`name`, `qty`), by the row form only (`notes`, `spec`, `frozen`), by nothing (`secret`). */
  const ITEM_FIELDS = {
    name: { type: 'text' },
    qty: { type: 'number' },
    notes: { type: 'richtext' },
    spec: { type: 'json' },
    frozen: { type: 'text', readonly: true },
    secret: { type: 'text', hidden: true },
  };

  const stack = (relationship: AnyRec, extra: { form?: AnyRec; details?: unknown[] } = {}): AnyRec => placeInlineEdited({
    objects: [
      { name: 'ord', fields: { name: { type: 'text' }, notes: { type: 'textarea' } } },
      { name: 'itm', fields: { ...ITEM_FIELDS, ord: relationship } },
    ],
    views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    ...formItems('ord', { form: extra.form }),
    ...(extra.details
      ? {
          pages: [{
            name: 'ord_entry',
            regions: [{
              name: 'main',
              components: [{ type: 'object-master-detail-form', properties: { objectName: 'ord', details: extra.details } }],
            }],
          }],
        }
      : {}),
  });

  /** `object.field` → verdict, for every field the rule reports. */
  const verdicts = (s: AnyRec): Record<string, string> =>
    Object.fromEntries(validateFieldConsumers(s).map((f) => [`${f.object}.${f.field}`, f.verdict]));

  /** Left reported once the grid, its row form and the join key are all credited. */
  const ALL_DRAWN = { 'ord.notes': 'inert', 'itm.secret': 'inert' };
  /** What a grid with no row form leaves: the row-form-only fields stay reported. */
  const GRID_ONLY = { ...ALL_DRAWN, 'itm.notes': 'inert', 'itm.spec': 'inert', 'itm.frozen': 'inert' };

  describe('position 1: the inline relationship is its grid\'s join key', () => {
    it('baseline: a `lookup` with no `inlineEdit` draws no grid, and it and every child field are reported', () => {
      expect(verdicts(stack(LOOKUP))).toEqual({ ...GRID_ONLY, 'itm.qty': 'inert', 'itm.ord': 'inert' });
    });

    it.each([['grid'], ['form'], [true]])('a `lookup` with `inlineEdit: %s` is read', (inlineEdit) => {
      expect(verdicts(stack({ ...LOOKUP, inlineEdit }))['itm.ord']).toBeUndefined();
    });

    it('and with authored `inlineColumns` that do not name it, too: the key is read whatever the grid draws', () => {
      const findings = verdicts(stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: [{ name: 'qty' }] }));
      // [#41581] The grid's derived row form draws the rest; the key is still read.
      expect(findings).toEqual(ALL_DRAWN);
    });

    it('`inlineEdit: false` draws no grid, so the `lookup` stays reported', () => {
      expect(verdicts(stack({ ...LOOKUP, inlineEdit: false }))['itm.ord']).toBe('inert');
    });

    it('a `lookup` whose `reference` is missing draws no grid, so it stays reported', () => {
      expect(verdicts(stack({ type: 'lookup', inlineEdit: 'grid' }))['itm.ord']).toBe('inert');
    });
  });

  describe('position 2: a derived grid\'s per-row expand form draws the fields the grid leaves out', () => {
    it.each([
      ['a `lookup` with `inlineEdit: grid`', { ...LOOKUP, inlineEdit: 'grid' }],
      ['a `lookup` with `inlineEdit: true`', { ...LOOKUP, inlineEdit: true }],
      ['a `master_detail` with `inlineEdit: form`', { ...MASTER_DETAIL, inlineEdit: 'form' }],
    ])('%s credits the row form\'s `richtext`, `json` and `readonly` fields — never the `hidden` one', (_label, relationship) => {
      expect(verdicts(stack(relationship))).toEqual(ALL_DRAWN);
    });

    it('a `subforms` entry with no `columns` credits its row form the same way', () => {
      const form = { type: 'simple', data, subforms: [{ childObject: 'itm', relationshipField: 'ord' }] };
      expect(verdicts(stack(LOOKUP, { form }))).toEqual(ALL_DRAWN);
    });

    it('a detail entry with no `columns` credits its row form the same way', () => {
      expect(verdicts(stack(LOOKUP, { details: [{ childObject: 'itm', relationshipField: 'ord' }] }))).toEqual(ALL_DRAWN);
    });

    it('an authored grid keeps no derived row form: a `subforms` entry with `columns` and a `relationshipField`', () => {
      const form = { type: 'simple', data, subforms: [{ childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }] }] };
      expect(verdicts(stack(LOOKUP, { form }))).toEqual(GRID_ONLY);
    });

    it('a computed field is no row-form input: it stays reported', () => {
      const withFormula: AnyRec = { ...stack({ ...LOOKUP, inlineEdit: 'grid' }) };
      const [ord, itm] = withFormula.objects as AnyRec[];
      withFormula.objects = [ord, { ...itm, fields: { ...(itm.fields as AnyRec), calc: { type: 'formula', expression: '1' } } }];
      expect(verdicts(withFormula)).toEqual({ ...ALL_DRAWN, 'itm.calc': 'inert' });
    });
  });

  describe('position 3: a detail entry\'s authored `formFields` names fields of its CHILD', () => {
    const entry = (extra: AnyRec): AnyRec => ({ childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }], ...extra });
    /** The authored grid draws `qty`; `name` is the title field; `ord` is read as `relationshipField`. */
    const AUTHORED_GRID = { 'ord.notes': 'inert', 'itm.notes': 'inert', 'itm.spec': 'inert', 'itm.frozen': 'inert', 'itm.secret': 'inert' };

    it('baseline: an authored grid with no `formFields` draws none of the row-form fields', () => {
      expect(verdicts(stack(LOOKUP, { details: [entry({})] }))).toEqual(AUTHORED_GRID);
    });

    it("`formFields` with `inlineMode: form` credits the CHILD's field, and the parent's twin stays reported", () => {
      const { 'itm.notes': _credited, ...rest } = AUTHORED_GRID;
      expect(verdicts(stack(LOOKUP, { details: [entry({ formFields: ['qty', 'notes'], inlineMode: 'form' })] }))).toEqual(rest);
    });

    it('`inlineMode: grid` with more form fields than grid columns: the form is offered, and its fields credited', () => {
      const details = [entry({ formFields: ['notes', 'spec', 'frozen'], inlineMode: 'grid' })];
      expect(verdicts(stack(LOOKUP, { details }))).toEqual({ 'ord.notes': 'inert', 'itm.secret': 'inert' });
    });

    it('`inlineMode: grid` with every form field among the grid columns: never offered, so the list draws nothing the grid does not', () => {
      const details = [entry({ columns: [{ name: 'qty' }, { name: 'name' }], formFields: ['qty'], inlineMode: 'grid' })];
      expect(verdicts(stack(LOOKUP, { details }))).toEqual(AUTHORED_GRID);
    });

    it('`inlineMode: grid` compares by name, not count: one form field among as many columns, missing from them, is offered and credited', () => {
      const details = [entry({ columns: [{ name: 'qty' }, { name: 'name' }], formFields: ['qty', 'notes'], inlineMode: 'grid' })];
      const { 'itm.notes': _credited, ...rest } = AUTHORED_GRID;
      expect(verdicts(stack(LOOKUP, { details }))).toEqual(rest);
    });

    it('kept as authored (`relationshipField` and `columns`), an omitted `inlineMode` is no form factor: a list the two columns already draw is never offered', () => {
      const details = [entry({ columns: [{ name: 'qty' }, { name: 'name' }], formFields: ['name'] })];
      expect(verdicts(stack(LOOKUP, { details }))).toEqual(AUTHORED_GRID);
    });

    it('kept as authored, an omitted `inlineMode` with one form field the two columns do not draw: offered though the list is shorter, and its field credited', () => {
      const details = [entry({ columns: [{ name: 'qty' }, { name: 'name' }], formFields: ['notes'] })];
      expect(verdicts(stack(LOOKUP, { details }))['itm.notes']).toBeUndefined();
    });

    it('kept as authored, an omitted `inlineMode` with more form fields than grid columns: the form is offered, and its fields credited', () => {
      const details = [entry({ formFields: ['notes', 'spec'] })];
      const findings = verdicts(stack(LOOKUP, { details }));
      expect(findings['itm.notes']).toBeUndefined();
      expect(findings['itm.spec']).toBeUndefined();
      expect(findings['itm.frozen']).toBe('inert');
    });

    it('derived (no authored columns), an omitted `inlineMode` is resolved by the renderer from the child, which this rule does not reproduce: the list is credited as drawn', () => {
      const details = [{ childObject: 'itm', relationshipField: 'ord', formFields: ['notes'] }];
      expect(verdicts(stack(LOOKUP, { details }))['itm.notes']).toBeUndefined();
    });

    it('an authored list replaces the derived row form: with a derived grid, only the listed field is credited', () => {
      // `inlineMode: form` offers it; the derived row form would also draw `spec` and `frozen`.
      const details = [{ childObject: 'itm', relationshipField: 'ord', formFields: ['notes'], inlineMode: 'form' }];
      expect(verdicts(stack(LOOKUP, { details }))).toEqual({
        'ord.notes': 'inert',
        'itm.spec': 'inert',
        'itm.frozen': 'inert',
        'itm.secret': 'inert',
      });
    });

    it('against a derived grid, the comparison reads the derived columns by name', () => {
      // The derived grid draws `name` and `qty`: `notes` is not among them, so the form is offered.
      const offered = [{ childObject: 'itm', relationshipField: 'ord', formFields: ['notes'], inlineMode: 'grid' }];
      expect(verdicts(stack(LOOKUP, { details: offered }))['itm.notes']).toBeUndefined();
      // `qty` is among them: nothing to open, and `notes` stays reported.
      const covered = [{ childObject: 'itm', relationshipField: 'ord', formFields: ['qty'], inlineMode: 'grid' }];
      expect(verdicts(stack(LOOKUP, { details: covered }))['itm.notes']).toBe('inert');
    });
  });

  /**
   * Position 4 — a `record:line_items` page block. Its `properties` is one
   * child entry: objectui's `LineItemsPanel` lists the `childObject` rows
   * whose `relationshipField` holds the page's record, draws the authored
   * `columns`, sums `amountField` and writes the sum to the parent's
   * `totalField`. It derives no column and offers no row form.
   */
  describe('position 4: a `record:line_items` block reads its columns and child keys against its `childObject`', () => {
    const block = (properties: AnyRec): AnyRec => ({
      ...stack(LOOKUP),
      pages: [{
        name: 'ord_record',
        type: 'record',
        object: 'ord',
        regions: [{ name: 'main', components: [{ type: 'record:line_items', properties }] }],
      }],
    });
    const UNREAD = {
      'ord.notes': 'inert',
      'itm.qty': 'inert',
      'itm.notes': 'inert',
      'itm.spec': 'inert',
      'itm.frozen': 'inert',
      'itm.secret': 'inert',
      'itm.ord': 'inert',
    };

    it('baseline: a block with no columns and no keys reads nothing, and derives nothing', () => {
      expect(verdicts(block({ childObject: 'itm' }))).toEqual(UNREAD);
    });

    it('its authored columns, `relationshipField` and `amountField` credit the CHILD; the parent twin stays reported', () => {
      const properties = { childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }, { name: 'notes' }], amountField: 'spec' };
      expect(verdicts(block(properties))).toEqual({ 'ord.notes': 'inert', 'itm.frozen': 'inert', 'itm.secret': 'inert' });
    });

    it('its `sort[].field` and `filter[].field` name CHILD fields: credited there, and the parent twin stays reported', () => {
      const properties = {
        childObject: 'itm',
        relationshipField: 'ord',
        columns: [{ name: 'qty' }],
        sort: [{ field: 'notes', order: 'desc' }],
        filter: [{ field: 'spec', operator: 'equals', value: 'x' }],
      };
      expect(verdicts(block(properties))).toEqual({ 'ord.notes': 'inert', 'itm.frozen': 'inert', 'itm.secret': 'inert' });
    });

    it('a field-keyed `filter` — a shape the panel lowers but the contract refuses — is read against the CHILD too', () => {
      const properties = { childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }], filter: { frozen: 'x' } };
      expect(verdicts(block(properties))).toEqual({ 'ord.notes': 'inert', 'itm.notes': 'inert', 'itm.spec': 'inert', 'itm.secret': 'inert' });
    });

    it('control: a `sort` and `filter` read against the child do not credit a field only the parent declares', () => {
      const properties = { childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }], sort: [{ field: 'notes' }] };
      const s = block(properties);
      const [ord, itm] = s.objects as AnyRec[];
      const { notes: _dropped, ...childFields } = itm.fields as AnyRec;
      s.objects = [ord, { ...itm, fields: childFields }];
      // The child no longer declares `notes`: the sort names nothing it has, and the parent's `notes` stays reported.
      expect(verdicts(s)['ord.notes']).toBe('inert');
    });

    it('control: the same properties under a component type that is no child entry credit no child column', () => {
      const s = block({ childObject: 'itm', columns: [{ name: 'qty' }] });
      const page = (s.pages as AnyRec[])[0];
      const region = (page.regions as AnyRec[])[0];
      (region.components as AnyRec[])[0].type = 'record:details';
      expect(verdicts(s)['itm.qty']).toBe('inert');
    });
  });

  /**
   * [#41581] Position 2b — an AUTHORED `inlineColumns` grid's derived row
   * form. objectui's `attachInlineSubforms` pairs a placed relationship's
   * authored columns, in the `'grid'` factor (declared, or the default for
   * anything but `'form'`), with `deriveInlineRowFormFields`, and the renderer
   * offers that form when `isInlineRowFormOffered` says so against the authored
   * columns. The lint credits the same fields under the same predicate.
   */
  describe('position 2b: an authored-columns grid offers the derived row form when a form field is outside its columns', () => {
    /** Every row-form field of `itm`, by name: what `deriveInlineRowFormFields` hands the renderer. */
    const ROW_FORM = ['name', 'qty', 'notes', 'spec', 'frozen'];

    it.each([
      ['`inlineEdit: grid`', { ...LOOKUP, inlineEdit: 'grid', inlineColumns: [{ name: 'qty' }] }],
      ['`inlineEdit: true` (read as the `grid` default)', { ...LOOKUP, inlineEdit: true, inlineColumns: [{ name: 'qty' }] }],
    ])('%s with one authored column: the row-form fields outside it are credited — never the `hidden` one', (_label, relationship) => {
      expect(verdicts(stack(relationship))).toEqual(ALL_DRAWN);
    });

    it('with no `inlineEdit` at all, placed by the parent\'s group: the `grid` default, credited the same way', () => {
      const s = stack({ ...LOOKUP, inlineColumns: [{ name: 'qty' }] });
      const [ord, itm] = s.objects as AnyRec[];
      s.objects = [{ ...ord, fieldGroups: [{ key: 'lines', relatedList: 'itm.ord' }] }, itm];
      expect(verdicts(s)).toEqual(ALL_DRAWN);
    });

    it('columns equal to the row form by name: the form is not offered, and nothing beyond the columns is credited', () => {
      const derived = deriveInlineRowFormFields({ fields: ITEM_FIELDS as Record<string, AnyRec> }, { relationshipField: 'ord' });
      expect(derived).toEqual(ROW_FORM);
      // Reordered, so a positional comparison would differ: the predicate reads names.
      const columns = [...ROW_FORM].reverse().map((name) => ({ name }));
      expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields: derived, columns })).toBe(false);
      expect(verdicts(stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: columns }))).toEqual(ALL_DRAWN);
      // Control: one column fewer and the form is offered, crediting the dropped field through it.
      const fewer = columns.filter((c) => c.name !== 'spec');
      expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields: derived, columns: fewer })).toBe(true);
      expect(verdicts(stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: fewer }))).toEqual(ALL_DRAWN);
    });

    it('unchanged: the default derived grid credits its derived columns and row form', () => {
      expect(verdicts(stack({ ...LOOKUP, inlineEdit: 'grid' }))).toEqual(ALL_DRAWN);
      expect(verdicts(stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: [] }))).toEqual(ALL_DRAWN);
    });

    it('unchanged: a declared `inlineEdit: form` gets no derived list, so only its authored column is credited', () => {
      expect(verdicts(stack({ ...LOOKUP, inlineEdit: 'form', inlineColumns: [{ name: 'qty' }] }))).toEqual(GRID_ONLY);
    });
  });

  /**
   * The boundary the pin does NOT cover: a row form opened with no field
   * list. An authored grid in the `form` factor with no `formFields` makes the
   * renderer open the child's default object form, which draws every visible
   * child field the way the child's own create and edit forms do. No spec
   * derivation states that form's field set, so this rule credits none of it
   * — pinned here so the boundary is a reading, not an omission.
   */
  describe('boundary: a row form opened with no field list is not credited', () => {
    it('authored `inlineColumns` with `inlineEdit: form`: the child fields outside the columns stay reported', () => {
      expect(verdicts(stack({ ...LOOKUP, inlineEdit: 'form', inlineColumns: [{ name: 'qty' }] }))).toEqual(GRID_ONLY);
    });

    it('a detail entry kept as authored with `inlineMode: form` and no `formFields`: the same', () => {
      const details = [{ childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }], inlineMode: 'form' }];
      expect(verdicts(stack(LOOKUP, { details }))).toEqual(GRID_ONLY);
    });
  });

  /**
   * The family's closing check, one row per position the card enumerates:
   * after it, `field-no-consumers` reports no inert verdict on any of these,
   * and the control — a child field nothing draws or names — stays inert in
   * every one of the same stacks. "The per-row expand form" here is the form
   * the spec derives (`deriveInlineRowFormFields`) and an authored
   * `formFields` list the form is offered for — not a form opened with no
   * field list (the boundary above).
   */
  describe('the enumeration pin', () => {
    const form = (subform: AnyRec): { form: AnyRec } => ({ form: { type: 'simple', data, subforms: [subform] } });
    const rows: [string, AnyRec, string][] = [
      ["a field read as an inline grid's join key", stack({ ...LOOKUP, inlineEdit: 'grid' }), 'itm.ord'],
      ['a field drawn by a derived inline-grid column', stack({ ...LOOKUP, inlineEdit: 'grid' }), 'itm.qty'],
      ['a field drawn by the per-row expand form (`richtext`)', stack({ ...LOOKUP, inlineEdit: 'grid' }), 'itm.notes'],
      ['a field drawn by the per-row expand form (`json`)', stack({ ...LOOKUP, inlineEdit: 'grid' }), 'itm.spec'],
      ['a field drawn by the per-row expand form (`readonly`)', stack({ ...LOOKUP, inlineEdit: 'grid' }), 'itm.frozen'],
      ["a subform entry's `amountField`", stack(LOOKUP, form({ childObject: 'itm', columns: [{ name: 'name' }], amountField: 'qty' })), 'itm.qty'],
      ["a subform entry's `relationshipField`", stack(LOOKUP, form({ childObject: 'itm', columns: [{ name: 'name' }], relationshipField: 'ord' })), 'itm.ord'],
      ['an authored `inlineColumns` member', stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: [{ name: 'notes' }] }), 'itm.notes'],
      ['an authored `subforms[].columns` member', stack(LOOKUP, form({ childObject: 'itm', columns: [{ name: 'spec' }] })), 'itm.spec'],
      ["a detail entry's authored `formFields` member", stack(LOOKUP, { details: [{ childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }], formFields: ['frozen'], inlineMode: 'form' }] }), 'itm.frozen'],
      [
        'a `record:line_items` block\'s column',
        {
          ...stack(LOOKUP),
          pages: [{
            name: 'ord_record',
            type: 'record',
            object: 'ord',
            regions: [{ name: 'main', components: [{ type: 'record:line_items', properties: { childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'notes' }] } }] }],
          }],
        },
        'itm.notes',
      ],
      ...([
        ['a `record:line_items` block\'s `sort[].field`', { sort: [{ field: 'spec', order: 'asc' }] }, 'itm.spec'],
        ['a `record:line_items` block\'s `filter[].field`', { filter: [{ field: 'notes', operator: 'equals', value: 'x' }] }, 'itm.notes'],
      ] as [string, AnyRec, string][]).map(([label, extra, key]): [string, AnyRec, string] => [
        label,
        {
          ...stack(LOOKUP),
          pages: [{
            name: 'ord_record',
            type: 'record',
            object: 'ord',
            regions: [{ name: 'main', components: [{ type: 'record:line_items', properties: { childObject: 'itm', relationshipField: 'ord', columns: [{ name: 'qty' }], ...extra } }] }],
          }],
        },
        key,
      ]),
    ];

    it.each(rows)('%s is not reported', (_label, s, key) => {
      expect(verdicts(s)[key]).toBeUndefined();
    });

    it.each(rows)('control, beside %s: a child field nothing draws or names stays inert', (_label, s) => {
      expect(verdicts(s)['itm.secret']).toBe('inert');
    });
  });
});

describe('[#21439] validateFieldConsumers — an analytics member credits every field its column path reads', () => {
  /**
   * `fx_ledger.account` → `fx_account`, `fx_account.region` → `fx_region`: each
   * lookup is named apart from its target, so a hop resolves through the
   * relationship's `reference` and never through an object that happens to
   * share its name. `name` is each object's title field, so it is exempt.
   */
  const OBJECTS = [
    { name: 'fx_ledger', fields: { name: { type: 'text' }, amount: { type: 'currency' }, account: { type: 'lookup', reference: 'fx_account' } } },
    { name: 'fx_account', fields: { name: { type: 'text' }, revenue: { type: 'currency' }, region: { type: 'lookup', reference: 'fx_region' } } },
    { name: 'fx_region', fields: { name: { type: 'text' }, zone: { type: 'number' } } },
  ];
  /** Every field the rule judges on {@link OBJECTS}, before anything reads one. */
  const JUDGED = [
    'fx_ledger.amount', 'fx_ledger.account', 'fx_account.revenue', 'fx_account.region', 'fx_region.zone',
  ];

  /** `object.field` → verdict, for every field the rule reports. */
  const verdicts = (s: AnyRec): Record<string, string> =>
    Object.fromEntries(validateFieldConsumers(s).map((f) => [`${f.object}.${f.field}`, f.verdict]));
  const reportedOf = (s: AnyRec): string[] => Object.keys(verdicts(s)).sort();
  const inertExcept = (read: readonly string[]): string[] => JUDGED.filter((k) => !read.includes(k)).sort();

  /**
   * The `include` every pin dataset declares: `account.region` declares both
   * joins (ADR-0021: "a.b" implicitly includes "a"), and as a dotted path it
   * names no field the general walk credits — the bare-column cell is the
   * control that shows it credits nothing on its own. (A bare entry,
   * `include: ['account']`, is a field name the general walk has always
   * credited, which would hide the member's own credit of the lookup.)
   */
  const INCLUDE = ['account.region'];

  /**
   * One builder per analytics slot that names a column, keyed by where the spec
   * declares it — the census below holds this key set equal to the spec's.
   */
  const SLOTS: Record<string, (column: string) => AnyRec> = {
    'datasets › dimensions › field': (column) => ({
      datasets: [{ name: 'ds', object: 'fx_ledger', include: INCLUDE, dimensions: [{ name: 'dim', field: column, type: 'number' }], measures: [] }],
    }),
    'datasets › measures › field': (column) => ({
      datasets: [{ name: 'ds', object: 'fx_ledger', include: INCLUDE, dimensions: [], measures: [{ name: 'mea', aggregate: 'max', field: column }] }],
    }),
    'analyticsCubes › dimensions › sql': (column) => ({
      analyticsCubes: [{ name: 'cube', sql: 'fx_ledger', dimensions: { dim: { label: 'Dim', type: 'number', sql: column } }, measures: {} }],
    }),
    'analyticsCubes › measures › sql': (column) => ({
      analyticsCubes: [{ name: 'cube', sql: 'fx_ledger', dimensions: {}, measures: { mea: { label: 'Mea', type: 'max', sql: column } } }],
    }),
  };

  /** Each shape a column takes, with every field the analytics door reads for it. */
  const SHAPES: [string, string, string[]][] = [
    ['a bare column', 'amount', ['fx_ledger.amount']],
    ['a one-hop path', 'account.revenue', ['fx_ledger.account', 'fx_account.revenue']],
    ['a two-hop path', 'account.region.zone', ['fx_ledger.account', 'fx_account.region', 'fx_region.zone']],
  ];

  /**
   * The column slots the spec declares on the two analytics roots, read off its
   * own schemas: every string whose pattern is the analytics column path (the
   * `[A-Za-z_]…(?:\.…)*` path half both slot patterns share). A slot the spec
   * adds there lands in this list and fails the equality below until it has a
   * builder — and a reader in `creditAnalyticsColumns`.
   */
  const specColumnSlots = (): string[] => {
    const COLUMN_PATH_SOURCE = /\[A-Za-z_\]\[A-Za-z0-9_\]\*\(\?:\\\.\[A-Za-z_\]\[A-Za-z0-9_\]\*\)\*/;
    const out: string[] = [];
    const walk = (doc: AnyRec, node: unknown, trail: readonly string[], seen: Set<unknown>): void => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      const rec = node as AnyRec;
      if (typeof rec.pattern === 'string' && COLUMN_PATH_SOURCE.test(rec.pattern)) out.push(trail.join(' › '));
      // A reused shape is emitted once under `$defs` and pointed at.
      if (typeof rec.$ref === 'string' && rec.$ref.startsWith('#/$defs/')) {
        walk(doc, (doc.$defs as AnyRec | undefined)?.[rec.$ref.slice('#/$defs/'.length)], trail, seen);
      }
      // Only `properties` names an authored key; every other edge keeps the trail.
      for (const [key, value] of Object.entries((rec.properties as AnyRec | undefined) ?? {})) {
        walk(doc, value, [...trail, key], new Set(seen));
      }
      for (const edge of ['items', 'additionalProperties']) walk(doc, rec[edge], trail, seen);
      for (const edge of ['anyOf', 'oneOf', 'allOf']) {
        if (Array.isArray(rec[edge])) for (const arm of rec[edge] as unknown[]) walk(doc, arm, trail, seen);
      }
    };
    for (const [root, schema] of [['analyticsCubes', CubeSchema], ['datasets', DatasetSchema]] as const) {
      const doc = z.toJSONSchema(schema as unknown as z.ZodType, { io: 'input', unrepresentable: 'any' }) as AnyRec;
      walk(doc, doc, [root], new Set());
    }
    return [...new Set(out)].sort();
  };

  it('the pin covers every column slot the spec declares on a dataset and a cube', () => {
    const slots = specColumnSlots();
    expect(slots.length).toBeGreaterThanOrEqual(4);
    expect(slots).toEqual(Object.keys(SLOTS).sort());
  });

  it('baseline: with no analytics member reading them, every judged field is inert', () => {
    expect(verdicts({ objects: OBJECTS, views: [{ list: { data: { object: 'fx_ledger' }, columns: [] } }] })).toEqual(
      Object.fromEntries(JUDGED.map((k) => [k, 'inert'])),
    );
  });

  describe('the enumeration pin: every slot × every shape credits each field the path reads', () => {
    const cells = Object.entries(SLOTS).flatMap(([slot, build]) =>
      SHAPES.map(([shape, column, read]): [string, string, AnyRec, string[]] => [slot, shape, { objects: OBJECTS, ...build(column) }, read]),
    );

    it('pins 4 slots × 3 shapes', () => {
      expect(cells).toHaveLength(12);
    });

    it.each(cells)('%s × %s: exactly the fields it reads leave the report', (_slot, _shape, s, read) => {
      expect(reportedOf(s)).toEqual(inertExcept(read));
    });
  });

  describe('a cube hop resolves through its declared join first, else the reference', () => {
    const ALT = { name: 'fx_account_alt', fields: { name: { type: 'text' }, revenue: { type: 'currency' } } };
    const cube = (joins: AnyRec | undefined): AnyRec => ({
      objects: [...OBJECTS, ALT],
      analyticsCubes: [{ name: 'cube', sql: 'fx_ledger', ...(joins ? { joins } : {}), dimensions: {}, measures: { mea: { label: 'M', type: 'sum', sql: 'account.revenue' } } }],
    });

    it('a declared join reaches its own object, and the reference target stays unread', () => {
      const v = verdicts(cube({ account: { name: 'fx_account_alt' } }));
      expect(v['fx_ledger.account']).toBeUndefined();
      expect(v['fx_account_alt.revenue']).toBeUndefined();
      expect(v['fx_account.revenue']).toBe('inert');
    });

    it('with no join for the hop, the reference target is read and the other object is not', () => {
      const v = verdicts(cube(undefined));
      expect(v['fx_account.revenue']).toBeUndefined();
      expect(v['fx_account_alt.revenue']).toBe('inert');
    });
  });

  describe('a path the door refuses names its fields as carriers, never as reads', () => {
    const dataset = (field: string, include: string[]): AnyRec => ({
      objects: OBJECTS,
      datasets: [{ name: 'ds', object: 'fx_ledger', include, dimensions: [], measures: [{ name: 'mea', aggregate: 'max', field }] }],
    });

    it('a dataset path whose join `include` does not declare: every field it names is carrier-only', () => {
      const findings = byPath(validateFieldConsumers(dataset('account.revenue', [])));
      for (const declaration of ['objects[0].fields.account', 'objects[1].fields.revenue']) {
        expect(findings[declaration].verdict).toBe('carrier-only');
        expect(findings[declaration].carriers).toEqual(['datasets[0].measures[0].field']);
      }
    });

    it('declaring the first hop does not declare the second: the two-hop path is still refused', () => {
      // `account` stays read here, by the bare `include` entry the general walk
      // credits — not by the refused member path.
      const v = verdicts(dataset('account.region.zone', ['account']));
      expect(v).toEqual({ 'fx_ledger.amount': 'inert', 'fx_account.revenue': 'inert', 'fx_account.region': 'carrier-only', 'fx_region.zone': 'carrier-only' });
    });

    it('declared, the same paths are read', () => {
      expect(reportedOf(dataset('account.revenue', INCLUDE))).toEqual(inertExcept(['fx_ledger.account', 'fx_account.revenue']));
      expect(reportedOf(dataset('account.region.zone', INCLUDE))).toEqual(
        inertExcept(['fx_ledger.account', 'fx_account.region', 'fx_region.zone']),
      );
    });

    it.each([
      ['a column the last hop does not declare', 'account.revnue', { 'fx_ledger.account': 'carrier-only', 'fx_account.revenue': 'inert' }],
      ['a hop that names no field', 'acount.revenue', { 'fx_ledger.account': 'inert', 'fx_account.revenue': 'inert' }],
      ['a hop through a field that is not a relationship', 'amount.revenue', { 'fx_ledger.amount': 'carrier-only', 'fx_account.revenue': 'inert' }],
    ])('a cube member through %s', (_label, sql, expected) => {
      const v = verdicts({
        objects: OBJECTS,
        analyticsCubes: [{ name: 'cube', sql: 'fx_ledger', dimensions: { dim: { label: 'D', type: 'string', sql } }, measures: {} }],
      });
      expect(v).toMatchObject(expected);
    });

    it('a lookup named like its target object gains no read from a refused path (the slot is not text-scanned)', () => {
      const v = verdicts({
        objects: [
          { name: 'fx_ledger', fields: { name: { type: 'text' }, fx_account: { type: 'lookup', reference: 'fx_account' } } },
          { name: 'fx_account', fields: { name: { type: 'text' }, revenue: { type: 'currency' } } },
        ],
        datasets: [{ name: 'ds', object: 'fx_ledger', dimensions: [], measures: [{ name: 'mea', aggregate: 'max', field: 'fx_account.revenue' }] }],
      });
      expect(v).toEqual({ 'fx_ledger.fx_account': 'carrier-only', 'fx_account.revenue': 'carrier-only' });
    });
  });

  describe('a path the graph cannot judge credits the fields it resolves', () => {
    it('a hop to an object this stack does not define: the lookup on the base object is read', () => {
      const v = verdicts({
        objects: [{ name: 'fx_ledger', fields: { name: { type: 'text' }, manager: { type: 'lookup', reference: 'ext_person' } } }],
        analyticsCubes: [{ name: 'cube', sql: 'fx_ledger', dimensions: { dim: { label: 'D', type: 'string', sql: 'manager.email' } }, measures: {} }],
      });
      expect(v).toEqual({});
    });

    it('the row wildcard reads no field and credits none', () => {
      const v = verdicts({
        objects: OBJECTS,
        analyticsCubes: [{ name: 'cube', sql: 'fx_ledger', dimensions: {}, measures: { rows: { label: 'Rows', type: 'count', sql: '*' } } }],
      });
      expect(Object.keys(v).sort()).toEqual([...JUDGED].sort());
    });

    it('a base object this stack does not define leaves the slot to the general walk, as before', () => {
      const v = verdicts({
        objects: OBJECTS,
        analyticsCubes: [{ name: 'cube', sql: 'ext_ledger', dimensions: { dim: { label: 'D', type: 'number', sql: 'account.revenue' } }, measures: {} }],
      });
      expect(Object.keys(v).sort()).toEqual([...JUDGED].sort());
    });
  });
});

describe('[#32256] validateFieldConsumers — a row-level security predicate reads the fields it names', () => {
  /** `owner` is what the policies below filter on; `region` is named by nothing but what each case adds. */
  const stack = (permissionSet: AnyRec): AnyRec => ({
    objects: [
      { name: 'inv', fields: { name: { type: 'text' }, owner: { type: 'text' }, region: { type: 'text' } } },
      { name: 'other', fields: { name: { type: 'text' }, owner: { type: 'text' } } },
    ],
    views: [{ list: { data: { object: 'inv' }, columns: [] } }, { list: { data: { object: 'other' }, columns: [] } }],
    permissions: [{ name: 'contributor', objects: { inv: { allowRead: true } }, ...permissionSet }],
  });
  const OWN_ROWS = { name: 'own_rows', object: 'inv', operation: 'select', using: 'owner == current_user.email' };
  const OWNER_KEPT = { name: 'owner_kept', object: 'inv', operation: 'update', check: 'owner == current_user.email' };

  /** `object.field` → verdict, for every field the rule reports. */
  const verdicts = (s: AnyRec): Record<string, string> =>
    Object.fromEntries(validateFieldConsumers(s).map((f) => [`${f.object}.${f.field}`, f.verdict]));
  const UNREAD = { 'inv.region': 'inert', 'other.owner': 'inert' };

  it('baseline: with no policy, `owner` is reported on both objects', () => {
    expect(verdicts(stack({}))).toEqual({ ...UNREAD, 'inv.owner': 'inert' });
  });

  it('a `using` predicate reads its bare field, on the object the policy names', () => {
    expect(verdicts(stack({ rowLevelSecurity: [OWN_ROWS] }))).toEqual(UNREAD);
  });

  it('a `check` predicate is the same read, on the row a write produces (ADR-0058 D4)', () => {
    expect(verdicts(stack({ rowLevelSecurity: [OWNER_KEPT] }))).toEqual(UNREAD);
  });

  it('every field a compound predicate names is read', () => {
    const both = { ...OWN_ROWS, using: "owner == current_user.email && region == 'emea'" };
    expect(verdicts(stack({ rowLevelSecurity: [both] }))).toEqual({ 'other.owner': 'inert' });
  });

  it('a name-keyed permission set map reads the same way', () => {
    const s = { ...stack({}), permissions: { contributor: { name: 'contributor', rowLevelSecurity: [OWN_ROWS] } } };
    expect(verdicts(s)).toEqual(UNREAD);
  });

  it('⛔ a field-level grant beside the policy stays a carrier', () => {
    const s = stack({ fields: { 'inv.region': { readable: true, editable: false } }, rowLevelSecurity: [OWN_ROWS] });
    expect(PermissionSetSchema.safeParse((s.permissions as AnyRec[])[0]).success).toBe(true);
    const region = validateFieldConsumers(s).find((f) => f.object === 'inv' && f.field === 'region');
    expect(region?.verdict).toBe('carrier-only');
    expect(region?.carriers).toEqual(['permissions[0].fields["inv.region"]']);
  });

  it('⛔ a predicate credits only the object it filters, never another declaring the same name', () => {
    const findings = verdicts(stack({ rowLevelSecurity: [OWN_ROWS] }));
    expect(findings['other.owner']).toBe('inert');
  });

  it("an object's `defaultRowScope` is the same policy, on the object that declares it", () => {
    const s = stack({});
    (s.objects as AnyRec[])[0].defaultRowScope = { operation: 'all', using: "region == 'emea'", check: 'owner == current_user.email' };
    expect(verdicts(s)).toEqual({ 'other.owner': 'inert' });
  });

  it('⛔ an object key that is not its row scope reads a bare word as prose, as before', () => {
    const s = stack({});
    (s.objects as AnyRec[])[0].description = "region == 'emea'";
    expect(verdicts(s)['inv.region']).toBe('inert');
  });
});

describe('[#32256] validateFieldConsumers — an inline grid reads its line-position field', () => {
  const data = { provider: 'object', object: 'ord' };
  const LOOKUP = { type: 'lookup', reference: 'ord' };

  /** The child of every grid below: `position` comes first, so it is the line-position field. */
  const LINE_FIELDS = {
    name: { type: 'text' },
    qty: { type: 'number' },
    position: { type: 'number' },
    sort_order: { type: 'number' },
  };

  const stack = (relationship: AnyRec, extra: AnyRec = {}, lineFields: AnyRec = LINE_FIELDS): AnyRec => placeInlineEdited({
    objects: [
      { name: 'ord', fields: { name: { type: 'text' } } },
      { name: 'lin', fields: { ...lineFields, ord: relationship } },
    ],
    views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    ...extra,
  });
  const reported = (s: AnyRec, object = 'lin'): string[] =>
    validateFieldConsumers(s).filter((f) => f.object === object).map((f) => f.field).sort();

  it('baseline: a relationship that draws no grid leaves both sort-named fields reported', () => {
    expect(reported(stack(LOOKUP))).toEqual(['ord', 'position', 'qty', 'sort_order']);
  });

  it('a grid with authored `inlineColumns` reads `position`, which no column draws', () => {
    expect(reported(stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: [{ name: 'qty' }] }))).toEqual(['sort_order']);
  });

  it('a grid with derived columns reads it too (the derivation skips it as a column)', () => {
    expect(reported(stack({ ...LOOKUP, inlineEdit: 'grid' }))).toEqual(['sort_order']);
  });

  it('a `form` item `subforms` entry reads it on its `childObject`', () => {
    const entry = { childObject: 'lin', relationshipField: 'ord', columns: [{ name: 'qty' }] };
    const s = stack(LOOKUP, formItems('ord', { form: { type: 'simple', data, subforms: [entry] } }));
    expect(reported(s)).toEqual(['sort_order']);
  });

  it('an `object-master-detail-form` detail entry reads it on its `childObject`', () => {
    const entry = { childObject: 'lin', relationshipField: 'ord', columns: [{ name: 'qty' }] };
    const s = stack(LOOKUP, {
      pages: [{
        name: 'ord_entry',
        regions: [{ name: 'main', components: [{ type: 'object-master-detail-form', properties: { objectName: 'ord', details: [entry] } }] }],
      }],
    });
    expect(reported(s)).toEqual(['sort_order']);
  });

  it('the line-position field is the first sort name in the child\'s FIELD order, not the list\'s', () => {
    const swapped = { name: { type: 'text' }, qty: { type: 'number' }, sort_order: { type: 'number' }, position: { type: 'number' } };
    expect(reported(stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: [{ name: 'qty' }] }, {}, swapped))).toEqual(['position']);
  });

  it('[#46726] a sort-named field that is no number is not read for its name: the number after it is', () => {
    // Hidden, so that no row form draws it and only its name could count it.
    const typed = { name: { type: 'text' }, qty: { type: 'number' }, sort_order: { type: 'text', hidden: true }, position: { type: 'number' } };
    expect(reported(stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: [{ name: 'qty' }] }, {}, typed))).toEqual(['sort_order']);
  });

  it('⛔ a child field the grid does not derive stays reported, and so does the parent\'s own sort-named field', () => {
    const s = stack({ ...LOOKUP, inlineEdit: 'grid', inlineColumns: [{ name: 'qty' }] });
    (s.objects as AnyRec[])[0].fields = { name: { type: 'text' }, position: { type: 'number' } };
    expect(reported(s)).toEqual(['sort_order']);
    expect(reported(s, 'ord')).toEqual(['position']);
  });
});

describe('[#32282] validateFieldConsumers — a field permission\'s row condition reads the fields it names', () => {
  /** `status` is what the conditions below read; `region` is the field each entry grants on. */
  const stack = (fields: AnyRec, permissions?: unknown): AnyRec => ({
    objects: [
      { name: 'inv', fields: { name: { type: 'text' }, status: { type: 'text' }, owner: { type: 'text' }, region: { type: 'text' } } },
      { name: 'other', fields: { name: { type: 'text' }, status: { type: 'text' } } },
    ],
    views: [{ list: { data: { object: 'inv' }, columns: [] } }, { list: { data: { object: 'other' }, columns: [] } }],
    permissions: permissions ?? [{ name: 'approver', objects: { inv: { allowRead: true, allowEdit: true } }, fields }],
  });
  const LOCKED = { editable: true, when: "status in ['draft', 'submitted']" };

  /** The `object.field` of every finding, sorted. */
  const reported = (s: AnyRec): string[] =>
    validateFieldConsumers(s).map((f) => `${f.object}.${f.field}`).sort();

  it('the fixture is a field permission the spec accepts, `when` and all', () => {
    const set = (stack({ 'inv.region': LOCKED }).permissions as AnyRec[])[0];
    expect(PermissionSetSchema.safeParse(set).success).toBe(true);
  });

  it('baseline: with no condition, `status` is reported', () => {
    expect(reported(stack({ 'inv.region': { editable: true } }))).toEqual(
      ['inv.owner', 'inv.region', 'inv.status', 'other.status'],
    );
  });

  it('a field read only by a `when` is not reported', () => {
    expect(reported(stack({ 'inv.region': LOCKED }))).not.toContain('inv.status');
  });

  it('⛔ a field named only as the grant target still is', () => {
    expect(reported(stack({ 'inv.region': LOCKED }))).toEqual(['inv.owner', 'inv.region', 'other.status']);
  });

  it('every field a compound condition names is read', () => {
    const both = { editable: true, when: "status == 'draft' && owner == current_user.email" };
    expect(reported(stack({ 'inv.region': both }))).toEqual(['inv.region', 'other.status']);
  });

  it('a name-keyed permission set map reads the same way', () => {
    const s = stack({}, { approver: { name: 'approver', objects: { inv: { allowRead: true } }, fields: { 'inv.region': LOCKED } } });
    expect(reported(s)).toEqual(['inv.owner', 'inv.region', 'other.status']);
  });

  it('a condition that names its own grant target reads it', () => {
    expect(reported(stack({ 'inv.status': { editable: true, when: "status == 'draft'" } }))).toEqual(
      ['inv.owner', 'inv.region', 'other.status'],
    );
  });

  it('⛔ a condition credits only the object its key names, never another declaring the same name', () => {
    expect(reported(stack({ 'inv.region': LOCKED }))).toContain('other.status');
  });

  it('⛔ an unqualified key names no object, so its condition is read against none', () => {
    // `getFieldPermissions` keeps only `"<object>.<field>"` keys, so this entry votes nowhere.
    expect(reported(stack({ region: LOCKED }))).toContain('inv.status');
  });
});

describe('[#32628] validateFieldConsumers — a field permission\'s key is a carrier of the field it grants on', () => {
  /** `region` is named by nothing but the grant each case adds; `status` is a same-name field on another object. */
  const stack = (fields: AnyRec, permissions?: unknown): AnyRec => ({
    objects: [
      { name: 'inv', fields: { name: { type: 'text' }, status: { type: 'text' }, region: { type: 'text' } } },
      { name: 'other', fields: { name: { type: 'text' }, status: { type: 'text' }, region: { type: 'text' } } },
    ],
    views: [{ list: { data: { object: 'inv' }, columns: [] } }, { list: { data: { object: 'other' }, columns: [] } }],
    permissions: permissions ?? [{ name: 'reader', objects: { inv: { allowRead: true } }, fields }],
  });
  const GRANT = { readable: true, editable: false };
  const find = (s: AnyRec, object: string, field: string) =>
    validateFieldConsumers(s).find((f) => f.object === object && f.field === field);

  it('the fixture is a field permission the spec accepts', () => {
    const set = (stack({ 'inv.region': GRANT }).permissions as AnyRec[])[0];
    expect(PermissionSetSchema.safeParse(set).success).toBe(true);
  });

  it('a field named only by a grant reads `carrier-only`, and the `fix:` line names the grant', () => {
    const region = find(stack({ 'inv.region': GRANT }), 'inv', 'region');
    expect(region?.verdict).toBe('carrier-only');
    expect(region?.carriers).toEqual(['permissions[0].fields["inv.region"]']);
    expect(region?.hint).toBe(
      'add it to a view column or a form section, or remove the declaration together with its ' +
        '1 carrier site(s): permissions[0].fields["inv.region"]',
    );
  });

  it('a name-keyed permission set map carries the same way', () => {
    const s = stack({}, { reader: { name: 'reader', objects: { inv: { allowRead: true } }, fields: { 'inv.region': GRANT } } });
    expect(find(s, 'inv', 'region')?.carriers).toEqual(['permissions.reader.fields["inv.region"]']);
  });

  it('a grant whose `when` reads another field carries its own target and credits the other', () => {
    const s = stack({ 'inv.region': { editable: true, when: "status == 'draft'" } });
    expect(find(s, 'inv', 'region')?.carriers).toEqual(['permissions[0].fields["inv.region"]']);
    expect(find(s, 'inv', 'status')).toBeUndefined();
  });

  it('⛔ a grant carries only the object its key names, never another declaring the same name', () => {
    const s = stack({ 'inv.region': GRANT });
    expect(find(s, 'other', 'region')?.verdict).toBe('inert');
  });

  it('⛔ a key that names no declared field is no site: an unqualified key, a dotted remainder, an unknown object', () => {
    for (const key of ['region', 'inv.region.code', 'inv.nope', 'ghost.region']) {
      expect(find(stack({ [key]: GRANT }), 'inv', 'region')?.verdict, key).toBe('inert');
    }
  });
});

describe('[#37502] validateFieldConsumers — a related list\'s columns are fields of the child it lists', () => {
  /**
   * `company` lists its `contact` rows; both declare `phone`. A view on `probe`
   * wakes the rule (a stack of objects alone is not judged) and draws nothing
   * of the two. `name` is each object's title, exempt.
   */
  const company = (relatedLists?: unknown[]): AnyRec => ({
    name: 'company',
    fields: { name: { type: 'text' }, phone: { type: 'phone' } },
    ...(relatedLists ? { relatedLists } : {}),
  });
  const contact: AnyRec = {
    name: 'contact',
    fields: {
      name: { type: 'text' },
      phone: { type: 'phone' },
      email: { type: 'email' },
      company: { type: 'lookup', reference: 'company' },
    },
  };
  const stack = (relatedLists?: unknown[]): AnyRec => ({
    objects: [company(relatedLists), contact, { name: 'probe', fields: { name: { type: 'text' } } }],
    views: [{ list: { data: { object: 'probe' }, columns: [] } }],
  });

  /** The `object.field` of every finding, sorted. */
  const reported = (s: AnyRec): string[] =>
    validateFieldConsumers(s).map((f) => `${f.object}.${f.field}`).sort();

  it('the fixture is a related list the object schema accepts, in both name spellings', () => {
    for (const list of ['contact', 'contact.company']) {
      expect(ObjectSchema.safeParse(company([{ list, columns: ['name', 'phone'] }])).success, list).toBe(true);
    }
  });

  it('baseline: with no related list, both `phone` fields are reported', () => {
    expect(reported(stack())).toEqual(['company.phone', 'contact.company', 'contact.email', 'contact.phone']);
  });

  it('⛔ a column credits the CHILD\'s field: the parent\'s same-name `phone` is still reported', () => {
    expect(reported(stack([{ list: 'contact', columns: ['name', 'phone'] }]))).toContain('company.phone');
  });

  it('the child\'s own column counts as a consumer of the child\'s field', () => {
    expect(reported(stack([{ list: 'contact', columns: ['name', 'phone'] }]))).toEqual(
      ['company.phone', 'contact.company', 'contact.email'],
    );
  });

  it('`child.field` names the same child, and the relationship the list joins on', () => {
    expect(reported(stack([{ list: 'contact.company', columns: ['phone', 'email'] }]))).toEqual(['company.phone']);
  });

  it('a bare-string entry carries no columns and credits nothing', () => {
    expect(reported(stack(['contact']))).toEqual(['company.phone', 'contact.company', 'contact.email', 'contact.phone']);
  });

  it('⛔ a list of a child this stack does not declare credits no column to the parent', () => {
    // Another package's object: its fields are unknown here, so the column lands on no object.
    expect(reported(stack([{ list: 'task', columns: ['phone'] }]))).toContain('company.phone');
  });
});

describe('[#44475] validateFieldConsumers — a related column reads the lookup and the related field', () => {
  /**
   * `deal` points at `account`; both declare `industry`, so a credit on the
   * wrong object shows. `spare` and `unused` are named by nothing.
   */
  const OBJECTS: AnyRec[] = [
    {
      name: 'deal',
      fields: {
        name: { type: 'text' },
        industry: { type: 'text' },
        account: { type: 'lookup', reference: 'account' },
        spare: { type: 'lookup', reference: 'account' },
        partners: { type: 'lookup', reference: 'account', multiple: true },
        seller: { type: 'user' },
        foreign: { type: 'lookup', reference: 'other_package_object' },
      },
    },
    {
      name: 'account',
      fields: {
        name: { type: 'text' },
        industry: { type: 'text' },
        region: { type: 'lookup', reference: 'region' },
        unused: { type: 'text' },
      },
    },
    { name: 'region', fields: { name: { type: 'text' }, code: { type: 'text' } } },
  ];
  const ALL = [
    'account.industry', 'account.region', 'account.unused',
    'deal.account', 'deal.foreign', 'deal.industry', 'deal.partners', 'deal.seller', 'deal.spare',
    'region.code',
  ];
  const but = (...read: string[]) => ALL.filter((name) => !read.includes(name));
  const reported = (s: AnyRec) => validateFieldConsumers(s).map((f) => `${f.object}.${f.field}`).sort();
  const verdicts = (s: AnyRec) => Object.fromEntries(validateFieldConsumers(s).map((f) => [`${f.object}.${f.field}`, f.verdict]));

  const data = { provider: 'object', object: 'deal' };
  const withObject = (name: string, patch: AnyRec) => OBJECTS.map((o) => (o.name === name ? { ...o, ...patch } : o));
  const component = (type: string, properties: AnyRec) => ({
    objects: OBJECTS,
    pages: [{ name: 'home', regions: [{ name: 'main', components: [{ type, properties }] }] }],
  });
  /** Wakes the rule where the list is on an object, and names no field. */
  const probe = [{ name: 'probe', list: { data: { object: 'region' }, columns: [] } }];
  type Columns = Array<string | AnyRec>;

  /** Every list surface whose `columns` take both spellings. */
  const SURFACES: Record<string, (columns: Columns) => AnyRec> = {
    'a view\'s `list`': (columns) => ({ objects: OBJECTS, views: [{ name: 'deals', list: { type: 'grid', data, columns } }] }),
    'a view\'s `listViews`, bound by the view': (columns) => ({
      objects: OBJECTS,
      views: [{ name: 'deals', object: 'deal', listViews: { mine: { type: 'grid', columns } } }],
    }),
    'a stored view item': (columns) => ({
      objects: OBJECTS,
      views: [{ name: 'deal.all', object: 'deal', viewKind: 'list', config: { type: 'grid', columns } }],
    }),
    'a flattened list overlay': (columns) => ({ objects: OBJECTS, views: [{ name: 'deal.all', object: 'deal', viewKind: 'list', columns }] }),
    'an object\'s own `listViews`': (columns) => ({
      objects: withObject('deal', { listViews: { all: { type: 'grid', columns } } }),
      views: probe,
    }),
    'a list page\'s `interfaceConfig`': (columns) => ({
      objects: OBJECTS,
      pages: [{ name: 'deals', type: 'list', interfaceConfig: { source: 'deal', columns } }],
    }),
    'a page `object-grid`': (columns) => component('object-grid', { objectName: 'deal', columns }),
    'a page `list-view`': (columns) => component('list-view', { data, columns }),
    'a page `record:related_list`': (columns) => component('record:related_list', { objectName: 'deal', columns }),
  };
  /** The surfaces that take field-name strings only. */
  const STRING_SURFACES: Record<string, (columns: string[]) => AnyRec> = {
    'kanban cards': (columns) => ({ objects: OBJECTS, views: [{ name: 'deals', list: { type: 'kanban', data, columns: ['name'], kanban: { columns } } }] }),
    'gallery cards': (visibleFields) => ({ objects: OBJECTS, views: [{ name: 'deals', list: { type: 'gallery', data, columns: ['name'], gallery: { visibleFields } } }] }),
    'an object\'s `relatedLists` entry': (columns) => ({
      objects: withObject('region', { relatedLists: [{ list: 'deal', columns }] }),
      views: probe,
    }),
    'a placing group\'s `tableColumns`': (tableColumns) => ({
      objects: withObject('region', { fieldGroups: [{ key: 'deals', label: 'Deals', relatedList: 'deal', tableColumns }] }),
      views: probe,
    }),
  };

  it('baseline: every field but the titles is reported when no column names one', () => {
    expect(reported({ objects: OBJECTS, views: probe })).toEqual(ALL);
  });

  it.each(Object.entries(SURFACES))('%s: both spellings credit the lookup and the related field, nothing else', (_surface, stackOf) => {
    for (const column of ['account.industry', { field: 'account.industry' }]) {
      const name = typeof column === 'string' ? 'name' : { field: 'name' };
      expect(reported(stackOf([name, column])), JSON.stringify(column)).toEqual(but('deal.account', 'account.industry'));
    }
  });

  it.each(Object.entries(STRING_SURFACES))('%s: the lookup and the related field, nothing else', (_surface, stackOf) => {
    expect(reported(stackOf(['name', 'account.industry']))).toEqual(but('deal.account', 'account.industry'));
  });

  it('a plain column still credits the listed object\'s own field', () => {
    for (const stackOf of [...Object.values(SURFACES), ...Object.values(STRING_SURFACES)]) {
      expect(reported(stackOf(['industry']))).toEqual(but('deal.industry'));
    }
  });

  it('a related object this stack does not declare: the lookup is read all the same', () => {
    expect(reported(SURFACES['a view\'s `list`'](['foreign.anything']))).toEqual(but('deal.foreign'));
  });

  it('a dotted column the list does not request reads nothing: the fields it names are carriers', () => {
    const stackOf = SURFACES['a page `record:related_list`'];
    expect(verdicts(stackOf(['account.region.code']))).toMatchObject({
      'deal.account': 'carrier-only', 'account.region': 'carrier-only', 'region.code': 'carrier-only', 'account.industry': 'inert',
    });
    expect(verdicts(stackOf(['partners.industry']))).toMatchObject({ 'deal.partners': 'carrier-only', 'account.industry': 'carrier-only' });
    expect(verdicts(stackOf(['seller.email']))).toMatchObject({ 'deal.seller': 'carrier-only' });
    expect(verdicts(stackOf(['account.nope']))).toMatchObject({ 'deal.account': 'carrier-only' });
  });

  it('a table a `.custom` arrangement takes away names its columns as carriers', () => {
    const stack = STRING_SURFACES['a placing group\'s `tableColumns`'](['industry']);
    const objectExtensions = [{ extend: 'region', fieldGroups: [{ key: 'main', label: 'Main' }] }];
    expect(verdicts({ ...stack, objectExtensions })).toMatchObject({ 'deal.industry': 'carrier-only' });
  });
});

describe('[#22161] one-line verdicts — field-no-consumers, the same-name clause bounded', () => {
  /** `n` objects each declaring `description`, with a view naming only `owner`'s name field. */
  const sharedName = (n: number, carried = false): AnyRec => ({
    objects: Array.from({ length: n }, (_, i) => ({
      name: `obj_${i}`,
      fields: { name: { type: 'text' }, description: { type: 'textarea' } },
    })),
    views: [{ name: 'v', object: 'obj_0', list: { type: 'grid', data: { provider: 'object', object: 'obj_0' }, columns: ['name'] } }],
    ...(carried ? { data: [{ object: 'obj_0', records: [{ name: 'a', description: 'b' }] }] } : {}),
  });

  it('names the one other object when there is one', () => {
    const f = validateFieldConsumers(sharedName(2)).find((x) => x.object === 'obj_0' && x.field === 'description');
    expect(f?.message).toBe(
      'declared, but nothing in this stack displays or reads it (inert; a consumer of the same name on '
        + '"obj_1" does not count)',
    );
  });

  it('names the first other object and counts the rest, however many declare the name', () => {
    const f = validateFieldConsumers(sharedName(12)).find((x) => x.object === 'obj_0' && x.field === 'description');
    expect(f?.message).toBe(
      'declared, but nothing in this stack displays or reads it (inert; a consumer of the same name on '
        + '"obj_1" (and 10 more) does not count)',
    );
    const carried = validateFieldConsumers(sharedName(12, true))
      .find((x) => x.object === 'obj_0' && x.field === 'description');
    expect(carried?.message).toBe(
      'declared, but nothing in this stack displays or reads it (carrier-only: 1 site(s) name it without '
        + 'reading it; a consumer of the same name on "obj_1" (and 10 more) does not count)',
    );
  });

  it('every verdict the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === FIELD_NO_CONSUMERS);
    // The coverage control first: every arm fired — inert, carrier-only, a
    // single other object and a counted remainder.
    expect(converted.some((f) => f.message.endsWith('(inert)'))).toBe(true);
    expect(converted.some((f) => f.message.includes('(carrier-only: '))).toBe(true);
    expect(converted.some((f) => /same name on "[^"]+" does not count/.test(f.message))).toBe(true);
    expect(converted.some((f) => / \(and \d+ more\) does not count/.test(f.message))).toBe(true);
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });
});

// [#22161] Slice 11: the `fix:` line names the first carrier site and counts
// the rest, the shape the verdict's same-name clause uses. It used to list every
// site (16 of them, 629 characters, on the showcase's `showcase_account.website`).
describe('[#22161] one-line fixes — field-no-consumers, the carrier sites bounded', () => {
  /** One object whose `description` only seeds carry, `n` records deep. */
  const seededOnly = (n: number): AnyRec => ({
    objects: [{ name: 'obj_0', fields: { name: { type: 'text' }, description: { type: 'textarea' } } }],
    views: [{ name: 'v', object: 'obj_0', list: { type: 'grid', data: { provider: 'object', object: 'obj_0' }, columns: ['name'] } }],
    data: [{ object: 'obj_0', records: Array.from({ length: n }, (_, i) => ({ name: `r${i}`, description: `d${i}` })) }],
  });

  it('names the first carrier site and counts the rest, however many there are', () => {
    const f = validateFieldConsumers(seededOnly(12)).find((x) => x.field === 'description');
    expect(f?.verdict).toBe('carrier-only');
    expect(f!.carriers.length).toBeGreaterThan(1);
    expect(f!.hint).toBe(
      'add it to a view column or a form section, or remove the declaration together with its ' +
        `${f!.carriers.length} carrier site(s): ${f!.carriers[0]} (and ${f!.carriers.length - 1} more)`,
    );
    // The finding still holds every site for a programmatic caller.
    expect(new Set(f!.carriers).size).toBe(f!.carriers.length);
  });

  it('every `fix:` line the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === FIELD_NO_CONSUMERS);
    // Coverage control: the inert fix, a one-site carrier fix and a counted one.
    expect(converted.some((f) => f.hint === 'add it to a view column or a form section, or remove the declaration')).toBe(true);
    expect(converted.some((f) => / 1 carrier site\(s\): \S+$/.test(f.hint))).toBe(true);
    expect(converted.some((f) => / carrier site\(s\): \S+ \(and \d+ more\)$/.test(f.hint))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });
});

/**
 * #37448 (N8) — `uiReadonlyWhen` is deliberately NOT in `BEHAVIOUR_SEGMENTS`.
 * That set earns behaviour back only inside a display root or segment, and the
 * key is authorable only on a field definition under `objects`, which
 * `bucketFor` already reads as behaviour; `readonlyWhen` is listed because the
 * inline-grid column (under a `columns` display segment) carries it too, and
 * that column declares no hand lock. What holds the verdict is this pin.
 */
describe('[#37448] validateFieldConsumers — a field-lock predicate reads the fields it names', () => {
  /** `x` is named by nothing but the lock predicate each case adds to `y`. */
  const verdictOfX = (lock: AnyRec): string | undefined =>
    validateFieldConsumers({
      objects: [{ name: 'o', fields: { name: { type: 'text' }, x: { type: 'text' }, y: { type: 'text', ...lock } } }],
      views: [{ list: { data: { object: 'o' }, columns: [{ field: 'y' }] } }],
    }).find((f) => f.object === 'o' && f.field === 'x')?.verdict;

  it('baseline: unnamed, `x` is reported', () => {
    expect(verdictOfX({})).toBe('inert');
  });

  it('the hand lock `uiReadonlyWhen` reads its operand, as the server lock `readonlyWhen` does', () => {
    expect(verdictOfX({ readonlyWhen: "record.x == 'done'" })).toBeUndefined();
    expect(verdictOfX({ uiReadonlyWhen: "record.x == 'done'" })).toBeUndefined();
  });
});

describe('[ADR-0159] validateFieldConsumers — a `forms:` item draws the fields of the object it binds', () => {
  /**
   * `message` on `inquiry` is collected only by the form item; `notes` is named
   * by nothing. `contact` declares `message` too, and the form binds `inquiry`,
   * so `contact.message` stays reported. `name` is each object's title, exempt.
   */
  const objects = [
    { name: 'inquiry', fields: { name: { type: 'text' }, message: { type: 'textarea' }, notes: { type: 'textarea' } } },
    { name: 'contact', fields: { name: { type: 'text' }, message: { type: 'textarea' } } },
  ];
  const contactForm = (fields: unknown[]): AnyRec => ({
    name: 'inquiry.contact',
    object: 'inquiry',
    type: 'simple',
    sections: [{ name: 'about', label: 'About', fields }],
  });
  const reported = (s: AnyRec): string[] =>
    validateFieldConsumers(s).map((f) => `${f.object}.${f.field}`).sort();

  it('the fixture is a `form` item the spec accepts, in both field spellings', () => {
    expect(FormSchema.safeParse(contactForm([{ field: 'message', required: true }])).success).toBe(true);
    expect(FormSchema.safeParse(contactForm(['message'])).success).toBe(true);
  });

  it('`forms` is a consumer root', () => {
    expect(CONSUMER_ROOTS).toContain('forms');
  });

  it('a field only a form item collects is consumed, in either field spelling', () => {
    for (const fields of [[{ field: 'message', required: true }], ['message']]) {
      expect(reported({ objects, forms: [contactForm(fields)] }), JSON.stringify(fields)).toEqual([
        'contact.message',
        'inquiry.notes',
      ]);
    }
  });

  it('the `forms:` map shape credits the same way', () => {
    expect(reported({ objects, forms: { contact: contactForm(['message']) } })).toEqual([
      'contact.message',
      'inquiry.notes',
    ]);
  });

  it('CONTROL: a field nothing reads is still reported, and the form wakes the rule on its own', () => {
    expect(reported({ objects, forms: [contactForm(['name'])] })).toEqual([
      'contact.message',
      'inquiry.message',
      'inquiry.notes',
    ]);
  });
});

// [#41714] The grid exists where a field group the parent is SERVED with places the child
// (`servedFieldGroupsByObject`): its own, an extension's `place` group, or a `.custom` arrangement.
describe('[#41714] validateFieldConsumers — a grid placed by a served field group credits its columns', () => {
  const data = { provider: 'object', object: 'inv' };
  // [#41414] The grid's columns are the placing group's `formColumns`.
  const PLACING_GROUP = { key: 'lines', label: 'Lines', relatedList: 'line', inlineEdit: 'grid', formColumns: [{ name: 'qty' }] };
  const base = (invGroups: AnyRec[] | undefined, extra: AnyRec = {}): AnyRec => ({
    objects: [
      { name: 'inv', fields: { name: { type: 'text' }, qty: { type: 'number' } }, ...(invGroups ? { fieldGroups: invGroups } : {}) },
      {
        name: 'line',
        fields: {
          name: { type: 'text' },
          invoice: { type: 'master_detail', reference: 'inv' },
          qty: { type: 'number' },
        },
      },
    ],
    views: [{ list: { type: 'grid', data, columns: [{ field: 'name' }] } }],
    ...extra,
  });
  const lineQty = (s: AnyRec) => validateFieldConsumers(s).find((f) => f.object === 'line' && f.field === 'qty')?.verdict;

  it('⭐ an extension\'s `place` group on the parent draws the grid: the column is no carrier', () => {
    const objectExtensions = [{ extend: 'inv', place: [{ group: PLACING_GROUP }] }];
    expect(lineQty(base([{ key: 'main', label: 'Main' }], { objectExtensions }))).toBeUndefined();
    // Control: without the extension nothing names the column.
    expect(lineQty(base([{ key: 'main', label: 'Main' }]))).toBe('inert');
  });

  it('⭐ a `.custom` arrangement that leaves the placing group out takes the grid away', () => {
    const objectExtensions = [{ extend: 'inv', fieldGroups: [{ key: 'main', label: 'Main' }] }];
    expect(lineQty(base([PLACING_GROUP], { objectExtensions }))).toBe('carrier-only');
    expect(lineQty(base([PLACING_GROUP]))).toBeUndefined();
  });
});
