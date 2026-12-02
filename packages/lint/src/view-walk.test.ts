// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import { viewContainerSites, formViewSites, formItemSites, formItemName, viewObjectName } from './view-walk.js';
import { validateVisibilityPredicates } from './validate-visibility-predicates.js';
import { validateFormLayout } from './validate-form-layout.js';
import { validateTranslatableSections } from './validate-translatable-sections.js';
import { validateTranslationReferences } from './validate-translation-references.js';

type AnyRec = Record<string, unknown>;

describe('viewContainerSites — the ladder (#6381)', () => {
  it('yields every rung, in ladder order, with its path / surface / kind', () => {
    const view: AnyRec = {
      name: 'case_views',
      sections: [],
      list: { type: 'grid' },
      listViews: { all: { type: 'grid' }, mine: { type: 'grid' } },
    };

    // Order is contract, not accident: findings are emitted in walk order, so
    // `self → listViews.*` is what the consumers' pinned output orders depend
    // on.
    expect(viewContainerSites(view, 'views[0]')).toEqual([
      { view, path: 'views[0]', surface: '', kind: 'self' },
      { view: (view.listViews as AnyRec).all, path: 'views[0].listViews.all', surface: 'listViews.all', kind: 'listView' },
      { view: (view.listViews as AnyRec).mine, path: 'views[0].listViews.mine', surface: 'listViews.mine', kind: 'listView' },
    ]);
  });

  it('a container\'s retired `form` and `formViews` slots are no rung (ADR-0159 D7)', () => {
    // Protocol 19 refuses both keys at the parse, with a prescription naming
    // `forms:`. A raw source that still carries them is walked for its lists
    // alone; the forms are read where they live now (`formItemSites`).
    const view: AnyRec = {
      name: 'case_views',
      form: { sections: [{ label: 'Basics' }] },
      listViews: { all: { type: 'grid' } },
      formViews: { edit: { sections: [{ label: 'Basics' }] } },
    };
    expect(viewContainerSites(view, 'views[0]').map((s) => [s.kind, s.path])).toEqual([
      ['self', 'views[0]'],
      ['listView', 'views[0].listViews.all'],
    ]);
  });

  it('always yields the entry itself — the bare FormViewSchema shape', () => {
    const view: AnyRec = { sections: [{ label: 'Basics' }] };
    expect(viewContainerSites(view, 'views[2]')).toEqual([
      { view, path: 'views[2]', surface: '', kind: 'self' },
    ]);
  });

  it('descends `list` NOT at all — only `listViews.<key>`', () => {
    // `list` is `ObjectListViewSchema` exactly as `listViews.<key>` is, but no
    // rule ever asked for it and adding it would be a widening, not a merge.
    const sites = viewContainerSites({ list: { sections: [] } }, 'views[0]');
    expect(sites.map((s) => s.path)).toEqual(['views[0]']);
  });

  it('skips a rung that is not a record (string / array / number / null)', () => {
    for (const listViews of ['nope', ['nope'], 42, null]) {
      const sites = viewContainerSites({ listViews, list: null }, 'views[0]');
      expect(sites.map((s) => s.kind), JSON.stringify(listViews)).toEqual(['self']);
    }
  });

  it('skips a non-record sub-entry but keeps its record siblings', () => {
    const ok = { sections: [] };
    const sites = viewContainerSites({ listViews: { bad: null, ok } }, 'views[0]');
    expect(sites.map((s) => s.path)).toEqual(['views[0]', 'views[0].listViews.ok']);
    expect(sites[1].view).toBe(ok);
  });

  it('returns nothing for a non-record entry', () => {
    expect(viewContainerSites(null as unknown as AnyRec, 'views[0]')).toEqual([]);
  });
});

describe('formItemSites — the `forms[]` items (ADR-0159 D9)', () => {
  it('yields one site per item, in collection order, at the item itself', () => {
    const intake = { name: 'crm_case.intake', object: 'crm_case', sections: [] };
    const survey = { name: 'crm_case.survey', object: 'crm_case', sections: [] };
    expect(formItemSites({ forms: [intake, survey] })).toEqual([
      { view: intake, path: 'forms[0]', surface: '', kind: 'form' },
      { view: survey, path: 'forms[1]', surface: '', kind: 'form' },
    ]);
  });

  it('reads a name-keyed map too, at a path an author can look up', () => {
    const sites = formItemSites({ forms: { 'crm_case.intake': { object: 'crm_case', sections: [] } } });
    expect(sites.map((s) => [s.kind, s.path, formItemName(s)])).toEqual([
      ['form', 'forms.crm_case.intake', 'crm_case.intake'],
    ]);
  });

  it('skips an entry that is not a record, and a stack with no `forms`', () => {
    const ok = { name: 'crm_case.intake', object: 'crm_case' };
    expect(formItemSites({ forms: [null, 'nope', ok] }).map((s) => s.view)).toEqual([ok]);
    expect(formItemSites({})).toEqual([]);
    expect(formItemSites({ forms: 42 })).toEqual([]);
  });

  it('names an item by its `name`, else by its path', () => {
    expect(formItemSites({ forms: [{ object: 'crm_case' }] }).map(formItemName)).toEqual(['forms[0]']);
  });
});

describe('formViewSites — the form-carrying subset of a `views[]` entry', () => {
  const view: AnyRec = {
    sections: [],
    listViews: { all: { sections: [] } },
  };

  it('is the ladder minus `listViews.*`: the entry itself', () => {
    expect(formViewSites(view, 'views[0]').map((s) => [s.kind, s.path])).toEqual([
      ['self', 'views[0]'],
    ]);
  });

  it('is a FILTER over the one ladder, not a second ladder', () => {
    // The single-source property, asserted structurally: every site the subset
    // yields is the very object the full ladder yielded (identity, not a copy).
    const all = viewContainerSites(view, 'views[0]');
    for (const site of formViewSites(view, 'views[0]')) {
      expect(all.some((s) => s.path === site.path && s.view === site.view)).toBe(true);
    }
  });
});

/**
 * The property this convergence buys: ONE walk, THREE consumers.
 *
 * Each rung below is fed to all three rules at once. Break a rung in
 * `view-walk.ts` and every column of the table that depends on it goes red
 * together — which is the whole point. Before #6381 the same rung had to be
 * fixed three times, and twice it was fixed in only one place (#6128 / #6248,
 * then #6251).
 *
 * The `listViews.<key>` row is deliberately asymmetric, and that asymmetry is
 * the design: `ObjectListViewSchema` declares no `sections`
 * (`view.zod.ts:1864-1865` over `ListViewSchema` at `:1067`; the only
 * `sections` / `groups` declaration in the file is `FormViewSchema`'s at
 * `:1649-1650`), so the two form rules filter the rung out while
 * `validate-translatable-sections` keeps it — its module docblock declares
 * `objects[].listViews` as part of its section face, and `os lint` runs over a
 * NORMALIZED stack where an off-spec `listViews.x.sections` is still present.
 */
describe('one ladder, three consumers (#6381)', () => {
  const objects = [{ name: 'crm_case', fields: { subject: {}, status: {} } }];
  const translations = [{ 'zh-CN': { objects: { crm_case: { label: '个案' } } } }];

  /** A form body that trips all three rules at once, at one site. */
  const body = () => ({
    sections: [
      {
        label: 'Basics', // nameless + labelled  → translatable-sections
        fields: [
          'ghost_field', //                       → form-layout (unknown field)
          { field: 'subject', visibleWhen: 'status == "open"' }, // → visibility (bare id)
        ],
      },
    ],
  });

  const rungs: Array<{ rung: string; stack: AnyRec; sitePath: string }> = [
    {
      rung: 'the entry itself (bare form view)',
      stack: { objects, views: [{ name: 'case_views', object: 'crm_case', ...body() }], translations },
      sitePath: 'views[0]',
    },
    {
      rung: 'a `forms[]` item (ADR-0159 D9)',
      stack: { objects, forms: [{ name: 'crm_case.edit', object: 'crm_case', ...body() }], translations },
      sitePath: 'forms[0]',
    },
    {
      rung: 'a `forms[]` item beside a list-only container, at its own index',
      stack: {
        objects,
        views: [{ name: 'case_views', object: 'crm_case', list: { type: 'grid' } }],
        forms: [{ name: 'crm_case.form', object: 'crm_case', sections: [] }, { name: 'crm_case.edit', object: 'crm_case', ...body() }],
        translations,
      },
      sitePath: 'forms[1]',
    },
  ];

  for (const { rung, stack, sitePath } of rungs) {

    it(`all three rules reach ${rung}`, () => {
      const visibility = validateVisibilityPredicates(stack);
      expect(visibility.map((f) => f.path)).toEqual([`${sitePath}.sections[0].fields[1]`]);

      const layout = validateFormLayout(stack);
      expect(layout.map((f) => f.path)).toEqual([`${sitePath}.sections[0].fields[0]`]);

      const translatable = validateTranslatableSections(stack);
      expect(translatable.map((f) => f.path)).toEqual([`${sitePath}.sections[0]`]);
    });
  }

  it('`listViews.<key>` is reached by translatable-sections and by neither form rule', () => {
    const stack = {
      objects,
      views: [{ name: 'case_views', object: 'crm_case', listViews: { all: body() } }],
      translations,
    };

    // Kept: this rung is how the rule reaches an object's own `listViews`.
    expect(validateTranslatableSections(stack).map((f) => f.path)).toEqual([
      'views[0].listViews.all.sections[0]',
    ]);

    // Filtered: a list view declares no `sections`, so descending it can only
    // ever read `undefined` on a schema-valid stack.
    expect(validateVisibilityPredicates(stack)).toEqual([]);
    expect(validateFormLayout(stack)).toEqual([]);
  });

  it("reaches an object's own `listViews` container through the same rung", () => {
    const stack = {
      objects: [{ ...objects[0], listViews: { compact: body() } }],
      translations,
    };
    expect(validateTranslatableSections(stack).map((f) => f.path)).toEqual([
      'objects[0].listViews.compact.sections[0]',
    ]);
  });
});

/**
 * The base binding ladder (#6662).
 *
 * `objectName` → `object` → `data.object`, in that order, on ONE record. It had
 * three byte-identical copies under two names — `boundObject`
 * (`validate-form-layout`) and `viewObjectName` (`validate-translatable-sections`,
 * `validate-translation-references`) — which is the same copy count, on the same
 * rules, that made the case for `view-walk.ts` itself.
 *
 * What is pinned here is the base rung ONLY. Each rule's own fallback
 * composition is asserted by that rule's own suite, and is deliberately not
 * folded in (see the module docblock).
 */
describe('viewObjectName — the base binding ladder (#6662)', () => {
  it('reads `objectName` first', () => {
    expect(viewObjectName({ objectName: 'a', object: 'b', data: { object: 'c' } })).toBe('a');
  });

  it('falls to `object` when `objectName` is absent', () => {
    expect(viewObjectName({ object: 'b', data: { object: 'c' } })).toBe('b');
  });

  it('falls to `data.object` last — the canonical container shape', () => {
    // On the shape real apps ship, the binding lives INSIDE the sub-container
    // (`form.data.object`), so dropping this rung resolves nothing for them.
    expect(viewObjectName({ data: { provider: 'object', object: 'c' } })).toBe('c');
  });

  it('skips a rung authored as an empty string', () => {
    // `strName` — an empty name is not a name, and binding to `''` would look
    // up an object nobody declared instead of falling through.
    expect(viewObjectName({ objectName: '', object: 'b' })).toBe('b');
    expect(viewObjectName({ objectName: '', object: '', data: { object: 'c' } })).toBe('c');
  });

  it('skips a rung authored with the wrong type', () => {
    expect(viewObjectName({ objectName: 42, object: 'b' })).toBe('b');
    expect(viewObjectName({ object: { nested: true }, data: { object: 'c' } })).toBe('c');
  });

  it('reads `data.object` only when `data` is a record', () => {
    expect(viewObjectName({ data: 'crm_case' })).toBeUndefined();
    expect(viewObjectName({ data: [{ object: 'crm_case' }] })).toBeUndefined();
  });

  it('does NOT read `name` — a form view names itself, not its object', () => {
    // `contract_form`, not `contract`. Reading it here would bind the wrong
    // object and report every field on the form as unknown.
    expect(viewObjectName({ name: 'contract_form' })).toBeUndefined();
  });

  it('resolves to nothing when the record binds nothing', () => {
    expect(viewObjectName({})).toBeUndefined();
  });
});

/**
 * The property this convergence buys: ONE base ladder, THREE binding consumers.
 *
 * The stack below binds its form through the item's own `object`, the one
 * binding a `form` item carries (ADR-0159 D2). All three rules must resolve
 * `crm_case` from it, and each is asserted through an observable that only
 * exists when the binding resolved:
 *
 *  - `validate-form-layout` reference-checks fields ONLY when the binding
 *    resolves, so the unknown-field finding is proof it did;
 *  - `validate-translatable-sections` reports a section only when its bound
 *    object is translated, and prints that object in `where`;
 *  - `validate-translation-references` files the form's section names under the
 *    bound object, so a bundle translating one is accepted rather than reported
 *    as naming a section nothing declares.
 *
 * The negative half is asserted too: strip the binding and all three fall
 * silent — without it, "the finding fired" would pass just as well for a rule
 * that resolved the wrong object, or none.
 */
describe('one base ladder, three binding consumers (#6662)', () => {
  const objects = [{ name: 'crm_case', fields: { subject: { type: 'text' } } }];

  /** A form item whose ONLY binding is its own `object`, the rung a `form` item binds by. */
  const container = (object: string | undefined) => ({
    name: 'crm_case.edit',
    ...(object === undefined ? {} : { object }),
    sections: [
      { name: 'basics', label: 'Basics', fields: ['ghost_field'] },
    ],
  });

  const translations = [
    {
      en: {
        objects: {
          crm_case: { label: 'Case', _sections: { basics: { label: 'Basics' } } },
        },
      },
    },
  ];

  const bound = { objects, forms: [container('crm_case')], translations };
  const unbound = { objects, forms: [container(undefined)], translations };

  it('validate-form-layout resolves it — and reference-checks against it', () => {
    const findings = validateFormLayout(bound);
    expect(findings.map((f) => f.path)).toEqual([
      'forms[0].sections[0].fields[0]',
    ]);
    expect(findings[0].message).toContain('crm_case');

    // Negative half: no binding, no reference check, no finding.
    expect(validateFormLayout(unbound)).toEqual([]);
  });

  it('validate-translatable-sections resolves it — and names it in `where`', () => {
    // The section is named AND translated, so the rule is silent on the bound
    // stack; the unbound one cannot resolve an object to check against either.
    // What is asserted is the resolution itself, through the labelled-but-
    // nameless section the rule does report.
    const nameless = {
      objects,
      forms: [
        {
          name: 'crm_case.edit',
          object: 'crm_case',
          sections: [{ label: 'Basics' }],
        },
      ],
      translations,
    };
    const findings = validateTranslatableSections(nameless);
    expect(findings.map((f) => f.path)).toEqual(['forms[0].sections[0]']);
    expect(findings[0].where).toContain('object "crm_case"');

    // Negative half: strip the binding and the rule has no object to judge
    // against, so it reports nothing at all.
    const stripped = {
      ...nameless,
      forms: [{ name: 'crm_case.edit', sections: [{ label: 'Basics' }] }],
    };
    expect(validateTranslatableSections(stripped)).toEqual([]);
  });

  it('validate-translation-references resolves it — and files sections under it', () => {
    // Accepted: `basics` is declared on a form bound to `crm_case` by its own
    // `object`, so the bundle translating it names something that renders.
    expect(validateTranslationReferences(bound)).toEqual([]);

    // Negative half: with the binding gone the section is filed under no
    // object, and the same bundle is reported as naming a section nothing
    // declares.
    const findings = validateTranslationReferences(unbound);
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0].en.objects.crm_case._sections.basics',
    ]);
  });
});
