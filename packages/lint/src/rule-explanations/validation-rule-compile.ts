// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Validation rules that compile at publish time ───────────────────────────
// `validate-rule-compilability.ts` and `validate-rule-schema-formats.ts`: the
// write path's fail-open skip and the runtime's ajv environment are shared,
// so each is written ONCE below. The compile verdicts share their closing
// clause in the rule file (`SKIPPED_ON_EVERY_WRITE`).

/** What the write path does with a rule whose artifact does not compile — the two compile ids. */
const VALIDATION_RULE_FAIL_OPEN =
  'On the write path (`rule-validator.ts`), `checkFormat` builds a `format` rule\'s `regex` with ' +
  '`new RegExp(rule.regex)` and `checkJsonSchema` compiles a `json_schema` rule\'s `schema` with ajv, ' +
  'each inside a `try/catch` whose catch logs "… — skipped" and returns no error. A rule whose artifact ' +
  'does not compile is therefore declared, listed in the metadata and in every listing of what protects ' +
  'the object, and enforces nothing on any record, forever; one WARN line in the server log is the only ' +
  'trace. Both artifacts are static, so the rule refuses them before they ship. Rules nested in a ' +
  '`conditional`\'s `then` / `otherwise` are judged too: they reach the same checks.';

/** The ajv the runtime compiles with, mirrored by the gate — the two `json_schema` ids. */
const RUNTIME_AJV_ENVIRONMENT =
  'The runtime compiles every `json_schema` rule with one shared ajv: `new Ajv({ allErrors: true, ' +
  'strict: false })` plus the `ajv-formats` plugin. The gate builds the same environment (its test pins ' +
  'both halves against `rule-validator.ts`), so it never invents a verdict the runtime does not share: ' +
  '`strict: false` lets an author\'s vendor keywords through, and `ajv-formats` registers the format ' +
  'names and the `formatMinimum` / `formatMaximum` keywords.';

export const VALIDATION_RULE_REGEX_UNCOMPILABLE_EXPLANATION: RuleExplanation = {
  rule: 'validation-rule-regex-uncompilable',
  covers: 'what the write path does with a regex that does not compile',
  paragraphs: [
    VALIDATION_RULE_FAIL_OPEN,
    'The pattern is compiled exactly as `checkFormat` compiles it — `new RegExp(source)`, no flags — and ' +
      'the verdict quotes the engine\'s reason; the `fix:` line quotes the source. The source is a STRING, ' +
      'so a backslash in it is written twice in TypeScript.',
    'To fix it, escape a literal `(`, `[` or `\\`: in TypeScript source that is `\\\\(`, `\\\\[` and ' +
      '`\\\\\\\\`, and a pattern such as `^\\d{2}-\\d{7}$` is written `\'^\\\\d{2}-\\\\d{7}$\'`. A rule that only ' +
      'checks a common shape can drop `regex` and name a `format` instead: ' +
      // Held equal to `FormatValidationSchema`'s `format` enum by the rule's test.
      '`email`, `url`, `phone` or `json`.',
  ],
};

export const VALIDATION_RULE_JSON_SCHEMA_UNCOMPILABLE_EXPLANATION: RuleExplanation = {
  rule: 'validation-rule-json-schema-uncompilable',
  covers: 'what the write path does with a schema ajv refuses',
  paragraphs: [
    VALIDATION_RULE_FAIL_OPEN,
    RUNTIME_AJV_ENVIRONMENT,
    'Under `allErrors: true` a schema that fails ajv\'s metaschema lists every violation; the verdict ' +
      'quotes the first, which names the offending keyword, and counts the rest.',
    'Each schema is compiled on a fresh instance, so a duplicate `$id` between two deployed rules — an ' +
      'outcome that depends on which schema the runtime happened to compile first — is not judged here. ' +
      'A misspelled `format` name compiles in both environments; that is ' +
      '`validation-rule-json-schema-unknown-format`\'s verdict, not this one\'s.',
    'To fix it, correct the keyword the verdict names. The usual offenders: `type` must be one of ' +
      '`null`, `boolean`, `object`, `array`, `number`, `string` or `integer` (or an array of those), ' +
      '`required` an array of strings, and every `$ref` must resolve. A vendor keyword is fine, because ' +
      'the runtime runs `strict: false`; a MALFORMED standard keyword is not.',
  ],
};

export const VALIDATION_RULE_JSON_SCHEMA_UNKNOWN_FORMAT_EXPLANATION: RuleExplanation = {
  rule: 'validation-rule-json-schema-unknown-format',
  covers: 'why an unregistered format name enforces nothing',
  paragraphs: [
    RUNTIME_AJV_ENVIRONMENT,
    'Under `strict: false` an unregistered `format` name is not an error: ajv logs ' +
      '`unknown format "NAME" ignored in schema at path …` once at compile time and DROPS the keyword — in ' +
      'the write path and at the publish gate alike. The schema compiles, the rule ships and runs on every ' +
      'write, its other keywords (`type`, `required`) are enforced, and this constraint is enforced on no ' +
      'record, ever. The record is ACCEPTED, the silent direction, so nothing downstream reports the gap.',
    'The rule\'s registered names are read off a live instance of that ajv, never a list written into the ' +
      'rule, so it follows `ajv-formats` across an upgrade. Names are case-sensitive and hyphenated ' +
      '(`date-time`, not `datetime`); the `fix:` line names the nearest registered one.',
    // Held equal to `registeredFormatNames()` by `validate-rule-schema-formats.test.ts`.
    'The registered names (the default `ajv-formats` set, the one `rule-validator.ts` registers so that a ' +
      '`format` is enforced on every write): binary, byte, date, date-time, double, duration, email, float, ' +
      'hostname, int32, int64, ipv4, ipv6, iso-date-time, iso-time, json-pointer, json-pointer-uri-fragment, ' +
      'password, regex, relative-json-pointer, time, uri, uri-reference, uri-template, url, uuid.',
    'If you meant a constraint ajv has no format for, express it with `pattern` instead: a regex is ' +
      'enforced, an unknown format name is not.',
    'Only positions JSON Schema defines as subschemas are walked (`properties`, `items`, `$defs`, ' +
      '`allOf` / `anyOf` / `oneOf`, `if` / `then` / `else` and the rest), because those are the places ' +
      'ajv applies the keyword; a `format` inside `default`, `const`, `enum` or `examples` is data. A ' +
      'non-string `format` is the compile gate\'s refusal (`validation-rule-json-schema-uncompilable`), ' +
      'not this rule\'s.',
  ],
};
