// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Action protocol schemas — `ActionSchema`, the `action` metadata type, and the parts it is built from.
 *
 * An action is a command a user or an AI agent runs: a button on a record
 * header, a list row or a list toolbar, or on a page. Its `type` names the
 * dispatch route — a `script` body or handler, a `url`, a `flow`, an `api`
 * endpoint, a `modal` or a `form` — and `locations` names the surfaces that
 * draw it. Declare one with `defineAction`.
 *
 * Beside {@link ActionSchema}: {@link ActionParamSchema} (one input of the
 * param dialog), {@link ActionLocationSchema} (the surfaces),
 * {@link ActionAiSchema} (how an agent is offered the action),
 * {@link ActionRefusalSchema} (one entry of the `refusals` catalogue a
 * `script` body refuses through) and {@link InlineActionSchema} (an action
 * declared inline on a page element instead of registered by name).
 */

import { z } from 'zod';
// The location vocabularies' values, declared zod-free so `@objectstack/spec/browser-safe`
// can serve them (#40029); re-exported here so `./ui` serves the same arrays.
import { ACTION_LOCATIONS, PAGE_COMPONENT_ACTION_LOCATIONS } from './action-locations';
import { enumWithRetiredValues, retiredKey } from '../shared/retired-key';
import { ASK_AI_RETIRED } from './action-ask-ai-retired';
import { FieldType, LookupFilterEntrySchema } from '../data/field.zod';
import { REFERENCE_VALUE_TYPES } from '../data/field-value-types';
// #6970 — the authoring gate on `defaultValue` runs the SAME value contract the
// dispatcher runs at submit, through the shared `defaultValue` discriminator
// module (#7127 — one module, two consumers; the literal-check core lives
// there). Imported file-directly (never via a barrel): `default-value-shape`
// and `field-value.zod` reach only `shared/` + `data/` + `system/`, and
// `action-params.zod` only `data/` + `api/` + `shared/`, so none can close a
// cycle back to `ui/`.
import { MULTI_CAPABLE_TYPES, isMultiValueField } from '../data/field-value.zod';
import { checkLiteralDefaultValue, isExpressionEnvelopeDefault } from '../data/default-value-shape';
import { isActionParamValuePresent } from './action-params.zod';
// #17319 — the action's `execution` declaration is the bulk def's OWN enum,
// imported rather than re-declared: the maintainer ruling (decision batch #121
// item 3) admits no third spelling of the two dispatch contracts, and sharing
// the schema object is the only form of that which cannot drift. Imported
// file-directly for the reason the neighbours above are: `bulk-action.zod`
// reaches only `shared/` + `data/`, so it cannot close a cycle back to `ui/`.
import { BulkActionExecutionSchema } from './bulk-action.zod';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { SNAKE_CASE_IDENTIFIER_PATTERN } from '../shared/snake-case-identifier';
import { EvaluatedExpressionInputSchema, ExpressionSchema } from '../shared/expression.zod';
import { evaluatedExpressionUnionRefusal } from '../shared/evaluated-slot-union';
import { I18nLabelSchema, InlineLocaleMapSchema } from './i18n.zod';
import { NON_BLANK_STRING } from '../shared/refinement-projection';
import {
  ACTION_CONFIRM_TEXT_TEMPLATE_DESCRIBE,
  ACTION_DESCRIPTION_TEMPLATE_DESCRIBE,
  ACTION_OUTCOME_MESSAGE_TEMPLATE_DESCRIBE,
  ACTION_PARAM_HELP_TEXT_TEMPLATE_DESCRIBE,
  ACTION_SUCCESS_MESSAGE_TEMPLATE_DESCRIBE,
  actionCopyRefusals,
  actionCopyTemplateSlot,
} from './action-copy-template';
import { templateExpressionInput } from '../shared/typed-expression-input';
import { HookBodySchema } from '../data/hook-body.zod';
import { actionScriptCapabilities, handlerScriptMemoryMb, openHandlerFunction, refuseHandlerFunctionContradictions } from '../data/handler-function';
// [#34273] An action's refusal catalogue: the hook catalogue's entry shape,
// code spelling, literal-throw reading and sentences — import-free leaves.
// [#34374 PR2] …and its declared texts: the hook texts' entry shape, key
// spelling, literal `ctx.text` reading and sentences, from the same leaves.
import { declaredRefusalEntrySchema, declaredTextEntrySchema } from '../data/declared-entry.zod';
import {
  HOOK_REFUSAL_CODE_PATTERN,
  HOOK_TEXT_KEY_PATTERN,
  actionRefusalsWithoutSandboxedBody,
  actionTextsWithoutRunnableCode,
  hookRefusalCodesThrownIn,
  hookRefusalReasonsThrownIn,
  isUndeclaredThrownReason,
  hookTextKeysAskedIn,
  undeclaredActionRefusalCodeAtSave,
  undeclaredActionRefusalReasonAtSave,
  undeclaredActionTextKeyAtSave,
} from '../data/hook-refusal-codes';
// [#25653] Import-free leaf, shared with `HookSchema`: the identity-assignment
// set, the body-source reading and the refusal text.
import {
  identityAssignmentBodyWriteRefusal,
  identityAssignmentWritesNamedIn,
} from '../identity/identity-assignment-body-writes';
// Imported file-directly (not via the kernel barrel): the module is
// deliberately import-free, so this cannot introduce a cycle.
import { PUBLIC_AUTH_FEATURE_NAMES, lowerRequiresFeature } from '../kernel/public-auth-features';
import { MEMBERSHIP_REACH_NAMES, lowerRequiresMembershipReach } from '../identity/membership-reach';
import { strictUnknownKeyError } from '../shared/suggestions.zod';
import { strictObject } from '../shared/strict-object';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { lazySchema } from '../shared/lazy-schema';
import { aiJsonSchemaSlot } from '../shared/ai-json-schema-slot';
import { ACTION_TARGET_ALIASES } from './action-target-aliases';
import { ON_SUCCESS_EXECUTORS, onSuccessBesideExecutorRefusal } from './action-on-success-executor';
import { refuseDeclarativeUpdateContradictions, type DeclarativeUpdateSurface } from './action-declarative-update';
import { CONFIRM_BESIDE_PARAMS_REFUSAL, declaresConfirmBesideParams } from './action-confirm-beside-params';
import { NOTICES_WITHOUT_DIALOG_REFUSAL, actionNoticesSchema, declaresNoticesWithoutDialog } from './action-notices';
import { ACTION_HANDLER_READS_DESCRIBE, ActionHandlerReadsSchema } from './action-handler-reads';
// [#40960] The toast tone per outcome, beside `outcomeMessages`: its own module (ruling B, record 7636978050).
import { ACTION_OUTCOME_SEVERITY_DESCRIBE, ActionOutcomeSeveritySchema, refuseStrayOutcomeSeverity } from './action-outcome-severity';
import { navigationTargetRefusal } from './navigation-target';
import { misspeltBrowserTimeZoneHole, misspeltBrowserTimeZoneHoleRefusal } from './action-target-context';
// [#31840] The same-origin read rule an action's `preflight` reads under — the
// one a page element's `api` data source reads under too (`page.zod.ts`). An
// import-free leaf, so it cannot close a cycle back to `ui/`.
import {
  API_READ_NO_CREDENTIALS,
  API_RESPONSE_PATH_RE,
  SAME_ORIGIN_API_PATH_RE,
  sameOriginApiPathRefusal,
} from './same-origin-api-read';

/**
 * Semantic near-misses — a different **word** for the same intent, usually
 * borrowed from a neighbouring schema where that word is correct. Edit distance
 * cannot reach these (`description` → `helpText`), so they are named
 * explicitly; plain case/underscore slips (`help_text` → `helpText`) are left to
 * the factory's edit-distance fallback. Mirrors the `FIELD_TYPE_ALIASES`
 * pattern in `shared/suggestions.zod.ts`.
 *
 * Keys are matched case-insensitively with separators removed (see
 * {@link strictUnknownKeyError}).
 */
const ACTION_PARAM_KEY_ALIASES: Readonly<Record<string, string>> = {
  // The objectql/runtime field shape spells a lookup target `reference_to`, and
  // objectui's resolved param calls it `referenceTo`. Dropping either is the
  // exact #3405 failure: a targetless picker degrades to a raw-UUID text box.
  referenceto: 'reference',
  referenceobject: 'reference',
  referencedobject: 'reference',
  targetobject: 'reference',
  // `visibleWhen` is a declared key of its own (objectstack#47671): a condition
  // on what is entered in the dialog. `visible` is who is offered the param.
  visibleon: 'visible',
  visibility: 'visible',
  description: 'helpText',
  help: 'helpText',
  default: 'defaultValue',
  // The words an author borrows from `FieldSchema` (`readonly`) or widget
  // vocabulary (`disabled`) for "the user must not edit this". On a param the
  // declared contract is `carryOver` (commit 0e4e51b0a): non-editable AND still
  // submitted verbatim — which is the half `readonly`'s field semantics
  // (write-path strip) would get exactly wrong here.
  readonly: 'carryOver',
  disabled: 'carryOver',
};

/**
 * Custom zod `error` for the `.strict()` {@link ActionParamSchema} (#3405 part 3).
 *
 * Before this, the schema was zod-default `.strip`: a key it does not declare was
 * **silently discarded**, and the param went on parsing. That is how a correctly
 * intended `reference: 'sys_user'` became a text box asking a human to paste a
 * UUID, with no error anywhere — the config was eaten and the UI lied about why
 * (ADR-0078 no-silently-inert-metadata, ADR-0049 enforce-or-remove).
 *
 * Built by {@link strictUnknownKeyError} — the shared factory this schema's
 * hand-rolled #3746 map was generalized into (#4001): it names the offending
 * key(s) and, when one is a recognisable spelling of a declared key, points at
 * the canonical one.
 */
/**
 * Guidance for `color` — declared one layer down on `SelectOptionSchema`
 * (`data/field.zod.ts`), and still not a key of THIS shape.
 *
 * `visibleWhen` shared this text until #5016. The two were separated on
 * measurement rather than on symmetry: both are declared on a FIELD's option
 * list, but only one of them has a consumer an ACTION PARAM's option list can
 * reach.
 *
 *  - `visibleWhen` is now declared below, because the reader is on this path.
 *    An inline param's `options` are lowered VERBATIM (objectui
 *    `resolveActionParam`'s inline branch → `paramToField` →
 *    `getLazyFieldWidget`), and every option widget narrows the offered set
 *    through `useCascadingOptions` → `resolveCascadingOptions`, which reads
 *    exactly this key (ADR-0058 / objectui#2284).
 *  - `color` has no reader here. It is consumed only where a STORED value is
 *    displayed — the grid cell / detail badge (`SelectCellRenderer`) and the
 *    state-machine viewer. An action param's option list never reaches those:
 *    the dialog builds an input from it, submits the picked value, and drops
 *    the list. The select / multiselect / radio / checkboxes INPUT widgets read
 *    `label`, `value` and `visibleWhen`, and nothing else.
 *
 * So `color` here is not "not yet, pending #5016" — #5016 measured it and the
 * answer is no. Declaring it would add exactly the key that parses clean and
 * changes nothing (ADR-0078), and would delete the only sentence telling an
 * author where the vocabulary IS real.
 */
const actionParamOptionColorGuidance =
  '`color` is a per-option key of a FIELD\'s option list (`SelectOptionSchema` in '
  + '`data/field.zod.ts`), read where a STORED value is displayed — the grid cell and the '
  + 'detail badge. An action param\'s options are never rendered that way: the dialog builds '
  + 'an INPUT from them, submits the picked value and discards the list, so no renderer would '
  + 'read `color` here even if this shape declared it (measured this). Drop the key — to '
  + 'colour the value once it is stored, declare the option list on the FIELD.';

/**
 * Guidance for per-option keys that no spec shape declares at all.
 *
 * `icon` / `disabled` exist only in objectui's internal `SelectOptionMetadata`
 * interface, which nothing populates from metadata and no widget reads — so
 * unlike `color` / `visibleWhen` there is no "one layer down" to point at, and
 * saying there was would be the false-prescription class this campaign has
 * already shipped four times (ledger finding 18).
 *
 * #5016 re-measured both before deciding whether to converge the spec on
 * objectui's interface (its option C) and found the same thing the batch-14
 * pass did: `SelectOptionMetadata.icon` has no reader anywhere in objectui, and
 * every `disabled` in the four option widgets is the FIELD-level `props.disabled`,
 * never a per-option one. C was therefore not taken.
 */
const actionParamOptionUndeclaredAnywhere = (key: 'icon' | 'disabled'): string =>
  `no option shape in the spec declares \`${key}\` — not this one, and not the field-level `
  + `\`SelectOptionSchema\`. It exists only inside objectui's own `
  + `\`SelectOptionMetadata\` type, which no metadata path populates and no widget reads. An `
  + `action param's options are \`{ label, value, visibleWhen }\`; drop the key.`;

/**
 * [#24814, ADR-0032 Decisions 2–3] A registered action's `confirmText` /
 * `successMessage` — a `template` slot over the roots the console's runner
 * binds, one family with the page action rows' copy keys
 * (`./action-copy-template.ts`), which also keeps the inline locale map
 * `I18nLabelSchema` took. The `template` input is built HERE, at the declaring
 * file, so the expression-surface census sees every position.
 *
 * [#27948, ruling A, step 2] The param dialog's `description` and each
 * `outcomeMessages` entry joined the family with their locale map; a param's
 * `helpText` joined it without one, and took the map one step later (#28266 —
 * {@link actionParamHelpText}).
 */
const actionCopy = (key: 'confirmText' | 'successMessage' | 'description' | 'outcomeMessages') => actionCopyTemplateSlot(templateExpressionInput(ExpressionSchema, actionCopyRefusals(key, { localeMap: true })), key, { localeMap: true });

/**
 * [#27948, #28266] A param's `helpText`: the copy family's slot, with the
 * inline locale map its siblings keep. It joined the family without one (it
 * was a plain string), which left the hint the one sentence of an INLINE
 * action — a page button's `properties.action`, which no translation bundle
 * reaches — that could not be written per locale while the dialog's title,
 * line, option labels and toast could. A registered action's param is still
 * translated through the bundle (`_actions.<action>.params.<param>.helpText`,
 * `system/translation.zod.ts`); the map is the inline form beside it, read by
 * the same `pickLocalized` order as `label`.
 */
const actionParamHelpText = () => actionCopyTemplateSlot(templateExpressionInput(ExpressionSchema, actionCopyRefusals('helpText', { localeMap: true })), 'helpText', { localeMap: true });

/**
 * Per-option visibility predicate (CEL) — the option is offered only when
 * this evaluates TRUE. Omit = always available (#5016).
 *
 * Same key, same engine and same binding environment as
 * `SelectOptionSchema.visibleWhen` one layer down, so one vocabulary covers
 * both surfaces: it expresses dependent options (`record.country == 'cn'`)
 * AND role/context gating (`'admin' in current_user.positions`). In a
 * dialog `record` is what is entered in the dialog and nothing else, as it
 * is for the param's own `visibleWhen` in `ActionParamSchema`, so a param can gate its
 * options on a SIBLING param the user has already filled. The record the
 * action runs on is not bound: to read one of its fields, declare a param
 * that takes it over (`defaultFromRow`).
 *
 * ⚠️ Client-side hiding is UX, not authorization. `enforceActionParams`
 * validates the submitted value against this param's option VALUES
 * (ADR-0104 D2) — it does not evaluate per-option `visibleWhen` — so an
 * option gated for access-control reasons must also be refused by the
 * action's own body or a permission check. Hiding it in the dropdown is
 * bypassable.
 *
 * A declaration of its own, so the expression ledger can tell this slot from the
 * param's `visibleWhen`: it keys a slot by its top-level declaration and name.
 */
const actionParamOptionCondition = () => ({
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe("Per-option visibility predicate (CEL) — option is offered only when TRUE (else omitted). Same env as the field-level per-option visibleWhen (record + current_user). e.g. P`record.tier == 'gold'`"),
});

/**
 * Action Parameter Schema
 *
 * Defines inputs required before executing an action.
 *
 * Two declaration modes:
 *
 * 1. **Field-backed** (preferred) — reference an existing object field; the
 *    runtime resolves the field's label (i18n), type, validation rules,
 *    options, placeholder, help text, and widget mapping from object
 *    metadata. Cross-object references use `objectOverride`.
 *
 *    ```ts
 *    params: [
 *      { field: 'email' },                                 // same object
 *      { field: 'role', objectOverride: 'sys_member' },    // different object
 *    ]
 *    ```
 *
 * 2. **Inline** (legacy / bespoke) — declare `name`, `label`, `type` etc.
 *    inline when no matching object field exists. Inline values may also be
 *    used alongside `field` to override individual properties. A `lookup` /
 *    `master_detail` param declared this way MUST name its target object via
 *    `reference` — there is no field to inherit it from:
 *
 *    ```ts
 *    params: [
 *      { name: 'inspector', label: 'Inspector', type: 'lookup', reference: 'sys_user' },
 *    ]
 *    ```
 *
 * `name` is required unless `field` is provided (in which case it defaults
 * to the field name and is used as the request-body key).
 */
export const ActionParamSchema = lazySchema(() => strictObject(
  {
    surface: 'this action param',
    aliases: ACTION_PARAM_KEY_ALIASES,
    history:
      'Until this shape was closed, these were dropped silently — the param still parsed, so a mis-spelled ' +
      'config shipped as a control that quietly ignored it.',
  },
  {
  /** Request-body key. Defaults to `field` when `field` is set. */
  name: z.string().optional().meta({ title: 'Name' }),
  /** Reference an existing object field for label/type/validation/options. */
  field: SnakeCaseIdentifierSchema.optional().meta({ title: 'Field' }),
  /** Object that owns the referenced field (defaults to the action's parent object). */
  objectOverride: SnakeCaseIdentifierSchema.optional().meta({ title: 'Object Override' }),
  /** Overrides the resolved field label (or sets it for inline params). */
  label: I18nLabelSchema.optional().meta({ title: 'Label' }),
  /** Overrides the resolved field type (or sets it for inline params). */
  type: FieldType.optional().meta({ title: 'Type' }),
  /**
   * Widget override (#30259) — the same key, with the same vocabulary and the
   * same meaning, as `FieldSchema.widget`: it names a registered field
   * component (looked up as `field:` plus this name) that draws this param in
   * the dialog instead of the `type` default. `type` stays the VALUE's type;
   * the widget only changes how the value is picked.
   *
   * The case it exists for is a name that must be picked, not typed:
   * `widget: 'permission-ref'` on a `text` param lists the permission sets of
   * the security catalog and submits the chosen machine name — the picker
   * ADR-0131 D4 gives the grant column
   * `sys_user_permission_set.permission_set` ("a picker lists the registry, an
   * assignment names one of its entries"). Before this key no param could ask
   * for it, so Create User's `permissionSet` was a box for a typed name.
   *
   * Like the field key it is an open string, not an enum: an unregistered name
   * is kept and the dialog draws the `type` renderer instead, so it degrades
   * safely. The console reads it (#30260): `resolveActionParams` carries it
   * onto the resolved param — a field-backed param that inherits or restates
   * its `type` inherits the field's `widget` with it — and `paramToField` draws the named
   * widget. The server still validates the submitted value by `type`.
   */
  widget: z.string().optional().describe(
    'Widget override for this param — names a registered field component (resolved as `field:<widget>`) '
    + 'to draw it instead of the `type` default; same key and vocabulary as FieldSchema.widget, and `type` '
    + 'stays the value\'s type. e.g. "permission-ref" on a text param picks a permission set by name '
    + '(ADR-0131 D4). Degrades to the `type` renderer when unregistered.',
  ).meta({ title: 'Widget' }),
  /**
   * Required override; when omitted defaults to `false`. Consumers that wish
   * to inherit the underlying field's `required` flag should leave this
   * undefined in the source schema and resolve at runtime (the dialog
   * renderers check truthiness, so `false === undefined` for UI purposes).
   */
  required: z.boolean().optional().default(false).meta({ title: 'Required' }),
  /**
   * Select/picklist options override.
   *
   * #4001 批 14 closed the OPTION ENTRY. `ActionParamSchema` has been strict
   * since #3405/#3746 — the file's template — but **strictness does not
   * recurse**, so the entries inside `options` were still zod-default strip:
   * the param was validated, its option list was not, and the shell reported
   * success either way.
   *
   * **`strictObject`, not `.passthrough()` — measured, not inherited from the
   * sibling.** `bulk-action.zod.ts`'s option entry went `.passthrough()`
   * (#4909) and the reasoning there was specific: an authored bulk-action def
   * is "left as-authored", reaches the grid VERBATIM, and objectui's
   * `BulkActionParam` declares an explicit `[key: string]: unknown` catch-all,
   * so `bulkParamToField`'s spread carries extras into a genuinely open widget
   * vocabulary. Neither half of that holds here, and both were re-measured on
   * 2026-08-03 rather than assumed:
   *
   * 1. **This surface has a parsing door, and the door already strips.** An
   *    action is a registered metadata type, so an authored param reaches
   *    objectui through `getMetadataTypeSchema('action')`
   *    (`MetadataManager.validate` / `GET /api/v1/meta` / the Studio form).
   *    Parsing a real action whose option carried
   *    `color` / `icon` / `disabled` / `visibleWhen` returned
   *    `{"label":"Overload","value":"overload"}` — every extra already gone,
   *    silently, before any renderer sees it. `.passthrough()` would therefore
   *    not be preserving a live flow; it would be *opening* one.
   * 2. **The consumer type here is CLOSED, not a catch-all.** The dialog lowers
   *    a param through `paramToField` into field metadata, where the option
   *    vocabulary is objectui's `SelectOptionMetadata` — an enumerable
   *    interface (`label` / `value` / `color` / `icon` / `disabled` /
   *    `visibleWhen`), not an index signature. A closed target vocabulary is
   *    exactly the case where declaring beats tolerating.
   *
   * So the answer legitimately differs from the sibling's. What that left was a
   * real, separable question — *should* an action param's option list speak the
   * per-option vocabulary that a FIELD's `options` (`SelectOptionSchema`,
   * `data/field.zod.ts`) already declares? That was filed as #5016 rather than
   * guessed at here, and #5016 answered it **per key, on measurement**:
   *
   * - **`visibleWhen` — opened.** The reader is on this exact path and it works
   *   today. An inline param's `options` are lowered VERBATIM (at the console
   *   pin, `.objectui-sha` `5e15928b4631`, objectui `resolveActionParam`'s
   *   inline branch does `options: authoredOptions`, and `authoredOptions` is
   *   `resolveOptionLabels(param.options, ctx.locale)`, which returns the
   *   authored array itself when every `label` is already a string and
   *   otherwise re-spreads only the entries whose `label` is an inline
   *   per-locale map, resolving that `label`;
   *   `ActionParamDialog` re-spreads each entry to localise `label`;
   *   `paramToField` passes the array straight into the widget's field
   *   metadata), and `SelectField` / `MultiSelectField` / `RadioField` /
   *   `CheckboxesField` all narrow the offered set through
   *   `useCascadingOptions` → `resolveCascadingOptions`, which reads this key
   *   and accepts the `{ dialect, source }` envelope
   *   `EvaluatedExpressionInputSchema` emits. The spec door was the ONLY thing between an author and a working
   *   per-option gate.
   * - **`color` / `default` — not opened**, and `icon` / `disabled` not added to
   *   `SelectOptionSchema` either (#5016's option C). None has a reader an
   *   action param's option list can reach; each keeps a `guidance` entry
   *   saying where the vocabulary IS real. Declaring them would be the
   *   parses-clean-changes-nothing key ADR-0078 exists to keep out — and for
   *   `default` it would actively mislead, since a dialog param defaults
   *   through `defaultValue` one level up.
   *
   * **A FIELD-BACKED param that inherits its list** instead of declaring one
   * takes objectui's path, not the spec's. At the console pin (`.objectui-sha`
   * `f8267df93aba`), objectui's `packages/fields/src/resolveActionParams.ts`
   * resolves it as `authoredOptions ?? normaliseOptions(field.options, …)`
   * (`:650`–`:651`), and `normaliseOptions` returns
   * `{ ...raw, label, value: raw.value }` per entry (`:515`), so every key of an
   * inherited entry survives the resolver. An authored `options` array still
   * wins over the inherited one. Surviving is not being read: no reader of
   * `color` / `icon` / `disabled` on an inherited option is measured from this
   * repo, so the guidance below still refuses to prescribe "make it
   * field-backed and inherit" (ledger finding 18: a confidently wrong
   * prescription is worse than none, and an unmeasured one is no cure for it).
   *
   * The aliases are anchored on `SelectOptionSchema`'s own curated table (the
   * same idea, one layer down) rather than on edit distance, and deliberately
   * carry across ONLY the entries whose target this shape actually declares —
   * `never suggest a key the schema cannot accept` (ledger finding 12).
   */
  options: z.array(strictObject({
    surface: 'this action param option',
    history:
      'Until this shape was closed these were dropped silently — the param still '
      + 'rendered its picker, minus whatever the key was meant to colour, gate or disable.',
    aliases: {
      // Carried over from `SelectOptionSchema`'s table — same idea, and these
      // five point at keys THIS shape declares.
      text: 'label',
      name: 'label',
      title: 'label',
      key: 'value',
      id: 'value',
      // objectql/import-export spell the stored side this way.
      optionValue: 'value',
      optionLabel: 'label',
      displayName: 'label',
      // #5016 declared `visibleWhen` here, so `SelectOptionSchema`'s two
      // spellings for it now point at a key this shape accepts and can carry
      // across under the same finding-12 rule as the five above.
      visible: 'visibleWhen',
      showWhen: 'visibleWhen',
    },
    guidance: {
      // The per-option keys that are real one layer down but have no reader on
      // THIS path, plus the two that no spec shape declares at all. Each says
      // where the vocabulary lives and — critically — does NOT promise that a
      // field-backed param inherits it. objectui's `normaliseOptions` keeps an
      // inherited entry's keys by spread (the `options` docblock above cites the
      // pin and line), but no reader of them on the inherited path is measured
      // from this repo, so that promise would be an unmeasured one in exactly
      // the way ledger finding 18 warns about.
      //
      // `visibleWhen` is deliberately absent: it is a declared key now, and
      // `guidance` is consulted only from the `unrecognized_keys` path, so an
      // entry for it would be dead prose (`shared/alias-integrity.test.ts`).
      color: actionParamOptionColorGuidance,
      icon: actionParamOptionUndeclaredAnywhere('icon'),
      disabled: actionParamOptionUndeclaredAnywhere('disabled'),
      default: '`default` on an OPTION is the field-level picklist default (`SelectOptionSchema.default`). A dialog param defaults through `defaultValue` on the PARAM itself, one level up — write `defaultValue: \'<value>\'` there.',
    },
  }, {
    label: I18nLabelSchema,
    value: z.string(),
    ...actionParamOptionCondition(),
  })).optional().meta({ title: 'Options' }),
  /** Placeholder override. */
  placeholder: z.string().optional().meta({ title: 'Placeholder' }),
  /**
   * Help/description override — the hint under this input in the param
   * dialog. A `template` slot over `confirmText`'s roots (#27948) that also
   * takes an inline locale map (`{ en, "zh-CN" }`, #28266).
   */
  helpText: actionParamHelpText().optional().meta({ title: 'Help Text' }).describe(`Hint shown under this input in the action's param dialog — ${ACTION_PARAM_HELP_TEXT_TEMPLATE_DESCRIBE}`),
  /**
   * Default value for the dialog input — prefilled into the control when the
   * dialog opens, and submitted as shown if the user does not touch the field.
   *
   * A literal must satisfy this param's own value contract — the shape checked
   * below through the SAME `valueSchemaFor` the dispatcher runs at submit.
   *
   * A `date` param also takes a CEL envelope, `{ dialect: 'cel', source:
   * 'today()' }` (objectstack#48143). The dialog works it out when it opens, in
   * the organization's time zone, over no record (`dialogParamDefault`,
   * `@object-ui/core`); the day it gives is what is submitted. The server fills
   * in no default: a caller that leaves the param out sends no value.
   */
  defaultValue: z.unknown().optional().meta({ title: 'Default Value' }).describe("Value the dialog opens with: a literal in the param's own value shape, or on a `date` param a CEL expression worked out when the dialog opens, in the organization's time zone: `{ dialect: 'cel', source: 'today()' }` (also `daysFromNow(n)`, `daysAgo(n)`). No record is bound in it. The person can change it; what is shown is what is submitted, and a call that leaves the param out gets no default."),
  /**
   * Widget config for inline params (field-backed params inherit these from
   * the referenced field at runtime; inline values override). The param
   * dialog renders every param through the same field-widget renderer the
   * object form uses (objectui ADR-0059), so these mirror the corresponding
   * `FieldSchema` knobs.
   */
  /** Allow multiple values (file/image/lookup/user params → array value). */
  multiple: z.boolean().optional().describe('Allow multiple values (array value shape); mirrors FieldSchema.multiple.').meta({ title: 'Multiple' }),
  /** Accepted upload types (MIME types / extensions) for `file`/`image` params. */
  accept: z.array(z.string()).optional().describe('Accepted upload types (MIME types / extensions) for file/image params.').meta({ title: 'Accepted Types' }),
  /** Max upload size in bytes for `file`/`image` params. */
  maxSize: z.number().int().positive().optional().describe('Max upload size in bytes for file/image params.').meta({ title: 'Max Size (bytes)' }),
  /**
   * Reference target for an inline `lookup` / `master_detail` param — the
   * object whose records the picker searches. Field-backed params inherit it
   * from the referenced field, so it is only needed inline.
   *
   * Without it the dialog cannot query anything and degrades to a plain text
   * input asking for a raw record id, which is unusable for a human — hence
   * the `.refine()` below rejects a targetless lookup param at parse time.
   *
   * Key name deliberately mirrors `FieldSchema.reference` so the same spelling
   * works in both places.
   */
  reference: SnakeCaseIdentifierSchema.optional().describe('Reference target object for inline lookup/master_detail params; mirrors FieldSchema.reference.').meta({ title: 'Reference Object' }),
  /**
   * Candidate filters for this param's record picker — the key, the entry
   * shape and the rules of `FieldSchema.lookupFilters` (the precedent: same
   * word, same concept, one entry schema, {@link LookupFilterEntrySchema}),
   * declared on the param so an action can narrow ITS picker without changing
   * the field it borrows.
   *
   * - **Beside the borrowed field's.** On a field-backed param these entries
   *   are applied in addition to the field's own `lookupFilters`: a param
   *   narrows the picker it borrows, never widens it.
   * - **`{ $record }` reads the row the dialog was opened on.** The dialog of
   *   an action dispatched on one record — a record page's header, a list
   *   row — replaces a `{ $record: 'path' }` value with that row's value, the
   *   row as the server SERVED it, so a path may also name `<block>.<leaf>`
   *   of the object's `attachedOnRead` block (maintainer ruling 7722908200,
   *   「D 服务端给出「不能转给谁」」: the approval request serves who may not
   *   take its reassignment, `viewer.reassign_refused_user_ids`, and the
   *   Reassign picker filters `id notIn` that list). A dispatch with no single
   *   record — a bulk action over selected rows, an action with no record —
   *   leaves every `{ $record }` entry out, and so does an empty value (the
   *   field's empty-value rule: an empty referenced value leaves the entry
   *   out), which is what offers everyone when the server refuses no one.
   *   A true lookup hop (`account.region`) resolves only when the served row
   *   already holds the related record expanded: unlike the record form, the
   *   dialog fetches no hop row.
   * - **The picker narrows the choice only.** The action's own door stays the
   *   authority over what it accepts; a filter here keeps the person from
   *   picking what the door would refuse, it does not replace the refusal.
   *
   * Only a reference param has a picker: a param whose `type` is set to
   * anything but `lookup`, `master_detail`, `user` or `tree` is refused with
   * this key (the `.superRefine()` below).
   */
  lookupFilters: z.array(LookupFilterEntrySchema).optional().describe(
    'Candidate filters for this param\'s record picker: the entry shape of FieldSchema.lookupFilters '
    + '({ field, operator, value, orEmpty }). On a field-backed param they apply in addition to the field\'s own. '
    + 'A { $record: "path" } value reads the row the action\'s dialog was opened on (a record header or a list row), '
    + 'as the server served it, so the path may also name `<block>.<leaf>` of the object\'s attachedOnRead block; '
    + 'with no single row (a bulk action), or an empty value, the entry is left out. A path that names a list pairs '
    + 'with notIn, which sends the whole list. A lookup hop ("account.region") '
    + 'resolves only when the served row already holds the related record expanded: the dialog fetches no hop row. '
    + 'Lint refuses a path the row does not have, a `field` the picked object lacks, and filters on a borrowed field '
    + 'that is not a reference (`object-field-ref-unknown`). Narrows the picker only: the '
    + 'action\'s door stays the authority. Only on a lookup, master_detail, user or tree param.',
  ).meta({ title: 'Lookup Filters' }),
  /**
   * [#40212, ruling 7879706667] Whether the action's door reads this param's
   * record ids IN THE CALLER'S OWN SCOPE before anything runs. Absent means
   * yes: on every action, every id a reference param carries (each element of
   * a `multiple` one) is read with the caller's own read, as `recordId` and
   * `_selectedIds` are, and an id the caller cannot read refuses the call with
   * `404 RECORD_NOT_FOUND`. A hidden row and an id naming nothing are one
   * answer. A value that is not an id (an object, a boolean, a nested list) is
   * refused `400`, and a param whose field or target object the door cannot
   * resolve declines `503`: no id reaches the body unread. This holds whichever arm runs (a script body, a handler, a flow, a
   * declarative update or an api forward), because a body runs elevated and
   * would otherwise act on a record its caller cannot see.
   *
   * `false` is the author's exemption, for an action whose param legitimately
   * names a record the caller cannot read (an administrator's door that takes
   * a user or an organization from outside the caller's own). The body then
   * owns the check.
   *
   * Only a reference param is read: a param whose `type` is set to anything
   * but `lookup`, `master_detail`, `user` or `tree` is refused with this key
   * (the `.refine()` below).
   */
  checkAsCaller: z.boolean().optional().describe(
    'Whether the door reads this reference param\'s record ids in the caller\'s own scope before a registered '
    + 'action runs, on every arm (script, handler, flow, declarative update, api). Absent means yes: an id the caller '
    + 'cannot read (each element of a multiple param) refuses the call with 404 RECORD_NOT_FOUND, the per-record '
    + 'door\'s answer; a value that is not an id is refused 400, and a param whose object the door cannot resolve '
    + 'declines 503. false is the author\'s exemption for an action whose param legitimately names a record the caller '
    + 'cannot read; the body then owns the check. Only on a lookup, master_detail, user or tree param of a registered '
    + 'action; an inline action\'s param refuses it.',
  ).meta({ title: 'Check As Caller' }),
  /**
   * When true, the param's default value is pulled from the current row record
   * (key = the resolved field name) when the action runs from a list row (`record_row` / `record`)
   * context. Useful for edit dialogs that pre-fill from the selected row.
   */
  defaultFromRow: z.boolean().optional().meta({ title: 'Default From Row' }),
  /**
   * Carry-over declaration (maintainer ruling 2026-08-25, commit 0e4e51b0a): the param's value is
   * carried through the dialog rather than collected from the user — seeded
   * from the current row (`defaultFromRow` is required alongside), rendered as
   * a NON-EDITABLE summary, and submitted VERBATIM in the request body.
   *
   * The knob exists because neither neighbour expresses this contract:
   *
   * - `visible: false` omits the param from the dialog AND from the submission
   *   — the measurement commit 0e4e51b0a records; a clone action that hid its facet params this way
   *   would silently stop copying them, which is exactly the defect shape
   *   commit 5cb62d88b fixed in `clone_permission_set`.
   * - Leaving the param editable invites the failure the ruling names: the
   *   clone dialog offered `member_default`'s `row_level_security` — a JSON
   *   array of 17+ policy objects — as a prefilled textarea on the platform's
   *   SANCTIONED clone path, where a hand-mangled-but-valid-JSON edit produces
   *   a clone granting MORE than its base, accepted without a word
   *   (`PermissionSetSchema` validates shape, not intent).
   *
   * "Not editable" is expressed by contract and enforced by the renderer
   * (maintainer ruling 2026-08-25, recommendation A, commit 0e4e51b0a): objectui's
   * `ActionParamDialog` renders a declared carry-over as a read-only summary
   * while keeping the seeded value in its submit state, so what is declared is
   * what is sent. Requiring `defaultFromRow: true` is the declared = enforced
   * half at authoring time — a carry-over with no row seed would render an
   * empty locked control and submit nothing, which is an authoring error, not
   * a rendering decision (ADR-0078).
   */
  carryOver: z.boolean().optional().describe(
    'Carry-over param: seed the value from the current row (requires defaultFromRow: true), '
    + 'render it as a non-editable summary in the dialog, and submit it verbatim in the request '
    + 'body. Unlike `visible: false` (which omits the param from the submission entirely), a '
    + 'carry-over param is always sent.',
  ).meta({ title: 'Carry Over' }),
  /**
   * Visibility predicate (CEL) — same scope as the action-level `visible`
   * (`current_user` / `data` / `features`). When it evaluates false the
   * dialog omits this param entirely. Use it to hide a param that the backend
   * only accepts under an opt-in capability, e.g. the create-user `phoneNumber`
   * param gated on `features.phoneNumber` so the form never offers a field the
   * default backend rejects. Absent = always visible.
   *
   * On an action that declares a `preflight`, the scope also holds `preflight`:
   * the answer the read's `path` selected, null until the answer to the current
   * URL arrives and when the read fails. `has(preflight.x)` is false on both. A
   * param a `${param.NAME}` hole of the read names is judged without it, since
   * hiding that param would withdraw the read it asks about. The server never
   * evaluates this predicate, so a param the answer may hide is not `required`.
   *
   * It does not read what is entered in the dialog. That is {@link visibleWhen},
   * whose `record` is the entered values; here `record` names nothing, and
   * `@objectstack/lint` warns about a read of it and names `visibleWhen`.
   */
  visible: EvaluatedExpressionInputSchema.optional().describe('Who is offered this param: a predicate (CEL) over the page (`current_user`, `features`); omits the param when false. For a condition on what is entered in another param, use `visibleWhen`. On an action that declares a `preflight`, it also reads `preflight`: the answer the read selected, null until it arrives and when the read fails (`has(preflight.x)` is false then). Not bound for a param that a `${param.NAME}` hole of the read names. The server checks `required` and never evaluates this predicate, so leave a param this predicate may hide optional.').meta({ title: 'Who Sees It' }),
  /**
   * Ask for this param only while the condition holds over what is entered in
   * the dialog (objectstack#47671): the key and the meaning of a form field's
   * `visibleWhen`, with the dialog as the form.
   *
   * `record` is the entered values by param name, a param with no value reading
   * as `null`; `current_user` is the person running the action (`id`,
   * `positions`, `isPlatformAdmin`, `organizationId`). Nothing else is bound.
   *
   * One rule, judged by the console's dialogs and by the server before the
   * action runs (`judgeActionParamConditions`, `@objectstack/formula`):
   *
   * - A param that is not asked for is not required, and reads as `null` in
   *   every other condition.
   * - Its value is not submitted. The dialog keeps what was typed while it is
   *   open, so choosing back shows it again. A caller that sends a value for it
   *   is refused with `400`.
   * - `required: true` beside this key means required while asked for.
   * - Beside `visible`, both must hold.
   * - A condition that cannot be evaluated asks for the param (ADR-0137 D3).
   *
   * The server judges what was submitted and fills in no default: a call that
   * leaves out a param with a `defaultValue` is judged with that param empty.
   *
   * A param with a `field` does not take over the field's own `visibleWhen`.
   */
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe('Predicate (CEL): ask for this param only while TRUE, judged over what is entered in the dialog. `record` is the entered values by param name (a param with no value is `null`), e.g. P`record.reason == \'duplicate\'`; `current_user` is the person running the action. The dialog and the server judge it alike: a param not asked for is not required, its value is not submitted, and a call that sends one is refused. `required: true` beside it means required while asked for. Params must not read each other in a circle. For who is offered the param, use `visible`.').meta({ title: 'Visible When' }),
  /**
   * Require a value for this param while the condition holds over what is
   * entered in the dialog (objectstack#47671): the key and the meaning of a form
   * field's `requiredWhen`, in the scope of {@link visibleWhen}.
   *
   * Judged only while the param is asked for, by the console's dialogs and by
   * the server alike. A static `required: true`, the param's own or the one it
   * takes over from its `field`, holds whatever this condition says. A condition
   * that cannot be evaluated refuses the submit and names the param (ADR-0137
   * D2).
   *
   * A param with a `field` does not take over the field's own `requiredWhen`.
   */
  requiredWhen: EvaluatedExpressionInputSchema.optional().describe('Predicate (CEL): this param must have a value while TRUE, judged over what is entered in the dialog, in the scope of `visibleWhen` (`record` is the entered values, `current_user` the person running the action), e.g. P`record.reason == \'duplicate\'`. Judged only while the param is asked for, by the dialog and the server alike. A condition that cannot be evaluated refuses the submit and names the param.').meta({ title: 'Required When' }),
  /**
   * Declarative capability gate (#2874): name a public auth feature flag
   * (see `PUBLIC_AUTH_FEATURES` in `@objectstack/spec/kernel`) and the schema
   * lowers it at parse time into the canonical `visible` predicate —
   * `features.X == true` (opt-in flag) or `features.X != false` (default-on),
   * AND-composed with any explicit `visible`. The sugar key is stripped from
   * the parsed output, so renderers/lint only ever see `visible`. Prefer this
   * over a hand-written `features.*` predicate: the flag name is
   * enum-checked and the gate/registry stay in lockstep.
   */
  requiresFeature: z.enum(PUBLIC_AUTH_FEATURE_NAMES).optional().describe('Public auth feature flag gating this param; lowered into `visible` at parse time.').meta({ title: 'Requires Feature' }),
}).refine(
  (p) => Boolean(p.name) || Boolean(p.field),
  { message: 'ActionParam requires either "name" or "field"' },
).refine(
  // An INLINE record-picker param must name its target object. Only inline
  // params are checked: a field-backed one inherits the target from the
  // referenced field's metadata, which is not visible at parse time.
  (p) => !(!p.field && (p.type === 'lookup' || p.type === 'master_detail') && !p.reference),
  {
    path: ['reference'],
    message:
      'ActionParam with type "lookup"/"master_detail" requires "reference" (the target object) when declared inline — without it the param dialog degrades to a raw record-id text input. Set `reference: \'<object>\'`, or use a field-backed param (`{ field: \'<lookup_field>\' }`) to inherit it.',
  },
).refine(
  // A carry-over param must have its row seed declared. The pair is checked at
  // parse time because the failure it prevents is silent at runtime: a
  // `carryOver: true` param with no `defaultFromRow` would render an empty
  // read-only control and submit `undefined` — the silent-drop shape commit 5cb62d88b fixed,
  // reintroduced through the very key added to close it.
  (p) => !p.carryOver || p.defaultFromRow === true,
  {
    path: ['carryOver'],
    message:
      'ActionParam with "carryOver" requires "defaultFromRow: true" — a carry-over param is '
      + 'seeded from the current row, rendered read-only and submitted verbatim; without the row '
      + 'seed it would render an empty locked control and submit nothing. Declare '
      + '`defaultFromRow: true`, or (for a fixed value the user should not see) use the action\'s '
      + '`bodyExtra` instead.',
  },
).refine(
  // A carried-over value is always sent; a param not asked for is never sent.
  (p) => !(p.carryOver === true && p.visibleWhen !== undefined),
  {
    path: ['visibleWhen'],
    message:
      'ActionParam "visibleWhen" cannot stand beside "carryOver": a carried-over value is always sent, and a param '
      + 'that is not asked for is never sent. Drop `visibleWhen`, or drop `carryOver` and let the person fill the param.',
  },
).refine(
  // A param's `lookupFilters` narrow a record PICKER: a param that draws none
  // (a stated non-reference `type`, or an inline param with no `type`, which
  // the dialog draws as text) would carry filters nothing reads.
  (p) => p.lookupFilters === undefined
    || (p.type !== undefined ? REFERENCE_VALUE_TYPES.has(p.type) : Boolean(p.field)),
  {
    path: ['lookupFilters'],
    message:
      'ActionParam "lookupFilters" narrows a record picker, so it applies only to a lookup, master_detail, user or '
      + 'tree param — a field-backed param on such a field, or an inline one declaring that `type`. This param draws '
      + 'no picker, so nothing would read the filters. Drop `lookupFilters`, or make the param a reference param.',
  },
).refine(
  // [#40212] `checkAsCaller` governs the door's read of a REFERENCE param's
  // ids: on any other param there are no ids to read.
  (p) => p.checkAsCaller === undefined
    || (p.type !== undefined ? REFERENCE_VALUE_TYPES.has(p.type) : Boolean(p.field)),
  {
    path: ['checkAsCaller'],
    message:
      'ActionParam "checkAsCaller" governs the door\'s caller-scope read of a reference param\'s record ids, so it '
      + 'applies only to a lookup, master_detail, user or tree param: a field-backed param on such a field, or an '
      + 'inline one declaring that `type`. This param carries no record id. Drop `checkAsCaller`.',
  },
).superRefine((p, ctx) => {
  // #6970 — an authored `defaultValue` is checked against the param's OWN
  // declared value contract, through the SAME `valueSchemaFor` the dispatcher
  // runs at submit (ADR-0104 D2, `validateActionParams`). One rule set, two
  // moments: whatever the dispatcher would refuse from a user is refused from
  // an AUTHOR, at the moment it is written.
  //
  // The gap this closes: `defaultValue` was `z.unknown()`, so a default that
  // can never satisfy its own param parsed clean, prefilled the control, and
  // 400'd at submit on a field the user never touched — with a message naming
  // the param but not the author's default as the cause. `datetime` is the
  // loudest instance (a human-readable wall clock, `2026-08-10T15:00`, which
  // `datetime-local` happily displays and `InstantValueSchema` refuses) but the
  // hole was every type: `number` + `'abc'`, `select` + a non-member, a
  // `multiple` param + a scalar. That is the "AI writes it wrong in bulk and
  // nothing says so" shape ADR-0078 / ADR-0049 exist to prevent.
  //
  // Checked ONLY where the declaration can answer the question — see the two
  // skips below. An authoring gate that guessed at what a field-backed param
  // inherits would reject valid metadata, which is worse than the silence it
  // replaces.
  if (!isActionParamValuePresent(p.defaultValue)) return;
  // `type` is the param's own override; absent it is inherited from the
  // referenced field at runtime and is not visible here (the same "leaves the
  // value shape open" default `validateActionParams` applies to an
  // unresolvable type).
  if (!p.type) return;

  // A date worked out when the dialog opens (#48143). Accepted by its shape, as
  // a field's is: what it evaluates to is the dialog's to answer.
  const isEnvelope = isExpressionEnvelopeDefault(p.defaultValue);
  if (p.type === 'date' && isEnvelope && (p.defaultValue as { dialect?: unknown }).dialect === 'cel') return;

  // Everything else goes down the LITERAL branch: a runtime token's spelling,
  // or an envelope on another type, is judged as the literal it would be at
  // submit. The parity pin in `action-param-default-value.test.ts` is the
  // contract, and `default-value-shape.ts`'s module note records the stance.
  const def = { type: p.type, multiple: p.multiple, options: p.options };
  const verdict = checkLiteralDefaultValue(def, p.defaultValue);
  if (verdict.ok) return;

  // ARITY is knowable only when the param states it. A field-backed param
  // inherits `multiple` from its field, so `{ field: 'owners', type: 'user',
  // defaultValue: ['a','b'] }` is a legal declaration whose array default this
  // gate must not call wrong. When the param is field-backed AND silent on
  // `multiple` AND the type is one whose arity `multiple` decides, accept
  // either arity and check only the ELEMENT shape.
  if (p.field && p.multiple === undefined && MULTI_CAPABLE_TYPES.has(p.type)) {
    if (checkLiteralDefaultValue({ ...def, multiple: !isMultiValueField(def) }, p.defaultValue).ok) return;
  }

  const detail = verdict.detail ?? 'invalid value';
  const key = p.name ?? p.field ?? '<unnamed>';
  ctx.addIssue({
    code: 'custom',
    path: ['defaultValue'],
    message:
      `Action param "${key}" (${p.type}): the default ${JSON.stringify(p.defaultValue)} cannot `
      + `satisfy this param's own value contract — ${detail}. The dialog would PREFILL this value `
      + 'and the submit would then be refused with that same message (ADR-0104 D2), for a field the '
      + 'user never touched — so the 400 names the param but not this default, which is the real '
      + "cause. Write the default in the param's declared value shape, or drop `defaultValue`."
      + (p.type === 'date' ? " For a day worked out when the dialog opens, write `{ dialect: 'cel', source: 'today()' }`." : '')
      + (isEnvelope && p.type !== 'date' ? ' An expression default is worked out on a `date` param only.' : ''),
  });
}).transform((p, ctx) => {
  // `requiresFeature` lowers into `visible`, who is offered the param. A param
  // is the one surface that also has a `visibleWhen`, which the lowering leaves
  // alone: it is set aside so the call keeps refusing the other slot elsewhere.
  const { visibleWhen, ...offered } = p;
  const lowered = lowerRequiresFeature(offered, ctx);
  // One shape on both paths, so the parsed type keeps the key as optional.
  return { ...lowered, ...(visibleWhen === undefined ? {} : { visibleWhen }) };
}));

/**
 * Action type enum values — the DISPATCH ROUTE of an action.
 *
 * The declarative single-record field write (#14092, maintainer ruling
 * 2026-09-01) is deliberately NOT a member. It is spelled as a parallel key —
 * `operation: 'update'` + `patch` — mirroring the list view's `bulkActionDefs`
 * vocabulary word for word, and it rides the `script` route: the platform
 * action route (`POST /api/v1/actions/<object>/<action>`) is where the write
 * is performed, and `type: 'script'` is that route's name on an action. So
 * `type` answers WHERE the action dispatches and `operation` answers WHAT the
 * platform does there; an `operation: 'update'` action keeps `type` at its
 * default and every other `type` beside it is refused (see
 * {@link refuseDeclarativeUpdateContradictions}).
 *
 * Why not a member: objectui's `ActionRunner` types its dispatch table
 * `Record<RunnableActionType, …>` on purpose, so a member added here stops the
 * console compiling until an executor exists — a coupling the ruling's
 * contract-first split (spec now, executor halves downstream) must not carry —
 * and a member would be a second spelling of the bulk def's `operation`.
 *
 * `ask_ai` was a member on the 19 prerelease line only and is RETIRED (ADR-0160
 * D7, seventh amendment): the shell's 「问 AI」 entry is the one way into the
 * assistant. It is declared with `enumWithRetiredValues`, so writing it is
 * answered with the prescription (`action-ask-ai-retired.ts`) rather than with
 * zod's list of members; no authoring surface converts it. Stored rows and
 * built artifacts are read without the action (the ADR-0087 conversion
 * `action-type-ask-ai-removed`), and `os migrate meta --from 18` deletes from
 * sources an `ask_ai` action that nothing names.
 */
const ACTION_TYPE_VALUES = ['script', 'url', 'modal', 'flow', 'api', 'form'] as const;
export const ActionType = enumWithRetiredValues(ACTION_TYPE_VALUES, { ask_ai: ASK_AI_RETIRED });
export type ActionType = z.input<typeof ActionType>;

/**
 * Action types that require a `target` field.
 * Derived from ActionType, excluding 'script' which allows inline handlers.
 * These types reference an external resource (URL, flow, modal, or API endpoint)
 * and cannot function without a target binding.
 */
const TARGET_REQUIRED_TYPES: ReadonlySet<string> = new Set(
  ActionType.options.filter((t) => t !== 'script'),
);

/**
 * Action Schema
 * 
 * **NAMING CONVENTION:**
 * Action names are machine identifiers used in code and must be lowercase snake_case.
 * 
 * **TARGET BINDING:**
 * The `target` field is the canonical way to bind an action to its handler.
 * - `type: 'script'` — `target` is recommended (references a script/function name).
 * - `type: 'url'`    — `target` is **required** (the URL to navigate to).
 * - `type: 'flow'`   — `target` is **required** (the flow name to invoke).
 * - `type: 'modal'`  — `target` is **required** (the modal/page name to open).
 * - `type: 'api'`    — `target` is **required** (the API endpoint to call).
 * - `type: 'form'`   — `target` is **required** (the FormView name to open, routed to `/_console/forms/:name`).
 * - `operation: 'update'` (on the default `script` route) — `target` is **refused**: the platform writes
 *   `patch` to the current record; there is nothing for a target to name (#14092).
 * 
 * The `execute` alias was **removed in protocol 17** (#3855). `target` is the
 * only handler slot, so no consumer has a second slot to disagree about. An
 * authored `execute` is rejected with the rename prescription rather than
 * silently stripped; `os migrate meta --from 16` listed the edit until the
 * protocol-16.x conversion aged out with its kit (#25767).
 * 
 * @example Good action names
 * - 'on_close_deal'
 * - 'send_welcome_email'
 * - 'approve_contract'
 * - 'export_report'
 * 
 * @example Bad action names (will be rejected)
 * - 'OnCloseDeal' (PascalCase)
 * - 'sendEmail' (camelCase)
 * - 'Send Email' (spaces)
 * 
 * Note: The action name is the configuration ID. JavaScript function names can use camelCase,
 * but the metadata ID must be lowercase snake_case.
 */
// Retired-VALUE prescriptions. Declared with `//` (never `/** */`) and ABOVE the
// enum's JSDoc deliberately: `build-docs.ts` takes a doc comment adjacent to the
// declaration as the reference entry's blurb, so a `/** */` here would displace
// the location table below. (House style set by the `crypto.hash` /
// `HookBodyCapability` and `array_agg` / `AggregationFunction` enum-value
// retirements — `data/hook-body.zod.ts`, `data/query.zod.ts`.)
const GLOBAL_NAV_RETIRED =
  '`global_nav` was removed from `ACTION_LOCATIONS` in @objectstack/spec 17 (ADR-0049 '
  + 'enforce-or-remove) — no running-app surface ever rendered it. The console command palette '
  + '(`⌘K`) builds its groups from nav items, objects, dashboards, pages, reports, recent items '
  + 'and record search; it reads no action metadata at all, so an action declaring this location '
  + 'never reached a user. The only thing that DID draw it was the App Studio designer, which '
  + 'previewed a command-palette frame for a surface the product does not have — an authoring '
  + 'tool teaching authors to write dead metadata (ADR-0078). Place the action on a location a '
  + 'renderer serves (`list`, `record`, `record_page`, `record_row`, `record_related`, '
  + '`record_section`), or — for an action that deliberately has no UI home, '
  + 'such as an object-less one invoked over REST/MCP/AI — declare it headless with '
  + '`locations: []`, which keeps its capability gate, param contract and audit trail. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

// The four page-part words protocol 19 replaced (objectstack#36495): a location
// now says what the action acts on. Each keeps a prescription keyed on the
// received value, so only a spelling that used to be legal is told it moved.
const PAGE_PART_LOCATIONS_RETIRED_TAIL =
  ' Protocol 19 names what an action acts on, not the part of the page it sits in: `list` (acts on '
  + 'no record), `record` (acts on one record: the record page and each list row), and the narrow '
  + 'words `record_page`, `record_row`, `record_related` and `record_section`. Which actions are '
  + 'buttons and in what order is the object\'s `actionLayout`. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';
const PAGE_PART_LOCATIONS_RETIRED: Readonly<Record<string, string>> = {
  list_toolbar: '`list_toolbar` became `list` in @objectstack/spec 19: write `list`.'
    + PAGE_PART_LOCATIONS_RETIRED_TAIL,
  list_item: '`list_item` became `record_row` in @objectstack/spec 19 — or `record`, when the action is also '
    + 'on the record page (`record_header` / `record_more` beside it).' + PAGE_PART_LOCATIONS_RETIRED_TAIL,
  record_header: '`record_header` became `record_page` in @objectstack/spec 19 — or `record`, when the action '
    + 'is also on each list row (`list_item` beside it).' + PAGE_PART_LOCATIONS_RETIRED_TAIL,
  record_more: '`record_more` became `record_page` in @objectstack/spec 19 — or `record`, when the action is '
    + 'also on each list row (`list_item` beside it). An action that was only in the record page\'s ⋯ menu '
    + '(`record_more` without `record_header`) keeps that fold with `component: \'action:menu\'`. A block '
    + 'whose own `location` is `record_more` (a bar of the ⋯ menu\'s actions) has no replacement word: the ⋯ '
    + 'menu is no location of its own now, and a bar at `record_page` leaves its actions out.'
    + PAGE_PART_LOCATIONS_RETIRED_TAIL,
};

export { ACTION_LOCATIONS, PAGE_COMPONENT_ACTION_LOCATIONS } from './action-locations';

// Only a spelling that USED to be legal gets a retirement message.
// Telling the author of `globalnav` that their value "was removed" would
// misinform, so everything else keeps zod's own enum error, which already
// lists the legal locations. (`array_agg` / `crypto.hash` precedent.)
function retiredActionLocationMessage(input: unknown): string | undefined {
  if (input === 'global_nav') return GLOBAL_NAV_RETIRED;
  return typeof input === 'string' && Object.prototype.hasOwnProperty.call(PAGE_PART_LOCATIONS_RETIRED, input)
    ? PAGE_PART_LOCATIONS_RETIRED[input]
    : undefined;
}

export const ActionLocationSchema = z.enum(ACTION_LOCATIONS, {
  error: (issue) => retiredActionLocationMessage(issue.input),
});
export type ActionLocation = z.input<typeof ActionLocationSchema>;

const RECORD_IS_NO_QUICK_ACTIONS_LOCATION =
  '`record` is not a place a `record:quick_actions` bar can be set to. On an action, `record` says what the '
  + 'action acts on: one record, drawn on the record page and on each list row. A bar sits in one place and '
  + 'draws that place\'s actions. On a record page write `location: \'record_page\'` (the bar\'s default, so '
  + 'the key can be left out): it draws the record page\'s actions, the ones placed at `record` included. A '
  + 'bar for another single place names it: `record_row`, `record_related`, `record_section` or `list`.';

const SELECTION_IS_NO_QUICK_ACTIONS_LOCATION =
  '`selection` is not a place a `record:quick_actions` bar can be set to. On an action, `selection` says the '
  + 'action acts on many records: it is drawn on the selection bar a grid shows once rows are selected, and '
  + 'that bar is the grid\'s own, ordered by the object\'s `actionLayout.selection`. A `record:quick_actions` '
  + 'bar draws one single place\'s actions: `record_page` (its default), `record_row`, `record_related`, '
  + '`record_section` or `list`.';

// The retired words, answered for a BAR. The shared prescriptions above are
// written for an action and offer `record` (an action on the record page AND
// each list row), which a bar refuses; a bar is told the one place to write.
const QUICK_ACTIONS_BAR_PLACES =
  ' A `record:quick_actions` bar names the one place it draws: `record_page` (its default), `record_row`, '
  + '`record_related`, `record_section` or `list`.';
// The house migrate sentence (`shared/retired-key.ts`), true only where a
// conversion covers the word: protocol 19's `action-locations-acted-on`
// rewrites a bar's `list_toolbar` / `list_item` / `record_header` and reports
// `record_more` as a TODO. No conversion ever covered a bar's own
// `global_nav` (the protocol-17 step stripped it from `action.locations`
// only), so that row carries no migrate sentence.
const QUICK_ACTIONS_BAR_PLACES_TAIL =
  QUICK_ACTIONS_BAR_PLACES + ' '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';
const QUICK_ACTIONS_BAR_RETIRED: Readonly<Record<string, string>> = {
  global_nav: '`global_nav` was removed from the action locations in @objectstack/spec 17: no surface ever drew it.'
    + QUICK_ACTIONS_BAR_PLACES,
  list_toolbar: '`list_toolbar` became `list` in @objectstack/spec 19: a bar on the list page toolbar writes '
    + '`location: \'list\'`.' + QUICK_ACTIONS_BAR_PLACES_TAIL,
  list_item: '`list_item` became `record_row` in @objectstack/spec 19: a bar on each list row writes '
    + '`location: \'record_row\'`.' + QUICK_ACTIONS_BAR_PLACES_TAIL,
  record_header: '`record_header` became `record_page` in @objectstack/spec 19: a bar on the record page writes '
    + '`location: \'record_page\'`, or leaves the key out.' + QUICK_ACTIONS_BAR_PLACES_TAIL,
  record_more: '`record_more` left the action locations in @objectstack/spec 19, and a bar of the ⋯ menu\'s '
    + 'actions has no replacement word: the ⋯ menu is no location of its own now. A bar at `record_page` draws '
    + 'the record page\'s actions and leaves out the ones folded into the ⋯ menu (`component: \'action:menu\'`).'
    + QUICK_ACTIONS_BAR_PLACES_TAIL,
};

/**
 * The places a `record:quick_actions` bar's own `location` can be set to:
 * every {@link ACTION_LOCATIONS} word except `record` (maintainer ruling A,
 * record 7251596106 on objectstack#38045) and `selection` (seat ruling A on
 * objectstack#36496: the bar takes the same set it took before that word).
 *
 * `record` answers "what does this action act on" — one record, on the record
 * page AND on each list row (`RECORD_SURFACES` in `@object-ui/types`). A bar
 * is in one place, so its question is "which place am I", and a two-place word
 * is no answer to it: a bar at `record` matched only the actions that declare
 * `record` literally, left out every `record_page` action and skipped the ⋯
 * fold a bar at `record_page` applies. The bar at `record_page` already draws
 * the actions placed at `record`, so nothing is lost by refusing the word.
 *
 * `selection` answers the same question for many records: an action placed
 * there is drawn on the selection bar a grid shows once rows are selected, a
 * bar the grid owns and the object's `actionLayout.selection` orders. A
 * `record:quick_actions` bar has no selection to act on, so the word is
 * refused on it with a prescription naming the single places.
 *
 * Derived from the shared enum with `.exclude()`, never a copy of its values:
 * a location the vocabulary adds reaches the bar too. The retired words get a
 * prescription written for a bar, which names one place and never offers
 * `record` (the shared ones are written for an action and do). Every other
 * value keeps zod's own enum error. Studio's location dropdown for the bar is
 * typed against {@link RecordQuickActionsLocation}, so it offers exactly this
 * set. `record` on an action's own `locations` is untouched.
 */
export const RecordQuickActionsLocationSchema = ActionLocationSchema.exclude(['record', 'selection'], {
  error: (issue) => {
    if (issue.input === 'record') return RECORD_IS_NO_QUICK_ACTIONS_LOCATION;
    if (issue.input === 'selection') return SELECTION_IS_NO_QUICK_ACTIONS_LOCATION;
    return typeof issue.input === 'string' && Object.prototype.hasOwnProperty.call(QUICK_ACTIONS_BAR_RETIRED, issue.input)
      ? QUICK_ACTIONS_BAR_RETIRED[issue.input]
      : undefined;
  },
});
export type RecordQuickActionsLocation = z.input<typeof RecordQuickActionsLocationSchema>;

const SELECTION_IS_NO_PAGE_COMPONENT_ACTION_LOCATION =
  '`selection` is not a location an action written on a page component takes. On a declared action, '
  + '`selection` says the action acts on many records: it is drawn on the selection bar a grid shows once '
  + 'rows are selected, a bar the grid owns and the object\'s `actionLayout.selection` orders, and it runs '
  + 'once per selected record. An action an `action:button`, `action:icon` or `action:group` draws runs once, '
  + 'with no selection: name `list`, `record`, `record_page`, `record_row`, `record_related` or `record_section`. '
  + 'For a many-record action, declare it on the object with `locations: [\'selection\']`.';

/**
 * The locations an action WRITTEN ON A PAGE COMPONENT can carry, and the
 * filter an `action:group` applies to its members: every
 * {@link ACTION_LOCATIONS} word except `selection` (objectstack#36496, the
 * contract review's S2, carried the way ruling A carried the
 * `record:quick_actions` bar).
 *
 * `selection` places a DECLARED action on the grid's selection bar, run once
 * per selected record. An inline `action:button` / `action:icon` / group
 * member is drawn by the page component itself and runs once, with no
 * selection, so the word would teach a many-record action that never sees a
 * selection. `record` stays: on these rows it still tells a record-scoped
 * action from an object-level one, and an `action:group` filters on it.
 *
 * Built from {@link PAGE_COMPONENT_ACTION_LOCATIONS}, which filters
 * {@link ACTION_LOCATIONS}, never a copy: a location the vocabulary adds
 * reaches these rows too. `selection` gets the prescription above; the
 * retired words keep the shared enum's action-side prescriptions.
 */
export const PageComponentActionLocationSchema = z.enum(PAGE_COMPONENT_ACTION_LOCATIONS, {
  error: (issue) => issue.input === 'selection'
    ? SELECTION_IS_NO_PAGE_COMPONENT_ACTION_LOCATION
    : retiredActionLocationMessage(issue.input),
});
export type PageComponentActionLocation = z.input<typeof PageComponentActionLocationSchema>;

/**
 * Tool category values for {@link ActionAiSchema.category}.
 *
 * **Canonical.** This was a hand-copy of `ToolCategorySchema` in
 * `../ai/tool.zod`, kept inline rather than imported to avoid a `ui → ai`
 * cycle, under a comment telling the next author to update both sides. #3896
 * removed `ToolCategorySchema` along with the inert `tool.category` key it
 * typed — which left that instruction pointing at a source that no longer
 * exists, and a reader hunting for a second side there is none of. This enum
 * is now the only declaration of the vocabulary: change it here, nowhere
 * else. (#3786 — comments are not a mechanism, and they rot silently.)
 */
const ActionAiCategorySchema = z.enum([
  'data',
  'action',
  'flow',
  'integration',
  'vector_search',
  'analytics',
  'utility',
]);

/**
 * AI exposure block (ADR-0011 "Actions as AI Tools").
 *
 * **Opt-in, default off.** An action becomes an AI-callable tool only when
 * `exposed: true`. This is a deliberate governance gate: in an AI-authoring
 * world the platform's value is that a human can govern exactly which
 * capabilities the agent fleet is allowed to invoke — a half-finished or
 * unreviewed action must never be silently armed.
 *
 * When exposed, `description` is **required** — it is the LLM-facing contract
 * (when/why to call), authored explicitly rather than derived from the
 * UI `label`. The bridge in `@objectstack/service-ai` translates this block
 * into an `AIToolDefinition`.
 */
/**
 * Shared history for this file (#4001).
 *
 * `ActionParamSchema` has been strict since #3746 — the campaign's own template,
 * where `visibleWhen` → `visible` proved that the most valuable alias entry is
 * rarely a typo but a key that reads as a control and silently is not one. The
 * action AROUND the param stayed open for three more releases.
 */
const ACTION_HISTORY =
  'Until this shape was closed these were dropped silently — the action still registered '
  + 'and still ran, without whatever the key was meant to configure or gate.';

/**
 * The display formats of a value an action shows from a server answer — the
 * one set `resultDialog` (its dialog-level default and each field's override)
 * and `preflight.fields` share, so the param dialog's preflight panel and the
 * one-shot result dialog draw from one vocabulary. The renderer contract of
 * each member is on `resultDialog`.
 *
 * `table` is a FIELD format only: it needs the field's own `columns`, so the
 * dialog-level default and a column's cell take {@link actionAnswerScalarFormat},
 * the set derived from this one with `table` excluded (#34391).
 *
 * `datetime` (#39579) asks a renderer to draw an instant the answer carries as
 * ISO 8601 text in the workspace's time zone and the display language: a door
 * answers the instant, the renderer formats it (ADR-0053 Decision item 7 — `datetime`
 * rendering happens at the presentation boundary). The word is the one the
 * field type (`Field.datetime`), the action param type and the template
 * formatter already use for the same concept. Being a scalar member it reaches
 * the dialog-level default, a table cell and `preflight.fields` through the
 * derivation below, never through a second list.
 */
const ACTION_ANSWER_FIELD_FORMATS = ['qrcode', 'code-list', 'secret', 'text', 'json', 'table', 'datetime'] as const;

const ActionAnswerFieldFormatSchema = z.enum(ACTION_ANSWER_FIELD_FORMATS);

/**
 * The field set minus `table`: the formats of `resultDialog.format` (a default
 * carries no `columns`) and of a table column's cell (a table does not nest).
 * Derived with `.exclude`, never a second hand-written list, so a format added
 * to the field set reaches both. `tableRefusal` is the message the slot answers
 * for `table`; every other value keeps the generic enum refusal.
 */
function actionAnswerScalarFormat(tableRefusal: string) {
  return ActionAnswerFieldFormatSchema.exclude(['table'], {
    error: (issue) => (issue.input === 'table' ? tableRefusal : undefined),
  });
}

/** What a `recordLink` that leaves out one of its two members is told: the member, and what to write. */
const RECORD_LINK_OBJECT_REQUIRED =
  '`recordLink` needs `object`, the name of the object whose record the value opens (e.g. '
  + "`object: 'crm_invoice'`). Without it there is no record page to open.";
const RECORD_LINK_RECORD_ID_REQUIRED =
  '`recordLink` needs `recordId`, the dotted path of the record\'s id in the same answer `path` is read '
  + "against: one element of the array for a table column (e.g. `recordId: 'id'`), the answer itself for a "
  + 'field. Without it there is no record to open.';

/** What a `recordLink.recordId` outside the dotted-path grammar is told. */
const RECORD_LINK_RECORD_ID_PATH =
  '`recordLink.recordId` is a dotted path to the id in the answer, such as `id` or `invoice.id`: segments of '
  + 'letters, digits, `_` or `-` joined by single dots. It is not a template and not an id: write `id`, '
  + 'never `${row.id}`.';

/**
 * [#46181] The record a shown value stands for. `path` stays the text the
 * reader sees; `recordLink` makes that text open the record. Two members, both
 * required: the target `object` (whether anything defines it is the lint
 * rule `object-reference-unknown`'s question, not this shape's) and
 * `recordId`, a dotted path read exactly where `path` is read.
 */
const ActionAnswerRecordLinkSchema = strictObject({
  surface: 'this record link',
  history: ACTION_HISTORY,
  aliases: {
    reference: 'object', objectName: 'object', targetObject: 'object',
    id: 'recordId', idPath: 'recordId', recordIdPath: 'recordId', path: 'recordId',
  },
}, {
  object: z.string({ error: (issue) => (issue.input === undefined ? RECORD_LINK_OBJECT_REQUIRED : undefined) })
    .regex(SNAKE_CASE_IDENTIFIER_PATTERN, {
      error: () => '`recordLink.object` is an object\'s name in lowercase snake_case, such as `crm_invoice`. It is '
        + 'fixed for every row: a template or a path into the answer is not read here.',
    })
    .describe('Name of the object whose record the value opens (e.g. "crm_invoice").'),
  recordId: z.string({ error: (issue) => (issue.input === undefined ? RECORD_LINK_RECORD_ID_REQUIRED : undefined) })
    .regex(API_RESPONSE_PATH_RE, { error: () => RECORD_LINK_RECORD_ID_PATH })
    .describe('Dotted path of the record\'s id, read where `path` is read: in one element of the array for a table column, in the answer for a field (e.g. "id", "invoice.id").'),
});

/** The formats that draw a value as plain text, so the text can be the link. */
const RECORD_LINK_FORMATS: readonly string[] = ['text', 'datetime'];

/** What a `recordLink` beside a format that cannot carry it is told. */
function recordLinkFormatRefusal(format: string): string {
  if (format === 'table') {
    return '`recordLink` makes one value open one record, and a `table` field draws many rows. Put `recordLink` '
      + 'on the column whose cell opens the row\'s record: `columns: [{ path, recordLink: { object, recordId } }]`.';
  }
  return `\`recordLink\` makes the shown text open a record, and \`${format}\` does not draw its value as a line of `
    + 'text. Write `format: \'text\'` (or `\'datetime\'`) here, or drop `recordLink`.';
}

/**
 * [#46181] Refuse a `recordLink` its row's format cannot carry. `format` is the
 * row's OWN format; `fallback` is what an omitted one resolves to where the
 * caller knows it (a cell is `text`, a preflight field `json`). A result dialog
 * field's fallback is the dialog's own `format`, which the row cannot see, so
 * that caller passes none and the dialog judges it
 * ({@link refuseDefaultFormatRecordLinks}).
 */
function refuseRecordLinkFormat(
  row: { format?: string; recordLink?: unknown },
  ctx: z.core.$RefinementCtx,
  fallback?: string,
): void {
  if (row.recordLink === undefined) return;
  const format = row.format ?? fallback;
  if (format === undefined || RECORD_LINK_FORMATS.includes(format)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['recordLink'],
    message: row.format === undefined
      ? `This field has no \`format\`, so it draws as \`${format}\`. ${recordLinkFormatRefusal(format)}`
      : recordLinkFormatRefusal(format),
  });
}

/**
 * [#46181] The dialog half of {@link refuseRecordLinkFormat}: a result dialog
 * field without its own `format` draws in the dialog's, and in `json` when the
 * dialog declares none. The refusal stands on the field, where the fix goes.
 */
function refuseDefaultFormatRecordLinks(
  dialog: { format?: string; fields?: ReadonlyArray<{ format?: string; recordLink?: unknown }> },
  ctx: z.core.$RefinementCtx,
): void {
  dialog.fields?.forEach((field, index) => {
    if (field.recordLink === undefined || field.format !== undefined) return;
    const format = dialog.format ?? 'json';
    if (RECORD_LINK_FORMATS.includes(format)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['fields', index, 'recordLink'],
      message: `This field has no \`format\`, so it draws in the dialog's, \`${format}\``
        + `${dialog.format === undefined ? ' when the dialog declares none' : ''}. ${recordLinkFormatRefusal(format)}`,
    });
  });
}

/**
 * One column of a `table` field: a dot `path` into ONE element of the array,
 * an optional header `label`, an optional cell `format`, an optional
 * `recordLink`. It reuses the field row's alias map where it applies.
 */
const ActionAnswerTableColumnSchema = strictObject({
  surface: 'this table column',
  history: ACTION_HISTORY,
  aliases: {
    key: 'path', field: 'path', name: 'path', title: 'label', display: 'format', render: 'format',
    link: 'recordLink', href: 'recordLink', openRecord: 'recordLink', reference: 'recordLink',
  },
}, {
  path: z.string().describe('Dot path into one element of the array (e.g. "email", "result.reason").'),
  label: I18nLabelSchema.optional().describe('Column header. Omitted, the header is the column `path`.'),
  format: actionAnswerScalarFormat(
    '`table` is a field format, not a cell format: a cell draws one value of one row, and a table does not '
    + 'nest. Drop `format` (a cell value that does not fit its format, an object or an array included, draws as compact JSON text), or '
    + "write `format: 'json'`.",
  ).optional().describe('Cell format: the field formats minus `table`; omitted, `text`. A value that does not fit the cell\'s format, whatever it is (an object or an array under `text`, a number under `secret`), draws as compact JSON text; a missing or `null` value draws an empty cell. Inside a cell, `text`, `code-list` and `datetime` draw the value alone with no copy control, while `secret` keeps its mask, reveal and copy and `qrcode` keeps its code and copy.'),
  recordLink: ActionAnswerRecordLinkSchema.optional().describe("The record this cell opens: `{ object, recordId }`, `recordId` a dotted path read in the same element of the array. The cell keeps the text at `path` and draws it as a link to the record's page. A row whose id is missing or empty, or an object the reader cannot open, draws the plain text. Only on a `text` or `datetime` cell."),
}).superRefine((column, ctx) => refuseRecordLinkFormat(column, ctx, 'text'));

/**
 * [#34391] The cross-key refusals of one answer row — `columns` belongs to
 * `format: 'table'` and to nothing else, both ways round:
 *
 *  1. `columns` beside any other `format` (or none — the dialog-level default
 *     is never `table`) would parse clean and never be read.
 *  2. `format: 'table'` without `columns` is refused, NOT defaulted to the
 *     element's keys: the column list is the contract the console draws
 *     exactly, and guessing keys out of a JSON array is the consumer dialect
 *     Prime Directive 12 forbids. An empty list draws no column, so it is
 *     refused too.
 */
function refuseTableColumnContradictions(
  row: { format?: string; columns?: unknown[] },
  ctx: z.core.$RefinementCtx,
): void {
  if (row.format === 'table') {
    if (row.columns === undefined || row.columns.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['columns'],
        message:
          "`format: 'table'` draws each element of the array at `path` as one row, and needs `columns` to "
          + 'say which values of an element are its cells, in order: the console draws exactly the listed '
          + "columns and never guesses them from the element's keys. Add `columns: [{ path, label }]`, one "
          + 'entry per cell.',
      });
    }
    return;
  }
  if (row.columns !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['columns'],
      message:
        "`columns` lists the cells of a `format: 'table'` field, and this field's format is "
        + (row.format === undefined ? 'not `table` (the dialog-level default is never `table`)' : `\`${row.format}\``)
        + ', so the list would parse clean and never be read. Write '
        + "`format: 'table'` on this field to draw the array as rows, or drop `columns`.",
    });
  }
}

/**
 * One row of the fields an action shows from a server answer: a dot `path`
 * into the answer, an optional `label`, an optional `format` override, and —
 * for `format: 'table'` only — its `columns`, or a `recordLink` on a field that
 * draws as a line of text.
 * `resultDialog.fields` and `preflight.fields` are built from this one row
 * (#31840), so the row's keys, aliases and format set cannot drift between
 * them; each caller names its own surface and what `path` is read against.
 * `defaultFormat` is the format an omitted `format` draws in, given only by a
 * caller whose container has no `format` of its own to answer it.
 */
function actionAnswerFieldRow(surface: string, pathDescription: string, defaultFormat?: string) {
  return strictObject({
    surface,
    history: ACTION_HISTORY,
    aliases: {
      key: 'path', field: 'path', name: 'path', title: 'label', display: 'format', render: 'format',
      link: 'recordLink', href: 'recordLink', openRecord: 'recordLink', reference: 'recordLink',
    },
  }, {
    path: z.string().describe(pathDescription),
    label: I18nLabelSchema.optional(),
    format: ActionAnswerFieldFormatSchema.optional().describe('Per-field format override. `table` draws an array as rows and requires `columns`. `datetime` asks the renderer to draw an ISO 8601 instant (a date and time with `Z` or a `±hh:mm` offset) in the workspace time zone and the display language; any other value draws as `json`.'),
    columns: z.array(ActionAnswerTableColumnSchema).optional().describe("The cells of a `format: 'table'` field, in order: `[{ path, label?, format?, recordLink? }]`, `path` read in ONE element of the array. Required by `table` (never guessed from the element's keys) and refused beside any other format."),
    recordLink: ActionAnswerRecordLinkSchema.optional().describe("The record this value opens: `{ object, recordId }`, `recordId` a dotted path read in the same answer as `path`. The field keeps the text at `path` and draws it as a link to the record's page; with no id, or an object the reader cannot open, it draws the plain text. Only on a field that draws as `text` or `datetime`, the container's default format counted; on a `table` field it goes on a column."),
  }).superRefine((row, ctx) => {
    refuseTableColumnContradictions(row, ctx);
    refuseRecordLinkFormat(row, ctx, defaultFormat);
  });
}

export const ActionAiSchema = strictObject({
  surface: "this action's AI exposure block",
  history: ACTION_HISTORY,
  aliases: {
    enabled: 'exposed', enable: 'exposed', aiEnabled: 'exposed', expose: 'exposed', visible: 'exposed',
    prompt: 'description', toolDescription: 'description', summary: 'description',
    type: 'category', kind: 'category', toolCategory: 'category',
    hints: 'paramHints', parameterHints: 'paramHints', params: 'paramHints',
    returns: 'outputSchema', responseSchema: 'outputSchema', output: 'outputSchema',
    confirm: 'requiresConfirmation', requireConfirmation: 'requiresConfirmation', hitl: 'requiresConfirmation', humanInTheLoop: 'requiresConfirmation',
  },
  guidance: {
    // This block IS the governance gate — the doc above says a half-finished or
    // unreviewed action must never be silently armed. A near-miss here is
    // therefore the worst kind on this surface: the author believes they set a
    // gate, and the gate does not exist. Name the two people reach for.
    //
    // `permissions` used to send the author on to the agent's `access` /
    // `permissions`. Those two are retired (#40906, ADR-0049): an agent
    // carries no gate of its own, so this now says what does decide whether
    // a call runs instead of pointing at a tombstone.
    permissions:
      'AI invocation is not gated by a key here — an agent reaches this action only if a '
      + 'surface-compatible SKILL declares it (ADR-0064), and the agent acts as the person who '
      + "runs it, so the call runs only if that person's permission sets allow the action. "
      + 'For a human-approval step on the call itself, use `requiresConfirmation: true`.',
    approval:
      'there is no approval workflow key here — `requiresConfirmation: true` forces a '
      + 'human-in-the-loop gate on the AI call. A multi-step business approval is an `approval` '
      + 'metadata item, not an action field.',
  },
}, {
  /**
   * Expose this action to AI agents as a callable tool. Default `false`.
   * Setting `true` REQUIRES `description`.
   */
  exposed: z.boolean().default(false).describe('Expose this action to AI agents. Requires `description` when true.'),

  /**
   * LLM-facing description: tells the model when and why to call this action.
   * Distinct from the UI `label`. Plain English, ≥ 40 chars for useful tool
   * selection. Required whenever `exposed` is true.
   */
  description: z.string().min(40).optional().describe('LLM-facing description (≥40 chars). Required when exposed.'),

  /**
   * Override the derived tool category. Defaults to `action` (side-effect).
   * Use `data` for read-only actions, `analytics` for aggregations, etc.
   */
  category: ActionAiCategorySchema.optional().describe('Tool category override (defaults to "action").'),

  /**
   * Per-parameter AI hints, keyed by param name (or the injected `recordId`).
   * Tightens the JSON Schema the LLM sees (e.g. add `enum`, override
   * `description`, supply `examples`) WITHOUT changing the UI-facing field
   * metadata. Keys must match a declared `params[].name` (or `recordId`).
   */
  paramHints: z.record(z.string(), strictObject({
    surface: 'this AI parameter hint',
    history: ACTION_HISTORY,
    aliases: { desc: 'description', hint: 'description', values: 'enum', options: 'enum', choices: 'enum', allowed: 'enum', example: 'examples', sample: 'examples' },
  }, {
    description: z.string().optional(),
    enum: z.array(z.union([z.string(), z.number()])).optional(),
    examples: z.array(z.unknown()).optional(),
  })).optional().describe('Per-parameter AI hints keyed by param name.'),

  /**
   * Output JSON Schema for the action's return value. Enables structured
   * downstream tool chaining (one action's output feeds another's input) and
   * is summarised into the tool description so the model knows what it gets
   * back. Optional — when omitted the return value is treated as freeform.
   *
   * The cloud AI runtime compiles this schema before the action runs, and its
   * schema reader refuses an untyped subschema that carries a type-scoped
   * keyword (`properties`, `items`, `pattern`, `minimum`, …). The slot refuses
   * the same schemas here, at the subschema's path, through the one factory
   * `agent.structuredOutput.schema` shares (`shared/ai-json-schema-slot.ts`).
   */
  outputSchema: aiJsonSchemaSlot('ai.outputSchema').optional().describe(
    'JSON Schema for the action return value. An untyped subschema that carries a type-scoped '
    + 'keyword (properties, items, pattern, minimum, …) is refused at its path, because the AI '
    + 'runtime\'s schema reader does not check it; declare its "type".',
  ),

  /**
   * Override confirmation for AI calls. When unset, the bridge defaults to
   * `true` for actions that look destructive: `mode:'delete'` or
   * `variant:'danger'` (#7828 Option A). `confirmText` is dialog copy, not a
   * destructive signal. Set explicitly to `false` to assert such an action is
   * safe without human approval, or `true` to gate an otherwise-safe one.
   */
  requiresConfirmation: z.boolean().optional().describe('Override HITL confirmation for AI invocations.'),
});

export type ActionAi = z.input<typeof ActionAiSchema>;
/** Post-parse shape of {@link ActionAi} — defaults applied, transforms run (ADR-0122). */
export type ActionAiParsed = z.infer<typeof ActionAiSchema>;

/**
 * The shape both action-level condition keys speak — `visible` and `disabled`.
 *
 * Three arms for one meaning, cheapest first:
 *
 * | arm | example | meaning |
 * |:---|:---|:---|
 * | `boolean` | `visible: false` | the degenerate literal — a condition that is settled at authoring time |
 * | `string` | `disabled: "record.status == 'closed'"` | CEL shorthand, normalized to the envelope at parse time |
 * | `{ dialect, source }` | `{ dialect: 'cel', source: '…', meta: { rationale } }` | the full envelope, for authorship metadata or a non-default dialect |
 *
 * The two keys were asymmetric until commit 97e7e3caa — `visible` had no `boolean` arm, so
 * the very common `visible: true` was a parse error on the spec side while
 * objectui's `ActionDef` accepted it and stored metadata was already written
 * that way. An asymmetry between two keys that mean the same *kind* of thing is
 * a dialect nursery: it teaches each consumer to keep its own widening (the
 * `(action as any).disabled` cast in console's `DeclaredActionsBar` was exactly
 * that), and every one of those is a second de-facto contract (Prime Directive
 * #12). Unifying here is what lets #4075 step 3 derive `ActionDef` from this
 * schema and delete the casts.
 *
 * The boolean arm is deliberately NOT normalized into `{dialect:'cel',
 * source:'true'}`: a literal survives as a literal, so a renderer can branch on
 * it without standing up an evaluator, and `false` stays statically greppable.
 */
const ActionConditionInputSchema = z.union([z.boolean(), EvaluatedExpressionInputSchema], {
  error: (issue) => evaluatedExpressionUnionRefusal(issue.input),
});

/**
 * [#26619] `disabledReason` — the sentence a greyed action shows to say WHY it
 * is unavailable, beside the `disabled` predicate that greys it.
 *
 * An I18nLabel (a plain string translated at
 * `objects.OBJECT._actions.ACTION.disabledReason`, or an inline locale map),
 * so it takes the copy keys' translation route and not a predicate's. It is
 * DISPLAY ONLY, and both halves of that are the contract:
 *
 * - it never enters the server's admission — a disabled action that is called
 *   anyway is refused by its own rules (a hook, `requiredPermissions`), never
 *   by this text, so a wrong reason misleads a reader and leaks nothing;
 * - it is not an expression — no lint or evaluator reads it as a condition,
 *   and a predicate-looking value is just a sentence.
 *
 * A blank string is refused: it would replace the console's default, "Not
 * available for this record", with an empty tooltip. Omitting the key is how
 * an author keeps that default. The rule is {@link NON_BLANK_STRING}, so the
 * published JSON Schema carries it too (`minLength` + a `\S` pattern) rather
 * than accepting a document the parse refuses. The locale-map arm is
 * `InlineLocaleMapSchema` unchanged — the I18nLabel every other copy key takes.
 */
const DISABLED_REASON_BLANK =
  'a blank `disabledReason` would replace the console\'s default reason, "Not available for this '
  + 'record", with an empty tooltip. Write the sentence that says what is missing (e.g. "An '
  + 'approved legal review is required first."), or omit the key to keep the default.';
const actionDisabledReason = () => z.union([
  z.string().refine(NON_BLANK_STRING, { message: DISABLED_REASON_BLANK }),
  InlineLocaleMapSchema,
]);

/**
 * [#27944] `submitText` — the verb on the submit button of the dialog an action
 * opens to collect its `params` ("Send", "Log Call"), in place of the dialog's
 * default "Confirm".
 *
 * An I18nLabel (a plain string translated at
 * `objects.OBJECT._actions.ACTION.submitText`, or an inline locale map), the
 * route `description` — the same dialog's line under its title — takes. The
 * name is the protocol's existing word for a submit button's copy:
 * `object-form`'s `submitText` (`component.zod.ts`), beside its `cancelText` —
 * and the action's own dismiss button is {@link actionCancelText}, the same
 * pair. `submitLabel` is the spelling the platform retired twice in favour of that
 * one (the `element:form` prop and the page component-copy translation key),
 * so it is an alias here, not the key.
 *
 * It is not `confirmText`. That one is the MESSAGE of the confirm dialog a
 * param-LESS action opens; this one is the BUTTON of the param dialog, the
 * dialog an action with params opens instead. The two never meet on one
 * registered action: `confirmText` beside a non-empty `params` is refused
 * below, and so is `submitText` without one — an action with no params opens
 * no param dialog, so the text would parse clean and never show (ADR-0078).
 *
 * A blank string is refused for the reason `disabledReason`'s is: it would
 * replace the default label with an empty button. Omitting the key keeps
 * "Confirm". The rule is {@link NON_BLANK_STRING}, so the published JSON Schema
 * carries it too.
 */
const SUBMIT_TEXT_BLANK =
  'a blank `submitText` would replace the param dialog\'s default button label, "Confirm", with '
  + 'an empty button. Write the verb the button performs (e.g. "Send", "Log Call"), or omit the '
  + 'key to keep the default.';
const actionSubmitText = () => z.union([
  z.string().refine(NON_BLANK_STRING, { message: SUBMIT_TEXT_BLANK }),
  InlineLocaleMapSchema,
]);

/**
 * [#28519] `cancelText` — the label of the dismiss button on the dialog an
 * action opens before it runs, in place of the dialog's default "Cancel". It
 * matters most where the action's own verb is itself "Cancel …" or "Close …":
 * a "Cancel Invitation" confirm whose two buttons read "Cancel" and "Cancel
 * Invitation" leaves the user unable to tell which one keeps the invitation, so
 * the action names what dismissing keeps ("Keep invitation").
 *
 * Two dialogs carry that button, and an action opens at most one of them: the
 * confirm dialog of a param-LESS action that declares `confirmText`, and the
 * param dialog of an action with a non-empty `params` (the pair on one
 * registered action is refused below). So, unlike {@link actionSubmitText},
 * which only the param dialog has, this key belongs on either — and on neither
 * dialog-less action: an action that declares no `confirmText` and no
 * `params` opens no dialog, so the label would parse clean and never show
 * (ADR-0078), and that is refused below.
 *
 * An I18nLabel (a plain string translated at
 * `objects.OBJECT._actions.ACTION.cancelText`, or an inline locale map), the
 * route `submitText` takes. The name is the protocol's existing word for a
 * dismiss button's copy: `object-form`'s `cancelText` (`component.zod.ts`),
 * beside its `submitText`. `cancelLabel` is the spelling of the same button on
 * the console's `form` and `alert-dialog` renderers, the `*Label` family
 * `submitLabel` belongs to, so it is an alias here, not the key.
 *
 * A blank string is refused for the reason `submitText`'s is: it would replace
 * the default label with an empty button. Omitting the key keeps "Cancel". The
 * rule is {@link NON_BLANK_STRING}, so the published JSON Schema carries it too.
 */
const CANCEL_TEXT_BLANK =
  'a blank `cancelText` would replace the dialog\'s default dismiss button label, "Cancel", with '
  + 'an empty button. Write what dismissing keeps (e.g. "Keep invitation"), or omit the key to '
  + 'keep the default.';
const actionCancelText = () => z.union([
  z.string().refine(NON_BLANK_STRING, { message: CANCEL_TEXT_BLANK }),
  InlineLocaleMapSchema,
]);

/**
 * The object half of {@link ActionSchema}, before its refinements.
 *
 * A factory rather than a schema so `lazySchema`'s deferral still holds — the
 * fields are built on first use of whichever schema derives from them, not at
 * module load.
 *
 * It exists because `.pick()` is a `ZodObject` method and `ActionSchema` is
 * `z.object(…).refine(…).refine(…)`, so nothing can derive a subset from the
 * exported schema. {@link InlineActionSchema} derives from this instead of
 * restating a dozen field definitions and their `describe()` text, which is how
 * a second action vocabulary would start.
 */
const actionObject = () => strictObject({
  surface: 'this action',
  history: ACTION_HISTORY,
  aliases: {
    title: 'label', displayName: 'label', text: 'label',
    object: 'objectName', entity: 'objectName',
    actionType: 'type',
    // The executor-target family lives in ONE table the `action:button` /
    // `action:icon` rows read too (`action-target-aliases.ts`), so the action
    // and the blocks that run it print the same rename (#21005).
    ...ACTION_TARGET_ALIASES,
    parameters: 'params', args: 'params', inputs: 'params', fields: 'params',
    confirm: 'confirmText', confirmation: 'confirmText', confirmMessage: 'confirmText',
    success: 'successMessage', successText: 'successMessage', toast: 'successMessage',
    visibleWhen: 'visible', showWhen: 'visible',
    disabledWhen: 'disabled',
    // [#26619] The words an author reaches for when naming the greyed
    // action's explanation by the surface it lands on (a tooltip, a hint) or
    // by the copy keys' `*Message` family.
    disabledMessage: 'disabledReason', disabledTooltip: 'disabledReason',
    disabledHint: 'disabledReason', disabledText: 'disabledReason',
    // [#27944] The two spellings of the param dialog's button copy that are
    // measured on a neighbouring surface: `submitLabel`, the form copy key the
    // platform retired in favour of `submitText`, and `confirmLabel`, the
    // spelling of the same button on a view's `bulkActionDefs` dialog. Neither
    // is reachable by distance from `submitText`.
    submitLabel: 'submitText', confirmLabel: 'submitText',
    // [#28519] The dismiss button's spelling on the console's `form` and
    // `alert-dialog` renderers, the `*Label` twin of `submitLabel` above. Not
    // reachable by distance from `cancelText`.
    cancelLabel: 'cancelText',
    // [#39182] The record page banner's own word for the same thing
    // (`record:alert`), and the dialog's other word for a caution, both for
    // the notices the action's dialog draws. Neither is reachable by distance
    // from `notices`.
    alerts: 'notices', warnings: 'notices',
    // [#40960] The words for the toast's tone per outcome that are not
    // reachable by distance from `outcomeSeverity`.
    outcomeTone: 'outcomeSeverity', outcomeTones: 'outcomeSeverity',
    // [#27946] The card's own second spelling (`active`) and the `*When`
    // predicate family's spelling of the pressed-state predicate.
    active: 'pressed', activeWhen: 'pressed', pressedWhen: 'pressed',
    style: 'variant', color: 'variant', appearance: 'variant',
    placement: 'locations', location: 'locations', position: 'locations',
    verb: 'method', httpMethod: 'method',
    // #14092 — the bulk def's own shorthand for `operation`, and the words an
    // author borrows for "the field values to write" (`values`, `set`, or the
    // verb itself) all rename onto the two declarative-update keys.
    op: 'operation', values: 'patch', set: 'patch', update: 'patch',
    // #17319 — the words an author reaches for when declaring which bulk
    // dispatch contract the body was written for. The card that filed the gap
    // proposed `dispatch`, so that spelling is the one most likely to be
    // typed; the canonical key is `execution`, the bulk def's own.
    // ⛔ NOT `mode`: the def aliases `mode` onto `execution`, but on an ACTION
    // `mode` is a DECLARED key (create/edit/delete/custom), so renaming it here
    // would eat a real declaration.
    dispatch: 'execution', dispatchContract: 'execution',
    bulkExecution: 'execution', bulkDispatch: 'execution',
    // #5013 — `body` is DECLARED on this schema (the `script` action's L1/L2
    // hook body), so an alias filed under it could never run; `payload` is the
    // live spelling that still needs pointing at `bodyExtra`.
    payload: 'bodyExtra',
    llm: 'ai', tool: 'ai',
    dialog: 'resultDialog', result: 'resultDialog',
    refresh: 'refreshAfter', reload: 'refreshAfter',
    // The capability gate on an action IS a declared key — `requiredPermissions`
    // (ADR-0066 D4), enforced with a 403 on the platform action route. So the
    // near-misses of it must RENAME onto it, never be told the gate lives
    // somewhere else.
    // `capabilities` is not among them: it is a declared key since #13718
    // (what the script of a `handler` function may use).
    permissions: 'requiredPermissions',
    requiresPermissions: 'requiredPermissions', requiredCapabilities: 'requiredPermissions',
    acl: 'requiredPermissions',
  },
  guidance: {
    // `visible` / `disabled` are the trap worth naming on this surface: they
    // look like access control and are not. The real gate is
    // `requiredPermissions`, which is why the near-misses above rename onto it
    // rather than pointing anywhere else.
    hidden:
      '`hidden` is not an action key, and hiding is not gating — `visible` and `disabled` are UI '
      + 'predicates that hide or grey a button, they do not stop a request. To actually gate '
      + 'invocation use `requiredPermissions` (ADR-0066 D4, enforced with a 403 on the platform '
      + 'action route). To declare an action with no UI surface at all, set `locations: []`.',
    // Two AI-block keys authors reach for at the top level. Silently stripping
    // either meant an action was armed for agents, or left ungated, in silence.
    exposed:
      'AI exposure lives under `ai` — write `ai: { exposed: true, description: … }`. The '
      + 'description is the LLM-facing contract and is REQUIRED (≥40 chars) whenever exposed.',
    requiresConfirmation:
      'the AI human-in-the-loop override lives under `ai` — write '
      + '`ai: { requiresConfirmation: true }`. `confirmText` is the separate UI confirm prompt.',
    // The three spellings #9474 measured authors probing for post-success
    // navigation before `onSuccess` existed. Each is a top-level string where
    // the declared shape is a nested object, so an alias rename would produce
    // a second, worse error (`invalid_type` at `onSuccess`) — a guidance
    // pointer carries the whole rewrite instead.
    redirect:
      "post-success navigation is declared under `onSuccess` — write `onSuccess: { navigate: "
      + "'<route/URL template>' }` (interpolates ${param.*}, ${ctx.*} and ${result.*}, the server "
      + "response). Read for `type: 'api'` and `type: 'script'` actions; `openIn: 'self' | 'newTab'` "
      + "picks the tab (default 'self').",
    navigate:
      '`navigate` is not a top-level key — it lives inside `onSuccess`: write '
      + "`onSuccess: { navigate: '<route/URL template>' }`. The template interpolates ${param.*}, "
      + '${ctx.*} and ${result.*} (the server response payload, e.g. ${result.id}).',
    redirectUrl:
      '`redirectUrl` is the HANDLER-RETURN convention (a server handler returns '
      + '`{ redirectUrl, openIn? }`), not an authorable action key. To declare the destination in '
      + "metadata, write `onSuccess: { navigate: '<route/URL template>' }` — ${result.*} "
      + 'interpolates the server response.',
  },
}, {
  /** Machine name of the action */
  name: SnakeCaseIdentifierSchema.describe('Machine name (lowercase snake_case)'),
  
  /** Display label */
  label: I18nLabelSchema.describe('Display label'),

  /**
   * Explanatory line shown in the action's PARAM DIALOG, under the title.
   *
   * The renderer half already exists and predates this key: objectui's
   * `ActionParamDialog` renders it as the dialog's `DialogDescription` (falling
   * back to the generic `actionDialog.description` string), fed by
   * `actionDescription(objectName, actionName, action.description)` from two
   * independent param-collection handlers. The resolver reads the translated
   * copy at `objects.{object}._actions.{action}.description` for an action bound
   * to an object, or at `globalActions.{action}.description` for an object-less
   * one, never both, and falls back to this literal (read points recorded in
   * `liveness/action.json`, row `description`). Until #7367 no producer could
   * reach any of it: this shape refused the key.
   *
   * **Use it for the question the dialog is asking.** An action that collects
   * params and ALSO sets `confirmText` shows the user two dialogs for one
   * decision — the confirm, then the param prompt. The maintainer's 2026-08-10
   * ruling on #7278 is to carry the confirm question here instead: one
   * condition, one wording, one dialog, nothing sent until its own Confirm.
   * `confirmText` stays correct for a param-LESS action, where the confirm IS
   * the only dialog. The describe below is Studio form help and says only "one
   * dialog, not two"; the ruling that decided it is recorded here (#22093).
   *
   * **Not `ai.description`.** That one is the LLM-facing tool contract
   * (≥40 chars, required when `ai.exposed`); this one is human-facing dialog
   * copy and is never sent to a model.
   */
  description: actionCopy('description').optional().describe(`Explanatory line shown under the title in the action's param dialog. Carries the confirm question for an action that collects params (one dialog, not two). Not the LLM-facing \`ai.description\`. It is ${ACTION_DESCRIPTION_TEMPLATE_DESCRIBE} An inline locale map ({ en, "zh-CN" }) is accepted too, each value such a sentence.`),

  /** Target object this action belongs to (optional, snake_case) */
  objectName: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional().describe('Target object this action belongs to. When set, the action is auto-merged into the object\'s actions array by defineStack().'),
  
  /** Icon name (Lucide) */
  icon: z.string().optional().describe('Icon name'),

  /** Where does this action appear? */
  locations: z.array(ActionLocationSchema).optional().describe('Locations where this action is visible. `record_section` is drawn only by an authored record page block that renders it; the standard record page (on a phone, in the side preview, and for an object with no authored page) does not draw it, so an action that must reach every surface adds `record_page` as well, with `component: \'action:menu\'` to sit in the record page\'s ⋯ menu rather than be a header button. `list` acts on no record (the list page toolbar); `record` acts on one record, on the record page and on each list row; `record_page` and `record_row` are one of those two only. `selection` acts on many records: the selection bar a grid shows once two or more rows are selected, on every grid view of the object, run once per selected record (the object\'s `actionLayout.selection` orders that bar).'),

  /** 
   * Visual Component Type
   * Defaults to 'button' or 'menu_item' based on location,
   * but can be overridden.
   */
  component: z.enum([
    'action:button', // Standard Button
    'action:icon',   // Icon only
    'action:menu',   // Dropdown menu
    'action:group'   // Button Group
  ]).optional().describe('Visual component override'),
  
  /**
   * What type of interaction — the dispatch ROUTE. The declarative
   * single-record field write is not a type: it is `operation: 'update'` on
   * the default `script` route (see {@link ActionType}), so the one input
   * that has a declarative answer gets the prescription instead of zod's
   * bare enum list.
   */
  type: z.enum(ActionType.options, {
    error: (issue) => (issue.input === 'update'
      ? "`type: 'update'` is not an action type — the declarative single-record field write is spelled "
        + "`operation: 'update'` with a `patch: { … }` of static field values (the list view's "
        + "`bulkActionDefs` vocabulary, mirrored). Leave `type` at its default `'script'`: that is the "
        + 'platform action route the write is performed on.'
      // ADR-0160 D7: the retired member answers here as it does on `ActionType`.
      : issue.input === 'ask_ai' ? ASK_AI_RETIRED : undefined),
  }).default('script').describe("Action functionality type — the dispatch route. The declarative single-record field write is not a type: it is `operation: 'update'` + `patch` on the default `script` route."),
  
  /** 
   * Payload / Target — the canonical binding for the action handler.
   * Required for url, flow, modal, and api types.
   * For `script` type: prefer `body` over `target`. `target` is kept only for
   * legacy bundle.functions[name] references.
   *
   * **Interpolation** (renderer responsibility, all action types):
   * `target` MAY contain `${param.X}` and `${ctx.X}` tokens. Renderers
   * resolve them just before invocation:
   * - `${param.X}` — value collected from the action's params dialog.
   * - `${ctx.X}` — values from the action context: `ctx.origin`
   *   (window.origin), `ctx.recordId`, `ctx.user.id`, `ctx.org.id`,
   *   `ctx.browserTimeZone` (the viewer's IANA zone, #41301), etc. — the
   *   member list is `ACTION_TARGET_CONTEXT_MEMBERS`
   *   (`./action-target-context.ts`). A misspelt zone member
   *   (`${ctx.timezone}`) is refused at parse.
   * Renderers MUST `encodeURIComponent` interpolated values before
   * substituting them into URL query positions.
   *
   * **The url scheme set** (`type: 'url'` only): `target` is an `http://` or
   * `https://` URL, a `mailto:` address, an in-app path that starts with `/`
   * or `./`, or a template that opens with `${` (judged after interpolation,
   * at the click). Every other scheme, a protocol-relative `//host`, a `/`
   * followed by a backslash, a tab / line feed / carriage return anywhere, and
   * a bare relative target are refused at parse — the same set the console's
   * action runner opens (`navigation-target.ts`).
   *
   * An in-app path is a **console route**, the same one `onSuccess.navigate`
   * takes — a record is `/apps/APP/OBJECT/record/ID`; what `APP` is, and why
   * the path carries it, is written once on `onSuccess` below.
   */
  target: z.string().optional().describe("URL, Script Name, Flow ID, or API Endpoint. Supports ${param.X} and ${ctx.X} interpolation (ctx: origin, apiBase, user, org, recordId, record, selection, browserTimeZone — the viewer's IANA zone, e.g. ?timezone=${ctx.browserTimeZone}). For type:'url': an http:// or https:// URL, a mailto: address, or an in-app path starting with / or ./ (a console route; a record is /apps/APP/OBJECT/record/ID, APP being the app's route segment — see onSuccess.navigate) — every other scheme and a protocol-relative //host are refused."),

  /**
   * For `type:'url'` — where to open `target`. A simple, declarative new-tab
   * control for STATIC urls (no handler, no synchronous pre-open). objectui's
   * ActionRunner.executeUrl reads `openIn` with priority over the legacy
   * `params.newTab`/external-URL heuristic.
   *
   * - `'new-tab'` — opens `target` in a new browser tab.
   * - `'self'`    — navigates in place.
   * - omitted     — external/absolute URLs open in a new tab; relative URLs
   *                 navigate in place.
   *
   * Distinct from `opensInNewTab`/`newTabUrl`, which pre-open an about:blank
   * tab synchronously for ASYNC SSO-redirect handlers — do NOT use `openIn`
   * for those. This is a STATIC execution option: keep it OUT of `params`
   * (which is user-input-collection only).
   */
  openIn: z.enum(['self', 'new-tab']).optional().describe("For type:'url' — where to open `target`. 'new-tab' opens a new browser tab; 'self' navigates in place. When omitted, external/absolute URLs open in a new tab and relative URLs navigate in place. Static execution option — keep it OUT of `params` (which is user-input-collection only)."),

  /**
   * The code of a `script` action (#13718): a function that a file in the
   * package's `logic/` folder (or the app's `src/logic/`) exports, called as
   * `(input, ctx)`. `objectstack build` bundles it with what it imports into
   * {@link body}, with {@link capabilities}, {@link timeoutMs} and
   * {@link memoryMb}, and fails when it cannot. Beside `body` or `target` it is refused, as is any other
   * `type`: those dispatch on `target`.
   *
   * Only a function: a stored or built action never carries this key, and a
   * registered function is called by name through `target`.
   */
  handler: openHandlerFunction.optional().describe('The code of a `script` action: a function `(input, ctx)` exported by a file in `logic/`, with `capabilities` beside it. `os build` bundles it with its imports into `body` and fails when it cannot. Refused beside `body`, `target` or `operation: \'update\'`, and on any other `type`.'),

  /**
   * What the script of a {@link handler} function may use, as on a hook: the
   * tokens of `body.capabilities`, where the build puts them. It is not a gate
   * on the caller: who may run the action is `requiredPermissions`. Required
   * beside a function, `[]` when it uses nothing; refused without one.
   */
  capabilities: actionScriptCapabilities.optional().describe('What the function in `handler` may use, the same tokens as `body.capabilities` (`[]` when it uses nothing). Required beside `handler`; refused without it. Not a permission gate: who may run the action is `requiredPermissions`. The build refuses a capability the code uses and this list does not name.'),

  /**
   * The time limit of a {@link handler} function's script, 1 to 30000 ms: the
   * build moves it into `body.timeoutMs`. Refused without a function; a
   * hand-written body states its own.
   */
  timeoutMs: z.number().optional().describe('Time limit of the function in `handler`, in milliseconds (1 to 30000); the build moves it into `body.timeoutMs`. Refused without a `handler` function: a hand-written `body` states its own.'),

  /**
   * The memory limit of a {@link handler} function's script, for one that needs
   * more than the default 32 MB: the build moves it into `body.memoryMb`.
   * Refused without a function.
   */
  memoryMb: handlerScriptMemoryMb,

  /**
   * The hidden fields the handler was checked for, each with the reason its
   * answer shows nothing of it (#47065). Shape and rationale live in
   * `action-handler-reads.ts`. Read at build time by `@objectstack/lint`; no
   * runtime acts on it, and it is served with the handler's source alone.
   */
  handlerReads: ActionHandlerReadsSchema.optional().describe(ACTION_HANDLER_READS_DESCRIBE),

  /**
   * Action Body (L1 expression or L2 sandboxed JS).
   *
   * Only meaningful when `type === 'script'`. When set, the runtime invokes
   * the body inside the sandbox as `(input, ctx) => Promise<output>` and
   * ignores `target`.
   *
   * That condition is ENFORCED at both ends, not merely documented (#4352).
   * Authoring: the refinement on {@link ActionSchema} rejects `body` alongside
   * any other `type` — the publish gate resolves this same schema through
   * `getMetadataTypeSchema('action')`, so the contradiction cannot be stored.
   * Runtime: `actionBodyRunnerFactory` binds no handler unless the type is
   * `script`, which covers metadata published before that gate existed and
   * bundles that never parsed. Until #4352 only the sentence existed: the
   * runtime bound a handler from `body` alone, so flipping `type` from
   * `script` to `url` left the body running with nothing to say so.
   *
   * - `{ language: 'expression', source: '...' }` — pure formula (L1).
   * - `{ language: 'js', source: '...', capabilities: [...] }` — sandboxed JS (L2).
   *
   * Compiled-module bodies are not supported. Outbound IO (HTTP, etc.) goes
   * through Connector recipes (separate spec).
   *
   * `ctx.api.object(...)` is the ONLY way a body persists anything. `ctx.input`
   * is the action's params bag, and `ctx.record` is a snapshot the runtime
   * never writes back — assigning to it is discarded, declared field or not.
   *
   * Both are checked at author time by `validateActionBodyWrites` in
   * `@objectstack/lint`: a literal `ctx.api.object('y').update({ x })` naming a
   * field object `y` never declares warns with a did-you-mean, because nothing
   * downstream catches it — on a SQL driver the stray column fails the whole
   * call with a driver-level error far from the authoring site, and on a
   * schemaless driver it is persisted as an undeclared key (#4271); and a
   * provably dead `ctx.record.<field> = …` warns as discarded (#4345).
   * Advisory only, and blind to everything statically unknowable; see
   * `ScriptBodySchema` for the scope.
   *
   * The sandbox reports the discarded `ctx.record` writes at INVOCATION time as
   * well, covering the computed keys, aliases and Studio/API-authored bodies a
   * parse cannot reach.
   *
   * An action body runs as system, and elevation does not reach identity
   * assignment (#25653, ruling record 6384657105 letter A): its writes to
   * `sys_user_position`, `sys_user_permission_set`, `sys_invitation` and
   * `sys_member` are refused at run time with `PERMISSION_DENIED`, and the
   * refinement on {@link ActionSchema} refuses a sandboxed JS body whose
   * `source` names such a write. A grant goes through a flow whose `runAs` is
   * `'user'` (an action of `type: 'flow'` runs it as the invoking user);
   * invitations and memberships through the organization endpoints.
   */
  body: HookBodySchema.optional().describe(
    'Action body — expression (L1) or sandboxed JS (L2). Only used when type is `script`. '
      + "An action body runs as system, and its update, transfer, delete, purge or restore of an object declared managedBy: 'append-only' is refused with PERMISSION_DENIED, and so is its insert into one unless the app that owns the action owns the object. "
      + "Its system elevation does not lift the organization wall: the body has its reads and writes judged by the invoking user's organization wall. A write whose own data names an organization outside it, or empties a record's organization, is refused with PERMISSION_DENIED. Where the wall denies the user (no active organization under isolated, no membership under group), its reads of an organization's records return none, its deletes remove none, and its other writes are refused with PERMISSION_DENIED.",
  ),

  /**
   * The action's refusal catalogue (#34273) — the twin of
   * `HookSchema.refusals` (#26170, ruling 6431311681 letter A; #33214,
   * ruling 6879477573), entry for entry: every refusal the action's body may
   * throw, keyed by the code it throws.
   *
   *   refusals: {
   *     SIGN_IN_REQUIRED: { message: 'Sign in to rate this article.', status: 401 },
   *     STAGE_LOCKED: {
   *       message: 'This stage change is not allowed.',
   *       params: ['stage'],
   *       reasons: { closed: { message: 'A {{ stage }} opportunity can no longer change stage.' } },
   *     },
   *   }
   *
   * The body refuses by code only — it throws an error carrying a declared
   * `code`, optionally a declared `reason` and the `params` its sentence
   * names — and the runtime answers with that entry: its `message` (or the
   * reason's), translated in the caller's locale with the declared sentence
   * as the fallback, its holes filled from `params`, marked as the end user's
   * sentence (`userMessage`), and its `status`. The translation sits beside
   * the action's other copy: `objects.<object>._actions.<action>.refusals.<CODE>.message`
   * (`….reasons.<REASON>.message`), or `globalActions.<action>.refusals.…` for
   * an object-less action — the address every action translation is read at.
   *
   * A code the catalogue does not declare, a reason a code with `reasons`
   * does not declare, or a throw with no code, is refused loudly: at save
   * where the body's source names it literally, otherwise when it runs, as a
   * fault naming the action and the code. An error a host call raised and
   * the body let through unchanged (a `ctx.api` write refused by the engine,
   * a hook's refusal under it) passes through as before, and so does a crash.
   *
   * Answered where an action runs code of its own: a `type: 'script'`
   * action's sandboxed `js` body — which is also what `os build` lowers an
   * inline `target` function to. Refused on every other action: another
   * `type` (its `target` is a URL, page, flow or endpoint), an `expression`
   * body, or no body. Absent: the action's throws are answered as they
   * always were.
   */
  refusals: z.record(
    z.string().regex(HOOK_REFUSAL_CODE_PATTERN, {
      message: 'A refusal code is SCREAMING_SNAKE (e.g. SIGN_IN_REQUIRED) — the error code the body throws',
    }),
    ActionRefusalSchema,
  ).optional().describe(
    'Refusal catalogue keyed by the SCREAMING_SNAKE code the action\'s js body throws: { message, status?, reasons?, '
    + 'params? }. The body refuses by code only, optionally with a declared reason and params; the runtime answers with '
    + 'the declared message (translated through objects.<object>._actions.<action>.refusals.<CODE>.message, or '
    + 'globalActions.<action>.refusals.<CODE>.message for an object-less action, ….reasons.<REASON>.message for a '
    + 'reason, in the caller\'s locale, holes filled from params) and status. A code not declared here, or a reason a '
    + 'code with reasons does not declare, is refused loudly — at save when the body throws it literally, otherwise at '
    + 'run time. Only a type: \'script\' action with a js body declares one',
  ),

  /**
   * The action's declared texts (#34374 PR2, ruling 6913660232 parameter 7) —
   * the twin of `HookSchema.texts`: every sentence the action's body writes
   * into a record for people to read, keyed by a snake_case key the body asks
   * for.
   *
   *   texts: {
   *     email_subject: { message: 'Email: {{ subject }}', params: ['subject'] },
   *   }
   *
   *   await ctx.api.object('crm_activity').insert({ subject: await ctx.text('email_subject', { subject }) });
   *
   * `ctx.text(key, params?)` answers the sentence in the ORGANIZATION's
   * language, never the caller's (parameter 2): the Localization setting when
   * somebody set it, else the app's `i18n.defaultLocale` (parameter 3, the
   * one shared reader a hook text and the flow record write read). It picks
   * the translation beside the action's other copy first —
   * `objects.<object>._actions.<action>.texts.<key>.message`, or
   * `globalActions.<action>.texts.<key>.message` for an object-less action —
   * and fills the `{{ }}` holes from `params` after (parameter 1). With no
   * translation, or no language, the declared sentence is answered and the
   * action goes on (parameter 5). A Localization setting that cannot be READ
   * rejects the call. A string the body builds itself is written as it is
   * (parameter 4).
   *
   * [#47157] An entry with `locale: 'caller'` is answered in the language of
   * the person who asked, as the action's refusals are, and in the
   * organization's where nobody did. For a sentence that is shown and never
   * stored: the action's answer, a hole of `outcomeMessages`.
   *
   * A key the body asks for literally that `texts` does not declare —
   * `ctx.text('key')` or `ctx.text?.('key')` — is refused at save; any other
   * undeclared key is refused when the action runs, as a fault naming the action and the key. Served where an action
   * runs code of its own: a `type: 'script'` action's sandboxed `js` body —
   * which is also what `os build` lowers an inline `target` function to.
   * Refused on every other action: another `type` (its `target` is a URL,
   * page, flow or endpoint), an `expression` body, or no body. Absent:
   * `ctx.text` has nothing to answer.
   */
  texts: z.record(
    z.string().regex(HOOK_TEXT_KEY_PATTERN, {
      message: 'A text key is snake_case (e.g. email_subject) — the key the action\'s body asks for with ctx.text',
    }),
    ActionTextSchema,
  ).optional().describe(
    'Texts the action\'s js body writes into records or shows, keyed by the snake_case key it asks for with ctx.text(KEY, '
    + 'params): { message, params?, locale? }. ctx.text answers the sentence in the organization\'s language (the Localization '
    + 'setting when somebody set it, else the app\'s i18n.defaultLocale), or in the caller\'s for an entry with locale '
    + '\'caller\', which is for a sentence that is shown and never stored; translated through '
    + 'objects.<object>._actions.<action>.texts.<key>.message (globalActions.<action>.texts.<key>.message for an '
    + 'object-less action) with the declared message as the fallback, its holes filled from params. A key not declared '
    + 'here is refused — at save when the body asks for it literally, otherwise at run time. Only a type: \'script\' '
    + 'action with a js body declares one',
  ),

  /**
   * The declarative single-record field write — the row-level counterpart of
   * a list view's `bulkActionDefs` `{ operation: 'update', patch }` (#14092,
   * maintainer ruling 2026-09-01), spelled with the same words on purpose:
   * `operation`, `patch`, `params`, `visible`, `confirmText` mean here exactly
   * what they mean on the def. No second spelling was invented.
   *
   * ONE member, `'update'`, by ruling. The def's other two operations are not
   * admitted on a row: `'delete'` is the object's own delete affordance and
   * was not ruled for the row form, and `'custom'` means "dispatch the action
   * this def NAMES" — on a row the action is already the action, so there is
   * nothing to name. The enum's error map says so rather than listing one
   * member.
   *
   * Beside `operation: 'update'` the action keeps `type` at its default
   * `'script'` — the platform action route, where the write is performed —
   * and carries NO executor binding of its own: `target`, `body`, `method`,
   * `bodyExtra`, `bodyShape`, `recordIdParam`/`recordIdField`, `onSuccess`,
   * `opensInNewTab`/`newTabUrl` and any other explicit `type` are each refused
   * with their own message ({@link refuseDeclarativeUpdateContradictions}).
   * A `list` location is refused too: there is no current record
   * there — the selection bar is the bulk def's home.
   *
   * EXECUTOR CONTRACT (the halves that perform the write are downstream cards
   * — both keys are `planned` in the liveness ledger until they land):
   * a single-record data-plane update of the CURRENT record, executed AS THE
   * CALLER and never system-elevated — the direction ruled for hook
   * `runAs: 'user'`, consumed here, not reopened — so the caller's object,
   * row and field permissions, the object's hooks and its validations fire
   * exactly as for a user edit; a caller who cannot read or write the row is
   * refused; the static `patch` is merged UNDER the values `params` collects;
   * `undoable` captures the prior values of exactly the fields written.
   */
  operation: z.enum(['update'], {
    error: (issue) => (issue.input === 'delete' || issue.input === 'custom'
      ? `\`operation: '${issue.input}'\` is a bulk-def operation with no row-level form: `
        + (issue.input === 'delete'
          ? 'a row delete is the object\'s own delete affordance, not a declarative action (and was not ruled for the row form). '
            + "To delete the current record from an action, declare a `type: 'flow'` action naming an autolaunched flow "
            + "that deletes the record: the flow runs as the caller, so the caller's delete permission applies. "
          : "on a bulk def `'custom'` dispatches the action the def NAMES; on a row the action IS the action, so there is nothing to name. ")
        + "The one row-level operation is `'update'` (a static `patch` written to the current record)."
      : undefined),
  }).optional().describe("The declarative single-record field write, mirroring a list view's `bulkActionDefs`: `'update'` applies `patch` (merged under the collected `params`) to the current record on the data plane AS THE CALLER — never system-elevated — so the caller's permissions, the object's hooks and its validations fire as for a user edit. `type` stays at its default `'script'` (the platform action route the write is performed on); `target`/`body`/`method`/`bodyExtra` are refused beside it. `'delete'` and `'custom'` have no row-level form."),

  /**
   * Static field values for `operation: 'update'` — see that key. Merged
   * UNDER the user-supplied `params`, so a fixed value can be declared without
   * exposing it in the dialog; a param of the same name wins. Passed through
   * verbatim: no transform, no field-existence check here (that is a
   * reference diagnostic for `@objectstack/lint`, the `UserFilterFieldSchema`
   * precedent) — the executor validates the values against the object like
   * any user edit.
   */
  patch: z.record(z.string(), z.unknown()).optional().describe("For `operation: 'update'` — static field values written to the current record, merged UNDER the user-supplied `params` so a fixed value can be declared without exposing it in the dialog. Written on the data plane as the caller: object permissions, hooks and validations fire as for a user edit. Refused on an action without `operation: 'update'` (it would be silently dropped)."),

  /**
   * The **bulk dispatch contract this action's body is written for** (#17319,
   * maintainer ruling, decision batch #121 item 3, 2026-09-12).
   *
   * A selection can run the same declared action two ways, and the two hand
   * the SAME body opposite input:
   *
   *  - the action placed at `selection` (protocol 19, objectstack#36496; until
   *    then a view's `bulkActions: ['<name>']`). The renderer promotes the
   *    action to a def and dispatches it **once per selected row**; each call
   *    carries that row's `recordId` and **no** `_selectedIds`.
   *  - a `bulkActionDefs` entry with `execution: 'aggregate'` — **one**
   *    dispatch for the whole selection; every id arrives in the builtin
   *    `params._selectedIds` and there is **no** `recordId`.
   *
   * Until this key existed the action declared neither, so both mismatches
   * failed quietly and in opposite directions: an aggregate body wired
   * bare-string reads `_selectedIds` as `undefined`, falls into its
   * single-record branch and reports success for one row out of ten; a
   * per-record body wired aggregate finds no `recordId` and throws its own
   * "nothing selected", which reads like a selection bug. **Nothing caught
   * either**: the ADR-0104 strict params gate cannot, because `_selectedIds`
   * and `recordId` are both `ACTION_PARAM_BUILTIN_KEYS` — admitted
   * without a declaration, and never declarable — so the one key that decides
   * the contract is exactly the key that gate is structurally blind to
   * (pinned in `action-params.test.ts`). The cost was paid in prose: the
   * reference CRM carried the distinction in hand-copied comment blocks, the
   * largest surviving constraint block on its action surface.
   *
   * **The vocabulary is `bulkActionDefs`' own, deliberately — `execution`,
   * `'perRecord' | 'aggregate'`, the very {@link BulkActionExecutionSchema}
   * the def parses with.** Not a second spelling of one idea: an action and a
   * def name the same two dispatches with the same word and the same two
   * values, the way `operation` / `patch` already mirror the def's
   * declarative update. Importing the def's enum rather than re-declaring it
   * is what makes "no third spelling" structural instead of remembered.
   *
   * **Optional, and there is NO silent default** (the ruling's
   * 「创业阶段不渐进」). An action that omits it is *undeclared*, not
   * defaulted to either contract, and `@objectstack/lint` refuses nothing —
   * undeclared is also the honest state of a body written to serve BOTH
   * contracts (it reads `recordId` and `_selectedIds` and copes with either),
   * which is why no third enum member was added for it. Existing actions get
   * their declaration from the ADR-0087 semantic migration entry
   * `action-bulk-dispatch-contract-undeclared`, which derives it from the
   * view wirings where they are unambiguous and hands back a structured TODO
   * where one action is wired both ways.
   *
   * ENFORCEMENT: authoring-time, by `@objectstack/lint`'s
   * `validateActionDispatchContract` (`action-dispatch-contract-mismatch`,
   * severity `error`) — a list view that wires a declared action under the
   * OTHER contract is refused, naming the action, the view and both
   * contracts. The key changes no dispatch by itself; it is the declaration
   * the refusal is measured against.
   */
  execution: BulkActionExecutionSchema.optional().describe("The bulk dispatch contract this action's BODY is written for, in `bulkActionDefs`' own vocabulary: 'perRecord' = one dispatch per selected row carrying that row's `recordId` (the action placed at `selection`); 'aggregate' = ONE dispatch for the whole selection carrying every id in `params._selectedIds` (a `bulkActionDefs` entry with `execution: 'aggregate'`). Optional with NO default — omit it only when the body genuinely serves both. An action placed at `selection` that declares 'aggregate', or a list view wiring a declared action under the other contract, is refused by `@objectstack/lint` (`action-dispatch-contract-mismatch`)."),

  /**
   * User Input Requirements — the **parameter DEFINITION array** rendered as a
   * dialog before the action runs. `ActionParam[]`, never a values map.
   *
   * The distinction is load-bearing and was, until #5777, only implicit. A
   * `type:'api'` author reaches for `params` expecting the REQUEST PAYLOAD —
   * `params: { name: '{{page.inquiryName}}' }` — because "params" reads like
   * "what I send". That is a different concept living under the same name:
   * definitions describe fields to COLLECT, a payload is data to SEND. The
   * static payload key is {@link bodyExtra}, and the two shapes are disjoint
   * (array vs object), which is exactly why the confusion survived — every
   * consumer could tell them apart with `Array.isArray`, so nobody had to.
   *
   * The maintainer's 2026-08-06 ruling on #5777 took direction A (a separate
   * key, no same-name union), so this key keeps ONE meaning and the object form
   * is REFUSED here — with a message that names `bodyExtra` rather than the
   * bare "expected array, received object" an author cannot act on. The
   * `inline-action-api-params-to-body-extra` conversion (ADR-0087 D2) rewrote
   * the object form at load for protocol 17's window; retired from the load
   * path at 18, it now rewrites only data at rest (stored rows, artifacts
   * inside the ingestion window, `os migrate meta`), so an authored object
   * form meets this refusal.
   *
   * **The api prescription is not universal, which #6828 measured and the
   * maintainer's 2026-08-10 ruling closed.** On a `type:'url'` action the
   * object form meant a THIRD thing again — objectui's `ActionRunner` read a
   * non-array `params` as the `${param.X}` interpolation scope for `target`,
   * and `params.newTab` as a legacy new-tab flag. Sending that author to
   * `bodyExtra` is a wrong instruction: an api request-body key is not an
   * interpolation scope (the same asymmetry is why the conversion above guards
   * on `type === 'api'` — rewriting a url action's object `params` would be
   * lossy, and ADR-0087 D2 requires losslessness). The ruling **retired** the
   * url meaning rather than giving it a key: the scope is already expressible
   * as `target`-string interpolation, and the flag is already {@link openIn}.
   * So the refusal below prescribes per action type — `bodyExtra` for `api`,
   * the sanctioned url spellings for `url` — and nothing new enters the
   * vocabulary. A future authorable interpolation-scope key needs a spec
   * proposal that demonstrates pull, not a third arm of this one.
   *
   * The branch is stated IN THE TEXT rather than selected at runtime because
   * zod cannot see a sibling from a property-level error map: the map receives
   * only `{ code, expected, input, inst, path }` for the offending value, and
   * an object-level `.check()`/`.superRefine()` — which would see `type` — is
   * skipped once a property has already failed (probed on zod 4.4.3). Reading
   * `type` here would mean restructuring `ActionSchema` behind a
   * `z.preprocess`, which erases `z.input<typeof ActionSchema>` (the authoring
   * type `defineAction` publishes) — a far larger change than the guidance
   * defect warrants, and one that moves surfaces this issue must not move.
   */
  params: z.array(ActionParamSchema, {
    error: (iss) => (
      iss.code === 'invalid_type'
        && iss.input !== null
        && typeof iss.input === 'object'
        && !Array.isArray(iss.input)
        ? "`params` is the parameter DEFINITION array (fields collected from the user before the action runs), not a values map. "
          + "For a `type:'api'` action's static request body — including `{{page.<var>}}` tokens — use `bodyExtra: { … }` instead; "
          + "the loader rewrote that object form to `bodyExtra` on an inline page button until @objectstack/spec 18, which refuses it (ADR-0087 D2). "
          + "For a `type:'url'` action there is nowhere to move it to, by decision: put static values straight into the `target` string "
          + "(`${param.X}` interpolates a value collected by the params dialog, `${ctx.X}` one from the action context), and open a new tab with "
          + "`openIn: 'new-tab'`. The url-side readings of an object `params` — a static `${param.X}` scope, and `params.newTab` — are RETIRED, not renamed. "
          + 'Expected an array of ActionParam, received an object. '
          + 'Run `os migrate meta --from 16` to list the mechanical edits for the inline `element:button` action case; `--write` applies the ones it can prove, and a registered action keeps its object form until you move it by hand.'
        : undefined
    ),
  }).optional().describe('Input parameters required from user — an ActionParam[] DEFINITION array, never a payload map (a static request body goes in `bodyExtra`). A param name (its `name`, or the `field` a field-backed param reads) may repeat only for per-gate variants of ONE input (declarations that differ in `visible` / `requiresFeature`, e.g. one optional and one required); the params check treats the name as `required` only when EVERY declaration of it requires it, and judges its value by the FIRST declaration\'s shape (`type`, `multiple`, `options`), so keep that shape identical across them.'),

  /**
   * The submit button label of the dialog `params` opens — the contract is
   * on {@link actionSubmitText}.
   */
  submitText: actionSubmitText().optional().describe('Label of the submit button in the action\'s param dialog, the verb the button performs (e.g. "Send", "Log Call"), in place of the default "Confirm" — the default-language string, or an inline locale map; translated at `objects.OBJECT._actions.ACTION.submitText` (`globalActions.ACTION.submitText` for an object-less action). Only on an action with a non-empty `params`: without one no param dialog opens, so it is refused. Not `confirmText`, which is the message of a param-less action\'s confirm dialog. A blank label is refused.'),

  /**
   * The dismiss button label of the dialog `confirmText` or `params` opens —
   * the contract is on {@link actionCancelText}.
   */
  cancelText: actionCancelText().optional().describe('Label of the dismiss button on the dialog the action opens before it runs — the confirm dialog of a param-less action that declares `confirmText`, or the param dialog of an action with a non-empty `params` — in place of the default "Cancel". Name what dismissing keeps where the action\'s own verb is "Cancel …" or "Close …" (e.g. "Keep invitation" beside "Cancel Invitation"). The default-language string, or an inline locale map; translated at `objects.OBJECT._actions.ACTION.cancelText` (`globalActions.ACTION.cancelText` for an object-less action). Only on an action that opens one of those dialogs: with neither `confirmText` nor a non-empty `params` no dialog opens, so it is refused. The dismiss twin of `submitText`, as on `object-form`. A blank label is refused.'),

  /**
   * [#39182] Notices the dialog the action opens before it runs draws above
   * its description, each while its condition holds — the contract, the
   * `record:alert` vocabulary and the translation address are on
   * `action-notices.ts`. The condition is this file's
   * {@link ActionConditionInputSchema}, the shape `visible` and `disabled`
   * take, handed in so the three stay one source.
   */
  notices: actionNoticesSchema(ActionConditionInputSchema).optional().describe('Notices the dialog the action opens before it runs (the confirm dialog of a param-less action that declares `confirmText`, or the param dialog of an action with a non-empty `params`) draws above its description, each while its condition holds — keyed by a snake_case notice name, drawn in declared order. Each notice takes `record:alert`\'s vocabulary: `severity` (info / warning / error / success), `title` and `body` (plain text, a string or an inline locale map, at least one of the two; translated at `objects.OBJECT._actions.ACTION.notices.NAME.title` / `.body`, `globalActions.ACTION.notices.NAME.*` for an object-less action), and `visible`, a condition in the shape and scope of the action\'s own `visible`, without the dialog\'s typed values. Display only: the action runs and answers the same with or without a notice. Only on an action that opens one of those dialogs, else refused.'),

  /** Visual Style */
  variant: z.enum(['primary', 'secondary', 'danger', 'ghost', 'link']).optional().describe('Button visual variant for styling (primary = highlighted, danger = destructive, ghost = transparent)'),

  /**
   * Explicit sort order WITHIN a UI location group (lower = higher / more
   * prominent). Controls where the action lands in each `locations` group
   * instead of relying on cross-file `defineStack({ actions })` registration
   * order — which is fragile and couples unrelated features.
   *
   * On the record page the first visible action becomes the primary button, so
   * a low (or negative) `order` promotes an action into the primary slot and a
   * high `order` demotes it toward the `⋯` overflow menu. This is the
   * declarative lever a plugin (e.g. plugin-approvals) or app author uses to
   * make a decision like Approve/Reject stably outrank app actions, rather than
   * hiding the other actions to "make room".
   *
   * Honoured by a STABLE sort in `mergeActionsIntoObjects()` (see stack.zod):
   * actions that leave `order` unset are treated as `0` and keep their original
   * registration order, so setting `order` on nobody is a no-op — fully
   * backward compatible. Renderers MAY additionally prefer a `variant:'primary'`
   * action when two actions tie on `order` (see objectui record-header renderer).
   */
  order: z.number().optional().describe('Sort order within a location group (lower = higher). Promotes/demotes an action toward the record page header\'s primary button; stable, so actions without `order` keep their registration order.'),

  /** UX Behavior */
  // NB this describe() renders into the InlineAction reference table too (both
  // tables derive from this one field factory). The #7428 refusal lives on
  // both these tables' refine chains — `ActionSchema`'s and, since #29383,
  // `InlineActionSchema`'s — so the pair sentence below is unqualified; a
  // view's `bulkActionDefs` declares its own `confirmText`, not this one. The
  // page `action:button` row declares its own `confirmText` too and, since
  // #29844, refuses the pair through the same predicate
  // (`./action-confirm-beside-params.ts`).
  //
  // [#24814, ADR-0032 Decisions 2–3] `confirmText` and `successMessage` are
  // `template` slots, one family with the page action rows' copy keys
  // (`./action-copy-template.ts`): the runner reads the same key from both.
  // The inline locale map `I18nLabelSchema` took stays an arm, so the parse
  // does not narrow; each of its values is a sentence the doors judge alike.
  confirmText: actionCopy('confirmText').optional().describe(`Confirmation message before execution — ${ACTION_CONFIRM_TEXT_TEMPLATE_DESCRIBE} An inline locale map ({ en, "zh-CN" }) is accepted too, each value such a sentence. Pairing this with a non-empty \`params\` is refused — that opens a second dialog for one decision; put the question on \`description\` instead. Correct on a param-LESS action, where the confirm is the only dialog there is.`),
  // `result` is the payload `onSuccess.navigate` reads as `${result.*}` (see
  // that key's docblock for its members) — the copy reads the same payload,
  // as a `{{ result.* }}` hole since #24814 (the `${result.*}` spelling it
  // took before is the one the judge now prescribes a hole for). The sentence
  // is phrased "on a registered action" for the same reason `confirmText`'s
  // is: this describe() also renders into the InlineAction table, which does
  // not pick `outcomeMessages`.
  successMessage: actionCopy('successMessage').optional().describe(`Success message shown after the action succeeds — ${ACTION_SUCCESS_MESSAGE_TEMPLATE_DESCRIBE} An inline locale map ({ en, "zh-CN" }) is accepted too, each value such a sentence. On a registered action that declares \`outcomeMessages\`, the entry named by the response's \`outcome\` is shown instead, and this message is the fallback.`),

  /**
   * Outcome-specific success copy — ruling A on objectstack-ai/cloud#2315,
   * the mechanism half of ruling B there: the server returns FACTS, the
   * console composes the message in the user's locale. Landing order: this
   * key (spec and client, #21095), then the console reader
   * (objectstack-ai/objectui#11344), then cloud's producers.
   *
   * One server-executing action can succeed in more than one way — an
   * environment delete archives, finds it already archived, defers a purge or
   * destroys; an update check finds updates, finds none, or finds nothing
   * installed — and one static `successMessage` cannot say which happened.
   * So the handler answers with a closed `outcome` fact and this map carries
   * the copy for each: keys are the snake_case outcome names the handler
   * returns, values the message shown for that outcome.
   *
   * **Selection** (the console's, after an `api` or `script` action
   * succeeds): the success payload's top-level `outcome` — the payload
   * `{{ result.* }}` reads, i.e. `{{ result.outcome }}` — names the entry; failing
   * a match, `successMessage`; failing that, the runner's default text.
   *
   * **Interpolation**: each message is a `template` slot like
   * `successMessage` (#27948, ruling A): its `{{ }}` holes read `result` —
   * for `type: 'api'` the `target` call's response body, for
   * `type: 'script'` the handler's return value — and `record`. One dialect:
   * a `${…}` token is refused at the doors. Stored copy is rewritten to
   * `{{ }}` by hand: the semantic migration entry
   * `action-dialog-outcome-copy-template-holes` (`os migrate meta` lists it)
   * names the edit and registers no conversion, since a `${…}` token can hold
   * an expression with no mechanical `{{ }}` spelling.
   *
   * **Where it is refused** (`refuseInertOutcomeMessages`, and the
   * declarative-update table): on a type with no server response to report
   * an outcome (`url` / `modal` / `flow` / `form`), beside `resultDialog`
   * (which suppresses the success toast this copy is shown in), and beside
   * `operation: 'update'` (no handler, so no outcome). Each would parse clean
   * and never be read — the ADR-0078 shape this file refuses at authoring time.
   *
   * **Translation** rides beside `successMessage`, at the action's one
   * address (`translateAction`): a bound action reads
   * `objects.<object>._actions.<action>.outcomeMessages.<outcome>`, and an
   * object-less action reads `globalActions.<action>.outcomeMessages.<outcome>`.
   *
   * Liveness: the ledger row was `planned` until the console reader landed
   * (objectui#11344) and is `live` now; the reader — the action runner picks
   * `outcomeMessages[outcome]` off the handler's return value, falls back to
   * `successMessage` and then to the runner's default text, and fills
   * the holes of whichever it shows — is recorded by symbol in
   * `packages/spec/liveness/action.json`, row `outcomeMessages`.
   */
  outcomeMessages: z.record(SnakeCaseIdentifierSchema, actionCopy('outcomeMessages')).optional().describe(`Result copy per handler outcome, for type:'api' and type:'script' actions: keys are the snake_case \`outcome\` values the handler returns in its success payload (e.g. archived, already_archived, not_delivered), values the message shown for that outcome. An outcome means the work was done and says how it went (its toast tone is \`outcomeSeverity\`'s, success when unset); when the work was not done the handler answers a refusal instead, shown by the error path. Each message is ${ACTION_OUTCOME_MESSAGE_TEMPLATE_DESCRIBE} An inline locale map ({ en, "zh-CN" }) is accepted too, each value such a sentence. An outcome with no entry here falls back to \`successMessage\`, then to the default text. Not allowed beside \`resultDialog\` (which suppresses the success toast) or \`operation: 'update'\` (no handler, so no outcome).`),
  /**
   * The toast tone per handler outcome (#40960, ruling B, record 7636978050):
   * a sibling map from an outcome `outcomeMessages` declares to one of the
   * closed set in `alert-severity.ts`. Unset ⇒ `success`. Style only — the
   * action still succeeded. Shape, refusals and rationale live in
   * `action-outcome-severity.ts`; the console reader is recorded in
   * `packages/spec/liveness/action.json`, row `outcomeSeverity`.
   */
  outcomeSeverity: ActionOutcomeSeveritySchema.optional().describe(ACTION_OUTCOME_SEVERITY_DESCRIBE),
  // Runtime (ActionRunner) already honours this — declared here so authors can
  // set a friendly failure toast instead of surfacing the raw error string.
  errorMessage: I18nLabelSchema.optional().describe('Error message to show when the action fails (overrides the raw error).'),
  refreshAfter: z.boolean().default(false).describe('Refresh view after execution'),
  // Single-record update actions only. When true, the runtime captures the
  // record's prior field values and offers an "Undo" affordance on the success
  // toast (backed by the client UndoManager) to restore them. `operation:
  // 'update'` is the DECLARED form of such an action (#14092), and it is the
  // ONE member the operation enum carries — so there is one capture rule, not
  // one per operation. The set is the write bag `{ ...patch, ...params }`
  // (contract point 4, `patch` UNDER `params`), which is what the executor
  // reads back: `executeDeclarativeUpdateAction` keys `undoData` off
  // `Object.keys(data)`, `data` being that merged bag — NOT `patch` alone.
  // Naming `patch` alone here is what let a consumer build a half-restore and
  // report it as a full undo.
  // A SECOND shape is fulfilled, by a different runtime: `type: 'api'`, which
  // the pinned console snapshots — its two readers gate the undo envelope on
  // `action.undoable` alone and never read `action.operation`, and they are the
  // whole recorded evidence for this key's `live` liveness verdict. That is why
  // the published `ReassignLeadAction` example (api + undoable, no `operation`)
  // is legal. Those two are the closed fulfillable set; everything else —
  // `script` / `url` and the dormant `flow` / `modal` / `form` without
  // `operation: 'update'` — has no reader at all and is refused below rather
  // than silently accepted.
  undoable: z.boolean().optional().describe("Offer an Undo affordance after this single-record update action succeeds. `operation: 'update'` is the one declared operation and the declared form of that action: what the undo captures is the prior value of EVERY field the action writes — the merged write bag, `patch` UNDER the collected `params`, not `patch` alone. An action with no `operation` declares no write set here, but `type: 'api'` is fulfilled by the console, which builds the undo envelope from `undoable` alone. Those two shapes — `operation: 'update'` and `type: 'api'` — are the whole fulfillable set; on a registered action `undoable` beside any other shape is refused, because nothing would anchor the capture."),

  /**
   * Result Dialog — describe how to render the API response on success.
   *
   * When set and the action returns successfully, the renderer SHOULD open a
   * dialog showing the selected fields from `result.data` instead of the
   * `successMessage` toast. The dialog's acknowledge button, the cross in its
   * corner and Escape all close it; a click outside does not. Closing is
   * final: the dialog does not open again for the same result, so a value the
   * server shows once is gone after that. Used for **one-shot reveals** of
   * values the user must copy now because they cannot be retrieved later:
   *
   * - TOTP enrollment URI + secret (`enable_two_factor`)
   * - Backup recovery codes (`regenerate_backup_codes`)
   * - Freshly minted OAuth `client_secret` (`rotate_client_secret`,
   *   `create_oauth_application`)
   *
   * `fields` selects what to render and how. Each entry's `path` is a dot
   * path into `result.data` (e.g. `'totpURI'`, `'backupCodes'`,
   * `'client.client_secret'`). When `fields` is omitted, the renderer falls
   * back to JSON-printing the whole response under a single block.
   *
   * `format` (dialog-level) is a default for fields that don't carry their
   * own `format`; the per-field `format` always wins.
   *
   * Renderer contract (objectui):
   * - `qrcode` — render the value as a QR code; also render the raw string
   *   underneath with a copy button (so the user can paste into apps that
   *   don't scan).
   * - `code-list` — value must be an array of strings; render each in a
   *   monospace row with per-row copy and a "Copy all" affordance.
   * - `secret` — render a single string masked by default with a reveal
   *   toggle and copy button.
   * - `text` — plain text with copy.
   * - `json` — pretty-printed JSON in a monospace block.
   * - `datetime` (#39579) — the value is an instant: a string in ISO 8601
   *   date-time form with a time-zone designator, `YYYY-MM-DDTHH:mm`, then
   *   optional `:ss` and fraction, then `Z` or `±hh:mm` (what
   *   `Date.prototype.toISOString` answers). A renderer draws it through its
   *   one date/datetime display path, the one a `datetime` field cell uses, in
   *   the display zone (the workspace's time zone; with none set, the
   *   deployment's default time zone, set by `OS_LOCALIZATION_TIMEZONE` or a
   *   global setting and UTC when the deployment pins none: the zone the
   *   server answers and resolves `today` in, never the viewer's own; the one
   *   exception is a host that declares `viewerTimeZone` in its runtime
   *   config, the cloud control plane, whose console draws instants in the
   *   viewer's own zone because it has no workspace zone and its customers
   *   span zones) and the display language, so the dialog and the list
   *   beside it show the same date and time. A copy control copies the value
   *   as answered, the ISO string, unchanged. A value that is not such a
   *   string — a date-only `YYYY-MM-DD`, a date-time with no zone designator,
   *   a number, any non-string — does not fit and draws as `json`, so it is
   *   shown as answered and never reformatted by a guess. Inside a table
   *   cell it draws the formatted instant alone with no copy control, and a
   *   value that does not fit draws as compact JSON text, as every cell does.
   *   It is a scalar format: a field, the dialog-level `format`, a cell and a
   *   `preflight.fields` row all take it.
   * - `table` (#34391) — value must be an array; each element is one row and
   *   each entry of the field's `columns` one cell, in `columns` order. The
   *   header of a column is its `label`, falling back to its `path`. A cell
   *   reads the column's dot `path` in the element; a missing value (the
   *   path resolves to `undefined`) and a `null` draw an empty cell. A
   *   present value draws in the column's `format` (omitted: `text`) when it
   *   fits that format the way a field's value must: `qrcode`, `secret` and
   *   `text` take a string, `code-list` an array of strings, `datetime` an
   *   ISO 8601 instant string. Any value that
   *   does not fit, whatever the column's format (an object or an array under
   *   the omitted `text`, a number under `secret`), draws as compact JSON
   *   text, which is also how `json` draws in a cell. Inside a cell, `text`,
   *   `code-list` and `datetime` draw the value alone with no copy control, while
   *   `secret` keeps its mask, reveal and copy and `qrcode` keeps its code
   *   and copy. An element that is not
   *   a plain object (an array, `null` or a scalar) has no paths to read: its
   *   row draws the element itself as compact JSON text in the first cell and
   *   leaves the other cells empty. `[]` draws the header
   *   row over an empty-state line. A field value that is missing is skipped
   *   like any other field's, and one that is not an array draws as `json`,
   *   as `code-list` does.
   *   `table` is a field format only: it requires `columns` (never guessed
   *   from the element's keys), `columns` is refused beside any other format,
   *   and neither the dialog-level `format` nor a cell takes `table`.
   *
   * `recordLink: { object, recordId }` (#46181), on a column or on a field that
   * draws as `text` or `datetime`, names the record the value stands for. The
   * renderer keeps drawing the value at `path` and makes it a link to that
   * record's page; `recordId` is read where `path` is read (one element of the
   * array, or the answer). It draws the plain value when the id is missing,
   * `null` or empty, when the reader is not served the object or its records
   * one at a time, and when the row's value does not fit its format. Following
   * the link SHOULD NOT lose the dialog: the console keeps it as a small panel
   * beside the record, from which it opens again in full, until the reader
   * closes it, or the person signed in or the organization changes. The reader
   * is not taken off the record: once a link has opened one in this window, the
   * renderer leaves out the action's `onSuccess.navigate`, whatever its
   * `openIn`. A page that still stands, as from one record to another, finishes
   * the rest of its action; where the link took that page away, the action
   * stops there. A press that asks for a new tab (Ctrl, Cmd or the middle button)
   * leaves the dialog as it is. A record opens in a new tab wherever the values
   * could not stay beside it: from a `preflight` panel, whose dialog holds what
   * the user typed, and from a dialog that also shows a `secret`, a `qrcode` or
   * a `code-list`, which the server does not show again.
   *
   * The dialog SHOULD set `refreshAfter` to true on close (separate from
   * the existing `refreshAfter` flag, which fires immediately on success).
   */
  resultDialog: strictObject({
    surface: 'this result dialog',
    history: ACTION_HISTORY,
    aliases: { label: 'title', heading: 'title', message: 'description', body: 'description', ok: 'acknowledge', confirm: 'acknowledge', button: 'acknowledge', display: 'format', render: 'format', show: 'fields', reveal: 'fields' },
  }, {
    title: I18nLabelSchema.optional(),
    description: I18nLabelSchema.optional(),
    acknowledge: I18nLabelSchema.optional().describe('Acknowledge button label, e.g. "I have saved this"'),
    format: actionAnswerScalarFormat(
      "`table` is a per-field format only: the dialog-level `format` is the default for fields without "
      + 'their own, and a default carries no `columns`. Write `format: \'table\'` with its `columns` on the '
      + 'field that holds the array.',
    ).optional().describe('Default format for fields without their own format: any field format but `table`, which needs the field\'s own `columns`. Defaults to json when omitted.'),
    fields: z.array(actionAnswerFieldRow(
      'this result dialog field',
      'Dot path into result.data (e.g. "totpURI", "client.client_secret").',
    )).optional().describe('Which fields from result.data to render. Omit to dump full JSON. A field with `format: \'table\'` draws an array of objects as rows, one cell per entry of its `columns`, in order; the columns are never guessed from the elements\' keys. A `recordLink` on a column, or on a field that draws as text, makes the shown value open a record.'),
  }).superRefine(refuseDefaultFormatRecordLinks).optional().describe('Render API response in a one-shot reveal dialog (suppresses successMessage when set).'),
  /**
   * [#31840] Preflight read — one same-origin `GET` the param dialog sends
   * before submit, whose answer it shows above the params and from which it
   * may fill params the user does not type.
   *
   * ```ts
   * preflight: {
   *   read: { url: '/api/v1/cloud/packages/${ctx.recordId}/upgrade-plan?version=${param.version}' },
   *   path: 'data',
   *   fields: [{ path: 'findings', label: 'Schema findings', format: 'json' }],
   *   seed: [{ param: 'confirm_schema_upgrade', path: 'verdict.findingSet' }],
   * }
   * ```
   *
   * ## The read
   *
   * `read.url` is held to the page element read's same-origin rule, imported
   * from `./same-origin-api-read.ts` rather than restated: it opens with a
   * single `/`, and a scheme, `//host`, a backslash read as a slash, a space or
   * control character, and a relative path are refused at parse, with the class
   * named. `method` admits `GET` alone. No credential is written: the console
   * reads with its own signed-in fetch, so `headers`, `auth`, `token`,
   * `credentials`, `authorization` and `apiKey` are refused with that guidance.
   *
   * Holes are the action runner's `${SCOPE.PATH}` grammar (objectui
   * `ActionRunner.ts`, `substituteScopeTokens`; each value
   * `encodeURIComponent`-ed), CLOSED here to `${param.NAME}`, `${ctx.recordId}`
   * and `${ctx.record.FIELD}`. A `${param.NAME}` names a declared param. There
   * is no answer before the read, so `${result.*}` is refused; every other hole
   * the runner's `ctx` would resolve is refused too, because the read is
   * answered by this deployment's own API with the user's own session.
   *
   * ## What the dialog draws, and what it seeds
   *
   * `path` selects the sub-tree of the answer (`data` in a `{ success, data }`
   * envelope); omitted, the whole answer. `fields` picks what to show, in
   * `resultDialog.fields`' own row and format set; omitted, the selected answer
   * is shown as JSON. There is no `title`: the console draws the panel under a
   * generic translated heading.
   *
   * Each `seed` entry writes the value at its `path` (read in the selected
   * sub-tree) into the named param. A seeded param is the answer's to fill, not
   * the user's: it declares no `defaultValue`, `defaultFromRow` or `carryOver`,
   * it is seeded once, and no hole of the read reads it (the read would then
   * depend on its own answer). Mark it `required` to hold Confirm until the
   * read has answered.
   *
   * ## Where it is accepted
   *
   * Only on an action whose dialog the console opens to collect `params` — a
   * non-empty `params`, the rule `submitText` follows — and not beside
   * `execution: 'aggregate'`: the grid's bulk dialog has no single row to read,
   * and no console surface draws a preflight there. Widening is cheaper than
   * retiring.
   *
   * A preflight is UX, not authorization: the action's own endpoint must still
   * judge whatever a seeded param carries.
   */
  preflight: strictObject({
    surface: 'this preflight read',
    history: ACTION_HISTORY,
    aliases: {
      response: 'path', select: 'path', dataPath: 'path', responsePath: 'path',
      fetch: 'read', request: 'read',
      show: 'fields', reveal: 'fields',
      prefill: 'seed', fill: 'seed', seeds: 'seed',
    },
    guidance: {
      url: 'Set the URL inside the read block: `read: { url }`.',
      method: 'Set the method inside the read block: `read: { url, method }`.',
      write: 'A preflight only reads: it declares `read` and no `write`. The action itself is the write.',
      title: 'A preflight declares no `title`: the console draws its panel under a generic translated '
        + 'heading. Delete this key, and say what the read shows in the action\'s `description`.',
      headers: API_READ_NO_CREDENTIALS,
      credentials: API_READ_NO_CREDENTIALS,
      auth: API_READ_NO_CREDENTIALS,
      authorization: API_READ_NO_CREDENTIALS,
      token: API_READ_NO_CREDENTIALS,
      apiKey: API_READ_NO_CREDENTIALS,
    },
  }, {
    read: strictObject({
      surface: 'the `read` request of this preflight',
      history: ACTION_HISTORY,
      aliases: { href: 'url', endpoint: 'url', path: 'url', verb: 'method' },
      guidance: {
        headers: API_READ_NO_CREDENTIALS,
        credentials: API_READ_NO_CREDENTIALS,
        auth: API_READ_NO_CREDENTIALS,
        authorization: API_READ_NO_CREDENTIALS,
        token: API_READ_NO_CREDENTIALS,
        apiKey: API_READ_NO_CREDENTIALS,
        params: 'Write query parameters into the path itself: '
          + '`read: { url: \'/api/v1/x?id=${param.id}\' }`.',
        body: 'The preflight read is a `GET` and sends no body.',
      },
    }, {
      url: z.string()
        .regex(SAME_ORIGIN_API_PATH_RE, { error: (issue) => preflightReadUrlRefusal(issue.input) })
        .describe('Same-origin API path the preflight reads — it opens with a single `/`, e.g. `/api/v1/cloud/packages/${ctx.recordId}/upgrade-plan?version=${param.version}`. Holes are `${param.NAME}` (a declared param), `${ctx.recordId}` and `${ctx.record.FIELD}`, each value percent-encoded; any other hole, `${result.*}` included, is refused. An absolute URL of any scheme, a protocol-relative `//host`, a backslash read as a slash, a space or control character, and a relative path are refused at parse. No credential is written here: the console reads the endpoint with its own signed-in fetch.'),
      method: z.literal('GET', {
        error: () => 'The preflight read is sent as `GET`: it reads the endpoint and changes nothing, '
          + 'so no other method is honoured. Omit `method` or write `\'GET\'`.',
      }).optional().describe('HTTP method of the read — `GET`, the only method a preflight is sent with'),
    }).describe('The read request — the same-origin endpoint the preflight reads'),
    path: z.string()
      .regex(API_RESPONSE_PATH_RE, { error: () => preflightResponsePathRefusal('`preflight.path`') })
      .optional()
      .describe('Dotted path selecting the sub-tree of the answer the preflight shows and seeds from, e.g. `data` in a `{ success, data }` envelope; omitted, the whole answer'),
    fields: z.array(actionAnswerFieldRow(
      'this preflight field',
      'Dot path into the selected answer (e.g. "findings", "verdict.summary").',
      'json',
    )).optional().describe('Which values of the selected answer the panel shows, in `resultDialog.fields`\' row and format set — `table` and its `columns` included, drawn by the same renderer contract. A field that omits `format` draws as `json`, so a string shows in JSON quotes: write `format: \'text\'` for plain text. Omit `fields` to show the selected answer as JSON.'),
    seed: z.array(strictObject({
      surface: 'this preflight seed',
      history: ACTION_HISTORY,
      aliases: { name: 'param', field: 'param', target: 'param', to: 'param', from: 'path', source: 'path', value: 'path' },
    }, {
      param: z.string().describe('Name of the declared param the value is written into. The param is filled by the answer, not typed: it declares no `defaultValue`, `defaultFromRow` or `carryOver`, and no hole of the read reads it.'),
      path: z.string()
        .regex(API_RESPONSE_PATH_RE, { error: () => preflightResponsePathRefusal('`path` of a preflight seed') })
        .describe('Dotted path, in the selected answer, of the value written into the param, e.g. `verdict.findingSet`'),
    })).optional().describe('Answer-to-param seeding: each entry writes the value at `path` in the selected answer into the named param, which the dialog draws read-only and submits as shown. Each param is seeded once.'),
  }).optional().describe('Preflight read for the action\'s param dialog: `{ read: { url }, path?, fields?, seed? }` sends one same-origin `GET` (holes `${param.NAME}`, `${ctx.recordId}`, `${ctx.record.FIELD}`) before submit, shows the selected answer above the params and fills the `seed` params from it. Only on an action with a non-empty `params`, and not beside `execution: \'aggregate\'`. UX, not authorization: the action\'s endpoint still judges what it receives.'),
  
  /** Access */
  /**
   * Whether the action is offered at all. Three arms, one meaning — see
   * {@link ActionConditionInputSchema}: `false` parks the action, `true` is the
   * explicit default, and a predicate gates it per record/user/features.
   *
   * ⚠️ Client-side hiding is UX, not authorization — the button is gone, the
   * route is not. An action gated for access-control reasons must also be
   * refused server-side (`requiredPermissions`, or the action's own body).
   */
  visible: ActionConditionInputSchema.optional().describe('Visibility predicate — `true`/`false` literal, CEL string, or `{dialect, source}` envelope. The action is offered when it evaluates TRUE. Omit = always visible.'),
  /**
   * Declarative capability gate (#2874) — action-level twin of the param
   * `requiresFeature`. Lowered at parse time into `visible` (`== true` for
   * opt-in flags, `!= false` for default-on; AND-composed with an explicit
   * `visible`) and stripped from the output. See `PUBLIC_AUTH_FEATURES` in
   * `@objectstack/spec/kernel`.
   */
  requiresFeature: z.enum(PUBLIC_AUTH_FEATURE_NAMES).optional().describe('Public auth feature flag gating this action; lowered into `visible` at parse time.'),
  /**
   * Declarative membership-grade gate (ADR-0108 D1) — the grade twin of
   * `requiresFeature`. Names a row of `MEMBERSHIP_REACH` (`@objectstack/spec/identity`):
   * the organization endpoint this action calls. Lowered at parse time into
   * `visible` over `current_user.positions` — one term per grade that reaches
   * the endpoint, in the names `mapMembershipRole` projects them to —
   * AND-composed with an explicit `visible`, and stripped from the output.
   * UI courtesy: the endpoint's own door stays the authority.
   */
  requiresMembershipReach: z.enum(MEMBERSHIP_REACH_NAMES).optional().describe('Organization endpoint (a MEMBERSHIP_REACH row) whose membership-grade gate this action follows; lowered into `visible` over current_user.positions at parse time.'),
  /**
   * Whether the console shows the action greyed and does not run it. Same three
   * arms as `visible` ({@link ActionConditionInputSchema}) — a disabled action
   * stays on screen (greyed, with the reason in a tooltip) where a non-visible
   * one is gone entirely.
   *
   * ⚠️ UX, not authorization, like `visible`: no server door reads this key, so
   * it stops no call from the API or an agent. A rule that must hold there goes
   * in a validation, a hook, `requiredPermissions` or the action itself.
   */
  disabled: ActionConditionInputSchema.optional().describe('Disabled predicate — `true`/`false` literal, CEL string, or `{dialect, source}` envelope. While it evaluates TRUE the console shows the action greyed and does not run it. The server does not read it, so it stops no call from the API or an agent: put a rule that must hold there in a validation, a hook, `requiredPermissions` or the action itself. Omit = never disabled.'),
  /**
   * Why the action is greyed — the reason `disabled` gives the user. Display
   * only; the contract is on {@link actionDisabledReason}.
   */
  disabledReason: actionDisabledReason().optional().describe('Display-only reason a greyed action shows (its hover title and accessible description, or a menu item\'s second line) while `disabled` evaluates TRUE — the default-language string, or an inline locale map; translated at `objects.OBJECT._actions.ACTION.disabledReason` (`globalActions.ACTION.disabledReason` for an object-less action). Not a gate: the server refuses a call on its own rules (hooks, `requiredPermissions`), and nothing reads this as a condition. Omit = the default reason, "Not available for this record". A blank reason is refused.'),
  /**
   * [#27946] Whether the action is drawn as ALREADY PRESSED for this reader —
   * the toggle face of a button the reader acts on and can act on again
   * ("you voted Helpful"). A CEL predicate over the same scope as `visible`
   * and `disabled` (`record`, the reader), evaluated by the action surface
   * against the row it fetched; TRUE draws the button pressed
   * (`aria-pressed="true"`), FALSE or absent draws it as a plain button.
   *
   * Display only, like {@link actionDisabledReason}: it never gates, greys or
   * routes the action — a pressed action stays runnable, and the action's own
   * body decides what a second press does (records again, withdraws, or
   * answers "already").
   *
   * No boolean arm, unlike `visible` / `disabled`: a literal `true` would draw
   * the button pressed for every reader on every record, which is a static
   * style and not a reader's state, so it is refused at parse with the
   * evaluated-slot sentence.
   *
   * Reading the reader's OWN state. A per-reader fact is rarely a column of
   * the row — a vote is a child row per user. The row reaches the predicate
   * through the object's `attachedOnRead` block: the serving side computes
   * it per caller (a service, or an app's `afterFind` hook shaping the rows
   * it returns) and the predicate reads `record.<block>.<leaf>`, guarded with
   * `has()` because a row fetched by another route carries no block. Action
   * predicates are the sites where the build validator resolves a declared
   * block (`SERVED_ROW_SITES` in `@objectstack/lint`).
   */
  pressed: EvaluatedExpressionInputSchema.optional().describe('Pressed-state predicate (CEL string or `{dialect, source}` envelope) over the same scope as `visible`: the action surface draws the button as already pressed for this reader (a toggle face, `aria-pressed`) while it evaluates TRUE. Display only — it never gates, greys or routes the action. A per-reader fact (e.g. the reader\'s own vote) is read from a block the object declares under `attachedOnRead`, as `has(record.viewer) && record.viewer.vote == \'helpful\'`. A boolean literal is refused: a constant is a style, not a reader\'s state. Omit = never drawn pressed.'),

  /**
   * [ADR-0066 D4] System capabilities required to INVOKE this action — a
   * dual-surface gate from ONE declaration: the PLATFORM ACTION DOOR rejects
   * the call with 403 when the caller's systemPermissions don't cover these (the
   * source of truth), and the objectui action surfaces hide the button using the
   * same requirement. Independent of `visible` (CEL): this is the RBAC
   * capability contract, mirroring `App.requiredPermissions`.
   *
   * **Server enforcement is the platform action door** —
   * `POST /api/v1/actions/<object>/<action>` and the MCP `run_action` bridge,
   * which dispatch `type: 'script'`, `type: 'flow'`, the declarative
   * `operation: 'update'` write and — per ADR-0066 D4 as amended 2026-10-29 —
   * a `type: 'api'` action whose `target` is a same-origin platform path (the
   * declared `target`, before interpolation, starts with exactly one `/` and
   * goes on past it — not `//`, nor `/` and a backslash). For that api action
   * the door runs this gate (beside the anonymous baseline and the ADR-0126
   * activation consult) and then forwards the call in-process to the declared
   * `target` as the caller. The door gates the calls it dispatches, and only
   * those: the `target` endpoint stays directly reachable, so it MUST still
   * enforce this capability itself, the door's gate being the added check
   * (defence in depth, not a replacement). A `type: 'api'`
   * action whose `target` is NOT a same-origin platform path stays browser-only
   * and ungoverned — the door does not dispatch it, MCP does not list it, the
   * activation switch refuses to flip it, and nothing checks this declaration
   * server-side.
   */
  requiredPermissions: z.array(z.string()).optional().describe('[ADR-0066 D4] Capabilities required to invoke this action. Enforced with 403 on every call the platform action door (`POST /actions/:object/:action` and MCP `run_action`) dispatches, and mirrored as a UI hide. ADR-0066 D4, as amended 2026-10-29, brings a `type: api` action whose declared `target` is a same-origin platform path (exactly one leading `/`, followed by neither `/` nor a backslash, with a path after it) under that door; its `target` endpoint stays directly reachable, so it MUST still enforce this capability itself, the door\'s gate being the added check. A `type: api` action with an off-origin `target` is browser-only and not gated server-side.'),

  /** Keyboard Shortcut */

  /**
   * AI exposure block (ADR-0011). Opt-in, default off: an action is exposed
   * to AI agents only when `ai.exposed === true`, in which case `ai.description`
   * is required. See {@link ActionAiSchema}.
   */
  ai: ActionAiSchema.optional().describe('AI exposure (opt-in). Set ai.exposed=true + ai.description to make this callable by agents.'),

  /**
   * Row-context: when the action runs from a list row (`record_row` / `record`), this body key
   * receives the row's id (or the field named by `recordIdField`). Defaults to
   * `id` when omitted but `recordIdField` is set; otherwise no injection.
   */
  recordIdParam: z.string().optional().describe('Body key to inject the row id into when running from a list row (`record_row` / `record`).'),
  /**
   * Row field whose value seeds `recordIdParam`. Defaults to `'id'` when
   * `recordIdParam` is set. Use this when the body key expects a non-id value
   * (e.g. `token` for `revoke-session`).
   */
  recordIdField: z.string().optional().describe('Row field whose value seeds recordIdParam. Defaults to "id".'),
  /**
   * Request-body shape. `'flat'` (default) sends collected params at the top
   * level. `{ wrap: 'data' }` nests the user-collected params under that key
   * (used by better-auth `organization/update`), while `recordIdParam` and
   * other top-level keys stay flat.
   */
  bodyShape: z.union([
    z.literal('flat'),
    strictObject({
      surface: 'this body shape',
      history: ACTION_HISTORY,
      aliases: { key: 'wrap', under: 'wrap', nest: 'wrap', root: 'wrap' },
    }, { wrap: z.string() }),
  ]).optional().describe('Body wrapping: flat (default) or { wrap: key } to nest user-collected params under a key.'),
  /**
   * HTTP method to use when `type: 'api'`. Defaults to `POST`. Use `PATCH` to
   * call data-API update endpoints. The shipped data door is
   * `PATCH {apiBase}/data/:object/:id` — `getApiBasePath()` + `crud.dataPrefix`,
   * i.e. `/api/v1` + `/data` on a default host — so the endpoint for one
   * record is e.g. `/api/v1/data/sys_api_key/${ctx.recordId}` with
   * `bodyExtra: { revoked: true }`. Two things the path depends on: the
   * `/data` segment (omit it and the action renders, is clickable, and 404s
   * at the click), and the `${ctx.X}` / `${param.X}` interpolation
   * {@link target} documents — a bare `{recordId}` placeholder is
   * {@link newTabUrl}'s convention alone and is not substituted here.
   *
   * The full path is host-dependent: under `enableProjectScoping` with
   * `projectResolution: 'required'` only
   * `/api/v1/environments/:environmentId/data/:object/:id` is registered, so
   * an unscoped path 404s on such a host — write `target` against the base
   * the host actually mounts.
   *
   * To write a field on the CURRENT record, prefer the declarative
   * {@link operation} `'update'` with {@link patch}: the platform performs
   * the write, so there is no endpoint, method or id placeholder to spell at
   * all. The `type: 'api'` + `PATCH` form above remains the way to call an
   * explicit endpoint.
   */
  method: z.enum(['POST', 'PATCH', 'PUT', 'DELETE']).optional().describe('HTTP method for type:"api" actions. Defaults to POST.'),
  /**
   * Static body fragment merged into the outgoing request body for `type:'api'`
   * actions. Useful for constants the user shouldn't (or can't) edit, e.g.
   * `bodyExtra: { resend: true }` on a resend-invitation action that reuses
   * better-auth's `invite-member` endpoint. Applied after user-collected
   * params and `recordIdParam` so constants always win.
   *
   * **This is the static-payload key for `type:'api'`, on registered AND inline
   * actions alike** (#5777). `params` is the parameter DEFINITION array and
   * carries no payload; the ruled direction A gave the payload its own key
   * rather than unioning two meanings onto one name. The name is not new and is
   * deliberately not new: `body` is already taken on this schema (the `script`
   * action's L1/L2 hook body, and the #4352 refinement rejects it alongside any
   * other `type`, so it could never carry an api payload), and `payload` is
   * already an ALIAS pointing here — written in the table above by #5013 for
   * exactly that reason. So an author who writes `payload: {…}` is renamed onto
   * this key, and one who writes `body: {…}` on a `type:'api'` action is
   * rejected by the refinement that owns that name.
   *
   * Values are not required to be literals: objectui's console action runtime
   * runs `resolvePageVarTokens` over this record, so `{{page.<var>}}` tokens
   * resolve against the live page-variable snapshot the same way they do for a
   * collected-params body. That is what makes it the correct home for a
   * pure-SDUI form submit (`examples/app-showcase/.../contact-form.page.ts`).
   */
  bodyExtra: z.record(z.string(), z.unknown()).optional().describe('Static request-body fields for a type:"api" action, merged last (overrides user params). `{{page.<var>}}` tokens are resolved by the runtime. This — not `params` — is where a payload goes.'),
  /**
   * Semantic mode hint — UI / runtime can use this to pick confirm copy,
   * default variants, success messaging. Pure metadata; no runtime branching.
   */
  mode: z.enum(['create', 'edit', 'delete', 'custom']).optional().describe('Semantic mode of the action.'),

  /**
   * Open the action's result in a NEW TAB. The renderer pre-opens the tab
   * synchronously on click (preserving the user gesture so popup blockers
   * don't fire), paints a progress page, then drives the tab to the
   * handler's returned `redirectUrl` — or, when `newTabUrl` is set, straight
   * to that URL with no server round trip.
   */
  opensInNewTab: z.boolean().optional().describe('Open the action result in a new tab. The renderer pre-opens the tab synchronously on click (popup-blocker-safe) and navigates it to the handler\'s redirectUrl.'),

  /**
   * Zero-roundtrip new-tab target. A path template on the SAME backend the
   * renderer navigates the pre-opened tab to IMMEDIATELY on click, skipping
   * the action POST entirely. Only valid together with `opensInNewTab`. The
   * target endpoint MUST perform all auth/authz itself (e.g. the cloud
   * `/sso-open` endpoint, which re-runs every check the POST half would have
   * done). Supports the `{recordId}` placeholder, URL-encoded on substitution.
   *
   * **A path, never a URL.** The value must start with `/`: the console
   * prefixes the backend origin to it (`consoleServerAction.ts`), so an
   * absolute `https://…` value opened a tab at origin + the whole URL. Any
   * other value is refused at parse. An external page is a `type: 'url'`
   * action — `target: 'https://…'` (with `${ctx.recordId}` where the record
   * id goes) and `openIn: 'new-tab'`.
   *
   * A stored row written before the refusal is converted by nothing (the
   * rewrite is the author's choice; ADR-0087 D3 entry
   * `ui-action-new-tab-url-path-refused` is its structured TODO): it loads unchanged,
   * is counted `invalid` with a `[metadata_spec_invalid]` boot line and still
   * registered, is served with `_diagnostics` locating `newTabUrl`, and its
   * next save is refused until the value is a path or the action is rewritten
   * as a `type: 'url'` action.
   */
  newTabUrl: z.string().regex(/^\//, {
    message:
      '`newTabUrl` is a path on this backend and must start with `/` (e.g. `/sso-open/{recordId}`): '
      + 'the console prefixes the backend origin to it, so an absolute or relative URL opens a broken tab. '
      + "To open an external page, use a `type: 'url'` action with `target: 'https://…'` "
      + "(`${ctx.recordId}` where the record id goes) and `openIn: 'new-tab'`.",
  }).optional().describe("New-tab path template on this backend, starting with / ({recordId} placeholder). When set with opensInNewTab, the renderer navigates the pre-opened tab to the backend origin + this path immediately — no action POST. The endpoint must enforce auth itself. An absolute URL is refused; an external page is a type:'url' action with openIn: 'new-tab'."),

  /**
   * Post-success navigation (#9566 / #9474, maintainer ruling 2026-08-18) —
   * where to take the user after a server-executing action succeeds. Read for
   * `type: 'api'`, `type: 'script'` and `type: 'flow'` only (the refinement
   * below refuses it on other types: a `type:'url'` action already navigates
   * via `target` + `openIn`, and `modal`/`form` dispatch on `target` with no
   * success result this key could ride — a declared key those paths never read
   * is the ADR-0078 silently-inert shape). `flow` joined `api` and `script`
   * later (`action-on-success-executor.ts` holds the set): its hop follows a
   * run that COMPLETES, never one that pauses at a screen or ends refused.
   * For every type, there is no hop once a `recordLink` of the action's result
   * has opened a record in this window (see `resultDialog`): the reader is
   * not taken off it.
   *
   * **`navigate`** is a route/URL template. Its interpolation scope is the
   * CONTRACT recorded here; the interpolation ENGINE is the renderer's
   * (objectui `interpolateTarget`) and the scope members are measured from it:
   *
   * - `${param.X}` — value collected by the action's params dialog.
   * - `${ctx.X}` — the action context: `ctx.origin`, `ctx.apiBase`,
   *   `ctx.user.*`, `ctx.org.*`, `ctx.recordId`, `ctx.selection`,
   *   `ctx.browserTimeZone` (the same scope `target` interpolates today).
   * - `${result.X}` — **NEW with this key**: the action's server response
   *   payload. For a `type:'api'` action, the response body of the `target`
   *   call; for a `type:'script'` action, the handler's return value; for a
   *   `type:'flow'` action, the completed run's answer (`AutomationResult`),
   *   whose `output` carries the flow's `isOutput` variables. This is what
   *   makes "server clones a record → jump to the new record" declarable:
   *   `navigate: '/apps/crm/tasks/record/${result.id}'`, or, from a flow whose
   *   `create_record` node writes an `isOutput` variable `renewal`,
   *   `navigate: '/apps/clm/clm_contract/record/${result.output.renewal.id}'`.
   *   A variable the flow does not declare `isOutput` is not in `output`.
   *
   * Renderers MUST `encodeURIComponent` interpolated values in URL query
   * positions (same rule as `target`). A relative template is an SPA route
   * hop (no full page load, immune to popup blocking); an absolute URL is a
   * document navigation.
   *
   * **The scheme set** is a `type: 'url'` target's (`navigation-target.ts`,
   * ruling A+ on objectstack-ai/objectui#12191): `navigate` is an `http://` or
   * `https://` URL, a `mailto:` address, an in-app path that starts with `/`
   * or `./`, or a template that opens with `${` — which the runner judges
   * after interpolation, so `${result.redirectUrl}` is left alone here. Every
   * other scheme, a protocol-relative `//host`, a `/` followed by a backslash,
   * a tab / line feed / carriage return anywhere, and a bare relative template
   * (`tasks/${result.id}`) are refused at parse: the runner
   * (`navigateOnSuccess`) classifies the interpolated URL with the same set
   * and performs no navigation for any of them.
   *
   * **An in-app path is a console route**, and the console's object and
   * record routes are app-qualified. Write it without the console's mount
   * prefix (`/_console` under the framework CLI — the router adds it). The
   * record page is `/apps/APP/OBJECT/record/ID` (the console redirects a
   * shorthand `/apps/APP/OBJECT/ID` there only when `ID` looks like a record
   * id, so write `record/`); the object's list is `/apps/APP/OBJECT`. `APP` is
   * the app's route segment (ADR-0048): its package id, e.g.
   * `app.objectstack.hotcrm`; the app's `name` resolves too, and is the only
   * segment that reaches an app other than the first in a package that ships
   * several. A `./` path resolves against the current route. This contract
   * declares no app-relative form — no `${ctx.*}` member names the current
   * app, and it gives a path such as `/OBJECT/record/ID` no meaning — so write
   * the app segment. (The objectui console hosts such a path under the app the
   * user is in, `hostInConsolePath`; that is the console's accommodation, not a
   * form this schema promises.)
   *
   * **`openIn`** is a CLOSED two-member enum — `'self'` (default: navigate in
   * place) or `'newTab'` — deliberately not a general navigation DSL.
   * The default is MATERIALIZED (`.default('self')`, the file's convention —
   * `type`, `refreshAfter`, `ai.exposed`): declared navigation is an explicit
   * author choice, so parse output always carries the resolved member and no
   * consumer needs its own fallback. Note the spelling: `'newTab'` here
   * (matching the handler-return convention below), while the top-level
   * `openIn` for `type:'url'` spells it `'new-tab'` — the enum's error map
   * catches the crossover.
   *
   * **Relation to the handler-return convention** (objectui
   * `consoleServerAction.ts`, the `{ redirectUrl, openIn? }` shape fixed by
   * objectui#2967/#2904): that runtime surface keeps its shipped 17.0.0
   * semantics — a handler returning `{ redirectUrl }` WITHOUT `openIn` still
   * opens a NEW TAB (no silent behavior flip for existing handlers); a handler
   * may return `openIn: 'self'` explicitly to opt into the same-tab jump. The
   * defaults are deliberately split by surface: this schema key is a NEW
   * surface and defaults `'self'`; the handler convention is a shipped surface
   * and keeps new-tab.
   *
   * The console consumer is objectui's action runner (recorded by symbol in
   * `packages/spec/liveness/action.json`, rows `onSuccess.*`). After an `api` or `script` action
   * succeeds, or a `flow` action's run completes, it interpolates `navigate`
   * with the `${param.*}`, `${ctx.*}` and `${result.*}` scopes and hands the
   * URL to the console's router. A `flow` run that pauses at a screen or ends
   * refused hands off instead (the console's launch judge marks the success
   * `handedOff`) and gets no hop, and neither does an action whose reader
   * followed a `recordLink` of its result in this window. It opens a new tab only on `openIn: 'newTab'`. The liveness ledger's two
   * `onSuccess` rows are `live` and cite this reader.
   *
   * **The doubled channel is refused where the schema can see it** (#11519,
   * maintainer ruling 2026-08-24): a `type: 'script'` action declaring BOTH
   * this block AND `opensInNewTab: true` carries two post-success
   * destinations — `opensInNewTab` is the schema-visible marker of the
   * handler-returned `{ redirectUrl }` channel — and the refinement below
   * rejects the pair at authoring time. A handler that returns `redirectUrl`
   * WITHOUT the marker is runtime-only knowledge; that remainder gets a loud
   * dispatch-seam diagnostic in `@objectstack/runtime` (`action-execution.ts`,
   * `doubledPostSuccessNavigationWarning`), under which the interim renderer
   * precedence (declared `onSuccess` wins, objectui#5933) still decides the
   * navigation. ⛔ No `precedence` field — refusal, not arbitration, by ruling.
   */
  onSuccess: strictObject({
    surface: "this action's onSuccess block",
    history: ACTION_HISTORY,
    aliases: {
      // The handler-return convention's spelling, and the generic reaches.
      redirectUrl: 'navigate', url: 'navigate', to: 'navigate', route: 'navigate',
      path: 'navigate', target: 'navigate', navigateTo: 'navigate', href: 'navigate',
      open: 'openIn', tab: 'openIn',
    },
    guidance: {
      opensInNewTab:
        '`opensInNewTab` is the top-level pre-opened-tab flag for ASYNC redirect handlers, not an '
        + "`onSuccess` key — here the tab choice is `openIn: 'newTab'` (or `'self'`, the default).",
      newTab:
        "the tab choice is the closed enum `openIn: 'self' | 'newTab'` — write `openIn: 'newTab'`.",
    },
  }, {
    navigate: z.string().describe("Route/URL template navigated to after the action succeeds. Interpolates ${param.*} (params-dialog values), ${ctx.*} (origin/apiBase/user/org/recordId/selection) and ${result.*} (the action's server response payload — NEW with this key, e.g. ${result.id}; on a type:'flow' action the completed run's answer, whose `output` carries the flow's isOutput variables, e.g. ${result.output.renewal.id}). An http:// or https:// URL, a mailto: address, or an in-app path starting with / or ./ (an SPA route hop); a template that opens with ${ is judged after interpolation. Every other scheme and a protocol-relative //host are refused. An in-app path is a console route, written without the console's mount prefix; a record is /apps/APP/OBJECT/record/ID, where APP is the app's route segment (its package id; its name also resolves). No app-relative form is declared and no ${ctx.*} member names the current app, so write the app segment. Renderers MUST encodeURIComponent values in query positions."),
    openIn: z.enum(['self', 'newTab'], {
      error: (issue) => (issue.input === 'new-tab'
        ? "`onSuccess.openIn` spells the new-tab member `'newTab'` (matching the handler-return "
          + "convention `{ redirectUrl, openIn }`), not `'new-tab'` — that kebab spelling belongs "
          + "to the top-level `openIn` key for `type:'url'` actions. Write `openIn: 'newTab'`."
        : undefined),
    }).default('self').describe("Where to perform the post-success navigation: 'self' (default — in-place SPA navigation, immune to popup blocking) or 'newTab'. Closed enum — no general navigation DSL."),
  }).superRefine(refuseUnopenableOnSuccessNavigate).optional().describe("Post-success navigation for type:'api', type:'script' and type:'flow' actions. `navigate` is a route/URL template interpolating ${param.*}, ${ctx.*} and ${result.*} (the server response; for a flow, the completed run's answer); `openIn` defaults 'self'. A flow run that pauses at a screen or ends refused performs no navigation, and neither does an action whose user opened a record in this window from a `recordLink` of its result. The handler-return convention ({ redirectUrl } without openIn) keeps its 17.0.0 new-tab behavior."),

  // `aria` REMOVED (ADR-0049 enforce-or-remove; the triage record on the card,
  // comment 5860351140 on #20323, follows the `ChartConfig.aria` retirement
  // `2bf6ef18d`). The ledger graded this key `live` on an uncited "PARTIAL —
  // honored by a few objectui renderers" note, and no reader stood behind it
  // (the measurement is recorded in `packages/spec/liveness/action.json`, row
  // `aria`): none of the surfaces that render an action — `action:button`, `action:icon`,
  // `action:menu`, `action:group`, `action:bar`, the grid's row and bulk
  // action menus, `record:quick_actions`, the declared-actions bar — reads an
  // action's `aria`. The only `schema.aria` readers there are the PLACING
  // nodes' own blocks (the `record:*` page components, the list view,
  // `element:button`'s props), which never look inside an action.
  //
  // Remove rather than enforce: every one of those surfaces already derives the
  // accessible name from the action's REQUIRED `label` — as the visible button
  // or menu-item text, or as `aria-label` on the icon-only `action:icon` and
  // the overflow-menu trigger — and the region that places the actions carries
  // the node-level `ariaLabel` / `ariaDescribedBy` / `role`. A per-action ARIA
  // block would be a second spelling of both, needing a precedence rule nobody
  // has written. One node, one accessibility vocabulary.
  //
  // `retiredKey()` rather than a bare deletion although this is a
  // `strictObject`: a bare delete is loud only as a generic unrecognized-key
  // report, which cannot carry the prescription (`aria-carrier-tombstones.test.ts`
  // pins the family). `AriaPropsSchema` is untouched — a key retirement, not a
  // def retirement. Sources are stripped by the D2 conversion
  // `action-aria-removed`.
  aria: retiredKey(
    '`action.aria` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — no action ' +
    'surface ever applied it: the button, icon, menu, group and bar renderers, the row and bulk ' +
    'action menus and the record quick-actions toolbar all take the accessible name from the ' +
    "action's `label` and never read this block, so ARIA attributes declared here parsed and then " +
    'silently did not reach the DOM. Delete the key. The accessible name that IS applied is the ' +
    "action's required `label` — the visible button or menu-item text, and the `aria-label` of an " +
    'icon-only action — so write the name you meant there. To name the region that PLACES the ' +
    'actions, author `ariaLabel` / `ariaDescribedBy` / `role` in the `aria` block of the placing ' +
    'node: `page.components[].aria` (the component that renders the actions) or the list view ' +
    '`aria`. ' +
    'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by the loader).
  // `action` is a registered metadata type, so `MetadataPlugin`'s loader stamps
  // `_packageId` / `_provenance` on it. Undeclared, they were dropped on every
  // parse. This is the LAST name on the undeclared-envelope debt list the
  // structural walk opened with eight of.
  ...MetadataProtectionFields,
  // ADR-0146 D2 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,
});

/**
 * `ActionSchema`'s surface of the declarative-update judge
 * (`action-declarative-update.ts`, which carries the rule and every text, and
 * applies the same judge to the page action rows). Its five rules, in brief:
 * `patch` only beside `operation: 'update'`; beside it, `type` stays at its
 * default `'script'` (the platform action route), every key that binds or
 * shapes a dispatch the update does not make is refused at its own path, there
 * is a `patch` or a non-empty `params` to write, and no `list`
 * location. `objectName` is judged by `defineStack`'s walk instead
 * (`stack.zod.ts`, `collectGlobalUpdateActionErrors`).
 */
const ACTION_DECLARATIVE_UPDATE: DeclarativeUpdateSurface = {
  executorKey: 'type',
  executorDefaultsToScript: true,
  onSuccessSubject: "An `operation: 'update'` action's `onSuccess`",
  writesNamedAction: false,
};

/**
 * The two places `outcomeMessages` (#21095) would parse clean and never be
 * read — refused at the key's own path, each with the rewrite. The third,
 * `operation: 'update'`, lives in the declarative-update judge's refused-key
 * table (`action-declarative-update.ts`) beside `onSuccess`, the sibling key it
 * is refused for the same reason as.
 *
 *  1. A type with no server response. Only `type: 'api'` (the `target` call's
 *     response body) and `type: 'script'` (the handler's return value) hand
 *     the console a success payload that can carry an `outcome` — the same
 *     two-type scope as `onSuccess`, whose `${result.*}` the copy interpolates.
 *  2. Beside `resultDialog`. A result dialog SUPPRESSES the success toast
 *     (the one-shot reveal opens an acknowledge-only dialog instead), and the
 *     toast is the only place outcome copy is shown.
 *
 * `type` has already been defaulted to `'script'` when this runs (the
 * #13897 asymmetry), so an action that never wrote `type` is in scope.
 */
function refuseInertOutcomeMessages(
  data: { type?: string; outcomeMessages?: unknown; resultDialog?: unknown },
  ctx: z.core.$RefinementCtx,
): void {
  if (data.outcomeMessages === undefined) return;

  if (data.type !== 'api' && data.type !== 'script') {
    ctx.addIssue({
      code: 'custom',
      path: ['outcomeMessages'],
      message:
        '`outcomeMessages` holds the success copy for each `outcome` a server handler reports, and only '
        + "`type: 'api'` and `type: 'script'` actions have a server response that can report one — on a "
        + `\`type: '${data.type}'\` action the map would parse clean and never be read. For one fixed `
        + 'confirmation use `successMessage`; to report distinct outcomes, run the work in a '
        + "`type: 'script'` handler (or a `type: 'api'` endpoint) whose success payload carries "
        + "`{ outcome: '<key>' }`.",
    });
  }

  if (data.resultDialog !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['outcomeMessages'],
      message:
        '`outcomeMessages` is success-TOAST copy, and `resultDialog` suppresses that toast: the one-shot '
        + 'reveal opens an acknowledge-only dialog instead, so no outcome message would ever be shown. '
        + 'Drop `outcomeMessages`, or drop `resultDialog` if the response holds nothing the user must '
        + 'copy now.',
    });
  }
}

/**
 * The scheme set of a `type: 'url'` action's `target`, enforced at both
 * url-action doors — {@link ActionSchema} and {@link InlineActionSchema}, where
 * the legacy `to` / `type: 'navigation'` spellings have already been folded onto
 * `target` / `url`. The grammar is `navigation-target.ts`'s, the one the
 * console's action runner applies at the click; this only scopes it to the url
 * route. `target` on every other type names a script, flow, page, endpoint or
 * form and is not a navigation target, so it is untouched. An empty `target` is
 * left to the target-required rule, which already names it.
 */
function refuseUnopenableUrlTarget(subject: string) {
  return (data: { type?: string; target?: string }, ctx: z.core.$RefinementCtx): void => {
    if (data.type !== 'url' || typeof data.target !== 'string' || data.target === '') return;
    const refusal = navigationTargetRefusal(data.target, subject);
    if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: ['target'], message: refusal });
  };
}

/**
 * [#41301] A `${ctx.X}` hole in `target` that misspells `${ctx.browserTimeZone}`
 * (`${ctx.timezone}`, `${ctx.tz}`, …) is refused here, naming the member: the
 * console blanks a `ctx` hole it cannot fill and the action door refuses it at
 * the click, so the misspelling would otherwise surface only as a request that
 * carries no zone. A host may extend the `${ctx.*}` scope (`context.ctx`), so a
 * host's own member of one of these names is refused too and must be renamed;
 * every other hole, an unknown root included, is left alone. The member list
 * and the near-miss set are `./action-target-context.ts`; the page-block rows
 * (`action:button`, `action:icon`, `action:group` / `action:menu` members)
 * take the same judgment in `component.zod.ts`.
 */
function refuseMisspeltBrowserTimeZoneHole(subject: string) {
  return (data: { target?: string }, ctx: z.core.$RefinementCtx): void => {
    if (typeof data.target !== 'string') return;
    const root = misspeltBrowserTimeZoneHole(data.target);
    if (root !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['target'], message: misspeltBrowserTimeZoneHoleRefusal(subject, root) });
    }
  };
}

/**
 * The scheme set of `onSuccess.navigate`, the post-success hop. The grammar is
 * `navigation-target.ts`'s, unscoped: unlike `target`, `navigate` has no other
 * meaning to protect — on both types that may declare it (`api`, `script`) it
 * is only ever a URL the runner navigates to after interpolation. A template
 * that opens with `${` keeps the predicate's own rule (judged at the hop, after
 * interpolation); an empty value is judged like any other and refused, since
 * the runner's shape guard (`readOnSuccessNavigation`) drops an empty
 * `navigate` and no hop happens.
 */
function refuseUnopenableOnSuccessNavigate(
  data: { navigate: string },
  ctx: z.core.$RefinementCtx,
): void {
  const refusal = navigationTargetRefusal(data.navigate, "An action's `onSuccess.navigate`");
  if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: ['navigate'], message: refusal });
}

/**
 * [#34273] One entry of an action's refusal catalogue (`ActionSchema.refusals`):
 * the sentence the user reads when the action's body throws the entry's code,
 * and the status the refusal is answered with. The same entry a hook's
 * catalogue holds (`HookRefusalSchema`), built by the one factory so the two
 * cannot drift; only its words name the action and its translation address.
 */
export const ActionRefusalSchema = declaredRefusalEntrySchema('action');

export type ActionRefusal = z.input<typeof ActionRefusalSchema>;

/**
 * [#34374 PR2] One declared text of an action (`ActionSchema.texts`): a
 * sentence the action's body writes into a record for people to read, picked
 * in the ORGANIZATION's language when the body asks for it
 * (`ctx.text(key, params)`), or, with `locale: 'caller'`, one it only shows,
 * in the caller's (#47157). The same entry a hook's texts hold
 * (`HookTextSchema`), built by the one factory so the two cannot drift; only
 * its words name the action and its translation address. With `params`, a
 * hole over an undeclared name is refused at parse; a hole holding logic, an
 * unknown formatter, an empty hole and a `currency` formatter with no code
 * are refused where the text is compiled (`@objectstack/lint`
 * `validate-hook-refusal-templates.ts`).
 */
export const ActionTextSchema = declaredTextEntrySchema('action');

export type ActionText = z.input<typeof ActionTextSchema>;

/**
 * [#34374 PR2] The object-level check on an action's `texts`, the twin of
 * `HookSchema`'s: `texts` nothing the action runs could ask for is refused at
 * `texts`, and a key the body's source asks for literally
 * (`ctx.text('key')` or `ctx.text?.('key')`) that `texts` does not declare is
 * refused at `body.source`, one issue each. A key that arrives any other way is the
 * run-time refusal's.
 */
function refuseUndeclaredLiteralActionTextKey(
  data: {
    type?: string;
    body?: { language?: string; source?: unknown };
    handler?: unknown;
    texts?: Record<string, unknown>;
  },
  ctx: z.core.$RefinementCtx,
): void {
  if (!data.texts) return;
  const type = data.type ?? 'script';
  // [#13718] A `handler` function is judged after the build bundled it into `body`.
  if (type === 'script' && typeof data.handler === 'function') return;
  if (type !== 'script' || data.body?.language !== 'js') {
    ctx.addIssue({ code: 'custom', path: ['texts'], message: actionTextsWithoutRunnableCode(type, data.body?.language) });
    return;
  }
  const source = data.body.source;
  if (typeof source !== 'string') return;
  const declared = Object.keys(data.texts);
  for (const key of hookTextKeysAskedIn(source)) {
    if (Object.prototype.hasOwnProperty.call(data.texts, key)) continue;
    ctx.addIssue({ code: 'custom', path: ['body', 'source'], message: undeclaredActionTextKeyAtSave(key, declared) });
  }
}

/**
 * [#34273] The object-level check on an action's `refusals`, the twin of
 * `HookSchema`'s: a catalogue nothing the action runs could answer is
 * refused at `refusals`, and a code (or a reason under a code that declares
 * `reasons`) the body's source throws literally that the catalogue does not
 * declare is refused at `body.source`, one issue each. A code that arrives any
 * other way is the run-time refusal's.
 */
function refuseUndeclaredLiteralActionRefusalCode(
  data: {
    type?: string;
    body?: { language?: string; source?: unknown };
    handler?: unknown;
    refusals?: Record<string, { reasons?: Record<string, unknown> } | undefined>;
  },
  ctx: z.core.$RefinementCtx,
): void {
  if (!data.refusals) return;
  const type = data.type ?? 'script';
  // [#13718] A `handler` function is judged after the build bundled it into `body`.
  if (type === 'script' && typeof data.handler === 'function') return;
  if (type !== 'script' || data.body?.language !== 'js') {
    ctx.addIssue({
      code: 'custom',
      path: ['refusals'],
      message: actionRefusalsWithoutSandboxedBody(type, data.body?.language),
    });
    return;
  }
  const source = data.body.source;
  if (typeof source !== 'string') return;
  const declared = Object.keys(data.refusals);
  for (const code of hookRefusalCodesThrownIn(source)) {
    if (Object.prototype.hasOwnProperty.call(data.refusals, code)) continue;
    ctx.addIssue({ code: 'custom', path: ['body', 'source'], message: undeclaredActionRefusalCodeAtSave(code, declared) });
  }
  for (const pair of hookRefusalReasonsThrownIn(source)) {
    const { code, reason } = pair;
    if (!Object.prototype.hasOwnProperty.call(data.refusals, code)) continue;
    // A single reason is read only under a code that declares `reasons`, a
    // listed one (#36877) under every code, as on a hook.
    const reasons = data.refusals[code]?.reasons;
    if (!isUndeclaredThrownReason(pair, reasons)) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['body', 'source'],
      message: undeclaredActionRefusalReasonAtSave(code, reason, Object.keys(reasons ?? {})),
    });
  }
}

/**
 * [#25653, ruling record 6384657105 letter A] App-authored automation does not
 * use elevation to write the four identity-assignment objects, and an action
 * body always runs as system (`buildActionExecutionContext`, runtime). The data
 * middleware refuses the write at run time (`flow-system-identity-write-refusal.ts`,
 * plugin-security); this refuses the `script` action whose sandboxed JS (L2)
 * `body` names one — a write method on `ctx.api.object('<object>')`, called on
 * the handle or on a name the body bound it to — at every door that parses an
 * action, one issue per object at `body.source`. An expression (L1) body
 * performs no IO, and reads of the four objects stay legal, as at run time.
 * `HookSchema` carries the same check for a `runAs: 'system'` hook, and
 * `JobSchema` for a job.
 */
function refuseIdentityAssignmentBodyWrite(
  data: { type?: string; body?: { language?: string; source?: unknown } },
  ctx: z.core.$RefinementCtx,
): void {
  if (data.type !== 'script' || data.body?.language !== 'js' || typeof data.body.source !== 'string') return;
  for (const object of identityAssignmentWritesNamedIn(data.body.source)) {
    ctx.addIssue({ code: 'custom', path: ['body', 'source'], message: identityAssignmentBodyWriteRefusal(object, 'action') });
  }
}

/**
 * [#13718] A `handler` function is the script of a `script` action. Beside a
 * `target` one of the two would never run; on another `type`, or on a
 * declarative `operation: 'update'`, nothing would run it at all.
 */
function refuseHandlerOffScriptRoute(
  data: { type?: string; operation?: string; target?: unknown; handler?: unknown },
  ctx: z.core.$RefinementCtx,
): void {
  if (data.handler === undefined) return;
  const refuse = (message: string): void => { ctx.addIssue({ code: 'custom', path: ['handler'], message }); };
  const type = data.type ?? 'script';
  if (type !== 'script') {
    refuse(`\`handler\` runs only for \`type: 'script'\`; a \`type: '${type}'\` action dispatches on \`target\`. `
      + "Use `type: 'script'`, or remove `handler`.");
    return;
  }
  if (data.operation === 'update') {
    refuse("`operation: 'update'` is performed by the platform from `patch`, so a `handler` beside it would never run. "
      + 'Keep one of the two.');
  }
  if (data.target !== undefined) {
    refuse('`target` names a function that is registered already, and `handler` is the function itself. Keep one of the two.');
  }
}

/**
 * [#31840] The refusal `preflight.read.url` raises when the same-origin rule
 * refuses it. A URL opening with a hole (`${ctx.origin}/…`, `${ctx.apiBase}/…`)
 * falls in the shared rule's `relative` class; it is named on its own here,
 * because the author wrote it on purpose and the fix is to drop the hole, not
 * to add a slash.
 */
function preflightReadUrlRefusal(input: unknown): string | undefined {
  if (typeof input === 'string' && input.startsWith('${')) {
    return '`preflight.read.url` of an action must open with `/`, and this value opens with a `${…}` '
      + 'hole, so what the browser fetches is decided by the hole\'s value, not by the declaration. The '
      + 'console reads the endpoint on this deployment\'s own origin with its own signed-in fetch, so no '
      + 'origin or API base is written: write the endpoint\'s path, such as '
      + '`/api/v1/cloud/packages/${ctx.recordId}/upgrade-plan`, and put holes after the leading `/`.';
  }
  return sameOriginApiPathRefusal(input, '`preflight.read.url` of an action');
}

/** The refusal a preflight's dotted answer path raises — `preflight.path` or a seed's `path`. */
function preflightResponsePathRefusal(subject: string): string {
  return subject + ' is a dotted path into the answer of the preflight read, such as '
    + '`verdict.findingSet`: segments of letters, digits, `_` or `-` joined by single dots — no '
    + 'brackets, no leading `$`, no slashes.';
}

/** Every `${…}` hole in a template, closed by the first `}` — the runner's token shape. */
const PREFLIGHT_HOLE_RE = /\$\{([^}]*)\}/g;

/**
 * The CLOSED hole set of `preflight.read.url`, over the runner's
 * `${SCOPE.PATH}` grammar (PATH is `[\w.]+` there): a declared param, the
 * record id, one field of the record. `null` = a hole outside the set.
 */
function preflightHoleParam(body: string): { param: string } | { ctx: true } | null {
  const param = /^param\.(\w+)$/.exec(body);
  if (param) return { param: param[1] };
  if (body === 'ctx.recordId' || /^ctx\.record\.\w+$/.test(body)) return { ctx: true };
  return null;
}

/** The request-body key a param is collected under: `name`, else `field`. */
function actionParamName(p: { name?: unknown; field?: unknown }): string | undefined {
  if (typeof p.name === 'string' && p.name.length > 0) return p.name;
  if (typeof p.field === 'string' && p.field.length > 0) return p.field;
  return undefined;
}

/**
 * The refusal of a `type: 'script'` action that declares both `onSuccess` and
 * `opensInNewTab: true` (#11519): one text, read by {@link ActionSchema} and by
 * {@link InlineActionSchema}, which picks both keys.
 */
const DOUBLED_POST_SUCCESS_NAVIGATION_REFUSAL = {
  message:
    "A `type: 'script'` action declaring BOTH `onSuccess` and `opensInNewTab: true` carries two "
    + 'post-success destinations for one success: `opensInNewTab` pre-opens a tab for the '
    + 'HANDLER-RETURNED `{ redirectUrl }`, while `onSuccess.navigate` declares the hop in '
    + 'metadata. A renderer can perform only one — under the interim precedence '
    + "the declared `onSuccess` wins and the handler's `redirectUrl` is silently ignored — so the "
    + 'doubled declaration is refused at authoring time. Keep `onSuccess` and drop '
    + '`opensInNewTab` (and stop returning `redirectUrl` from the handler), or keep '
    + '`opensInNewTab` + the handler redirect and drop `onSuccess`. There is no `precedence` '
    + 'field, by ruling: one destination, declared in one place.',
  path: ['onSuccess'],
};

/**
 * [#31840] The cross-key refusals of `preflight` — everything the key's own
 * shape cannot see, because it needs the action's `params` or `execution`:
 *
 * - no non-empty `params` (no param dialog opens, so the read is never sent —
 *   the rule `submitText` follows);
 * - beside `execution: 'aggregate'` (the grid's bulk dialog has no single row
 *   to read, and no console surface draws a preflight there);
 * - a hole outside the closed set, an unterminated `${`, or a `${param.NAME}`
 *   naming no declared param;
 * - a `seed.param` naming no declared param, a param seeded twice, a seeded
 *   param that declares `defaultValue`, `defaultFromRow` or `carryOver`, and a
 *   seeded param a hole reads (a cycle: the read would need its own answer).
 *
 * Each issue carries the path of the slot to fix. A refinement does not
 * project into the JSON Schema (`dropped-refinements.baseline.json`); the
 * URL's same-origin rule, which can, is the `read.url` regex.
 */
function refusePreflightContradictions(
  data: {
    preflight?: {
      read: { url: string };
      seed?: ReadonlyArray<{ param: string; path: string }>;
    };
    params?: unknown;
    execution?: string;
  },
  ctx: z.RefinementCtx,
): void {
  const preflight = data.preflight;
  if (!preflight) return;
  const params = Array.isArray(data.params)
    ? (data.params as ReadonlyArray<Record<string, unknown>>)
    : [];

  if (params.length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['preflight'],
      message: '`preflight` is read by the dialog an action opens to collect its `params`, and this '
        + 'action declares no `params`, so no such dialog opens and the read is never sent. Declare '
        + 'the `params` the dialog collects, or drop `preflight`.',
    });
  }
  if (data.execution === 'aggregate') {
    ctx.addIssue({
      code: 'custom',
      path: ['preflight'],
      message: '`preflight` is not accepted beside `execution: \'aggregate\'`: that action is dispatched '
        + 'once for a whole grid selection, and the bulk dialog that collects its params has no single '
        + 'record to read, so no console surface draws a preflight there. Drop `preflight`, or declare '
        + 'the action for a single record (`execution: \'perRecord\'`, or omit `execution`).',
    });
  }

  const declared = new Map<string, Record<string, unknown>>();
  for (const p of params) {
    const name = actionParamName(p);
    if (name !== undefined && !declared.has(name)) declared.set(name, p);
  }

  // Holes of the read. A URL the same-origin rule already refused carries its
  // own issue at `read.url`; judging its holes too would answer one mistake twice.
  const url = preflight.read.url;
  const holeParams = new Set<string>();
  const holes = SAME_ORIGIN_API_PATH_RE.test(url) ? [...url.matchAll(PREFLIGHT_HOLE_RE)] : [];
  for (const match of holes) {
    const body = match[1];
    const hole = preflightHoleParam(body);
    if (hole === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['preflight', 'read', 'url'],
        message: body.startsWith('result.')
          ? '`preflight.read.url` cannot read `${' + body + '}`: the preflight is sent BEFORE the action '
            + 'runs, so there is no result yet. Its holes are `${param.NAME}` (a declared param), '
            + '`${ctx.recordId}` and `${ctx.record.FIELD}`.'
          : '`preflight.read.url` holds the hole `${' + body + '}`, which is not one a preflight reads. Its '
            + 'holes are `${param.NAME}` (a declared param), `${ctx.recordId}` and `${ctx.record.FIELD}`, '
            + 'each value percent-encoded into the path. Write the path on this deployment\'s own origin; '
            + 'the console reads it with its own signed-in fetch.',
      });
      continue;
    }
    if ('param' in hole) {
      holeParams.add(hole.param);
      if (params.length > 0 && !declared.has(hole.param)) {
        ctx.addIssue({
          code: 'custom',
          path: ['preflight', 'read', 'url'],
          message: '`preflight.read.url` reads `${param.' + hole.param + '}`, and this action declares no '
            + 'param named `' + hole.param + '`, so the hole would read nothing. Name a param the dialog '
            + 'collects, or declare it in `params`.',
        });
      }
    }
  }
  if (SAME_ORIGIN_API_PATH_RE.test(url) && url.replace(PREFLIGHT_HOLE_RE, '').includes('${')) {
    ctx.addIssue({
      code: 'custom',
      path: ['preflight', 'read', 'url'],
      message: '`preflight.read.url` opens a `${` hole it never closes with `}`, so the console would send '
        + 'it as written. Close the hole, or percent-encode a literal `$` (`%24`).',
    });
  }

  // Seeds.
  const seeded = new Set<string>();
  (preflight.seed ?? []).forEach((entry, i) => {
    const path = ['preflight', 'seed', i, 'param'];
    const name = entry.param;
    if (params.length > 0 && !declared.has(name)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'A preflight seed writes into `' + name + '`, and this action declares no param of that '
          + 'name, so the answer would fill nothing. Name a param the dialog collects, or declare it in '
          + '`params`.',
      });
      return;
    }
    if (seeded.has(name)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'The param `' + name + '` is seeded twice by this preflight, so which answer value it '
          + 'submits would depend on the order the console applies them. Seed each param once.',
      });
      return;
    }
    seeded.add(name);
    const p = declared.get(name);
    if (p) {
      const conflicts = [
        p.defaultValue !== undefined ? '`defaultValue`' : undefined,
        p.defaultFromRow === true ? '`defaultFromRow`' : undefined,
        p.carryOver === true ? '`carryOver`' : undefined,
      ].filter((k): k is string => k !== undefined);
      if (conflicts.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path,
          message: 'The param `' + name + '` is seeded by this preflight and also declares '
            + conflicts.join(' and ') + ', so two sources would fill one value. A seeded param is the '
            + 'answer\'s to fill: drop ' + conflicts.join(' and ') + ' from the param, or drop the seed.',
        });
      }
    }
    if (holeParams.has(name)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'The param `' + name + '` is seeded by this preflight and read by a hole of its '
          + '`read.url`, so the read would need its own answer before it is sent. Seed a param the read '
          + 'does not read, or drop the hole.',
      });
    }
  });
}

/**
 * [#47671] What `visibleWhen` / `requiredWhen` of a param cannot stand beside,
 * judged over the whole list, which one param's own refinements do not see:
 *
 * - a second declaration of the same name: a condition reads a param by its
 *   name, and the submitted value has one declaration to be judged by;
 * - `visibleWhen` on a param a hole of `preflight.read.url` names: the read waits
 *   for that value, and the values it seeds can decide whether the param is
 *   asked for, so each would wait for the other.
 */
function refuseConditionalParamContradictions(
  data: { params?: unknown; preflight?: { read: { url: string } } },
  ctx: z.RefinementCtx,
): void {
  const params = Array.isArray(data.params) ? (data.params as ReadonlyArray<Record<string, unknown>>) : [];
  const conditionOf = (p: Record<string, unknown>) =>
    (p.visibleWhen !== undefined ? 'visibleWhen' : p.requiredWhen !== undefined ? 'requiredWhen' : undefined);
  if (!params.some((p) => conditionOf(p) !== undefined)) return;

  const declarations = new Map<string, number[]>();
  params.forEach((p, i) => {
    const name = actionParamName(p);
    if (name !== undefined) declarations.set(name, [...(declarations.get(name) ?? []), i]);
  });
  for (const [name, indexes] of declarations) {
    const at = indexes.length > 1 ? indexes.find((i) => conditionOf(params[i]!) !== undefined) : undefined;
    if (at === undefined) continue;
    const key = conditionOf(params[at]!)!;
    ctx.addIssue({
      code: 'custom',
      path: ['params', at, key],
      message: 'The param `' + name + '` is declared ' + indexes.length + ' times and one declaration has `' + key
        + '`. A condition reads a param by its name, and the value sent is judged by one declaration. Declare `'
        + name + '` once.',
    });
  }

  const url = data.preflight?.read.url;
  if (url === undefined || !SAME_ORIGIN_API_PATH_RE.test(url)) return;
  for (const match of url.matchAll(PREFLIGHT_HOLE_RE)) {
    const hole = preflightHoleParam(match[1]!);
    if (hole === null || !('param' in hole)) continue;
    const at = params.findIndex((p) => actionParamName(p) === hole.param && p.visibleWhen !== undefined);
    if (at < 0) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['params', at, 'visibleWhen'],
      message: '`preflight.read.url` reads `${param.' + hole.param + '}`, so the read waits for that value and the '
        + 'param has to be asked for. Drop its `visibleWhen`, or read another param.',
    });
  }
}

export const ActionSchema = lazySchema(() => actionObject().refine((data) => {
  // Require `target` for types that reference an external resource
  if (TARGET_REQUIRED_TYPES.has(data.type) && !data.target) {
    return false;
  }
  return true;
}, {
  message: "Action 'target' is required when type is 'url', 'flow', 'modal', 'api', or 'form'.",
  path: ['target'],
}).superRefine(refuseUnopenableUrlTarget("A `type: 'url'` action's `target`")).superRefine(
  refuseMisspeltBrowserTimeZoneHole("An action's `target`"),
).refine((data) => {
  // A `script` action must be *executable*: it needs either an inline `body`
  // (the runtime invokes it in the sandbox) or a `target` naming a registered
  // bundle function. With neither, AppPlugin registers no engine handler and
  // the action fails at runtime with `Action '<name>' on object '*' not found`
  // (the #2169 Mark Done bug) — a soft failure invisible to build & shape
  // tests. Reject it at author/compile time instead.
  //
  // `operation: 'update'` (#14092) rides this same route with NEITHER: the
  // platform performs the write from the declaration, so there is no handler
  // to bind — and the block below refuses a `body`/`target` beside it.
  if (data.type === 'script' && data.operation !== 'update' && !data.body && !data.target && !data.handler) {
    return false;
  }
  return true;
}, {
  message:
    "A 'script' action requires either an inline `body` (sandboxed L1/L2 handler) or a `target` (a registered bundle function name). "
    + 'In code it takes a `handler` too: a function that a file in `logic/` exports, with `capabilities` beside it.',
  path: ['body'],
}).refine((data) => {
  // The mirror image of the rule above: a `body` on a NON-script action never
  // runs. `type: 'modal' | 'url' | 'flow' | 'api' | 'form'` all dispatch on
  // `target` (the page to open, the URL, the flow, the endpoint), so the
  // renderer has no point at which it would invoke a body — the action opens
  // its target and the body is silently skipped.
  //
  // This is the same invisible-failure shape as #2169: it passes build, passes
  // shape tests, and only shows up as "the modal opened but nothing was
  // written" (#3530, where `type: 'modal'` + `params` + `body` was authored
  // expecting the body to run on submit). Reject it at author time and name the
  // fix — `type: 'script'` collects the same `params` and DOES run the body.
  if (data.type !== 'script' && data.body) {
    return false;
  }
  return true;
}, {
  message:
    "`body` only runs for `type: 'script'` — a non-script action dispatches on `target` and silently ignores its body. " +
    "To collect `params` and then run the body, use `type: 'script'`; to open a page/modal, drop the `body` and keep `type: 'modal'` with `target` naming the page.",
  path: ['body'],
}).refine((data) => {
  // ADR-0011: an exposed action must carry an LLM-facing description.
  if (data.ai?.exposed === true && !data.ai.description) {
    return false;
  }
  return true;
}, {
  message: 'ai.description is required (≥40 chars) when ai.exposed is true.',
  path: ['ai', 'description'],
}).refine((data) => {
  // ADR-0011: paramHints keys must reference a declared param (or the
  // auto-injected `recordId`), so a typo can't silently no-op.
  const hints = data.ai?.paramHints;
  if (!hints) return true;
  const known = new Set<string>(['recordId']);
  for (const p of data.params ?? []) {
    const key = p.name ?? p.field;
    if (key) known.add(key);
  }
  return Object.keys(hints).every((k) => known.has(k));
}, {
  message: 'ai.paramHints keys must match a declared param name (or "recordId").',
  path: ['ai', 'paramHints'],
}).refine((data) => {
  // #7428 — the structural half of #7278/#7309. `confirmText` beside a
  // non-empty `params` opens TWO sequential dialogs for ONE decision: the
  // console action runner awaits the confirm, THEN the param prompt
  // (objectui `packages/core/src/actions/ActionRunner.ts`), so the first
  // dialog already reads as "the action ran" while nothing has been sent.
  //
  // The two migrations repaired the 16 sites that shipped this (#7592 for
  // plugin-approvals, #7827 for the 14 in platform-objects); neither stops
  // the next one being written, which is what this refusal is for. Refuse
  // rather than warn: the in-repo census is 0, so nothing legal breaks, and
  // a warning that fires on every build of an untouched project is a check
  // nobody reads.
  //
  // **Scoped by SCHEMA BOUNDARY, deliberately — not by a param-optionality
  // heuristic.** The pair is CORRECT on a view's `bulkActionDefs`, where
  // `BulkActionDefSchema`'s own contract renders it as ONE dialog: params are
  // "inputs collected once before the run", `confirmText` sits "above the
  // affected-record summary", and a `required` param "blocks the Confirm
  // button until a value is present" — a param cannot block a button in a
  // dialog that has not opened. That schema is a separate `strictObject` with
  // its own refinements, so this refusal is structurally incapable of
  // reaching it; `action-confirm-params-guard.test.ts` pins that both ways.
  //
  // {@link InlineActionSchema} `.pick()`s from the field factory rather than
  // deriving from this chain, so it carries the same refusal on its own chain
  // (#29383, ruling record 6595808462 letter A): an inline action is drawn by
  // the same runner, so the pair opens the same two dialogs there, and its
  // pick carries `description`, so the remedy has a slot on that door too.
  // The page `action:button` row (`ActionButtonPropsSchema`, `component.zod.ts`)
  // is the third door (#29844, ruling record 6597621758 letter A): it forwards
  // its `confirmText` and an array `params` to the same runner. All three read
  // the predicate and the refusal from `./action-confirm-beside-params.ts`.
  return !declaresConfirmBesideParams(data);
}, CONFIRM_BESIDE_PARAMS_REFUSAL).refine((data) => {
  // [#27944] The mirror of the rule above, for the param dialog's button copy.
  // The console's action runner opens the param dialog only for a non-empty
  // `params` array (objectui `ActionRunner.execute`), so `submitText` on any
  // other action parses clean and is never drawn — the ADR-0078 shape. Scoped
  // by schema boundary like the rule above: `InlineActionSchema` does not pick
  // the key at all.
  if (data.submitText != null && !(Array.isArray(data.params) && data.params.length > 0)) {
    return false;
  }
  return true;
}, {
  message:
    '`submitText` labels the submit button of the dialog an action opens to collect its `params`, '
    + 'and this action declares no `params`, so it opens no such dialog and the label would never '
    + 'show. Declare the `params` the dialog collects, or drop `submitText`. A param-less action '
    + 'that asks first opens a confirm dialog instead, whose message is `confirmText`.',
  path: ['submitText'],
}).refine((data) => {
  // [#28519] The same rule for the dismiss button, whose host is either
  // dialog: the console's action runner opens the confirm dialog only for a
  // declared `confirmText` and the param dialog only for a non-empty `params`
  // array (objectui `ActionRunner.execute`), so `cancelText` on an action with
  // neither parses clean and is never drawn — the ADR-0078 shape. Scoped by
  // schema boundary like the two rules above: `InlineActionSchema` does not
  // pick the key at all.
  if (
    data.cancelText != null
    && data.confirmText == null
    && !(Array.isArray(data.params) && data.params.length > 0)
  ) {
    return false;
  }
  return true;
}, {
  message:
    '`cancelText` labels the dismiss button of the dialog an action opens before it runs: the '
    + 'confirm dialog of an action that declares `confirmText`, or the param dialog of one that '
    + 'declares `params`. This action declares neither, so it opens no dialog and the label would '
    + 'never show. Declare the `confirmText` question or the `params` the dialog collects, or drop '
    + '`cancelText`.',
  path: ['cancelText'],
}).refine((data) => {
  // [#39182] The same rule for the notices the dialog draws, whose host is
  // either dialog, as `cancelText`'s is. The predicate and the refusal live
  // beside the notice schema (`action-notices.ts`). Scoped by schema
  // boundary like the rules above: `InlineActionSchema` does not pick the key.
  return !declaresNoticesWithoutDialog(data);
}, NOTICES_WITHOUT_DIALOG_REFUSAL).superRefine((data, ctx) => {
  // #9566/#9474 — `onSuccess` is scoped to the action types whose success
  // carries a result for `${result.*}` to read: `api` (the `target` call's
  // response body), `script` (the handler's return value) and `flow` (the
  // completed run's answer, its `output` the flow's `isOutput` variables; a
  // run that pauses or ends refused is a hand-off and gets no hop). The
  // console's action runner performs the hop after EVERY executor that
  // succeeds, so on `url` / `modal` / `form` the key is read, not dead: it
  // navigates a second time, or follows a result the contract does not
  // declare. The set and the refusal text live in
  // `action-on-success-executor.ts`, which the page action rows
  // (`component.zod.ts`) read too, so an action and a row give one verdict in
  // one wording. `type` is the closed `ActionType` enum with a `script`
  // default, so the reach is exactly the three.
  if (data.onSuccess && !ON_SUCCESS_EXECUTORS.has(data.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['onSuccess'],
      message: onSuccessBesideExecutorRefusal(`A \`type: '${data.type}'\` action's \`onSuccess\``, data.type, 'type'),
    });
  }
}).refine((data) => {
  // #11519 (maintainer ruling 2026-08-24) — refuse the DOUBLED post-success
  // navigation channel where the schema can see it. Two channels can name a
  // destination for one `type: 'script'` action: the declared `onSuccess`
  // block, and the handler-returned `{ redirectUrl }`. The handler's return
  // value is runtime-only in general (`target` names an opaque registry
  // entry; `HookBodySchema` declares no return contract) — but
  // `opensInNewTab: true` IS a schema-visible declaration of the
  // handler-redirect channel: its whole contract is "pre-open a tab, then
  // drive it to the handler's returned `redirectUrl`". Declaring it beside
  // `onSuccess` states two destinations for one success; a renderer can only
  // perform one, so the other declaration is silently dead — the
  // declared-≠-enforced shape this file rejects at author time (#4352 /
  // ADR-0078). The runtime-only remainder (no marker, handler returns
  // `redirectUrl` anyway) is diagnosed loudly at the dispatch seam instead
  // (`@objectstack/runtime` `doubledPostSuccessNavigationWarning`).
  //
  // Scoped to `type: 'script'` — the ruled sentence. `opensInNewTab: false`
  // is not the marker (it declares the channel is NOT in use). The corpus was
  // measured at zero doubled producers (#11519), so nothing legal breaks.
  //
  // Internal anchor for the "interim precedence" the message names: objectui#5933
  // is where the renderer-side precedence was ruled. It lives here rather than in
  // the message, which is printed to a customer who has neither repo's tracker.
  if (data.type === 'script' && data.onSuccess && data.opensInNewTab === true) {
    return false;
  }
  return true;
}, DOUBLED_POST_SUCCESS_NAVIGATION_REFUSAL).refine((data) => {
  // #11842 — enforce the documented co-constraint on `newTabUrl`. The field's
  // own doc has always said "Only valid together with `opensInNewTab`", and
  // every renderer read point agrees: objectui's pre-opened-tab wrapper
  // (`consoleServerAction.ts`) reads `newTabUrl` only behind
  // `action.opensInNewTab && newTabUrl`, and no other path reads the key at
  // all. So a lone `newTabUrl` parsed clean and did nothing — the
  // declared-≠-enforced shape this file rejects at author time (#4352 /
  // ADR-0078), arriving through a documented co-constraint rather than a
  // missing key.
  //
  // `opensInNewTab: false` is refused too, deliberately: unlike the #11519
  // rule above (where `false` declares the handler-redirect channel out of
  // use and the pair carries ONE destination), `newTabUrl` has no meaning
  // OUTSIDE the pre-opened-tab flow — a declared-off channel makes the key
  // exactly as dead as an undeclared one. The corpus was measured at zero
  // lone producers (this repo's examples/platform metadata, objectui
  // fixtures, and the cloud SSO producers all declare the pair), so nothing
  // legal breaks.
  if (data.newTabUrl !== undefined && data.opensInNewTab !== true) {
    return false;
  }
  return true;
}, {
  message:
    '`newTabUrl` is the zero-roundtrip target of the pre-opened-tab flow and is only valid '
    + 'together with `opensInNewTab: true` — the renderer pre-opens the tab synchronously on '
    + 'click and only THAT flow ever navigates to `newTabUrl`; no render path reads the key '
    + 'otherwise, so without the flag it would parse clean and never run (ADR-0078). If a '
    + 'pre-opened tab is intended, add `opensInNewTab: true`; otherwise drop `newTabUrl` '
    + '(behavior is unchanged — the lone key was never read). For a STATIC url action, new-tab '
    + 'behavior is `openIn: "new-tab"`, not this pair.',
  path: ['newTabUrl'],
}).refine((data) => {
  // `undoable` is fulfilled by TWO runtimes, not one, and only on two shapes:
  // `operation: 'update'`, where the framework runtime snapshots the merged
  // write bag (contract point 5 on that key), and `type: 'api'`, where the
  // pinned console snapshots — its readers gate the undo envelope on
  // `action.undoable` alone and never read `action.operation`, and they are
  // the whole recorded evidence for this key's `live` liveness verdict.
  // Every other combination — `script` / `url` and the dormant `flow` /
  // `modal` / `form` without `operation: 'update'` — has no reader at all:
  // the flag parses clean and no Undo ever appears, the declared-but-inert
  // shape this file rejects at author time (ADR-0078).
  //
  // A BLANKET requirement of `operation: 'update'` is deliberately NOT the
  // rule: it would refuse the published `ReassignLeadAction` example
  // (`type: 'api'` + `undoable`, no `operation`) at import time and every
  // console api action with undo. Writing "`type: 'api'` is fulfilled by the
  // console" into the contract is the point — the spec is the contract for
  // every runtime including the console, and a closed table of fulfillable
  // combinations is what the declared-is-delivered rule asks for.
  //
  // `type` has already been defaulted to `'script'` by the time a refinement
  // sees the object (the #13897 asymmetry), so the default route needs no
  // `undefined` arm here. The rule lives on `ActionSchema`'s chain alone, as
  // the #7428 refusal beside it does — an inline action is not a registered
  // action and has no console reader to speak for.
  if (data.undoable === true && data.operation !== 'update' && data.type !== 'api') {
    return false;
  }
  return true;
}, {
  message:
    '`undoable: true` has no runtime that can fulfil it on this action. An Undo is captured on '
    + "exactly two shapes: `operation: 'update'`, where the framework runtime snapshots the prior "
    + "value of every field the write bag touches, and `type: 'api'`, which the console snapshots. "
    + 'On any other action the flag parses clean and no Undo ever appears. Add '
    + "`operation: 'update'` with a `patch` for a declarative single-record write, or make this a "
    + "`type: 'api'` action calling an endpoint of your own — otherwise drop `undoable`.",
  path: ['undoable'],
}).superRefine(refuseDeclarativeUpdateContradictions(ACTION_DECLARATIVE_UPDATE))
  .superRefine(refuseInertOutcomeMessages)
  .superRefine(refuseStrayOutcomeSeverity)
  .superRefine(refuseIdentityAssignmentBodyWrite)
  .superRefine(refuseUndeclaredLiteralActionRefusalCode)
  .superRefine(refuseUndeclaredLiteralActionTextKey)
  .superRefine(refusePreflightContradictions)
  .superRefine(refuseConditionalParamContradictions)
  // [#13718] The function form of the script: what may stand beside it.
  .superRefine(refuseHandlerFunctionContradictions('action'))
  .superRefine(refuseHandlerOffScriptRoute)
  // Grade gate first, feature gate last: `requiresFeature` composes onto
  // whatever `visible` it finds, so this order keeps `features.*` the final
  // term — the convention the platform-objects feature-gate guard reads. One
  // transform, not two: a second pipe stage would move every refinement this
  // chain carries one level deeper in the emitted schema graph.
  .transform((data, ctx) => lowerRequiresFeature(lowerRequiresMembershipReach(data, ctx), ctx)));

export type Action = z.input<typeof ActionSchema>;
/** Post-parse shape of {@link Action} — defaults applied, transforms run (ADR-0122). */
export type ActionParsed = z.infer<typeof ActionSchema>;
export type ActionParam = z.input<typeof ActionParamSchema>;
/** Post-parse shape of {@link ActionParam} — defaults applied, transforms run (ADR-0122). */
export type ActionParamParsed = z.infer<typeof ActionParamSchema>;

/**
 * Legacy spellings an inline action may carry, folded to canonical on parse.
 *
 * `navigation` is a `type` no spec enum ever declared, and `to` a `target` no
 * spec schema ever declared — yet both are what cloud's tenant pages actually
 * write on an `element:button` (`{ type: 'navigation', to: PRICING_ROUTE }`,
 * five sites across the billing and pricing funnel). They reached a real
 * dispatcher: objectui's `ActionRunner` has a `navigation` case reading
 * `nav.to ?? nav.target`.
 *
 * `url` + `target` is the canonical pair, and it is also the *better* one — the
 * runner's `url` path adds `${param.X}` / `${ctx.X}` interpolation, `apiBase`
 * promotion for `/api/…` paths, and popup-blocker-safe `openIn` handling, none
 * of which the `navigation` path has. So this is a bridge with an end state, not
 * a second vocabulary: authored `navigation`/`to` keep validating, parse output
 * is always `url`/`target`, and the aliases get a `retiredKey` tombstone once
 * the producers are migrated.
 *
 * Exported so a producer can normalize before writing, rather than inventing its
 * own fold. objectstack-ai/objectui#2997.
 */
export function normalizeInlineAction(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const v = value as Record<string, unknown>;
  const needsType = v.type === 'navigation';
  const needsTarget = v.target === undefined && typeof v.to === 'string';
  if (!needsType && !needsTarget && !('to' in v)) return value;
  const out: Record<string, unknown> = { ...v };
  if (needsType) out.type = 'url';
  if (needsTarget) out.target = v.to;
  delete out.to;
  return out;
}

/**
 * An action declared **inline** on a UI surface, rather than registered by name.
 *
 * The execution half of {@link ActionSchema} — `.pick()`ed from the same field
 * definitions, so the `describe()` text, the operator vocabulary and the
 * `target`-required rule are shared rather than restated — minus everything that
 * only means something for a *registered* action: `objectName`, `locations`,
 * `order`, `ai` exposure, `requiredPermissions`, `visible`/`disabled`
 * predicates, `resultDialog`.
 *
 * `name` and `label` are optional here, which is the substantive difference.
 * `ActionSchema` requires both because a registry entry needs an identity and a
 * menu label; an inline action has neither — the host supplies the label (an
 * `element:button` has its own `label` prop, and requiring `action.label` too
 * would mean writing it twice).
 *
 * Scoped deliberately to what a host actually honours. `element:button`'s
 * renderer forwards exactly these fields to the `ActionRunner`; `icon` and
 * `variant` are excluded because the button has its own, and `body` because a
 * page button running an inline sandboxed script is a separate decision. Widen
 * this when a renderer widens, not before — a declared field no renderer reads
 * is the failure this schema exists to stop.
 *
 * **`bodyExtra` is the one field picked AHEAD of its renderer, knowingly**
 * (#5777, maintainer ruling 2026-08-06). It is the only authorized way for an
 * inline `type:'api'` action to carry a static request payload: `params` is the
 * parameter DEFINITION array and the ruling refused a same-name union, so
 * without this pick the inline shape has no payload key at all — the cost the
 * issue's option C names. The pick is therefore what makes the ruled direction
 * A reachable from a page, and it is deliberately taken before objectui's half.
 *
 * That window has since closed: the `element:button` renderer's explicit
 * forward list (`ui/packages/components/src/renderers/basic/elements.tsx`) now
 * carries `bodyExtra` to the runner, and the console `apiHandler` below it reads
 * the key. Direction of such a window: spec accepts ahead of the renderer, never
 * the reverse.
 *
 * **`onSuccess` is picked with its renderer** (objectstack#40210). The
 * `element:button` forward list hands it to the `ActionRunner`, which performs
 * the hop for an inline action exactly as for a registered one
 * (`navigateOnSuccess`): after an `api` call answers, `navigate` interpolates
 * `${result.*}` from the response, so a page button that creates a record can
 * land on it. The executor scope and the doubled-channel refusal are
 * ActionSchema's own, with the same text.
 *
 * **`description` is picked because the renderer already forwards it.** The
 * same forward list hands `action.description` to the runner, and the console's
 * param-collection handler (`ui/packages/app-shell/src/hooks/useConsoleActionRuntime.tsx`)
 * draws it as the line under the param dialog's title — the handler that draws
 * a registered action's `description`, bundle lookup by the action's `name`
 * first, the authored text as the fallback. Without the pick an inline action
 * could not say what it does, and the dialog showed its generic line instead.
 *
 * One window remains, stated rather than hidden: the inline copy localizer
 * (`ui/packages/react/src/hooks/useActionTextLocalizer.ts`) collapses to the
 * user's language only the keys its `DECLARED_COPY_KEYS` lists — `confirmText`,
 * `successMessage`, `errorMessage` — and `description` is not one of them. So
 * until the renderer half lands, an inline locale map (`{ en, "zh-CN" }`) on
 * `description` reaches the dialog unresolved. Same direction as above: spec
 * accepts ahead of the renderer, never the reverse.
 */
export const InlineActionSchema = lazySchema(() => z.preprocess(
  normalizeInlineAction,
  actionObject().pick({
    type: true,
    name: true,
    label: true,
    target: true,
    openIn: true,
    method: true,
    params: true,
    bodyExtra: true,
    // objectstack-ai/cloud#3281 (ruling A): the param dialog's explanatory
    // line. The localizer half that resolves its locale map is #29249.
    description: true,
    confirmText: true,
    successMessage: true,
    errorMessage: true,
    refreshAfter: true,
    opensInNewTab: true,
    // objectstack#40210: the post-success hop. `element:button` forwards it
    // and the runner performs it (see the docblock above).
    onSuccess: true,
  }).partial({
    name: true,
    label: true,
  }).refine((data) => {
    // The same rule ActionSchema's first refinement applies, for the same
    // reason: a `url`/`flow`/`modal`/`api`/`form` action with no `target` has
    // nothing to dispatch to and fails silently at click time.
    if (TARGET_REQUIRED_TYPES.has(data.type) && !data.target) return false;
    return true;
  }, {
    message: "Inline action 'target' is required when type is 'url', 'flow', 'modal', 'api', or 'form' (`to` is accepted as a legacy spelling).",
    path: ['target'],
  }).refine(
    // ActionSchema's `confirmText` + non-empty `params` refusal, the same
    // predicate and the same message (#29383, ruling record 6595808462 letter
    // A): the `element:button` renderer runs an inline action through the
    // registered action's runner, so the pair opens the same two dialogs.
    (data) => !declaresConfirmBesideParams(data),
    CONFIRM_BESIDE_PARAMS_REFUSAL,
  ).superRefine((data, ctx) => {
    // ActionSchema's `onSuccess` executor scope (#9566/#9474), the same set
    // and the same text: the hop follows a result only `api`, `script` and a
    // completed `flow` carry.
    if (data.onSuccess && !ON_SUCCESS_EXECUTORS.has(data.type)) {
      ctx.addIssue({
        code: 'custom',
        path: ['onSuccess'],
        message: onSuccessBesideExecutorRefusal(`An inline \`type: '${data.type}'\` action's \`onSuccess\``, data.type, 'type'),
      });
    }
  }).refine(
    // ActionSchema's doubled post-success channel refusal (#11519), the same
    // predicate and the same text: the inline shape picks `opensInNewTab` too.
    (data) => !(data.type === 'script' && data.onSuccess && data.opensInNewTab === true),
    DOUBLED_POST_SUCCESS_NAVIGATION_REFUSAL,
  ).superRefine(refuseUnopenableUrlTarget(
    "An inline `type: 'url'` action's `target` (or its legacy spelling `to`)",
  )).superRefine(refuseMisspeltBrowserTimeZoneHole("An inline action's `target`"))
    .superRefine((data, ctx) => {
      // [#40212 L2 S3] `checkAsCaller` governs the server's read of a REGISTERED
      // action's declared params; an inline action's own param list never reaches
      // that door (the runner posts a registered action by name, or an `api` call
      // to its target), so the key would parse here and change nothing.
      (Array.isArray(data.params) ? data.params : []).forEach((p, i) => {
        if (p && (p as { checkAsCaller?: unknown }).checkAsCaller !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['params', i, 'checkAsCaller'],
            message: INLINE_CHECK_AS_CALLER_REFUSAL,
          });
        }
      });
    }).superRefine(refuseConditionalParamContradictions),
));

/** [#40212 L2 S3] The refusal of `checkAsCaller` on an inline action's param. */
const INLINE_CHECK_AS_CALLER_REFUSAL =
  'An inline action\'s param cannot declare "checkAsCaller": the key governs the server\'s caller-scope read of a '
  + 'REGISTERED action\'s declared params, and an inline action\'s own param list never reaches that door. Drop the key, '
  + 'or register the action and declare it there.';

/**
 * An inline action as an author writes it: the INPUT type of the object {@link InlineActionSchema}
 * hands its body to, read off the pipe's `out` member.
 *
 * [#19920] Deliberately NOT `z.input<typeof InlineActionSchema>`. That schema is a `z.preprocess`,
 * whose input type is the preprocess function's parameter — `unknown` for
 * {@link normalizeInlineAction} — so this name used to type-check any value at all. The pipe's
 * `out` member is the `.pick()`ed object itself, so the type now carries the shape its fields
 * declare. `inline-action-type.test.ts` pins both halves.
 *
 * A static type, not the door's verdict, in both directions: the door accepts bodies this type
 * refuses (the legacy `type: 'navigation'` and `to` spellings, which the preprocess folds onto
 * `url` / `target`, are canonical-only here on purpose), and refuses bodies it admits (the
 * `target`-required refinement is not a type). `InlineActionSchema` remains the only judge.
 */
export type InlineAction = z.input<(typeof InlineActionSchema)['out']>;
/** Post-parse shape of {@link InlineAction} — defaults applied, transforms run (ADR-0122). */
export type InlineActionParsed = z.infer<typeof InlineActionSchema>;

/**
 * Action Factory Helper
 */
export const Action = {
  create: (config: z.input<typeof ActionSchema>): Action => ActionSchema.parse(config),
} as const;

/**
 * Type-safe factory for a global or object action. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: Action` literal.
 */
export function defineAction(config: z.input<typeof ActionSchema>): ActionParsed {
  return ActionSchema.parse(config);
}
