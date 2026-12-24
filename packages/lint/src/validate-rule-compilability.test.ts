// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #4762 — a `format` rule whose `regex` does not compile, and a `json_schema`
// rule whose schema ajv cannot compile, are fail-OPEN on the write path: logged
// once and skipped, so the rule is declared, listed, and enforces nothing on
// every record. Both are decidable from the metadata alone, so they are
// rejected here, at authoring/publish time.
//
// The two halves this file has to prove, because either alone is worthless:
//
//  1. the broken artifacts go RED, naming the rule, the object and the
//     compiler's own error text (an author cannot fix "invalid regex");
//  2. rich, legitimate artifacts stay GREEN — including a schema carrying
//     vendor keywords, which is the case a gate running ajv `strict: true`
//     would reject while the runtime compiles it happily. A gate that turns
//     working metadata red gets switched off, and then protects nothing.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { ObjectStackSchema } from '@objectstack/spec';
import { FormatValidationSchema, ObjectSchema } from '@objectstack/spec/data';

import {
  validateRuleCompilability as validateRuleCompilabilityUnrecorded,
  MAX_RULE_NESTING_DEPTH,
  RUNTIME_AJV_OPTIONS,
  VALIDATION_RULE_REGEX_UNCOMPILABLE,
  VALIDATION_RULE_SCHEMA_UNCOMPILABLE,
} from './validate-rule-compilability.js';
import { withPlainReads } from './subject-reads.test-util.js';
import { AUTHORING_COMMANDS, AUTHORING_RULES, authoringRulesFor, runAuthoringRules } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { VALIDATION_RULE_SCHEMA_UNKNOWN_FORMAT } from './validate-rule-schema-formats.js';

// [#22161] Each finding of the two ids is one verdict sentence; the reasoning
// it used to carry is the id's `os explain` entry. Every call below records
// what it fired, and the last cases in this file hold each recorded verdict to
// one line of at most 200 characters — so the pin covers every firing variant
// this suite exercises, not a chosen few. Run the whole file: those cases read
// what the cases above fired.
const COMPILE_IDS: readonly string[] = [VALIDATION_RULE_REGEX_UNCOMPILABLE, VALIDATION_RULE_SCHEMA_UNCOMPILABLE];
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateRuleCompilability: typeof validateRuleCompilabilityUnrecorded = (...args) => {
  const findings = validateRuleCompilabilityUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/** The `os explain` text of `rule`, one string. */
const explanationOf = (rule: string): string => explainRule(rule)?.paragraphs.join('\n') ?? '';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RUNTIME_VALIDATOR = 'packages/objectql/src/validation/rule-validator.ts';

const MANIFEST = { id: 'com.example.rule-compilability-probe', name: 'rule_compilability_probe', version: '1.0.0', type: 'app' } as const;

/** Does the schema refuse any KEY in this stack (as opposed to any VALUE)? */
function unrecognizedKeysIn(stack: unknown): string[] {
  const result = ObjectStackSchema.safeParse(stack);
  if (result.success) return [];
  return result.error.issues
    .filter((i) => i.code === 'unrecognized_keys')
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
}

/** One object carrying the given validation rules. */
const objectWith = (...validations: unknown[]) => ({
  objects: [
    {
      name: 'account',
      label: 'Account',
      fields: { tax_id: { type: 'text' }, support_config: { type: 'json' } },
      validations,
    },
  ],
});

const ids = (stack: unknown) => validateRuleCompilability(stack).map((f) => f.rule);

// ── Red: declared, schema-valid, and enforcing nothing ───────────────

describe('validateRuleCompilability — the fail-open artifacts go RED', () => {
  it('rejects a `format` rule whose regex does not compile, with the regex error verbatim', () => {
    const findings = validateRuleCompilability(
      objectWith({
        type: 'format',
        name: 'tax_id_format',
        field: 'tax_id',
        regex: '([',
        message: 'Tax ID must look like 12-3456789.',
      }),
    );

    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.rule).toBe(VALIDATION_RULE_REGEX_UNCOMPILABLE);
    // Named: which rule, on which object, and where in the config.
    expect(f.where).toBe("object 'account' · validation 'tax_id_format'");
    expect(f.path).toBe('objects.account.validations.tax_id_format.regex');
    // The compiler's own text, not a paraphrase — this is what an author acts on.
    // [#22161] Its reason, that is: V8 echoes the source (`/([/: `), which the
    // `path` and the `fix:` line already carry.
    let native = '';
    try {
      new RegExp('([');
    } catch (err) {
      native = (err as Error).message;
    }
    expect(native).toBe('Invalid regular expression: /([/: Unterminated character class');
    expect(f.message).toBe(
      '`regex` does not compile (Unterminated character class), so the write path skips the rule and it ' +
        'enforces nothing on any record',
    );
    // And the consequence is stated, not implied.
    expect(f.message).toContain('enforces nothing');
    expect(f.hint).toContain("new RegExp('([')");
    expect(f.hint).toMatch(/escaped|format/);
  });

  it('rejects a `json_schema` rule ajv cannot compile, with ajv’s error verbatim', () => {
    const findings = validateRuleCompilability(
      objectWith({
        type: 'json_schema',
        name: 'support_config_shape',
        field: 'support_config',
        schema: { type: 'not-a-type' },
        message: 'Support config must be an object.',
      }),
    );

    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.rule).toBe(VALIDATION_RULE_SCHEMA_UNCOMPILABLE);
    expect(f.where).toBe("object 'account' · validation 'support_config_shape'");
    expect(f.path).toBe('objects.account.validations.support_config_shape.schema');
    // ajv's own wording, whatever this ajv version words it as — [#22161] to its
    // first violation, with the rest counted.
    expect(f.message).toMatch(/schema is invalid/i);
    expect(f.message).toMatch(/^ajv cannot compile `schema` \(schema is invalid: data\/type [^,]+ \(and \d+ more\)\), /);
    expect(f.message).toContain('enforces nothing');
  });

  it('finds a broken artifact nested in a `conditional` branch, and names the branch', () => {
    // `evaluateRule` recurses into `then`/`otherwise`, so a nested `format` rule
    // reaches the very same fail-open `checkFormat`. A gate that only walked the
    // top level would leave the nested half exactly as unprotected as before.
    const findings = validateRuleCompilability(
      objectWith({
        type: 'conditional',
        name: 'churn_reason_consistency',
        when: "record.status == 'churned'",
        message: 'Churn reason consistency.',
        then: {
          type: 'format',
          name: 'churn_code_shape',
          field: 'tax_id',
          regex: 'a{2,1}',
          message: 'Bad churn code.',
        },
        otherwise: {
          type: 'json_schema',
          name: 'config_shape',
          field: 'support_config',
          schema: { required: 'tier' },
          message: 'Bad config.',
        },
      }),
    );

    expect(findings.map((f) => f.rule).sort()).toEqual(
      [VALIDATION_RULE_REGEX_UNCOMPILABLE, VALIDATION_RULE_SCHEMA_UNCOMPILABLE].sort(),
    );
    const regexFinding = findings.find((f) => f.rule === VALIDATION_RULE_REGEX_UNCOMPILABLE)!;
    expect(regexFinding.where).toBe(
      "object 'account' · validation 'churn_reason_consistency' → 'churn_code_shape'",
    );
    expect(regexFinding.path).toBe(
      'objects.account.validations.churn_reason_consistency.then.churn_code_shape.regex',
    );
    const schemaFinding = findings.find((f) => f.rule === VALIDATION_RULE_SCHEMA_UNCOMPILABLE)!;
    expect(schemaFinding.path).toBe(
      'objects.account.validations.churn_reason_consistency.otherwise.config_shape.schema',
    );
  });

  it('reports every broken rule in one run rather than stopping at the first', () => {
    expect(
      ids(
        objectWith(
          { type: 'format', name: 'a', field: 'tax_id', regex: '(', message: 'm' },
          { type: 'format', name: 'b', field: 'tax_id', regex: '[z-a]', message: 'm' },
          { type: 'json_schema', name: 'c', field: 'support_config', schema: { type: 1 }, message: 'm' },
        ),
      ),
    ).toEqual([
      VALIDATION_RULE_REGEX_UNCOMPILABLE,
      VALIDATION_RULE_REGEX_UNCOMPILABLE,
      VALIDATION_RULE_SCHEMA_UNCOMPILABLE,
    ]);
  });
});

// ── Green: rich, legitimate metadata is untouched ────────────────────

describe('validateRuleCompilability — rich but VALID artifacts stay green', () => {
  it('accepts a demanding regex (lookahead, unicode escapes, backreference, nested groups)', () => {
    expect(
      ids(
        objectWith(
          // The showcase's own EIN rule — a doubled backslash in TS source is a
          // single one in the compiled pattern.
          { type: 'format', name: 'ein', field: 'tax_id', regex: '^\\d{2}-\\d{7}$', message: 'm' },
          {
            type: 'format',
            name: 'strong_code',
            field: 'tax_id',
            regex: '^(?=.*[A-Z])(?=.*\\d)(?!.*\\s)[A-Za-z\\d._%+-]{8,64}$',
            message: 'm',
          },
          { type: 'format', name: 'repeat', field: 'tax_id', regex: '^(\\w+)-\\1$', message: 'm' },
          { type: 'format', name: 'uni', field: 'tax_id', regex: '^[\\u4e00-\\u9fa5]{2,10}$', message: 'm' },
          // The named-format branch carries no regex at all.
          { type: 'format', name: 'named_only', field: 'tax_id', format: 'email', message: 'm' },
        ),
      ),
    ).toEqual([]);
  });

  it('accepts a rich JSON Schema — $defs/$ref, nested arrays, conditionals', () => {
    expect(
      ids(
        objectWith({
          type: 'json_schema',
          name: 'support_config_shape',
          field: 'support_config',
          message: 'm',
          schema: {
            $defs: {
              contact: {
                type: 'object',
                properties: { email: { type: 'string', format: 'email' }, phone: { type: 'string' } },
                required: ['email'],
                additionalProperties: false,
              },
            },
            type: 'object',
            properties: {
              tier: { type: 'string', enum: ['standard', 'premium', 'enterprise'] },
              seats: { type: 'integer', minimum: 1 },
              contacts: { type: 'array', items: { $ref: '#/$defs/contact' }, minItems: 1 },
              window: {
                type: 'object',
                properties: { from: { type: 'string' }, to: { type: 'string' } },
                dependentRequired: { from: ['to'] },
              },
            },
            required: ['tier'],
            additionalProperties: false,
            allOf: [{ if: { properties: { tier: { const: 'enterprise' } } }, then: { required: ['contacts'] } }],
          },
        }),
      ),
    ).toEqual([]);
  });

  it('accepts vendor keywords — the runtime runs ajv `strict: false`, so this gate must too', () => {
    // The parity case with teeth: under `strict: true` ajv REJECTS an unknown
    // keyword, so a gate that quietly chose stricter options than the runtime
    // would fail metadata the write path validates fine — a new declared ≠
    // enforced gap one level up, in the gate itself.
    expect(
      ids(
        objectWith({
          type: 'json_schema',
          name: 'vendor_keywords',
          field: 'support_config',
          message: 'm',
          schema: {
            type: 'object',
            properties: { tier: { type: 'string', 'x-ui-widget': 'segmented' } },
            'x-objectstack-hint': 'rendered by the console',
          },
        }),
      ),
    ).toEqual([]);
  });

  it('judges nothing but `format`/`json_schema` artifacts', () => {
    expect(
      ids(
        objectWith(
          {
            type: 'state_machine',
            name: 'lifecycle',
            field: 'status',
            transitions: { prospect: ['active'] },
            message: 'm',
          },
          { type: 'script', name: 'positive', condition: 'record.seats < 0', message: 'm' },
          { type: 'cross_field', name: 'dates', condition: 'record.a > record.b', fields: ['a'], message: 'm' },
        ),
      ),
    ).toEqual([]);
  });
});

// ── Shape tolerance: both authored collection shapes, and junk ───────

describe('validateRuleCompilability — walks what authors actually write', () => {
  it('handles the name-keyed object map shape as well as the array shape', () => {
    const findings = validateRuleCompilability({
      objects: {
        account: {
          fields: { tax_id: { type: 'text' } },
          validations: [{ type: 'format', name: 'ein', field: 'tax_id', regex: '([', message: 'm' }],
        },
      },
    });
    expect(findings.map((f) => f.where)).toEqual(["object 'account' · validation 'ein'"]);
  });

  it('terminates on a self-referential `conditional` — `os lint` never parses', () => {
    // The pre-parse stack is whatever the author's own module built, so a
    // self-referential rule is a two-line accident rather than a hypothetical.
    // Same promise `flow-walk.ts`'s MAX_REGION_DEPTH makes: no lint may hang.
    const cyclic: Record<string, unknown> = {
      type: 'conditional',
      name: 'loop',
      when: 'true',
      message: 'm',
    };
    cyclic.then = cyclic;

    const findings = validateRuleCompilability(objectWith(cyclic));
    expect(findings).toEqual([]);

    // Non-vacuity: the walk really does descend, and really does stop. A broken
    // regex parked at the bottom of a legal nest is still reported…
    const nest = (depth: number): Record<string, unknown> =>
      depth === 0
        ? { type: 'format', name: `leaf`, field: 'tax_id', regex: '([', message: 'm' }
        : { type: 'conditional', name: `c${depth}`, when: 'true', message: 'm', then: nest(depth - 1) };

    expect(ids(objectWith(nest(MAX_RULE_NESTING_DEPTH)))).toEqual([VALIDATION_RULE_REGEX_UNCOMPILABLE]);
    // …and one level past the cap is where the walker stops looking.
    expect(ids(objectWith(nest(MAX_RULE_NESTING_DEPTH + 1)))).toEqual([]);
  });

  it('never throws on a stack that is missing, malformed or empty', () => {
    for (const stack of [undefined, null, 'nonsense', 42, {}, { objects: null }, { objects: [null, 7] }]) {
      expect(validateRuleCompilability(stack)).toEqual([]);
    }
    expect(ids(objectWith(null, 'nonsense', { type: 'format', name: 'x', field: 'tax_id' }))).toEqual([]);
    // An empty regex is not a broken one — `checkFormat` only compiles a truthy
    // `rule.regex`, so an empty string is skipped by the runtime as well.
    expect(ids(objectWith({ type: 'format', name: 'x', field: 'tax_id', regex: '', message: 'm' }))).toEqual([]);
  });
});

// ── The verdict cannot drift from the runtime's ──────────────────────

describe('validateRuleCompilability — parity with the write path (#4762)', () => {
  it('compiles JSON Schemas with the SAME ajv options the runtime constructs', () => {
    // A gate that compiles with different options can pass what the runtime
    // rejects (or reject what it accepts), which is a fresh declared ≠ enforced
    // gap one level up. Read from the runtime's source so the day someone
    // changes those options, THIS goes red instead of the two silently
    // disagreeing.
    const path = join(repoRoot, RUNTIME_VALIDATOR);
    expect(existsSync(path), `${RUNTIME_VALIDATOR} must exist — it IS the surface this gate mirrors`).toBe(true);
    const source = readFileSync(path, 'utf8');

    const match = source.match(/new Ajv\(\s*\{([^}]*)\}\s*\)/);
    expect(match, `${RUNTIME_VALIDATOR} no longer constructs \`new Ajv({ … })\``).not.toBeNull();
    const pairs = match![1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .sort();
    expect(pairs, 'the runtime ajv options changed — mirror them in RUNTIME_AJV_OPTIONS').toEqual([
      'allErrors: true',
      'strict: false',
    ]);
    expect(RUNTIME_AJV_OPTIONS).toEqual({ allErrors: true, strict: false });

    // …and the PLUGINS half (#5029). Options alone stopped describing the
    // environment the day the runtime registered `ajv-formats`: the plugin adds
    // the `format` implementations AND the `formatMinimum`/`formatMaximum`
    // keywords, so two instances built from identical options can still disagree
    // about whether a schema compiles. Read the registration out of the runtime's
    // source for the same reason the options are read out of it.
    expect(
      source,
      'the runtime no longer registers ajv-formats — this gate must drop it too, or it starts disagreeing',
    ).toContain('addFormats(ajv)');
    // The default (full) format set, not `fast` mode: a plugin call carrying an
    // options object is a different environment and must be mirrored, not
    // assumed. (`addFormats(ajv, {...})` would fail this.)
    expect(source).toMatch(/addFormats\(ajv\)\s*;/);

    // …and the regex half: the runtime compiles the raw source with no flags.
    expect(source).toContain('new RegExp(rule.regex)');
  });

  it('compiles a `format`-bearing schema exactly as before — the gate publishes it (#5029)', () => {
    // The #5029 change is a RUNTIME enforcement change, not an authoring
    // restriction: `format: 'email'` is standard JSON Schema and stays
    // publishable. Option 2 on that issue (refuse `format` at publish time) was
    // rejected, and this is the pin that says so — if the gate ever starts
    // rejecting these, it is rejecting legal metadata the write path enforces.
    expect(
      ids(
        objectWith({
          type: 'json_schema',
          name: 'support_config_shape',
          field: 'support_config',
          message: 'm',
          schema: {
            type: 'object',
            properties: {
              email: { type: 'string', format: 'email' },
              id: { type: 'string', format: 'uuid' },
              at: { type: 'string', format: 'date-time' },
              site: { type: 'string', format: 'uri' },
            },
            required: ['email'],
          },
        }),
      ),
    ).toEqual([]);
  });

  it('a MISSPELLED format name is published by THIS gate — the compile parity, unchanged (#5029/#5178)', () => {
    // #5178 closed the gap and this assertion still reads `[]`, deliberately.
    // The refusal lives in `validate-rule-schema-formats.ts`, a rule that
    // compiles nothing and judges the format NAME against the registered set.
    // Merging it into this gate would have made the publish gate disagree with
    // the write path about what COMPILES, which is the one thing this file
    // exists to prevent. If this ever goes red, that merge has happened.
    // Under `strict: false` ajv logs `unknown format "emial" ignored` and drops
    // the keyword — in the runtime AND here. So the gate must publish it: a
    // finding would be this gate inventing a verdict the write path does not
    // share, which is the `strict: true` mistake wearing a different hat. This
    // records the residual gap (a typo'd format still enforces nothing) as a
    // KNOWN, deliberate boundary of #5029 rather than an oversight; closing it
    // is an authoring-time decision of its own.
    expect(
      ids(
        objectWith({
          type: 'json_schema',
          name: 'typo_format',
          field: 'support_config',
          message: 'm',
          schema: { type: 'object', properties: { email: { type: 'string', format: 'emial' } } },
        }),
      ),
    ).toEqual([]);
  });

  it('judges `formatMinimum` the way the runtime does — the keyword only EXISTS with ajv-formats (#5029)', () => {
    // The case that makes the plugin half of the parity load-bearing rather
    // than tidy. `ajv-formats` registers `formatMinimum`/`formatMaximum` with a
    // metaschema; without the plugin they are unknown keywords, and
    // `strict: false` ignores an unknown keyword silently. So a gate lacking the
    // plugin publishes a malformed `formatMinimum` that the runtime then refuses
    // to compile — the rule ships, is skipped for every record, and this file's
    // whole reason for existing is defeated. A WELL-FORMED use stays green.
    expect(
      ids(
        objectWith({
          type: 'json_schema',
          name: 'window_ok',
          field: 'support_config',
          message: 'm',
          schema: {
            type: 'object',
            properties: { from: { type: 'string', format: 'date', formatMinimum: '2020-01-01' } },
          },
        }),
      ),
    ).toEqual([]);
    // …and the malformed one is refused, which is only possible because the
    // keyword is registered.
    expect(
      ids(
        objectWith({
          type: 'json_schema',
          name: 'window_bad',
          field: 'support_config',
          message: 'm',
          schema: {
            type: 'object',
            properties: { from: { type: 'string', format: 'date', formatMinimum: 42 } },
          },
        }),
      ),
    ).toEqual([VALIDATION_RULE_SCHEMA_UNCOMPILABLE]);
  });

  it('rejects exactly the two artifacts the runtime still skips', () => {
    // The runtime's own fail-open pin (`rule-fail-closed.test.ts` › `#4649 —
    // unchanged neighbours`) uses these two fixtures to record that the WRITE
    // path still waves them through. #4762's ruling leaves that pin standing and
    // closes the authoring door instead — so the same two fixtures must be
    // exactly what this gate refuses to publish.
    expect(ids(objectWith({ type: 'format', name: 'fmt', field: 'tax_id', regex: '([', message: 'bad' }))).toEqual([
      VALIDATION_RULE_REGEX_UNCOMPILABLE,
    ]);
    expect(
      ids(
        objectWith({
          type: 'json_schema',
          name: 'js',
          field: 'support_config',
          schema: { type: 'not-a-type' },
          message: 'bad',
        }),
      ),
    ).toEqual([VALIDATION_RULE_SCHEMA_UNCOMPILABLE]);
  });
});

// ── Wiring: the gate an author actually meets ────────────────────────

describe('validateRuleCompilability — registry wiring', () => {
  it('is a gating registry rule on all three authoring commands', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateRuleCompilability');
    expect(entry, 'validateRuleCompilability must be registered in AUTHORING_RULES').toBeDefined();
    expect(entry!.tier).toBe('gating');
    expect([...entry!.commands].sort()).toEqual([...AUTHORING_COMMANDS].sort());
    for (const command of AUTHORING_COMMANDS) {
      expect(
        authoringRulesFor(command).map((r) => r.name),
        `os ${command} must run validateRuleCompilability`,
      ).toContain('validateRuleCompilability');
    }
  });

  it('reaches the author through runAuthoringRules on every command', () => {
    const normalized = objectWith({
      type: 'format',
      name: 'tax_id_format',
      field: 'tax_id',
      regex: '([',
      message: 'm',
    });
    for (const command of AUTHORING_COMMANDS) {
      const findings = runAuthoringRules(command, { normalized, parsed: normalized });
      expect(
        findings.filter((f) => f.rule === VALIDATION_RULE_REGEX_UNCOMPILABLE),
        `os ${command} must surface the finding`,
      ).toHaveLength(1);
      expect(findings.find((f) => f.rule === VALIDATION_RULE_REGEX_UNCOMPILABLE)!.severity).toBe('error');
    }
  });
});

// ── The alias this rule stopped reading, and why (#5096) ─────────────

/**
 * `objects[].validationRules` was read here as `obj.validations ??
 * obj.validationRules` — the eighth of the family #4984 → #5009 → #5017/PR
 * #5046 has been closing out, and the third file it lands in.
 *
 * The canonical key came FIRST, so on any stack `ObjectStackSchema` can parse
 * the alias limb was unreachable (the schema refuses the key outright, so it is
 * never present in a parsed object). What the limb still did was *claim*, in
 * the source every later reader and every AI authoring metadata against this
 * repo consults, that `objects[].validationRules` is a real authoring surface.
 * That claim is the defect; the behaviour change is nil, and the tests below
 * pin BOTH halves rather than asserting one and assuming the other.
 *
 * Note the direction of the reverse verification, which is #5018's lesson: the
 * canonical key was first, so removing the limb does not *lose* a finding on
 * any valid stack. It loses one only on a stack the schema already refuses by
 * name — where the refusal is the better diagnostic. The old test here
 * (`reads \`validationRules\` too`) asserted exactly the limb being removed and
 * really did fire (1 finding, measured before the change), so it is replaced
 * rather than re-spelled: keeping it green by swapping the key to `validations`
 * would have kept a test whose stated subject no longer exists.
 */
describe('validateRuleCompilability — undeclared keys are the schema’s job, not this rule’s (#5096)', () => {
  const aliasSpelling = {
    objects: [
      {
        name: 'account',
        validationRules: [{ type: 'format', name: 'ein', field: 'tax_id', regex: '([', message: 'm' }],
      },
    ],
  };
  const canonicalSpelling = {
    objects: [
      {
        name: 'account',
        validations: [{ type: 'format', name: 'ein', field: 'tax_id', regex: '([', message: 'm' }],
      },
    ],
  };

  it('`ObjectSchema` declares `validations` and refuses `validationRules` BY NAME', () => {
    const objectKeys = Object.keys(ObjectSchema.shape);
    expect(objectKeys).toContain('validations');
    expect(objectKeys).not.toContain('validationRules');

    // Strict, so this is not a silent strip: the whole object is refused, and
    // the refusal names the replacement key.
    const refusals = unrecognizedKeysIn({
      manifest: MANIFEST,
      objects: [
        {
          name: 'account',
          label: 'Account',
          fields: { tax_id: { type: 'text', label: 'Tax ID' } },
          validationRules: [{ type: 'format', name: 'ein', field: 'tax_id', regex: '([', message: 'm' }],
        },
      ],
    }).join(' ');
    expect(refusals).toMatch(/Unrecognized key\(s\) on this object: `validationRules`/);
    expect(refusals).toMatch(/Did you mean `validationRules` → `validations`\?/);

    // …while the canonical spelling of the same stack parses clean.
    expect(
      ObjectStackSchema.safeParse({
        manifest: MANIFEST,
        objects: [
          {
            name: 'account',
            label: 'Account',
            fields: { tax_id: { type: 'text', label: 'Tax ID' } },
            validations: [{ type: 'format', name: 'ein', field: 'tax_id', regex: '([', message: 'm' }],
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('reads the canonical key only — the alias spelling yields nothing here', () => {
    // The whole finding, on the canonical spelling…
    expect(ids(canonicalSpelling)).toEqual([VALIDATION_RULE_REGEX_UNCOMPILABLE]);
    // …and silence on the spelling the schema refuses. Silence is correct: the
    // author is told by NAME which key to fix, instead of getting a report about
    // a list this gate had to invent a second reading of the spec to find.
    expect(ids(aliasSpelling)).toEqual([]);
  });

  it('is exactly what the alias limb used to answer — the removed behaviour, restated', () => {
    // The limb, rebuilt here so the claim "no valid stack changes verdict" is
    // demonstrated rather than described (#5046's `OLD_CHAIN` pattern).
    const OLD_CHAIN = (stack: Record<string, unknown>) => {
      const objects = (stack.objects as Array<Record<string, unknown>>) ?? [];
      return objects.map((o) => o.validations ?? o.validationRules);
    };
    const NEW_READ = (stack: Record<string, unknown>) =>
      ((stack.objects as Array<Record<string, unknown>>) ?? []).map((o) => o.validations);

    // Canonical spelling: identical, which is the zero-behaviour-change claim.
    expect(OLD_CHAIN(canonicalSpelling)).toEqual(NEW_READ(canonicalSpelling));
    // Alias spelling: the ONLY input where they differ — and it is a stack the
    // schema rejects, so it never reaches this `input: 'parsed'` rule at all.
    expect(OLD_CHAIN(aliasSpelling)).not.toEqual(NEW_READ(aliasSpelling));
    expect(unrecognizedKeysIn({ manifest: MANIFEST, ...aliasSpelling })).not.toEqual([]);
  });
});

/**
 * ── The structural meta-guard (#4992 pattern, #5009/#5018/#5017 shape) ───────
 *
 * Two guards, both scanning the SOURCE rather than the behaviour — deliberately,
 * because an unreachable branch has no behaviour to assert on, which is the
 * whole problem this family keeps rediscovering:
 *
 * 1. **Declared-key guard** — every key this rule reads off a stack, an object
 *    or a validation rule must appear in that surface's own Zod `.shape`, with
 *    `expected` matched EXACTLY so that adding a read (or renaming a loop
 *    variable, which would silently disarm the scan) forces a deliberate visit
 *    to the table. Plus a "covers every receiver" meta-test, so a NEW receiver
 *    cannot carry undeclared reads by simply not being listed.
 *
 * 2. **Reachability guard** — every `findings.push` site is reached by a fixture
 *    that `ObjectStackSchema` parses CLEAN.
 *
 *    That bar is #5018's flat `safeParse`, one notch stricter than the
 *    `unrecognized_keys`-only bar `validate-security-posture.test.ts` had to
 *    settle for, and it is available here because of what this rule judges: a
 *    `regex` is any string and a `schema` any record as far as the spec is
 *    concerned, so an artifact that will not COMPILE is still perfectly
 *    spec-VALID. This gate exists precisely because zod cannot see the defect —
 *    it therefore never needs a fixture zod rejects.
 */
const RULE_SOURCE = readFileSync(new URL('./validate-rule-compilability.ts', import.meta.url), 'utf8');

/**
 * Strip literal TEXT, keeping code. This rule's findings carry long `message` /
 * `hint` prose and a `path` template, and that prose is thick with dotted names
 * that are not property reads at all — `objects.<name>.validations.<rule>.regex`
 * is a config PATH shown to an author, `rule-validator.ts` is a filename. A scan
 * that counted them would need `objects`, `validations` and `validator` excused
 * as "plumbing", which is exactly the kind of padding that makes an excuse list
 * stop meaning anything. `${…}` interpolations ARE reads (`${rule.regex}`) and
 * are kept.
 */
function stripLiteralText(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') {
      const quote = c;
      i++;
      while (i < src.length && src[i] !== quote) i += src[i] === '\\' ? 2 : 1;
      i++;
      out += ' ';
      continue;
    }
    if (c === '`') {
      i++;
      let depth = 0;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (depth === 0) {
          if (src[i] === '`') {
            i++;
            break;
          }
          if (src[i] === '$' && src[i + 1] === '{') {
            depth = 1;
            i += 2;
            out += ' ';
            continue;
          }
          i++;
          continue;
        }
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) {
          i++;
          out += ' ';
          continue;
        }
        out += src[i];
        i++;
      }
      out += ' ';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Comments stripped, string literals intact — for reading declared LITERALS. */
const RULE_CODE_WITH_LITERALS = withPlainReads(RULE_SOURCE).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/** The rule's CODE — comments and literal prose stripped: the guards scan reads. */
const RULE_CODE = stripLiteralText(RULE_CODE_WITH_LITERALS);

/** Distinct property names read off `receiver` in the rule's code. */
function keysReadOff(receiver: string): string[] {
  const re = new RegExp(`\\b${receiver}\\??\\.([A-Za-z_$][\\w$]*)`, 'g');
  return [...new Set([...RULE_CODE.matchAll(re)].map((m) => m[1]))].sort();
}

/**
 * The declared keys of a schema, unwrapping the optional / array / record /
 * lazy / union layers between a collection and its element. A union answers the
 * UNION of its members' keys: a validation rule is exactly one variant, and a
 * key any variant declares is one an author may legitimately write.
 *
 * `lazySchema` wraps schemas in a Proxy whose target is a FUNCTION, so the
 * `typeof` guard admits both — miss that and every lazily-built schema silently
 * answers "declares nothing", which would make this guard vacuous.
 */
function shapeKeysOf(schema: unknown, depth = 0): string[] {
  const s = schema as { shape?: Record<string, unknown>; _def?: Record<string, unknown>; unwrap?: () => unknown };
  if (!s || (typeof s !== 'object' && typeof s !== 'function') || depth > 12) return [];
  if (s.shape) return Object.keys(s.shape);
  const d = (s._def ?? {}) as Record<string, unknown>;
  if (d.type === 'union' && Array.isArray(d.options)) {
    return [...new Set((d.options as unknown[]).flatMap((o) => shapeKeysOf(o, depth + 1)))];
  }
  const getter = d.getter as (() => unknown) | undefined;
  for (const next of [d.innerType, d.element, d.valueType, getter?.(), d.in, d.out]) {
    const r = shapeKeysOf(next, depth + 1);
    if (r.length) return r;
  }
  if (typeof s.unwrap === 'function') return shapeKeysOf(s.unwrap(), depth + 1);
  return [];
}

/**
 * Receivers whose keys are NOT a spec `.shape`, and why. An explicit, reasoned
 * list rather than "whatever the table forgot": a receiver that drops out of the
 * table silently is how an undeclared read gets back in.
 */
const NOT_SCHEMA_RECEIVERS: Record<string, string> = {
  err: 'a caught `Error` — `.message` is the JS builtin.',
  import: '`import.meta.url`, the ESM builtin `loadAjv` anchors `createRequire` on.',
  process: '`process.cwd()`, a Node global — the CJS-build fallback anchor.',
};

const READ_SURFACES: Array<{ receiver: string; expected: string[]; declaredBy: string; keys: () => string[] }> = [
  {
    receiver: 'stack',
    expected: ['objects'],
    declaredBy: 'ObjectStackSchema',
    keys: () => Object.keys(ObjectStackSchema.shape),
  },
  {
    // `validationRules` is absent, and that is the #5096 fix.
    receiver: 'obj',
    expected: ['name', 'validations'],
    declaredBy: 'ObjectSchema',
    keys: () => Object.keys(ObjectSchema.shape),
  },
  {
    receiver: 'rule',
    expected: ['name', 'regex', 'schema', 'type'],
    declaredBy: 'ObjectSchema.validations[] (the ValidationRuleSchema union)',
    keys: () => shapeKeysOf(ObjectSchema.shape.validations),
  },
];

describe('validateRuleCompilability — reads only keys the spec declares (meta-test, #5096)', () => {
  it.each(READ_SURFACES)('every key read off `$receiver` is declared by $declaredBy', (surface) => {
    const read = keysReadOff(surface.receiver);
    expect(read).toEqual(surface.expected);
    const declared = surface.keys();
    expect(declared.length, `${surface.declaredBy} resolved to no keys — the guard would be vacuous`).toBeGreaterThan(0);
    expect(read.filter((k) => !declared.includes(k))).toEqual([]);
  });

  it('the COMPUTED `rule[branch]` reads are declared too — the dotted scan cannot see them', () => {
    // `flattenRules` descends via `rule[branch]` over a literal list, so the
    // regex scan above is blind to `then` / `otherwise`. Read the literal out of
    // the source and check it the same way, or this rule's most interesting
    // reads would sit outside every guard in this file.
    const literal = /for \(const branch of \[([^\]]*)\] as const\)/.exec(RULE_CODE_WITH_LITERALS);
    expect(literal, 'flattenRules no longer iterates a literal branch list — re-check this guard').not.toBeNull();
    const branches = [...literal![1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(branches).toEqual(['otherwise', 'then']);
    const declared = shapeKeysOf(ObjectSchema.shape.validations);
    expect(branches.filter((b) => !declared.includes(b))).toEqual([]);
  });

  it('covers every receiver in the source that is not explicitly excused', () => {
    // Without this, a NEW receiver (a new loop variable over a new collection)
    // would carry undeclared reads with nothing to notice — the table only
    // guards what the table lists.
    const receivers = [...new Set([...RULE_CODE.matchAll(/\b([a-z][\w$]*)\??\.[A-Za-z_$]/g)].map((m) => m[1]))];
    const tabled = new Set([...READ_SURFACES.map((r) => r.receiver), ...Object.keys(NOT_SCHEMA_RECEIVERS)]);
    // Locals whose "keys" are JS methods / this file's own plumbing, not
    // metadata. `walked` and `names` are the two accumulators #5178 added when
    // the rule walk and the registered-format vocabulary became shared handles
    // (`walkObjectValidationRules`, `registeredFormatNames`) — array `.push` /
    // `.length` / `.sort`, never a key off authored metadata. [#22161] `text`,
    // `echo`, `lead` and `violations` are the verdict helpers' strings — a
    // compiler's refusal and the prefixes cut off it (`regexRefusal`,
    // `schemaRefusal`): `.startsWith` / `.slice` / `.split` / `.length`.
    const PLUMBING = new Set(['findings', 'out', 'walked', 'names', 'text', 'echo', 'lead', 'violations']);
    expect(receivers.filter((r) => !tabled.has(r) && !PLUMBING.has(r))).toEqual([]);

    // …and no excuse outlives the read it excuses. A stale name in either list
    // is a hole a future receiver can walk through under a familiar alias, and
    // is also how an excuse list quietly becomes decorative.
    const present = new Set(receivers);
    expect(
      [...Object.keys(NOT_SCHEMA_RECEIVERS), ...PLUMBING].filter((r) => !present.has(r)),
      'these names are excused but no longer read anything — drop them',
    ).toEqual([]);
  });
});

/**
 * ── Reachability: every branch is reachable from a stack the spec ACCEPTS ────
 */
function pushedRuleIds(): string[] {
  const sites = RULE_CODE.split('findings.push({').slice(1);
  return sites.map((block, i) => {
    const ruleConst = /rule:\s*([A-Z_][A-Z0-9_]*)/.exec(block)?.[1];
    if (!ruleConst) throw new Error(`findings.push site #${i} has no literal \`rule:\` — the guard cannot map it`);
    const id = RULE_IDS[ruleConst];
    if (!id) throw new Error(`findings.push site #${i} emits unknown rule id \`${ruleConst}\``);
    return id;
  });
}

const RULE_IDS: Record<string, string> = {
  VALIDATION_RULE_REGEX_UNCOMPILABLE,
  VALIDATION_RULE_SCHEMA_UNCOMPILABLE,
};

/** A full, spec-VALID stack carrying the given validation rules. */
const parseableStackWith = (...validations: unknown[]) => ({
  manifest: MANIFEST,
  objects: [
    {
      name: 'account',
      label: 'Account',
      fields: {
        tax_id: { type: 'text', label: 'Tax ID' },
        support_config: { type: 'json', label: 'Support Config' },
      },
      validations,
    },
  ],
});

const REACHABILITY_CORPUS: Array<{ label: string; stack: Record<string, unknown> }> = [
  {
    label: 'regex-uncompilable (top level)',
    stack: parseableStackWith({ type: 'format', name: 'tax_id_format', field: 'tax_id', regex: '([', message: 'm' }),
  },
  {
    label: 'json-schema-uncompilable (top level)',
    stack: parseableStackWith({
      type: 'json_schema',
      name: 'support_config_shape',
      field: 'support_config',
      schema: { type: 'not-a-type' },
      message: 'm',
    }),
  },
  {
    label: 'both, nested in a `conditional` branch',
    stack: parseableStackWith({
      type: 'conditional',
      name: 'churn_reason_consistency',
      when: "record.status == 'churned'",
      message: 'm',
      then: { type: 'format', name: 'churn_code_shape', field: 'tax_id', regex: 'a{2,1}', message: 'm' },
      otherwise: {
        type: 'json_schema',
        name: 'config_shape',
        field: 'support_config',
        schema: { required: 'tier' },
        message: 'm',
      },
    }),
  },
];

describe('validateRuleCompilability — every branch is reachable from a PARSING stack (meta-test, #5096)', () => {
  it.each(REACHABILITY_CORPUS)('$label: the fixture is spec-valid', ({ stack }) => {
    const result = ObjectStackSchema.safeParse(stack);
    expect(
      result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    ).toEqual([]);
  });

  it('maps every `findings.push` site in the source', () => {
    expect(pushedRuleIds()).toHaveLength(2);
  });

  it('reaches every `findings.push` site from that corpus — through the PARSED stack', () => {
    // Parsed, not raw: the corpus has to reach these sites as the rule actually
    // receives them on the compile path (`input: 'parsed'`). A fixture that only
    // works pre-parse would prove nothing about the gate authors meet.
    const emitted = new Set(
      REACHABILITY_CORPUS.flatMap(({ stack }) =>
        validateRuleCompilability(ObjectStackSchema.parse(stack)).map((f) => f.rule),
      ),
    );
    expect([...emitted].sort()).toEqual([...new Set(pushedRuleIds())].sort());
  });
});

describe('[#22161] one-line verdicts — the two compile ids', () => {
  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    // The coverage control first: each id fired at least once, so the shape
    // assertion below cannot pass over an empty record.
    expect([...new Set(fired.map((f) => f.rule))].sort()).toEqual([...COMPILE_IDS].sort());
    for (const f of fired) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('a regex refusal V8 does not spell the usual way is quoted whole', () => {
    // The source is cut only when the engine's text starts with the exact echo
    // of it; nothing else is parsed out of the refusal.
    const [f] = validateRuleCompilability(
      objectWith({ type: 'format', name: 'fmt', field: 'tax_id', regex: '(?<a>x)(?<a>y)', message: 'm' }),
    );
    expect(f.message).toContain('(Duplicate capture group name)');
    expect(f.message).not.toContain('(?<a>x)');
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [VALIDATION_RULE_REGEX_UNCOMPILABLE]: ['`checkFormat`', 'new RegExp(rule.regex)', 'skipped', 'enforces nothing on any record, forever', 'no flags'],
    [VALIDATION_RULE_SCHEMA_UNCOMPILABLE]: ['`checkJsonSchema`', 'new Ajv({ allErrors: true, strict: false })', '`ajv-formats`', 'duplicate `$id`', 'counts the rest'],
  };

  it('covers exactly the two ids', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...COMPILE_IDS].sort());
  });

  it.each([...COMPILE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    expect(explainRule(rule), `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanationOf(rule);
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 15: the `fix:` line of the two ids. Each names its remedy in
// one line; the escaped spellings, the named formats, and the shapes the common
// JSON Schema keywords take are the explanations'.
describe('[#22161] one-line fixes — the two compile ids', () => {
  it('every `fix:` line the cases above fired is one line of at most 200 characters', () => {
    // Coverage control: both ids fired.
    expect([...new Set(fired.map((f) => f.rule))].sort()).toEqual([...COMPILE_IDS].sort());
    for (const f of fired) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint, f.rule).not.toMatch(/\babove\b/);
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('the regex line quotes the source and names both ways out', () => {
    const [f] = validateRuleCompilabilityUnrecorded(
      objectWith({ type: 'format', name: 'fmt', field: 'tax_id', regex: '([', message: 'm' }),
    );
    expect(f.hint).toBe(
      "Fix the pattern so `new RegExp('([')` compiles (escape a literal `(`, `[` or `\\`), or drop `regex` and " +
        'use a named `format`',
    );
  });

  const MOVED_FROM_FIX: Record<string, readonly string[]> = {
    [VALIDATION_RULE_REGEX_UNCOMPILABLE]: ['`\\\\(`, `\\\\[` and `\\\\\\\\`', "`'^\\\\d{2}-\\\\d{7}$'`"],
    [VALIDATION_RULE_SCHEMA_UNCOMPILABLE]: ['`required` an array of strings', 'every `$ref` must resolve', 'MALFORMED standard keyword'],
  };

  it.each([...COMPILE_IDS])('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const text = explanationOf(rule);
    for (const fact of MOVED_FROM_FIX[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });

  it("the regex explanation's named formats are the schema's `format` enum, in order", () => {
    // The explanation module imports nothing, so it spells the list out; this
    // holds it to `FormatValidationSchema`.
    const formats = (FormatValidationSchema.shape.format.unwrap() as { options: readonly string[] }).options;
    expect(formats.length).toBeGreaterThan(0);
    const spelled = `${formats.slice(0, -1).map((f) => `\`${f}\``).join(', ')} or \`${formats[formats.length - 1]}\`.`;
    expect(explanationOf(VALIDATION_RULE_REGEX_UNCOMPILABLE)).toContain(`name a \`format\` instead: ${spelled}`);
  });

  it('the json_schema explanation names every JSON Schema primitive type', () => {
    const text = explanationOf(VALIDATION_RULE_SCHEMA_UNCOMPILABLE);
    for (const t of ['null', 'boolean', 'object', 'array', 'number', 'string', 'integer']) {
      expect(text, t).toContain(`\`${t}\``);
    }
  });
});

describe('#33217 — the regex and JSON-schema checks reach the validation rules an object extension adds', () => {
  /** The extended object, as the door's live universe carries it. */
  const target = {
    name: 'fx_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: {
      code: { type: 'text', label: 'Code' },
      config: { type: 'json', label: 'Config' },
    },
  };
  const BAD_REGEX = { name: 'code_shape', type: 'format', field: 'code', regex: '([', message: 'Refused.' };
  const BAD_SCHEMA = { name: 'config_shape', type: 'json_schema', field: 'config', schema: { type: 'not-a-type' }, message: 'Refused.' };
  const BAD_FORMAT_NAME = {
    name: 'config_email', type: 'json_schema', field: 'config', message: 'Refused.',
    schema: { type: 'object', properties: { e: { type: 'string', format: 'emial' } } },
  };
  const GOOD = [
    { name: 'code_ok', type: 'format', field: 'code', regex: '^[A-Z]{3}$', message: 'Refused.' },
    { name: 'config_ok', type: 'json_schema', field: 'config', message: 'Refused.', schema: { type: 'object', properties: { e: { type: 'string', format: 'email' } } } },
  ];
  const ARTIFACT_IDS = [VALIDATION_RULE_REGEX_UNCOMPILABLE, VALIDATION_RULE_SCHEMA_UNCOMPILABLE, VALIDATION_RULE_SCHEMA_UNKNOWN_FORMAT];
  const extension = (validations: unknown[]) => ({ extend: 'fx_ticket', fields: { note__c: { type: 'text', label: 'Note' } }, validations });
  const located = (fs: readonly { rule: string; where: string; path: string }[]) =>
    fs.filter((f) => ARTIFACT_IDS.includes(f.rule)).map((f) => ({ rule: f.rule, where: f.where, path: f.path }));
  const atBuild = (stack: Record<string, unknown>) => located(runAuthoringRules('build', { normalized: stack, parsed: stack }));
  const atDoor = (item: unknown, objects: unknown[] = [target]) => {
    const result = runRuntimeAuthoringRules({ type: 'object_extension', item, context: { objects } });
    return { result, errors: located(result.errors), advisories: located(result.advisories) };
  };
  const ENTRY = "object 'fx_ticket' · objectExtensions[0]";

  it('both rules are on the object_extension door, and still on the object door', () => {
    for (const type of ['object', 'object_extension']) {
      expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toEqual(expect.arrayContaining(['validateRuleCompilability', 'validateRuleSchemaFormats']));
    }
  });

  it('⭐ LIT — an invalid `regex`, an uncompilable `schema` and a misspelt format name an extension adds are each REFUSED at the build, at the entry', () => {
    expect(atBuild({ objects: [target], objectExtensions: [extension([BAD_REGEX, BAD_SCHEMA, BAD_FORMAT_NAME])] })).toEqual([
      { rule: VALIDATION_RULE_REGEX_UNCOMPILABLE, where: `${ENTRY} · validation 'code_shape'`, path: 'objectExtensions[0].validations.code_shape.regex' },
      { rule: VALIDATION_RULE_SCHEMA_UNCOMPILABLE, where: `${ENTRY} · validation 'config_shape'`, path: 'objectExtensions[0].validations.config_shape.schema' },
      { rule: VALIDATION_RULE_SCHEMA_UNKNOWN_FORMAT, where: `${ENTRY} · validation 'config_email'`, path: 'objectExtensions[0].validations.config_email.schema#/properties/e/format' },
    ]);
  });

  it('⭐ LIT — each is REFUSED at the object_extension publish door with the build\'s finding, byte for byte', () => {
    for (const rule of [BAD_REGEX, BAD_SCHEMA, BAD_FORMAT_NAME]) {
      const item = extension([rule]);
      const door = atDoor(item);
      const build = runAuthoringRules('build', { normalized: { objects: [target], objectExtensions: [item] }, parsed: { objects: [target], objectExtensions: [item] } })
        .filter((f) => ARTIFACT_IDS.includes(f.rule));
      expect(build, rule.name).toHaveLength(1);
      expect(door.result.errors.filter((f) => ARTIFACT_IDS.includes(f.rule)), JSON.stringify(door.result)).toEqual(build);
      expect(door.advisories).toEqual([]);
    }
  });

  it('⭐ LIT — a `conditional` branch an extension adds is judged too, located at the branch', () => {
    const item = extension([{ name: 'outer', type: 'conditional', when: 'record.code != null', message: 'Refused.', then: BAD_REGEX }]);
    const expected = [{
      rule: VALIDATION_RULE_REGEX_UNCOMPILABLE,
      where: `${ENTRY} · validation 'outer' → 'code_shape'`,
      path: 'objectExtensions[0].validations.outer.then.code_shape.regex',
    }];
    expect(atBuild({ objects: [target], objectExtensions: [item] })).toEqual(expected);
    expect(atDoor(item).errors).toEqual(expected);
  });

  it('⭐ PARITY — the same rule ids the object\'s own rules get, the object\'s own location unchanged', () => {
    const own = { ...target, validations: [BAD_REGEX, BAD_SCHEMA, BAD_FORMAT_NAME] };
    const ownFindings = atBuild({ objects: [own] });
    expect(ownFindings.map((f) => [f.where, f.path])).toEqual([
      ["object 'fx_ticket' · validation 'code_shape'", 'objects.fx_ticket.validations.code_shape.regex'],
      ["object 'fx_ticket' · validation 'config_shape'", 'objects.fx_ticket.validations.config_shape.schema'],
      ["object 'fx_ticket' · validation 'config_email'", 'objects.fx_ticket.validations.config_email.schema#/properties/e/format'],
    ]);
    const extFindings = atBuild({ objects: [target], objectExtensions: [extension([BAD_REGEX, BAD_SCHEMA, BAD_FORMAT_NAME])] });
    expect(extFindings.map((f) => f.rule)).toEqual(ownFindings.map((f) => f.rule));
  });

  it('⭐ CONTROL — a valid regex and a valid schema an extension adds pass at the build and the door', () => {
    const item = extension(GOOD);
    expect(atBuild({ objects: [target], objectExtensions: [item] })).toEqual([]);
    const door = atDoor(item);
    expect(door.errors, JSON.stringify(door.result)).toEqual([]);
    expect(door.result.rulesRun).toEqual(expect.arrayContaining(['validateRuleCompilability', 'validateRuleSchemaFormats']));
  });

  it('a rule a SIBLING package\'s extension adds is located at its body; an extension of an undeclared object is judged all the same', () => {
    const stack = {
      objects: [target],
      packages: [{ manifest: { objects: [target] } }, { manifest: { objectExtensions: [extension([BAD_REGEX])] } }],
    };
    expect(atBuild(stack)).toEqual([{
      rule: VALIDATION_RULE_REGEX_UNCOMPILABLE,
      where: "object 'fx_ticket' · packages[1].manifest.objectExtensions[0] · validation 'code_shape'",
      path: 'packages[1].manifest.objectExtensions[0].validations.code_shape.regex',
    }]);
    expect(atDoor(extension([BAD_REGEX]), []).errors.map((f) => f.rule)).toEqual([VALIDATION_RULE_REGEX_UNCOMPILABLE]);
  });

  it('the target\'s own broken rule, carried by the door\'s live objects, is not the extension write\'s to answer for', () => {
    const broken = { ...target, validations: [BAD_REGEX] };
    const door = atDoor(extension(GOOD), [broken]);
    expect(door.errors, JSON.stringify(door.result)).toEqual([]);
  });

  it('CONTROL — the object save door still refuses the object\'s own invalid regex, at the object', () => {
    const result = runRuntimeAuthoringRules({ type: 'object', item: { ...target, validations: [BAD_REGEX] }, context: { objects: [] } });
    expect(located(result.errors)).toEqual([{
      rule: VALIDATION_RULE_REGEX_UNCOMPILABLE,
      where: "object 'fx_ticket' · validation 'code_shape'",
      path: 'objects.fx_ticket.validations.code_shape.regex',
    }]);
  });
});
