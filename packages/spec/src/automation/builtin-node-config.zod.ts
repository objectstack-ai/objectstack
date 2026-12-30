// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @module automation/builtin-node-config
 *
 * Config contracts for the remaining flat builtins — the CRUD quartet
 * (`get_record` / `create_record` / `update_record` / `delete_record`),
 * `screen`, `map` (#4045), since #14149 `assignment`'s value contract and,
 * since #14945, the structural `end` node's outcome (`EndConfigSchema`, the
 * one contract here the FLOW PARSE applies rather than an executor).
 * Sibling of `io-node-config.zod.ts` (notify / http) and `control-flow.zod.ts`
 * (loop / parallel / try_catch).
 *
 * ## Provenance — written from the executors, not from the forms
 *
 * Each schema was derived by reading what the executor actually does with
 * `node.config` (`service-automation/builtin/crud-nodes.ts`,
 * `screen-nodes.ts`, `map-node.ts`), **not** by transcribing the hand-written
 * `configSchema` literal on the node's descriptor. The two artifacts are
 * reconciled bidirectionally by `builtin-node-form-zod-ledger.test.ts` in
 * `service-automation`; a Zod copied from the form would make that
 * reconciliation a tautology (#4045).
 *
 * Writing these against the executors is what surfaced the drift the
 * reconciliation exists to catch — keys the executors read that no form
 * offered anywhere (`get_record.fields`, `screen.recordId`, the screen
 * field-item keys `options`/`defaultValue`/`placeholder`, `map.indexVariable`,
 * `map.input`), and the undeclared `map.flow` alias, which graduated into the
 * ADR-0087 D2 conversion layer like `notify.source` before it.
 *
 * ## What these schemas are wired to (#4277)
 *
 * Live execute-time contracts: each executor `parse()`s its config against
 * its schema before running (`service-automation`'s `parse-config.ts`), so
 * type and `required` violations refuse the node as a guard. All of these
 * parse the RAW stored config, as authored: no executor interpolates one —
 * the single-brace `{token}` dialect is retired from every flow position and
 * its interpolator deleted (#19939, ADR-0032 Sequencing 6). The value slots
 * refuse a `{token}` (the "value slots" section below), each operand of the
 * CRUD `filter` included, where a query placeholder stays the query engine's;
 * and the text slots since #22110 — a screen `title` / `description` and an
 * `end` `message` — render `{{ }}` holes, and a `{token}` there is refused
 * (`flow-text-slot-template.ts`).
 *
 * ## Unknown keys — closed here too, as of #4001 批 9
 *
 * These contracts used to say "unknown keys are rejected earlier, at
 * `registerFlow()` (the tightened #4059 check); the parse here strips them."
 * The registration walk is still the first and more informative door — it
 * descends NESTED config against the descriptor's JSON Schema, which is how it
 * catches `fields[0].visibleIf` (#3528) and not just top-level typos — but
 * "some other door is closed" is the exact reasoning #4001 exists to retire:
 * the sibling of every guard in this campaign turned out to leave the other
 * doors open, because its author was fixing one bug rather than auditing a
 * surface. A config reaching `parse()` without passing registration (tooling
 * that parses a contract directly, a host composing the engine itself) is no
 * longer silently trimmed.
 *
 * The two doors are kept in agreement by `builtin-node-form-zod-ledger.test.ts`,
 * which reconciles these key sets against the descriptors' in both directions.
 * The per-key prescriptions below are the same curation the registration
 * rejection carries in `FLOW_NODE_UNKNOWN_KEY_GUIDANCE` — the campaign's
 * finding is that a bespoke guard's detection generalizes for free the moment
 * a default flips, while its PROSE does not, so the prose is copied to the new
 * door rather than left behind at the old one.
 *
 * `assignment` is described by its VALUES, not by a key set (#14149): the
 * canonical `assignments` map's keys are the author's variable names, and with
 * no `assignments` wrapper the TOP-LEVEL config keys are (logic-nodes.ts), so
 * `AssignmentConfigSchema` below declares one key and an open catchall and puts
 * the contract on what a value may be. The form↔Zod ledger test still pins the
 * descriptor's free-form `assignments` map as the openness it is; that pin and
 * this contract describe the same surface from the two sides.
 *
 * The `create_record` / `update_record` `fields` map carries the same value
 * contract since #19938 (`FlowValueSlotSchema`, the "value slots" section):
 * a field value is a CEL value envelope or a literal — a `{token}` template is
 * refused there since #19939 — and those maps are the expression ledger's
 * `value`-role slots, as are, since #19939, the three maps a node hands to a
 * callee, a `screen`'s `defaults.*`, field `defaultValue` and `recordId`, and
 * the list a `loop` and a `map` iterate (`FlowCollectionSlotSchema`), and each
 * operand of the CRUD `filter` — a field's value, an operator's comparand, each
 * element of a list comparand — which a CEL value envelope computes before the
 * query while a query placeholder (`{current_user_id}`, `{today}`) stays the
 * query engine's (the "CRUD quartet" section below).
 *
 * Deliberately absent:
 *  - `decision` / `script` / `subflow` / `wait` / `connector_action` — the
 *    descriptor-schemaless class (config-schemas.test.ts). `wait` and
 *    `connector_action` keep their contracts in FlowNodeSchema's sibling
 *    blocks (`waitEventConfig` / `connectorConfig`); the other three publish
 *    executor-derived config contracts in `schemaless-node-config.zod.ts`
 *    (#4278) — separate from this module because they must NOT grow into
 *    descriptor `configSchema`s (the forms they describe stay hand-written in
 *    objectui, reconciled by a test there).
 */

import { z } from 'zod';
import { EvaluatedExpressionSchema } from '../shared/expression.zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { dependentRequired } from '../shared/refinement-projection';
import { FieldSchema } from '../data/field.zod';
import { SortNodeSchema } from '../data/query.zod';
import { transportProjectionArray } from '../data/projection-names-a-field';
import { refuseCatchallProtoKey, refuseRecordProtoKey } from '../shared/record-proto-key-guard';
import { flowFilterOperands, isExpressionEnvelopeShaped, isFlowTextEnvelopeShaped } from './flow-node-expression-paths';
// [#19939] The retirement of the `{…}` template dialect from value slots — the
// one judge, composed into every value slot's contract below rather than
// re-spelled here.
import { valueSlotTemplateRefusals } from './flow-value-slot-template';
// [#19939] A `collection`'s bare variable name is named in an envelope: what a
// variable path is, and its CEL spelling, are the token module's.
import { celPath, templateTokenKind } from './flow-template-token';
// [#22110] ADR-0032 §3's `{{ }}` delimiter in the text slots — the one judge of
// the single-brace tokens they still carry, composed into the screen and end
// contracts below rather than re-spelled here.
import { textSlotTemplateRefusal } from './flow-text-slot-template';
// [#22502, #22572] The `$` names are the flow engine's at the binding keys too
// — the one rule, composed into every key below that binds a variable by name
// (`outputVariable`, a screen's `idVariable` and field `name`, `map`'s
// `iteratorVariable` / `indexVariable`, an `assignment` target) rather than
// re-spelled.
import { flowAssignmentTargets, flowBoundVariableNameRefusal, flowBoundVariableNameSchema } from './flow-bound-variable-name';
// The one key a screen field's option is addressed by as text — the option
// collision refusal below reads it, as `translateFlow` and the extractor do.
import { flowScreenFieldOptionKey } from './flow-screen-option-key';
import { SCREEN_FIELD_TYPES, SCREEN_FIELD_TYPE_SYNONYMS } from './screen-field-types';
import { SCREEN_FIELD_RECORD_LINK_TYPE } from './screen-field-record-link-type';

/** What a rejected key on these contracts silently did before #4001 批 9. */
const BUILTIN_NODE_CONFIG_HISTORY =
  'Until this shape was closed, an undeclared key here was dropped at the execute-time parse — the step still ran and the run '
  + 'still reported success, minus whatever the key was meant to configure.';

/**
 * The two ADR-0087 D2 aliases every CRUD node shares.
 *
 * Both are retired SPELLINGS rather than typos. Their conversions
 * (`flow-node-crud-object-alias`, `flow-node-crud-filter-alias`) left the load
 * path at 18 (#23487), so each prescription is now the upgrade prescription,
 * naming the release, and it still has to answer two different readers:
 *
 *  - an **author** (every door that judges a flow, since the retirement) wrote
 *    the retired spelling on its own → the fix is the rename;
 *  - a **stored flow** reaches this parse after the rehydration seam replayed
 *    the retired conversion, and still has the alias only because the
 *    conversion refused to resolve it, which it does in exactly one situation:
 *    the canonical key is ALSO present and carries a DIFFERENT value (#4923).
 *
 * That second reader is why the prescription names BOTH keys and asks for a
 * decision rather than a deletion. Telling them "the canonical one already won,
 * delete yours" — true while a shadowed alias was left in place — would now be
 * advice to discard the one value the platform deliberately declined to discard
 * on their behalf.
 *
 * `object` also earns its entry on distance alone: `object` → `objectName` is
 * four edits against a threshold of two, so the suggester would say nothing at
 * all for the single most common wrong spelling on this surface.
 */
const CRUD_ALIAS_GUIDANCE = {
  object:
    'The CRUD node config key `object` was removed in @objectstack/spec 18 (ADR-0087 D2) — it was the last '
    + 'tenant of the `readAliasedConfig` executor shim, which the loader rewrote to `objectName` until this '
    + 'release. Use `objectName`. Rename the key; the value (the object name) is unchanged. If `objectName` is '
    + 'also present, this node names two different objects — decide which object it acts on, put it on '
    + '`objectName`, and delete `object`. '
    + 'Run `os migrate meta --from 16` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  filters:
    'The CRUD node config key `filters` was removed in @objectstack/spec 18 (ADR-0087 D2) — it was a '
    + 'consumer-side executor fallback, which the loader rewrote to `filter` (singular) until this release. Use '
    + '`filter`. Rename the key; the value (the match map) is unchanged. If `filter` is also present, the two '
    + 'carry DIFFERENT match maps — reconcile them onto `filter`. Beware the half-migrated shape: an empty '
    + '`filter` next to a populated `filters` is what made this alias dangerous enough to declare — it is a '
    + 'match-everything write.',
} as const;

/**
 * `recordId` — the shape the repo's own flow fixtures teach and no CRUD
 * executor has ever read.
 *
 * Measured, not guessed: the #4001 payload scan found it on `get_record`,
 * `update_record` and `delete_record` nodes across `packages/spec`'s flow
 * fixtures and the conversion registry's own illustrations, while every CRUD
 * executor targets rows through `filter` only. Under `.strip` it parsed
 * clean and then addressed nothing — on a `delete_record` that is precisely
 * the #3810 hazard (a node that names no constraint) wearing a key that reads
 * like one.
 *
 * Edit distance reaches none of the declared keys, so without this entry the
 * rejection would name the key and offer nothing.
 */
const CRUD_RECORD_ID_GUIDANCE =
  'CRUD nodes address rows through `filter`, never through a `recordId` key — no executor has ever read one. '
  + "Write the id as a filter operand: `filter: { id: { dialect: 'cel', source: 'record.id' } }`, a CEL value "
  + 'envelope evaluated before the query, which is the shape the node\'s own descriptor documents. This matters most '
  + 'on `delete_record`: a config whose only "constraint" is an unread key is a match-everything delete, the hazard.';

/**
 * `fieldValues` — the AI-authoring dialect that never had a runtime reader.
 *
 * Kept verbatim in intent with `FLOW_NODE_UNKNOWN_KEY_GUIDANCE` in
 * `service-automation`'s engine, which carries it at the registration door.
 * Prime Directive #12's worked example is this exact key: framework#2419
 * proposed a `cfg.fields ?? cfg.fieldValues` runtime alias and it was rejected
 * by design — the fix is the authoring source plus a loud rejection.
 */
const FIELD_VALUES_GUIDANCE =
  'The write map is `fields`. `fieldValues` was an AI-authoring dialect that never had a runtime reader, and a '
  + 'consumer-side `cfg.fields ?? cfg.fieldValues` alias was rejected by design — the fix is the authoring '
  + 'source and this rejection, not a runtime fallback.';

/**
 * `update_record` / `delete_record` bind no output — a documented absence, not
 * an oversight (#4045 recorded it "so nobody re-chases it").
 *
 * It is the single likeliest undeclared key on these two shapes, because the
 * four sibling contracts (`get_record`, `create_record`, `map`, `script`,
 * `subflow`) all declare it, and edit distance against the remaining keys
 * reaches nothing.
 */
const NO_OUTPUT_VARIABLE_GUIDANCE =
  'This node binds no output — the executor reads no `outputVariable`, and that absence is '
  + 'deliberate, recorded after re-verifying the executor. Its siblings (`get_record`, `create_record`, `map`) do declare '
  + 'one, which is why the key looks universal and is not. To use what was written, follow this node with a '
  + '`get_record` that reads the row back.';

/**
 * Bulk intent has exactly one spelling — `multi` — and the ENGINE named it
 * first (#5393).
 *
 * `EngineUpdateOptions.multi` / `EngineDeleteOptions.multi` have carried this
 * concept since the data layer was written, and `resolveEngineDeleteDispatch`
 * makes it the only thing standing between a predicate write and
 * `driver.deleteMany`. So the flow-authoring surface reuses the word rather
 * than inventing a second one for the same concept (PD #12): one concept, one
 * name, greppable end to end from the node config to the driver call.
 *
 * These four spellings were measured, not guessed: they are what a real
 * `safeParse` was fed while #5225 was being diagnosed, back when NONE of them
 * (including `multi` itself) was declared. Edit distance reaches `multi` from
 * none of them, so without these entries the rejection would name the key and
 * offer nothing — on the single most destructive surface the flow language has.
 *
 * `options` is the wrong-LAYER member of the set: `options: { multi: true }`
 * is the shape of the data-engine call, not of node config. The executor is
 * what performs that translation, and an author who writes the engine's bag
 * into the node has the right concept at the wrong altitude.
 */
const BULK_INTENT_PRESCRIPTION =
  'Bulk intent is declared with `multi: true` — the same word the data engine has always used for it '
  + '(`options.multi`), so the concept keeps one name from node config to driver call. Until this key arrived NO spelling of '
  + 'it existed on this node, which is why a predicate write was refused by the engine '
  + '(`… requires an ID or options.multi=true`) and no flow could reach `updateMany`/`deleteMany` at all. Leaving '
  + 'it off is still a valid, deliberate choice: without it the write must name one row by scalar `id`.';

const BULK_INTENT_OPTIONS_PRESCRIPTION =
  'This is the NODE config, not the data engine\'s options bag — declare `multi: true` at the top level of '
  + '`config`, never `options: { multi: true }`. Translating the declared intent into `options.multi` on the '
  + 'engine call is the executor\'s job, and it is the only thing that should be doing it.';

const CRUD_BULK_INTENT_GUIDANCE = {
  bulk: BULK_INTENT_PRESCRIPTION,
  all: BULK_INTENT_PRESCRIPTION,
  multiple: BULK_INTENT_PRESCRIPTION,
  options: BULK_INTENT_OPTIONS_PRESCRIPTION,
} as const;

// ─── value slots — one contract for every CEL value envelope ─────────

/**
 * The one sentence a refused value envelope leads with — the same words for
 * every way an envelope can be malformed AND for every `value`-role slot the
 * expression ledger declares (`assignment.assignments.*`,
 * `create_record.fields.*`, `update_record.fields.*`, and since #19939
 * `subflow.input.*`, `map.input.*`, `script.inputs.*`, a `screen`'s
 * `defaults.*`, `fields[].defaultValue` and `recordId`, a `loop`'s and a
 * `map`'s `collection`, a `notify` node's `recipients`, `templateData.*`
 * and `sourceId`, an `http` node's `body`, and each operand of a CRUD
 * node's `filter`), so an author (or an agent reading the issue) learns the
 * rule before the detail.
 *
 * Slot-neutral on purpose (#19938): the refusal's LOCATION names the slot
 * (`config.fields.<field>`, `config.assignments.<variable>`). A sentence that
 * named one slot would tell an author refused in another that they had
 * written something they had not.
 */
export const VALUE_ENVELOPE_REFUSAL =
  'A value carrying a `dialect` key is read as an expression envelope, and this one is not a valid CEL value '
  + 'envelope.';

/**
 * The name the sentence first shipped under (#14149), kept as a published
 * export. It IS {@link VALUE_ENVELOPE_REFUSAL} — the same string — so a
 * consumer matching on it goes on matching every value slot's refusal. Its
 * text used to open "An assignment value…"; it became slot-neutral when the
 * CRUD `fields` map joined the `value` role (#19938).
 */
export const ASSIGNMENT_VALUE_ENVELOPE_REFUSAL = VALUE_ENVELOPE_REFUSAL;

/**
 * The expression form of a value in a `value`-role slot — `ExpressionSchema`'s
 * `{ dialect: 'cel', source }` envelope, narrowed to the one dialect the
 * expression engine evaluates to a value (#14149, maintainer ruling
 * 2026-09-02: option A, the rendering half). Named for the slot it was first
 * declared on; the CRUD `fields` map's values are judged by this same schema
 * (#19938) — one envelope contract, never one per slot.
 *
 * The envelope is the spelling `shared/expression.zod.ts` already defines and
 * `validateExpression` already reads — not a second one: `ExpressionSchema`
 * in its EVALUATED form (`EvaluatedExpressionSchema` — this slot's value is
 * run by the expression engine, so `source` is required and non-blank, the
 * one rule both spellings of that seam are refused by), `safeExtend`ed (the
 * form Zod reserves for a refined object, keeping its rules) with the one
 * further key narrowed, at the type level too (`dialect: 'cel'`, so a
 * `template` envelope is a compile error before it is a parse error).
 * `validateExpression('value', …)` refuses a `template` or `cron` envelope in
 * a value slot ("expected a CEL expression but got a … dialect"), so the
 * contract refuses it here, at authoring, with the same verdict — and refuses
 * the shapes that validator lets through: an envelope with no `source`
 * (`{ dialect: 'cel' }` and the `ast`-only envelope alike) reads as "not
 * authored" there (`ok: true`), and a whitespace-only `source` trims to the
 * same answer while the engine parses it untrimmed and faults. This parse is
 * the gate that catches every one of them before it is stored.
 *
 * A bare string is deliberately NOT accepted as CEL shorthand the way
 * `ExpressionInputSchema` accepts it elsewhere: in a value slot a plain
 * string is the literal text it spells (#19939 retired the `{token}`
 * interpolation it used to mean — {@link valueSlotTemplateRefusals}), so
 * reading it as CEL source would silently change what every literal writes.
 * The envelope is the only CEL spelling in this slot — which is exactly what
 * lets literals and expressions coexist without a mode switch.
 */
export const AssignmentExpressionValueSchema = EvaluatedExpressionSchema
  .safeExtend({
    dialect: z.literal('cel', {
      error: () =>
        'A value envelope is evaluated by the expression engine to a value, which only the `cel` dialect does — '
        + '`template` and `cron` envelopes have no meaning here. For text with holes write one CEL concatenation '
        + '(`{ dialect: \'cel\', source: "\'Hello \' + name" }`); for any computed value write '
        + '`{ dialect: \'cel\', source: \'…\' }`.',
    }),
  })
  .meta({
    description:
      'CEL value envelope `{ dialect: \'cel\', source }` — evaluated by the expression engine to the value the '
      + 'slot takes; the whole CEL stdlib (`joinNonEmpty`, …) is reachable',
  });

export type AssignmentExpressionValue = z.input<typeof AssignmentExpressionValueSchema>;
export type AssignmentExpressionValueParsed = z.infer<typeof AssignmentExpressionValueSchema>;

/**
 * Build a `value`-role slot's value contract: the SHAPE rule below, the
 * `.meta({ xExpression: 'value' })` marker the expression ledger's
 * reconciliation ratchet reads, and the slot's own description. Every value
 * slot is built here, so the rule is stated once however many slots declare
 * it (#19938); only the description differs.
 *
 * The rule: an object that names a `dialect` ({@link isExpressionEnvelopeShaped})
 * is an envelope and must be a valid one ({@link AssignmentExpressionValueSchema}),
 * each issue led by {@link VALUE_ENVELOPE_REFUSAL}; every other value is a
 * literal, and a string anywhere in it that carries a `{…}` token of the
 * retired template dialect is refused (#19939, {@link valueSlotTemplateRefusals}),
 * each issue led by `VALUE_SLOT_TEMPLATE_REFUSAL` and naming the token's CEL
 * spelling. Nothing else is judged.
 *
 * Built eagerly, not through `lazySchema`: `.meta()` registers by schema
 * IDENTITY, and the lazy Proxy is not the identity the registry holds, so a
 * lazily wrapped marker never reaches the JSON Schema (measured — the sibling
 * markers all sit on eager inner schemas). The schema is two nodes; nothing
 * is saved by deferring it. And it is declared ABOVE the CRUD contracts that
 * read it: `OS_EAGER_SCHEMAS=1` runs every `lazySchema` factory at module
 * load, where a schema declared further down is still in its temporal dead
 * zone.
 */
function celValueSlotSchema(description: string, options: { text?: true } = {}) {
  return z.unknown()
    .superRefine((value, ctx) => {
      if (options.text && isFlowTextEnvelopeShaped(value)) {
        for (const issue of recordFieldTextEnvelopeIssues(value)) ctx.addIssue({ code: 'custom', ...issue });
        return;
      }
      if (!isExpressionEnvelopeShaped(value)) {
        // [#19939] A literal: refused only where it still spells the retired
        // `{…}` dialect, at the string's own path inside the value.
        for (const refusal of valueSlotTemplateRefusals(value)) {
          ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
        }
        return;
      }
      if (options.text && value.dialect !== 'cel') {
        ctx.addIssue({
          code: 'custom',
          path: ['dialect'],
          message: `${VALUE_ENVELOPE_REFUSAL} \`dialect\`: ${RECORD_FIELD_ENVELOPE_DIALECTS}`,
        });
        return;
      }
      const result = AssignmentExpressionValueSchema.safeParse(value);
      if (result.success) return;
      for (const issue of result.error.issues) {
        const where = issue.path.length > 0 ? `\`${issue.path.map(String).join('.')}\`: ` : '';
        ctx.addIssue({
          code: 'custom',
          path: issue.path,
          message: `${VALUE_ENVELOPE_REFUSAL} ${where}${issue.message}`,
        });
      }
    })
    .meta({ description, xExpression: 'value' });
}

/**
 * The dialects a record field value's envelope may name, as the refusal of
 * any other says it (a `cron` envelope, a misspelled dialect).
 */
const RECORD_FIELD_ENVELOPE_DIALECTS =
  'A record field value takes a `cel` envelope, evaluated to the value written, or a `template` text envelope '
  + "(`{ dialect: 'template', source: 'Escalated: {{ record.priority }} priority' }`), a sentence for people to read "
  + "that is written in the organization's language; no other dialect has a meaning here.";

/**
 * The text envelope a record field value is MARKED as text with —
 * `{ dialect: 'template', source }` (ruling 6913660232 on objectstack#34062,
 * letter B, parameter 4). `ExpressionSchema`'s template envelope, the spelling
 * a notify node's `title` / `message` already take, in its EVALUATED form: the
 * executor renders `source`, so it is required and non-blank.
 */
const RecordFieldTextEnvelopeSchema = EvaluatedExpressionSchema.safeExtend({ dialect: z.literal('template') });

/**
 * Why a record field's text envelope is refused, each issue led by
 * {@link VALUE_ENVELOPE_REFUSAL}: an envelope that is not a valid one, or a
 * `source` the one text-slot judge refuses (a single-brace `{token}`, a hole
 * over a `$` name the engine does not bind). The `{{ }}` compile is the
 * doors' (`registerFlow`, `objectstack validate`), as for every text slot.
 */
function recordFieldTextEnvelopeIssues(value: unknown): { path: PropertyKey[]; message: string }[] {
  const result = RecordFieldTextEnvelopeSchema.safeParse(value);
  if (!result.success) {
    return result.error.issues.map((issue) => {
      const where = issue.path.length > 0 ? `\`${issue.path.map(String).join('.')}\`: ` : '';
      return { path: issue.path, message: `${VALUE_ENVELOPE_REFUSAL} ${where}${issue.message}` };
    });
  }
  const refusal = textSlotTemplateRefusal(result.data.source);
  return refusal === undefined ? [] : [{ path: ['source'], message: `${VALUE_ENVELOPE_REFUSAL} \`source\`: ${refusal}` }];
}

/**
 * What a value in a `value`-role slot may be (#14149, generalised in #19938,
 * narrowed in #19939) — an expression, or a literal:
 *
 *  - a **CEL value envelope** — {@link AssignmentExpressionValueSchema},
 *    evaluated by the expression engine to a value, so the declared stdlib is
 *    authorable from metadata: `joinNonEmpty(rows.map(r, r.subject), "\n")`
 *    builds a digest body from a list, `round(price * 100) / 100.0` a money
 *    value (`100.0`: CEL divides two integers as integers), `record.owner`
 *    copies a value with its type;
 *  - any other JSON value — a string, number, boolean, `null`, array or plain
 *    object — used as the literal it spells.
 *
 * The forms are told apart by SHAPE, never by a mode key: an object that names
 * a `dialect` is an envelope ({@link isExpressionEnvelopeShaped}) and must be a
 * valid one — a malformed envelope (no `source` — `{ dialect: 'cel' }` and an
 * `ast`-only envelope alike — a blank `source`, a non-`cel` dialect) is
 * refused rather than stored verbatim as a literal object. Only the TOP-LEVEL
 * value of a slot is an expression: an envelope-shaped object nested inside an
 * array or a plain object is data.
 *
 * **The `{token}` template dialect is retired from these slots** (#19939, the
 * C half of #11182 ruling D): a string anywhere in a literal that carries a
 * `{…}` token the interpolator would resolve is refused, with the token's CEL
 * spelling ({@link valueSlotTemplateRefusals} — every token measured lossy
 * under conversion, so none is rewritten, ADR-0087 D2). The run user is the
 * CEL scope's `current_user` (`{$User.Id}` is refused, naming
 * `current_user.id`), and a date macro is its CEL string form (`{TODAY() + 7}`
 * is refused, naming `isoDate(daysFromNow(7))`). No `{…}` spelling is kept.
 *
 * The slot-neutral contract. The CRUD `fields` map's values take it
 * (`CreateRecordConfigSchema` / `UpdateRecordConfigSchema`, #19938), so do
 * the three maps a node hands to a callee since #19939 (`MapConfigSchema`'s
 * `input`; `SubflowConfigSchema`'s `input` and `ScriptConfigSchema`'s
 * `inputs` in `schemaless-node-config.zod.ts`), and so do a `screen`'s
 * `defaults` map and each field's `defaultValue` (`ScreenConfigSchema`; its
 * `recordId` takes the same rule with a string literal), and so does a
 * `notify` node's `templateData` map (`NotifyConfigSchema`; its `recipients`
 * and `sourceId` take the same rule with a string literal, a list of them for
 * `recipients`), and so does an `http` node's `body` (`HttpConfigSchema`, one
 * value: the whole payload), and so does each operand of a CRUD node's
 * `filter` (its own contract, {@link flowFilterSlotSchema}: the same rule, with
 * the query placeholders handed on), and it is
 * what a consumer judging ANY value-role slot applies (`AutomationEngine`'s
 * `valueEnvelopeRefusals`, the lint's `checkDeclaredValue`). The `assignment`
 * map's {@link AssignmentValueSchema} is the same rule under a
 * variable-worded description.
 */
export const FlowValueSlotSchema = celValueSlotSchema(
  'A value: a CEL value envelope `{ dialect: \'cel\', source }` evaluated by the expression engine (the CEL stdlib '
  + 'such as `joinNonEmpty` is reachable), or a literal written as it is — a `{…}` template token in a string is '
  + 'refused (the template dialect is retired from value slots; a date macro is its CEL string form, '
  + '`isoDate(today())` / `isoDatetime(now())`)',
);

export type FlowValueSlot = z.input<typeof FlowValueSlotSchema>;
export type FlowValueSlotParsed = z.infer<typeof FlowValueSlotSchema>;

/**
 * What a `create_record` / `update_record` `fields` value may be — the
 * {@link FlowValueSlotSchema} rule, plus a third form (ruling 6913660232 on
 * objectstack#34062, letter B): a **text envelope**,
 * `{ dialect: 'template', source }`, which marks the value as a sentence the
 * record keeps for people to read.
 *
 *  - a **CEL value envelope** is evaluated to the value written, as in every
 *    value slot;
 *  - a **text envelope** is written as text in the ORGANIZATION's language:
 *    the executor picks the translated template at
 *    `flows.<flow>.records.<node_id>.fields.<field>`
 *    (`flowRecordFieldTextKey`, `system/i18n-resolver.ts`) in the
 *    organization's language — its Localization setting when somebody set it,
 *    else the app's declared `i18n.defaultLocale` — and only then fills its
 *    `{{ }}` holes over the run's variables, the way a screen's text is picked.
 *    Never the language of the person who started the run: stored text is
 *    data the whole organization reads. With no translation, or no language
 *    to pick, the authored `source` is written, and the run goes on. `source`
 *    is judged as a text slot: non-blank, and a single-brace `{token}` is
 *    refused with its `{{ }}` spelling;
 *  - any other value is the literal it spells — a bare string included
 *    (`status: 'escalated'` is written as it is, never translated).
 *
 * The forms are told apart by SHAPE, as in every value slot; a third dialect
 * (`cron`) is refused. It carries the same `xExpression: 'value'` marker: the
 * map is still the ledger's `value` slot, whose entries say it takes the text
 * envelope too (`textEnvelope`).
 */
export const FlowRecordFieldValueSchema = celValueSlotSchema(
  'A field value: a CEL value envelope `{ dialect: \'cel\', source }` evaluated to the value written, a text '
  + 'envelope `{ dialect: \'template\', source }` — a sentence for people to read, written in the organization\'s '
  + 'language (its translation picked at `flows.<flow>.records.<node_id>.fields.<field>`, then its `{{ }}` holes '
  + 'filled; the authored text when none is held) — or a literal written as it is (a bare string is never '
  + 'translated; a `{…}` template token in it is refused)',
  { text: true },
);

export type FlowRecordFieldValue = z.input<typeof FlowRecordFieldValueSchema>;
export type FlowRecordFieldValueParsed = z.infer<typeof FlowRecordFieldValueSchema>;

/**
 * What a `loop`'s or a `map`'s `collection` is (#19939) — the sentence every
 * refusal of a value there that is neither a list nor an envelope leads with.
 */
const COLLECTION_SLOT_RULE =
  '`collection` is the list the node iterates: a CEL value envelope that evaluates to one, '
  + '`{ dialect: \'cel\', source: \'…\' }`, or the items written as an inline array.';

/** How a value that is neither a list nor an envelope is named in a collection's refusal. */
function collectionValuePhrase(value: unknown): string {
  if (value === undefined) return 'This node writes none.';
  if (value === null) return 'This one is `null`.';
  const kind = typeof value;
  return `This one is ${kind === 'object' ? 'an object' : `a ${kind}`}.`;
}

/**
 * Why a `collection` value that is neither a list nor a CEL value envelope is
 * refused (#19939): a string carrying a `{…}` token gets the value-slot judge's
 * refusal and its CEL spelling ({@link valueSlotTemplateRefusals}, the one
 * judge); a variable's bare name — the arm the contract declared until this
 * change and the structured `loop` and `map` never read — names that variable
 * in an envelope; anything else gets the rule.
 */
function collectionLiteralRefusal(value: unknown): string {
  if (typeof value !== 'string') return `${COLLECTION_SLOT_RULE} ${collectionValuePhrase(value)}`;
  const [tokenRefusal] = valueSlotTemplateRefusals(value, { collection: true });
  if (tokenRefusal !== undefined) return tokenRefusal.message;
  const name = value.trim();
  if (templateTokenKind(name) !== 'path') return `${COLLECTION_SLOT_RULE} A string is not one.`;
  return (
    `${COLLECTION_SLOT_RULE} A variable's bare name, \`${name}\`, is not one: the structured \`loop\` and \`map\` `
    + 'never read a name here — the template interpolator handed the string back unchanged, so every run failed at '
    + `the node. Name the list in a CEL value envelope, \`{ dialect: 'cel', source: '${celPath(name)}' }\`.`
  );
}

/**
 * The list a `loop` (with a `body`) and a `map` iterate — their `collection`, a
 * `value` slot whose literal is a list (#19939, the C half of #11182 ruling D;
 * ADR-0032 Decision 2, a computed value is whole-field CEL):
 *
 *  - a **CEL value envelope** ({@link AssignmentExpressionValueSchema}) is
 *    evaluated by the executor in the run's scope, and must evaluate to a
 *    list — anything else, `null` included, fails the node, as a `{token}`
 *    that resolved to nothing did;
 *  - an **inline array** is the list, iterated as written: its elements are
 *    data — never interpolated, never evaluated — as they always were;
 *  - a **string** is refused ({@link collectionLiteralRefusal}): a `{…}` token
 *    of the retired template dialect by the one value-slot judge, naming its
 *    CEL spelling; a variable's bare name — declared here until #19939 and
 *    never read by the structured `loop` or `map`, where the interpolator
 *    handed the name back and the run failed at the node — naming that
 *    variable in an envelope;
 *  - anything else is refused with the rule; a malformed envelope leads with
 *    {@link VALUE_ENVELOPE_REFUSAL}, as in every value slot.
 *
 * A union rather than {@link FlowValueSlotSchema}'s open `unknown`, like
 * `screen.recordId`'s: the literal arm is narrower (a list, never a string),
 * and the union keeps that in the published JSON Schema and the inferred type.
 *
 * It carries no `xExpression` marker: the `loop` and `map` descriptors declare
 * the slot to the expression ledger (`xExpression: 'value'` on their
 * `collection`), and `MapConfigSchema` reaches the reconciliation ratchet
 * through `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`, so a marker here would declare
 * `map.collection` twice. A `loop` with no `body` is the legacy flat-graph
 * form, which its executor never parses against this contract.
 */
export const FlowCollectionSlotSchema = z.union([z.array(z.unknown()), AssignmentExpressionValueSchema], {
  error: (issue) => {
    const input = (issue as { input?: unknown }).input;
    if (!isExpressionEnvelopeShaped(input)) return collectionLiteralRefusal(input);
    const result = AssignmentExpressionValueSchema.safeParse(input);
    const details = result.success
      ? []
      : result.error.issues.map((i) => `${i.path.length > 0 ? `\`${i.path.map(String).join('.')}\`: ` : ''}${i.message}`);
    return [VALUE_ENVELOPE_REFUSAL, ...details].join(' ');
  },
}).meta({
  description:
    'The list the node iterates: a CEL value envelope `{ dialect: \'cel\', source }` evaluated in the run\'s scope to '
    + 'a list (anything else, null included, fails the node), or an inline array of the items, iterated as written — '
    + 'a string is refused, a `{…}` template token or a variable\'s bare name alike',
});

export type FlowCollectionSlot = z.input<typeof FlowCollectionSlotSchema>;
export type FlowCollectionSlotParsed = z.infer<typeof FlowCollectionSlotSchema>;

// ─── CRUD quartet ────────────────────────────────────────────────────

/**
 * A `get_record` / `update_record` / `delete_record` node's `filter` (#19939,
 * Fork R17 → A; ADR-0032 Decision 2: "Computed value (`dueDate`, filter
 * values)" serialises as a CEL envelope) — the match condition, a
 * `FilterCondition` tree, whose OPERANDS are value slots
 * (`flowFilterOperands`: a field's value, an operator's comparand, each
 * element of a list comparand). Its keys, operators, combinators and
 * nested-relation conditions are its structure. Each operand is:
 *
 *  - a **CEL value envelope** — {@link AssignmentExpressionValueSchema},
 *    evaluated by the executor in the run's scope BEFORE the query; one that
 *    evaluates to `null` refuses the node rather than widening the query
 *    (#3810), as a `{token}` that resolved to nothing did. A malformed envelope
 *    leads with {@link VALUE_ENVELOPE_REFUSAL}, as in every value slot;
 *  - a **query placeholder** (`{current_user_id}`, `{today}`, `{30_days_ago}`)
 *    — the query engine's own vocabulary, which it resolves; handed to the
 *    query untouched (`classifyFlowFilterOperandString`, the one classifier);
 *  - any other **literal**, handed to the query as written — and a string in
 *    it that carries a `{…}` token of the retired flow template dialect is
 *    refused with its CEL spelling ({@link valueSlotTemplateRefusals} with
 *    `filterOperand`).
 *
 * The record type, and every rule a filter's SHAPE answers to — an operator's
 * comparand, an empty combinator — stay the query engine's, judged where the
 * query runs, as before. Built per contract for its description, eagerly, for
 * the reason {@link celValueSlotSchema} gives; the `xExpression: 'value'`
 * marker declares the operands to the expression ledger's reconciliation
 * ratchet, whose `filter` entries carry `filterOperands`.
 */
function flowFilterSlotSchema(description: string) {
  return z.record(z.string(), z.unknown())
    .superRefine((filter, ctx) => {
      for (const operand of flowFilterOperands(filter)) {
        if (!isExpressionEnvelopeShaped(operand.value)) {
          for (const refusal of valueSlotTemplateRefusals(operand.value, { filterOperand: true })) {
            ctx.addIssue({ code: 'custom', path: [...operand.path, ...refusal.path], message: refusal.message });
          }
          continue;
        }
        const result = AssignmentExpressionValueSchema.safeParse(operand.value);
        if (result.success) continue;
        for (const issue of result.error.issues) {
          const where = issue.path.length > 0 ? `\`${issue.path.map(String).join('.')}\`: ` : '';
          ctx.addIssue({
            code: 'custom',
            path: [...operand.path, ...issue.path],
            message: `${VALUE_ENVELOPE_REFUSAL} ${where}${issue.message}`,
          });
        }
      }
    })
    .meta({ description, xExpression: 'value' });
}

/** What every CRUD `filter` description ends with — the operand rule. */
const FILTER_OPERAND_DESCRIPTION =
  'each operand — a field\'s value, an operator\'s comparand ({"$ne": null}), a list comparand\'s element — is a CEL '
  + 'value envelope `{ dialect: \'cel\', source }` evaluated before the query (one that evaluates to null refuses the '
  + 'node), a query placeholder such as `{current_user_id}` or `{today}` the query engine resolves, or a literal; a '
  + 'flow `{…}` template token is refused';

/**
 * The query's own name for the order, and the spelling next to it, on the one
 * node that reads rows. The node pairs `filter` with `sort`, as a page data
 * source does; `orderBy` is what the executor hands the data engine.
 */
const GET_RECORD_SORT_GUIDANCE =
  'A `get_record` node orders its records with `sort`: `sort: [{ field: \'line_no\', order: \'asc\' }]`. '
  + 'Rename the key; the list of `{ field, order }` entries is the same.';

/**
 * One entry of the node's `sort`: the query's own sort node
 * ({@link SortNodeSchema}) whose `field` is one field name, judged by the
 * spec's own rule for one (`FieldSchema`'s `name`), so every name a field can
 * have sorts, a platform column's leading underscore included. A sort names one
 * field of the object read, so any other string is refused here, at every door
 * that parses a flow and by the executor before it reads anything.
 */
const getRecordSortEntrySchema = () => SortNodeSchema.extend({
  field: FieldSchema.shape.name.unwrap().describe('One field of the object read, by its field name (lowercase snake_case)'),
});

/**
 * `get_record` node config — what the executor reads.
 *
 * `objectName` is execute-time required (the step is refused without it).
 * `filter` values may carry operator objects (`{"$ne": null}`), and each
 * operand is a CEL value envelope, a query placeholder or a literal
 * ({@link flowFilterSlotSchema}); an envelope that evaluates to nothing
 * REFUSES the node rather than widening the query (#3810). `limit` is a
 * positive integer: `limit > 1` selects `find` (a `records` list); otherwise
 * `findOne` (a single `record`).
 */
export const GetRecordConfigSchema = lazySchema(() => strictObject({
  surface: 'this get_record node config',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  guidance: {
    ...CRUD_ALIAS_GUIDANCE,
    recordId: CRUD_RECORD_ID_GUIDANCE,
    orderBy: GET_RECORD_SORT_GUIDANCE,
    sortBy: GET_RECORD_SORT_GUIDANCE,
  },
}, {
  /** Object to query (execute-time required). */
  objectName: z.string().describe('Object to query'),
  /** Field/value pairs to match; each operand an envelope, a query placeholder or a literal ({@link flowFilterSlotSchema}). */
  filter: flowFilterSlotSchema(`Field/value pairs to match: ${FILTER_OPERAND_DESCRIPTION}`).optional(),
  /**
   * Field projection — only these fields are read; omit it to read all. At
   * least one name, none blank: the executor hands it to `data.find` /
   * `findOne` as written, and the engine refuses an empty projection there
   * (#27166), so the list is refused at save instead of at run.
   */
  fields: transportProjectionArray(z.string()).optional()
    .describe('Field projection — only these fields are read; omit it to read all. An empty list or a blank name is refused'),
  /**
   * The order the records are read in: the query's own sort entries
   * ({@link SortNodeSchema}), each naming one field of the object
   * ({@link getRecordSortEntrySchema}), the first entry first and each later one deciding
   * the ties before it. The executor hands it to `data.find` / `findOne` as
   * `orderBy`, so it is applied BEFORE `limit` cuts and before a single-record
   * read takes its row. Without it the order is the data engine's. At least one
   * entry: an empty list orders nothing. That each name is a field of the
   * object is judged where the object is known (`@objectstack/lint`,
   * `flow-read-sort-field-unknown`), at every door that saves a flow.
   */
  sort: z.array(getRecordSortEntrySchema()).min(1).optional()
    .describe(
      'The order the records are read in: `{ field, order }` entries on the object\'s own stored fields, `order` `asc` (the '
      + 'default) or `desc`, each later entry deciding the ties before it. Applied before `limit`, and it decides which '
      + 'record a single-record read returns. Omit it for no particular order. An empty list, or an entry that does not '
      + 'name one field, is refused',
    ),
  /**
   * Max records — a positive integer; >1 returns a `records` list, otherwise a
   * single `record`. The executor hands it to `data.find` as the query's LIMIT
   * as written, outside the Data API's page-window normalizer, so a fraction or
   * a count below 1 is refused here, at every door that parses a flow (#25302).
   * Not the Data API's `QueryPageWindowSchema`: `0` is a window there (the
   * total alone), while this node always reads at least one row.
   */
  limit: z.number().int().positive().optional()
    .describe('Max records to return — a positive integer; >1 switches to a multi-record query'),
  /** Flow variable the result is bound to — never a `$` name: those are the engine's (#22502). */
  outputVariable: flowBoundVariableNameSchema('outputVariable').optional()
    .describe('Flow variable the result is bound to — a name without a leading `$` (the `$` names are the flow engine\'s own), read as `{{ name }}`'),
}));

export type GetRecordConfig = z.input<typeof GetRecordConfigSchema>;
export type GetRecordConfigParsed = z.infer<typeof GetRecordConfigSchema>;

/** The refusal of an item or index name on a `create_record` that declares no list. */
function createRecordNameWithoutListMessage(key: string, names: string): string {
  return `\`${key}\` names ${names} of \`collection\`, and this \`create_record\` declares no \`collection\`, `
    + 'so nothing would be bound. Declare the list, or remove the name.';
}

/**
 * `create_record` node config — what the executor reads. `objectName` is execute-time required.
 *
 * One record, or a list of them: with `collection` the node creates one record
 * per item, its `fields` computed once for each with the item (and index)
 * variable in scope. Whether it does is read off the PRESENCE of `collection`,
 * never its value, so every reader of a saved flow knows which of the two
 * results the node answers.
 *
 * `iteratorVariable` carries no schema default, unlike `loop`'s and `map`'s:
 * one would add the key to every parsed single-record config, which the rule
 * below would then refuse. The executor applies `item`.
 */
export const CreateRecordConfigSchema = lazySchema(() => strictObject({
  surface: 'this create_record node config',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  // `filters` is deliberately absent: `create_record` has no match map, so
  // `flow-node-crud-filter-alias` never covered it and prescribing `filter`
  // here would point an author at a key this shape does not declare.
  guidance: { object: CRUD_ALIAS_GUIDANCE.object, fieldValues: FIELD_VALUES_GUIDANCE },
}, {
  /** Object to insert into (execute-time required). */
  objectName: z.string().describe('Object to insert into'),
  /**
   * Field values to write on the new record — a `value`-role slot of the
   * expression ledger (`create_record.fields.*`, #19938): each value is a CEL
   * value envelope, a text envelope or a literal
   * ({@link FlowRecordFieldValueSchema}); a `{token}` template is refused
   * there since #19939.
   */
  fields: z.record(z.string(), FlowRecordFieldValueSchema).optional()
    .describe('Field values to write on the new record: each key is a field name, each value a CEL value envelope, a text envelope (a sentence written in the organization\'s language) or a literal. With `collection`, computed once per item'),
  /**
   * The list to create records from, one record per item — the slot a `loop`
   * and a `map` declare ({@link FlowCollectionSlotSchema}). At most 10,000
   * items.
   */
  collection: FlowCollectionSlotSchema.optional()
    .describe(
      'Create one record per item of this list, at most 10,000: a CEL value envelope `{ dialect: \'cel\', source }` '
      + 'evaluated in the run\'s scope to a list, or an inline array of the items. Omit it to create one record',
    ),
  /**
   * Variable the current item is bound to while `fields` is computed (`item`
   * when absent) — never a `$` name: those are the engine's. The name exists
   * for `fields` alone: a variable of that name keeps its value.
   */
  iteratorVariable: flowBoundVariableNameSchema('iteratorVariable').optional()
    .describe('With `collection`: variable holding the current item while `fields` is computed (default `item`) — a name without a leading `$` (the `$` names are the flow engine\'s own)'),
  /** Variable the zero-based index is bound to, for the same time — never a `$` name. */
  indexVariable: flowBoundVariableNameSchema('indexVariable').optional()
    .describe('With `collection`: optional variable holding the current zero-based index while `fields` is computed — a name without a leading `$` (the `$` names are the flow engine\'s own)'),
  /**
   * Flow variable bound to the created record (`{var.id}` works even when the
   * driver returns a bare id), or with `collection` to the list's result —
   * never a `$` name: those are the engine's (#22502).
   */
  outputVariable: flowBoundVariableNameSchema('outputVariable').optional()
    .describe('Flow variable bound to the created record, or with `collection` to `{ total, created, refused, ids, refusals }` (`refusals` holds the first 200 as `{ index, message, code? }`, with `refusalsTruncated: true` when there were more) — a name without a leading `$` (the `$` names are the flow engine\'s own), read as `{{ name }}`'),
})
  // One rule per name, each with its issue at the name: the doors that judge a
  // flow before it runs drop an issue that has no path, and leave one at
  // `collection` to the judge of that value slot.
  .refine(dependentRequired({ iteratorVariable: ['collection'] }), {
    path: ['iteratorVariable'],
    message: createRecordNameWithoutListMessage('iteratorVariable', 'the current item'),
  })
  .refine(dependentRequired({ indexVariable: ['collection'] }), {
    path: ['indexVariable'],
    message: createRecordNameWithoutListMessage('indexVariable', 'the position of the current item'),
  }));

export type CreateRecordConfig = z.input<typeof CreateRecordConfigSchema>;
export type CreateRecordConfigParsed = z.infer<typeof CreateRecordConfigSchema>;

/**
 * `update_record` node config — what the executor reads. No `outputVariable`:
 * the executor does not read one (recorded in #4045 so nobody re-chases it).
 */
export const UpdateRecordConfigSchema = lazySchema(() => strictObject({
  surface: 'this update_record node config',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  guidance: {
    ...CRUD_ALIAS_GUIDANCE,
    ...CRUD_BULK_INTENT_GUIDANCE,
    recordId: CRUD_RECORD_ID_GUIDANCE,
    fieldValues: FIELD_VALUES_GUIDANCE,
    outputVariable: NO_OUTPUT_VARIABLE_GUIDANCE,
  },
}, {
  /** Object to update (execute-time required). */
  objectName: z.string().describe('Object to update'),
  /**
   * Field/value pairs identifying the record(s) to update; each operand an
   * envelope, a query placeholder or a literal ({@link flowFilterSlotSchema}),
   * and an operand that evaluates to nothing refuses the node (#3810).
   */
  filter: flowFilterSlotSchema(`Field/value pairs identifying the record(s) to update: ${FILTER_OPERAND_DESCRIPTION}`).optional(),
  /**
   * Field values to write — a `value`-role slot of the expression ledger
   * (`update_record.fields.*`, #19938): each value is a CEL value envelope, a
   * text envelope or a literal ({@link FlowRecordFieldValueSchema}); a
   * `{token}` template is refused there since #19939.
   */
  fields: z.record(z.string(), FlowRecordFieldValueSchema).optional()
    .describe('Field values to write: each key is a field name, each value a CEL value envelope, a text envelope (a sentence written in the organization\'s language) or a literal'),
  /**
   * Declare BULK intent — this node may update EVERY row `filter` matches.
   *
   * Absent or `false` (the default): the executor passes no bulk intent, and
   * the data engine accepts the write only when `filter` names one row by a
   * **scalar** `id`. Anything else — a predicate, or `id: { $in: [...] }` —
   * is refused with `Update requires an ID or options.multi=true`. That
   * refusal is the contract, not a defect to route around: an unbounded write
   * nobody declared is the #3810 hazard with the safety off.
   *
   * `true`: the executor passes `options.multi: true`, so the write lands on
   * `driver.updateMany` and the step's `acted` metric reports the matched row
   * count. Same word the engine has always used for the concept
   * (`EngineUpdateOptions.multi`) — one concept, one name (PD #12).
   *
   * It does not weaken the #3810 erased-condition guard: a node whose filter
   * operand evaluated to nothing is still refused before any write, `multi` or
   * not. What it DOES make reachable is the deliberate whole-object
   * write — `multi: true` with no `filter` at all is every row, by declaration.
   */
  multi: z.boolean().optional()
    .describe('Declare bulk intent: update every row the filter matches (default false — a predicate update without it is refused by the engine)'),
}));

export type UpdateRecordConfig = z.input<typeof UpdateRecordConfigSchema>;
export type UpdateRecordConfigParsed = z.infer<typeof UpdateRecordConfigSchema>;

/** `delete_record` node config — what the executor reads. The erased-condition guard matters most here (#3810). */
export const DeleteRecordConfigSchema = lazySchema(() => strictObject({
  surface: 'this delete_record node config',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  guidance: {
    ...CRUD_ALIAS_GUIDANCE,
    ...CRUD_BULK_INTENT_GUIDANCE,
    recordId: CRUD_RECORD_ID_GUIDANCE,
    outputVariable: NO_OUTPUT_VARIABLE_GUIDANCE,
  },
}, {
  /** Object to delete from (execute-time required). */
  objectName: z.string().describe('Object to delete from'),
  /**
   * Field/value pairs identifying the record(s) to delete; each operand an
   * envelope, a query placeholder or a literal ({@link flowFilterSlotSchema}),
   * and an operand that evaluates to nothing refuses the node (#3810).
   */
  filter: flowFilterSlotSchema(`Field/value pairs identifying the record(s) to delete: ${FILTER_OPERAND_DESCRIPTION}`).optional(),
  /**
   * Declare BULK intent — this node may delete EVERY row `filter` matches.
   *
   * Absent or `false` (the default): the executor passes no bulk intent, and
   * the data engine accepts the delete only when `filter` names one row by a
   * **scalar** `id`. Anything else — a predicate, or `id: { $in: [...] }` —
   * is refused with `Delete requires an ID or options.multi=true`. That
   * refusal is the contract, not a defect to route around.
   *
   * `true`: the executor passes `options.multi: true`, so the delete lands on
   * `driver.deleteMany` and the step's `acted` metric reports the deleted row
   * count. Same word the engine has always used for the concept
   * (`EngineDeleteOptions.multi`) — one concept, one name (PD #12).
   *
   * The highest-stakes key on this shape, which is why it is a DECLARATION and
   * not an inference from the filter's shape: the #3810 erased-condition guard
   * still refuses a node whose filter operand evaluated to nothing, but
   * `multi: true` with no `filter` at all is the whole object, by declaration.
   * Write the constraint you mean.
   */
  multi: z.boolean().optional()
    .describe('Declare bulk intent: delete every row the filter matches (default false — a predicate delete without it is refused by the engine)'),
}));

export type DeleteRecordConfig = z.input<typeof DeleteRecordConfigSchema>;
export type DeleteRecordConfigParsed = z.infer<typeof DeleteRecordConfigSchema>;

// ─── screen ──────────────────────────────────────────────────────────

/**
 * One input field on a flat-list `screen` (what the executor forwards into the
 * `ScreenSpec` the client renders). `visibleWhen` is forwarded RAW — the client
 * re-evaluates it against the values collected so far (#3528).
 */
/**
 * What a `type: 'lookup'` screen field with no target is told (maintainer
 * ruling A′, 2026-09-13). Named rather than inlined for the reason every
 * refusal string on this surface is: the wording is the contract an author
 * meets, and a test pins it.
 *
 * It names the KEY, not just the condition: a picker with no target object is
 * the exact shape ADR-0078 uses as its own example of silently-inert metadata
 * — it parses, nothing marks it, and the field renders a picker that can
 * resolve nothing. ⛔ No tracker id in this text: it is printed AT the author,
 * who has no access to one (`check:doc-authoring`).
 */
export const SCREEN_FIELD_LOOKUP_REFERENCE_REQUIRED =
  "A `type: 'lookup'` screen field must declare `reference` — the name of the object whose records the picker "
  + "offers (e.g. `reference: 'crm_knowledge_article'`). Without it the field renders a picker with nothing to "
  + 'resolve.';

// [#40029] Declared in the zod-free `./screen-field-record-link-type`, so a browser's first load reads it
// without this schema module; served from here as before.
export { SCREEN_FIELD_RECORD_LINK_TYPE } from './screen-field-record-link-type';

/**
 * What a `type: 'record_link'` screen field with no target object is told. It
 * names the key and what the link cannot do without it, as the lookup refusal
 * does. ⛔ No tracker id in this text (`check:doc-authoring`).
 */
export const SCREEN_FIELD_RECORD_LINK_REFERENCE_REQUIRED =
  "A `type: 'record_link'` screen field must declare `reference` — the name of the object the record belongs to "
  + "(e.g. `reference: 'crm_account'`). Without it the field cannot name the record or link to its page.";

/**
 * What a `type: 'record_link'` screen field with no `defaultValue` is told: the
 * field shows the record whose id its `defaultValue` evaluates to, so without
 * one there is never a record to show.
 */
export const SCREEN_FIELD_RECORD_LINK_DEFAULT_VALUE_REQUIRED =
  "A `type: 'record_link'` screen field must declare `defaultValue` — the id of the record it shows, usually a CEL "
  + "value envelope over a flow variable (e.g. `defaultValue: { dialect: 'cel', source: 'account_id' }`). The "
  + 'field takes no input, so without it there is never a record to show.';

/**
 * The keys a `type: 'record_link'` screen field refuses, each because it
 * describes an INPUT and this field takes none: the resume refuses any value
 * under its name, so `required` could never be met, and `options`,
 * `placeholder`, `min` and `max` would constrain or decorate a control that is
 * never drawn.
 */
export const SCREEN_FIELD_RECORD_LINK_REFUSED_KEYS = ['required', 'options', 'placeholder', 'min', 'max'] as const;

/** The refusal of one {@link SCREEN_FIELD_RECORD_LINK_REFUSED_KEYS} key on a `type: 'record_link'` screen field. */
export function screenFieldRecordLinkRefusedKey(key: string): string {
  return (
    `A \`type: 'record_link'\` screen field shows a record and takes no input, so it cannot declare \`${key}\`: `
    + 'the run refuses any value submitted under its name. Remove the key, or use a `lookup` field to let the user '
    + 'pick a record.'
  );
}

/**
 * The sentence every refusal of two colliding screen-field options leads with.
 *
 * An option is addressed as text by {@link flowScreenFieldOptionKey}
 * (`String(value)`): its label translation sits under
 * `flows.<flow>.screens.<node_id>.fields.<field>.options.<value>`, and the
 * console's select keys its items the same way. `value` is `z.unknown()`, so
 * `1` and `"1"` (or `true` and `"true"`) both parse — and then read as ONE
 * option to both readers: one translation key, one select item. Refused at the
 * second of the pair rather than tolerated, because no reader can recover
 * which one the author meant.
 */
export const SCREEN_FIELD_OPTION_VALUE_COLLISION =
  'Two options of this screen field have values that read the same as text, so nothing can tell them apart: an '
  + "option's label translation is addressed by its value as text "
  + '(`flows.<flow>.screens.<node_id>.fields.<field>.options.<value>`), and so is the item the select offers.';

/** An option value as an author wrote it — `1`, `"1"`, `true` — for a refusal to quote. */
function quoteOptionValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean'
    || typeof value === 'bigint') {
    return String(value);
  }
  return Array.isArray(value) ? 'an array' : `a value of type ${typeof value}`;
}

/** The full refusal for option `second` colliding with the earlier option `first` of the same field. */
function screenFieldOptionCollision(first: number, firstValue: unknown, second: number, secondValue: unknown): string {
  const key = flowScreenFieldOptionKey(secondValue);
  return (
    `${SCREEN_FIELD_OPTION_VALUE_COLLISION} Option [${second}] (value ${quoteOptionValue(secondValue)}) reads as `
    + `${JSON.stringify(key)}, exactly as option [${first}] (value ${quoteOptionValue(firstValue)}) does. Give each `
    + 'option a value that stays distinct as text, or drop the duplicate.'
  );
}

/** What a `type` outside {@link SCREEN_FIELD_TYPES} is answered with: the value, the types to pick from, the way back. */
function screenFieldTypeRefusal(value: unknown): string {
  const offered = SCREEN_FIELD_TYPES.filter((type) => !(SCREEN_FIELD_TYPE_SYNONYMS as readonly string[]).includes(type));
  return (
    `${quoteOptionValue(value)} is not a type a screen field can render. Write one of `
    + `${offered.map((type) => `\`${type}\``).join(', ')} (the type's own name, not its display label), or delete `
    + '`type` for a plain text input. @objectstack/spec 19.0.0 and earlier accepted any word, and an unknown one drew a text input. '
    + 'Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.'
  );
}

export const ScreenFieldConfigSchema = lazySchema(() => strictObject({
  surface: 'this screen field',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  guidance: {
    visibleIf:
      'The visibility predicate is `visibleWhen` — bare CEL (ADR-0032), forwarded raw and re-evaluated '
      + 'client-side as the user types. `visibleIf` is four edits away from the right key, which is why '
      + 'the registration-time rejection prints the declared set rather than trusting a suggester; it is also the '
      + 'typo the whole undeclared-key ladder descends from — three diagnostic passes for a field that silently '
      + 'never hid.',
  },
  aliases: {
    /**
     * Action-side spellings (#8382) — the same `visible` / `showWhen` gap
     * #7832 closed on six other `visibleWhen` shapes. One landing key here,
     * no boolean sibling, so this is the simple rename case per this
     * package's alias/guidance rule (`visible-when-alias-guidance.test.ts`
     * header). `visibleIf` stays on `guidance` above (an exact match wins
     * over `aliases` and keeps its bespoke prose); these two are plain
     * renames onto the same target.
     */
    visible: 'visibleWhen',
    showWhen: 'visibleWhen',
    /**
     * The three intents #17306 added land on `FieldSchema`'s OWN spellings —
     * one platform, one field vocabulary, so an author who has declared an
     * object field already knows these names. These renames are the same ones
     * `FieldSchema` carries for the same targets (`field.zod.ts`), repeated
     * here because an alias table is per-shape: a spelling this surface does
     * not answer is refused with the bare key list, and the neighbouring-
     * surface spellings are exactly what an author arrives holding.
     */
    help: 'inlineHelpText', helpText: 'inlineHelpText', hint: 'inlineHelpText', tooltip: 'inlineHelpText',
    relatedTo: 'reference', referenceTo: 'reference', target: 'reference',
    targetObject: 'reference', lookupObject: 'reference',
    /**
     * `object` is NOT a `FieldSchema` alias — it earns a row here because this
     * surface has two levels and they mean different things. On the screen NODE
     * `object` renames to `objectName` (render this object's whole form); on a
     * screen FIELD it can only mean the lookup target, which is `reference`.
     * The report that filed #17306 reached for `object` at this level, so the
     * spelling is measured, not hypothetical.
     */
    object: 'reference',
  },
}, {
  /**
   * Field name — an item with an empty name is dropped. The submitted value
   * binds to a flow variable of this name, so it is never a `$` name: those
   * are the engine's, and the resume carrying one is refused (#22572).
   */
  name: flowBoundVariableNameSchema('screenFieldName')
    .describe('Field name (the flow variable the value binds to) — a name without a leading `$` (the `$` names are the flow engine\'s own), read as `{{ name }}`'),
  /** Display label. */
  label: z.string().optional().describe('Display label'),
  /**
   * Input type — one of {@link SCREEN_FIELD_TYPES}, the closed set of types the
   * client has a control for; absent is `text`. A value outside the set is
   * refused ({@link screenFieldTypeRefusal}) rather than drawn as a text box
   * nobody asked for.
   *
   * Nine members are also VALUE domains, which the resume enforces
   * (`validateScreenInputs`): the three numeric kinds `'number'` (ruling A′),
   * `'currency'` and `'percent'` (the same rule, by a later ruling) take a
   * finite JSON number, a numeric string refused and ⛔ never coerced; the
   * five string kinds `'text'`, `'textarea'`, `'email'`, `'url'` and `'phone'`
   * (ruling A+, #31491) take a JSON string, an object, number, boolean or array
   * refused and ⛔ never coerced (only the shape is checked, not the format of
   * an email, URL or phone number); and `'file'` (#25801). A refused value
   * leaves the run paused, so a corrected resume continues it. A `'file'` field renders the platform upload widget; the
   * upload goes through the file service and lands as a `sys_file` no record
   * owns yet, and the resume carries that file's id — ADR-0104 D3's stored
   * form, and nothing else. A later node writes the id into an object's `file`
   * field (`create_record` / `update_record` `fields`), and that write claims
   * the file for the record it writes. Under the default `runAs: 'user'` the
   * claim first asks, as the run's user, the read verdict the download door
   * asks (#25692); a `runAs: 'system'` run's write is not judged, as no system
   * write is. So a wizard collects its file before the record that will own it
   * exists, and writes everything after its last screen.
   *
   * One member is the opposite of an input: `'record_link'`
   * ({@link SCREEN_FIELD_RECORD_LINK_TYPE}). It shows the `reference` record
   * whose id `defaultValue` evaluates to — by its display name (ADR-0079
   * `nameField`), as a link to the record's page — and submits nothing. Both
   * keys are required on it and the input keys are refused (the refinement
   * below); the resume refuses any value under its name, so the id it shows is
   * never written back into a flow variable. It is how a screen flow ends on a
   * result screen that links the records the run created.
   */
  type: z.enum(SCREEN_FIELD_TYPES, {
    error: (issue) => (issue.input === undefined ? undefined : screenFieldTypeRefusal(issue.input)),
  }).meta({
    // Parsed, never offered: each draws another member's control.
    xEnumDeprecated: [...SCREEN_FIELD_TYPE_SYNONYMS],
  }).optional().describe(
    'Input type — a closed set, the types a screen can render (`text` when absent); `number`, `currency` and `percent` take a finite '
    + 'number on resume (a numeric string is refused); `text`, `textarea`, `email`, `url` and `phone` take a string '
    + 'on resume (any other JSON type is refused, never coerced); `file` renders the platform upload widget and '
    + "the screen resumes with the uploaded file's id, which a later node writes into a `file` field; "
    + '`record_link` shows the `reference` record whose id `defaultValue` evaluates to, by its display name, as a '
    + 'link to its record page, and takes no input',
  ),
  /** Whether the runner requires a value before resume. */
  required: z.boolean().optional().describe('Whether a value is required to submit'),
  /**
   * Choices for a select-style field. Each option is addressed as text by its
   * value (`String(value)`, {@link flowScreenFieldOptionKey}) — the key its
   * label translation sits under — so two options of one field whose values
   * read the same as text are refused by the refinement below.
   */
  options: z.array(strictObject({
    surface: 'this screen field option',
    history: BUILTIN_NODE_CONFIG_HISTORY,
  }, {
    value: z.unknown().describe('Stored value; it also addresses the option as text (its label translation key), so it must stay distinct from its siblings as text'),
    label: z.string().describe('Display label'),
  })).optional().describe('Choices for a select-style field; option values must stay distinct when read as text'),
  /**
   * Prefilled value — a `value` slot (#19939): a CEL value envelope the
   * executor evaluates when the screen is served, so the client receives the
   * value it computes, never the envelope; or a literal, served as written. A
   * `{token}` template is refused ({@link FlowValueSlotSchema}).
   */
  defaultValue: FlowValueSlotSchema.optional()
    .describe(
      'Prefilled value: a CEL value envelope `{ dialect: \'cel\', source }` evaluated when the screen is served '
      + '(the client receives the value, never the envelope), or a literal written as it is — a `{…}` template '
      + 'token is refused',
    ),
  /** Input placeholder text. */
  placeholder: z.string().optional().describe('Input placeholder text'),
  /** Bare-CEL predicate the client re-evaluates as values change (#3528). */
  visibleWhen: z.string().optional().describe('CEL predicate controlling visibility, evaluated client-side'),
  /**
   * Numeric bound pair (#17306), spelled as `FieldSchema` spells it.
   *
   * Forwarded into the `ScreenFieldSpec` the client renders AND enforced
   * server-side on resume (`validateScreenInputs`, `min_value` / `max_value`):
   * a screen field's declared contract is the ONLY contract behind it — there
   * is no object schema to catch a bad bag downstream — so a bound that lived
   * in the dialog alone would be bypassed by any caller that posts to `resume`
   * directly, which is the gap #4477 closed for `required`.
   *
   * The resume check compares numbers, and a caller that posts a non-number no
   * longer slips past it by never reaching it: on a numeric field
   * (`type: 'number'`, `'currency'` or `'percent'`) a present value that is
   * not a finite JSON number is refused first (`invalid_type`), ⛔ not coerced
   * (maintainer ruling A′, 2026-09-13; `currency` and `percent` by a later
   * ruling under the same rule). So
   * "a caller that skips the dialog is refused too" holds with no qualifier.
   *
   * Unconditioned on `type` in the SHAPE, exactly as `FieldSchema.min` /
   * `.max` are. A bound declared on a
   * non-numeric field still constrains nothing the client renders — the shape
   * refusal above reads the three numeric kinds alone, not the presence of a
   * bound.
   */
  min: z.number().optional().describe('Minimum accepted value (numeric fields); enforced on resume'),
  max: z.number().optional().describe('Maximum accepted value (numeric fields); enforced on resume'),
  /**
   * Help text under the input (#17306) — `FieldSchema`'s spelling for the same
   * intent, which is why it is not `helpText`: `FieldSchema` renames that (and
   * `help` / `hint` / `tooltip`) onto `inlineHelpText`, so a screen field that
   * declared `helpText` would make the platform answer one question with two
   * names. Distinct from `placeholder`, which is the IN-INPUT hint and is gone
   * the moment the user types — the carrier the reference app was forced to
   * overload for a constraint that has to stay readable.
   */
  inlineHelpText: z.string().optional().describe('Help text displayed below the field'),
  /**
   * Lookup target (#17306) — the object whose records a `type: 'lookup'` screen
   * field picks from, spelled as `FieldSchema.reference` spells it.
   *
   * Optional in the SHAPE and REQUIRED on `type: 'lookup'` by the refinement
   * below, which is how `FieldSchema` binds it too: the key is meaningless on
   * a `text` field, so the requirement is conditional rather than a
   * `z.string()` every screen field would have to carry.
   *
   * ⚠️ This REVERSES the optionality this card first shipped. The argument for
   * optional was that shipped flows declare a bare `lookup` screen field (the
   * reference app's own "Resolved by Article" is one) and refusing them breaks
   * metadata that parses today. The maintainer ruled the other way (A′,
   * 2026-09-13): ADR-0078's own example of silently-inert metadata IS a
   * `lookup` with no `reference`, and a degraded shipped twin is not a reason
   * to bend the contract to it. A stored bare lookup has NO lossless
   * conversion — nothing in the metadata says which object the author meant —
   * so this is an ADR-0087 SEMANTIC migration entry (a structured TODO naming
   * the flow and the field), ⛔ never a D2 conversion that would have to invent
   * a target.
   */
  reference: z.string().optional().describe("Target object name (snake_case) whose records a `type: 'lookup'` field picks from, or that a `type: 'record_link'` field's record belongs to; REQUIRED when `type` is `lookup` or `record_link`"),
}).superRefine((field, ctx) => {
  // Two options whose values read the same as text are ONE option to every
  // reader that addresses them as text — the label translation key and the
  // console's select alike — so the second of each pair is refused, at its own
  // `value`. Judged before the lookup rule below, which returns early.
  if (Array.isArray(field.options)) {
    const firstByKey = new Map<string, number>();
    field.options.forEach((option, index) => {
      const key = flowScreenFieldOptionKey(option.value);
      const first = firstByKey.get(key);
      if (first === undefined) {
        firstByKey.set(key, index);
        return;
      }
      ctx.addIssue({
        code: 'custom',
        path: ['options', index, 'value'],
        message: screenFieldOptionCollision(first, field.options![first]!.value, index, option.value),
      });
    });
  }
  // The read-only record link: it shows the record whose id `defaultValue`
  // evaluates to, of the `reference` object, and takes no input. Both keys it
  // reads are required, and every key that describes an input is refused at
  // that key — each one either could never be met (the resume refuses a value
  // under this field's name, so `required` would dead-end the run) or would
  // decorate a control that is never drawn.
  if (field.type === SCREEN_FIELD_RECORD_LINK_TYPE) {
    if (typeof field.reference !== 'string' || field.reference.trim() === '') {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: SCREEN_FIELD_RECORD_LINK_REFERENCE_REQUIRED });
    }
    if (field.defaultValue === undefined || field.defaultValue === null) {
      ctx.addIssue({ code: 'custom', path: ['defaultValue'], message: SCREEN_FIELD_RECORD_LINK_DEFAULT_VALUE_REQUIRED });
    }
    for (const key of SCREEN_FIELD_RECORD_LINK_REFUSED_KEYS) {
      if (field[key] === undefined) continue;
      ctx.addIssue({ code: 'custom', path: [key], message: screenFieldRecordLinkRefusedKey(key) });
    }
    return;
  }
  // Conditional requirement, not a shape change: the key set is unchanged and
  // `.shape` still enumerates twelve keys. This reads ONE member of `type` —
  // the member whose whole meaning is "resolve
  // records from another object", which cannot be done without naming one.
  if (field.type !== 'lookup') return;
  if (typeof field.reference === 'string' && field.reference.trim() !== '') return;
  ctx.addIssue({
    code: 'custom',
    path: ['reference'],
    message: SCREEN_FIELD_LOOKUP_REFERENCE_REQUIRED,
  });
}));

export type ScreenFieldConfig = z.input<typeof ScreenFieldConfigSchema>;

/**
 * What an object-form screen's `recordId` that is neither a string nor a CEL
 * value envelope is told (#19939). It names the slot's job before the remedy:
 * the id names the record an `edit` form opens.
 */
const SCREEN_RECORD_ID_REFUSAL =
  '`recordId` names the record an `edit` form opens: write the record\'s id as a string, or compute it with a CEL '
  + 'value envelope that evaluates to one, `{ dialect: \'cel\', source: \'record.id\' }`.';

/**
 * `screen.recordId` — a `value` slot whose value NAMES a record (#19939, the C
 * half of #11182 ruling D; ADR-0032 Decision 2, a computed value is whole-field
 * CEL). Until #19939 it was `z.string()` read through the `{token}`
 * interpolator, and an envelope there was refused; it gains the envelope arm,
 * and the single-brace dialect leaves it:
 *
 *  - a **string** is the id itself, served as written — a `{…}` token in it is
 *    refused by the one judge ({@link valueSlotTemplateRefusals}), naming the
 *    token's CEL spelling;
 *  - a **CEL value envelope** ({@link AssignmentExpressionValueSchema}) is
 *    evaluated by the executor when the screen is served, and must evaluate to
 *    a non-blank string — the executor refuses anything else at the screen,
 *    `null` included, rather than serving an `edit` form with no record to
 *    open (`service-automation`'s `screen-nodes.ts`);
 *  - anything else is refused ({@link SCREEN_RECORD_ID_REFUSAL}); a malformed
 *    envelope leads with {@link VALUE_ENVELOPE_REFUSAL}, as in every value
 *    slot, at both build doors (their envelope pass). This union's own parse
 *    leads with it too, except for an envelope the envelope arm parses and then
 *    refuses (a blank `source`): the union reports that arm's own sentence.
 *
 * A union rather than {@link FlowValueSlotSchema}'s open `unknown`: the
 * literal arm is narrower here (an id is a string, as it always was), and the
 * union keeps that in the published JSON Schema and the inferred type. Built
 * eagerly, like {@link celValueSlotSchema}: `.meta()` registers by identity, and
 * the `xExpression: 'value'` marker is what the expression ledger's
 * reconciliation ratchet reads.
 */
const ScreenRecordIdSlotSchema = z.union([z.string(), AssignmentExpressionValueSchema], {
  error: (issue) => {
    const input = (issue as { input?: unknown }).input;
    if (!isExpressionEnvelopeShaped(input)) return SCREEN_RECORD_ID_REFUSAL;
    const result = AssignmentExpressionValueSchema.safeParse(input);
    const details = result.success
      ? []
      : result.error.issues.map((i) => `${i.path.length > 0 ? `\`${i.path.map(String).join('.')}\`: ` : ''}${i.message}`);
    return [VALUE_ENVELOPE_REFUSAL, ...details].join(' ');
  },
})
  .superRefine((value, ctx) => {
    if (typeof value !== 'string') return;
    for (const refusal of valueSlotTemplateRefusals(value)) {
      ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
    }
  })
  .meta({
    description:
      'Object form only: the id of the record an edit form opens — a string, or a CEL value envelope '
      + '`{ dialect: \'cel\', source }` evaluated when the screen is served to the id (a non-blank string); a `{…}` '
      + 'template token is refused',
    xExpression: 'value',
  });

/**
 * `screen` node config — what the executor reads.
 *
 * Two mutually exclusive shapes share the key set: a FLAT screen (`fields`,
 * suspends when non-empty unless `waitForInput === false`, and with no fields
 * when it has a title or text on a run a person started) and an OBJECT-FORM
 * screen (`objectName` set → the object's full create/edit form; `mode`,
 * `recordId`, `defaults`, `idVariable` apply only there). `recordId` is what
 * makes `mode: 'edit'` usable — it names the record the form edits.
 *
 * `title` and `description` are TEXT slots (#22110, ADR-0032 D3): they render
 * through the formula template engine, so their placeholders are `{{ }}`
 * holes over the flow's variables (`{{ record.name }}`), and a single-brace
 * `{token}` left from the 17.x dialect is refused by the `superRefine` below —
 * the one text-slot judge (`flow-text-slot-template.ts`) `registerFlow` and
 * `objectstack validate` share.
 *
 * `defaults.*`, each field's `defaultValue` and `recordId` are VALUE slots
 * (#19939, the C half of #11182 ruling D; ADR-0032 Decision 2): each hands a
 * value over, not text. Each takes a CEL value envelope, which the executor
 * evaluates in the run's scope before the screen goes on the wire — the client
 * receives the value it computes (a record stays a map, a list a list), never
 * the envelope — or a literal, served as written. The single-brace `{token}`
 * dialect they used to read is refused at all three, by the one value-slot
 * judge (`flow-value-slot-template.ts`) the expression ledger's `value` entries
 * route `registerFlow` and `objectstack validate` through, and by this
 * contract at the executor's parse. `recordId`'s literal is narrower than the
 * other two: a string, the id itself ({@link ScreenRecordIdSlotSchema}).
 */
export const ScreenConfigSchema = lazySchema(() => strictObject({
  surface: 'this screen node config',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  // `object` → `objectName` is four edits against a threshold of two, so the
  // suggester reaches it on no surface at all. It has a whole ADR-0087
  // conversion of its own on the CRUD nodes, which is exactly why an author
  // arrives here already spelling it that way — but `screen` is NOT in that
  // conversion's node-type set, so nothing rewrites it and the rename has to
  // be said out loud.
  aliases: { object: 'objectName' },
}, {
  /** Heading (falls back to the node label when it renders nothing). A `{{ }}` template. */
  title: z.string().optional()
    .describe('Heading shown above the screen — a template rendered per run with `{{ }}` holes over the flow\'s variables (`{{ record.name }}`); falls back to the node label when it renders nothing'),
  /** Body text. A `{{ }}` template. */
  description: z.string().optional()
    .describe('Body text shown under the heading — a template rendered per run with `{{ }}` holes (`{{ record.name }}`)'),
  /** Input fields for a flat screen; empty means message-only. */
  fields: z.array(ScreenFieldConfigSchema).optional()
    .describe('Input fields collected on this screen'),
  /**
   * Whether the screen stops for the user. Unset: a screen with fields stops,
   * and so does a field-less one with a title or text on a run a person
   * started (a record-change, schedule or webhook run passes through it).
   * `true` always stops; on a flat screen `false` always passes through (an
   * object form, `objectName`, stops whatever this says).
   */
  waitForInput: z.boolean().optional()
    .describe('Stop for the user to confirm. Unset, a screen with fields stops, and a field-less one with a title or text stops on a run a person started (a record-change, schedule or webhook run passes through); true always stops; false skips the screen'),
  /** Object-form screen: render this object's full create/edit form instead. */
  objectName: z.string().optional()
    .describe("Render this object's full create/edit form instead of a flat field list"),
  /** Object form only: variable bound to the saved record's id — never a `$` name: those are the engine's (#22572). */
  idVariable: flowBoundVariableNameSchema('idVariable').optional()
    .describe("Object form only: variable bound to the saved record's id — a name without a leading `$` (the `$` names are the flow engine's own), read as `{{ name }}`"),
  /**
   * Object form only: create or edit.
   *
   * `.default('create')` is DECLARED because the executor APPLIES it, measured
   * rather than inferred: `screen-nodes.ts` builds the ScreenSpec with
   * `mode: cfg.mode === 'edit' ? 'edit' : 'create'`, so an object-form screen
   * with the key absent renders the create form — confirmed by running the
   * executor with `config: { objectName }` and reading `result.screen.mode`,
   * which answers `'create'`. Declaring it is the whole of the maintainer's
   * ruling on defaults (decision batch #127 item 5): a default the protocol
   * should have is declared BY THE PROTOCOL, so the authoring surface, the
   * generated reference and the designer all read one answer instead of each
   * inventing their own.
   *
   * ⚠️ Read only on the OBJECT-FORM branch. A flat `fields` screen never
   * consults it — measured on the same run, the emitted ScreenSpec carries no
   * `mode` key at all — so the materialised value is inert there rather than a
   * second meaning.
   *
   * ⛔ Its sibling `http` key deliberately does NOT get this treatment: see
   * `HttpConfigSchema.method` in `io-node-config.zod.ts`, where the executor
   * applies two different values depending on `durable`, so there is no single
   * default to declare and declaring one would change what a stored flow sends.
   */
  mode: z.enum(['create', 'edit']).default('create')
    .describe("Object form only: create (default) or edit; 'edit' needs a recordId to name its target"),
  /**
   * Object form only: id of the record `mode: 'edit'` edits — a `value` slot
   * (#19939) whose literal is a string ({@link ScreenRecordIdSlotSchema}).
   */
  recordId: ScreenRecordIdSlotSchema.optional()
    .describe(
      "Object form only: id of the record to edit (required for mode: 'edit' to be useful) — a string, or a CEL "
      + 'value envelope `{ dialect: \'cel\', source }` evaluated when the screen is served to the id, a non-blank '
      + 'string (anything else, null included, fails the run at the screen); a `{…}` template token is refused',
    ),
  /**
   * Object form only: prefilled values, keyed by the object's field names — a
   * `value` slot per key (#19939): a CEL value envelope evaluated when the
   * screen is served, or a literal; a `{token}` template is refused
   * ({@link FlowValueSlotSchema}).
   */
  defaults: z.record(z.string(), FlowValueSlotSchema).optional()
    .describe(
      "Object form only: prefilled values keyed by the object's field names — each a CEL value envelope "
      + '`{ dialect: \'cel\', source }` evaluated when the screen is served (the client receives the value, never '
      + 'the envelope), or a literal written as it is; a `{…}` template token is refused',
    ),
}).superRefine((config, ctx) => {
  // [#22110] The two text slots render `{{ }}` holes; a single-brace token is
  // no placeholder any more and would show as literal text.
  for (const key of ['title', 'description'] as const) {
    const value = config[key];
    if (typeof value !== 'string') continue;
    const refusal = textSlotTemplateRefusal(value);
    if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: [key], message: refusal });
  }
}));

export type ScreenConfig = z.input<typeof ScreenConfigSchema>;
export type ScreenConfigParsed = z.infer<typeof ScreenConfigSchema>;

// ─── end ─────────────────────────────────────────────────────────────

/**
 * `end` node config — how the run ENDS (#14945).
 *
 * `end` is a structural node (`FLOW_STRUCTURAL_NODE_TYPES`): the engine
 * terminates the run on reaching it with no registered executor, so — unlike
 * every other contract in this module — nothing `parse()`s this shape at
 * execute time and no descriptor `configSchema` closes it at `registerFlow()`.
 * The one door an `end` node's config passes through is the flow parse itself,
 * which is why `FlowNodeSchema` (flow.zod.ts) applies this contract to every
 * `type: 'end'` node it parses, at any region depth, and writes the parsed
 * (defaulted) config back.
 *
 * ## `outcome` — the terminal state the run records
 *
 * Every terminal of a flow used to be "completed": a flow could say *do this*
 * but not *refuse this, and say why, for which record*. The only channel that
 * interpolated per-record text was a `screen` node's `description`, and a
 * message-only screen is an INPUT step wearing a notice's clothes — it renders
 * Submit, and submitting resumes the run to `end`, whose runner toasts
 * `Flow "…" completed` at a user who was just told "this is refused" (the
 * hotcrm lead-conversion refusal, hotcrm#1288 / hotcrm#1555, is the measured
 * case).
 *
 * Maintainer ruling 2026-09-05 (option 2′): the refusal is a first-class
 * OUTCOME of the existing terminal node, not a second terminal node type —
 * `outcome: 'refused'` with an interpolated `message`. A refused end is a
 * terminal state: the run records `refused` (`ExecutionStatus`, distinct from
 * `failed` — a refusal is a successful evaluation that says no) together with
 * the rendered message (`ExecutionLog.refusalMessage`), it is never resumed,
 * and a runner renders the message with Close only — no Submit, no completion
 * toast; the invoking action's `successMessage` stays suppressed. The halves
 * land in sequence: this contract, then the engine's `end` handling (stamping
 * the outcome, persisting the rendered message), then the runner.
 *
 * ## `message` — required by a refusal, refused by a completion
 *
 * `message` is a `{{ }}` template rendered by the engine's one text renderer,
 * exactly as a `screen` node's `description` is —
 * `'Refused: {{ record.name }} is a confirmed duplicate'` yields per-record text
 * at run time (#22110, ADR-0032 D3: a single-brace `{token}` left from the 17.x
 * dialect is refused, through the one text-slot judge,
 * `flow-text-slot-template.ts`). Two refinements keep the pair honest, in both
 * directions:
 *
 *  - `outcome: 'refused'` with no `message` is REFUSED — a refusal without
 *    text is exactly the shape this contract exists to make expressible, and
 *    an author who omits it ships a refusal nobody can explain.
 *  - `message` with `outcome: 'completed'` (or omitted) is REFUSED — a
 *    completion renders nothing, so the key would be a silent no-op: the kind
 *    of key an AI author sets, sees no error for, and reports "done" over.
 */
export const EndConfigSchema = lazySchema(() => strictObject({
  surface: 'this end node config',
  history:
    'Until this shape was declared, an `end` node had no config contract at all — any key was accepted at parse '
    + 'and ignored at run time, so a refusal an author wrote here shipped as a plain completion.',
  aliases: {
    // The words a refusal arrives spelled in — `reason` / `text` from prose,
    // `description` from the screen node an author migrates the refusal OUT
    // of (the card's own workaround), `status` / `result` for the outcome.
    reason: 'message',
    text: 'message',
    description: 'message',
    status: 'outcome',
    result: 'outcome',
  },
  guidance: {
    title:
      'An `end` node has no heading — a runner shows `message` alone under the flow\'s label. Put the text in '
      + '`message`; a `title` belongs to a `screen` node.',
  },
}, {
  /** Terminal state the run records: `completed` (default) or `refused`. */
  outcome: z.enum(['completed', 'refused']).default('completed').describe(
    'How the run ends when it reaches this node. `completed` (the default) is the ordinary terminal. '
    + '`refused` is a first-class refusal: the run records `refused` — distinct from `failed`, a refusal is a '
    + 'successful evaluation that says no — carries the rendered `message`, is never resumed, and a runner shows '
    + 'the message with Close only: no Submit, no completion toast.',
  ),
  /** Why the run was refused. A `{{ }}` template, rendered like a screen `description`. */
  message: z.string().min(1).optional().describe(
    'Why the run was refused, as a template rendered at run time exactly like a screen `description` — `{{ }}` '
    + 'holes over the flow\'s variables (`{{ record.name }}`), so the text names the record. Required when '
    + '`outcome` is `refused`; refused when it is `completed` — a completion renders nothing, so the key would be '
    + 'a silent no-op.',
  ),
}).superRefine((config, ctx) => {
  if (config.outcome === 'refused') {
    if (config.message === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['message'],
        message:
          "`outcome: 'refused'` requires a `message` — a refusal with no text is the shape this contract exists to "
          + 'replace (a screen pretending to be a notice). Say why, as a `{{ }}` template so the text names the '
          + "record: `message: 'Refused: {{ record.name }} is a confirmed duplicate'`.",
      });
      return;
    }
    // [#22110] A text slot: `{{ }}` holes, never a single-brace token.
    const refusal = textSlotTemplateRefusal(config.message);
    if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: ['message'], message: refusal });
    return;
  }
  if (config.message !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['message'],
      message:
        "`message` is only rendered when `outcome` is 'refused' — on a completed end nothing shows it, so the key "
        + "would be a silent no-op. Either set `outcome: 'refused'` or delete `message`.",
    });
  }
}));

export type EndConfig = z.input<typeof EndConfigSchema>;
export type EndConfigParsed = z.infer<typeof EndConfigSchema>;

// ─── save_notice ─────────────────────────────────────────────────────

/**
 * `save_notice` node config — tell the person who made the write that fired
 * this run what the save set in motion (#28251).
 *
 * The flow face of the save `notice` (`CreateDataResponseSchema.notice` /
 * `UpdateDataResponseSchema.notice`): a record-triggered run, which the
 * record-change trigger dispatches INSIDE the triggering write, renders
 * `message` and hands it to that write's own `onNotice` listener through the
 * hook face (`HookContext.notice`) — the one channel, never a second. The
 * create/update answer carries it, and a client shows it with, or in place
 * of, its own success message.
 *
 * A node rather than a key on an existing node, because the case it exists
 * for says so: a save that sends a record for approval tells the saver BEFORE
 * the `approval` node suspends the run, and the run's `end` is reached only
 * once the decision lands, long after the write answered. So the notice is a
 * step of its own, placed where the run still holds the write.
 *
 * Where it can run is judged at the flow parse (`FlowSchema`): a flow whose
 * start is not a `record-(before|after)-(create|insert|update|write)` trigger
 * is refused, because no write is waiting on such a run. At run time a run no
 * longer holding the write (a leg an approval or a wait resumed) refuses the
 * node by name, never drops the message silently.
 *
 * ## `message` — a `{{ }}` template, translated where it is rendered
 *
 * Rendered by the engine's one text renderer, exactly like a refusing `end`
 * node's `message` (`'Sent {{ record.name }} to your manager for approval'`),
 * and translated the same way (the #22507 rule: a user-read flow string the
 * server renders is picked in the reader's locale before its holes are
 * filled): the engine reads `flows.<flow>.notices.<node_id>.message`
 * (`flowNoticeMessageKey`) in the triggering writer's locale, and renders the
 * authored template when none is held. The answer carries the rendered text.
 */
export const SaveNoticeConfigSchema = lazySchema(() => strictObject({
  surface: 'this save_notice node config',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  aliases: {
    // The words a notice arrives spelled in: `notice` from the answer key,
    // `text` / `body` / `description` from prose and the screen node.
    notice: 'message',
    text: 'message',
    body: 'message',
    description: 'message',
  },
  guidance: {
    title:
      'A save notice has no heading — the client shows `message` alone with, or in place of, its success '
      + 'message. Put the whole sentence in `message`.',
    severity:
      'A save notice is always info severity: it reports what the save set in motion, never a problem. A '
      + 'problem is a refusal (an `end` node with `outcome: \'refused\'`, or a validation rule).',
  },
}, {
  /** The sentence the saver reads. A `{{ }}` template. */
  message: z.string().min(1).describe(
    'The sentence the person who made the triggering write reads, answered as the create/update `notice` — a '
    + 'template rendered at run time like an `end` refusal `message`: `{{ }}` holes over the flow\'s variables '
    + '(`Sent {{ record.name }} for approval`). Translated through flows.<flow>.notices.<node_id>.message in the '
    + 'writer\'s locale. One notice per write: a later notice on the same write replaces it.',
  ),
}).superRefine((config, ctx) => {
  // [#22110] A text slot: `{{ }}` holes, never a single-brace token.
  const refusal = textSlotTemplateRefusal(config.message);
  if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: ['message'], message: refusal });
}));

export type SaveNoticeConfig = z.input<typeof SaveNoticeConfigSchema>;
export type SaveNoticeConfigParsed = z.infer<typeof SaveNoticeConfigSchema>;

// ─── map ─────────────────────────────────────────────────────────────

/**
 * `map` node config — what the executor reads (ADR-0037 sequential
 * multi-instance: a per-item subflow that may durably pause).
 *
 * `flowName` and `collection` are execute-time required. The historical
 * undeclared `flow` alias is NOT part of this contract: the ADR-0087 D2
 * conversion `flow-node-map-flow-alias` rewrote it at load for protocol 17's
 * window (#4045 — the `notify.source` graduation path); retired from the load
 * path at 18 (#23487), it rewrites only stored flows, so an authored `flow`
 * meets the prescription below and the executor only ever sees `flowName`.
 *
 * `collection` is a `value` slot whose literal is a list (#19939,
 * {@link FlowCollectionSlotSchema}), the same contract a `loop` with a `body`
 * declares: a CEL value envelope the executor evaluates in the run's scope, or
 * an inline array.
 */
export const MapConfigSchema = lazySchema(() => strictObject({
  surface: 'this map node config',
  history: BUILTIN_NODE_CONFIG_HISTORY,
  guidance: {
    flow:
      'The `map` node config key `flow` was removed in @objectstack/spec 18 (ADR-0087 D2) — it was an undeclared '
      + 'executor fallback no schema or form described, which the loader rewrote to `flowName` until this release. '
      + 'Use `flowName`. Rename the key; the value (the per-item subflow\'s name) is unchanged. If `flowName` is '
      + 'also present, the two name DIFFERENT subflows — decide which flow runs per item, put it on `flowName`, and '
      + 'delete `flow`. '
      + 'Run `os migrate meta --from 16` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  },
}, {
  /**
   * The list each item's subflow runs for — a CEL value envelope evaluated to a
   * list, or an inline array; a string is refused (#19939,
   * {@link FlowCollectionSlotSchema}).
   */
  collection: FlowCollectionSlotSchema,
  /** The per-item subflow (execute-time required). */
  flowName: z.string().describe('Subflow run for each item — it may pause (e.g. an approval)'),
  /** Variable the current item is bound to inside each item's scope — never a `$` name: those are the engine's (#22572). */
  iteratorVariable: flowBoundVariableNameSchema('iteratorVariable').default('item')
    .describe('Variable holding the current item — a name without a leading `$` (the `$` names are the flow engine\'s own), read as `{{ name }}`'),
  /** Optional variable the zero-based index is bound to — never a `$` name (#22572). */
  indexVariable: flowBoundVariableNameSchema('indexVariable').optional()
    .describe('Optional variable holding the current index — a name without a leading `$` (the `$` names are the flow engine\'s own)'),
  /** The object whose stored row, found by the item's id, is the child's record. Without it an item is data and the child has no record. */
  itemObject: z.string().optional()
    .describe("When the items are records, the object whose stored row, found by the item's id, is the child's record. Without it an item is data and the child has no record"),
  /**
   * Params passed to each item's subflow — a `value` slot per key (#19939):
   * a CEL value envelope evaluated once per item, in the parent's scope with
   * the item (and index) variable bound, or a literal; a `{token}` template
   * is refused ({@link FlowValueSlotSchema}).
   */
  input: z.record(z.string(), FlowValueSlotSchema).optional()
    .describe(
      "Params passed to each item's subflow, keyed by its input variables: each value a CEL value envelope "
      + '`{ dialect: \'cel\', source }` evaluated per item (the item variable is in scope), or a literal written '
      + 'as it is — a `{…}` template token is refused',
    ),
  /** Variable the ordered list of per-item outputs is bound to — never a `$` name: those are the engine's (#22502). */
  outputVariable: flowBoundVariableNameSchema('outputVariable').optional()
    .describe("Each item's subflow output, collected in order — bound to a name without a leading `$` (the `$` names are the flow engine's own), read as `{{ name }}`. An item whose run was cancelled keeps its slot as the closed marker `{ $status: 'cancelled', $itemRunId }`: never an output, and not counted as a run. In a flow that goes on after a failed step (`errorHandling.strategy: 'continue_on_error'`) an item whose run failed keeps its slot the same way, as `{ $status: 'failed', $itemRunId }`"),
}));

export type MapConfig = z.input<typeof MapConfigSchema>;
export type MapConfigParsed = z.infer<typeof MapConfigSchema>;

// ─── assignment ──────────────────────────────────────────────────────

/**
 * What an assignment value may be (#14149) — {@link FlowValueSlotSchema}'s rule
 * (built by the same factory), under the variable-worded description the
 * `assignments` map publishes.
 *
 * `.meta({ xExpression: 'value' })` is the declaration channel the expression
 * ledger reads for this slot (`FLOW_NODE_EXPRESSION_PATHS`'s `assignment`
 * entry, `flow-node-expression-paths.ts`): the marker rides `z.toJSONSchema`
 * onto the map's `additionalProperties` — `AssignmentConfigSchema` is exposed
 * to the reconciliation ratchet through `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`
 * (`schemaless-node-config.zod.ts`), and the ratchet walks that position as
 * the `*` segment, deriving the ledger path `assignments.*`. objectui's
 * inspector reads `xExpression` on string properties only, so the marker
 * changes no editor — the keyValue widget stores an envelope typed as JSON in
 * the value cell.
 */
export const AssignmentValueSchema = celValueSlotSchema(
  'Value the variable takes: a CEL value envelope `{ dialect: \'cel\', source }` evaluated by the expression engine '
  + '(the CEL stdlib such as `joinNonEmpty` is reachable), or a literal written as it is — a `{…}` template token in '
  + 'a string is refused (the template dialect is retired from value slots; a date macro is its CEL string form, '
  + '`isoDate(today())` / `isoDatetime(now())`)',
);

export type AssignmentValue = z.input<typeof AssignmentValueSchema>;
export type AssignmentValueParsed = z.infer<typeof AssignmentValueSchema>;

/**
 * A value of the bare legacy `assignment` config (#19939) — a literal, whose
 * strings are judged by {@link valueSlotTemplateRefusals} with an
 * envelope-shaped object read as the literal it is in that shape.
 */
const LEGACY_ASSIGNMENT_VALUE = z.unknown().superRefine((value, ctx) => {
  for (const refusal of valueSlotTemplateRefusals(value, { envelopeIsLiteral: true })) {
    ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
  }
});

/** What the refusal of the legacy `assignments: [{ variable, value }]` array says. */
export const ASSIGNMENT_ARRAY_FORM_PRESCRIPTION =
  '`assignments` is a map of variable name → value (`{ assignments: { total: { dialect: \'cel\', source: \'amount\' } } }`). The array form '
  + '`[{ variable, value }]` is a legacy shape the executor still reads but this contract does not describe — '
  + 'write the map, which is also the only shape that accepts a CEL value envelope.';

/**
 * `assignment` node config — what the executor reads (logic-nodes.ts), from
 * the value side (#14149).
 *
 * The canonical shape is the `assignments` map the descriptor and the Studio
 * keyValue editor declare: `{ assignments: { <variable>: <value> } }`. Its
 * keys are the author's variable names, so no fixed key set can describe it —
 * the contract is on the VALUES ({@link AssignmentValueSchema}), and the
 * expression ledger names the slot as `assignments.*`.
 *
 * Two legacy shapes the executor still normalizes are read-compatibility, not
 * contract: the bare `{ <variable>: <value> }` config (no wrapper — the
 * catchall here accepts it as-is, values untyped, envelope-shaped objects
 * included as the literals they always were) and the
 * `assignments: [{ variable, value }]` array, refused below with the map as
 * the prescription. Neither is offered for new authoring; the envelope form
 * is a feature of the canonical map only, so a flow that never used it is
 * unaffected in every shape.
 *
 * Not strict: an `assignment` node is exempt from `registerFlow()`'s
 * undeclared-key walk by design (its top-level keys may be variables), and a
 * closed shape here would contradict the descriptor's `additionalProperties:
 * true` the form↔Zod ledger pins.
 *
 * That openness is exactly why the top level needs its own `__proto__` guard
 * (#19151). `.catchall()`'s branch skips a `__proto__` own key above the
 * catchall schema, the same way `z.record()`'s branch skips it above the key
 * schema — so on a surface whose own keys ARE author-named variables, a
 * variable named `__proto__` parsed as SUCCESS and came back missing. It is
 * refused here instead; `assignments` one level down keeps its own guard,
 * because the two are different parsers at different depths and neither
 * covers the other.
 *
 * Its targets are bindings, so none is a `$` name (#22572): those are the flow
 * engine's, and `assignments: { $record: … }` would overwrite the trigger
 * record for the rest of the run. The canonical map's KEY schema is the rule
 * (`flowBoundVariableNameSchema`), so the published JSON Schema states it as
 * `propertyNames.pattern`. A bare config's top-level keys are refused by the
 * same rule in the `superRefine` below — a `.catchall()` sees values, never
 * keys, so no key schema reaches them, and that one site is a declared
 * dropped refinement. A FLOW is judged at its own door, which reads every shape
 * the executor binds, the legacy array included (`FlowSchema`'s `assignment`
 * arm, {@link flowAssignmentTargets}): this contract is applied by no door.
 */
export const AssignmentConfigSchema = lazySchema(() => refuseCatchallProtoKey(z.object({
  /** Variable name → value; the canonical authoring surface. */
  assignments: refuseRecordProtoKey(
    z.record(flowBoundVariableNameSchema('assignmentTarget').min(1), AssignmentValueSchema, {
      // The array form is a TYPE error on this slot; the message is the
      // prescription, carried on the record's own `invalid_type` issue because
      // an object-level refinement never runs once a property has failed its
      // type (Zod aborts the object) — measured, not assumed.
      //
      // [#22572] A refused KEY arrives as the record's own `invalid_key`
      // issue, whose default message ("Invalid key in record") drops the key
      // schema's sentence into a nested list; lift that sentence — the `$`
      // rule's remedy — onto the issue the author reads.
      error: (issue) => {
        if (issue.code === 'invalid_key') return (issue as { issues?: ReadonlyArray<{ message?: string }> }).issues?.[0]?.message;
        return Array.isArray(issue.input) ? ASSIGNMENT_ARRAY_FORM_PRESCRIPTION : undefined;
      },
    }),
    // [objectstack#18847] `__proto__` ONLY. This slot's key type carries no
    // grammar beyond the `$` rule (`flowBoundVariableNameSchema(…).min(1)`),
    // so this schema accepts `constructor` and `prototype` — only `__proto__`
    // is structurally unreachable by any key schema (see
    // `refuseRecordProtoKey`'s docblock), so it alone is refused here. A flow
    // is judged at its own door as well: the automation engine's registration
    // refuses a variable key whose name, or any dot-separated part of it, is
    // `__proto__`, `constructor` or `prototype`.
    'assignments',
  ).optional()
    .describe('Variables to set: each key is a variable name, each value a CEL value envelope or a literal'),
})
  // Open by design: the bare legacy `{ <variable>: <value> }` config and any
  // top-level key an author names live here. [#19939] Each such value is a
  // literal (an envelope-shaped object included — nothing evaluates it here),
  // and one still spelling the retired `{…}` template dialect is refused like
  // in the map, so the bare shape is no way around the retirement.
  .catchall(LEGACY_ASSIGNMENT_VALUE)
  // [#22572] …and each such KEY is a binding, judged by the `$` rule the map's
  // key schema is: the bare shape is no way around it either. The executor
  // binds top-level keys only when there is no `assignments` map or array, so
  // those are the keys judged here; the map's keys and the array form are the
  // `assignments` slot's own.
  .superRefine((config, ctx) => {
    for (const target of flowAssignmentTargets(config)) {
      if (target.path[0] === 'assignments' && target.path.length > 1) continue;
      const message = flowBoundVariableNameRefusal('assignmentTarget', target.name);
      if (message !== undefined) ctx.addIssue({ code: 'custom', path: [...target.path], message });
    }
  }),
  // [#19151] `__proto__` ONLY, and for the same structural reason
  // the `assignments` slot above refuses it: `handleCatchall`'s
  // `if (key === "__proto__") continue;` runs above `_catchall.run`, so no
  // catchall schema can ever see the key. `constructor`, `prototype` and
  // every other reserved-looking name reach the catchall unskipped and
  // round-trip intact (measured), so this schema accepts them — nothing here
  // narrows this surface's accept set beyond the one name zod makes
  // unrepresentable. The automation engine's registration refuses a variable
  // key whose name, or any dot-separated part of it, is `__proto__`,
  // `constructor` or `prototype`, so a flow naming one does not register.
  'an `assignment` node config',
));

export type AssignmentConfig = z.input<typeof AssignmentConfigSchema>;
export type AssignmentConfigParsed = z.infer<typeof AssignmentConfigSchema>;
