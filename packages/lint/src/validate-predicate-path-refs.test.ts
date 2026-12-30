// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Tests for the #7010 predicate PATH-resolution gate, and for #7659's sibling
 * rule about the SHAPE of a `==` / `!=` right-hand side.
 *
 * The load-bearing block is `#6254 corpus` at the bottom. Everything above it is
 * unit coverage over a hand-built schema; that block runs the rule over the
 * metadata forms this repo actually SHIPS (`METADATA_FORM_REGISTRY`), which is
 * both the corpus count the widening discipline requires before an `error`-level
 * gate may land, and the reverse verification — restoring #6254's pre-fix
 * `object.metadata-form.ts` spellings must turn the count from 0 to the number of
 * `data.type`-rooted predicates that form ships today (17; #6254 itself
 * measured 16, and #11410 added the second `deleteBehavior` declaration).
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';

import {
  validatePredicatePathRefs as validatePredicatePathRefsUnrecorded,
  PREDICATE_PATH_UNRESOLVED,
  PREDICATE_PATH_UNROOTED,
  PREDICATE_RHS_PATH_SHAPED,
} from './validate-predicate-path-refs.js';
import { AUTHORING_RULES } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
// The published barrel is loaded HERE, at module top, and not by a dynamic
// import inside the case that reads the id off it. That import loads the whole
// `@objectstack/lint` index graph, and inside a case the load is charged to
// vitest's per-case budget (5000ms by default), so the case's verdict would
// turn on how loaded the machine is. At module top the same load is charged to
// the COLLECT phase, where no per-case budget applies. The case loses nothing:
// it asserts an id's value and identity only. `lazy-deps.test.ts` is the one
// file here that keeps its barrel load inside a case, because that load is its
// subject. Same reasoning as the core precedent
// `packages/core/src/service-resolution-discriminator.contract.test.ts`.
import * as barrel from './index.js';

// ── A miniature target schema, so the traversal is pinned against a shape the
// test fully controls rather than against whatever `FieldSchema` happens to
// declare this month.
const RowSchema = z.object({
  name: z.string(),
  type: z.string(),
  maxLength: z.number().optional(),
});

const DemoSchema = z.object({
  name: z.string(),
  type: z.string().optional(),
  enable: z.object({ search: z.boolean().optional() }).optional(),
  rows: z.array(RowSchema).optional(),
  entries: z.record(z.string(), RowSchema).optional(),
  bag: z.record(z.string(), z.unknown()).optional(),
  tags: z.array(z.string()).optional(),
});

// [#22161] Each finding of the three ids is one verdict sentence; the reasoning
// it used to carry is the id's `os explain` entry. Every call below records
// what it fired, and the last cases in this file hold each recorded verdict to
// one line of at most 200 characters — so the pin covers every firing variant
// this suite exercises (the shipped-corpus block included), not a chosen few.
// Run the whole file: those cases read what the cases above fired.
const PREDICATE_IDS: readonly string[] = [PREDICATE_PATH_UNRESOLVED, PREDICATE_PATH_UNROOTED, PREDICATE_RHS_PATH_SHAPED];
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validatePredicatePathRefs: typeof validatePredicatePathRefsUnrecorded = (...args) => {
  const findings = validatePredicatePathRefsUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/** The `os explain` text of `rule`, one string. */
const explanationOf = (rule: string): string => explainRule(rule)?.paragraphs.join('\n') ?? '';

const resolveSchema = (schemaId: string) => (schemaId === 'demo' ? DemoSchema : undefined);
const run = (stack: Record<string, unknown>) => validatePredicatePathRefs(stack, { resolveSchema });

/** A `defineMetadataForm`-shaped view: the bare FormView with a schema data source. */
const form = (sections: unknown[], schemaId = 'demo') => ({
  views: [{ name: 'demo_form', data: { provider: 'schema', schemaId }, sections }],
});

describe('validatePredicatePathRefs — resolvable paths', () => {
  it('is clean when every `data.` path resolves', () => {
    expect(
      run(form([
        {
          label: 'Basics',
          visibleWhen: "data.type == 'formula'",
          fields: [
            { field: 'name', visibleWhen: "data.type != 'code'" },
            { field: 'x', visibleWhen: 'data.enable.search' },
          ],
        },
      ])),
    ).toEqual([]);
  });

  it('rebinds `data` to the ROW inside a repeater sub-field list (#6254)', () => {
    // `data.maxLength` is NOT a key of DemoSchema; it IS a key of RowSchema.
    // Judging the sub-field against the parent scope would report it.
    expect(
      run(form([
        {
          label: 'Rows',
          fields: [
            {
              field: 'rows',
              type: 'repeater',
              fields: [{ field: 'maxLength', visibleWhen: "data.type == 'text'" }],
            },
          ],
        },
      ])),
    ).toEqual([]);
  });

  it('treats a record map KEY as accepted and resolves the rest against the value schema', () => {
    expect(run(form([{ fields: [{ field: 'x', visibleWhen: "data.entries.anything.type == 't'" }] }])))
      .toEqual([]);
  });

  it('stops at a scope that declares no key set', () => {
    expect(run(form([{ fields: [{ field: 'x', visibleWhen: 'data.bag.whatever.deep == 1' }] }])))
      .toEqual([]);
  });

  it('does not judge a comprehension-macro variable as a dropped root', () => {
    // `type` is a DemoSchema key, so a naive bare-identifier scan would report
    // the loop variable if it were spelled `type`.
    expect(run(form([{ fields: [{ field: 'x', visibleWhen: "data.tags.all(type, type != '')" }] }])))
      .toEqual([]);
  });
});

describe('validatePredicatePathRefs — `predicate-path-unresolved`', () => {
  it('names the unresolvable path and gates', () => {
    const findings = run(form([{ fields: [{ field: 'x', visibleWhen: "data.tpye == 'formula'" }] }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(PREDICATE_PATH_UNRESOLVED);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('`data.tpye`');
    expect(findings[0].path).toBe('views[0].sections[0].fields[0].visibleWhen');
    // The suggestion is what makes this self-correcting for an AI author.
    expect(findings[0].hint).toContain("'type'");
  });

  it('names the unresolvable SEGMENT of a nested path, not just its head', () => {
    const findings = run(form([{ visibleWhen: 'data.enable.serach', fields: [] }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(PREDICATE_PATH_UNRESOLVED);
    expect(findings[0].message).toContain('`data.enable.serach`');
    expect(findings[0].message).toContain('not a key of `data.enable`');
  });

  it('reports a bad path inside a repeater row against the ROW schema', () => {
    const findings = run(form([
      {
        fields: [
          {
            field: 'rows',
            type: 'repeater',
            fields: [{ field: 'maxLength', visibleWhen: 'data.enable.search' }],
          },
        ],
      },
    ]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(PREDICATE_PATH_UNRESOLVED);
    expect(findings[0].message).toContain('`data.enable`');
    expect(findings[0].path).toBe('views[0].sections[0].fields[0].fields[0].visibleWhen');
  });
});

describe('validatePredicatePathRefs — `predicate-path-unrooted`', () => {
  it('reports a bare identifier that IS a schema key (#6254 shape)', () => {
    const findings = run(form([{ fields: [{ field: 'x', visibleWhen: "type == 'formula'" }] }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(PREDICATE_PATH_UNROOTED);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('`type`');
    expect(findings[0].hint).toContain('`data.type`');
  });

  it('catches the exact pre-#6254 spelling `type in [...]`', () => {
    const findings = run(form([
      { fields: [{ field: 'x', visibleWhen: "type in ['text','textarea','email']" }] },
    ]));
    expect(findings.map((f) => f.rule)).toEqual([PREDICATE_PATH_UNROOTED]);
  });

  it('says nothing about a bare identifier the schema does not declare', () => {
    // That is `visibility-bare-identifier`'s (#6128) verdict to give, and one
    // broken predicate must not produce two findings from two rules that
    // disagree about the reason.
    expect(run(form([{ fields: [{ field: 'x', visibleWhen: "nonsense == 'a'" }] }]))).toEqual([]);
  });
});

describe('validatePredicatePathRefs — deliberate boundaries', () => {
  it('gives no verdict on a predicate the canonical front end refuses', () => {
    // `visibility-predicate-syntax` (#6253) owns this source.
    expect(run(form([{ fields: [{ field: 'x', visibleWhen: "type === 'formula'" }] }]))).toEqual([]);
  });

  it('skips a form bound to an ObjectQL object rather than a schema', () => {
    const stack = {
      views: [
        {
          name: 'contact',
          data: { provider: 'object', objectName: 'contact' },
          sections: [{ fields: [{ field: 'x', visibleWhen: "data.tpye == 'a'" }] }],
        },
      ],
    };
    expect(run(stack)).toEqual([]);
  });

  it('skips a `schemaId` no schema resolves', () => {
    expect(run(form([{ fields: [{ field: 'x', visibleWhen: "data.tpye == 'a'" }] }], 'unknown_kind')))
      .toEqual([]);
  });

  it('does not descend a sub-field list whose row schema cannot be resolved', () => {
    expect(
      run(form([
        {
          fields: [
            { field: 'not_a_key', fields: [{ field: 'y', visibleWhen: "data.whatever == 'a'" }] },
          ],
        },
      ])),
    ).toEqual([]);
  });

  it('survives a resolver that throws', () => {
    const stack = form([{ fields: [{ field: 'x', visibleWhen: "data.tpye == 'a'" }] }]);
    expect(
      validatePredicatePathRefs(stack, {
        resolveSchema: () => {
          throw new Error('registry offline');
        },
      }),
    ).toEqual([]);
  });
});

describe('validatePredicatePathRefs — traversal reach', () => {
  it('reaches the entry\'s own rung; a container\'s retired `form` and `formViews` slots are none (#6381 ladder, ADR-0159 D7)', () => {
    const bad = { fields: [{ field: 'x', visibleWhen: "data.tpye == 'a'" }] };
    const schemaBound = { data: { provider: 'schema', schemaId: 'demo' }, sections: [bad] };
    const findings = validatePredicatePathRefs(
      {
        views: [
          // The retired slots: refused by the parse at their own keys, and no
          // rung of the walk.
          { name: 'demo', form: schemaBound, formViews: { edit: schemaBound } },
          // The one rung left: the entry itself, a schema-bound form view.
          { name: 'demo_form', ...schemaBound },
        ],
      },
      { resolveSchema },
    );
    expect(findings.map((f) => f.path)).toEqual([
      'views[1].sections[0].fields[0].visibleWhen',
    ]);
  });

  it('judges no `forms[]` item: a form item binds an object by `object`, never a schema', () => {
    // A form item declares no `data` (the spec refuses the key by name), so it
    // names no schema a `data.` path could be resolved against. Paired with the
    // same section on a schema-bound form view, which is judged.
    const bad = { fields: [{ field: 'x', visibleWhen: "data.tpye == 'a'" }] };
    const findings = validatePredicatePathRefs(
      {
        forms: [{ name: 'demo.intake', object: 'demo', sections: [bad] }],
        views: [{ name: 'demo_form', data: { provider: 'schema', schemaId: 'demo' }, sections: [bad] }],
      },
      { resolveSchema },
    );
    expect(findings.map((f) => f.path)).toEqual(['views[0].sections[0].fields[0].visibleWhen']);
  });

  it('does not read the retired `visibleOn` key; the same value under `visibleWhen` is judged (#23543 F4)', () => {
    // The spec refuses the key by name before any door runs this rule.
    expect(run(form([{ fields: [{ field: 'x', visibleOn: "data.tpye == 'a'" }] }]))).toEqual([]);
    const findings = run(form([{ fields: [{ field: 'x', visibleWhen: "data.tpye == 'a'" }] }]));
    expect(findings.map((f) => f.rule)).toEqual([PREDICATE_PATH_UNRESOLVED]);
  });

  it('walks a name-keyed `views` map and reports its map path', () => {
    const findings = validatePredicatePathRefs(
      {
        views: {
          demo_form: {
            data: { provider: 'schema', schemaId: 'demo' },
            sections: [{ fields: [{ field: 'x', visibleWhen: "data.tpye == 'a'" }] }],
          },
        },
      },
      { resolveSchema },
    );
    expect(findings.map((f) => f.path)).toEqual([
      'views.demo_form.sections[0].fields[0].visibleWhen',
    ]);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// #7659 — the RIGHT-hand side of `==` / `!=`
// ────────────────────────────────────────────────────────────────────────────
//
// A different question from everything above, and the reason it needed its own
// rule rather than a widening of #7214: `data.a == data.b` RESOLVES on both
// sides, so both rules above are silent on it by construction. The first two
// tests pin that pair — the silence, and a control proving the walk that went
// silent can still see.
describe('validatePredicatePathRefs — path-shaped right-hand side (#7659)', () => {
  const rhs = (source: string) =>
    run(form([{ label: 'S', fields: [{ field: 'name', visibleWhen: source }] }]));

  it('reports a path on the RIGHT of `==` — the case #7214 is silent on', () => {
    // Both sides resolve against DemoSchema (`name`, `type`), so neither
    // resolution limb has anything to say. Asserted as an EQUALITY on the rule
    // set rather than a `toContain`: if a resolution limb ever started firing
    // here, this card's premise would be gone and the test must say so.
    const findings = rhs('data.name == data.type');
    expect(findings.map((f) => f.rule)).toEqual([PREDICATE_RHS_PATH_SHAPED]);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('views[0].sections[0].fields[0].visibleWhen');
    expect(findings[0].message).toContain('`data.type`');
    expect(findings[0].message).toMatch(/literal string "data\.type"/);
    expect(findings[0].hint).toMatch(/quote it/);
  });

  it('proves that silence is #7214 unable to SEE this, not a walk that reports nothing', () => {
    // Same predicate, one segment misspelled: the resolution limb must wake up.
    // Without this, the assertion above could be measuring a dead walk.
    expect(rhs('data.name == data.tpye').map((f) => f.rule).sort())
      .toEqual([PREDICATE_PATH_UNRESOLVED, PREDICATE_RHS_PATH_SHAPED]);
  });

  it('reports `!=` the same way', () => {
    const findings = rhs('data.name != data.type');
    expect(findings.map((f) => f.rule)).toEqual([PREDICATE_RHS_PATH_SHAPED]);
    expect(findings[0].message).toContain('`!=`');
  });

  it('reports a path on the right even when the LITERAL is on the left', () => {
    // Sides swapped: the renderer resolves the left and parses the right, so
    // this is the same defect and the fix is to swap them back.
    expect(rhs("'grid' == data.type").map((f) => f.rule)).toEqual([PREDICATE_RHS_PATH_SHAPED]);
  });

  it('reports a BARE unquoted word, at `warning` — it works today by accident', () => {
    // `... == active` compares against the literal string "active", which is
    // very likely what the author meant; objectui#4049's ruling preserved that
    // deliberately. Reported, because it is outside the declared subset and dies
    // when CEL lands; not gated, because refusing a `view` write over metadata
    // that renders correctly is a false build error.
    const findings = rhs('data.name == active');
    expect(findings.map((f) => f.rule)).toEqual([PREDICATE_RHS_PATH_SHAPED]);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].message).toContain('`active`');
  });

  it('reports every comparison in a compound predicate', () => {
    const findings = rhs("data.name == data.type && data.type == 'formula' || data.name != data.type");
    expect(findings.map((f) => f.rule)).toEqual([
      PREDICATE_RHS_PATH_SHAPED,
      PREDICATE_RHS_PATH_SHAPED,
    ]);
  });

  // ── Negative controls. Each is either a spelling the rule's own hint
  // recommends, or a literal form `parseLiteral` returns from BEFORE its
  // path-shaped tail — so the renderer is silent on it too.
  it.each([
    ['a quoted literal RHS', "data.type == 'formula'"],
    ['a double-quoted literal RHS', 'data.type == "formula"'],
    ['a numeric RHS', 'data.name == 3'],
    ['a negative numeric RHS', 'data.name != -3'],
    ['a boolean RHS', 'data.enable.search == true'],
    ['a boolean RHS, negated', 'data.enable.search != false'],
    ['a null RHS', 'data.type == null'],
    // The restructuring the hint recommends — PATH on the left, literal on the
    // right. If the message tells authors to write this, writing it must not be
    // reported, or the rule sends them in a circle.
    ['the sanctioned restructuring (path LEFT, literal right)', "data.type != 'formula'"],
    ['a bare truthy check with no comparison at all', 'data.enable.search'],
    ['an `in` membership test (objectui#4266, deliberately not folded in)', "data.type in ['a','b']"],
    // Reachable through `parseLiteral`'s tail in the renderer, but NOT
    // path-shaped under the shared grammar — the consumer stays silent on both.
    ['an indexed RHS', 'data.type == data.rows[0]'],
    ['a call-result RHS', 'data.type == size(data.tags)'],
  ])('is silent on %s', (_label, source) => {
    expect(rhs(source)).toEqual([]);
  });

  it('leaves a comprehension macro BODY alone, and still walks its receiver', () => {
    // The interim evaluator supports no macros at all, so a comparison inside
    // one is not a statement about this subset. The receiver is still walked —
    // the second case carries a real finding in the same predicate.
    expect(rhs('data.tags.all(t, t == data.type)')).toEqual([]);
    expect(rhs('data.name == data.type && data.tags.all(t, t == data.type)').map((f) => f.rule))
      .toEqual([PREDICATE_RHS_PATH_SHAPED]);
  });

  it('gives no verdict on a source the canonical front end refuses', () => {
    // `$` is in the shared grammar and NOT in CEL's identifier syntax, so this
    // never parses. One broken predicate, one finding — and that one is
    // `visibility-predicate-syntax`'s (#6253), from the sibling file.
    expect(rhs('data.name == $b')).toEqual([]);
  });

  it('emits the id the published barrel exports', () => {
    expect(barrel.PREDICATE_RHS_PATH_SHAPED).toBe('predicate-rhs-path-shaped');
    expect(rhs('data.name == data.type')[0].rule).toBe(barrel.PREDICATE_RHS_PATH_SHAPED);
  });
});

describe('validatePredicatePathRefs — one position, one prescription (#7696)', () => {
  const rhs = (source: string) =>
    run(form([{ label: 'S', fields: [{ field: 'name', visibleWhen: source }] }]));

  it('does not ALSO call a right-hand bare word a dropped root', () => {
    // `type` is a declared key of DemoSchema, so before #7696 this drew
    // `predicate-path-unrooted` at `error` ("write `data.type`") on top of the
    // right-hand `warning` ("write `'type'`") — two findings, opposite fixes,
    // and the blocking one asking for a spelling this same rule refuses.
    const findings = rhs('data.name == type');
    expect(findings.map((f) => f.rule)).toEqual([PREDICATE_RHS_PATH_SHAPED]);
    expect(findings[0].severity).toBe('warning');
  });

  it('proves that silence is the stand-down, not a walk that stopped seeing keys', () => {
    // Same schema key, LEFT of the comparison: the unrooted limb must still
    // fire, or the assertion above is measuring a dead limb.
    expect(rhs("type == 'formula'").map((f) => f.rule)).toEqual([PREDICATE_PATH_UNROOTED]);
    // And in a right-hand slot it stays reported whenever it ALSO occurs
    // somewhere that is not one.
    expect(rhs('data.name == type && type').map((f) => f.rule).sort())
      .toEqual([PREDICATE_PATH_UNROOTED, PREDICATE_RHS_PATH_SHAPED]);
  });

  it('stands down for `!=` as well, and not for a dotted chain', () => {
    expect(rhs('data.name != type').map((f) => f.rule)).toEqual([PREDICATE_RHS_PATH_SHAPED]);
    // A dotted chain is the `error` arm and was never part of the contradiction.
    expect(rhs('data.name == data.type')[0].severity).toBe('error');
  });

  it('never suppresses inside a comprehension-macro body, where nothing replaces it', () => {
    // `equalitySites` skips macro bodies, so an `==` in there produces no
    // right-hand finding. Suppressing the unrooted verdict there would be a
    // silence rather than a reconciliation.
    expect(rhs('data.tags.all(t, t == type)').map((f) => f.rule)).toEqual([PREDICATE_PATH_UNROOTED]);
  });

  it('names both readings and refuses to prescribe the in-place rooting', () => {
    const f = rhs('data.name == type')[0];
    expect(f.hint).toMatch(/quote it: `== 'type'`/);
    expect(f.hint).toMatch(/data\.type == 'yes'/);
    expect(f.hint).toMatch(/Do NOT simply add the root in place/);
    // The bar: BOTH spellings the message recommends must be clean…
    expect(rhs("data.type == 'yes'")).toEqual([]);
    expect(rhs("data.name == 'type'")).toEqual([]);
    // …and the spelling it warns AGAINST must be reported, or the warning is
    // noise. This is the exact edit the old `error` used to demand.
    expect(rhs('data.name == data.type').map((x) => x.severity)).toEqual(['error']);
  });

  it('the LEFT-side spelling it recommends is judged on its own merits, not circular', () => {
    // If the word names no field at all, moving it left is answered by #7214 —
    // "`active` is not a key" — which is a NEW statement about a different
    // mistake, not the old ring-around. The right-hand rule has nothing further
    // to say once the token is out of the literal slot.
    expect(rhs("data.active == 'yes'").map((x) => x.rule)).toEqual([PREDICATE_PATH_UNRESOLVED]);
  });

  it('judges the right-hand position on a form whose schemaId resolves to nothing', () => {
    // The two resolution limbs need an oracle and correctly go quiet; the
    // right-hand limb never did. Walking past the whole site made the
    // stand-down above a silence on this shape, so the site is now walked with
    // no scope instead of skipped.
    const unknown = (source: string) =>
      run(form([{ label: 'S', fields: [{ field: 'name', visibleWhen: source }] }], 'no_such_type'));
    expect(unknown('data.a == data.b').map((f) => f.rule)).toEqual([PREDICATE_RHS_PATH_SHAPED]);
    expect(unknown('data.a == active').map((f) => f.severity)).toEqual(['warning']);
    // The resolution limbs stay silent there — no oracle, no verdict.
    expect(unknown("data.tpye == 'x'")).toEqual([]);
    // Control: the same predicate against a schema that DOES resolve reports.
    expect(rhs("data.tpye == 'x'").map((f) => f.rule)).toEqual([PREDICATE_PATH_UNRESOLVED]);
  });
});

describe('registry wiring', () => {
  it('is registered in AUTHORING_RULES as a gating rule on all three commands', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validatePredicatePathRefs');
    expect(entry, '#7010 rule missing from AUTHORING_RULES').toBeDefined();
    expect(entry!.tier).toBe('gating');
    expect([...entry!.commands].sort()).toEqual(['build', 'lint', 'validate']);
    // #7220 — the family moved to the runtime publish gate TOGETHER, so this
    // rule is no longer CLI-only and carries no `surfaceReason`. It is wired
    // here because its siblings are: the solo wiring this rule's own PR
    // implemented was reverted, and `authoring-rule-wiring.test.ts` now pins the
    // family property (all of the surface's ids, or none) rather than trusting a
    // prose reason to keep the halves in step. #24491 — the family declares
    // `page` too (ruling B on #23388); this rule walks `stack.views` only, so a
    // page write draws nothing from it, and the declaration keeps the family on
    // one type set. #28663 — and `app`, for the same reason: the family's
    // sibling judges a nav entry's `visible`, this rule judges nothing there.
    // [ADR-0159 D9] — and `form` in place of `view`: the sibling judges a form
    // item's predicates, this rule judges no form item, and a view holds lists
    // only, so neither has anything to judge on a view write.
    expect([...entry!.surfaces]).toEqual(['cli', 'runtime-publish']);
    expect([...entry!.runtimeTypes!]).toEqual(['form', 'page', 'app']);
    expect(entry!.surfaceReason).toBeUndefined();
  });
});

// ────────────────────────────────────────────────────────────────────────────
// #6254 corpus — the shipped metadata forms
// ────────────────────────────────────────────────────────────────────────────
//
// `METADATA_FORM_REGISTRY` is the whole population of `data.`-rooted predicates
// this repo ships (17 forms; 48 predicates, all `visibleWhen`). Every entry is a
// `defineMetadataForm` output, i.e. exactly the bare FormView shape `formViewSites`
// walks as its `self` rung — so the corpus is fed through the rule's PRODUCTION
// entry point, not through a parallel walker written for the test.
//
// This is the count the widening discipline requires before an `error`-level
// gate may land. Measured on `origin/main@55da611e5`: **0**. A non-zero count
// here would have been a STOP.
describe('#7010 corpus — shipped METADATA_FORM_REGISTRY', () => {
  const shippedStack = { views: Object.values(METADATA_FORM_REGISTRY) };

  it('every shipped metadata form resolves a schema (the oracle is not vacuously absent)', () => {
    // Without this the corpus assertion below could read 0 because no form
    // resolved a schema at all — a green gate over nothing, the #4984 signature.
    const unresolved = Object.keys(METADATA_FORM_REGISTRY)
      .filter((type) => !getMetadataTypeSchema(type));
    expect(unresolved).toEqual([]);
  });

  it('reaches every shipped predicate (the walk is not vacuously empty)', () => {
    // The anti-vacuity guard from the other end, and the reason it is written
    // this way. The obvious version — "resolve every form against an empty
    // schema, expect a finding per predicate" — is WRONG here and was measured
    // wrong: an empty schema also fails to resolve the `fields` repeater, so the
    // walk stops before the 17 sub-field predicates and the count comes out
    // BELOW the corpus while looking like proof of reach.
    //
    // So keep the real schemas (descent works exactly as in production) and
    // corrupt the PREDICATES instead: every source becomes a path no schema can
    // declare. Each predicate the walk reaches must then report exactly once,
    // which makes the assertion an equality on the corpus size rather than a
    // floor that any subset satisfies.
    const corrupted = structuredClone(shippedStack) as { views: unknown[] };
    let predicates = 0;
    const corrupt = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const child of node) corrupt(child);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const rec = node as Record<string, unknown>;
      for (const key of ['visibleWhen']) {
        const value = rec[key];
        if (typeof value === 'string') {
          rec[key] = 'data.__no_such_key__';
          predicates++;
        } else if (value && typeof value === 'object'
          && typeof (value as Record<string, unknown>).source === 'string') {
          (value as Record<string, unknown>).source = 'data.__no_such_key__';
          predicates++;
        }
      }
      for (const value of Object.values(rec)) corrupt(value);
    };
    corrupt(corrupted.views);
    // The count tracks the CORPUS, not an issue: 49 after #13216 added
    // a `page` section to `view.metadata-form.ts` — the surface block for the new `page`
    // view type, gated by `visibleWhen: "data.type == 'page'"` exactly as every
    // other surface block is — so the walk has one more predicate to reach.
    // It was 51 after objectui#6140 (maintainer ruling 2026-08-25, Option A)
    // declared `rows` on the multiline editor types, adding one
    // `data.type in […]`-gated row to the field form AND one to the object
    // form's fields repeater — two more predicates for the walk to reach.
    // It is 53 today, and for the same shape: the maintainer ruling 2026-09-02
    // (option A on the field-level `valueDomain`) put a `valueDomain` row in
    // both authoring forms, each gated `data.type in ['text']` — the applicable
    // type set, mirrored from the schema's own `VALUE_DOMAIN_FIELD_TYPES`.
    // Measured rather than inferred from the delta: the corpus was enumerated
    // on this tree and on the merge base, and differenced by
    // `<form>::<field>::<source>` rather than by array index (inserting a row
    // shifts every later sibling's index, which is churn, not corpus change).
    // Exactly two entries were added — `field :: valueDomain` and
    // `object :: valueDomain`, both `data.type in ['text']` — and NONE was
    // removed. Earlier measurements stay what they were: history, not the census.
    // It is 52 today, and this one is a REMOVAL: #17063 retired the
    // `type: 'page'` list-view mount under ADR-0049 enforce-or-remove, and
    // `view.metadata-form.ts`'s `page` section — the single `pageName` input gated
    // `data.type == 'page'` — went with the key it configured. A form input for
    // an unwritable key is the false-compliant UI half of a retirement, so the
    // census falls by exactly one.
    // It is 53 today, and this one is an ADDITION: #19085 gave
    // `field.relatedListFilter` the form row its declaration always implied —
    // the served schema declared the key while no form offered it, so an
    // author's only door was the Source tab's free-text JSON. The row is gated
    // `data.type in ['lookup','master_detail']`, mirroring the key's own
    // contract text ("meaningful on a child's `master_detail`/`lookup` field")
    // and the `reference` row beside it in the same form; `FieldSchema` accepts
    // the key on every type, so that gate is a meaningfulness gate, not a parse
    // gate — the same shape as the `valueDomain` entry above.
    // Measured rather than inferred from the delta: the corpus was enumerated
    // on this tree and on the merge base `eeaa882459`, and differenced by
    // `<form>::<field>::<source>`. Exactly one entry was added —
    // `field :: relatedListFilter :: data.type in ['lookup','master_detail']`
    // — and NONE was removed. The same card's second row, `object.validations`,
    // carries no predicate at all, so it does not enter this census.
    // It is 72 today, and this one is an ADDITION of NINETEEN: #19331 gave the
    // 45 declared-but-unoffered object-rooted live scalar keys a form row each,
    // and nineteen of those rows carry a MEANINGFULNESS gate — the schema
    // accepts each key whatever the sibling value is, but only some field
    // types, page kinds or action operations ever read it, and offering a knob
    // the runtime does not deliver is what Prime Directive #10 forbids. Fifteen
    // are `field.metadata-form.ts` rows mirrored from the same key's row in the object
    // designer's quick-add grid, so the two surfaces cannot disagree about when
    // a knob applies; the other four are `page :: source`, `action :: openIn`,
    // `action :: newTabUrl` and `action :: undoable`.
    // Measured rather than inferred from the delta: the shipped `*.metadata-form.ts`
    // corpus was differenced against the merge base `5ce3705052` by
    // `<form>::<field>::<source>`. Exactly nineteen entries were added and NONE
    // was removed — `field :: ackPlaintextMasking | allowCreate |
    // autonumberFormat | descriptionField | dimensions | displayField |
    // inlineAmountField | inlineTitle | language | lookupPageSize | maxSize |
    // referenceVia | relatedListTitle | returnType | step`, plus
    // `page :: source`, `action :: openIn`, `action :: newTabUrl` and
    // `action :: undoable`. The other twenty-six rows that card landed carry no
    // predicate at all, so they do not enter this census.
    // It is 73 today, an ADDITION of ONE: #20161 gated `report :: chart` on
    // `data.type != 'joined'` — a joined report draws no chart and its schema
    // refuses one, so the form offers the control only where it draws. The same
    // card REMOVED the joined-block `chart` repeater column, which carried no
    // predicate, so it leaves this census untouched.
    // It is 81 today, an ADDITION of EIGHT: #19332 (flight G1b) gave sixteen
    // live structured field and action keys a form row each, and eight of those
    // rows carry a meaningfulness gate — the key is read only for some field
    // types or action shapes. Measured, not inferred: the shipped corpus was
    // differenced against the merge base `789b2ae54` by
    // `<form>::<field>::<source>`, 73 → 81, eight added and NONE removed —
    // `field :: accept | currencyConfig | dependsOn | lookupColumns |
    // lookupFilters | relatedListColumns`, plus `action :: patch` and
    // `action :: bodyExtra`. The other eight rows carry no predicate.
    // It is 82 today, an ADDITION of ONE: #19332 (flight G2b) gave four live
    // structured keys a form row each, and one of them carries a meaningfulness
    // gate — the field form's `inlineColumns` repeater, read only on a
    // `master_detail` field, like its `inlineTitle` / `inlineAmountField`
    // siblings. Measured, not inferred: the shipped corpus was differenced
    // against the merge base `e956924e` by `<form>::<field>::<source>`,
    // 81 → 82, `field :: inlineColumns :: data.type == 'master_detail'` added
    // and NONE removed. The other three rows and all their sub-rows carry no
    // predicate.
    // It is 83 today, an ADDITION of ONE: the field form's `useGrouping` row,
    // offered once the key was enforced, carries `scale`'s gate — the key is a
    // display hint for `number` fields only. Measured, not inferred: the
    // shipped `*.metadata-form.ts` corpus differenced against the merge base
    // `d78a0bda07` adds exactly `field :: useGrouping :: data.type == 'number'`
    // and removes none.
    // It is 85 today, an ADDITION of TWO: #21863 offered the action form's
    // `outcomeMessages` and `onSuccess` rows, each gated on the two action types
    // whose parse accepts the key. Measured, not inferred: the shipped
    // `*.metadata-form.ts` corpus differenced against the merge base `607463d736` by
    // `<form>::<field>::<source>`, 83 → 85, adds exactly
    // `action :: outcomeMessages` and `action :: onSuccess`, both
    // `data.type == 'api' || data.type == 'script'`, and removes none. The two
    // `onSuccess` sub-rows carry no predicate.
    // It is 87 today, an ADDITION of TWO: #22227 offered the field form's
    // `dueLike` and `settledWhen` rows, the deadline semantic. These two are
    // PARSE gates, not meaningfulness gates: `FieldSchema` refuses both keys off
    // `date` / `datetime`, and `settledWhen` without `dueLike: true`. Measured,
    // not inferred: the shipped `*.metadata-form.ts` corpus differenced against the
    // merge base `dee7692f0b` by `<form>::<field>::<source>`, 85 → 87, adds
    // exactly `field :: dueLike :: data.type in ['date','datetime']` and
    // `field :: settledWhen :: data.type in ['date','datetime'] && data.dueLike
    // == true`, and removes none. Neither reaches the literal-comparison census
    // below: one is an `in`-list gate, and the other compares against the bare
    // `true`, which is not a quoted literal.
    // It is 88 today, an ADDITION of ONE: #22870 offered the field form's
    // `mailAssociation` row, a PARSE gate like the deadline pair (`FieldSchema`
    // refuses the key off `email`). Measured, not inferred: the shipped
    // `*.metadata-form.ts` corpus differenced against the merge base `018b077fb` by
    // `<form>::<field>::<source>`, 87 → 88, adds exactly
    // `field :: mailAssociation :: data.type == 'email'` and removes none. It
    // does reach the literal-comparison census below.
    // It is 89 today, an ADDITION of ONE: #23735 offered the field form's
    // `referenceDeletedWhen` composite row, gated like `referenceVia` on
    // `data.type == 'text'`. It reaches the literal-comparison census below.
    // It is 88 today, a REMOVAL of ONE: #24735 dropped the object form's
    // `object :: expression :: data.type == 'formula'` gate. `FieldSchema`
    // accepts `expression` on every type and the engine computes and stores it
    // on a non-formula field, so the formula-only row hid a live key; the row
    // is now shown for every type, as the field form's own row already was.
    // It is 89 today, an ADDITION of ONE: #26548 offered the report form's
    // "Period & export" section, gated like the container `chart` row on
    // `data.type != 'joined'` (`ReportSchema` refuses `dateRange` and
    // `exportOptions` on a joined report). It reaches the literal-comparison
    // census below.
    // It is 90 today, an ADDITION of ONE: #28255 offered the field form's
    // `percentDisplay` row once the console's percent face reads it, gated on
    // `data.type == 'percent'`. It reaches the literal-comparison census below.
    // It is 91 today, an ADDITION of ONE: #29462 offered the field form's
    // `referenceNameVisible` row, gated on `data.type in ['lookup','user']`. It
    // is an in-list, so it does not reach the literal-comparison census below.
    // It is 93 today, an ADDITION of TWO: #35096 and #34823 offered the action
    // form's `texts` and `refusals` rows, each gated like `body` on
    // `data.type == 'script'`. They reach the literal-comparison census below.
    // It is 95 today, an ADDITION of TWO: #35315 offered `transferBehavior` on
    // the field form and on the object form's field rows, each gated on
    // `data.type in ['lookup','master_detail']`. In-lists, so they do not reach
    // the literal-comparison census below.
    // It is 96 today, an ADDITION of ONE: #35926 offered the field form's
    // `inlineEdit` select, gated on `data.type in ['lookup','master_detail']`. It
    // is an in-list, so it does not reach the literal-comparison census below.
    // It is 98 today, an ADDITION of TWO: the hook form's `refusals` and `texts`
    // rows are each gated on the test `HookSchema` refuses both keys by,
    // `data.body.language == 'js' || data.body == null && data.handler != null
    // && data.handler != ''`. They reach the literal-comparison census below.
    // It is 99 today, an ADDITION of ONE: #40564 draws the tool form's `effect`
    // row only under a flow binding, `data.binding.type == 'flow'`. It reaches
    // the literal-comparison census below.
    // It is 100 today, an ADDITION of ONE: #40960 offers the action form's
    // `outcomeSeverity` row under the `outcomeMessages` row's own gate,
    // `data.type == 'api' || data.type == 'script'`. It reaches the
    // literal-comparison census below.
    // It is 97 today, a REMOVAL of THREE: #41414 retired the field's inline
    // grid keys, so the field form drops its `inlineEdit` (in-list gate),
    // `inlineColumns` and `inlineAmountField` rows (both
    // `data.type == 'master_detail'`); their successors sit on the object
    // form's `fieldGroups` sub-rows, which carry no predicate.
    // It is 95 today, a REMOVAL of TWO: #41414 (19.1) retired the field's
    // layout titles, so the field form drops its `relatedListTitle` row
    // (`data.type in ['lookup','master_detail']`) and its `inlineTitle` row
    // (`data.type == 'master_detail'`); the titles are the parent's
    // `relatedLists` entry `label` and the placing group's `label`.
    // It is 94 today, a REMOVAL of ONE: #41415 (19.1) retired the field's
    // `relatedListColumns`, so the field form drops its row
    // (`data.type in ['lookup','master_detail']`); the columns are the
    // parent's `relatedLists` entry `columns` and the placing group's
    // `tableColumns`, whose rows carry no predicate.
    // It is 95 today, an ADDITION of ONE: #41535 shows the agent form's older
    // single `writeBack.field` row only while it holds a value
    // (`data.field != null`), beside the new `writeBack.fields` rows.
    // It is 102 today, an ADDITION of SEVEN: #44830 declares the job form, whose
    // schedule rows are each shown for their own kind (`data.type == 'cron'`
    // twice, `'interval'` and `'once'`). They reach the literal-comparison
    // census below. Its `pull`, `body` and `handler` rows are shown by whether
    // the job runs code; each compares with `null` only.
    // It is 103 today: `requiredParts` added the field form row gated on `data.type == 'address'`.
    // It is 122 today, an ADDITION of NINETEEN: #44830 declares the connector
    // form. Sixteen `auth` rows are each shown for the sign-in that takes them;
    // `providerConfig`, `auth` and `actions` compare `provider` with `null`.
    // It is 125 today, an ADDITION of THREE: #45707 gives the view form's nested
    // rows. `data.object` and `data.items` are each shown for the source that
    // reads them, `kanban.summary.field` for the four totals that need a field.
    // It is 126 today, an ADDITION of ONE: #45528 offered the field form's
    // `nullLabel` row, gated on the five types that take it. It is an in-list,
    // so it does not reach the literal-comparison census below.
    // It is 127 today, an ADDITION of ONE: #42877 offered the action form's
    // `params` sub-row `checkAsCaller`, on a param that carries a record id. An
    // in-list and two comparisons with `null`, so it does not reach the
    // literal-comparison census below.
    // It is 128 today, an ADDITION of ONE: #46774 offered the report form's
    // `hideSubtotals` row, shown for `data.type == 'summary'`. It reaches the
    // literal-comparison census below.
    // It is 130 today, an ADDITION of TWO: #47174 declares the sharing rule
    // form, whose recipient rows `expandAs` and `withinRecordCompany` are each
    // shown for the recipient type that takes them. They reach the
    // literal-comparison census below.
    expect(predicates, 'the shipped metadata forms carry no predicates at all').toBe(130);

    const findings = validatePredicatePathRefs(corrupted);
    expect(findings).toHaveLength(predicates);
    expect(new Set(findings.map((f) => f.rule))).toEqual(new Set([PREDICATE_PATH_UNRESOLVED]));
  });

  it('reports NOTHING over the shipped forms (corpus count = 0)', () => {
    const findings = validatePredicatePathRefs(shippedStack);
    expect(
      findings.map((f) => `${f.rule} @ ${f.path}: ${f.message}`),
      'a shipped metadata form now carries a predicate path its schema does not declare',
    ).toEqual([]);
  });

  // #7659's own corpus measurement, on the same population and through the same
  // production entry point. The rule above is asserted at zero for its two ids;
  // this one asserts zero for the third at BOTH severities, which is what a new
  // `error` finding costs before it may land. Measured on `origin/main@5823d59`:
  // 0 and 0. A non-zero `error` count would have been a STOP.
  it('reports NOTHING on the RHS rule over the shipped forms, at either severity', () => {
    const rhsFindings = validatePredicatePathRefs(shippedStack)
      .filter((f) => f.rule === PREDICATE_RHS_PATH_SHAPED);
    expect(rhsFindings.filter((f) => f.severity === 'error').map((f) => f.path)).toEqual([]);
    expect(rhsFindings.filter((f) => f.severity === 'warning').map((f) => f.path)).toEqual([]);
  });

  it('sees the shipped corpus (reverse verification for the RHS rule)', () => {
    // The anti-vacuity direction, and the reason it is written against the
    // SHIPPED predicates rather than a fixture: rewriting each real
    // `== 'literal'` comparison into `== data.__rhs__` turns it into exactly the
    // defect, so the assertion is an EQUALITY on the number of rewritten
    // comparisons rather than a floor any subset would satisfy. Zero here would
    // mean the measurement above was a green gate over nothing (#4984).
    //
    // The rewrite is anchored on the OPERATOR, not on "any quoted string": a
    // literal inside `data.type in ['a','b']` belongs to `in`, whose array parse
    // is objectui#4266 and deliberately not this rule's, so rewriting those too
    // would have inflated the expected count past what this rule answers for.
    const corrupted = structuredClone(shippedStack) as { views: unknown[] };
    let comparisons = 0;
    const rewrite = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const child of node) rewrite(child);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const rec = node as Record<string, unknown>;
      for (const key of ['visibleWhen']) {
        const value = rec[key];
        const source = typeof value === 'string' ? value
          : value && typeof value === 'object'
              && typeof (value as Record<string, unknown>).source === 'string'
            ? ((value as Record<string, unknown>).source as string)
            : undefined;
        if (source === undefined) continue;
        const swapped = source.replace(/(==|!=)(\s*)'[^']*'/g, (_m, op, gap) => {
          comparisons++;
          return `${op}${gap}data.__rhs__`;
        });
        if (swapped === source) continue;
        if (typeof value === 'string') rec[key] = swapped;
        else (value as Record<string, unknown>).source = swapped;
      }
      for (const value of Object.values(rec)) rewrite(value);
    };
    rewrite(corrupted.views);
    // The count tracks the CORPUS, not an issue: 41 today because #11949
    // respelled the field form's `minLength` row from a 3-way
    // `data.type == '…'` chain to one `data.type in […]` list while aligning
    // it to the ten bounded-string types — 3 fewer `==` literal comparisons,
    // and `in`-list literals are deliberately not this rule's (see the anchor
    // note above) — exactly the #11566 (PR #11989) respell of the sibling
    // `maxLength` row, which took the measurement from 47 to 44. Earlier
    // measurements stay what they were — history, not the census. It was 42
    // when #13216's `page` section in `view.metadata-form.ts` carried a
    // `data.type == 'page'` gate; it is 41 today because #17063 retired that
    // section with the `type: 'page'` mount it configured (ADR-0049
    // enforce-or-remove), taking that one `==` literal comparison with it. The
    // seven sibling surface blocks that share its shape are untouched.
    // It is 52 today: eleven of #19331's nineteen new predicates compare
    // against a single-quoted literal (`data.type == 'password'`,
    // `== 'autonumber'`, `== 'vector'`, two `== 'master_detail'`, `== 'code'`,
    // `== 'url'`, `== 'text'`, `== 'formula'`, `== 'slider'`,
    // `data.operation == 'update'`). The other eight do not reach this rule:
    // seven are `in`-list gates, whose literals belong to `in` and are
    // deliberately outside this rule (see the anchor note above), and
    // `action :: newTabUrl` compares against the bare `true`, which is not a
    // quoted literal and is not rewritten.
    // It is 53 today: #20161's `report :: chart` gate is `data.type != 'joined'`,
    // a `!=` against a single-quoted literal.
    // It is 56 today: three of #19332 G1b's eight new predicates compare
    // against a single-quoted literal (`field :: currencyConfig` on
    // `data.type == 'currency'`, `action :: patch` on
    // `data.operation == 'update'`, `action :: bodyExtra` on
    // `data.type == 'api'`); the other five are `in`-list gates.
    // It is 57 today: #19332 G2b's one new predicate, `field :: inlineColumns`
    // on `data.type == 'master_detail'`, compares against a single-quoted
    // literal.
    // It is 58 today: the field form's `useGrouping` row is gated on
    // `data.type == 'number'`, a single-quoted literal comparison.
    // It is 62 today: #21863's two new predicates each hold two single-quoted
    // literal comparisons, `data.type == 'api'` and `data.type == 'script'`,
    // on `action :: outcomeMessages` and on `action :: onSuccess`.
    // It is 64 today: #22727's `field :: currencyConfig` gate also opens for a
    // currency formula, `data.type == 'formula' && data.returnType == 'currency'`,
    // two more single-quoted literal comparisons.
    // It is 65 today: #22870's `field :: mailAssociation` row is gated on
    // `data.type == 'email'`, a single-quoted literal comparison.
    // It is 66 today: #23735's `field :: referenceDeletedWhen` row is gated on
    // `data.type == 'text'`, a single-quoted literal comparison.
    // It is 65 today: #24735 removed the object form's `expression` gate,
    // `data.type == 'formula'`, one single-quoted literal comparison.
    // It is 63 today: #25800 opened the action form's `onSuccess` row to
    // `flow`, the third type its parse accepts, and respelled the gate
    // `data.type in ['api','script','flow']` — an `in`-list, outside this rule,
    // so its two `==` literal comparisons left the census.
    // It is 64 today: #26548's report "Period & export" section is gated on
    // `data.type != 'joined'`, a single-quoted literal comparison.
    // It is 65 today: #28255's `field :: percentDisplay` row is gated on
    // `data.type == 'percent'`, a single-quoted literal comparison.
    // It is 63 today: #29415 opened both `deleteBehavior` gates (field form and
    // object form) to `user` and respelled them `data.type in ['lookup','user']`,
    // an `in`-list outside this rule, so two `==` literal comparisons left the
    // census.
    // It is 65 today: #35047's `field :: percentDisplay` gate also opens for a
    // percent formula, `data.type == 'formula' && data.returnType == 'percent'`,
    // two more single-quoted literal comparisons.
    // It is 67 today: #35096's `action :: texts` and #34823's
    // `action :: refusals` rows are each gated on `data.type == 'script'`, two
    // single-quoted literal comparisons.
    // It is 71 today: the hook form's `hook :: refusals` and `hook :: texts`
    // gates each carry two single-quoted literal comparisons, `== 'js'` and
    // `!= ''` (the two `null` comparisons are not single-quoted literals).
    // It is 72 today: #40564's `tool :: effect` gate, `data.binding.type ==
    // 'flow'`, one single-quoted literal comparison.
    // It is 74 today: #40960's `action :: outcomeSeverity` gate,
    // `data.type == 'api' || data.type == 'script'`, two single-quoted literal
    // comparisons.
    // It is 72 today: #41414 removed the field form's `inlineColumns` and
    // `inlineAmountField` rows, each gated on `data.type == 'master_detail'`.
    // It is 71 today: #41414 (19.1) removed the field form's `inlineTitle` row,
    // gated on `data.type == 'master_detail'` (the `relatedListTitle` row's
    // `in` gate was never counted here).
    // It is 75 today: the job form's four schedule rows (#44830).
    // It is 76 today: the field form's `requiredParts` row is gated on
    // `data.type == 'address'`, a single-quoted literal comparison.
    // It is 97 today: the connector form's sixteen `auth` rows (#44830).
    // It is 103 today: the view form's `data.object`, `data.items` and
    // `kanban.summary.field` rows carry one, one and four (#45707).
    // It is 104 today: the report form's `hideSubtotals` row (#46774).
    // It is 106 today: the sharing rule form's two recipient rows (#47174).
    expect(comparisons, 'no shipped predicate carries an `==`/`!=` literal comparison').toBe(106);

    const rhsFindings = validatePredicatePathRefs(corrupted)
      .filter((f) => f.rule === PREDICATE_RHS_PATH_SHAPED);
    expect(rhsFindings).toHaveLength(comparisons);
    expect(new Set(rhsFindings.map((f) => f.severity))).toEqual(new Set(['error']));
  });

  it('catches the pre-#6254 bare spellings when they are restored (reverse verification)', () => {
    // The reverse direction is RED-on-restore: #6254 rewrote 16 predicates in
    // `object.metadata-form.ts` from `type ...` to `data.type ...`. Restoring the bare
    // spelling on a deep copy of the shipped `object` form must produce one
    // `predicate-path-unrooted` finding per `data.type`-rooted predicate the
    // form ships — the class the issue measured, and the class this rule exists
    // to have caught before it shipped.
    //
    // The count tracks the CORPUS, not the issue: it was 17 after
    // #11410 split `deleteBehavior` into two declarations with disjoint
    // `visibleWhen` (`lookup` / `master_detail`), so a `master_detail` author is
    // no longer offered a `set_null` the schema refuses. It is 18 today:
    // objectui#6140 added a `rows` row to the object form's fields repeater,
    // gated by `data.type in ['textarea','markdown','html','richtext']` — one
    // more `data.type`-rooted predicate for the debare walk to restore. It is 19
    // today: the maintainer ruling 2026-09-02 (option A on the field-level
    // `valueDomain`) added a `valueDomain` row to the same repeater, gated
    // `data.type in ['text']`. That row is the ONLY object-form predicate this
    // tree adds over its merge base — the two corpora were enumerated and
    // differenced by `<form>::<field>::<source>`, and the object-form half of
    // the two-entry delta is exactly it. #6254's own measurement was 16 and
    // stays 16 — that number is history, this one is a census. It is 18 today:
    // #24735 removed the `expression` row's `data.type == 'formula'` gate, so
    // that row is shown for every field type.
    const objectForm = structuredClone(METADATA_FORM_REGISTRY.object) as Record<string, unknown>;
    let restored = 0;
    const debare = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const child of node) debare(child);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const rec = node as Record<string, unknown>;
      // `defineMetadataForm` PARSES, so a shipped predicate is the post-parse
      // `{ dialect, source }` envelope, not the raw string the source file spells.
      const predicate = rec.visibleWhen;
      const source = typeof predicate === 'string' ? predicate
        : predicate && typeof predicate === 'object'
            && typeof (predicate as Record<string, unknown>).source === 'string'
          ? ((predicate as Record<string, unknown>).source as string)
          : undefined;
      if (source && /^data\.type\b/.test(source)) {
        const bare = source.replace(/\bdata\.type\b/g, 'type');
        if (typeof predicate === 'string') rec.visibleWhen = bare;
        else (predicate as Record<string, unknown>).source = bare;
        restored++;
      }
      for (const value of Object.values(rec)) debare(value);
    };
    debare(objectForm);
    expect(
      restored,
      "the object form's `data.type`-rooted predicates are no longer where this test looks",
      // 19 since #35315: the field rows' `transferBehavior` select joined.
    ).toBe(19);

    const findings = validatePredicatePathRefs({ views: [objectForm] });
    expect(findings).toHaveLength(19);
    expect(new Set(findings.map((f) => f.rule))).toEqual(new Set([PREDICATE_PATH_UNROOTED]));
    expect(findings[0].message).toContain('`type`');
  });
});

describe('[#22161] one-line verdicts — the three predicate ids', () => {
  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    // The coverage control first: each id fired at least once, so the shape
    // assertion below cannot pass over an empty record.
    expect([...new Set(fired.map((f) => f.rule))].sort()).toEqual([...PREDICATE_IDS].sort());
    for (const f of fired) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('the two resolution verdicts end with one consequence clause', () => {
    const [unresolved] = run(form([{ fields: [{ field: 'x', visibleWhen: "data.tpye == 'formula'" }] }]));
    const [unrooted] = run(form([{ fields: [{ field: 'x', visibleWhen: "type == 'formula'" }] }]));
    expect(unresolved.message).toBe(
      'predicate references `data.tpye`, but `tpye` is not a key of `data`, so the predicate never ' +
        'evaluates and the console fails open: the element always renders',
    );
    expect(unrooted.message).toBe(
      'predicate names `type` bare, but it is a key of the edited schema with its `data.` root dropped, ' +
        'so the predicate never evaluates and the console fails open: the element always renders',
    );
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [PREDICATE_PATH_UNRESOLVED]: ['fails OPEN', 'pixel-identical', '`getMetadataTypeSchema(schemaId)`', 'record map', '`visibility-predicate-syntax`'],
    [PREDICATE_PATH_UNROOTED]: ['never flattens', 'fails OPEN', '`visibility-bare-identifier`', 'overload', 'comprehension-macro'],
    [PREDICATE_RHS_PATH_SHAPED]: ['literal parser', 'hides the element on every row', '`path == \'literal\'`', 'real CEL evaluator', 'stand down'],
  };

  it('covers exactly the three ids', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...PREDICATE_IDS].sort());
  });

  it.each([...PREDICATE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    expect(explainRule(rule), `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanationOf(rule);
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 12: the `fix:` line. Each arm names its remedy in one line;
// that every reference resolves against the edited schema, the implicit-row
// note and the subset's reasoning are each id's `os explain` entry.
describe('[#22161] one-line fixes — the three predicate ids', () => {
  it('every `fix:` line the cases above fired is one line of at most 200 characters', () => {
    // Coverage control: each id fired, the unresolved id on both arms and the
    // right-hand id on its dotted (error) and bare-word (warning) arms.
    expect([...new Set(fired.map((f) => f.rule))].sort()).toEqual([...PREDICATE_IDS].sort());
    const unresolved = fired.filter((f) => f.rule === PREDICATE_PATH_UNRESOLVED).map((f) => f.hint);
    expect(unresolved.some((h) => h.startsWith('Did you mean'))).toBe(true);
    expect(unresolved.some((h) => h.startsWith('Reference a key'))).toBe(true);
    const rhs = fired.filter((f) => f.rule === PREDICATE_RHS_PATH_SHAPED).map((f) => f.hint);
    expect(rhs.some((h) => h.includes('if you meant the path'))).toBe(true);
    expect(rhs.some((h) => h.includes('if you meant the field'))).toBe(true);
    for (const f of fired) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('`os explain` carries what the `fix:` lines no longer say', () => {
    const facts: Record<string, readonly string[]> = {
      [PREDICATE_PATH_UNRESOLVED]: ['Every reference must resolve against the schema the form edits'],
      [PREDICATE_PATH_UNROOTED]: ['there is no implicit row scope'],
      [PREDICATE_RHS_PATH_SHAPED]: [
        'so changes no behaviour',
        'FALSE on every row',
        'There is no spelling that compares two paths here',
      ],
    };
    for (const rule of PREDICATE_IDS) {
      for (const fact of facts[rule]) expect(explanationOf(rule), `${rule} explanation names ${fact}`).toContain(fact);
    }
  });
});
