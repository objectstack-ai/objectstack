// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validatePageFieldBindings as validatePageFieldBindingsUnrecorded,
  checkFieldRefs,
  componentSectionGroupRefs,
  indexObjectFields,
  PAGE_FIELD_UNKNOWN,
  PAGE_FIELD_UNPROVISIONED,
  PAGE_SECTION_GROUP_UNKNOWN,
  PAGE_SECTION_COUNT_NOT_MULTI_VALUE,
  componentSectionCountRefs,
} from './validate-page-field-bindings.js';
import { FILTER_FIELD_COMPARISON_REFUSED } from './filter-field-comparison.js';
import { indexUnprovisionedAnchors } from './system-fields.js';
import { validateReferenceIntegrity } from './reference-integrity-suite.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

// [#22161] Slice 19: every finding of the two ids whose `fix:` line this file
// shortened is recorded, and the hint block at the foot of the file holds each
// recorded `fix:` line to one line of at most 200 characters.
const firedHints: Array<{ rule: string; hint: string }> = [];
// [#22161] Slice 21: the same, for the two ids whose `fix:` line slice 21
// shortened; their block sits at the foot of the file too.
const firedSlice21: Array<{ rule: string; hint: string }> = [];
const validatePageFieldBindings: typeof validatePageFieldBindingsUnrecorded = (...args) => {
  const findings = validatePageFieldBindingsUnrecorded(...args);
  for (const f of findings) {
    if (f.rule === PAGE_FIELD_UNKNOWN || f.rule === PAGE_SECTION_COUNT_NOT_MULTI_VALUE) firedHints.push(f);
    if (f.rule === PAGE_FIELD_UNPROVISIONED || f.rule === PAGE_SECTION_GROUP_UNKNOWN) firedSlice21.push(f);
  }
  return findings;
};

const baseStack = () => ({
  objects: [
    {
      name: 'crm_lead',
      fields: {
        name: { type: 'text' },
        status: { type: 'select' },
        account: { type: 'lookup', reference: 'crm_account' },
        amount: { type: 'currency' },
      },
    },
    {
      name: 'crm_account',
      fields: { name: { type: 'text' }, region: { type: 'text' } },
    },
  ],
});

/** A `kind: 'full'` record page with one region holding `components`. */
const pageWith = (components: unknown[], extra: Record<string, unknown> = {}) => ({
  name: 'lead_detail',
  object: 'crm_lead',
  regions: [{ name: 'main', components }],
  ...extra,
});

describe('validatePageFieldBindings — highlights / KPI cards', () => {
  // The HotCRM instance: a highlights strip naming a field the object lacks.
  it('warns on an unknown highlights field', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        { type: 'record:highlights', properties: { fields: ['status', 'total_revenue'] } },
      ])],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(PAGE_FIELD_UNKNOWN);
    expect(findings[0].path).toBe('pages[0].regions[0].components[0].properties.fields[1]');
    expect(findings[0].message).toContain('total_revenue');
    expect(findings[0].message).toContain('crm_lead');
  });

  it('accepts the object form of a highlights field', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        { type: 'record:highlights', properties: { fields: [{ name: 'status', label: 'Status' }] } },
      ])],
    });
    expect(findings).toEqual([]);
  });

  it('flags the object form when the name is unknown', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        { type: 'record:highlights', properties: { fields: [{ name: 'ghost' }] } },
      ])],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('pages[0].regions[0].components[0].properties.fields[0].name');
  });

  it('warns on an unknown element:number aggregate field, against its own object', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'element:number',
          dataSource: { object: 'crm_account' },
          properties: { field: 'amount', aggregate: 'sum' },
        },
      ])],
    });
    // `amount` exists on crm_lead but NOT on crm_account, which this KPI binds.
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('crm_account');
  });
});

describe('validatePageFieldBindings — record:details real authored shape', () => {
  // Real pages author `sections: [{ label, fields }]` — the shape
  // `RecordDetailsProps` now declares too (#5611; it used to declare an ID
  // `string[]` that no page and no renderer ever used).
  it('walks sections[].fields[]', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'record:details',
          properties: {
            sections: [
              { label: 'Overview', fields: ['name', 'status'] },
              { label: 'Money', fields: ['amount', 'nonexistent_field'] },
            ],
          },
        },
      ])],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe(
      'pages[0].regions[0].components[0].properties.sections[1].fields[1]',
    );
  });

  it('walks hideFields', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        { type: 'record:details', properties: { hideFields: ['status', 'ghost'] } },
      ])],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('pages[0].regions[0].components[0].properties.hideFields[1]');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// #13855 — a section may REFERENCE a declared field group instead of
// enumerating its members. The key names something on a different schema, so
// the spec door takes any well-formed one and the existence question lands
// here, with the field-existence family it belongs to.
// ───────────────────────────────────────────────────────────────────────────

describe('validatePageFieldBindings — dangling `section.group` (#13855)', () => {
  /** `baseStack()` with declared field groups on `crm_lead`. */
  const groupedStack = () => {
    const stack = baseStack();
    (stack.objects[0] as Record<string, unknown>).fieldGroups = [
      { key: 'overview', label: 'Overview' },
      { key: 'money', label: 'Money' },
    ];
    return stack;
  };

  const detailsWith = (sections: unknown[]) =>
    [{ type: 'record:details', properties: { sections } }];

  it('is clean when the key names a declared group', () => {
    const findings = validatePageFieldBindings({
      ...groupedStack(),
      pages: [pageWith(detailsWith([{ group: 'overview' }, { group: 'money' }]))],
    });
    expect(findings).toEqual([]);
  });

  it('flags a key that names no declared group', () => {
    const findings = validatePageFieldBindings({
      ...groupedStack(),
      pages: [pageWith(detailsWith([{ group: 'overview' }, { group: 'contact_info' }]))],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(PAGE_SECTION_GROUP_UNKNOWN);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].path).toBe('pages[0].regions[0].components[0].properties.sections[1].group');
    expect(findings[0].message).toContain('field group "contact_info"');
    expect(findings[0].message).toContain('silently does not render');
    // [#22161] Slice 21: one remedy line; the declared groups are no longer
    // echoed (no declared key is close to `contact_info`, so no "Did you mean").
    expect(findings[0].hint).toBe(
      "Fix the key, or declare 'contact_info' in crm_lead's `fieldGroups` and set `group: 'contact_info'` on its " +
        'member fields.',
    );
    expect(findings[0].hint).not.toContain('Declared groups');
  });

  it('reports the group miss alongside — not instead of — a field miss in a sibling section', () => {
    const findings = validatePageFieldBindings({
      ...groupedStack(),
      pages: [pageWith(detailsWith([
        { group: 'ghost_group' },
        { label: 'Money', fields: ['amount', 'nonexistent_field'] },
      ]))],
    });
    expect(findings.map(f => `${f.rule}@${f.path}`)).toEqual([
      `${PAGE_FIELD_UNKNOWN}@pages[0].regions[0].components[0].properties.sections[1].fields[1]`,
      `${PAGE_SECTION_GROUP_UNKNOWN}@pages[0].regions[0].components[0].properties.sections[0].group`,
    ]);
  });

  it('tells an author on an object with NO declared groups what to do instead', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith(detailsWith([{ group: 'overview' }]))],
    });
    expect(findings).toHaveLength(1);
    // [#22161] Slice 21: the one remedy line for an object with no groups yet —
    // declare one, or enumerate the section's `fields`.
    expect(findings[0].hint).toBe(
      "Declare `fieldGroups: [{ key: 'overview', label: '…' }]` on crm_lead and `group: 'overview'` on its member " +
        "fields, or enumerate the section's `fields`.",
    );
  });

  it('says nothing about an object this stack does not define', () => {
    const findings = validatePageFieldBindings({
      ...groupedStack(),
      pages: [{
        name: 'external_detail',
        object: 'from_another_package',
        regions: [{ name: 'main', components: detailsWith([{ group: 'nope' }]) }],
      }],
    });
    expect(findings).toEqual([]);
  });

  it("takes the remainder section { group: '*' } as no reference (#43131)", () => {
    const findings = validatePageFieldBindings({
      ...groupedStack(),
      pages: [pageWith(detailsWith([{ group: 'overview' }, { group: '*' }]))],
    });
    expect(findings).toEqual([]);
    // Also on an object that declares no group: `'*'` then draws every field.
    expect(validatePageFieldBindings({ ...baseStack(), pages: [pageWith(detailsWith([{ group: '*' }]))] })).toEqual([]);
    // Control: a key one character away is still reported.
    expect(validatePageFieldBindings({ ...groupedStack(), pages: [pageWith(detailsWith([{ group: '**' }]))] })).toHaveLength(1);
  });

  it('reads the group refs through the ONE descriptor table the field refs use', () => {
    // `componentSectionGroupRefs` walks `COMPONENT_FIELD_SPECS[…].nestedSections`
    // — the same list `componentFieldRefs` walks. A component that grows
    // sections is covered by both checks in one edit, rather than gaining the
    // field check and silently missing this one.
    expect(componentSectionGroupRefs('record:details', { sections: [{ group: 'a' }, { fields: ['x'] }] }, 'P'))
      .toEqual([{ key: 'a', path: 'P.sections[0].group' }]);
    // Unregistered component types stay skipped, silently, exactly as for fields.
    expect(componentSectionGroupRefs('record:line_items', { sections: [{ group: 'a' }] }, 'P')).toBeNull();
  });
});

describe('validatePageFieldBindings — the field a section heading counts (#23013)', () => {
  /** `baseStack()` plus multi-value fields on `crm_lead`. */
  const countStack = () => {
    const stack = baseStack();
    Object.assign((stack.objects[0] as { fields: Record<string, unknown> }).fields, {
      tags: { type: 'tags' },
      capabilities_not_on_plan: { type: 'multiselect', options: [{ label: 'SSO', value: 'sso' }] },
      watchers: { type: 'user', multiple: true },
      regions: { type: 'select', multiple: true, options: [{ label: 'EU', value: 'eu' }] },
    });
    return stack;
  };

  /** One counted section; `fields` lists the counted field like a real page does. */
  const countedPage = (field: string) => pageWith([{
    type: 'record:details',
    properties: {
      sections: [{ name: 'plan_gap', label: '{{ count }} items', fields: [field], count: { field } }],
    },
  }]);
  const COUNT_PATH = 'pages[0].regions[0].components[0].properties.sections[0].count.field';

  it('is clean on every multi-value shape: an option-list type, and a multi-capable type with `multiple: true`', () => {
    for (const field of ['tags', 'capabilities_not_on_plan', 'watchers', 'regions']) {
      expect(validatePageFieldBindings({ ...countStack(), pages: [countedPage(field)] }), field).toEqual([]);
    }
  });

  it('GATES on a counted field the object does not declare — reusing `page-field-unknown`', () => {
    const findings = validatePageFieldBindings({
      ...countStack(),
      pages: [pageWith([{
        type: 'record:details',
        properties: { sections: [{ label: '{{ count }} items', fields: ['tags'], count: { field: 'capabilitie' } }] },
      }])],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [PAGE_FIELD_UNKNOWN, 'error', COUNT_PATH],
    ]);
    expect(findings[0].message).toContain('"capabilitie"');
  });

  it('GATES on a counted field that holds one value, naming its type', () => {
    for (const [field, type] of [['status', 'select'], ['name', 'text'], ['account', 'lookup']] as const) {
      const findings = validatePageFieldBindings({ ...countStack(), pages: [countedPage(field)] });
      expect(findings.map((f) => [f.rule, f.severity, f.path]), field).toEqual([
        [PAGE_SECTION_COUNT_NOT_MULTI_VALUE, 'error', COUNT_PATH],
      ]);
      expect(findings[0].message, field).toContain(`\`${type}\``);
    }
  });

  it('judges a registry-injected column by its own definition: `created_at` is single-valued', () => {
    const findings = validatePageFieldBindings({
      ...countStack(),
      pages: [pageWith([{
        type: 'record:details',
        properties: { sections: [{ label: '{{ count }} items', fields: ['tags'], count: { field: 'created_at' } }] },
      }])],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [PAGE_SECTION_COUNT_NOT_MULTI_VALUE, 'error', COUNT_PATH],
    ]);
  });

  it('keeps the severity split: a section `fields[]` miss advises while the counted miss gates', () => {
    const findings = validatePageFieldBindings({
      ...countStack(),
      pages: [pageWith([{
        type: 'record:details',
        properties: { sections: [{ label: '{{ count }} items', fields: ['ghost'], count: { field: 'ghost' } }] },
      }])],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [PAGE_FIELD_UNKNOWN, 'warning', 'pages[0].regions[0].components[0].properties.sections[0].fields[0]'],
      [PAGE_FIELD_UNKNOWN, 'error', COUNT_PATH],
    ]);
  });

  it('says nothing about an object this stack does not define', () => {
    const findings = validatePageFieldBindings({
      ...countStack(),
      pages: [{ ...countedPage('anything'), object: 'other_pkg__thing' }],
    });
    expect(findings).toEqual([]);
  });

  it('survives off-spec input: a non-object `count`, a non-string `field`, a section that is not an object', () => {
    const refs = componentSectionCountRefs('record:details', {
      sections: ['overview', { count: 'tags' }, { count: { field: 7 } }, { count: { field: 'tags' } }],
    }, 'p');
    expect(refs).toEqual([{ name: 'tags', path: 'p.sections[3].count.field' }]);
  });

  it('reaches the gating reference-integrity suite every CLI command runs', () => {
    const findings = validateReferenceIntegrity({ ...countStack(), pages: [countedPage('status')] });
    expect(findings.filter((f) => f.rule === PAGE_SECTION_COUNT_NOT_MULTI_VALUE).map((f) => f.severity))
      .toEqual(['error']);
  });

  // [#44030] The section still draws, so a page save is not refused over its count.
  it('comes back from a page save as advice, with the names its sentence needs', () => {
    for (const [field, rule] of [['ghost', PAGE_FIELD_UNKNOWN], ['status', PAGE_SECTION_COUNT_NOT_MULTI_VALUE]] as const) {
      const page = pageWith([{
        type: 'record:details',
        properties: { sections: [{ label: '{{ count }} items', fields: ['tags'], count: { field } }] },
      }]);
      const door = runRuntimeAuthoringRules({ type: 'page', item: page, context: { objects: countStack().objects } });
      expect(door.errors, field).toEqual([]);
      expect(door.advisories.map((f) => [f.rule, f.severity, f.path, f.userTextParams]), field).toEqual([
        [rule, 'warning', COUNT_PATH, { page: 'lead_detail', block: 'record:details', object: 'crm_lead', field }],
      ]);
    }
  });
});

describe('validatePageFieldBindings — related lists bind the related object', () => {
  it('checks columns against objectName, not the page object', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'record:related_list',
          properties: {
            objectName: 'crm_account',
            relationshipField: 'region',
            // `status` is a crm_lead field; the related object is crm_account.
            columns: ['name', 'status'],
          },
        },
      ])],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('crm_account');
    expect(findings[0].path).toBe('pages[0].regions[0].components[0].properties.columns[1]');
  });

  it('checks the add-picker against its own object', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'record:related_list',
          properties: {
            objectName: 'crm_account',
            add: { picker: { object: 'crm_lead', valueField: 'name', labelField: 'ghost' } },
          },
        },
      ])],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe(
      'pages[0].regions[0].components[0].properties.add.picker.labelField',
    );
  });
});

// [#23207] A related list carries two bindings and each batch of refs is judged
// against its own object: the node-level `dataSource` is the CHILD rows (else
// `properties.objectName`), and `relationshipValueField` names a field of the
// PARENT — the object the list inherits (here the page's `crm_lead`).
describe('validatePageFieldBindings — a related list splits its child and parent bindings', () => {
  const LIST = 'pages[0].regions[0].components[0].properties';
  const findingsOf = (component: Record<string, unknown>) =>
    validatePageFieldBindings({ ...baseStack(), pages: [pageWith([{ type: 'record:related_list', ...component }])] })
      .map((f) => [f.rule, f.severity, f.path, f.message]);

  it('a dataSource-bound list resolves relationshipValueField on the parent: no finding', () => {
    // `amount` is a crm_lead (page) field and not a crm_account (child) field.
    expect(findingsOf({
      dataSource: { object: 'crm_account' },
      properties: { relationshipField: 'region', relationshipValueField: 'amount', columns: ['name', 'region'] },
    })).toEqual([]);
  });

  it('a dataSource-bound list checks its child columns against dataSource.object', () => {
    expect(findingsOf({
      dataSource: { object: 'crm_account' },
      properties: { relationshipField: 'region', relationshipValueField: 'amount', columns: ['name', 'status'] },
    })).toEqual([[
      PAGE_FIELD_UNKNOWN,
      'error',
      `${LIST}.columns[1]`,
      expect.stringContaining('field "status" is not a field on object "crm_account"'),
    ]]);
  });

  // [#30093] The list's `sort` is a stored page sort, judged by
  // `validateSortableFields` at the list door's grade
  // (`validate-sortable-fields.test.ts` pins every slot), so it is not read here.
  it('a dataSource-bound list checks filter and relationshipField against the child too, and leaves sort to the sort rule', () => {
    expect(findingsOf({
      dataSource: { object: 'crm_account' },
      properties: {
        relationshipField: 'ghost_fk',
        sort: [{ field: 'ghost_sort', order: 'asc' }],
        filter: [{ field: 'ghost_filter', operator: 'equals', value: 'x' }],
      },
    }).map(([, , path, message]) => [path, message])).toEqual([
      [`${LIST}.filter[0].field`, expect.stringContaining('"ghost_filter" is not a field on object "crm_account"')],
      [`${LIST}.relationshipField`, expect.stringContaining('"ghost_fk" is not a field on object "crm_account"')],
    ]);
  });

  it('dataSource.object wins over properties.objectName for the child refs', () => {
    expect(findingsOf({
      dataSource: { object: 'crm_account' },
      // `status` is on crm_lead, so naming crm_lead here must not hide the miss.
      properties: { objectName: 'crm_lead', relationshipField: 'region', columns: ['status'] },
    }).map(([, , path, message]) => [path, message])).toEqual([
      [`${LIST}.columns[0]`, expect.stringContaining('"status" is not a field on object "crm_account"')],
    ]);
  });

  it('a parent-side ref that really is missing still reports, against the parent, on both spellings', () => {
    const expected = [[
      PAGE_FIELD_UNKNOWN,
      'warning',
      `${LIST}.relationshipValueField`,
      expect.stringContaining('field "ghost_key" is not a field on object "crm_lead"'),
    ]];
    expect(findingsOf({
      dataSource: { object: 'crm_account' },
      properties: { relationshipField: 'region', relationshipValueField: 'ghost_key' },
    })).toEqual(expected);
    expect(findingsOf({
      properties: { objectName: 'crm_account', relationshipField: 'region', relationshipValueField: 'ghost_key' },
    })).toEqual(expected);
  });

  it('control: the properties.objectName list keeps its single finding on the bad column', () => {
    expect(findingsOf({
      properties: { objectName: 'crm_account', relationshipField: 'region', relationshipValueField: 'amount', columns: ['status'] },
    })).toEqual([[
      PAGE_FIELD_UNKNOWN,
      'error',
      `${LIST}.columns[0]`,
      expect.stringContaining('field "status" is not a field on object "crm_account"'),
    ]]);
  });

  // The parent binding `parentDataSource` (ruling B on objectui#12296): when the
  // list declares it, the parent ref resolves on ITS object, not the page's.
  it('a list with parentDataSource resolves relationshipValueField on that object: no finding', () => {
    // `ext_key` is on crm_par (the declared parent) only: not on crm_lead (the
    // page) and not on crm_account (the child rows).
    const stack = baseStack();
    const findings = validatePageFieldBindings({
      objects: [...stack.objects, { name: 'crm_par', fields: { ext_key: { type: 'text' } } }],
      pages: [pageWith([{
        type: 'record:related_list',
        dataSource: { object: 'crm_account' },
        properties: { relationshipField: 'region', relationshipValueField: 'ext_key', parentDataSource: { object: 'crm_par' } },
      }])],
    });
    expect(findings).toEqual([]);
  });

  it('a properties.objectName list with parentDataSource also resolves its parent ref on that object', () => {
    // The same reading without a node-level `dataSource`: `ext_key` is on crm_par only.
    const stack = baseStack();
    const findings = validatePageFieldBindings({
      objects: [...stack.objects, { name: 'crm_par', fields: { ext_key: { type: 'text' } } }],
      pages: [pageWith([{
        type: 'record:related_list',
        properties: { objectName: 'crm_account', relationshipField: 'region', relationshipValueField: 'ext_key', parentDataSource: { object: 'crm_par' } },
      }])],
    });
    expect(findings).toEqual([]);
  });

  it('a list with parentDataSource reports a parent ref its declared parent lacks, against that parent', () => {
    // `amount` is a crm_lead (page) field; the declared parent crm_account lacks
    // it, and the child rows (crm_account too) must not be what answers.
    expect(findingsOf({
      dataSource: { object: 'crm_account' },
      properties: { relationshipField: 'region', relationshipValueField: 'amount', parentDataSource: { object: 'crm_account' } },
    })).toEqual([[
      PAGE_FIELD_UNKNOWN,
      'warning',
      `${LIST}.relationshipValueField`,
      expect.stringContaining('field "amount" is not a field on object "crm_account"'),
    ]]);
  });

  it('a list nested in a dataSource-bound container resolves its parent ref on the container object', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([{
        type: 'flex',
        dataSource: { object: 'crm_account' },
        properties: {
          children: [{
            type: 'record:related_list',
            dataSource: { object: 'crm_lead' },
            // `region` is on crm_account (the container), not on crm_lead (the child).
            properties: { relationshipField: 'account', relationshipValueField: 'region', columns: ['ghost'] },
          }],
        },
      }])],
    });
    expect(findings.map((f) => [f.path, f.message])).toEqual([[
      `${LIST}.children[0].properties.columns[0]`,
      expect.stringContaining('"ghost" is not a field on object "crm_lead"'),
    ]]);
  });
});

describe('validatePageFieldBindings — binding precedence and traversal', () => {
  it('dataSource.object overrides the page object', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'record:highlights',
          dataSource: { object: 'crm_account' },
          properties: { fields: ['region', 'status'] },
        },
      ])],
    });
    // `region` is on crm_account (ok); `status` is not.
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('crm_account');
  });

  it('walks slots and nested tab children', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [
        {
          name: 'p',
          object: 'crm_lead',
          kind: 'slotted',
          slots: {
            highlights: { type: 'record:highlights', properties: { fields: ['ghost_a'] } },
            details: {
              type: 'page:tabs',
              properties: {
                items: [
                  {
                    label: 'Detail',
                    children: [
                      { type: 'record:details', properties: { fields: ['ghost_b'] } },
                    ],
                  },
                ],
              },
            },
          },
        },
      ],
    });
    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.path).sort()).toEqual([
      'pages[0].slots.details.properties.items[0].children[0].properties.fields[0]',
      'pages[0].slots.highlights.properties.fields[0]',
    ]);
  });

  it('checks interfaceConfig against `source`', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [
        {
          name: 'list_page',
          type: 'list',
          object: 'crm_lead',
          interfaceConfig: {
            source: 'crm_lead',
            columns: ['name', { field: 'ghost_col' }],
            sort: [{ field: 'amount', order: 'desc' }],
            filterBy: [{ field: 'ghost_filter', operator: 'equals', value: 'x' }],
            userFilters: { element: 'dropdown', fields: [{ field: 'status' }] },
          },
        },
      ],
    });
    expect(findings.map((f) => f.path).sort()).toEqual([
      'pages[0].interfaceConfig.columns[1].field',
      'pages[0].interfaceConfig.filterBy[0].field',
    ]);
  });

  // [#28020] An any-of group element names no field itself — its rules do, and
  // each is checked like a top-level rule. Read through `fieldRefsFrom` alone,
  // the group yielded nothing and every rule inside it went unchecked.
  it('checks the rules inside an any-of group of interfaceConfig.filterBy', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [
        {
          name: 'list_page',
          type: 'list',
          object: 'crm_lead',
          interfaceConfig: {
            source: 'crm_lead',
            filterBy: [
              { or: [
                { field: 'status', operator: 'equals', value: 'open' },
                { field: 'ghost_in_group', operator: 'equals', value: 'x' },
              ] },
              { field: 'amount', operator: 'greater_than', value: 1 },
            ],
          },
        },
      ],
    });
    expect(findings.map((f) => f.path)).toEqual(['pages[0].interfaceConfig.filterBy[0].or[1].field']);
  });
});

// [#44030] The page's object-bound blocks, one row per property: what a name the
// object lacks does there, as measured in the running Console. `error` = the
// block's read is answered `400 INVALID_FIELD`; `warning` = the block draws.
describe('validatePageFieldBindings — a page block naming a field its object lacks (#44030)', () => {
  const G = 'ghost';
  const RULES = [{ field: G, operator: 'equals', value: 'x' }];
  const lead = (extra: Record<string, unknown>) => ({ objectName: 'crm_lead', ...extra });
  const bound = { object: 'crm_lead' };
  const list = (extra: Record<string, unknown>) => ({ data: { provider: 'object', object: 'crm_lead' }, columns: ['name'], ...extra });
  const line = (extra: Record<string, unknown>) => ({ childObject: 'crm_lead', relationshipField: 'account', columns: [{ name: 'name' }], ...extra });
  const detail = (extra: Record<string, unknown>) =>
    ({ objectName: 'crm_account', details: [{ childObject: 'crm_lead', relationshipField: 'account', ...extra }] });
  const byStatus = { grouping: { fields: [{ field: 'status' }] } };
  /** `[type, properties, the path under properties]`. */
  type Row = [type: string, properties: Record<string, unknown>, at: string, node?: Record<string, unknown>];
  const run = ([type, properties, , node]: Row) => validatePageFieldBindings({
    ...baseStack(), pages: [pageWith([{ type, properties, ...node }], { object: 'crm_account' })],
  });
  const at = (path: string) => `pages[0].regions[0].components[0].${path}`;
  const named = (rows: Row[]) => rows.map((row) => [`${row[0]} ${row[2]}${row[1].type ? ` (${row[1].type as string})` : ''}`, row] as const);

  const REFUSED: Row[] = [
    ['object-grid', lead({ columns: ['name', G] }), 'columns[1]'],
    ['object-grid', lead({ columns: [{ field: G }] }), 'columns[0].field'],
    ['object-grid', lead({ fields: [G] }), 'fields[0]'],
    ['object-grid', lead({ filter: RULES }), 'filter[0].field'],
    ['object-grid', lead({ filter: [{ or: [{ field: 'status', operator: 'equals', value: 'x' }, ...RULES] }] }), 'filter[0].or[1].field'],
    ['object-grid', lead({ filter: [G, '=', 'x'] }), 'filter[0]'],
    ['object-grid', lead({ searchableFields: [G] }), 'searchableFields[0]'],
    ['object-grid', lead({ grouping: { fields: [{ field: G }] } }), 'grouping.fields[0].field'],
    ['object-grid', lead({ grouping: { fields: [{ field: 'status', orderBy: G }] } }), 'grouping.fields[0].orderBy'],
    ['object-grid', lead({ ...byStatus, aggregations: [{ field: G, type: 'sum' }] }), 'aggregations[0].field'],
    ['object-grid', lead({ columns: [{ field: 'name', summary: { type: 'count_unique', field: G } }] }), 'columns[0].summary.field'],
    ['object-grid', { data: { provider: 'object', object: 'crm_lead' }, columns: [G] }, 'columns[0]'],
    ['object-metric', lead({ aggregate: { function: 'sum', field: G } }), 'aggregate.field'],
    ['object-metric', lead({ aggregate: { function: 'count', groupBy: G } }), 'aggregate.groupBy'],
    ['object-metric', lead({ aggregate: { function: 'count', groupBy: { field: G, dateGranularity: 'month' } } }), 'aggregate.groupBy.field'],
    ['object-metric', lead({ filter: RULES }), 'filter[0].field'],
    ['object-metric', lead({ drillDown: { enabled: true, columns: [G] } }), 'drillDown.columns[0]'],
    ...['object-kanban', 'object-calendar', 'object-gantt', 'object-map', 'object-tree', 'object-timeline']
      .map((type): Row => [type, lead({ filter: RULES }), 'filter[0].field']),
    ['list-view', list({ columns: [{ field: G }] }), 'columns[0].field'],
    ['list-view', list({ filter: RULES }), 'filter[0].field'],
    ['list-view', list({ grouping: { fields: [{ field: G }] } }), 'grouping.fields[0].field'],
    ['list-view', list({ type: 'grid', grouping: { fields: [{ field: 'status', orderBy: G }] } }), 'grouping.fields[0].orderBy'],
    ['list-view', list({ type: 'kanban', kanban: { groupByField: G } }), 'kanban.groupByField'],
    ['list-view', list({ type: 'calendar', calendar: { startDateField: G } }), 'calendar.startDateField'],
    ['list-view', list({ type: 'calendar', calendar: { endDateField: G } }), 'calendar.endDateField'],
    ['list-view', list({ type: 'timesheet', timesheet: { dateField: G } }), 'timesheet.dateField'],
    ['list-view', list({ type: 'gallery', searchableFields: [G] }), 'searchableFields[0]'],
    ...['map', 'tree'].map((type): Row => ['list-view', list({ type, userFilters: { element: 'tabs', tabs: [{ filter: RULES }] } }), 'userFilters.tabs[0].filter[0].field']),
    ['element:number', { aggregate: 'sum', field: G }, 'field', { dataSource: bound }],
    ['record:related_list', lead({ columns: [G] }), 'columns[0]'],
    ['record:related_list', lead({ filter: RULES }), 'filter[0].field'],
    ['record:related_list', lead({ relationshipField: G }), 'relationshipField'],
    ['record:related_list', lead({ add: { picker: { object: 'crm_account', filter: RULES } } }), 'add.picker.filter[0].field'],
    ['record:related_list', lead({ parentDataSource: { object: 'crm_account', filter: RULES } }), 'parentDataSource.filter[0].field'],
    ['record:line_items', line({ relationshipField: G }), 'relationshipField'],
    ['record:line_items', line({ filter: RULES }), 'filter[0].field'],
    ['record:reference_rail', { entries: [{ objectName: 'crm_lead', relationshipField: G }] }, 'entries[0].relationshipField'],
    // [#46174] An edit form reads its stored lines by the link.
    ['object-master-detail-form', { ...detail({ relationshipField: G }), mode: 'edit', recordId: 'rec_1' }, 'details[0].relationshipField'],
  ];

  // [#45477] A rule that compares two fields: the second name is judged like the
  // first, and a pair the query engine cannot compare is its own finding.
  it('judges the field a filter rule compares with', () => {
    const filter = (other: string) => [{ field: 'status', operator: 'not_equals', value: { $field: other } }];
    const verdicts = (row: Row) => run(row).map((f) => [f.rule, f.severity, f.path]);
    expect(verdicts(['object-grid', lead({ filter: filter('name') }), ''])).toEqual([]);
    expect(verdicts(['object-grid', lead({ filter: filter(G) }), '']))
      .toEqual([[PAGE_FIELD_UNKNOWN, 'error', at('properties.filter[0].value.$field')]]);
    expect(verdicts(['record:related_list', lead({ filter: [{ or: filter('created_at') }] }), '']))
      .toEqual([[FILTER_FIELD_COMPARISON_REFUSED, 'error', at('properties.filter[0].or[0].value.$field')]]);
    expect(verdicts(['object-metric', {}, '', { dataSource: { object: 'crm_lead', filter: filter('created_at') } }]))
      .toEqual([[FILTER_FIELD_COMPARISON_REFUSED, 'error', at('dataSource.filter[0].value.$field')]]);
  });

  it.each(named(REFUSED))('refuses %s', (_label, row) => {
    const findings = run(row);
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([[PAGE_FIELD_UNKNOWN, 'error', at(`properties.${row[2]}`)]]);
    // The block, the property and the field, in one sentence an author can act on.
    expect(findings[0].where).toBe(`page "lead_detail" · ${row[0]}`);
    expect(findings[0].message).toMatch(/^`[A-Za-z_.]+`: field "ghost" is not a field on object "crm_(lead|account)" — the server refuses/);
    expect(findings[0].userTextParams).toBeUndefined();
  });

  it.each([
    'object-grid', 'object-metric', 'object-kanban', 'object-calendar', 'object-gantt', 'object-map', 'object-timeline',
    'list-view', 'element:number', 'element:repeater', 'element:record_picker', 'record:related_list', 'record:line_items',
  ])('refuses the node\'s dataSource.filter on %s', (type) => {
    const findings = run([type, {}, '', { dataSource: { object: 'crm_lead', filter: RULES } }]);
    expect(findings.map((f) => [f.severity, f.path])).toEqual([['error', at('dataSource.filter[0].field')]]);
  });

  // These read nothing by it: the block answers the same with and without.
  it.each(['object-tree', 'object-form', 'object-master-detail-form'])('leaves dataSource.filter alone on %s, which ignores it', (type) => {
    expect(run([type, {}, '', { dataSource: { object: 'crm_lead', filter: RULES } }])).toEqual([]);
  });

  const layout = (key: string, names: string): Row[] => names.split(' ')
    .flatMap((name): Row[] => [[`object-${key}`, lead({ [key]: { [name]: G } }), `${key}.${name}`], ['list-view', list({ type: key, [key]: { [name]: G } }), `${key}.${name}`]]);
  const WARNED: Row[] = [
    ['object-grid', lead({ columns: [{ field: 'name', prefix: { field: G } }] }), 'columns[0].prefix.field'],
    ['object-grid', lead({ rowColor: { field: G } }), 'rowColor.field'],
    ['object-grid', lead({ aggregations: [{ field: G, type: 'sum' }] }), 'aggregations[0].field'],
    ['object-grid', lead({ ...byStatus, aggregations: [{ field: G, type: 'count' }] }), 'aggregations[0].field'],
    ['object-metric', lead({ aggregate: { function: 'count', field: G } }), 'aggregate.field'],
    ...['groupBy', 'cardTitle', 'titleField', 'swimlaneField', 'coverImageField'].map((key): Row => ['object-kanban', lead({ [key]: G }), key]),
    ['object-kanban', lead({ cardFields: [G] }), 'cardFields[0]'],
    ['object-kanban', lead({ grouping: { fields: [{ field: G }] } }), 'grouping.fields[0].field'],
    ...layout('gantt', 'startDateField endDateField titleField progressField dependenciesField colorField parentField typeField '
      + 'baselineStartField baselineEndField groupByField assigneeField effortField borderColorField lockField objectField'),
    ['object-gantt', lead({ gantt: { tooltipFields: [G] } }), 'gantt.tooltipFields[0]'],
    ['object-gantt', lead({ gantt: { quickFilters: [{ field: G }] } }), 'gantt.quickFilters[0].field'],
    ...layout('timeline', 'startDateField endDateField titleField groupByField colorField'),
    ...layout('map', 'latitudeField longitudeField locationField titleField descriptionField'),
    ...layout('tree', 'parentField labelField'),
    ['object-tree', lead({ tree: { fields: [G] } }), 'tree.fields[0]'],
    ...layout('calendar', 'titleField colorField allDayField'),
    ['object-calendar', lead({ calendar: { startDateField: G } }), 'calendar.startDateField'],
    ['object-calendar', lead({ calendar: { endDateField: G } }), 'calendar.endDateField'],
    ['object-timeline', lead({ descriptionField: G }), 'descriptionField'],
    ...['title', 'date', 'description', 'variant'].map((key): Row => ['object-timeline', lead({ mapping: { [key]: G } }), `mapping.${key}`]),
    ['object-form', lead({ fields: [G] }), 'fields[0]'],
    ['object-form', lead({ sections: [{ fields: ['name', { field: G }] }] }), 'sections[0].fields[1].field'],
    ['object-form', lead({ initialValues: { [G]: 1 } }), 'initialValues.ghost'],
    ['object-master-detail-form', lead({ fields: [G] }), 'fields[0]'],
    ['object-master-detail-form', lead({ sections: [{ fields: [G] }] }), 'sections[0].fields[0]'],
    ['object-master-detail-form', detail({ columns: [{ name: G }] }), 'details[0].columns[0].name'],
    ['object-master-detail-form', detail({ formFields: [G] }), 'details[0].formFields[0]'],
    ['object-master-detail-form', detail({ amountField: G }), 'details[0].amountField'],
    ['object-master-detail-form', detail({ relationshipField: G }), 'details[0].relationshipField'],
    ['object-master-detail-form', detail({ totalField: G }), 'details[0].totalField'],
    ['list-view', list({ userFilters: { element: 'dropdown', fields: [{ field: G }] } }), 'userFilters.fields[0].field'],
    ['list-view', list({ rowColor: { field: G } }), 'rowColor.field'],
    ['list-view', list({ hiddenFields: [G] }), 'hiddenFields[0]'],
    ['list-view', list({ fieldOrder: [G] }), 'fieldOrder[0]'],
    ['list-view', list({ columns: [{ field: 'name', summary: { type: 'sum', field: G } }] }), 'columns[0].summary.field'],
    // The grid layout draws no search box and no tabs, and the others group nothing.
    ['list-view', list({ searchableFields: [G] }), 'searchableFields[0]'],
    ['list-view', list({ userFilters: { element: 'tabs', tabs: [{ filter: RULES }] } }), 'userFilters.tabs[0].filter[0].field'],
    ['list-view', list({ type: 'gallery', grouping: { fields: [{ field: G }] } }), 'grouping.fields[0].field'],
    // A layout the view does not draw reads nothing.
    ['list-view', list({ type: 'grid', calendar: { startDateField: G } }), 'calendar.startDateField'],
    ['list-view', list({ type: 'kanban', kanban: { groupByField: 'status', columns: [G] } }), 'kanban.columns[0]'],
    ['list-view', list({ type: 'kanban', kanban: { groupByField: 'status', summary: { type: 'sum', field: G } } }), 'kanban.summary.field'],
    ['list-view', list({ type: 'gallery', gallery: { visibleFields: [G] } }), 'gallery.visibleFields[0]'],
    ['list-view', list({ type: 'timesheet', timesheet: { rowFields: [G] } }), 'timesheet.rowFields[0]'],
    ['element:number', { aggregate: 'count', field: G }, 'field', { dataSource: bound }],
    ['element:repeater', { titleField: G }, 'titleField', { dataSource: bound }],
    ['element:repeater', { fields: ['name', { field: G }] }, 'fields[1].field', { dataSource: bound }],
    ['element:record_picker', { labelField: G }, 'labelField', { dataSource: bound }],
    ['element:record_picker', { valueField: G }, 'valueField', { dataSource: bound }],
    ['record:related_list', lead({ relationshipValueField: G }), 'relationshipValueField'],
    ['record:related_list', lead({ add: { linkField: G, picker: { object: 'crm_account' } } }), 'add.linkField'],
    ['record:related_list', lead({ add: { picker: { object: 'crm_account', valueField: G } } }), 'add.picker.valueField'],
    ['record:related_list', lead({ redactFields: [G] }), 'redactFields[0]'],
    ['record:highlights', { fields: ['name'], redactFields: [G] }, 'redactFields[0]'],
    ['record:line_items', line({ columns: [{ name: G }] }), 'columns[0].name'],
    ['record:line_items', line({ amountField: G }), 'amountField'],
    ['record:line_items', line({ totalField: G }), 'totalField'],
    ['record:reference_rail', { entries: [{ objectName: 'crm_lead', relationshipField: 'account', displayField: G }] }, 'entries[0].displayField'],
  ];

  it.each(named(WARNED))('warns on %s, which still draws', (_label, row) => {
    const findings = run(row);
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([[PAGE_FIELD_UNKNOWN, 'warning', at(`properties.${row[2]}`)]]);
    expect(findings[0].message).toContain('the block still ');
    expect(findings[0].userTextParams).toMatchObject({ page: 'lead_detail', block: row[0], field: G });
  });

  it('[#44219] marks exactly the settings a save writes its lines by, which carry a sentence of their own', () => {
    const unsaved = WARNED.filter((row) => run(row)[0].userTextParams?.consequence === 'unsaved').map(([type, , path]) => `${type} ${path}`);
    expect(unsaved).toEqual([
      'object-master-detail-form details[0].relationshipField',
      'object-master-detail-form details[0].totalField',
      'record:line_items totalField',
    ]);
  });

  // [#46174] The form reads stored lines only when it edits, which takes a mode AND a record.
  it.each<[string, Record<string, unknown>, 'error' | 'warning']>([
    ['edit with a record', { mode: 'edit', recordId: 'rec_1' }, 'error'],
    ['edit with a numeric record id', { mode: 'edit', recordId: 7 }, 'error'],
    ['edit with no record, which creates', { mode: 'edit' }, 'warning'],
    ['edit with an empty record id, which creates', { mode: 'edit', recordId: '' }, 'warning'],
    ['create', { mode: 'create' }, 'warning'],
    ['no mode, which creates', { recordId: 'rec_1' }, 'warning'],
  ])('grades a master-detail link by what the form does: %s', (_label, form, severity) => {
    const link = (relationshipField: string) =>
      run(['object-master-detail-form', { ...detail({ relationshipField }), ...form }, '']);
    const [finding, ...rest] = link(G);
    expect(rest).toEqual([]);
    expect([finding.rule, finding.severity, finding.path])
      .toEqual([PAGE_FIELD_UNKNOWN, severity, at('properties.details[0].relationshipField')]);
    expect(finding.userTextParams?.consequence).toBe(severity === 'error' ? undefined : 'unsaved');
    expect(link('account')).toEqual([]);
  });

  // [#46174] The list draws its tabs only for `element: 'tabs'`; the default is a dropdown.
  it.each(
    ['kanban', 'calendar', 'gantt', 'timeline', 'gallery', 'map', 'timesheet', 'tree'].flatMap((type) => [
      [type, 'tabs', 'error'], [type, 'dropdown', 'warning'], [type, 'toggle', 'warning'], [type, undefined, 'warning'],
    ] as const),
  )('grades a %s list\'s tab filter with element %s by whether its tabs are drawn', (type, element, severity) => {
    const userFilters = { ...(element ? { element } : {}), tabs: [{ filter: RULES }] };
    expect(run(['list-view', list({ type, userFilters }), '']).map((f) => [f.rule, f.severity, f.path]))
      .toEqual([[PAGE_FIELD_UNKNOWN, severity, at('properties.userFilters.tabs[0].filter[0].field')]]);
  });

  it('accepts a tree list whose tab filters by a field the object has', () => {
    const filter = [{ field: 'status', operator: 'equals', value: 'x' }];
    expect(run(['list-view', list({ type: 'tree', userFilters: { element: 'tabs', tabs: [{ filter }] } }), ''])).toEqual([]);
  });

  it('names the nearest field in the fix', () => {
    const [finding] = run(['object-grid', lead({ columns: ['statsu'] }), '']);
    expect(finding.hint).toBe('Fix the field name, or add "statsu" to crm_lead. Did you mean "status"?');
  });

  it('judges the page\'s own reads: interfaceConfig and the bound record', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [
        { name: 'p', interfaceConfig: { source: 'crm_lead', columns: [G], filterBy: RULES, userFilters: { element: 'tabs', fields: [{ field: G }], tabs: [{ filter: RULES }] } } },
        { name: 'q', type: 'app', record: { object: 'crm_lead', filter: RULES } },
      ],
    });
    expect(findings.map((f) => [f.severity, f.path])).toEqual([
      ['error', 'pages[0].interfaceConfig.columns[0]'],
      ['error', 'pages[0].interfaceConfig.filterBy[0].field'],
      ['error', 'pages[0].interfaceConfig.userFilters.tabs[0].filter[0].field'],
      ['warning', 'pages[0].interfaceConfig.userFilters.fields[0].field'],
      ['error', 'pages[1].record.filter[0].field'],
    ]);
  });

  // No author can write this value any more: `ViewDataSchema` retired it. A page
  // stored before that still carries it, and its rows have no object to judge.
  const RETIRED_API = 'api';

  // Names that are not the block's object's fields, or that this pass cannot see.
  it.each<[string, Row]>([
    ['every slot naming a real field', ['object-grid', lead({ columns: ['name', { field: 'status' }], filter: [{ field: 'amount', operator: 'gt', value: 1 }], ...byStatus }), '']],
    ['a system field', ['object-grid', lead({ columns: ['created_at', 'id'], filter: [{ field: 'owner_id', operator: 'equals', value: '{current_user_id}' }] }), '']],
    ['a relationship path', ['object-grid', lead({ columns: ['account.ghost'] }), '']],
    ['a filter value and a placeholder', ['object-grid', lead({ filter: [{ field: 'status', operator: 'equals', value: '{ghost}' }] }), '']],
    ['rows written into the page', ['object-grid', { columns: [G], data: { provider: 'value', items: [{ [G]: 1 }] } }, '']],
    ['rows an API answers', ['object-grid', { columns: [G], data: { provider: RETIRED_API, read: { url: '/x' } } }, '']],
    ['a board fed inline', ['object-kanban', lead({ groupBy: G, data: [{ [G]: 1 }] }), '']],
    ['static rows', ['object-map', lead({ map: { locationField: G }, staticData: [{ [G]: 1 }] }), '']],
    ['timeline entries written inline', ['object-timeline', lead({ timeline: { titleField: G }, items: [{ title: 'a' }] }), '']],
    ['an object outside this stack', ['object-grid', { objectName: 'other_pkg_thing', columns: [G], filter: RULES }, '']],
    ['a control the form defines inline', ['object-form', lead({ fields: ['name', G], customFields: [{ name: G, type: 'input' }], initialValues: { [G]: 1 } }), '']],
    ['a control a section defines inline', ['object-form', lead({ sections: [{ fields: [{ name: G, type: 'input' }] }] }), '']],
    ['a computed line column', ['record:line_items', line({ columns: [{ name: G, computed: true, expr: 'record.amount * 2' }] }), '']],
    ['the page sort, which the sort rule judges', ['object-grid', lead({ sort: [{ field: G, order: 'asc' }] }), '']],
  ])('is silent on %s', (_label, row) => {
    expect(run(row)).toEqual([]);
  });

  // [#45391] `staticData` is what a block shows only where it reads it.
  it.each<[string, Row]>([
    ['a grid', ['object-grid', { data: { provider: 'object', object: 'crm_lead' }, staticData: [{ [G]: 1 }], columns: [G] }, 'columns[0]']],
    ['a map', ['object-map', { data: { provider: 'object', object: 'crm_lead' }, staticData: [{ [G]: 1 }], filter: RULES }, 'filter[0].field']],
    ['a timeline, whose inline rows are `items`', ['object-timeline', lead({ staticData: [{ [G]: 1 }], filter: RULES }), 'filter[0].field']],
  ])('judges %s that carries `staticData` it does not read', (_label, row) => {
    expect(run(row).map((f) => [f.rule, f.severity, f.path])).toEqual([[PAGE_FIELD_UNKNOWN, 'error', at(`properties.${row[2]}`)]]);
  });

  it('is silent on an object that declares no field map, whose columns resolve at runtime', () => {
    expect(validatePageFieldBindings({
      objects: [{ name: 'remote_thing' }],
      pages: [pageWith([{ type: 'object-grid', properties: { objectName: 'remote_thing', columns: [G], filter: RULES } }])],
    })).toEqual([]);
  });

  // One row per way two bindings can disagree. `region` is on crm_account only,
  // so a row is silent exactly when crm_account is the object that is judged.
  const RIGHT = 'crm_account';
  const WRONG = 'crm_lead';
  const byRegion = [{ field: 'region', operator: 'equals', value: 'x' }];
  const provider = (object: string) => ({ provider: 'object', object });
  it.each<[string, Row]>([
    ...['object-grid', 'object-gantt', 'object-map'].flatMap((type): [string, Row][] => [
      [`${type}: data.object before dataSource`, [type, { objectName: WRONG, data: provider(RIGHT), filter: byRegion }, '', { dataSource: { object: WRONG } }]],
      [`${type}: dataSource before objectName`, [type, { objectName: WRONG, filter: byRegion }, '', { dataSource: { object: RIGHT } }]],
      [`${type}: its own objectName`, [type, { objectName: RIGHT, filter: byRegion }, '']],
    ]),
    ['object-tree: data.object before objectName', ['object-tree', { objectName: WRONG, data: provider(RIGHT), filter: byRegion }, '']],
    // The tree never reads the node's binding.
    ['object-tree: objectName, whatever dataSource says', ['object-tree', { objectName: RIGHT, filter: byRegion }, '', { dataSource: { object: WRONG } }]],
    // The binding is written onto the key a list view's data only fills when empty.
    ['list-view: dataSource before data.object', ['list-view', { data: provider(WRONG), columns: ['region'], filter: byRegion }, '', { dataSource: { object: RIGHT } }]],
    ['list-view: data.object alone', ['list-view', { data: provider(RIGHT), columns: ['region'] }, '']],
    ...['object-metric', 'object-kanban', 'object-calendar', 'object-timeline', 'record:related_list'].map((type): [string, Row] =>
      [`${type}: dataSource before objectName`, [type, { objectName: WRONG, filter: byRegion }, '', { dataSource: { object: RIGHT } }]]),
    ['object-form: dataSource before objectName', ['object-form', { objectName: WRONG, fields: ['region'] }, '', { dataSource: { object: RIGHT } }]],
    ['record:line_items: dataSource before childObject', ['record:line_items', { childObject: WRONG, filter: byRegion }, '', { dataSource: { object: RIGHT } }]],
  ])('takes the object the block really reads, %s', (_label, row) => {
    expect(run(row)).toEqual([]);
    // Control: with the two objects swapped the same row is judged, and refused or warned.
    const swap = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null)
      .replace(/crm_account|crm_lead/g, (name) => (name === RIGHT ? WRONG : RIGHT))) as unknown;
    expect(run([row[0], swap(row[1]) as Row[1], '', (swap(row[3]) ?? undefined) as Row[3]]).map((f) => f.rule))
      .toContain(PAGE_FIELD_UNKNOWN);
  });

  it('judges no page object for a block that names none', () => {
    // The page's object is not a grid's: it names its own or reads nothing.
    expect(run(['object-grid', { columns: [G] }, ''])).toEqual([]);
  });

  it('keeps an element with no object of its own at the advisory grade, against the page\'s object', () => {
    expect(run(['element:number', { aggregate: 'sum', field: G }, '']).map((f) => f.severity)).toEqual(['warning']);
  });

  it('warns, never refuses, on a column an external object does not store', () => {
    const findings = validatePageFieldBindings({
      objects: [{ name: 'ext_customer', external: { remoteName: 'customers' }, fields: { email: { type: 'text' } } }],
      pages: [pageWith([{ type: 'object-grid', properties: { objectName: 'ext_customer', columns: ['owner_id'], filter: [{ field: 'owner_id', operator: 'equals', value: 'x' }] } }])],
    });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[PAGE_FIELD_UNPROVISIONED, 'warning'], [PAGE_FIELD_UNPROVISIONED, 'warning']]);
  });

  // The two doors: `os validate` runs the whole suite, a page save the members
  // that declare `page`.
  it('reaches `os validate` and the page save alike', () => {
    const page = pageWith([
      { type: 'object-grid', properties: lead({ columns: [G] }) },
      { type: 'object-kanban', properties: lead({ groupBy: G }) },
    ]);
    const mine = (findings: readonly { rule: string; severity: string }[]) =>
      findings.filter((f) => f.rule === PAGE_FIELD_UNKNOWN).map((f) => f.severity);
    expect(mine(validateReferenceIntegrity({ ...baseStack(), pages: [page] }))).toEqual(['error', 'warning']);
    const door = runRuntimeAuthoringRules({ type: 'page', item: page, context: { objects: baseStack().objects } });
    expect([mine(door.errors), mine(door.advisories)]).toEqual([['error'], ['warning']]);
  });
});

describe('validatePageFieldBindings — false-positive floor', () => {
  // The type universe is open: a type no table carries is skipped, whatever its
  // props are called.
  it('skips a component type its descriptor tables do not carry', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'acme:line_items',
          properties: { childObject: 'crm_account', amountField: 'whatever', columns: [{ field: 'nope' }] },
        },
      ])],
    });
    expect(findings).toEqual([]);
  });

  it('skips a component bound to a cross-package object', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'record:highlights',
          dataSource: { object: 'sys_user' },
          properties: { fields: ['anything_at_all'] },
        },
      ])],
    });
    expect(findings).toEqual([]);
  });

  it('skips relationship dot-paths and system fields', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        {
          type: 'record:details',
          properties: { fields: ['account.name', 'created_at', 'id', 'owner_id'] },
        },
      ])],
    });
    expect(findings).toEqual([]);
  });

  it('skips a source-authored page', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([{ type: 'record:highlights', properties: { fields: ['ghost'] } }], {
        kind: 'react',
        source: 'export default () => null;',
      })],
    });
    expect(findings).toEqual([]);
  });

  it('is silent on a clean page and tolerates empty input', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([
        { type: 'record:highlights', properties: { fields: ['name', 'status'] } },
        { type: 'record:path', properties: { statusField: 'status' } },
      ])],
    });
    expect(findings).toEqual([]);
    expect(validatePageFieldBindings({})).toEqual([]);
    expect(validatePageFieldBindings(null as unknown as Record<string, unknown>)).toEqual([]);
  });

  it('does not check a component with no resolvable object', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [
        {
          name: 'app_page',
          type: 'app',
          regions: [{ name: 'main', components: [
            { type: 'record:highlights', properties: { fields: ['ghost'] } },
          ] }],
        },
      ],
    });
    expect(findings).toEqual([]);
  });
});

// [#30093] A list page's `interfaceConfig.sort` is a stored page sort, judged
// by `validateSortableFields` (existence at `error`, the legacy string form read
// by its head — the #4340 reading, pinned there), so this walk reads none of it.
describe('validatePageFieldBindings — a stored page sort is not read here (#30093)', () => {
  it('reports nothing for an unknown interfaceConfig.sort, in either form, and still reads the columns', () => {
    const listPage = (sort: unknown) => ({
      ...baseStack(),
      pages: [
        {
          name: 'list_page',
          type: 'list',
          object: 'crm_lead',
          interfaceConfig: { source: 'crm_lead', columns: ['name', 'ghost_col'], sort },
        },
      ],
    });
    for (const sort of ['ghost_sort desc', [{ field: 'ghost_sort', order: 'desc' }]]) {
      expect(validatePageFieldBindings(listPage(sort)).map((f) => f.path)).toEqual([
        'pages[0].interfaceConfig.columns[1]',
      ]);
    }
  });
});

describe('validatePageFieldBindings — unprovisioned injected anchors (#8340)', () => {
  /**
   * The #8340 repro: a page binding over an ADR-0015 `external` object naming
   * `owner_id` — a registry-injected system column, so `page-field-unknown`
   * rightly stays silent, but nothing is stored behind it on a federated
   * object. `objectExtra` breaks each half of the derivation independently.
   */
  const externalStack = (objectExtra: Record<string, unknown> = {}) => ({
    objects: [
      {
        name: 'ext_customer',
        external: { remoteName: 'customers' },
        fields: { email: { type: 'text' }, tier: { type: 'select' } },
        ...objectExtra,
      },
    ],
  });
  const extPage = (components: unknown[]) => ({
    name: 'customer_detail',
    object: 'ext_customer',
    regions: [{ name: 'main', components }],
  });
  const only = (findings: ReturnType<typeof validatePageFieldBindings>) =>
    findings.filter((f) => f.rule === PAGE_FIELD_UNPROVISIONED);

  it('warns on a highlights binding over an unprovisioned anchor, and the existence rule stays silent', () => {
    const findings = validatePageFieldBindings({
      ...externalStack(),
      pages: [extPage([
        { type: 'record:highlights', properties: { fields: ['tier', 'owner_id'] } },
      ])],
    });
    expect(findings.filter((f) => f.rule === PAGE_FIELD_UNKNOWN)).toHaveLength(0);
    const warned = only(findings);
    expect(warned).toHaveLength(1);
    expect(warned[0].severity).toBe('warning');
    expect(warned[0].path).toBe('pages[0].regions[0].components[0].properties.fields[1]');
    expect(warned[0].message).toContain('owner_id');
    expect(warned[0].message).toContain('external object (ADR-0015)');
    expect(warned[0].message).toContain('renders it, blank, on every record');
    expect(warned[0].hint).toContain('columnMap');
  });

  it('is silent on the local twin — platform storage is real (mutation: drop `external`)', () => {
    const findings = validatePageFieldBindings({
      ...externalStack({ external: undefined }),
      pages: [extPage([
        { type: 'record:highlights', properties: { fields: ['owner_id'] } },
      ])],
    });
    expect(findings).toEqual([]);
  });

  it('is silent when the author DECLARES the column (#7859 — it maps a remote column they vouch for)', () => {
    const findings = validatePageFieldBindings({
      ...externalStack({ fields: { email: { type: 'text' }, owner_id: { type: 'text' } } }),
      pages: [extPage([
        { type: 'record:highlights', properties: { fields: ['owner_id'] } },
      ])],
    });
    expect(only(findings)).toHaveLength(0);
  });

  it('is silent on a declared field of the same external object', () => {
    const findings = validatePageFieldBindings({
      ...externalStack(),
      pages: [extPage([
        { type: 'record:highlights', properties: { fields: ['tier'] } },
      ])],
    });
    expect(findings).toEqual([]);
  });

  it('names the QUERY consequence when the ref reached a predicate, not a renderer', () => {
    // The `queried` consequence is reachable only through the shared core (the
    // react surface's own call); assert it there rather than inventing a page
    // shape that does not exist.
    const stack = externalStack();
    const findings = checkFieldRefs(
      [{ name: 'owner_id', path: 'p' }],
      'ext_customer',
      indexObjectFields(stack),
      'where',
      'queried',
      indexUnprovisionedAnchors(stack),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(PAGE_FIELD_UNPROVISIONED);
    // WARNING even in the gating position: unlike a missing column, the remote
    // schema is not visible to this pass (#8116's severity reasoning).
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].message).toContain('constant-false');
  });

  it('asks nothing when the caller passes no anchor index — the pre-#8340 behaviour', () => {
    const stack = externalStack();
    const findings = checkFieldRefs(
      [{ name: 'owner_id', path: 'p' }],
      'ext_customer',
      indexObjectFields(stack),
      'where',
      'queried',
    );
    expect(findings).toEqual([]);
  });
});

// [#22161] Slice 19: the `fix:` line of `page-field-unknown` and
// `page-section-count-not-multi-value`. One remedy line each; the object's
// field list is no longer echoed (the nearest declared field is named instead),
// and the reasoning is each id's `os explain` entry.
describe('[#22161] one-line fix — the page field ids whose `fix:` line this file shortened', () => {
  it('an unknown field names the nearest declared field, not the field list', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([{ type: 'record:highlights', properties: { fields: ['statsu'] } }])],
    });
    expect(findings.map((f) => f.hint)).toEqual(['Fix the field name, or add "statsu" to crm_lead. Did you mean "status"?']);
    expect(findings[0]!.hint).not.toContain('Object fields:');
  });

  it('a counted single-value field prints the one remedy line', () => {
    const findings = validatePageFieldBindings({
      ...baseStack(),
      pages: [pageWith([{
        type: 'record:details',
        properties: { sections: [{ name: 's', label: '{{ count }} items', fields: ['status'], count: { field: 'status' } }] },
      }])],
    });
    expect(findings.map((f) => f.hint)).toEqual([
      'Count a multi-value field (`multiselect`, `checkboxes`, `tags`, or one declared with `multiple: true`), or ' +
        'list this field in the section\'s `fields` to show its value.',
    ]);
  });

  it('every `fix:` line the cases above fired for those ids is one line of at most 200 characters', () => {
    expect([...new Set(firedHints.map((f) => f.rule))].sort()).toEqual([PAGE_FIELD_UNKNOWN, PAGE_SECTION_COUNT_NOT_MULTI_VALUE].sort());
    for (const f of firedHints) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      expect(f.hint, f.rule).not.toContain('Object fields:');
      expect(f.hint, f.rule).not.toContain('References must match');
    }
  });

  const MOVED_FROM_HINT: Record<string, readonly string[]> = {
    [PAGE_FIELD_UNKNOWN]: ['exactly', 'nearest declared field', 'dotted relationship path'],
    [PAGE_SECTION_COUNT_NOT_MULTI_VALUE]: ['`select`, `lookup`, `user`, `file` or `image`', '`multiple: true`', '0 or 1'],
  };
  it.each(Object.keys(MOVED_FROM_HINT))('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const text = explainRule(rule)!.paragraphs.join('\n');
    for (const fact of MOVED_FROM_HINT[rule]!) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 21: the `fix:` line of `page-field-unprovisioned` and
// `page-section-group-unknown`. One remedy line each: the anchor id prints the
// shared one-line anchor fix, and the group id names the nearest declared group
// instead of echoing the object's whole group list. How to vouch for or opt out
// of an anchor, and how a section inherits a group's members, are each id's
// `os explain` entry.
describe('[#22161] one-line fix — the page ids whose `fix:` line slice 21 shortened', () => {
  it('a misspelt group key names the nearest declared group', () => {
    const stack = baseStack();
    (stack.objects[0] as Record<string, unknown>).fieldGroups = [
      { key: 'overview', label: 'Overview' },
      { key: 'money', label: 'Money' },
    ];
    const findings = validatePageFieldBindings({
      ...stack,
      pages: [pageWith([{ type: 'record:details', properties: { sections: [{ group: 'overveiw' }] } }])],
    });
    expect(findings.map((f) => f.hint)).toEqual([
      "Fix the key, or declare 'overveiw' in crm_lead's `fieldGroups` and set `group: 'overveiw'` on its member " +
        'fields. Did you mean "overview"?',
    ]);
  });

  it('an unprovisioned anchor prints the shared one-line anchor fix', () => {
    const findings = validatePageFieldBindings({
      objects: [{ name: 'ext_customer', external: { remoteName: 'customers' }, fields: { email: { type: 'text' } } }],
      pages: [{
        name: 'customer_detail',
        object: 'ext_customer',
        regions: [{ name: 'main', components: [{ type: 'record:highlights', properties: { fields: ['owner_id'] } }] }],
      }],
    });
    expect(findings.map((f) => [f.rule, f.hint])).toEqual([[
      PAGE_FIELD_UNPROVISIONED,
      "If the remote table carries 'owner_id', declare it in ext_customer's own fields (mapped through " +
        'columnMap); otherwise drop the reference or opt the object out of the injection',
    ]]);
  });

  it('every `fix:` line the cases in this file fired for those ids is one line of at most 200 characters', () => {
    expect([...new Set(firedSlice21.map((f) => f.rule))].sort()).toEqual(
      [PAGE_FIELD_UNPROVISIONED, PAGE_SECTION_GROUP_UNKNOWN].sort(),
    );
    for (const f of firedSlice21) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      expect(f.hint, f.rule).not.toContain('Declared groups');
      expect(f.hint, f.rule).not.toContain('vouch for');
      expect(f.hint, f.rule).not.toContain('systemFields');
    }
  });

  const MOVED_FROM_HINT: Record<string, readonly string[]> = {
    [PAGE_FIELD_UNPROVISIONED]: ['columnMap', "`ownership: 'none'`", '`systemFields: { audit: false }`', 'vouch for'],
    [PAGE_SECTION_GROUP_UNKNOWN]: ['inherits its members', 'membership is declared on the FIELD', '`record:details`'],
  };
  it.each(Object.keys(MOVED_FROM_HINT))('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const text = explainRule(rule)!.paragraphs.join('\n');
    for (const fact of MOVED_FROM_HINT[rule]!) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

describe('[#46178] validatePageFieldBindings — a related list\'s recordLink', () => {
  const stackWith = (properties: Record<string, unknown>, node: Record<string, unknown> = {}) => ({
    objects: [
      ...baseStack().objects,
      {
        name: 'crm_line',
        fields: {
          lead: { type: 'lookup', reference: 'crm_lead' },
          account: { type: 'lookup', reference: 'crm_account' },
          accounts: { type: 'lookup', reference: 'crm_account', multiple: true },
          memo: { type: 'text' },
        },
      },
    ],
    pages: [pageWith([{ type: 'record:related_list', ...node, properties: { objectName: 'crm_line', relationshipField: 'lead', ...properties } }])],
  });
  const findingsOf = (recordId: string) =>
    validatePageFieldBindings(stackWith({ recordLink: { recordId } })).map((f) => [f.rule, f.severity, f.path, f.message]);

  it('accepts a lookup of the related object that holds one record (control)', () => {
    expect(findingsOf('account')).toEqual([]);
    expect(findingsOf('created_by')).toEqual([]);
  });

  it.each([
    ['ghost', 'is not a field of \'crm_line\''],
    ['memo', 'not a reference to a record'],
    ['accounts', 'holds several records'],
    ['lead', 'the relationship this list hangs on'],
  ])('refuses %s', (recordId, part) => {
    expect(findingsOf(recordId)).toEqual([[
      PAGE_FIELD_UNKNOWN, 'error', 'pages[0].regions[0].components[0].properties.recordLink.recordId', expect.stringContaining(part),
    ]]);
  });

  it('judges it on the object the list reads, when a dataSource names it', () => {
    const stack = stackWith({ objectName: undefined, recordLink: { recordId: 'memo' } }, { dataSource: { object: 'crm_line' } });
    expect(validatePageFieldBindings(stack).map((f) => f.path)).toEqual(['pages[0].regions[0].components[0].properties.recordLink.recordId']);
  });
});
