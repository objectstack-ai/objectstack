// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, it, expect } from 'vitest';
import {
  validateVisibilityPredicates as validateVisibilityPredicatesUnrecorded,
  VISIBILITY_ROOT_MISLAYERED,
  VISIBILITY_BARE_IDENTIFIER,
  VISIBILITY_PREDICATE_SYNTAX,
  VISIBILITY_PREDICATE_OVER_BUDGET,
  VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
  VISIBILITY_PREDICATE_HAS_ARGUMENT,
  VISIBILITY_PREDICATE_TYPE_FAULT,
} from './validate-visibility-predicates.js';
import { explainRule } from './rule-explanations.js';
import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { CEL_STDLIB_FUNCTIONS, celEngine } from '@objectstack/formula';

// [#22161] Each finding of the rule ids this file's rule shortened is one
// verdict sentence; the reasoning it used to carry is the id's `os explain`
// entry. Every call below records what it fired, and the last case in this
// file holds each recorded verdict of those ids to one line of at most 200
// characters — so the pin covers every firing variant this suite exercises,
// not a chosen few. Run the whole file: that case reads what the cases above
// fired.
const SHORTENED_RULE_IDS: readonly string[] = [
  VISIBILITY_ROOT_MISLAYERED,
  VISIBILITY_PREDICATE_OVER_BUDGET,
  VISIBILITY_PREDICATE_SYNTAX,
  VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
  VISIBILITY_PREDICATE_HAS_ARGUMENT,
  VISIBILITY_BARE_IDENTIFIER,
];
const firedShortened: Array<{ rule: string; message: string; hint: string }> = [];
const validateVisibilityPredicates: typeof validateVisibilityPredicatesUnrecorded = (...args) => {
  const findings = validateVisibilityPredicatesUnrecorded(...args);
  for (const f of findings) if (SHORTENED_RULE_IDS.includes(f.rule)) firedShortened.push(f);
  return findings;
};

describe('validateVisibilityPredicates (ADR-0089 D3b)', () => {
  it('is clean for canonical `visibleWhen` with a runtime binding root', () => {
    const stack = {
      views: [
        {
          name: 'task_form',
          sections: [
            {
              label: 'Details',
              visibleWhen: "record.type == 'urgent'",
              fields: [{ field: 'notes', visibleWhen: "record.priority == 'high'" }],
            },
          ],
        },
      ],
      pages: [
        {
          name: 'detail_page',
          // #28725 — a `page.NAME` read resolves only against a declared variable.
          variables: [{ name: 'selectedId', type: 'record_id' }],
          regions: [
            { components: [{ type: 'element:text', visibleWhen: "page.selectedId != ''" }] },
          ],
        },
      ],
    };
    expect(validateVisibilityPredicates(stack)).toEqual([]);
  });

  // ── #23543 F4: the retired alias keys are not read at all ──
  //
  // #6318 retired the alias-KEY rule and kept an alias-VALUE read
  // (`visibleWhen ?? visibleOn ?? visibility`) for raw callers. Both aliases
  // retired at 18 as spec tombstones, and the doors that parse first (`os
  // validate`, `os build`, `os verify`, `defineStack`, the metadata save door)
  // refuse either key by name. So the limbs went too: a defect written under a
  // retired key produces no finding HERE. At `os lint`, the one door that hands
  // this rule an unparsed stack, that is the reading by design (`CANONICAL`'s
  // docblock; pinned as that door's reading in `authoring-rule-input-tier.test.ts`). Each row pairs the alias spelling with
  // the same value under `visibleWhen`, which must still report, so an empty
  // alias reading cannot pass by the rule having stopped working.
  describe('the retired alias keys are not read (#23543 F4)', () => {
    const CARRIERS = [
      ['a form section `visibleOn`', 'visibleOn', (key: string, v: string) => ({ views: [{ name: 'f', sections: [{ label: 'S', [key]: v, fields: [] }] }] })],
      ['a form field `visibleOn`', 'visibleOn', (key: string, v: string) => ({ views: [{ name: 'f', sections: [{ fields: [{ field: 'n', [key]: v }] }] }] })],
      ['a page component `visibility`', 'visibility', (key: string, v: string) => ({ pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', [key]: v }] }] }] })],
    ] as const;
    const DEFECTS = [
      ['mis-layered root', "data.a == 1", VISIBILITY_ROOT_MISLAYERED],
      ['bare identifier', "status == 'x'", VISIBILITY_BARE_IDENTIFIER],
      ['not CEL', 'status === "x"', VISIBILITY_PREDICATE_SYNTAX],
    ] as const;
    for (const [carrier, alias, build] of CARRIERS) {
      for (const [defect, value, rule] of DEFECTS) {
        it(`${carrier} carrying a ${defect} is not judged; the same value under \`visibleWhen\` is`, () => {
          expect(validateVisibilityPredicates(build(alias, value))).toEqual([]);
          expect(validateVisibilityPredicates(build('visibleWhen', value)).map((f) => f.rule)).toEqual([rule]);
        });
      }
    }
  });

  it('flags a `data.`-rooted predicate in a runtime view as mis-layered', () => {
    const stack = {
      views: [
        { name: 'task_form', sections: [{ fields: [{ field: 'notes', visibleWhen: "data.type == 'grid'" }] }] },
      ],
    };
    const findings = validateVisibilityPredicates(stack);
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(findings[0].severity).toBe('warning');
  });

  it('does not confuse a field literally named `data` (e.g. `record.data`) for a data root', () => {
    const stack = {
      views: [
        { name: 'f', sections: [{ fields: [{ field: 'x', visibleWhen: "record.data == 1" }] }] },
      ],
    };
    expect(validateVisibilityPredicates(stack)).toEqual([]);
  });

  it('resolves predicates stored as `{ dialect, source }` envelopes', () => {
    const stack = {
      pages: [
        {
          name: 'p',
          regions: [{ components: [{ type: 'element:text', visibleWhen: { dialect: 'cel', source: "data.x == 1" } }] }],
        },
      ],
    };
    const findings = validateVisibilityPredicates(stack);
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
  });

  it('walks legacy `groups` (alias of sections) too', () => {
    // The `groups` bucket has no other test in this file, so the half-fact this
    // used to carry — the traversal descends `groups` at all — had to survive
    // #6318's retirement of the alias-KEY rule that used to demonstrate it. It
    // is re-demonstrated with a rule that still exists (the section's key is the
    // canonical one since the `visibleOn` alias retired, #23543 F4).
    const stack = {
      views: [
        { name: 'f', groups: [{ visibleWhen: "data.a == 1", fields: [{ field: 'x', visibleWhen: 'approved' }] }] },
      ],
    };
    const findings = validateVisibilityPredicates(stack);
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED, VISIBILITY_BARE_IDENTIFIER]);
    expect(findings.map((f) => f.path)).toEqual(['views[0].groups[0]', 'views[0].groups[0].fields[0]']);
  });

  it('is clean on an empty / model-less stack', () => {
    expect(validateVisibilityPredicates({})).toEqual([]);
    expect(validateVisibilityPredicates({ views: [], pages: [] })).toEqual([]);
  });

  // ── Layer-directional binding-root check (ADR-0089 D3, both directions) ──
  describe('metadata layer (opts.layer: "metadata")', () => {
    it('flags a `record.`-rooted predicate in a metadata-editing form as mis-layered', () => {
      const stack = {
        views: [
          { name: 'page_form', sections: [{ fields: [{ field: 'template', visibleWhen: "record.type != 'list'" }] }] },
        ],
      };
      const findings = validateVisibilityPredicates(stack, { layer: 'metadata' });
      expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
      expect(findings[0].severity).toBe('warning');
      expect(findings[0].message).toContain('record.');
      expect(findings[0].hint).toContain('data');
    });

    it('is clean for the canonical `data.` root in a metadata-editing form', () => {
      const stack = {
        views: [
          { name: 'page_form', sections: [{ visibleWhen: "data.type != 'list'", fields: [{ field: 'template', visibleWhen: "data.type == 'grid'" }] }] },
        ],
      };
      expect(validateVisibilityPredicates(stack, { layer: 'metadata' })).toEqual([]);
    });

    it('does NOT flag `data.` as mis-layered in the metadata layer (the runtime rule is the opposite)', () => {
      const stack = {
        views: [{ name: 'f', sections: [{ fields: [{ field: 'x', visibleWhen: "data.type == 'grid'" }] }] }],
      };
      // Runtime (default) flags `data.`…
      expect(validateVisibilityPredicates(stack).map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
      // …metadata does not.
      expect(validateVisibilityPredicates(stack, { layer: 'metadata' })).toEqual([]);
    });

    it('the layer-directional root verdict holds in BOTH directions on one predicate', () => {
      // Was pinned through the deprecated `visibleOn` key (#6318), which retired
      // at 18 (#23543 F4); the bidirectional property is the canonical key's.
      const stack = {
        views: [{ name: 'f', sections: [{ visibleWhen: "record.a == 1", fields: [] }] }],
      };
      // metadata layer forbids the runtime `record.` root…
      expect(validateVisibilityPredicates(stack, { layer: 'metadata' }).map((f) => f.rule))
        .toEqual([VISIBILITY_ROOT_MISLAYERED]);
      // …and the same predicate is correct on the runtime layer.
      expect(validateVisibilityPredicates(stack)).toEqual([]);
    });

    it('does not confuse an identifier ending in `record` (e.g. `my_record.x`) for a record root', () => {
      const stack = {
        views: [{ name: 'f', sections: [{ fields: [{ field: 'x', visibleWhen: "my_record.x == 1" }] }] }],
      };
      // The subject is the mis-layer verdict: `my_record.` is not `record.`.
      // Since #22212 the predicate is not clean either — `my_record` binds on no
      // layer — but that is the unbound-root finding, never this rule's.
      expect(validateVisibilityPredicates(stack, { layer: 'metadata' }).map((f) => f.rule))
        .toEqual([VISIBILITY_BARE_IDENTIFIER]);
    });
  });

  it('runtime is the default layer (no opts) — flags `data.`, not `record.`', () => {
    const dataStack = { views: [{ name: 'f', sections: [{ fields: [{ field: 'x', visibleWhen: 'data.a == 1' }] }] }] };
    const recordStack = { views: [{ name: 'f', sections: [{ fields: [{ field: 'x', visibleWhen: 'record.a == 1' }] }] }] };
    expect(validateVisibilityPredicates(dataStack).map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(validateVisibilityPredicates(recordStack)).toEqual([]);
  });
});

// ── #45680 — `data` on and inside an element with an `api` data source ──
describe('`data` under an `api` data source (#45680)', () => {
  const API = { provider: 'api', read: { url: '/api/v1/data/crm_note' }, path: 'records' };
  const EXISTS = 'data.exists(one, one.source_record == record.id)';
  const READS = [EXISTS, 'data.total > 0', '(data).total > 0', "data['total'] > 0"];

  const text = (visibleWhen: string, over: Record<string, unknown> = {}) => ({ type: 'element:text', properties: { content: 'x' }, visibleWhen, ...over });
  const card = (over: Record<string, unknown>, ...children: unknown[]) => ({ type: 'page:card', ...over, properties: { title: 'Notes', children } });
  const page = (...components: unknown[]) => ({ name: 'notes', label: 'Notes', type: 'app', regions: [{ name: 'main', components }] });
  const mislayeredAt = (...components: unknown[]) =>
    validateVisibilityPredicates({ pages: [page(...components)] }).map((f) => [f.rule, f.path]);
  const at = (path: string) => [[VISIBILITY_ROOT_MISLAYERED, `pages[0].regions[0].components${path}`]];

  it.each(READS)('is a bound root on the element itself: %s', (predicate) => {
    expect(mislayeredAt(text(predicate, { dataSource: API }))).toEqual([]);
    expect(mislayeredAt(text(predicate))).toEqual(at('[0]'));
  });

  it.each(READS)('is a bound root on every element nested in it, at any depth: %s', (predicate) => {
    const nested = (dataSource?: unknown) => [
      card({ dataSource }, card({}, text(predicate))),
      { type: 'page:tabs', dataSource, properties: { items: [{ label: 'A', children: [text(predicate)] }] } },
    ];
    expect(mislayeredAt(...nested(API))).toEqual([]);
    expect(mislayeredAt(...nested())).toEqual([
      ...at('[0].properties.children[0].properties.children[0]'),
      ...at('[1].properties.items[0].children[0]'),
    ]);
  });

  it('stays unbound beside it, above it and on another page', () => {
    expect(mislayeredAt(card({ dataSource: API }), text(EXISTS))).toEqual(at('[1]'));
    expect(mislayeredAt(card({ visibleWhen: EXISTS }, text('true', { dataSource: API })))).toEqual(at('[0]'));
    expect(validateVisibilityPredicates({ pages: [page(text(EXISTS, { dataSource: API })), page(text(EXISTS))] }).map((f) => f.path))
      .toEqual(['pages[1].regions[0].components[0]']);
  });

  it('an OBJECT data source binds no `data`; nested in an `api` one, it hides none', () => {
    const OBJECT = { object: 'crm_note', limit: 5 };
    expect(mislayeredAt(text(EXISTS, { dataSource: OBJECT }))).toEqual(at('[0]'));
    expect(mislayeredAt(card({ dataSource: API }, text(EXISTS, { dataSource: OBJECT })))).toEqual([]);
  });

  it('the source silences this advisory alone: the family\'s other verdicts stand', () => {
    expect(mislayeredAt(text('data.total > 0 && status == 1', { dataSource: API })).map(([rule]) => rule)).toEqual([VISIBILITY_BARE_IDENTIFIER]);
    expect(mislayeredAt(text('data.total === 1', { dataSource: API })).map(([rule]) => rule)).toEqual([VISIBILITY_PREDICATE_SYNTAX]);
    expect(mislayeredAt(text('data.total === 1')).map(([rule]) => rule)).toEqual([VISIBILITY_ROOT_MISLAYERED, VISIBILITY_PREDICATE_SYNTAX]);
  });

  it('every door gives the one answer: `os lint`, `os validate`, `os build` and the page save', () => {
    const doors = (item: ReturnType<typeof page>) => {
      const stack = { pages: [item] };
      const saved = runRuntimeAuthoringRules({ type: 'page', item, context: { objects: [] } });
      return [
        ...(['lint', 'validate', 'build'] as const).map((command) => runAuthoringRules(command, { normalized: stack, parsed: stack })),
        [...saved.errors, ...saved.advisories],
      ].map((findings) => findings.filter((f) => f.rule === VISIBILITY_ROOT_MISLAYERED).map((f) => f.severity));
    };
    for (const predicate of READS) {
      expect(doors(page(text(predicate, { dataSource: API }))), predicate).toEqual([[], [], [], []]);
      expect(doors(page(text(predicate))), predicate).toEqual([['warning'], ['warning'], ['warning'], ['warning']]);
    }
  });
});

describe('the forbidden root is read off the parsed predicate (#45680)', () => {
  const page = (visibleWhen: string) => ({ pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen }] }] }] });
  const rules = (visibleWhen: string, layer?: 'metadata') => validateVisibilityPredicates(page(visibleWhen), { layer }).map((f) => f.rule);

  it.each(['(data).total > 0', '((data)).exists(x, x.open)', "data['total'] > 0", 'data.?total.orValue(0) > 0', '!(data).open', "record.a == 1 && has((data).b)"])(
    'draws the advisory: %s', (predicate) => expect(rules(predicate)).toEqual([VISIBILITY_ROOT_MISLAYERED]));

  it('the other layer reads brackets the same way', () => {
    expect(rules("(record).type == 'grid'", 'metadata')).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(rules("(data).type == 'grid'", 'metadata')).toEqual([]);
  });

  it.each(["record.note == 'data.total'", 'record.lines.exists(data, data.qty > 1)'])(
    'a string and a loop variable of that name are not the root: %s', (predicate) => expect(rules(predicate)).toEqual([]));

  it('a loop variable of that name hides the root in the body only', () => {
    expect(rules('data.lines.exists(data, data.qty > 1)')).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(rules('data.exists(data, data.qty > 1)')).toEqual([VISIBILITY_ROOT_MISLAYERED]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// #7815 — WHICH LAYER a site is on, when the caller does not say.
//
// The rule above is correct for the layer it is told. What it was told at the
// runtime publish gate was the `'runtime'` default for EVERY view, including
// schema-bound metadata forms — so a correctly `data.`-rooted form drew the
// advisory telling its author to write `record.`. These cases pin the
// derivation itself; `runtime-gate.test.ts` pins it at the door it was wrong at.
// ─────────────────────────────────────────────────────────────────────

describe('the layer a site declares for itself (#7815)', () => {
  /**
   * A schema-bound metadata form, with the data source on the CONTAINER (the
   * `self` rung of the `formViewSites` ladder).
   */
  const metaForm = (predicate: string) => ({
    views: [{
      name: 'field_editor',
      data: { provider: 'schema', schemaId: 'field' },
      sections: [{ fields: [{ field: 'notes', visibleWhen: predicate }] }],
    }],
  });

  /** The same predicate on a plain runtime view — the negative control. */
  const runtimeForm = (predicate: string) => ({
    views: [{ name: 'task_form', sections: [{ fields: [{ field: 'notes', visibleWhen: predicate }] }] }],
  });

  it('a `data.`-rooted predicate on a schema-bound form is CORRECT — no advisory', () => {
    // The finding this card is about. `data` IS the root that surface binds.
    expect(validateVisibilityPredicates(metaForm("data.type == 'grid'"))).toEqual([]);
  });

  it('the same predicate on a plain runtime view still draws it — the rule is live', () => {
    // The negative control that keeps the case above from being a walk that
    // simply went blind: one character of difference in the fixture (the
    // `data:` source), opposite verdicts.
    const findings = validateVisibilityPredicates(runtimeForm("data.type == 'grid'"));
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(findings[0].severity).toBe('warning');
  });

  it('a `record.`-rooted predicate on a schema-bound form draws it the OTHER way', () => {
    // ADR-0089 D3 is bidirectional and this direction was unreachable at the
    // runtime gate: told `'runtime'`, the rule forbids `data.` and says nothing
    // about `record.`, so a form predicate that never matches published silent.
    // No new behaviour — this is the metadata-layer arm the rule already had.
    const findings = validateVisibilityPredicates(metaForm("record.type == 'grid'"));
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].message).toContain('record.');
    expect(findings[0].hint).toContain('data');
  });

  it('derives per SITE, not per stack — one entry can carry both kinds', () => {
    // A schema-bound form view declares its own `data`, and a `forms[]` item
    // binds a business object by `object` (ADR-0159 D2), so a stack-level layer
    // would be wrong for one of these two no matter which value it took.
    const stack = {
      views: [{
        name: 'meta',
        data: { provider: 'schema', schemaId: 'field' },
        sections: [{ fields: [{ field: 'a', visibleWhen: "data.type == 'grid'" }] }],
      }],
      forms: [{
        name: 'account.live',
        object: 'account',
        sections: [{ fields: [{ field: 'b', visibleWhen: "data.type == 'grid'" }] }],
      }],
    };
    const findings = validateVisibilityPredicates(stack);
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(findings[0].path).toBe('forms[0].sections[0].fields[0]');
  });

  it('`opts.layer` still governs every site that declares no data source', () => {
    // The file-aware caller's contract is unchanged: a `*.metadata-form.ts` whose form
    // carries no `data: { provider: 'schema' }` is still only reachable through
    // the option, and a page component always is.
    expect(validateVisibilityPredicates(runtimeForm("data.type == 'grid'"), { layer: 'metadata' }))
      .toEqual([]);
    expect(
      validateVisibilityPredicates(runtimeForm("record.type == 'grid'"), { layer: 'metadata' })
        .map((f) => f.rule),
    ).toEqual([VISIBILITY_ROOT_MISLAYERED]);

    const page = (predicate: string) => ({
      pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: predicate }] }] }],
    });
    expect(validateVisibilityPredicates(page("data.x == 'y'")).map((f) => f.rule))
      .toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(validateVisibilityPredicates(page("data.x == 'y'"), { layer: 'metadata' })).toEqual([]);
  });

  it('an unresolvable `schemaId` is still a schema-bound SURFACE', () => {
    // The layer follows the data SOURCE, not whether the id resolves — the same
    // boundary `literalRhs` draws off the same `schemaIdOf` call, so the two
    // cannot disagree about which surface they are on.
    expect(validateVisibilityPredicates({
      views: [{
        name: 'f',
        data: { provider: 'schema', schemaId: 'no_such_schema' },
        sections: [{ fields: [{ field: 'x', visibleWhen: "data.a == 'b'" }] }],
      }],
    })).toEqual([]);
  });

  it('a non-schema provider is NOT a metadata form', () => {
    // `schemaIdOf` reads `provider === 'schema'` only; an ObjectQL-backed data
    // source is a runtime surface and keeps the runtime direction.
    const findings = validateVisibilityPredicates({
      views: [{
        name: 'f',
        data: { provider: 'object', object: 'account' },
        sections: [{ fields: [{ field: 'x', visibleWhen: "data.a == 'b'" }] }],
      }],
    });
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
  });

  it('moves NO finding across the error/advisory boundary', () => {
    // The acceptance guarantee, asserted rather than argued: the derivation may
    // only ever change which ADVISORIES an author hears. Every fixture here is
    // schema-bound — the set the derivation moves — and every `error` on it is
    // the same id, at the same path, that the `'runtime'` reading produced.
    const errorsOf = (predicate: string) =>
      validateVisibilityPredicates(metaForm(predicate))
        .filter((f) => f.severity === 'error')
        .map((f) => f.rule)
        .sort();

    expect(errorsOf("data.type == 'grid'")).toEqual([]);
    expect(errorsOf("record.type == 'grid'")).toEqual([]);
    expect(errorsOf('status == active')).toEqual([VISIBILITY_BARE_IDENTIFIER]);
    expect(errorsOf('active == data.type')).toEqual([VISIBILITY_BARE_IDENTIFIER]);
    expect(errorsOf("country === 'USA'")).toEqual([VISIBILITY_PREDICATE_SYNTAX]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// `visibility-bare-identifier` — #6128 (the build-time half of #5149's
// 2026-08-06 ruling; the runtime warn-once half landed as objectui#3541).
// ─────────────────────────────────────────────────────────────────────

/** A one-field runtime form view carrying `predicate` on its only field. */
function formStack(predicate: unknown): Record<string, unknown> {
  return { views: [{ name: 'task_form', sections: [{ fields: [{ field: 'notes', visibleWhen: predicate }] }] }] };
}

/** Only the bare-identifier findings, for assertions that ignore the advisories. */
function bareFindings(stack: Record<string, unknown>, opts?: { layer: 'runtime' | 'metadata' }) {
  return validateVisibilityPredicates(stack, opts).filter((f) => f.rule === VISIBILITY_BARE_IDENTIFIER);
}

describe('visibility-bare-identifier (#6128 / #5149 requirement 3)', () => {
  describe('the acceptance pair', () => {
    it('#5149 Repro 1 — a bare field name is an ERROR, not an advisory', () => {
      const findings = validateVisibilityPredicates(formStack("status == 'active'"));
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(VISIBILITY_BARE_IDENTIFIER);
      // The whole point of the ruling: `error` gates, so the broken predicate
      // cannot be shipped at all ("坏谓词根本发不出去").
      expect(findings[0].severity).toBe('error');
      expect(findings[0].path).toBe('views[0].sections[0].fields[0]');
      expect(findings[0].message).toContain('`status`');
      expect(findings[0].hint).toContain('`record.status`');
    });

    it('the `record.`-prefixed spelling of the SAME predicate is clean', () => {
      expect(validateVisibilityPredicates(formStack("record.status == 'active'"))).toEqual([]);
    });
  });

  describe('the whole predicate family, on every carrier the schema declares', () => {
    it('flags a bare identifier on a form SECTION', () => {
      const stack = { views: [{ name: 'f', sections: [{ visibleWhen: 'approved', fields: [] }] }] };
      expect(bareFindings(stack).map((f) => f.path)).toEqual(['views[0].sections[0]']);
    });

    it('flags a bare identifier on a PAGE COMPONENT', () => {
      const stack = {
        pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: "kind == 'a'" }] }] }],
      };
      expect(bareFindings(stack).map((f) => f.path)).toEqual(['pages[0].regions[0].components[0]']);
    });

    it('resolves a `{ dialect, source }` envelope the same as a bare string', () => {
      expect(bareFindings(formStack({ dialect: 'cel', source: "status == 'active'" }))).toHaveLength(1);
    });

    it('walks a slotted page\'s `slots` map (single component AND array form)', () => {
      const stack = {
        pages: [
          {
            name: 'record_page',
            kind: 'slotted',
            slots: {
              highlights: { type: 'element:text', visibleWhen: "stage == 'won'" },
              details: [
                { type: 'record:related', visibleWhen: 'record.has_children' },
                { type: 'record:related', visibleWhen: 'has_children' },
              ],
            },
          },
        ],
      };
      expect(bareFindings(stack).map((f) => f.path).sort()).toEqual([
        'pages[0].slots.details[1]',
        'pages[0].slots.highlights',
      ]);
    });

    it('walks a component sub-tree hidden in the untyped `properties` bag', () => {
      // `page:tabs` / `page:accordion` keep their children at
      // `properties.items[].children`. A
      // hand-rolled `regions[].components[]` loop sees none of them — which is
      // the dead-rule shape `page-walk.ts` exists to prevent (#3583).
      const stack = {
        pages: [
          {
            name: 'p',
            regions: [
              {
                components: [
                  {
                    type: 'page:tabs',
                    properties: {
                      items: [{ children: [{ type: 'element:text', visibleWhen: "stage == 'won'" }] }],
                    },
                  },
                ],
              },
            ],
          },
        ],
      };
      expect(bareFindings(stack)).toHaveLength(1);
    });
  });

  // ── The traversal the rule was measured against ─────────────────────
  //
  // Under protocol 18 `os build` on examples/app-showcase emitted its single
  // view-form predicate at
  // `views[0].formViews.edit.sections[0].fields[6].visibleWhen`: a `views[]`
  // entry was a view CONTAINER, and `sections` lived under `form` /
  // `formViews.<key>`. Reading only `views[].sections` reported clean on that
  // stack — an `error`-level gate that could not fire on the shape #5149's own
  // repro used.
  //
  // [ADR-0159 D9] From protocol 19 a real stack carries its forms as `forms[]`
  // items, so that is the site these cases reach. A view container holds lists
  // only, and its retired `form` / `formViews` slots are no site.
  describe('reaches the form views a real stack actually carries', () => {
    it('a `forms[]` item — the shape app-showcase emits', () => {
      const stack = {
        views: [
          {
            name: 'showcase_task',
            list: { type: 'grid' },
          },
        ],
        forms: [
          {
            name: 'showcase_task.edit',
            object: 'showcase_task',
            type: 'simple',
            sections: [{ fields: [{ field: 'notes', visibleWhen: "priority == 'urgent'" }] }],
          },
        ],
      };
      expect(bareFindings(stack).map((f) => f.path)).toEqual([
        'forms[0].sections[0].fields[0]',
      ]);
    });

    it('names the form in `where`, so two forms of one object are distinguishable', () => {
      const stack = {
        views: [{ object: 'showcase_task', list: { type: 'grid' } }],
        forms: [
          { name: 'showcase_task.edit', object: 'showcase_task', sections: [{ visibleWhen: 'approved', fields: [] }] },
          { name: 'showcase_task.tabbed', object: 'showcase_task', sections: [{ visibleWhen: 'approved', fields: [] }] },
        ],
      };
      expect(bareFindings(stack).map((f) => f.where).sort()).toEqual([
        'form "showcase_task.edit"',
        'form "showcase_task.tabbed"',
      ]);
    });

    it('a container\'s retired `form` and `formViews` slots are no site (ADR-0159 D7)', () => {
      // The parse refuses both keys by name. Paired with a form item carrying
      // the same predicate, so the silence on the slots is a verdict about the
      // slots and not about an unread stack.
      const section = { visibleWhen: 'approved', fields: [] };
      const stack = {
        views: [{ name: 'v', form: { sections: [section] }, formViews: { edit: { sections: [section] } } }],
        forms: [{ name: 'task.intake', object: 'task', sections: [section] }],
      };
      expect(bareFindings(stack).map((f) => f.path)).toEqual(['forms[0].sections[0]']);
    });

    it('a bare form view whose `sections` sit at the top (the `defineMetadataForm` shape)', () => {
      const stack = { views: [{ name: 'v', sections: [{ visibleWhen: 'approved', fields: [] }] }] };
      expect(bareFindings(stack).map((f) => f.path)).toEqual(['views[0].sections[0]']);
    });

    it('a name-keyed collection reports the KEY, not a synthetic index', () => {
      const section = { visibleWhen: 'approved', fields: [] };
      expect(bareFindings({ views: { task_form: { sections: [section] } } }).map((f) => f.path)).toEqual([
        'views.task_form.sections[0]',
      ]);
      expect(bareFindings({ forms: { task_intake: { object: 'task', sections: [section] } } }).map((f) => f.path)).toEqual([
        'forms.task_intake.sections[0]',
      ]);
    });

    it('does NOT read `objects[].views` — the schema tombstones that key', () => {
      // `object.zod.ts:1833`: "`views` is not an ObjectSchema field". A branch
      // keyed on it could only fire for stacks the schema already rejects by
      // name — the phantom check #4984 / #5017 removed elsewhere.
      const stack = {
        objects: [
          { name: 'task', views: [{ sections: [{ visibleWhen: 'approved', fields: [] }] }] },
        ],
      };
      expect(validateVisibilityPredicates(stack)).toEqual([]);
    });
  });

  describe('the ONE position this rule stands down on (#7696)', () => {
    /** The same one-field form, but SCHEMA-BOUND — a metadata-editing form. */
    const metaForm = (predicate: string) => ({
      views: [{
        name: 'field_editor',
        data: { provider: 'schema', schemaId: 'field' },
        sections: [{ fields: [{ field: 'notes', visibleWhen: predicate }] }],
      }],
    });

    it('a bare word on the RIGHT of `==` is a literal slot, not a dropped root', () => {
      // The console's metadata-admin evaluator hands the right side to
      // `parseLiteral` and never resolves it (objectui#4049), so this rule's
      // prescription — `<root>.active` — is not a fix but a second defect, and
      // `predicate-rhs-path-shaped` refuses that spelling at `error`. One
      // position, one prescription: this rule is silent and that one speaks.
      expect(bareFindings(metaForm('data.type == active'))).toEqual([]);
      expect(bareFindings(metaForm('data.type != active'))).toEqual([]);
    });

    it('proves the scanner still sees — the stand-down is per IDENTIFIER', () => {
      // Every one of these is the same schema-bound form, so a walk that had
      // gone blind would report nothing here either.
      //
      // #7815: this pin used to read `record.status`, which is what the rule
      // said here while the caller's `'runtime'` default decided the layer for a
      // form that binds no `record` at all. The refusal is unchanged — same id,
      // same `error`, same one finding; only the ROOT it prescribes moved to the
      // one this surface actually binds. (That the pin had to change is the
      // measurement: an assertion was holding the wrong prescription in place.)
      expect(bareFindings(metaForm('status == active')).map((f) => f.hint))
        .toEqual([expect.stringContaining('`data.status`')]);
      expect(bareFindings(metaForm('active == data.type'))).toHaveLength(1);
      expect(bareFindings(metaForm('data.type == active && active'))).toHaveLength(1);
      // A macro body produces no replacement finding, so nothing stands down.
      expect(bareFindings(metaForm('data.tags.all(t, t == active)'))).toHaveLength(1);
    });

    it('is scoped to the metadata-editing surface — a runtime view is untouched', () => {
      // A runtime `*.view.ts` predicate goes to real CEL, where a path on the
      // right is perfectly legal and a bare word there IS a dropped root. No
      // replacement rule walks this shape, so standing down would be silence.
      const findings = bareFindings(formStack('record.status == active'));
      expect(findings).toHaveLength(1);
      expect(findings[0].hint).toContain('`record.active`');
    });
  });

  describe('the layer decides the prescribed root (ADR-0089 D3)', () => {
    it('a metadata-editing form is told to write `data.`, not `record.`', () => {
      const findings = bareFindings(formStack("layout == 'grid'"), { layer: 'metadata' });
      expect(findings).toHaveLength(1);
      expect(findings[0].hint).toContain('`data.layout`');
      expect(findings[0].hint).not.toContain('`record.layout`');
    });

    it('a runtime surface is told to write `record.`', () => {
      expect(bareFindings(formStack("layout == 'grid'"))[0].hint).toContain('`record.layout`');
    });
  });

  it('a field named after a CEL TYPE (`type`, `string`, …) is a measured blind spot', () => {
    // Not a bug to fix here, and not a false negative anyone can close cheaply:
    // `type` / `int` / `string` / `list` / `map` / `timestamp` … are identifiers
    // CEL itself declares (they denote type values), so `type == 'grid'` is a
    // TYPE-overload error to the checker, not an unknown variable — and
    // `firstUndeclaredReference` acts only on `Unknown variable`. Widening onto
    // the overload message would reject `type(record.x) == string`, which is
    // legitimate CEL, so the gate stays conservative: a missed catch, never a
    // false build error. Pinned so the next reader sees a decision, not a hole.
    expect(bareFindings(formStack("type == 'grid'"))).toEqual([]);
    expect(bareFindings(formStack("record.type == 'grid'"))).toEqual([]);
  });

  /**
   * ── #16412: the CEL-type blind spot is NAME-local, and now really is ──
   *
   * The pin above describes a missed catch on the name it pins. It used to
   * cost far more than that, and the same was true of every `SCOPE_ROOTS`
   * name: those roots were declared `map` in the strict env while the
   * permissive compile env leaves them `dyn`, so an ordinary comparison on one
   * faulted `no such overload` HERE and compiled clean THERE. cel-js returns
   * exactly ONE error, so that fault took the slot and every bare identifier
   * behind it in the same predicate went unjudged — the rule published the
   * predicate clean, and per its own message the console then falls OPEN.
   *
   * The roots are `dyn` in both environments now, which closes the
   * `SCOPE_ROOTS` half. ⛔ The CEL-type half above is NOT closed and cannot be
   * from here: `type` is not a `SCOPE_ROOTS` member, so no declaration
   * `@objectstack/formula` makes reaches it (measured: the strict env's message
   * for `type == 'grid'` is byte-identical under a `map` and a `dyn` root
   * declaration). The row below pins that remaining cost so it stays visible.
   */
  describe('a bare identifier behind a namespace-root name is reported (#16412)', () => {
    it.each([
      ['data', "data == 'x' && status == 'active'"],
      ['record', "record == 'x' && status == 'active'"],
      ['config', "config != null && status == 'active'"],
      ['result', "result > 1 && status == 'active'"],
    ])('%s as the first operand no longer masks `status`', (_root, predicate) => {
      const findings = bareFindings(formStack(predicate));
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('`status`');
      expect(findings[0].hint).toContain('`record.status`');
    });

    it('names the BARE identifier, never the root that used to mask it', () => {
      const findings = bareFindings(formStack("config != null && status == 'active'"));
      expect(findings[0].message).not.toContain('`config`');
    });

    it('emits exactly ONE finding — no double report on a predicate that compiles', () => {
      // The predicate type-checks in the permissive env, so no sibling rule
      // fires beside this one; the author gets a single verdict, not two.
      expect(validateVisibilityPredicates(formStack("data == 'x' && status == 'active'")).map((f) => f.rule))
        .toEqual([VISIBILITY_BARE_IDENTIFIER]);
    });

    it('⛔ the CEL-type half of the masking stays open — pinned, not fixed', () => {
      // `type` is CEL's own declaration, out of reach of `SCOPE_ROOTS`. This is
      // the one row of #16412's twelve that its fix does not flip, and it is
      // recorded here rather than left to be rediscovered.
      expect(bareFindings(formStack("type == 'grid' && status == 'active'"))).toEqual([]);
      // The control that proves the sentence above is about `type` and not
      // about the shape: same shape, a namespace root in the first operand.
      expect(bareFindings(formStack("data == 'grid' && status == 'active'"))).toHaveLength(1);
    });

    it('⛔ the `has()` half stays closed by #16118 s call-site mask, not by this', () => {
      // The mask is what makes these report; the oracle alone still answers
      // `null` for a `has()` first error. If the mask is ever removed these go
      // silent again, which is the whole reason it is load-bearing.
      expect(bareFindings(formStack("has(status) && other == 'x'"))).toHaveLength(1);
      expect(bareFindings(formStack('has(record.status)'))).toEqual([]);
    });

    /**
     * ⛔ The narrowing is not relaxed anywhere: every predicate here has each
     * reference rooted, or is legitimate CEL, and none may start reporting.
     */
    it.each([
      ['record.status == "active"', 'the canonical dotted spelling'],
      ['data.status == "x"', 'a root used as a NAMESPACE, which is what roots are for'],
      ['type(record.x) == string', 'the legitimate CEL the blind-spot pin protects'],
      ['previous.status != record.status', 'two roots in one predicate'],
      ['parent.type == "grid" && record.status == "x"', 'a declared root, then a rooted term'],
      ["record.tags.all(t, t != '')", 'a comprehension macro'],
      ['size(record.tags) > 0', 'a cel-js built-in'],
      ['record.?name.orValue("x") == "x"', 'optional chaining'],
    ])('%s produces no bare-identifier finding (%s)', (predicate) => {
      expect(bareFindings(formStack(predicate))).toEqual([]);
    });
  });

  // ── The #4953 boundary, pinned rather than described ────────────────
  //
  // #4953 measured the SAME evaluator giving opposite verdicts on a total vs a
  // sparse record binding: `has(record.a)` is true/false and `record.a != null`
  // is false/FAULT depending on which the surface binds. Whichever way that
  // fork is settled, none of it changes THIS rule's verdict — a rootless
  // identifier resolves under neither binding, and a rooted one is never judged
  // here. These cases are the pin on that independence: if a later edit widens
  // the rule into key-level reasoning, they go red rather than the boundary
  // being quietly lost.
  describe('shapes that are legal under a SPARSE binding stay green (#4953)', () => {
    it.each([
      ['has(record.status)', 'the sparse-binding guard idiom'],
      ['record.status != null', 'the TOTAL-binding guard idiom — the opposite spelling'],
      ['has(record.a) && has(record.b) && record.a < record.b', 'the #4763 has()-only shape'],
      ['record.a != null && record.b != null && record.a < record.b', 'its total-binding counterpart'],
      ['!has(record.archived_at)', 'a negated presence test'],
    ])('%s stays clean (%s)', (predicate) => {
      expect(validateVisibilityPredicates(formStack(predicate))).toEqual([]);
    });
  });

  describe('what the rule deliberately does not reject', () => {
    it.each([
      ["record.tags.all(t, t != '')", 'a macro variable used BARE inside the comprehension body'],
      ['record.items.exists(i, i.qty > 0)', 'a macro variable used as a receiver'],
      ["['a', 'b'].exists(x, x == record.status)", 'a macro over a list literal'],
      ['record.lines.filter(l, l.amount > 0).size() > 0', 'a macro chained into a method call'],
    ])('%s — %s', (predicate) => {
      expect(validateVisibilityPredicates(formStack(predicate))).toEqual([]);
    });

    it.each([
      ["current_user.id == record.owner_id", 'the `current_user` root the schema documents'],
      ["'admin' in current_user.positions", 'the ADR-0068 role-membership shape'],
      ["page.selectedProjectId != ''", 'page state as `page.<var>`'],
      ['previous.status != record.status', 'the `previous` root the evaluator binds'],
      ["parent.status == 'paid'", 'a master-detail header injected as `parent`'],
    ])('%s — %s', (predicate) => {
      expect(validateVisibilityPredicates(formStack(predicate))).toEqual([]);
    });

    it('a wrong-but-BOUND root is left to the ADR-0089 rules — only an unbound one is judged here', () => {
      // `record.data` reads a FIELD named `data` through the bound `record`
      // root: legal, and not this rule's business. `data.x` on a runtime view
      // is the mis-layer advisory's (a root the metadata layer binds).
      expect(bareFindings(formStack("record.data == 1"))).toEqual([]);
      expect(validateVisibilityPredicates(formStack('data.x == 1')).map((f) => f.rule))
        .toEqual([VISIBILITY_ROOT_MISLAYERED]);
    });

    it('a predicate that does not parse yields no BARE-IDENTIFIER verdict (the syntax rule owns it)', () => {
      // This case used to assert whole-rule SILENCE on an unparseable source,
      // on the policy that a second syntax verdict must not be invented. #6253
      // ruled that policy wrong for this surface specifically — nothing else
      // judges view/page syntax — so the source is now reported, by
      // `visibility-predicate-syntax`. What survives from the old assertion is
      // the division of labour: the declaredness check needs an AST and gets
      // none, so `country` is NOT also reported as a bare identifier.
      expect(bareFindings(formStack('country === "USA"'))).toEqual([]);
      expect(bareFindings(formStack('status =='))).toEqual([]);
    });

    it('an absent / empty predicate is not a finding', () => {
      expect(validateVisibilityPredicates(formStack(undefined))).toEqual([]);
      expect(validateVisibilityPredicates(formStack('   '))).toEqual([]);
    });
  });

  describe('a namespace no layer binds is the same defect (#22212)', () => {
    // The firing control beside the probe, on one view form field, byte for
    // byte the reporting app's spelling apart from the root.
    it('the firing control: the bare spelling gates', () => {
      const findings = bareFindings(formStack('duplicate_of_type == "crm_lead"'));
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
    });

    it('the probe: an unbound root behind a has() guard gates too, and names the root', () => {
      const findings = bareFindings(
        formStack('has(record.duplicate_of_type) && foo.duplicate_of_type == "crm_lead"'),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].path).toBe('views[0].sections[0].fields[0]');
      expect(findings[0].message).toContain('`foo.`');
      expect(findings[0].hint).toContain('`record.<field>`');
    });

    it.each([
      ['foo.x == 1', 'a plain member read'],
      ["foo['x'] == 1", 'an index read'],
      ['foo.items.exists(t, t == 1)', 'a macro receiver'],
      ["app.name == 'x'", 'a root the console stopped binding'],
    ])('%s — %s', (predicate) => {
      expect(bareFindings(formStack(predicate))).toHaveLength(1);
    });

    it('reaches a page component on the same terms', () => {
      const stack = {
        pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: "foo.stage == 'won'" }] }] }],
      };
      expect(bareFindings(stack).map((f) => f.path)).toEqual(['pages[0].regions[0].components[0]']);
    });

    it.each([
      ['current_user.id == record.owner_id'],
      ["page.selectedProjectId != ''"],
      ['previous.status != record.status'],
      ["parent.status == 'paid'"],
      ['features.multiOrgEnabled'],
      ["user.id != '' && ctx.user.id != '' && os.user.id != ''"],
      ['record.items.exists(i, i.qty > 0)'],
      ['type(record.x) == string'],
    ])('a root some layer binds stays clean: %s', (predicate) => {
      expect(bareFindings(formStack(predicate))).toEqual([]);
    });

    it('stands down for a dotted chain on the RIGHT of a metadata-editing form (#7696)', () => {
      // There the right slot is a literal slot and `predicate-rhs-path-shaped`
      // owns a path in it; a second, different prescription for the same token
      // is the walk #7696 closed.
      const metaForm = (predicate: string) => ({
        views: [{
          name: 'field_editor',
          data: { provider: 'schema', schemaId: 'field' },
          sections: [{ fields: [{ field: 'notes', visibleWhen: predicate }] }],
        }],
      });
      expect(bareFindings(metaForm('data.type == foo.bar'))).toEqual([]);
      // ...and only there: on the LEFT the same root is still judged,
      const left = bareFindings(metaForm("foo.type == 'grid'"));
      expect(left).toHaveLength(1);
      expect(left[0].hint).toContain('`data.<field>`');
      // ...and a runtime view (real CEL, a path on the right is legal) is untouched.
      expect(bareFindings(formStack('record.type == foo.bar'))).toHaveLength(1);
    });
  });

  describe('the finding really gates', () => {
    it('the registry entry is `gating`, so `error` reaches all three commands', () => {
      // `severity: 'error'` only fails a build because `authoring-rules.ts`
      // says this rule family gates and therefore runs on validate/build/lint
      // alike. Declared = enforced: without this entry the diagnostic would be
      // an `error` nobody runs everywhere (`authoring-rule-wiring.test.ts`
      // states the invariant; this is its per-rule pin).
      const entry = AUTHORING_RULES.find((r) => r.name === 'validateVisibilityPredicates');
      expect(entry, 'validateVisibilityPredicates must be registered').toBeDefined();
      expect(entry!.tier).toBe('gating');
      expect([...entry!.commands].sort()).toEqual(['build', 'lint', 'validate']);
    });

    it('a bare identifier ANYWHERE in the predicate is caught, not just at the head', () => {
      expect(bareFindings(formStack("record.type == 'a' ? record.x > 1 : status == 'b'"))).toHaveLength(1);
      expect(bareFindings(formStack('record.done && overdue'))[0].message).toContain('`overdue`');
    });

    it('an unbound root and a bare identifier are both defects — the first is reported, the fix reveals the next', () => {
      // Until #22212 `my_record` was declared as a namespace first so the
      // verdict landed on `status`. Both resolve to nothing now, and the
      // checker reports one undeclared reference per predicate — the first.
      const findings = bareFindings(formStack("my_record.x == 1 && status == 'a'"));
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('`my_record.`');
      const fixed = bareFindings(formStack("record.x == 1 && status == 'a'"));
      expect(fixed).toHaveLength(1);
      expect(fixed[0].message).toContain('`status`');
    });
  });

  describe('a `has()` guard does not silence an unwrapped occurrence beside it', () => {
    // Three rows measured on one byte-identical authoring site: a guarded
    // spelling that forgot the `record.` prefix published clean while the
    // unguarded spelling of the SAME predicate gated. The exclusion a `has()`
    // argument earns is per OCCURRENCE — the argument itself is a legitimate
    // select target — and never spreads to the rest of the predicate.
    //
    // The cause was not an exclusion at all: `firstUndeclaredReference` reads
    // the FIRST error cel-js's checker reports and acts only on
    // `Unknown variable: X`. A bare `has(x)` — `has()` applied to something
    // that is not a select — fails the check with `has() invalid argument`
    // instead, and that different-class first error masked every undeclared
    // reference behind it in the same predicate.

    it('row 1 — the unguarded spelling gates (the control that must keep firing)', () => {
      const findings = bareFindings(formStack('status == "qualified"'));
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].message).toContain('`status`');
    });

    it('row 2 — the SAME identifier unwrapped beside `has(status)` is reported', () => {
      const findings = bareFindings(formStack('has(status) && status == "qualified"'));
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].message).toContain('`status`');
      expect(findings[0].hint).toContain('`record.status`');
    });

    it('row 3 — `has(status)` ALONE draws no BARE-IDENTIFIER finding (the negative control)', () => {
      // The exclusion stays: a `has()` argument is a select target, so the one
      // occurrence that IS the argument earns no bare-identifier verdict. Pinned
      // so a later refactor cannot delete the exclusion wholesale and still read
      // green off row 2.
      //
      // Flipped by ruling 6351260886 on #25281, not silently: this row used to
      // pin the WHOLE set as `[]`. The argument shape itself is now refused, by
      // `visibility-predicate-has-argument` and only by it, so the set is that
      // ONE finding — the mask is what keeps it from being two.
      expect(bareFindings(formStack('has(status)'))).toEqual([]);
      expect(validateVisibilityPredicates(formStack('has(status)')).map((f) => f.rule))
        .toEqual([VISIBILITY_PREDICATE_HAS_ARGUMENT]);
    });

    it('a prefixed guard beside a bare use still reports the bare use', () => {
      const findings = bareFindings(formStack('has(record.status) && status == "qualified"'));
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('`status`');
    });

    it('a bare guard beside a PREFIXED use is silent — only the argument occurred bare', () => {
      expect(bareFindings(formStack('has(status) && record.status == "qualified"'))).toEqual([]);
    });

    it('a bare `has()` does not mask a DIFFERENT name behind it either', () => {
      // The masking was positional, not name-keyed: everything after the first
      // non-`Unknown variable` checker error went unjudged, whatever it was
      // called. This row is what tells the two mechanisms apart.
      const findings = bareFindings(formStack('has(status) && overdue == true'));
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('`overdue`');
    });

    it('several bare `has()` arguments draw no bare-identifier finding — one `has()` finding instead', () => {
      // Flipped with row 3 (ruling 6351260886): was `[]` for the whole set.
      expect(validateVisibilityPredicates(formStack('has(status) && has(owner)')).map((f) => f.rule))
        .toEqual([VISIBILITY_PREDICATE_HAS_ARGUMENT]);
    });

    it('a comprehension variable behind a `has()` guard is still not a bare identifier', () => {
      // The checker remains the oracle for macro-bound names: the body is handed
      // to it unchanged, so `t` keeps resolving the way it does without a guard.
      expect(validateVisibilityPredicates(formStack("has(record.tags) && record.tags.all(t, t != '')"))).toEqual([]);
      // `has(tags)` is itself refused since ruling 6351260886 — by the `has()`
      // rule, never as a bare identifier, and `t` stays unreported.
      expect(validateVisibilityPredicates(formStack("has(tags) && record.tags.all(t, t != '')")).map((f) => f.rule))
        .toEqual([VISIBILITY_PREDICATE_HAS_ARGUMENT]);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
// `visibility-predicate-syntax` — #6253 (maintainer ruling 2026-08-07:
// blocking error, same severity as every other predicate surface; no warning
// tier and no exception for this surface).
//
// The surface this closes: `validate-expressions.ts` (ADR-0032) runs
// `validateExpression` over every predicate it walks, but it walks objects /
// flows / actions / sharingRules / hooks and never `views` / `pages`. The rules
// that DO walk views/pages all declined the syntax verdict so as not to invent a
// second one — correct wherever `validateExpression` runs alongside, and wrong
// here, where nothing did. Net effect before this rule: `country === "USA"`
// built clean and then failed OPEN at runtime (#5149).
// ─────────────────────────────────────────────────────────────────────

/** Only the syntax findings, for assertions that ignore the other three rules. */
function syntaxFindings(stack: Record<string, unknown>, opts?: { layer: 'runtime' | 'metadata' }) {
  return validateVisibilityPredicates(stack, opts).filter((f) => f.rule === VISIBILITY_PREDICATE_SYNTAX);
}

describe('visibility-predicate-syntax (#6253)', () => {
  describe('the acceptance pair', () => {
    it('`===` is an ERROR whose message names the token and shows the CEL spelling', () => {
      // `country === "USA"` is the fixture-proven shape: `packages/spec/src/ui/
      // view.test.ts` writes it at :1126 / :1240 / :1245 / :1291 / :1373, which
      // is what the issue cites as evidence that authors reach for it.
      const findings = validateVisibilityPredicates(formStack('country === "USA"'));

      // The WHOLE reported set, not just "a syntax finding is present" — so the
      // bare-identifier rule staying out of the way is pinned here too.
      expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_PREDICATE_SYNTAX]);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].path).toBe('views[0].sections[0].fields[0]');
      expect(findings[0].where).toBe('view "task_form"');

      // Self-correcting, per the ruling: name the offending token, show the CEL
      // spelling. The raw parser message does neither — cel-js says
      // `Unexpected character: =` and points a caret, which tells an author
      // nothing about `==`.
      expect(findings[0].hint).toContain('`===`');
      expect(findings[0].hint).toContain('`==`');
      // The front end's own diagnostic is quoted rather than paraphrased, and
      // the predicate is echoed so the finding is self-contained.
      expect(findings[0].message).toContain('Unexpected character: =');
      expect(findings[0].message).toContain('country === "USA"');
      // The consequence is stated, because on screen it is invisible. [#22161]
      // That failing open is the console's settled behaviour is the rule's
      // `os explain` entry (pinned at the foot of this file).
      expect(findings[0].message).toContain('never evaluates and the element always renders');
    });

    it('the CEL spelling of the SAME predicate is clean — paired so it cannot pass vacuously', () => {
      // A lone "no syntax finding is reported" assertion is green whenever the
      // feature is absent, so it can never detect a regression. Pairing it with
      // the positive case in one test fixes that: delete the rule and the FIRST
      // expectation goes red.
      expect(syntaxFindings(formStack('country === "USA"'))).toHaveLength(1);
      expect(validateVisibilityPredicates(formStack("record.country == 'USA'"))).toEqual([]);
    });
  });

  describe('every non-CEL spelling in the table names its own token', () => {
    // Each row is measured against the canonical front end — `parseCelToAst`
    // really does refuse all of these — so none of them is a guessed hint.
    it.each([
      ['country === "USA"', '===', '=='],
      ['country !== "USA"', '!==', '!='],
      ["record.country <> 'USA'", '<>', '!='],
      ["record.a == 1 and record.b == 2", 'and', '&&'],
      ["record.a == 1 or record.b == 2", 'or', '||'],
      ['not record.archived', 'not', '!'],
      ["record.status = 'open'", '=', '=='],
    ])('%s → names `%s`, prescribes `%s`', (predicate, wrote, cel) => {
      const findings = syntaxFindings(formStack(predicate));
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].hint).toContain(`\`${wrote}\``);
      expect(findings[0].hint).toContain(`\`${cel}\``);
    });

    it('a fault with no single-token equivalent still reports, with the parser\'s own words', () => {
      // `status ==` is a truncated expression: nothing to swap, so the hint
      // falls back to the general shape instead of inventing a token.
      const findings = syntaxFindings(formStack('status =='));
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('Unexpected token: EOF');
      expect(findings[0].hint).toContain("record.status == 'open'");
    });

    it('blames the operator that actually broke it, not one quoted inside a string', () => {
      // The predicate fails on `and`; the `===` sits inside a string literal and
      // is none of the reason. Blaming it would send the author to edit a
      // perfectly good literal. (String literals are blanked before the scan.)
      const findings = syntaxFindings(formStack("record.msg == 'a === b' and record.n > 1"));
      expect(findings).toHaveLength(1);
      expect(findings[0].hint).toContain('`and`');
      expect(findings[0].hint).not.toContain('`===`');
    });

    it('a non-CEL operator INSIDE a string literal is not a fault at all', () => {
      // Same string, no `and` — this parses, so there is no finding to word.
      expect(validateVisibilityPredicates(formStack("record.msg == 'a === b'"))).toEqual([]);
    });
  });

  describe('the boundaries', () => {
    it('an absent / blank predicate is NOT a syntax fault', () => {
      // `parseCelToAst` returns null for an empty source too, so without an
      // explicit guard this rule would report "no predicate" as broken CEL.
      // Paired with a live case so the assertion can actually fail.
      expect(syntaxFindings(formStack('country === "USA"'))).toHaveLength(1);
      expect(validateVisibilityPredicates(formStack(undefined))).toEqual([]);
      expect(validateVisibilityPredicates(formStack('   '))).toEqual([]);
      expect(validateVisibilityPredicates(formStack(''))).toEqual([]);
    });

    it('exactly ONE finding per broken predicate — the syntax rule, not also the bare-ref rule', () => {
      // `country` is rootless as well as mis-spelled, but a source with no AST
      // yields no identifiers to judge. Asserting the whole set (not just "a
      // syntax finding exists") is what pins the exclusivity.
      expect(validateVisibilityPredicates(formStack('country === "USA"')).map((f) => f.rule))
        .toEqual([VISIBILITY_PREDICATE_SYNTAX]);
      // …and the converse: a source that PARSES is judged by the bare-ref rule
      // and never by this one.
      expect(validateVisibilityPredicates(formStack("status == 'active'")).map((f) => f.rule))
        .toEqual([VISIBILITY_BARE_IDENTIFIER]);
    });

    it('a type fault is its own rule, never this one, and a `dyn` predicate is no fault', () => {
      // Until ruling 8281038699 (#47796) this pinned `type == 'grid'` and
      // `upper(1, 2)` as judged by nobody: #13594 had kept type checking off
      // this surface. They parse, and the engine refuses them on every record.
      const rules = (predicate: string) => validateVisibilityPredicates(formStack(predicate)).map((f) => f.rule);
      expect(rules("type == 'grid'")).toEqual([VISIBILITY_PREDICATE_TYPE_FAULT]);
      expect(rules('upper(1, 2)')).toEqual([VISIBILITY_PREDICATE_TYPE_FAULT]);
      expect(rules('type(record.x) == string')).toEqual([]);
      // The two verdicts that came first keep their own ids (#13594, #25281).
      expect(rules('totallyBogusFn(1,2)')).toEqual([VISIBILITY_PREDICATE_UNKNOWN_FUNCTION]);
      expect(rules('has(status)')).toEqual([VISIBILITY_PREDICATE_HAS_ARGUMENT]);
    });

    it('a `DEFAULT_LIMITS` overrun is NOT this rule any more — it is `over-budget` (#7217)', () => {
      // Was: "reported too, in the front end's own words", asserted under
      // `visibility-predicate-syntax`. #7217 keeps the verdict and moves the
      // wording and the id; this case is now the exclusivity pin for the split,
      // and its full coverage lives in the `over-budget` block below.
      const overrun = `record.a${' + record.b'.repeat(400)}`;
      expect(syntaxFindings(formStack(overrun))).toEqual([]);
      expect(validateVisibilityPredicates(formStack(overrun)).map((f) => f.rule))
        .toEqual([VISIBILITY_PREDICATE_OVER_BUDGET]);
    });

    it.each([
      ['record.a == 1 && record.b == 2', 'the `&&` CEL spells `and` as'],
      ['record.a == 1 || record.b == 2', 'the `||` CEL spells `or` as'],
      ['!record.archived', 'the `!` CEL spells `not` as'],
      ["record.status != 'open'", 'the `!=` CEL spells `<>` as'],
      ["record.tags.all(t, t != '')", 'a comprehension macro'],
      ["record.type == 'a' ? record.x > 1 : record.y == 'b'", 'a ternary'],
      ["record.type in ['lookup', 'master_detail']", 'lowercase `in` — a REAL CEL operator, unlike SQL `IN`'],
      ["has(record.a) && record.b != null", 'both guard idioms at once'],
    ])('%s parses and is not reported (%s)', (predicate) => {
      expect(syntaxFindings(formStack(predicate))).toEqual([]);
    });
  });

  describe('every carrier the schema declares, and both layers', () => {
    it('a form SECTION predicate', () => {
      const stack = { views: [{ name: 'f', sections: [{ visibleWhen: 'country === "USA"', fields: [] }] }] };
      expect(syntaxFindings(stack).map((f) => f.path)).toEqual(['views[0].sections[0]']);
    });

    it('a PAGE COMPONENT predicate', () => {
      const stack = {
        pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: 'kind === "a"' }] }] }],
      };
      const findings = syntaxFindings(stack);
      expect(findings.map((f) => f.path)).toEqual(['pages[0].regions[0].components[0]']);
      expect(findings[0].where).toBe('page "p"');
    });

    it('resolves a `{ dialect, source }` envelope the same as a bare string', () => {
      expect(syntaxFindings(formStack({ dialect: 'cel', source: 'country === "USA"' }))).toHaveLength(1);
    });

    it('reaches a `forms[]` item — the shape a real stack emits', () => {
      const stack = {
        views: [{ object: 'showcase_task', list: { type: 'grid' } }],
        forms: [{ name: 'showcase_task.edit', object: 'showcase_task', sections: [{ fields: [{ field: 'n', visibleWhen: 'country === "USA"' }] }] }],
      };
      expect(syntaxFindings(stack).map((f) => f.path)).toEqual([
        'forms[0].sections[0].fields[0]',
      ]);
    });

    it('is layer-agnostic — a syntax fault is a syntax fault on a metadata form too', () => {
      // Unlike the root rules, nothing about "does it parse" depends on which
      // namespace the surface binds.
      expect(syntaxFindings(formStack('country === "USA"'), { layer: 'metadata' })).toHaveLength(1);
      expect(syntaxFindings(formStack('country === "USA"'))).toHaveLength(1);
    });
  });

  it('the registry entry already gates, so this `error` reaches all three commands', () => {
    // `severity: 'error'` only fails a build because `authoring-rules.ts` marks
    // the family `gating` and runs it on validate/build/lint alike. That entry
    // was already `gating` (#6128 promoted it), so #6253 needed no registry
    // change — this pins that it is still true rather than assuming it.
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateVisibilityPredicates');
    expect(entry, 'validateVisibilityPredicates must be registered').toBeDefined();
    expect(entry!.tier).toBe('gating');
    expect([...entry!.commands].sort()).toEqual(['build', 'lint', 'validate']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// `visibility-predicate-over-budget` — #7217.
//
// The defect this closes is an INSTRUCTION that makes an obedient author
// worse. An over-budget `visibleWhen` is flawless bare CEL; the gate refused it
// (correctly) as "not valid CEL" (false) and prescribed the dialect ("write
// `==` not `===`, `&&` not `and` …"), which is advice that cannot succeed. An
// LLM author follows the last sentence it was handed, rewrites operators that
// were never wrong, and returns with the same 80-clause predicate.
//
// The verdict is untouched: the same sources are refused before and after, at
// the same severity, one finding each. Only the class, the id and the words
// changed. Both directions are pinned deliberately — a fix that turned EVERY
// refusal into a size refusal would be green on the first block below, which is
// why the syntax block re-asserts the dialect wording it must not lose.
// ─────────────────────────────────────────────────────────────────────

/** Only the over-budget findings. */
function overBudgetFindings(stack: Record<string, unknown>, opts?: { layer: 'runtime' | 'metadata' }) {
  return validateVisibilityPredicates(stack, opts).filter((f) => f.rule === VISIBILITY_PREDICATE_OVER_BUDGET);
}

/** The escalation's own shape — 80-term conjunction, `maxAstNodes` (#6833 / #7073). */
const OVER_AST_NODES = Array.from({ length: 80 }, (_, i) => `record.f${i} == ${i}`).join(' && ');
/** 60-level parenthesis nest — `maxDepth`. Recursion that leaves no AST node. */
const OVER_DEPTH = `${'('.repeat(60)}record.a${')'.repeat(60)} == 1`;
/** 200-element list literal — `maxListElements`. */
const OVER_LIST = `record.id in [${Array.from({ length: 200 }, (_, i) => `'u${i}'`).join(',')}]`;

/** Only the unknown-function findings (#13594). */
function unknownFnFindings(stack: Record<string, unknown>, opts?: { layer: 'runtime' | 'metadata' }) {
  return validateVisibilityPredicates(stack, opts)
    .filter((f) => f.rule === VISIBILITY_PREDICATE_UNKNOWN_FUNCTION);
}

/**
 * `visibility-predicate-unknown-function` (#13594) — the scoped supersession of
 * this file's parse-only ruling.
 *
 * The card's own three probes are the acceptance pair's backbone, because they
 * are what was MEASURED clean here while `validateExpression` refused all three:
 *
 * ```text
 * source                       this gate (before)   validateExpression
 * totallyBogusFn(1,2)          CLEAN                ok=false
 * record.x.nosuchmethod('a')   CLEAN                ok=false
 * upper('a')                   CLEAN                ok=true   <- must STAY clean
 * ```
 *
 * The third row is not decoration: it is the control that separates "the gate
 * now refuses unknown calls" from "the gate now refuses calls".
 */
describe('visibility-predicate-unknown-function (#13594)', () => {
  describe('the acceptance pair', () => {
    it('the GLOBAL-call form is an ERROR that names the function and quotes the engine', () => {
      const findings = validateVisibilityPredicates(formStack('totallyBogusFn(1,2)'));

      // The WHOLE reported set — so "one rule, not also the bare-ref rule" is
      // pinned here rather than assumed.
      expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_PREDICATE_UNKNOWN_FUNCTION]);
      // `error`, per the ruling: a WARNING would swap a silent failure for a
      // notice nobody reads.
      expect(findings[0].severity).toBe('error');
      expect(findings[0].path).toBe('views[0].sections[0].fields[0]');
      expect(findings[0].message).toContain('`totallyBogusFn`');
      // The engine's own vocabulary, verbatim — the same sentence the runtime
      // fault produces, so publish time and run time read as one system.
      expect(findings[0].message)
        .toContain("found no matching overload for 'totallyBogusFn(int, int)'");
    });

    it('the RECEIVER/member-call form is the same ERROR — half a repair is not a repair', () => {
      const findings = unknownFnFindings(formStack("record.x.nosuchmethod('a')"));
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('error');
      // The METHOD name, not the receiver type cel-js prefixes it with.
      expect(findings[0].message).toContain('`nosuchmethod`');
      expect(findings[0].message).not.toContain('`dyn`');
    });

    it("a registered function stays clean — `upper('a')` is the control that makes the pair a pair", () => {
      expect(validateVisibilityPredicates(formStack("upper('a')"))).toEqual([]);
    });
  });

  it('an invented method on the canonical user root is refused, and the call is what names it', () => {
    // RE-POINTED, not deleted (batch #147 item 5, letter A). The property is the
    // rule PAIR, unchanged: `current_user` is a declared SCOPE_ROOT, so the
    // bare-identifier rule cannot structurally reach the method name — it reports
    // the rootless ARGUMENTS instead. Both findings are real and have different
    // fixes, which is why they are not mutually exclusive. The example moved off
    // `can`, which is registered now; `canApprove` is the same shape, still
    // invented.
    const rules = validateVisibilityPredicates(formStack('current_user.canApprove(object, verb)'))
      .map((f) => f.rule);
    expect(rules).toContain(VISIBILITY_PREDICATE_UNKNOWN_FUNCTION);
    expect(rules).toContain(VISIBILITY_BARE_IDENTIFIER);
    expect(unknownFnFindings(formStack('current_user.canApprove(object, verb)'))[0].message)
      .toContain('`canApprove`');
  });

  it('…and the objectui#4421 predicate itself is NOT refused any more — `can` resolves', () => {
    // The other half of the re-pointing, and the reading that makes it one: the
    // existence arm narrowed by exactly one name. `current_user.can(object, verb)`
    // no longer draws an unknown-function finding, because
    // `@objectstack/formula` registers `can` receiver-only and answers it from
    // `EvalContext.permissions` — publish acceptance and runtime evaluability
    // moved together, which is the whole point of #13594's arm.
    expect(unknownFnFindings(formStack('current_user.can(object, verb)'))).toEqual([]);
    // The bare-identifier finding on the rootless ARGUMENTS is untouched: that
    // rule's verdict is about `object` / `verb`, not about the call.
    expect(validateVisibilityPredicates(formStack('current_user.can(object, verb)')).map((f) => f.rule))
      .toContain(VISIBILITY_BARE_IDENTIFIER);
  });

  it('admits the capability predicate `current_user.hasCapability(name)` — and still refuses an invented sibling', () => {
    // cloud#3036 ruling A: a page predicate asks the question the action gate
    // asks. `@objectstack/formula` registers `hasCapability` receiver-only, so
    // the existence arm — keyed on the environment, never a list of ours —
    // admits it with no edit here.
    // Measured on a PAGE component node, the surface the ruling is about.
    const page = (predicate: string) => ({
      pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: predicate }] }] }],
    });
    expect(validateVisibilityPredicates(page("current_user.hasCapability('manage_users')"))).toEqual([]);
    // The control that makes the empty list a reading: one letter more is an
    // unknown function, refused as an error on the same surface.
    const invented = validateVisibilityPredicates(page("current_user.hasCapabilities('manage_users')"))
      .filter((f) => f.rule === VISIBILITY_PREDICATE_UNKNOWN_FUNCTION);
    expect(invented).toHaveLength(1);
    expect(invented[0].severity).toBe('error');
    expect(invented[0].message).toContain('`hasCapabilities`');
  });

  it('⛔ offers no "did you mean" suggestion, however close the typo (refinement 2)', () => {
    // The ruling ships the engine's own wording and nothing on top of it, so a
    // one-edit typo gets the same treatment as a wholly invented name.
    const findings = unknownFnFindings(formStack('isBlnk(record.x)'));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).not.toMatch(/did you mean/i);
    expect(findings[0].hint).not.toMatch(/did you mean/i);
    // …and the hazard itself, stated as a case: nothing anywhere in the finding
    // proposes `isBlank`.
    expect(findings[0].message).not.toContain('`isBlank`');
    expect(findings[0].hint).not.toContain('`isBlank`');
    // The DISTANT-jump half. It used to be carried by `can(record.x)`, whose
    // nearest catalog entry is `min` — two edits on a three-character name,
    // across an unrelated namespace. `can` is registered now, so that source
    // draws no finding at all and the assertion on it would be vacuous; the
    // hazard is re-pointed onto a name that is still unknown, and the finding is
    // asserted to EXIST before it is asserted to suggest nothing.
    const distant = unknownFnFindings(formStack('cap(record.x)'));
    expect(distant, 'the re-pointed source must still draw a finding, or this pins nothing')
      .toHaveLength(1);
    expect(JSON.stringify(distant)).not.toMatch(/did you mean/i);
    expect(JSON.stringify(distant)).not.toContain('`max`');
  });

  it('the hint says NAME fault, not dialect — the #7073 / #13821 correction, kept', () => {
    // The source is already bare CEL and parses, so the dialect prescription
    // ("write `==` not `===`") is advice that cannot succeed. An author who
    // follows the last sentence they were handed comes back with the same
    // unresolvable name.
    const hint = unknownFnFindings(formStack('totallyBogusFn(1,2)'))[0].hint;
    expect(hint).toContain('NAME fault');
    expect(hint).not.toContain('`===`');
    expect(hint).toContain('CEL_STDLIB_FUNCTIONS');
  });

  it('every carrier the schema declares reaches the rule', () => {
    const section = { views: [{ name: 'f', sections: [{ visibleWhen: 'bogusFn(1)', fields: [] }] }] };
    expect(unknownFnFindings(section).map((f) => f.path)).toEqual(['views[0].sections[0]']);

    const page = { pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: 'bogusFn(1)' }] }] }] };
    expect(unknownFnFindings(page).map((f) => f.path)).toEqual(['pages[0].regions[0].components[0]']);

    // The retired alias is not read at all since 18 (#23543 F4): the parse
    // refuses it before any door runs this rule.
    const alias = { views: [{ name: 'f', sections: [{ visibleOn: 'bogusFn(1)', fields: [] }] }] };
    expect(unknownFnFindings(alias)).toHaveLength(0);
  });

  it('the verdict is layer-agnostic — the environment registers the same names on both', () => {
    // Unlike the bare-identifier and mis-layered rules, nothing here depends on
    // which root the surface binds, so both layers must answer identically.
    expect(unknownFnFindings(formStack('bogusFn(1)'), { layer: 'runtime' })).toHaveLength(1);
    expect(unknownFnFindings(formStack('bogusFn(1)'), { layer: 'metadata' })).toHaveLength(1);
  });

  describe('the boundaries — what this rule must never widen into', () => {
    it.each([
      ["upper('a')", 'a registered function, called correctly'],
      ['upper(1, 2)', 'a registered function, WRONG arguments — `visibility-predicate-type-fault`, not existence'],
      ["split('a,b')", 'a registered receiver-only name called bare — a call-FORM fault'],
      ["record.name.split(',')", 'the same name used correctly'],
      ['record.created.getFullYear() > 2020', 'a registered name absent from CEL_STDLIB_FUNCTIONS'],
      ['type(record.x) == string', 'the legitimate CEL the blind-spot pin protects'],
      ["type == 'grid'", 'a type fault — `visibility-predicate-type-fault`'],
      ["1 + 'a'", 'a type fault — no call in it at all'],
      ["record.tags.all(t, t != '')", 'a comprehension macro'],
      ['has(record.status)', 'the sparse-binding guard idiom'],
      ['size(record.tags) > 0', 'a cel-js built-in'],
      ["record.type in ['lookup', 'master_detail']", 'a membership test'],
    ])('%s produces no unknown-function finding (%s)', (predicate) => {
      expect(unknownFnFindings(formStack(predicate))).toEqual([]);
    });

    it('an unparseable source is the SYNTAX rule, never this one', () => {
      // No type verdict exists for a source the front end refused, and the two
      // ids must not both fire on one predicate.
      expect(validateVisibilityPredicates(formStack('country === "USA"')).map((f) => f.rule))
        .toEqual([VISIBILITY_PREDICATE_SYNTAX]);
    });

    it('an over-budget source is the OVER-BUDGET rule, never this one', () => {
      expect(validateVisibilityPredicates(formStack(OVER_AST_NODES)).map((f) => f.rule))
        .toEqual([VISIBILITY_PREDICATE_OVER_BUDGET]);
    });

    it.each([[undefined], ['   '], ['']])('an absent / blank predicate is not a fault: %s', (predicate) => {
      expect(validateVisibilityPredicates(formStack(predicate))).toEqual([]);
    });
  });

  it('two real defects in one predicate produce two findings, not one silence', () => {
    // The one-finding property this file used to state flatly is restated per
    // RULE PAIR: syntax/over-budget and bare-identifier are still mutually
    // exclusive, but an unknown CALL and a rootless VALUE are different tokens
    // with different fixes, and an author told about only one comes back with
    // the other.
    const rules = validateVisibilityPredicates(formStack('bogusFn(status)')).map((f) => f.rule);
    expect(rules).toEqual([VISIBILITY_PREDICATE_UNKNOWN_FUNCTION, VISIBILITY_BARE_IDENTIFIER]);
  });

  it('registered names are not refused — the catalog-as-oracle hazard, at the gate (refinement 1)', () => {
    // `CEL_STDLIB_FUNCTIONS` advertises 35 names; the environment registers 72.
    // A gate keyed on the catalog would refuse the 37-name gap. The exhaustive
    // 72-name control lives in `@objectstack/formula`'s `unknown-function.test.ts`,
    // where the environment is reachable; this is the wiring half — a sample
    // drawn from the gap, each name measured to resolve today.
    const registeredButUnadvertised = [
      'type', 'map', 'filter', 'split', 'getFullYear', 'json', 'substring', 'indexOf',
      'lowerAscii', 'exists_one', 'hasValue', 'orValue',
    ];
    for (const name of registeredButUnadvertised) {
      expect(CEL_STDLIB_FUNCTIONS, `${name} would make this row vacuous`).not.toContain(name);
      const findings = unknownFnFindings(formStack(`record.x.${name}(record.y)`));
      expect(findings.map((f) => f.message), `${name} was refused as unknown`).toEqual([]);
    }
    // Non-vacuous: the same probe SHAPE refuses a name that really is absent.
    expect(unknownFnFindings(formStack('record.x.notARegisteredName(record.y)'))).toHaveLength(1);
  });
});

describe('visibility-predicate-over-budget (#7217)', () => {
  describe('the acceptance pair', () => {
    it('an over-budget but valid predicate names the SIZE fault and the bound, never the dialect', () => {
      const findings = validateVisibilityPredicates(formStack(OVER_AST_NODES));

      // The whole reported set: one finding, the new id, still gating.
      expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_PREDICATE_OVER_BUDGET]);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].path).toBe('views[0].sections[0].fields[0]');
      expect(findings[0].where).toBe('view "task_form"');

      // ⛔ The headline was FALSE: this IS valid CEL.
      expect(findings[0].message).not.toContain('is not valid CEL');
      expect(findings[0].message).toContain('syntactically valid CEL');
      // The bound is NAMED with the platform's value for it — which is what
      // "shrink it to fit" needs. [#22161] The front end's summary line repeats
      // exactly that, so the one-line verdict quotes it only when the bound
      // cannot be named.
      expect(findings[0].message).toContain('`maxAstNodes` budget (platform limit 256)');
      // The consequence is unchanged: it still falls OPEN on screen.
      expect(findings[0].message).toContain('never evaluates and the element always renders');

      // ⛔ The defect itself: the dialect prescription must not reach this class.
      expect(findings[0].hint).not.toMatch(/bare CEL/);
      expect(findings[0].hint).not.toContain('`===`');
      // [#22161] One remedy line; that it is a SIZE fault is the explanation's.
      expect(findings[0].hint).toMatch(/^Make the predicate smaller/);
      expect(explainRule(VISIBILITY_PREDICATE_OVER_BUDGET)!.paragraphs.join('\n')).toContain(
        'SIZE fault, not a dialect mistake',
      );
      expect(findings[0].hint).toContain("`record.f in ['a', 'b', …]`");
      expect(findings[0].hint.length).toBeLessThanOrEqual(200);
    });

    it('the SAME predicate under budget is clean — paired so it cannot pass vacuously', () => {
      // Delete the rule and the first expectation goes red; loosen the verdict
      // (report everything) and the second does.
      expect(overBudgetFindings(formStack(OVER_AST_NODES))).toHaveLength(1);
      const underBudget = Array.from({ length: 8 }, (_, i) => `record.f${i} == ${i}`).join(' && ');
      expect(validateVisibilityPredicates(formStack(underBudget))).toEqual([]);
    });
  });

  it.each([
    ['maxAstNodes (80-term conjunction)', OVER_AST_NODES, 'maxAstNodes', 256],
    ['maxDepth (60-level nest)', OVER_DEPTH, 'maxDepth', 32],
    ['maxListElements (200-element list)', OVER_LIST, 'maxListElements', 64],
  ])('%s — the bound that was actually exceeded is the one named', (_name, source, limit, value) => {
    // Not one hard-coded bound: the name and its value are read off the front
    // end's structured overrun, so a source that overruns a DIFFERENT axis is
    // sent to shorten that axis and not `maxAstNodes` by default.
    const findings = overBudgetFindings(formStack(source as string));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain(`\`${limit}\` budget (platform limit ${value})`);
    expect(findings[0].hint).toMatch(/^Make the predicate smaller/);
    expect(findings[0].hint.length).toBeLessThanOrEqual(200);
  });

  it('a genuine dialect fault keeps the #6253 id, message and hint verbatim', () => {
    // The flipped pin. The obvious way to get #7217 wrong is to turn EVERY
    // refusal into a size refusal — green on every case above, and a total loss
    // of the wording #6253 shipped.
    const findings = validateVisibilityPredicates(formStack('country === "USA"'));
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_PREDICATE_SYNTAX]);
    expect(findings[0].message).toContain('is not valid CEL');
    expect(findings[0].hint).toContain('`===` is not a CEL operator');
    expect(findings[0].hint).not.toMatch(/SIZE fault/);
  });

  it('a dialect fault with no single-token equivalent keeps the FALLBACK dialect hint', () => {
    // The arm the card names: the fallback hint fires when no NON_CEL_SPELLINGS
    // row matches — which is exactly the arm an over-budget source used to land
    // in. It must still fire for a source that genuinely is not CEL.
    const findings = validateVisibilityPredicates(formStack('record.stage @@ "won"'));
    expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_PREDICATE_SYNTAX]);
    expect(findings[0].hint).toContain('Visibility predicates are bare CEL');
    expect(findings[0].hint).not.toMatch(/SIZE fault/);
  });

  it('still exactly ONE finding — the bare-identifier rule stays out of the way', () => {
    // An over-budget source yields no AST, so there are no identifiers to judge.
    // The exclusivity property #6253/#6128 established survives the split.
    const rootless = Array.from({ length: 80 }, (_, i) => `f${i} == ${i}`).join(' && ');
    expect(validateVisibilityPredicates(formStack(rootless)).map((f) => f.rule))
      .toEqual([VISIBILITY_PREDICATE_OVER_BUDGET]);
  });

  it('does not echo the predicate — one runaway expression cannot flood the console', () => {
    // [#22161] An over-budget predicate is long by definition, and the `path`
    // locates it, so the one-line verdict quotes none of it (it used to quote
    // an elided head).
    const findings = overBudgetFindings(formStack(OVER_AST_NODES));
    expect(findings[0].message).not.toContain(OVER_AST_NODES.slice(0, 20));
    expect(findings[0].message).not.toContain('(predicate:');
  });

  it('a blank predicate is still not a fault of any class', () => {
    // `parseCelToAstWithReason` answers `empty` rather than `parse`; paired with
    // a live case so the assertion can actually fail.
    expect(overBudgetFindings(formStack(OVER_AST_NODES))).toHaveLength(1);
    expect(validateVisibilityPredicates(formStack('   '))).toEqual([]);
    expect(validateVisibilityPredicates(formStack(undefined))).toEqual([]);
  });

  it('speaks the LAYER\'s binding root in its remedy', () => {
    // A `*.metadata-form.ts` author binds `data`, so a `record.`-flavoured example would
    // be a second wrong prescription in a rule whose whole point is that the
    // prescription must be followable.
    const metadata = overBudgetFindings(formStack(OVER_AST_NODES), { layer: 'metadata' });
    expect(metadata).toHaveLength(1);
    expect(metadata[0].hint).toContain("`data.f in ['a', 'b', …]`");
    expect(metadata[0].hint).not.toContain('`record.f in');
  });

  it('reaches page components too — the id is not view-only', () => {
    const stack = {
      pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: OVER_AST_NODES }] }] }],
    };
    const findings = overBudgetFindings(stack);
    expect(findings.map((f) => f.path)).toEqual(['pages[0].regions[0].components[0]']);
    expect(findings[0].where).toBe('page "p"');
  });
});

// ─────────────────────────────────────────────────────────────────────
// #8042 — the emitted prose names the SURFACE, never one authoring route's
// filename.
//
// Since #7815 the metadata layer is reachable at the runtime publish gate
// (`authoring-rules.ts` → `validateVisibilityPredicates(stack)`, no options):
// a form view declaring `data: { provider: 'schema', schemaId }` is judged
// there on its own say-so. That door's audience is a Studio / REST `/meta` /
// MCP author who has no `*.metadata-form.ts` to open, so a message that justified the
// layer by naming that file prescribed correctly and then explained itself
// somewhere the reader cannot go.
//
// Every case below calls with NO options, which IS the gate's call shape.
// Nothing here judges severity, ids or firing conditions — those are pinned
// above and by `runtime-gate.test.ts`, and #8042 changed none of them.
// ─────────────────────────────────────────────────────────────────────
describe('emitted prose names the surface, not a source file (#8042)', () => {
  /** A schema-bound metadata-editing form — the shape the publish gate meets. */
  const publishedForm = (predicate: string) => ({
    views: [{
      name: 'field_editor',
      data: { provider: 'schema', schemaId: 'field' },
      sections: [{ fields: [{ field: 'notes', visibleWhen: predicate }] }],
    }],
  });

  /** Any `*.view.ts` / `*.page.ts` / `*.metadata-form.ts` spelling, in any position. */
  const SOURCE_FILENAME = /[.-](form|view|page)\.ts/;

  it('the mis-layered advisory explains the metadata layer without naming a file', () => {
    const f = validateVisibilityPredicates(publishedForm("record.type == 'grid'"))
      .find((x) => x.rule === VISIBILITY_ROOT_MISLAYERED);
    // Paired first: a silence would satisfy every `not.toContain` below.
    expect(f, 'the advisory must still fire on a `record.`-rooted schema-bound form').toBeDefined();
    expect(f!.message).not.toMatch(SOURCE_FILENAME);
    expect(f!.hint).not.toMatch(SOURCE_FILENAME);
    // The prescription is byte-for-byte what it was: same root, same severity.
    expect(f!.severity).toBe('warning');
    expect(f!.message).toContain('metadata-editing form');
    expect(f!.hint).toBe(
      'Metadata-editing forms bind `data` (the row under edit). Use e.g. '
      + "`data.type == 'grid'` instead of `record.type == 'grid'`.",
    );
  });

  it("the bare-identifier hint still prescribes `data.`, and still names no file", () => {
    const f = bareFindings(publishedForm('status == active'))[0];
    expect(f, 'the refusal must still fire on a bare word in the LEFT position').toBeDefined();
    expect(f.severity).toBe('error');
    expect(f.hint).toContain('`data.status`');
    expect(f.hint).not.toMatch(SOURCE_FILENAME);
  });

  it('the RUNTIME arm is file-free too — the mirror sentence carried the same defect', () => {
    // A view or page published through Studio has no `*.view.ts` either, and
    // this arm explained the forbidden `data.` root by naming `*.metadata-form.ts`. Same
    // class, other direction; fixing only the graded arm would have left half
    // the sentence pointing at a file.
    const f = validateVisibilityPredicates(formStack("data.type == 'grid'"))[0];
    expect(f.rule).toBe(VISIBILITY_ROOT_MISLAYERED);
    expect(f.severity).toBe('warning');
    expect(f.message).not.toMatch(SOURCE_FILENAME);
    expect(f.message).toContain('`data.`');
    // Untouched — the runtime hint was already written surface-first.
    expect(f.hint).toContain("`record.status == 'open'`");
  });

  it('no finding this module emits names a source file — the whole family, both layers', () => {
    // The mechanical pin. One case per rule id per layer, so a future edit that
    // reintroduces a filename in ANY arm goes red here rather than at a
    // tenant's publish door.
    const cases: Array<[string, Record<string, unknown>]> = [
      ['mislayered · runtime', formStack("data.type == 'grid'")],
      ['mislayered · metadata', publishedForm("record.type == 'grid'")],
      ['bare-identifier · runtime', formStack("status == 'active'")],
      ['bare-identifier · metadata', publishedForm("status == 'active'")],
      ['syntax · runtime', formStack('country === "USA"')],
      ['syntax · metadata', publishedForm('country === "USA"')],
      ['over-budget · runtime', formStack(OVER_AST_NODES)],
      ['over-budget · metadata', publishedForm(OVER_AST_NODES)],
      ['unknown-function · runtime', formStack('totallyBogusFn(1,2)')],
      ['unknown-function · metadata', publishedForm('totallyBogusFn(1,2)')],
    ];
    for (const [name, stack] of cases) {
      const findings = validateVisibilityPredicates(stack);
      // Non-vacuous: every row must actually produce the finding it is named for.
      expect(findings.length, `${name} produced nothing — the case has gone blind`).toBeGreaterThan(0);
      for (const f of findings) {
        expect(f.message, `${name} message`).not.toMatch(SOURCE_FILENAME);
        expect(f.hint, `${name} hint`).not.toMatch(SOURCE_FILENAME);
      }
    }
  });

  it('the file-aware caller reads the SAME prose — this changed strings, not a code path', () => {
    // `MISLAYER_BY_LAYER` is keyed by LAYER, not by how the layer was decided,
    // so a caller passing `opts.layer = 'metadata'` (the file-aware caller,
    // linting a real `*.metadata-form.ts`) reads exactly what the published-through-
    // Studio author reads. Pinned because the tempting shape of this fix — fork
    // the wording by caller and give the file-aware one its filename back — is
    // two messages for one condition, which #5240 rules out.
    const viaOption = validateVisibilityPredicates(formStack("record.type == 'grid'"), { layer: 'metadata' })
      .find((x) => x.rule === VISIBILITY_ROOT_MISLAYERED);
    const viaDerivation = validateVisibilityPredicates(publishedForm("record.type == 'grid'"))
      .find((x) => x.rule === VISIBILITY_ROOT_MISLAYERED);
    expect(viaOption, 'the file-aware path must still reach the metadata arm').toBeDefined();
    expect(viaDerivation).toBeDefined();
    expect(viaOption!.message).toBe(viaDerivation!.message);
    expect(viaOption!.hint).toBe(viaDerivation!.hint);
  });

  it('the file-aware CALLER contract keeps its filename — this was not a find-and-replace', () => {
    // The discrimination that IS the card. What was wrong is prose addressed to
    // an AUTHOR who may hold no file; `opts.layer` is addressed to a CALLER that
    // is linting one, where `*.metadata-form.ts` is both accurate and the useful word. A
    // blanket strip would have deleted that too, and would pass every assertion
    // above — this is the one that notices.
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'validate-visibility-predicates.ts'),
      'utf8',
    );
    expect(source).toContain('a file-aware caller linting a `*.metadata-form.ts` does');
    expect(source).toContain('when linting a `*.metadata-form.ts` metadata-editing form');
  });
});

// ─────────────────────────────────────────────────────────────────────
// `visibility-predicate-has-argument` — #25281 (ruling 6351260886, letter A).
//
// `has(status)` and `has(record.items[0])` published clean through this gate
// and faulted `has() invalid argument` on every evaluation, so the console drew
// the guarded element for every user. The CEL definition admits one form,
// `has(e.f)`; the refusal is a fact about the source, decided before any type
// is known — the property #13594's arm was admitted on — and the arm reads
// nothing else about types.
// ─────────────────────────────────────────────────────────────────────

/** Only the `has()` argument findings (#25281). */
function hasArgFindings(stack: Record<string, unknown>, opts?: { layer: 'runtime' | 'metadata' }) {
  return validateVisibilityPredicates(stack, opts).filter((f) => f.rule === VISIBILITY_PREDICATE_HAS_ARGUMENT);
}

/** The engine's own verdict: does `celEngine.compile` refuse `source` as `has() invalid argument`? */
function engineRefusesHasArgument(source: string): boolean {
  const compiled = celEngine.compile(source);
  return !compiled.ok && compiled.error.message.split('\n')[0].trim() === 'has() invalid argument';
}

describe('visibility-predicate-has-argument (#25281)', () => {
  describe('the acceptance pair', () => {
    it.each([
      ['has(status)', 'a bare name', '`status`'],
      ['has(record.items[0])', 'an index as the last step', '`record.items[0]`'],
    ])('%s (%s) is an ERROR — the one finding, quoting the engine', (predicate, _shape, subject) => {
      const findings = validateVisibilityPredicates(formStack(predicate));
      // The WHOLE set: the #16118 mask keeps the bare-identifier rule off the
      // argument occurrence, so this rule's finding is the only one.
      expect(findings.map((f) => f.rule)).toEqual([VISIBILITY_PREDICATE_HAS_ARGUMENT]);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].path).toBe('views[0].sections[0].fields[0]');
      expect(findings[0].message).toContain(subject);
      expect(findings[0].message).toContain('has() invalid argument');
      // Non-vacuous: the engine really refuses what the finding reports.
      expect(engineRefusesHasArgument(predicate)).toBe(true);
    });

    it('the control: `has(record.status)` is clean, and the engine compiles it', () => {
      expect(validateVisibilityPredicates(formStack('has(record.status)'))).toEqual([]);
      expect(celEngine.compile('has(record.status)').ok).toBe(true);
    });
  });

  // The arm walks the canonical AST (mechanism (b) of the ruling); these pins
  // are what make that the ENGINE's verdict and not a second one. Every shape
  // in the first table is refused by `compile`, and by the arm; every one in
  // the second compiles, and the arm accepts it.
  describe('the engine is the oracle — pinned in both directions', () => {
    const REFUSED = [
      'has(status)',
      'has(record)',
      'has(record.items[0])',
      "has(record['k'])",
      'has(record.items[0][1])',
      'has(record.items[size(record.items) - 1])',
      'has(record.?a)',
      'has(record.a.?b)',
      'has(1)',
      "has('x')",
      'has(true)',
      'has(null)',
      'has(record.x.size())',
      'has(upper(record.x))',
      'has(-record.a)',
      'has(!record.a)',
      'has(record.a == 1)',
      'has(record.a + 1)',
      'has(record.a ? record.b : record.c)',
      'has(record.x) || has(y)',
      'record.items.exists(i, has(i))',
      'has (status)',
    ];
    const ACCEPTED = [
      'has(record.a)',
      'has(record.a.b.c.d)',
      'has((record.a))',
      'has(record.items[0].x)',
      "has(record['a'].b)",
      'has(record.a.b[0].c)',
      'has(dyn(record).a)',
      'has(record.a.?b.c)',
      'record.items.exists(i, has(i.x))',
      "has(record.a) && record.a != ''",
    ];

    it.each(REFUSED)('%s — refused by `compile`, and by this arm', (predicate) => {
      expect(engineRefusesHasArgument(predicate), 'the engine refuses it').toBe(true);
      expect(hasArgFindings(formStack(predicate))).toHaveLength(1);
    });

    it.each(ACCEPTED)('%s — compiles, and this arm accepts it', (predicate) => {
      expect(celEngine.compile(predicate).ok, 'the engine compiles it').toBe(true);
      expect(hasArgFindings(formStack(predicate))).toEqual([]);
    });
  });

  describe('the prescription names the spelling the definition admits', () => {
    it('a bare name: the field on the root this layer binds', () => {
      expect(hasArgFindings(formStack('has(status)'))[0].hint)
        .toBe("`has()` tests a field on a namespace: write `has(record.status)` or `'status' in record`");
    });

    it('a bare ROOT: a field of it, never `record.record`', () => {
      const hint = hasArgFindings(formStack('has(record)'))[0].hint;
      expect(hint).toContain("`has(record.<field>)` or `'<field>' in record`");
      expect(hint).not.toContain('record.record');
      expect(hasArgFindings(formStack('has(current_user)'))[0].hint).toContain('`has(current_user.<field>)`');
    });

    it('a CEL type name is not a root: `has(type)` is told `has(record.type)`', () => {
      expect(hasArgFindings(formStack('has(type)'))[0].hint).toContain('`has(record.type)`');
    });

    it('an index as the last step: `size(e) > i`, or `in` for a string key', () => {
      expect(hasArgFindings(formStack('has(record.items[0])'))[0].hint).toContain('`size(record.items) > 0`');
      expect(hasArgFindings(formStack("has(record['k'])"))[0].hint).toContain("`'k' in record`");
    });

    it('an optional selection: the plain selection', () => {
      expect(hasArgFindings(formStack('has(record.?a)'))[0].hint).toContain('`has(record.a)`');
    });

    it('anything else: the one form, with the layer root', () => {
      expect(hasArgFindings(formStack('has(upper(record.x))'))[0].hint).toContain('`has(record.<field>)`');
    });

    it('repeats no null-guard advice (`validate-null-guards` owns it), and every line is one line of ≤ 200', () => {
      for (const predicate of ['has(status)', 'has(record)', 'has(record.items[0])', "has(record['k'])", 'has(record.?a)', 'has(1)']) {
        const [finding] = hasArgFindings(formStack(predicate));
        expect(finding.hint, predicate).not.toContain('!= null');
        expect(finding.hint, predicate).not.toContain('\n');
        expect(finding.hint.length, finding.hint).toBeLessThanOrEqual(200);
      }
    });
  });

  describe('the #16118 mask stays load-bearing', () => {
    it('`has(status) && status == ...` keeps its bare-identifier finding on the unwrapped occurrence, beside this one', () => {
      const findings = validateVisibilityPredicates(formStack("has(status) && status == 'qualified'"));
      expect(findings.map((f) => f.rule).sort()).toEqual([VISIBILITY_BARE_IDENTIFIER, VISIBILITY_PREDICATE_HAS_ARGUMENT].sort());
      expect(findings.find((f) => f.rule === VISIBILITY_BARE_IDENTIFIER)!.message).toContain('`status`');
    });

    it('one finding per predicate, for the first refused call', () => {
      const findings = hasArgFindings(formStack('has(owner) && has(record.items[0])'));
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('`owner`');
    });
  });

  describe('the boundaries — what is not a `has()` fault', () => {
    it.each([
      ["type == 'grid'", 'a CEL type name compared — `visibility-predicate-type-fault`, not this'],
      ['type(record.x) == string', 'legitimate CEL over the same names'],
      ['upper(1, 2)', 'a registered function called wrongly'],
      ["1 + 'a'", 'a type fault — `visibility-predicate-type-fault`, not this'],
      ["record.note == 'has(x)'", 'a `has(` inside a string literal'],
      ['record.tags.has(x)', 'a member call named `has`, not the macro'],
      ['has()', 'no argument — the engine refuses it under another message'],
      ['has(record.a, record.b)', 'two arguments — likewise'],
    ])('%s draws no `has()` finding (%s)', (predicate) => {
      expect(hasArgFindings(formStack(predicate))).toEqual([]);
    });
  });

  describe('every carrier the schema declares', () => {
    it('a form SECTION predicate', () => {
      const stack = { views: [{ name: 'f', sections: [{ visibleWhen: 'has(status)', fields: [] }] }] };
      expect(hasArgFindings(stack).map((f) => f.path)).toEqual(['views[0].sections[0]']);
    });

    it('a PAGE COMPONENT predicate', () => {
      const stack = {
        pages: [{ name: 'p', regions: [{ components: [{ type: 'element:text', visibleWhen: 'has(record.items[0])' }] }] }],
      };
      const findings = hasArgFindings(stack);
      expect(findings.map((f) => f.path)).toEqual(['pages[0].regions[0].components[0]']);
      expect(findings[0].where).toBe('page "p"');
    });

    it('resolves a `{ dialect, source }` envelope the same as a bare string', () => {
      expect(hasArgFindings(formStack({ dialect: 'cel', source: 'has(status)' }))).toHaveLength(1);
    });

    it('reaches a `forms[]` item', () => {
      const stack = {
        views: [{ object: 'showcase_task', list: { type: 'grid' } }],
        forms: [{ name: 'showcase_task.edit', object: 'showcase_task', sections: [{ fields: [{ field: 'n', visibleWhen: 'has(status)' }] }] }],
      };
      expect(hasArgFindings(stack).map((f) => f.path)).toEqual(['forms[0].sections[0].fields[0]']);
    });
  });
});

// #47957 — the console reads a metadata-editing form with its own small reader,
// which knows no function, no index and no `'x' in path`. What each remedy names
// is run through that reader in `metadata-admin/predicate.test.ts` (app-shell).
describe('on a metadata-editing form each remedy is one that form can read (#47957)', () => {
  const schemaForm = (visibleWhen: string) => ({
    views: [{ name: 'f', data: { provider: 'schema', schemaId: 'object' }, sections: [{ fields: [{ field: 'n', visibleWhen }] }] }],
  });
  const only = (visibleWhen: string) => {
    const findings = validateVisibilityPredicates(schemaForm(visibleWhen));
    expect(findings, visibleWhen).toHaveLength(1);
    return findings[0];
  };

  it.each([
    ['has(status)', 'This form does not read `has()`: write `data.status != null`'],
    ['has(type)', 'This form does not read `has()`: write `data.type != null`'],
    ['has(data)', 'This form does not read `has()`: write `data.<field> != null`'],
    ['has(page)', 'This form does not read `has()`: write `data.<field> != null`'],
    ['has(current_user)', 'This form does not read `has()`: write `current_user.<field> != null`'],
    ["has(data.config['kind'])", 'This form does not read `has()`: write `data.config.kind != null`'],
    ['has(data.?status)', 'This form does not read `has()`: write `data.status != null`'],
  ])('%s', (predicate, hint) => {
    expect(only(predicate)).toMatchObject({ severity: 'error', rule: VISIBILITY_PREDICATE_HAS_ARGUMENT, hint });
  });

  it.each(['has(data.fields[0])', "has(data['a b'])", 'has(data.fields[0].?name)', 'has(upper(data.x))', 'has(1)'])(
    '%s names no path, so the remedy shows the form only', (predicate) => {
      const { rule, hint } = only(predicate);
      expect(rule).toBe(VISIBILITY_PREDICATE_HAS_ARGUMENT);
      expect(hint).toBe(
        'This form reads neither `has()` nor another call, and no index: test a field by its name, e.g. `data.<field> != null`',
      );
    },
  );

  it('the other remedies of the family name no function, no `record.` and no formula field', () => {
    for (const [predicate, rule] of [
      ['bogusFn(data.x)', VISIBILITY_PREDICATE_UNKNOWN_FUNCTION],
      ["data.type === 'grid'", VISIBILITY_PREDICATE_SYNTAX],
      ["data.a == 'x' and data.b == 'y'", VISIBILITY_PREDICATE_SYNTAX],
      ['data.type <', VISIBILITY_PREDICATE_SYNTAX],
      [OVER_AST_NODES, VISIBILITY_PREDICATE_OVER_BUDGET],
    ] as const) {
      const finding = validateVisibilityPredicates(schemaForm(predicate)).find((f) => f.rule === rule);
      expect(finding, `${rule} on ${predicate.slice(0, 40)}`).toBeDefined();
      expect(finding!.severity).toBe('error');
      expect(finding!.hint).toContain('data.');
      expect(finding!.hint).not.toMatch(/record\.|CEL_STDLIB_FUNCTIONS|formula/);
      expect(finding!.hint.length, finding!.hint).toBeLessThanOrEqual(200);
    }
  });
});

describe('[#22161] one-line verdicts — the rule ids this file shortened', () => {
  it('every verdict the cases above fired for those ids is one line of at most 200 characters', () => {
    // The coverage control first: each shortened id fired at least once, so
    // the shape assertion below cannot pass over an empty record.
    expect([...new Set(firedShortened.map((f) => f.rule))].sort()).toEqual([...SHORTENED_RULE_IDS].sort());
    for (const f of firedShortened) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [VISIBILITY_ROOT_MISLAYERED]: ['ADR-0089', '`*.metadata-form.ts`', '`page.VAR`'],
    [VISIBILITY_PREDICATE_OVER_BUDGET]: ['falls OPEN', 'settled behaviour', 'SIZE fault', '`maxListElements` is 64'],
    [VISIBILITY_PREDICATE_SYNTAX]: ['falls OPEN', 'settled behaviour', 'ADR-0032', '`===`'],
    [VISIBILITY_PREDICATE_UNKNOWN_FUNCTION]: ['`throwOnError: true`', 'falls CLOSED', '`console.warn`', 'CEL_STDLIB_FUNCTIONS'],
    [VISIBILITY_PREDICATE_HAS_ARGUMENT]: ['`has(e.f)`', 'falls OPEN', '`size(record.items) > 0`', '`has(record.items[0].name)`'],
    [VISIBILITY_BARE_IDENTIFIER]: ['never flattened', 'falls OPEN', 'predicate-rhs-path-shaped'],
  };

  it('covers exactly the shortened ids', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...SHORTENED_RULE_IDS].sort());
  });

  it.each([...SHORTENED_RULE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 14: the `fix:` line of the three error ids this slice took.
// Each names its remedy in one line; the other-language spellings CEL does not
// parse, why re-spelling cannot fix an unregistered name, and which namespaces
// each surface binds are the explanations'. The unknown-function line still
// says NAME fault and still offers no suggestion (the cases above pin both).
describe('[#22161] one-line fixes — syntax, unknown function, bare identifier', () => {
  const FIX_IDS: readonly string[] = [
    VISIBILITY_PREDICATE_SYNTAX,
    VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
    VISIBILITY_BARE_IDENTIFIER,
  ];

  it('every `fix:` line the cases above fired for the three ids is one line of at most 200 characters', () => {
    const converted = firedShortened.filter((f) => FIX_IDS.includes(f.rule));
    // Coverage control: every arm fired — the syntax line with and without a
    // recognised spelling, the unknown function, and the bare identifier both
    // bare and through an unbound namespace, on both layers.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...FIX_IDS].sort());
    expect(converted.some((f) => f.hint.includes('is not a CEL operator'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Visibility predicates are bare CEL'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Root the path at a namespace'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Write `record.'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Write `data.'))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  const MOVED_FROM_FIX: Record<string, readonly string[]> = {
    [VISIBILITY_PREDICATE_SYNTAX]: ['`==` (not `===`)', '`&&` (not `and`)', '`!` (not `not`)'],
    [VISIBILITY_PREDICATE_UNKNOWN_FUNCTION]: ['re-spelling the predicate will not fix it', '`introspectScope`'],
    [VISIBILITY_BARE_IDENTIFIER]: ['`record` and `current_user`', '`page.VAR`', '`data` on a metadata-editing form'],
  };

  it.each([...FIX_IDS])('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const text = explainRule(rule)!.paragraphs.join('\n');
    for (const fact of MOVED_FROM_FIX[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});
