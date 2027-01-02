// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { compileCelToFilter } from '@objectstack/formula';
// [#14234] The spec-owned vocabulary the fix-hint quotes back at the author.
// Imported rather than transcribed so a rename in the spec reds this file
// instead of leaving the hint naming values the platform no longer has.
import { OWDModel, ShareRecipientType, ObjectAccessScopeSchema } from '@objectstack/spec/security';

import {
  validateSharingRuleEnforceability as validateSharingRuleEnforceabilityUnrecorded,
  SHARING_RULE_UNLOWERABLE_CONDITION,
  SHARING_RULE_RUNTIME_VARIABLE_CONDITION,
  SHARING_RULE_OBJECT_NOT_SHAREABLE,
  SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT,
  SHARING_RULE_OBJECT_WITHOUT_COMPANY,
} from './validate-sharing-rule-enforceability.js';
import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Each finding of the ids of this rule is one verdict sentence; the reasoning
// it used to carry is the id's `os explain` entry. Every call below records
// what it fired, and the last cases in this file hold each recorded verdict to
// one line of at most 200 characters — so the pin covers every firing variant
// this suite exercises, not a chosen few. Run the whole file: those cases read
// what the cases above fired.
const SHARING_RULE_IDS: readonly string[] = [
  SHARING_RULE_UNLOWERABLE_CONDITION,
  SHARING_RULE_RUNTIME_VARIABLE_CONDITION,
  SHARING_RULE_OBJECT_NOT_SHAREABLE,
  SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT,
  SHARING_RULE_OBJECT_WITHOUT_COMPANY,
];
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateSharingRuleEnforceability: typeof validateSharingRuleEnforceabilityUnrecorded = (...args) => {
  const findings = validateSharingRuleEnforceabilityUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/** The `os explain` text of `rule`, one string. */
const explanationOf = (rule: string): string => explainRule(rule)?.paragraphs.join('\n') ?? '';

const ids = (stack: unknown) => validateSharingRuleEnforceability(stack).map((f) => f.rule);

/** A complete, spec-shaped sharing rule with the condition swapped in. */
const ruleWith = (condition: unknown) => ({
  sharingRules: [
    {
      name: 'high_value_opps',
      type: 'criteria',
      object: 'opportunity',
      accessLevel: 'read',
      sharedWith: { type: 'team', value: 'deal_desk' },
      condition,
    },
  ],
});

// ── Red: declared, schema-valid, and never read ──────────────────────
//
// Every source below parses as CEL and passes `SharingRuleSchema`. The seeder
// still drops the rule on the floor, which is the whole defect (#4698).

describe('validateSharingRuleEnforceability — the declared-but-never-read cases go RED', () => {
  it('flags `has(...)` — the measured instance from the issue (hotcrm#621/#633)', () => {
    const findings = validateSharingRuleEnforceability(
      ruleWith("has(record.owner_id) && record.stage == 'closed_won'"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SHARING_RULE_UNLOWERABLE_CONDITION,
      // The declaration site is named, not just the rule.
      path: 'sharingRules[0].condition',
      where: 'sharing rule "high_value_opps" on object "opportunity"',
    });
    // It must say what actually happens at boot, not merely "unsupported"…
    expect(findings[0].message).toMatch(/^condition is not lowerable \(.+\), so the rule is never served and grants nothing$/);
    // …and `os explain` says how.
    expect(explanationOf(SHARING_RULE_UNLOWERABLE_CONDITION)).toMatch(/the rule is SKIPPED/);
    expect(explanationOf(SHARING_RULE_UNLOWERABLE_CONDITION)).toMatch(/enforcement never serves it/);
    // …and prescribe the fix that works on THIS surface: the `fix:` line in
    // one line, and why `has()` is wrong here in the explanation (#22161).
    expect(findings[0].hint).toMatch(/record\.x != null/);
    expect(explanationOf(SHARING_RULE_UNLOWERABLE_CONDITION)).toMatch(/INTERPRETED/);
  });

  it.each([
    ['a bare function call', 'size(record.tags) > 0'],
    ['arithmetic', 'record.amount * 2 > 100'],
    ['a cross-object path', "record.account.region == 'EU'"],
    ['a ternary', "record.stage == 'won' ? true : false"],
  ])('flags %s', (_label, source) => {
    expect(ids(ruleWith(source))).toEqual([SHARING_RULE_UNLOWERABLE_CONDITION]);
  });

  it('gives `current_user.*` its own id — the fix is a different mechanism, not a respelling', () => {
    const findings = validateSharingRuleEnforceability(ruleWith('record.owner_id == current_user.id'));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SHARING_RULE_RUNTIME_VARIABLE_CONDITION,
      path: 'sharingRules[0].condition',
    });
    expect(findings[0].message).toMatch(/current_user\.id/);
    // The `fix:` line names the route that holds on every sharing model; the
    // explanation points at the surface where `current_user.*` IS resolved.
    expect(findings[0].hint).toMatch(/`sharedWith`/);
    expect(explanationOf(SHARING_RULE_RUNTIME_VARIABLE_CONDITION)).toMatch(/rowLevelSecurity\[\]\.using/);
  });

  it('reports the parsed tier identically — the envelope `ExpressionInputSchema` produces', () => {
    expect(ids(ruleWith({ dialect: 'cel', source: 'size(record.tags) > 0' })))
      .toEqual([SHARING_RULE_UNLOWERABLE_CONDITION]);
  });

  it('names each offending rule separately, with its own index', () => {
    const findings = validateSharingRuleEnforceability({
      sharingRules: [
        { name: 'ok', object: 'a', condition: "record.stage == 'won'" },
        { name: 'fn', object: 'b', condition: 'has(record.x)' },
        { name: 'var', object: 'c', condition: 'record.owner == current_user.id' },
      ],
    });
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [SHARING_RULE_UNLOWERABLE_CONDITION, 'sharingRules[1].condition'],
      [SHARING_RULE_RUNTIME_VARIABLE_CONDITION, 'sharingRules[2].condition'],
    ]);
  });
});

// ── Green: conditions that really are read ───────────────────────────
//
// A false positive here is worse than the gap the rule closes: it rejects
// security metadata that enforces correctly today and hands the author a
// "correction" that would break it.

describe('validateSharingRuleEnforceability — conditions the runtime DOES read stay green', () => {
  it.each([
    ["record.health == 'red'"],
    ["record.health == 'red' && record.budget > 100000"],
    ['record.done == false'],
    ["record.stage in ['closed_won', 'closed_lost']"],
    ['record.closed_at == null'],
    ["record.name.startsWith('ACME')"],
    ["!(record.stage in ['draft']) || record.amount >= 1000"],
  ])('accepts %s', (source) => {
    expect(validateSharingRuleEnforceability(ruleWith(source))).toEqual([]);
  });

  it('accepts every sharing-rule condition the bundled examples declare', () => {
    // Lifted verbatim from examples/app-showcase/src/security/sharing-rules.ts
    // and examples/app-crm. The gate must not turn shipped apps red.
    const shipped = [
      "record.health == 'red'",
      "record.health == 'red' && record.budget > 100000",
      "record.status == 'new'",
      'record.done == false',
    ];
    for (const source of shipped) {
      expect(validateSharingRuleEnforceability(ruleWith(source))).toEqual([]);
    }
  });

  it('leaves CEL SYNTAX errors to validateStackExpressions — no double report', () => {
    // Parses nowhere, but this rule stays silent: `expression-invalid` already
    // gates the same field with a message written about syntax.
    expect(compileCelToFilter('record.stage ==', { variables: {} })).toMatchObject({ reason: 'parse-error' });
    expect(validateSharingRuleEnforceability(ruleWith('record.stage =='))).toEqual([]);
  });

  it('ignores shapes Zod owns rather than inventing a second complaint', () => {
    expect(ids(ruleWith(undefined))).toEqual([]);
    expect(ids(ruleWith(''))).toEqual([]);
    expect(ids(ruleWith('   '))).toEqual([]);
    expect(ids(ruleWith(42))).toEqual([]);
    expect(ids(ruleWith({ dialect: 'cel' }))).toEqual([]);
  });

  it('is a no-op on a stack that declares no sharing rules', () => {
    expect(validateSharingRuleEnforceability({})).toEqual([]);
    expect(validateSharingRuleEnforceability(undefined)).toEqual([]);
    expect(validateSharingRuleEnforceability({ sharingRules: [] })).toEqual([]);
  });

  it('checks inactive rules too — the reader compiles the condition regardless of `active`', () => {
    // `createDeclaredSharingRuleSource` carries `active` through to the rule it
    // serves; it does not skip the compile. A rule that is off today and unlowerable is
    // still a rule that will grant nothing the day someone switches it on.
    expect(ids({ sharingRules: [{ name: 'r', object: 'o', active: false, condition: 'has(record.x)' }] }))
      .toEqual([SHARING_RULE_UNLOWERABLE_CONDITION]);
  });
});

describe('validateSharingRuleEnforceability — the bare `current_user` root is unlowerable (#19959)', () => {
  /**
   * The CEL lowering refuses `==` / `!=` against the variable ROOT before it
   * resolves anything, so the seeder's own call (`variables: {}`) answers
   * `unsupported` rather than `unresolved-variable`: the shape is refused for
   * every binding, and this rule reports the id whose fix is a respelling.
   */
  it.each([
    'record.owner_id != current_user',
    'record.owner_id == current_user',
    '!(record.owner_id == current_user)',
  ])('%s', (source) => {
    expect(ids(ruleWith(source))).toEqual([SHARING_RULE_UNLOWERABLE_CONDITION]);
  });
});

// ── The predicate is the consumer's, not a model of it ───────────────

describe('validateSharingRuleEnforceability — the verdict IS the seeder\'s verdict', () => {
  const corpus = [
    "record.health == 'red'",
    "record.health == 'red' && record.budget > 100000",
    'record.done == false',
    "record.stage in ['a', 'b']",
    'record.closed_at != null',
    'has(record.owner_id)',
    'size(record.tags) > 0',
    'record.amount * 2 > 100',
    "record.account.region == 'EU'",
    'record.owner_id == current_user.id',
  ];

  it('agrees with `compileCelToFilter({ variables: {} })` on every source, in both directions', () => {
    for (const source of corpus) {
      // This is exactly the call plugin-sharing's `declared-sharing-rules.ts` makes.
      const seederWouldSeed = compileCelToFilter(source, { variables: {} }).ok;
      const lintIsClean = validateSharingRuleEnforceability(ruleWith(source)).length === 0;
      expect({ source, lintIsClean }).toEqual({ source, lintIsClean: seederWouldSeed });
    }
  });

  /**
   * The "before" half of the proof, kept mechanical rather than asserted in
   * prose. #4698's complaint is that the offending stack passes the WHOLE
   * toolchain, so it is not enough to show the new rule goes red — it must also
   * be shown that nothing else ever did. Running the full author-time registry
   * over the fixture and demanding that every OTHER rule stays silent is that
   * statement, and unlike a comment it keeps holding: if some future rule grows
   * to cover this shape, this test fails and someone has to decide which of the
   * two owns it, instead of the stack quietly acquiring a duplicate diagnostic.
   */
  it('no OTHER author-time rule sees this — which is exactly why the gate was missing', () => {
    const offending = {
      objects: [
        {
          name: 'opportunity',
          label: 'Opportunity',
          sharingModel: 'private',
          fields: {
            name: { type: 'text', label: 'Name' },
            owner_id: { type: 'text', label: 'Owner' },
            stage: { type: 'text', label: 'Stage' },
          },
        },
      ],
      sharingRules: [
        {
          name: 'closed_won_to_deal_desk',
          type: 'criteria',
          object: 'opportunity',
          accessLevel: 'read',
          sharedWith: { type: 'team', value: 'deal_desk' },
          condition: "has(record.owner_id) && record.stage == 'closed_won'",
        },
      ],
    };

    const findings = runAuthoringRules('validate', { normalized: offending, parsed: offending });
    expect(findings.map((f) => f.rule)).toEqual([SHARING_RULE_UNLOWERABLE_CONDITION]);

    // And the fixture really did travel through every rule — a registry that
    // silently stopped running would satisfy the assertion above vacuously.
    expect(AUTHORING_RULES.filter((r) => r.commands.includes('validate')).length).toBeGreaterThan(20);
  });

  it('a match-all filter is unreachable from a lowering condition (so lint need not re-check it)', () => {
    // The seeder's SECOND guard is `isMatchAllCriteria(f)`, which lives in
    // plugin-sharing — a runtime `@objectstack/lint` must not import. This
    // pins the claim in the module docblock that duplicating it would be dead
    // code: every condition the compiler lowers yields a concrete predicate.
    for (const source of corpus) {
      const result = compileCelToFilter(source, { variables: {} });
      if (!result.ok) continue;
      expect(Object.keys(result.filter as Record<string, unknown>).length).toBeGreaterThan(0);
    }
  });
});

// ── The ANCHOR arm: would a share row on this object ever be consulted? ──
//
// The `condition` arm above judges one field of the rule; this one judges the
// other field that can decide the same question. Every fixture below carries a
// LOWERABLE condition, so any finding here is the anchor arm's alone.

/** A stack with one object at `owd` and one rule anchored on it. */
const anchoredOn = (owd: unknown, extra: Record<string, unknown> = {}) => ({
  objects: [
    {
      name: 'crm_opportunity',
      label: 'Opportunity',
      ...(owd === undefined ? {} : { sharingModel: owd }),
      fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } },
      ...extra,
    },
  ],
  sharingRules: [
    {
      name: 'high_value_opps',
      type: 'criteria',
      object: 'crm_opportunity',
      accessLevel: 'read',
      sharedWith: { type: 'position', value: 'sales_manager' },
      condition: 'record.amount > 100000',
    },
  ],
});

describe('a rule within the record\'s company needs records that have one', () => {
  const within = (extra: Record<string, unknown> = {}, sharedWith: Record<string, unknown> = {}) => {
    const stack = anchoredOn('private', extra);
    Object.assign(stack.sharingRules[0].sharedWith, { withinRecordCompany: true, ...sharedWith });
    return stack;
  };

  it.each([
    ['org', { ownership: 'org' }], ['business_unit', { ownership: 'business_unit' }], ['none', { ownership: 'none' }],
  ])('advises on an object of `ownership: %s`, whose records carry no company', (_, extra) => {
    const findings = validateSharingRuleEnforceability(within(extra));
    expect(findings.map(({ severity, rule, path }) => ({ severity, rule, path }))).toEqual([{
      severity: 'warning', rule: SHARING_RULE_OBJECT_WITHOUT_COMPANY, path: 'sharingRules[0].sharedWith.withinRecordCompany',
    }]);
    expect(findings[0]!.hint.length).toBeLessThanOrEqual(200);
    expect(explanationOf(SHARING_RULE_OBJECT_WITHOUT_COMPANY)).toContain('owning_company_id');
  });

  it('stays silent on an object with an owning person, without the option, and on an object it cannot see', () => {
    expect(ids(within())).toEqual([]);
    expect(ids(within({ ownership: 'user' }))).toEqual([]);
    expect(ids(within({ ownership: 'org' }, { withinRecordCompany: false }))).toEqual([]);
    expect(ids({ ...within({ ownership: 'org' }), objects: [] })).toEqual([]);
  });

  it('beside a default visibility: own company leaves the rule work to do, open to everybody leaves it none', () => {
    const beside = (sharingModel: string, extra: Record<string, unknown> = {}) => {
      const stack = within(extra);
      Object.assign(stack.objects[0]!, { sharingModel });
      return ids(stack);
    };
    // Own company opens the record to the company's members; the rule adds the holders, those above the company too.
    for (const model of ['company_read', 'company_read_write', 'public_read_company_write']) expect(beside(model), model).toEqual([]);
    // One finding each for two different faults, and both where both are there.
    expect(beside('public_read_write')).toEqual([SHARING_RULE_OBJECT_NOT_SHAREABLE]);
    expect(beside('company_read', { ownership: 'org' })).toEqual([SHARING_RULE_OBJECT_WITHOUT_COMPANY]);
    expect(beside('public_read_write', { ownership: 'org' })).toEqual([SHARING_RULE_OBJECT_NOT_SHAREABLE, SHARING_RULE_OBJECT_WITHOUT_COMPANY]);
  });
});

describe('validateSharingRuleEnforceability — an anchor no gate would consult goes RED', () => {
  it('advises on `public_read_write` — effective for external recipients only (#25549)', () => {
    const findings = validateSharingRuleEnforceability(anchoredOn('public_read_write'));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      // Advice, not a refusal: the runtime admits the grant for a recipient who
      // is an `external` member of the record's organization.
      severity: 'warning',
      rule: SHARING_RULE_OBJECT_NOT_SHAREABLE,
      // The defect is on `object`, not on `condition` — a different field with
      // a different fix, so it gets its own path.
      path: 'sharingRules[0].object',
      where: 'sharing rule "high_value_opps" on object "crm_opportunity"',
    });
    // An author must be able to act on this: it has to name the object, the
    // rule (the `where` above), and WHY the rule cannot take effect.
    expect(findings[0].message).toBe(
      'anchor object "crm_opportunity" declares sharingModel \'public_read_write\', so the rule is effective for ' +
        'external recipients only',
    );
    expect(explanationOf(SHARING_RULE_OBJECT_NOT_SHAREABLE)).toMatch(/`buildReadFilter` returns `null`/);
    // …and both honest choices, because which one is right is the author's call.
    expect(findings[0].hint).toMatch(/Keep it if its audience is external/);
    expect(findings[0].hint).toMatch(/sharingModel: 'private'/);
  });

  it('flags `controlled_by_parent` with its OWN reason and its OWN id', () => {
    const findings = validateSharingRuleEnforceability(
      anchoredOn('controlled_by_parent', {
        fields: {
          name: { type: 'text', label: 'Name' },
          opportunity: { type: 'master_detail', reference: 'crm_account', required: true },
        },
      }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT,
      path: 'sharingRules[0].object',
    });
    // `effectiveSharingModel` maps this value to 'public' too, so a single-id
    // implementation would hand the author the WRONG fix. The runtime tests
    // `controlled_by_parent` first and answers "share the master record
    // instead"; this arm mirrors that order, and names the master it resolved.
    expect(findings[0].message).toMatch(/derived from its master/i);
    expect(findings[0].message).toMatch(/SHARING_NOT_ENABLED/);
    expect(explanationOf(SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT)).toMatch(/share the master record instead/);
    expect(findings[0].hint).toMatch(/crm_account/);
  });

  it('flags a SYSTEM object with no OWD — absent resolves to public there (ADR-0090 D1)', () => {
    // The one arm that is not readable off `sharingModel` alone: for `sys_*` /
    // `isSystem` the ABSENCE of an OWD is the public fall-through, and
    // `security-owd-unset` deliberately exempts system objects, so nothing
    // else reports it either.
    const stack = anchoredOn(undefined);
    (stack.objects[0] as Record<string, unknown>).name = 'sys_audit_entry';
    (stack.sharingRules[0] as Record<string, unknown>).object = 'sys_audit_entry';
    const findings = validateSharingRuleEnforceability(stack);
    expect(findings.map((f) => f.rule)).toEqual([SHARING_RULE_OBJECT_NOT_SHAREABLE]);
    expect(findings[0].message).toMatch(/declares no sharingModel and is a system object/);
  });

  it('reports the anchor and the condition INDEPENDENTLY — two fields, two fixes', () => {
    const stack = anchoredOn('public_read_write');
    (stack.sharingRules[0] as Record<string, unknown>).condition = 'has(record.amount)';
    const findings = validateSharingRuleEnforceability(stack);
    expect(findings.map((f) => f.rule).sort()).toEqual(
      [SHARING_RULE_OBJECT_NOT_SHAREABLE, SHARING_RULE_UNLOWERABLE_CONDITION].sort(),
    );
    // Fixing the condition would not make this rule grant anything, and fixing
    // the anchor would not make the condition lower. Suppressing either would
    // hide a defect the author still has to fix.
    expect(new Set(findings.map((f) => f.path))).toEqual(
      new Set(['sharingRules[0].object', 'sharingRules[0].condition']),
    );
  });
});

// ── The direction that matters more: it must NOT fire on correct metadata ──

describe('validateSharingRuleEnforceability — an anchor a gate WOULD consult stays SILENT', () => {
  it.each([
    ['private — the posture sharing exists for', 'private'],
    ['public_read — owner writes, so a share row still widens WRITE', 'public_read'],
  ])('is silent on %s', (_label, owd) => {
    expect(validateSharingRuleEnforceability(anchoredOn(owd))).toEqual([]);
  });

  it('is silent on a CUSTOM object with no OWD — absence fails CLOSED to private', () => {
    // The asymmetry that makes the system-object case above a real arm and
    // this one a false positive if the mirror were sloppy: ADR-0090 D1 sends
    // an unset custom OWD to `private`, where sharing IS enforced.
    expect(validateSharingRuleEnforceability(anchoredOn(undefined))).toEqual([]);
  });

  it('is silent on a retired OWD alias — the runtime fails CLOSED, so the rule is LIVE', () => {
    // `sharingModel: 'read'` is not canonical (ADR-0090 D4). The runtime's
    // fall-through sends an unrecognised value to `private`, NOT to public, so
    // reporting inertness here would be a false positive on top of the
    // `security-owd-alias` error the value already earns.
    expect(validateSharingRuleEnforceability(anchoredOn('read'))).toEqual([]);
  });

  it('is silent when the anchor object is not declared by this stack', () => {
    // Absence of a schema is absence of EVIDENCE of inertness, not evidence of
    // liveness — the object may come from a plugin or an upstream stack. The
    // runtime draws the same line: `assertSharingEnforced` keeps existence a
    // SEPARATE verdict from inertness.
    const stack = anchoredOn('public_read_write');
    (stack.sharingRules[0] as Record<string, unknown>).object = 'not_in_this_stack';
    expect(validateSharingRuleEnforceability(stack)).toEqual([]);
  });

  it('is silent on an owner-less object — `owner_id` is REGISTRY-INJECTED, not authored', () => {
    // `inertGrantReason`'s third arm refuses a grant on an object with no
    // owner field, and it is deliberately NOT mirrored: `owner_id` is injected
    // by the schema registry, so it is absent from authored metadata and
    // present on the runtime schema. Judging it here would fail every object
    // that correctly does not declare it by hand — which is every object in
    // the fixture above, none of which declares `owner_id`.
    const stack = anchoredOn('private');
    expect(Object.keys((stack.objects[0] as { fields: object }).fields)).not.toContain('owner_id');
    expect(validateSharingRuleEnforceability(stack)).toEqual([]);
  });
});

// ── The `private`-case wording pin (#14234) ──────────────────────────
//
// The hint this rule prints used to end in an UNQUALIFIED remedy: "express
// per-user access with … an RLS policy on a permission set". That advice is
// sound on an open OWD and structurally impossible on `private`, which is the
// sharing model an author hitting this rule is most likely to be on.
//
// Measured, not argued. The security layers are AND-composed —
// `security-plugin.ts` returns
// `andComposeLayers(andComposeLayers(filter, cbpFilter), sharingFilter)`, and
// `getReadFilter`'s own prose promises "the same filter the engine middleware
// AND-s into every find". `plugin-sharing`'s `buildReadFilter` returns `null`
// for every model except `private`, so:
//
//   - `public_read` / `public_read_write` → sharing imposes nothing on reads;
//     an RLS policy NARROWS an open baseline, the direction AND expresses.
//   - `private` → sharing has ALREADY withheld the row, and an AND term can
//     only remove rows, never add one back. An RLS "widener" there lints
//     clean, passes every gate and grants nothing — a silent failure at the
//     security boundary.
//
// These legs pin the split. The failure they exist to catch is a REGRESSION TO
// ADVICE THAT CANNOT WORK, which is invisible to every other gate: the text is
// prose, so nothing else in CI reads a word of it.
//
// [#22161] The split now lives in the id's `os explain` entry, and the hint is
// one remedy line that holds on every model. So the legs read the explanation,
// and the hint gets the guard that matters on a one-line `fix:`: it recommends
// no RLS at all — every RLS sentence anywhere must name the models it holds
// for, and the hint, which has no room to, names none.
describe('SHARING_RULE_RUNTIME_VARIABLE_CONDITION — the explanation qualifies its RLS remedy by sharing model', () => {
  const hintOf = (): string => {
    const findings = validateSharingRuleEnforceability(
      ruleWith("record.visibility == 'manager' && record.owner_id == current_user.id"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(SHARING_RULE_RUNTIME_VARIABLE_CONDITION);
    return findings[0].hint;
  };
  const explanation = (): string => explanationOf(SHARING_RULE_RUNTIME_VARIABLE_CONDITION);

  it('keeps the WHY — the most useful part of the diagnostic — in the explanation', () => {
    expect(explanation()).toContain(
      'A criteria sharing rule is MATERIALISED: its registry read compiles one static `criteria` filter per rule and the ' +
        'evaluator writes `sys_record_share` rows from it, so there is no "current user"',
    );
  });

  it('never offers RLS unqualified — the sentence naming `using` names the models it holds for', () => {
    // The load-bearing leg. `rowLevelSecurity[].using` may still be
    // recommended, but only inside a sentence that says WHERE it works; the
    // shipped defect was exactly this recommendation with no model attached.
    const sentences = explanation().split(/(?<=\.)\s+/);
    const rlsSentences = sentences.filter((s) => s.includes('rowLevelSecurity[].using'));
    expect(rlsSentences.length).toBeGreaterThan(0);
    rlsSentences.forEach((s) => {
      expect(s).toMatch(/public_read/);
    });
  });

  it('the one-line `fix:` recommends no RLS — it names the route that holds on every model', () => {
    const hint = hintOf();
    expect(hint).not.toMatch(/rowLevelSecurity|\bRLS\b/);
    expect(hint).toMatch(/`sharedWith`/);
    expect(hint).toMatch(/sharingModel/);
  });

  it('states the `private` case: AND-composed layers mean RLS cannot widen', () => {
    const text = explanation();
    expect(text).toMatch(/AND-composed/);
    expect(text).toMatch(/can only REMOVE rows/);
    // The consequence an author must be told, because it is silent.
    expect(text).toMatch(/lints clean/);
    expect(text).toMatch(/grants nothing/);
  });

  it('names the doors that DO widen a private object, and what they key on', () => {
    const text = explanation();
    // Widen by OWNER (ADR-0057 D1 depth) …
    expect(text).toMatch(/readScope/);
    expect(text).toMatch(/owner_id IN/);
    // … or by an explicit share row, which only a criteria rule writes.
    expect(text).toMatch(/sys_record_share/);
    // And the property that makes both unusable as a per-record predicate.
    expect(text).toMatch(/never on a property of the record/);
  });

  it('mentions `position` only as an over-broad-grant WARNING, never as the remedy', () => {
    // The neighbouring temptation is worse than doing nothing: `position`
    // shares every matched row with every holder of that position tenant-wide.
    const text = explanation();
    expect(text).toMatch(/position/);
    expect(text).toMatch(/over-broad grant/);
    expect(text).toMatch(/EVERY holder/);
    expect(hintOf()).not.toMatch(/position/);
  });

  it('names the open capability gap rather than inventing a mechanism', () => {
    const text = explanation();
    // Described in WORDS, never as a tracker id: this string reaches authors
    // and generated surfaces, and none of them can resolve `#NNNN`
    // (`check:doc-authoring`, maintainer ruling 2026-08-12). The `#14103`
    // anchor lives in an adjacent source comment instead.
    expect(text).toMatch(/known gap in the platform/);
    expect(text).toMatch(/leave the grant unauthored rather than widening it/);
    expect(text).not.toMatch(/#\d{3,}/);
    expect(hintOf()).not.toMatch(/#\d{3,}/);
  });
});

// The vocabulary leg. Without it the explanation and its expectations above
// move together under a rename and nothing goes red — the failure mode the
// doctor tenancy-hint pin was written to close. Every model and depth the
// explanation names is checked against the SPEC-owned enum that declares it.
describe('the explanation names REAL sharing-model and depth vocabulary', () => {
  const text = (): string => explanationOf(SHARING_RULE_RUNTIME_VARIABLE_CONDITION);

  const MODELS_NAMED_BY_THE_EXPLANATION = ['private', 'public_read', 'public_read_write'] as const;
  const DEPTHS_NAMED_BY_THE_EXPLANATION = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'org'] as const;

  it('every sharing model it names is an `OWDModel` value the spec still declares', () => {
    const declared = new Set<string>(OWDModel.options);
    MODELS_NAMED_BY_THE_EXPLANATION.forEach((m) => {
      expect(declared.has(m)).toBe(true);
      expect(text()).toContain(`\`${m}\``);
    });
  });

  it('every depth scope it names is an `ObjectAccessScope` value the spec still declares', () => {
    const declared = new Set<string>(ObjectAccessScopeSchema.options);
    DEPTHS_NAMED_BY_THE_EXPLANATION.forEach((d) => {
      expect(declared.has(d)).toBe(true);
      expect(text()).toContain(`\`${d}\``);
    });
  });

  it('`position` is a real `ShareRecipientType` — the warning is about a live trap', () => {
    expect(new Set<string>(ShareRecipientType.options).has('position')).toBe(true);
  });

  it('the one-line `fix:` names the `sharingModel` key the explanation splits on', () => {
    // A one-line remedy cannot carry the vocabulary; it carries the pointer
    // to it, and the key it points at is the spec's.
    const f = validateSharingRuleEnforceability(ruleWith('record.owner_id == current_user.id'));
    expect(f[0].hint).toContain('sharingModel');
    expect(text()).toContain('`sharingModel`');
  });
});

/**
 * [#18550] `masterOf` must refuse a `reference` carrier it cannot read, rather
 * than reading the master_detail as naming no master.
 *
 * One of the measured residue sites of ruling letter E item 2 on #18095. The
 * read was `typeof ref === 'string' && ref`, which gives an unreadable carrier
 * the same answer as an absent one — so a `controlled_by_parent` detail whose
 * master IS declared answered `undefined` here, and the fix-hint that names
 * the master went out naming nothing.
 *
 * Absence keeps its answer: a `master_detail` that names no master leaves
 * `masterOf` at `undefined`, and the finding is still produced.
 */
describe('validateSharingRuleEnforceability — an unreadable master carrier is refused (#18550)', () => {
  const detailAnchoredOn = (carrier: Record<string, unknown>) =>
    anchoredOn('controlled_by_parent', {
      fields: {
        name: { type: 'text', label: 'Name' },
        account: { type: 'master_detail', label: 'Account', ...carrier },
      },
    });

  it('control: a READABLE master carrier still produces the controlled-by-parent finding', () => {
    // Without this, the refusal below could pass on a rule that had stopped
    // judging anchors at all.
    expect(ids(detailAnchoredOn({ reference: 'crm_account' })))
      .toContain(SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT);
  });

  it('an OBJECT-valued carrier REFUSES — ⛔ not "this detail names no master"', () => {
    const run = () => validateSharingRuleEnforceability(detailAnchoredOn({ reference: { object: 'crm_account' } }));
    expect(run).toThrow(TypeError);
    expect(run).toThrow(/validate-sharing-rule-enforceability masterOf/);
    expect(run).toThrow(/`reference` is an object/);
    expect(run).toThrow(/FieldSchema declares it as an optional STRING/);
  });

  it.each([
    ['undefined (the key omitted)', {}],
    ['null (`StrictField` declares it nullable)', { reference: null }],
    ["'' (names no object)", { reference: '' }],
  ])('absence keeps the ordinary finding and does NOT throw: %s', (_label, carrier) => {
    expect(ids(detailAnchoredOn(carrier))).toContain(SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT);
  });
});

describe('[#22161] one-line verdicts — the ids of this rule', () => {
  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    // The coverage control first: each id fired at least once, so the shape
    // assertion below cannot pass over an empty record.
    expect([...new Set(fired.map((f) => f.rule))].sort()).toEqual([...SHARING_RULE_IDS].sort());
    for (const f of fired) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [SHARING_RULE_UNLOWERABLE_CONDITION]: ['`createDeclaredSharingRuleSource`', 'one WARN line in the log', 'ADR-0049', 'SharingRuleService', 'INVALID_FILTER'],
    [SHARING_RULE_RUNTIME_VARIABLE_CONDITION]: ['MATERIALISED', 'no "current user"', 'the rule is SKIPPED'],
    [SHARING_RULE_OBJECT_NOT_SHAREABLE]: ['WIDENS', 'ADR-0090 D1', '`assertNotInertGrant`', 'consulted only for an external member', 'restriction that does not exist'],
    [SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT]: ['ADR-0055', 'no shares to widen', '`assertNotInertGrant`', 'whatever the MASTER grants them'],
    [SHARING_RULE_OBJECT_WITHOUT_COMPANY]: ['owning_company_id', 'has an owning person', 'changes nothing'],
  };

  it('covers exactly the ids of this rule', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...SHARING_RULE_IDS].sort());
  });

  it.each([...SHARING_RULE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 11: the `fix:` line. The two condition ids' hints are one
// remedy sentence each; what they stopped saying — the lowerable subset and its
// two traps, the comparison classes with their types, which mechanism replaces
// a `current_user` read on which sharing model — is the explanation's.
// (`sharing-rule-object-not-shareable` and `-controlled-by-parent` are slice
// 13's, in the last block of this file.)
describe('[#22161] one-line fixes — the two condition ids', () => {
  const ONE_LINE_FIX_IDS: readonly string[] = [
    SHARING_RULE_UNLOWERABLE_CONDITION,
    SHARING_RULE_RUNTIME_VARIABLE_CONDITION,
  ];

  it('every `fix:` line of the two ids the cases above fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => ONE_LINE_FIX_IDS.includes(f.rule));
    // Coverage control: both ids fired, so the bound below cannot pass over an
    // empty record. The unlowerable id's list-holding and cross-class arms are
    // fired, and their `fix:` lines bounded, by this file's two siblings
    // (`*.list-holding-field.test.ts`, `*.cross-class-field.test.ts`).
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...ONE_LINE_FIX_IDS].sort());
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('each arm names its remedy in one line', () => {
    const hintFor = (condition: string): string => validateSharingRuleEnforceability(ruleWith(condition))[0].hint;
    expect(hintFor("has(record.owner_id) && record.stage == 'closed_won'")).toBe(
      'Rewrite `condition` inside the lowerable subset: comparisons, `in`, `&&` `||` `!`, null tests and string ' +
        'methods over single-column `record.<field>` paths; write `has(record.x)` as `record.x != null`',
    );
    expect(hintFor('record.owner_id == current_user.id')).toBe(
      "Keep only the record's own properties in `condition` (e.g. `record.stage == 'closed_won'`) and name the " +
        "audience in `sharedWith`; what replaces `current_user` depends on the object's sharingModel",
    );
  });

  // What each `fix:` line stopped saying, which `os explain RULE_ID` now prints.
  const MOVED_FROM_FIX: Record<string, readonly string[]> = {
    [SHARING_RULE_UNLOWERABLE_CONDITION]: [
      'The lowerable subset is: `==` `!=` `>` `<` `>=` `<=`, `in`, `&&` `||` `!`, `== null` / `!= null`',
      '`startsWith` / `endsWith` / `contains`',
      'denormalise the value onto this object (a formula/rollup field)',
      'cannot test membership in a list another column holds',
      'a number only with a number (`number`',
      'or test a file field with `!= null`',
    ],
    [SHARING_RULE_RUNTIME_VARIABLE_CONDITION]: [
      '`getReadFilter` = RLS AND controlled-by-parent AND sharing',
      '`buildReadFilter` constrains `private` only',
      'ADR-0090 D1',
      'ADR-0057 D1 depth scopes',
      'ask for record-relative sharing recipients',
    ],
  };

  it.each([...ONE_LINE_FIX_IDS])('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    for (const fact of MOVED_FROM_FIX[rule]) expect(explanationOf(rule), `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 13: the `fix:` line of the two anchor ids. Each names its two
// honest fixes in one line; how to tell which half is wrong, why re-homing the
// rule onto another public object fixes nothing, that the detail rows follow
// the master and that a baseline of its own is a different decision are the
// explanations'.
describe('[#22161] one-line fixes — the two anchor ids', () => {
  const ANCHOR_IDS: readonly string[] = [SHARING_RULE_OBJECT_NOT_SHAREABLE, SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT];

  it('every `fix:` line the cases above fired for the two ids is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => ANCHOR_IDS.includes(f.rule));
    // Coverage control: both ids fired, the detail id with and without a
    // resolved master.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...ANCHOR_IDS].sort());
    const detail = converted.filter((f) => f.rule === SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT);
    expect(detail.some((f) => f.hint.startsWith('Move the rule onto the master object "'))).toBe(true);
    expect(detail.some((f) => f.hint.startsWith('Move the rule onto the master object,'))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  const MOVED_FROM_FIX: Record<string, readonly string[]> = {
    [SHARING_RULE_OBJECT_NOT_SHAREABLE]: [
      'decide which half is wrong',
      'ADR-0049 enforce-or-remove',
      'moves the inertness instead of removing it',
    ],
    [SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT]: [
      'the detail rows follow',
      'that is a different decision',
      'becomes enforceable where it stands',
    ],
  };

  it.each([...ANCHOR_IDS])('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const text = explanationOf(rule);
    for (const fact of MOVED_FROM_FIX[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

describe('[#47569] a yes/no field alone is judged by the type the anchor object declares', () => {
  const DEAL = {
    name: 'deal', label: 'Deal', sharingModel: 'private',
    fields: {
      active: { type: 'boolean' }, starred: { type: 'toggle' }, title: { type: 'text' },
      account: { type: 'lookup', reference: 'account' },
    },
  };
  const judged = (condition: string, stack: Record<string, unknown> = { objects: [DEAL] }) => validateSharingRuleEnforceability({
    ...stack,
    sharingRules: [{ name: 'r', object: 'deal', type: 'criteria', condition, sharedWith: { type: 'position', value: 'rep' }, accessLevel: 'read' }],
  });

  it.each(['record.active', '!record.active', '!record.starred', "!(record.active && record.title == 'x')"])('%s is accepted', (condition) => {
    expect(judged(condition)).toEqual([]);
  });

  it.each([
    ['record.title', '"title" is a "text" field, not a yes/no field'],
    ['!record.ghost', 'ghost'],
    ['record.account.active', 'account.active'],
    ['record.active && record.account.active', 'account.active'],
  ])('%s is refused, as the run refuses it', (condition, why) => {
    const findings = judged(condition);
    expect(findings.map((f) => [f.severity, f.rule])).toEqual([['error', SHARING_RULE_UNLOWERABLE_CONDITION]]);
    expect(findings[0].message).toContain(why);
  });

  it('a field another package adds counts, and an object the stack does not declare has no known fields', () => {
    const extension = { extend: 'deal', fields: { vip: { type: 'boolean' } } };
    expect(judged('record.vip', { objects: [DEAL], objectExtensions: [extension] })).toEqual([]);
    expect(judged('record.active', { objects: [] }).map((f) => f.rule)).toEqual([SHARING_RULE_UNLOWERABLE_CONDITION]);
  });
});
