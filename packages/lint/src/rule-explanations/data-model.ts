// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Data-model rules (`data-model-rules.ts`) ───────────────────────────────
// The three ADR-0120 uniqueness ids run on `os validate` and `os build` as
// registry entries and on `os lint` through `lintDataModel`; the sweep ids
// below are `lintDataModel`'s own.

/** The ADR-0120 scope words, as the two uniqueness spellings read them (both write it out). */
const UNIQUE_SCOPE_WORDS =
  'ADR-0120 gives uniqueness three scope words: `\'organization\'`, one holder per organization, ' +
  '`\'company\'`, one per company by the company the record names, and `\'global\'`, ' +
  'installation-wide. On a FIELD, bare `unique: true` is the positional synonym of ' +
  '`\'organization\'` and stays valid; on a declared INDEX the same spelling states no scope, and ' +
  'is judged as `\'global\'`.';

/** Where the `lintDataModel` sweep ids are reported (each entry writes it out). */
const DATA_MODEL_SWEEP_REACH =
  'Reach: `os lint` and the metadata-generation rubric run this rule, and nothing else does — it ' +
  'is not an `os validate` / `os build` rule and does not run at the metadata save door, so its ' +
  'severity moves `os lint`\'s exit code and the rubric\'s score, never a publish verdict.';

export const UNIQUE_LEGACY_ORGANIZATION_COMPOSITE_EXPLANATION: RuleExplanation = {
  rule: 'unique/legacy-organization-composite',
  covers: 'what a hand-written organization composite enforces',
  paragraphs: [
    'A declared unique index that lists the organization column itself — `organization_id`, or the ' +
      'object\'s `tenancy.tenantField` — is the hand-written per-organization composite that ' +
      'predates the scope vocabulary (ADR-0120 S6). It reads as "unique per organization" but ' +
      'materializes as a plain composite, and SQL UNIQUE is NULL-distinct: it enforces nothing on a ' +
      'row whose organization column is NULL — every row a 17.x single-organization deployment ' +
      'wrote. Since ADR-0131 D9 a new row carries its organization wherever the organization object ' +
      'is registered, so what the gap still admits there is that residue; a composition that ' +
      'registers no organization object still writes rows whose organization column is NULL.',
    'Respelled `unique: \'organization\'`, the NULL rows become one bucket ' +
      '(`COALESCE(organization_id, \'__global__\')`) that is unique among themselves, which is what ' +
      'closes the hole. The respelling keeps `fields` exactly as they are: the driver makes the listed ' +
      'organization column NULL-safe in place rather than prepending a second organization key part, ' +
      'so `[organization_id, email]` then really is "one email per organization".',
    'Opting in is a physical tightening. It surfaces as a `recreate_index` drift op gated by the ' +
      'duplicate pre-flight probe (ADR-0120 D4), so pre-existing duplicate NULL-organization rows ' +
      'block it with a report rather than failing a boot.',
    'Advisory, and never auto-fixed (ADR-0120 D5c): the legacy spelling stays valid indefinitely ' +
      'and forces no drift, and opting in is a real physical tightening that goes through the D4 ' +
      'ceremony, because rows the void constraint admitted may still be there. Not reported: ' +
      '`unique: \'organization\'` itself, and a unique on the organization column alone, which is ' +
      'not a composite.',
  ],
};

export const UNIQUE_UNSCOPED_DECLARED_INDEX_EXPLANATION: RuleExplanation = {
  rule: 'unique/unscoped-declared-index',
  covers: 'why a declared unique index must state its scope',
  paragraphs: [
    'Bare `unique: true` on a declared index states no scope (ADR-0120 D5a). It built the index ' +
      'over exactly its `fields` — installation-wide — while reading like "unique per ' +
      'organization", so on an organization-scoped object a value one organization holds refused ' +
      'the same value in every other. The rule fires on the spelling alone, with no tenancy ' +
      'inference: `organization_id` is kernel-injected at registration, so a guess from the ' +
      'authored fields would be wrong half the time.',
    UNIQUE_SCOPE_WORDS,
    'Protocol 18 refuses the spelling (ADR-0120 D7) through two channels. The schema ' +
      '(`IndexSchema.unique`) refuses it at every door that parses — `os validate`, `os build`, ' +
      '`ObjectSchema.create` and the runtime save door — and this rule refuses it where nothing ' +
      'parses: `os lint`, which judges the normalized stack. Stored metadata that still carries it ' +
      'converts to `unique: \'global\'`, which builds the same physical index.',
    'Either word is a complete fix. `\'global\'` keeps the index exactly as bare `true` built it; ' +
      '`\'organization\'` makes the driver prepend the NULL-safe organization key part at ' +
      'registration, so each organization may hold the value once. ' +
      'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ],
};

export const UNIQUE_COMPANY_WITHOUT_COMPANY_EXPLANATION: RuleExplanation = {
  rule: 'unique/company-without-company',
  covers: 'where unique per company can be declared',
  paragraphs: [
    '`unique: \'company\'` compares records by the company each one names in the platform\'s column ' +
      '`owning_company_id` (ADR-0120, the note of 2026-12-27). The platform adds that column where a ' +
      'record has a user owner (`ownership: \'user\'`, the default) and it stores the table: not on ' +
      'another `ownership`, a managed or `sys_` object, an object with `systemFields: false`, or an ' +
      '`external` one. There the declaration has nothing to compare by, and it is refused, never ' +
      'narrowed to another scope.',
    'Two fixes. `unique: \'organization\'` keeps one holder per organization. Making the records ' +
      'user-owned gives them a company. Use `\'company\'` for a number each company\'s own system ' +
      'issues, such as an ERP invoice number; a name, an email address or a tax number belongs to the ' +
      'whole organization.',
    'The object\'s parse refuses it at `os validate`, `os build` and the save door, and this rule ' +
      'where nothing parses, under `os lint`. An extension is judged against the object it extends ' +
      'where the stack holds that object; elsewhere the registry judges it at the merge, builds no ' +
      'index for it and names it in the log.',
  ],
};

export const UNIQUE_DOUBLE_DECLARATION_EXPLANATION: RuleExplanation = {
  rule: 'unique/double-declaration',
  covers: 'how a field unique and an index unique combine',
  paragraphs: [
    'One column carries both a field-level `unique` and a declared single-column unique index, and ' +
      'the two are judged in the scope vocabulary (ADR-0120 D5b), from the two spellings alone with ' +
      'no tenancy inference.',
    UNIQUE_SCOPE_WORDS,
    'Different scopes CONTRADICT: the wider index is physically stricter and wins, so ' +
      'the narrower constraint can never be tripped and one of the two declared intents is ' +
      'silently dead. Installation-wide is wider than per organization, and that wider than per company. The same scope on both sides is REDUNDANT — the same index declared twice — ' +
      'and dropping one gives the intent a single home.',
    'Either way the fix leaves one spelling. Installation-wide uniqueness is `unique: \'global\'`, on ' +
      'the field or on the declared index; per-organization uniqueness is `unique: \'organization\'`, ' +
      'preferably field-level on the column, or on the declared index; per-company uniqueness is ' +
      '`unique: \'company\'`, the same way.',
    'A composite declared index is not judged here: listing the organization column is the legacy ' +
      'organization spelling, `unique/legacy-organization-composite`\'s question. Advisory: the ' +
      'stack is well-defined, and the cost is an intent that never takes effect.',
  ],
};

export const RELATIONSHIP_MASTER_DETAIL_REQUIRED_EXPLANATION: RuleExplanation = {
  rule: 'relationship/master-detail-required',
  covers: 'why a master_detail reference must be required',
  paragraphs: [
    'A detail record cannot exist without its master, so a `master_detail` reference should be ' +
      '`required: true`. On most objects nothing at runtime refuses a detail saved without one, so ' +
      'there the rule is a warning.',
    'On a `sharingModel: \'controlled_by_parent\'` object it is an error. Such an object derives ALL ' +
      'of its record access through the master reference (ADR-0055), and the derived read filter — ' +
      '`masterFK IN (accessible master ids)` — never matches an empty master, so a detail saved ' +
      'without one is readable by nobody and refused on every later write. Record validation never ' +
      'checks a field that is not `required`, and skips `readonly` and `system` fields before its ' +
      'required check, so on the three shapes reported — `required` absent, or false beside another ' +
      '`master_detail`, ' +
      '`required: true` with `readonly: true`, and `required: true` with `system: true` — the ' +
      'security gate (`assertControlledByParentWrite`) is the only thing refusing such an insert.',
    'One spelling passes: the object\'s ONLY `master_detail`, declared `required: false`, is an ' +
      'optional master (ADR-0055 §1 as amended). A detail row with an empty master reference is read ' +
      'by its owner (`owner_id`) and by a holder of View All on the detail, by nobody else; a row ' +
      'that names a master is read through it as before. (The security gate still refuses a write ' +
      'that leaves the reference empty.) `readonly` or `system` on it is ' +
      'still reported. An omitted `required` is reported on every `master_detail`: the spec parse ' +
      'reads the parsed `false` and admits it as the optional master, while `ObjectSchema.create()` ' +
      'forces it to `true`, so one source would mean two things. Write `required: true` (every detail ' +
      'names its master) or `required: false` (a detail may name none).',
    'Every `master_detail` field of such an object is judged, not only the one the runtime resolves ' +
      'as the master: that is the scope `ObjectSchema.create()` enforces when it forces an omitted ' +
      '`required` to `true` and refuses an explicit `required: false` beside another `master_detail`. ' +
      'The spec parse also refuses every shape that leaves the object without exactly one writable ' +
      'master, so `os validate`, `os build` and the save door stop there; a shape on a second, ' +
      'non-required `master_detail` beside the master is this rule\'s report alone. One finding per ' +
      'field, located at its first defect.',
    DATA_MODEL_SWEEP_REACH,
  ],
};

/**
 * Where R13 runs since it became a gate — `lintSummaryRollups`, on all three
 * commands and the runtime publish gate's `object` writes.
 */
const ROLLUP_GATE_REACH =
  'Reach: `os validate`, `os build`, `os lint` and the metadata write door\'s publish gate (an ' +
  'object saved active, or a draft published) all refuse it. A draft save is still stored, and its ' +
  '`_diagnostics` reads `valid: false` with this finding until it is fixed. A stored object already ' +
  'in violation keeps loading; it is refused at its next publish.';

export const ROLLUP_NON_NUMERIC_AGGREGAND_EXPLANATION: RuleExplanation = {
  rule: 'rollup/non-numeric-aggregand',
  covers: 'which child field a roll-up function can aggregate',
  paragraphs: [
    'A `summary` field persists its roll-up\'s answer, and its value contract is a finite number: ' +
      '`summary` is a member of the spec\'s `NUMERIC_VALUE_TYPES`. `min` and `max` answer with a ' +
      'value of the CHILD field\'s own type, and the engine stores the driver\'s answer verbatim, so ' +
      'an ordinary "latest shipment" roll-up — `max` over a `datetime` child — computes an instant ' +
      'into a number column. Their accepted children are the numeric value types and the boolean ones, ' +
      'which aggregate as numbers on every backend. This is deliberately not the analytics aggregate ' +
      'table, which accepts a temporal `min` / `max` because a dataset measure RETURNS its answer to ' +
      'the caller instead of storing it.',
    '`sum` and `avg` always answer a number, but the engine computes every roll-up with an aggregate ' +
      'query, and its aggregate door refuses each pair the analytics aggregate table refuses — `sum` ' +
      'or `avg` over a `text`, option, reference, temporal or `formula` child, and `sum` over a ' +
      '`percent` (a rate does not add). On a roll-up that refusal comes after the child write has ' +
      'committed, on every create, update and delete of the child, so a client is told a write failed ' +
      'that succeeded. Their accepted children are exactly that table\'s rows.',
    'Judged: `min`, `max`, `sum` and `avg` — `count` reads no value off the field. Silent when the ' +
      'child field does not resolve, or the child object does not resolve in this stack (another ' +
      'package, a partial load, or an install that writes the parent before its child): a rule that ' +
      'cannot answer does not block.',
    ROLLUP_GATE_REACH,
  ],
};

export const ROLLUP_UNRETURNED_COLUMN_EXPLANATION: RuleExplanation = {
  rule: 'rollup/unreturned-column',
  covers: 'which columns a roll-up may read',
  paragraphs: [
    'A roll-up names no column the platform never returns: a field declared `internal: true`, or a ' +
      '`secret` or `password` field. That covers `relationshipField`, the aggregated `field`, and ' +
      'every condition of the `filter`, one on a related object included. The engine does not compute ' +
      'such a roll-up: a new parent record gets no value, an existing one keeps the value it holds, ' +
      'and writes of the child object succeed.',
    'Accepted: a `filter` that asks only whether a `secret` or `password` field holds a value ' +
      '(`{ api_token: { $null: false } }`), and a `field` beside `count`, which reads none.',
    'The verdict is the engine\'s own, and a roll-up the engine cannot judge, which it does not compute ' +
      'either, is reported under the same id. Silent when the child object, or an object the `filter` reaches, is not in this stack, and on a ' +
      'column no object declares, which another package\'s extension may add.',
    'Reach: `os validate`, `os build` and `os lint` refuse it, and so does the metadata write door ' +
      'when the roll-up is saved. Saving or publishing an object, or an object extension, that makes ' +
      'such a column unreadable is accepted, and the answer carries this finding as a warning for ' +
      'each roll-up it stops in its own package and the packages that one depends on. A draft save ' +
      'carries none; the publish of the draft does.',
  ],
};

export const FIELD_EMBEDDED_SUB_FIELDS_EXPLANATION: RuleExplanation = {
  rule: 'field/embedded-sub-fields',
  covers: 'why a composite or repeater field has no sub-fields',
  paragraphs: [
    'On an object field, `composite` and `repeater` are untyped JSON containers of CMS lineage (a ' +
      'Strapi component, an ACF group or repeater): the value is stored as JSON on the parent row, ' +
      'and `FieldSchema` has no member that declares its inner keys. So nothing gives a row its ' +
      'labels, per-column types, options, required flags or translations, nothing validates one, ' +
      'and nothing — a flow included — can address a single row. Declaring `fields`, `subFields` ' +
      'or `columns` on one promises a typed list the platform does not build.',
    'A list that needs typed columns is a child object: its own fields carry the types, labels, ' +
      'options and validation, and a `master_detail` field on it points back at the parent. The ' +
      'parent\'s record page lists the children as a related list, and a field group on the parent whose ' +
      '`relatedList` names the child edits them as an inline grid on the parent\'s form. Each row then has a record identity ' +
      'that a lookup, a roll-up or a flow can reach. Keep a `composite` / `repeater` only for JSON ' +
      'whose shape the platform does not need to know.',
    'Not judged: a form view\'s `fields` sub-rows and the metadata forms Studio renders — those are ' +
      'other schemas that do declare sub-rows.',
    'Reach: the strict field schema refuses all three keys at the parse with this same route, so ' +
      '`defineStack`, `os validate`, `os build` and the metadata save door never hand such a field ' +
      'to this rule. It fires only on the doors that never parse — `os lint` on a raw object-literal ' +
      'config, `defineStack(x, { strict: false })`, and the metadata-generation rubric beside its own ' +
      'schema verdict — where without it the key would ride unnamed to `os build`.',
  ],
};

export const FIELD_MISSING_VALUE_DOMAIN_EXPLANATION: RuleExplanation = {
  rule: 'field/missing-value-domain',
  covers: 'which field names read as a standard code',
  paragraphs: [
    'A `text` field declares `valueDomain` to hold one standard code, and the record write path then ' +
      'refuses any value outside it: `iso_4217_currency` admits `USD` but not `Dollar`, ' +
      '`iso_3166_alpha2` admits `CN` but not `China`, `iana_time_zone` admits `Asia/Shanghai` but ' +
      'not `Beijing time`. Without it the field stores any text, and every later match, join or ' +
      'conversion across apps starts with cleaning that text.',
    'Names judged, as the whole field name compared case-insensitively: `currency`, `currency_code` ' +
      '(`iso_4217_currency`); `country`, `country_code` (`iso_3166_alpha2`); `time_zone`, `timezone`, ' +
      '`tz` (`iana_time_zone`). Not judged: any other name, a field that already declares a ' +
      '`valueDomain`, and any type but `text` — a `select` takes its values from its options, and ' +
      '`valueDomain` is declared on `text` only.',
    'A warning, never an error: `os validate`, `os build` and the metadata save door are unchanged. A ' +
      '`--strict` run (`os lint --strict`) fails on every warning, this one included; there is no per-rule ' +
      'switch, so a strict CI step fails until the field declares the domain. Declaring it does not re-read ' +
      'rows that already hold free text: only a later write that carries a non-member is refused.',
    DATA_MODEL_SWEEP_REACH,
  ],
};

export const FIELD_OPTION_COLOR_RENDERS_NEUTRAL_EXPLANATION: RuleExplanation = {
  rule: 'field/option-color-renders-neutral',
  covers: 'which option colours a badge paints',
  paragraphs: [
    'A select option is coloured if and only if its author declares `color`; no colour is derived from ' +
      'the option\'s value. The option badge (a select value in a list cell, a record page, a kanban ' +
      'card, a grid group header, a filter chip) paints exactly two spellings: one of the nine palette ' +
      'families `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `indigo`, `purple`, `pink`, ' +
      'lowercase as written; or a hex of three or six digits after a `#` (`#a855f7`), which the badge ' +
      'paints as that exact colour. Any other value renders the same neutral grey as an option with no ' +
      'colour, and nothing on the page says the colour was not used.',
    'Judged as not painted: other colour names (`teal`, `amber`, `sky`), a family in another case ' +
      '(`Red`), a hex with no `#` or with alpha digits (`#a855f7cc`), and `rgb(…)` / `hsl(…)`. Other ' +
      'surfaces read the same value differently: a chart series, a gantt bar and a timeline marker hand ' +
      'it to the browser as a CSS colour, so `teal` paints there; a calendar event paints a family, a ' +
      'hex (alpha included) and `rgb(…)` / `hsl(…)`, and its default colour for any other name. The ' +
      'badge is where an option\'s colour is seen most, so this rule judges the badge\'s reading.',
    'The fix line names the spelling the value already points at when there is one (the lowercase ' +
      'family, the hex with its `#`, the hex without its alpha digits); otherwise it names the families ' +
      'and the hex form. It never picks a family for a colour name: choosing the colour is the author\'s ' +
      'decision.',
    'Judged: the inline `options` of every object field and of the fields object extensions add, and ' +
      'the options of picklists and picklist extensions. An empty or blank `color` declares nothing and ' +
      'is not judged.',
    'A warning, never an error: `SelectOption.color` stays a free string. It runs on `os validate`, ' +
      '`os build` and `os lint`, and at the metadata save door on `object` and `object_extension` ' +
      'writes, where it rides back with the saved response as an advisory and refuses nothing; a write ' +
      'is charged only with a colour it declares. Picklists are not saved through that door, so they ' +
      'are judged on the CLI alone. `os lint --strict` fails on every warning, this one included.',
  ],
};

export const RELATIONSHIP_DELETE_BEHAVIOR_EXPLANATION: RuleExplanation = {
  rule: 'relationship/delete-behavior',
  covers: 'what deleting a master does to its details',
  paragraphs: [
    'On a `master_detail` field the engine resolves every `deleteBehavior` except `restrict` — an ' +
      'unset one included — to `cascade`: deleting the master deletes its details. Declaring the ' +
      'value states that choice where a reader can see it: `cascade` accepts it, and `restrict` ' +
      'refuses to delete a master that still has details.',
    '`set_null` is not a choice here. A detail cannot outlive its master — a nulled master reference ' +
      'would orphan it — so an authored `deleteBehavior: \'set_null\'` on a `master_detail` is ' +
      'refused at the parse. Where children must survive their parent, the relationship is a ' +
      '`lookup`, not a `master_detail`.',
    DATA_MODEL_SWEEP_REACH,
  ],
};
