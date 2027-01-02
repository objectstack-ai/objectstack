/**
 * ActionParamDialog — Collects user input for action parameters before execution.
 *
 * Renders each `ActionParamDef` through the SAME field-widget renderer the
 * object form uses (`@object-ui/fields` — `fieldWidgetMap` via
 * `getLazyFieldWidget`), so a declared action param of any form-supported
 * field type (`select`, `lookup`, `file`, `image`, `richtext`, `color`,
 * `date`, …) renders its real widget instead of collapsing to a text input
 * (ADR-0059). The param → field translation lives in the pure
 * `paramToField()` adapter; widgets stay lazy behind `<Suspense>` so opening
 * a dialog only loads the widgets its params actually use.
 *
 * Ambient context is relied on, not threaded: `UploadProvider` (file/image
 * uploads) and `SchemaRendererContext` (dataSource for lookup/user pickers)
 * come from the host view, exactly as the previous `LookupField` reuse did.
 *
 * One thing is threaded rather than ambient, and deliberately so: the live
 * record a dependent widget scopes itself by. The dialog is a small form, so
 * its own in-progress `values` are that record — for WHICH widgets receive it
 * and on which of the two independent grounds, see
 * `paramNeedsDependentValues()` below (objectui#3765 for the option widgets,
 * objectui#8672 ruling A for the reference-bearing pickers).
 *
 * Returns collected param values or null on cancel.
 *
 * ## A long `params` list still reaches Confirm (objectui#12080)
 *
 * The dialog takes the bound `FlowRunner`'s screen dialog has: at most `90vh`
 * tall, the param list in the ONE scrolling region, the header above it and
 * the footer below it. The upstream `DialogContent` has no height bound, so a
 * list taller than the window used to overflow both edges of a fixed,
 * scroll-locked overlay — its first required params above the top, Confirm
 * below the bottom, and nothing a mouse wheel could move. A list of more than
 * {@link NARROW_PARAM_MAX_COUNT} params also widens to two columns from `sm`
 * up; a shorter one keeps the default width and its single column.
 *
 * ## A refused run keeps what the user typed (objectui#13161)
 *
 * When the host hands the dialog the runner's `run` (`ParamDialogState.run`),
 * Confirm runs the action from inside the dialog instead of closing first:
 * the dialog stays open and busy until the run has an outcome. A successful
 * run closes it, then the runner toasts as before. A refused run leaves it
 * open with every value as typed and the refusal shown above the buttons, so
 * the user can fix the input and confirm again, or cancel. The refusal is the
 * run's own `error`, shown as it came. Without `run` the dialog closes on
 * Confirm, as it always did.
 *
 * ## A new user scope keeps what the user typed (objectstack#43014)
 *
 * A param's `visible` is judged against the user scope, which becomes a new
 * object whenever the user's positions, permissions or features are read
 * again. While the dialog stays open, a new scope changes only the params
 * whose visibility it changes: one it reveals starts from its default, one it
 * hides loses its value, mark and pending upload, so it is not submitted and
 * starts from its default if it is shown again. Every other value, mark and
 * refusal, and a run in flight, stays. A new opening starts from the defaults.
 *
 * ## A param asked for by what was entered in another (objectstack#47671)
 *
 * A param's `visibleWhen` / `requiredWhen` read what is entered in the dialog,
 * so each change may ask for another param or stop asking for one
 * ({@link askedActionParams}). Unlike a param its `visible` hides, one that is
 * no longer asked for keeps its value while the dialog is open, and choosing
 * back shows it as it was typed. It is not submitted: the server, which judges
 * the same conditions, refuses a value for it. A `requiredWhen` that cannot be
 * evaluated draws no mark and is refused by the server, as on the object form.
 *
 * ## A refusal naming a required param marks it (objectstack#28289)
 *
 * A refused run whose `ActionResult.fieldErrors` holds a `required` entry for
 * a param this dialog draws marks that param the way the dialog's own
 * required check does: the translated `actionDialog.requiredError` sentence
 * with the param's label, so the user reads it in their language, not the
 * server's English. Create User left without an email answers that way. When
 * every entry is marked, the refusal box is not drawn, since it would only
 * repeat the marks in English; any entry the dialog cannot mark (another
 * code, a param it does not draw) keeps the box, with the server's text.
 *
 * ## A host-composed companion above the params (objectstack#30205)
 *
 * `ParamDialogState.companion` draws a panel at the top of the scrolling
 * region. The host picks it from the platform action being run
 * (`resolveParamDialogCompanion` in `actionDialogCompanion.ts`); no authored
 * key selects it. Today the one companion is the ban dialog's account of the
 * user's open work and its optional hand-over (`UserAssignedWorkPanel`). The
 * companion never gates Confirm: Confirm runs the action whatever the panel
 * is doing. On an AI service account's row (`agentRow`) the dialog's
 * description is the account's too, in place of the action's own.
 *
 * ## A declared server read before submit (objectstack#31808)
 *
 * An action declaring `preflight` (spec `ActionSchema.preflight`) gets the
 * declared companion in the same slot: one same-origin `GET` whose answer is
 * drawn above the params ({@link PreflightPanel}, each field through the
 * result dialog's own format renderer) and whose `seed` entries fill params
 * the user does not type. The runtime contract, kept here:
 *
 * - The read is sent once every `${param.NAME}` hole has a value, and again
 *   whenever a param a hole reads changes. Its URL is filled by the runner
 *   (`interpolateRead`), so it reads the scope the action's own target reads.
 *   A hole the runner cannot fill sends nothing and draws why.
 * - Every change of URL clears the seeded values, and a seed is applied only
 *   from the answer to the CURRENT URL: an answer that arrives after the URL
 *   moved on is dropped ({@link ActionParamDialog}'s stale-answer guard), so
 *   what is submitted is what was shown.
 * - The stored block is re-judged with the spec's schema before anything is
 *   sent (`judgeActionPreflight`), and the filled URL with the action door's
 *   same-origin predicate (`isSameOriginApiTarget`).
 * - A seeded param is drawn read-only, as a carried-over value is, and
 *   submitted verbatim. A refused or failed read leaves it empty, so its
 *   `required` mark is what holds Confirm. The preflight is UX, not
 *   authorization: the action's endpoint still judges what it receives.
 * - An OPTIONAL seeded param is drawn only while it has a value: an answer
 *   that seeds nothing asks nothing of the user, and an empty read-only row
 *   reads as something missing (objectstack#44049). What is submitted does
 *   not change.
 * - A param's `visible` reads the answer as `preflight`: what `path` selected,
 *   null until the current URL answers and when the read fails. A param a hole
 *   of the URL reads is judged without it, so the answer can never clear the
 *   URL it answers (objectstack#44049).
 * - A refused read draws the refusal's producer-marked `userMessage` when the
 *   answer carries one, in place of the panel's own sentence and the
 *   technical reason (objectstack#44049).
 */

import { Suspense, useState, useEffect, useId, useMemo, useContext, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DIALOG_VIEWPORT_GUTTER,
  Button,
  Label,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  cn,
} from '@object-ui/components';
import { ChevronDown, Loader2, Lock } from 'lucide-react';
import { useLocalization, useObjectTranslation, pickLocalized } from '@object-ui/i18n';
import { RefusalMessage } from '../components/RefusalMessage.js';
import { actionRefusalText } from './actionRefusalText.js';
import { missingPlacementUnitParam, useDelegablePlacement } from './actionParamPlacement.js';
import type { ActionDialogNotices, ActionParamDef, ActionResult, ParamCollectionHandler } from '@object-ui/core';
import {
  evalRowPredicate,
  hasDeclaredPredicate,
  judgeActionParamConditions,
  // The shared allow-table of widgets that are fed the dialog's own values as
  // their record — one definition for this dialog, the object form and the bulk
  // dialog (objectui#4770). Its TSDoc carries the rationale that used to be
  // repeated in each of the three copies.
  CASCADE_OPTION_WIDGET_TYPES,
  // The shared reference-bearing family — the SECOND reason a widget in this
  // dialog needs the live record, and a different one (objectui#8672, ruling A).
  // See `paramNeedsDependentValues` below; ⛔ never copied into a local literal
  // and never merged into the set above.
  EXPANDABLE_FIELD_TYPES,
  withObjectUnitCode,
  dialogParamDefault,
} from '@object-ui/core';
import {
  usePredicateScope,
  // The page element's same-origin read (objectui#13323), reused for the
  // preflight: one request path, one JSON-answer contract, one dotted-path
  // selector (objectstack#31808).
  readElementApi,
  selectElementApiPath,
  SchemaRendererContext,
  declaredUserMessage,
  type ApiFetch,
} from '@object-ui/react';
import {
  amountRefusals,
  getCellRenderer,
  getLazyFieldWidget,
  fileIdOf,
  buildValidationRules,
  isMaskedFieldType,
  resolveCellRendererType,
  resolveParamWidgetType,
} from '@object-ui/fields';
import type { FieldMetadata } from '@object-ui/types';
import { normalizeUrlFieldValue } from '@objectstack/spec/browser-safe';
import { useInitialFieldFocus } from '@object-ui/plugin-form/core';
import { paramToField, paramDegradesWithoutTarget } from '../utils/paramToField.js';
import { useActionDialogReturnFocus } from './actionDialogReturnFocus.js';
import { ActionDialogNoticeList } from './ActionDialogNotices.js';
import type { DeclaredPreflight, ParamDialogCompanion } from './actionDialogCompanion.js';
import { UserAssignedWorkPanel } from './UserAssignedWorkPanel.js';
import { ResultField } from './ActionResultDialog.js';
import { AnswerRecordLinks } from './AnswerRecordLinks.js';
import { isSameOriginApiTarget } from '../utils/apiActionDoor.js';

export interface ParamDialogState {
  open: boolean;
  params: ActionParamDef[];
  /** Dialog title — defaults to the generic "Action parameters" label when
   *  absent. Callers pass the action's own label (e.g. "Create environment")
   *  so the dialog reads as the task, not a generic param prompt. */
  title?: string;
  description?: string;
  /**
   * Label of the submit button — the action's declared `submitText`, already
   * resolved by the caller (the translation bundle's
   * `_actions.<action>.submitText` first, then the authored text collapsed to
   * the active language). Absent, the button says the generic "Confirm"; while
   * a file is uploading it says "Uploading…" either way.
   */
  submitText?: string;
  /**
   * Label of the dismiss button — the action's declared `cancelText`, already
   * resolved by the caller the way `submitText` is (the translation bundle's
   * `_actions.<action>.cancelText` first, then the authored text collapsed to
   * the active language). Absent, the button says the generic "Cancel".
   */
  cancelText?: string;
  /**
   * The action destroys data: paint the submit button destructive. The
   * caller sets it from the action's declared `variant: 'danger'` — the same
   * signal, under the same name, that `ActionRunner`'s `confirmOptions` hands
   * the param-less confirm dialog — so a danger action asks with the same
   * red button whether or not it collects params. No new key. Absent, the
   * submit keeps the default button style.
   */
  destructive?: boolean;
  /**
   * Fills the `${...}` holes of each param's `helpText` — the runner's
   * `ParamCollectionHandler` `interpolate` argument, passed through. It runs on
   * the text the user reads (after an inline per-locale map is picked), in the
   * template scope the runner reads `confirmText` in, so a `${record.*}` hole
   * reads the same from a record header and from a list row (objectui#12967).
   * Absent, `helpText` prints as authored.
   */
  interpolate?: (text: string) => string;
  resolve?: (value: Record<string, any> | null) => void;
  /**
   * Runs the action with the collected values and answers how the run went —
   * the runner's `ParamCollectionHandler` `run` argument, passed through
   * (objectui#13161). Present, Confirm keeps the dialog open until the run
   * settles: it closes on success and shows the refusal beside the typed
   * values on failure. Absent, Confirm resolves and closes at once.
   */
  run?: Parameters<ParamCollectionHandler>[3];
  /**
   * The panel drawn above the params, picked by `resolveParamDialogCompanion`:
   * the host chrome of a platform action (the ban dialog's assigned-work
   * panel, objectstack#30205), which informs and offers an optional step of
   * its own while Confirm never waits on it, or the action's declared
   * `preflight` read (objectstack#31808), whose seeded params hold Confirm
   * through their own `required` mark.
   */
  companion?: ParamDialogCompanion;
  /**
   * The action's declared `notices` (`ActionSchema.notices`) with the
   * dispatch's record — the runner's `ParamCollectionHandler` `notices`
   * argument, their `title` / `body` already resolved by the caller (the
   * translation bundle's `_actions.<action>.notices.<name>.*` first). Drawn
   * between the title and the description, each while its condition holds.
   */
  notices?: ActionDialogNotices;
}

/**
 * Whether the refusal `text` the dialog shows is the run's producer-marked
 * `userMessage` itself (objectstack#40210): written for the person, so
 * `RefusalMessage` shows it whole. The run's own `error` text is not.
 */
export function isMarkedRefusal(result: ActionResult, text: string | null): boolean {
  const marked = typeof result.userMessage === 'string' ? result.userMessage.trim() : '';
  return !!marked && text !== null && text.trim() === marked;
}

/**
 * The marks a refused run's `fieldErrors` put on the dialog's params, as the
 * error keys the dialog's own check uses (see the header, objectstack#28289),
 * and whether they cover every entry. Only a `required` entry whose `field`
 * names a collected param is marked: that is the one the dialog can word
 * itself. `complete` is false when there is nothing to mark, so a refusal
 * without entries keeps its box.
 */
export function refusalParamMarks(
  result: ActionResult,
  params: readonly ActionParamDef[],
): { marks: Record<string, string>; complete: boolean } {
  const entries = result.fieldErrors ?? [];
  const collected = new Set(params.filter((p) => !p.unresolvedField && !p.carryOver).map((p) => p.name));
  const marks: Record<string, string> = {};
  let unmarked = 0;
  for (const entry of entries) {
    if (entry.code === 'required' && collected.has(entry.field)) marks[entry.field] = 'actionDialog.requiredError';
    else unmarked += 1;
  }
  return { marks, complete: entries.length > 0 && unmarked === 0 };
}

interface ActionParamDialogProps {
  state: ParamDialogState;
  onOpenChange: (open: boolean) => void;
}

/**
 * The most params the dialog keeps its default single-column width for; a
 * longer list gets the wide two-column dialog (objectui#12080 — see the
 * header). The same count as `FlowRunner`'s `NARROW_SCREEN_MAX_FIELDS`, so a
 * flow screen and an action's params lay out alike.
 */
const NARROW_PARAM_MAX_COUNT = 8;

/** Apply the dialog's `interpolate` to a picked string; anything else as-is. */
function fillHoles<T>(text: T, interpolate: ParamDialogState['interpolate']): T | string {
  return interpolate && typeof text === 'string' ? interpolate(text) : text;
}

/**
 * Filter action params by their optional `visible` predicate, evaluated on the
 * canonical entry (`evalRowPredicate`) against the host predicate scope
 * (features / user / app / data). Pure + exported so the gating is unit-testable
 * without the dialog render tree.
 *
 * ## Fail-open, and LOUD (objectui#4640)
 *
 * A param whose `visible` cannot be evaluated — unparseable source, unbound
 * identifier, a key the scope does not carry — is SHOWN, and says so once, with
 * the action and param named and the predicate quoted. Both halves are ruled,
 * not chosen here:
 *
 *  - **Loud** is the standing 2026-08-06 ruling on objectui#4051 /
 *    objectstack#5149: fail-open or fail-closed may be chosen, *silent may not*.
 *    This function used to be silent in three of the four fault shapes — the
 *    bare `catch { return true }` below the old `evaluateCondition` call swallowed
 *    parse errors and unbound identifiers without a word, so a broken predicate
 *    was indistinguishable from an absent one.
 *  - **Open** is the direction ruled for THIS surface: a silently dropped param
 *    is the undiagnosable failure — the dialog never collects a value the server
 *    requires, and the action then fails at submit with nothing pointing at the
 *    predicate. An extra offered field fails the other way, with a server
 *    rejection that carries a message. Two harms; the self-diagnosing one wins.
 *    (Row surfaces rule the opposite way — a faulting row-action `visible` stays
 *    hidden — because there the harm is acting on records the predicate excluded.)
 *
 * ## One value, one answer (objectui#3314)
 *
 * The old implementation's fail DIRECTION was decided by the predicate's
 * DIALECT, not by this surface: a bare string ran the legacy JS evaluator
 * (lenient → falsy → param silently DROPPED) while a `{ dialect, source }`
 * envelope ran CEL (fault → param silently KEPT). One `visible` key, two
 * opposite outcomes, chosen by whether the authored text happened to contain
 * `${…}` / `===`. That fork is deleted, not braced: every spelling now reaches
 * one entry, one fail direction and one warning. (`evalRowPredicate` still
 * routes a legacy-dialect STRING to the old engine for back-compat — with its
 * own deprecation warning naming the predicate — but the fault direction is the
 * same on both of its paths, so the surface no longer has two answers.)
 *
 * ## No row here — the scope keeps its own `data` / `record`
 *
 * `evalRowPredicate`'s subject is a row, and it pins `record` / `data` to it
 * over the host scope (objectui#3796). This surface has no row: its scope IS the
 * host predicate scope, `data` and all. So it passes `rowless: true`, which
 * binds nothing over the scope — an author's `data.*` / `record.*` param
 * predicate keeps reading the host's values instead of faulting on an empty
 * object written over them.
 *
 * @param actionLabel The action's own label, so the fault warning names the
 *                    action as well as the param. Optional — the param name
 *                    alone is still a locator.
 */
export function filterVisibleParams(
  params: ActionParamDef[],
  scope: Record<string, any>,
  actionLabel?: string,
): ActionParamDef[] {
  return params.filter((p) => {
    const raw: unknown = p.visible;
    // "Is a gate declared?" is asked once, by the canonical definition —
    // absent, `''`, whitespace-only and an empty `{ dialect, source: '' }`
    // envelope (what a spec-normalized empty predicate compiles to) all mean
    // "no gate", and must not reach the evaluator to be reported as a fault.
    // A value with no evaluable `source` (`0`, `{}`, an array, an `ast`-only
    // envelope) is a declared gate since objectui#11358: it reaches the
    // evaluator below, faults, and takes this surface's fail-open fallback —
    // shown, and reported.
    if (!hasDeclaredPredicate(raw)) return true;
    // A BOOLEAN `visible` is a verdict, not an expression — short-circuited the
    // same way `useRowPredicate` / the row kebab / `bulkEligibility` do
    // (objectui#3492). Handing it to the engine yields
    // `{ dialect: 'cel', source: undefined }`, which faults; on this surface's
    // fail-open that would turn `visible: false` — the most explicit "never
    // offer this" an author can write — into a shown param plus a bogus warning.
    if (typeof raw === 'boolean') return raw;
    return evalRowPredicate(raw as never, null, {
      fallback: true,
      scope,
      rowless: true,
      warnOnError: true,
      label: actionLabel
        ? `param "${p.name}" of action "${actionLabel}"`
        : `param "${p.name}"`,
    });
  });
}

/**
 * Serialize collected values for the request body. Upload widgets (`file` /
 * `image`) may hold a bare `sys_file` id — the reference form they now submit
 * when the adapter surfaces one — or a rich `{ file_id, name, url, … }` object,
 * or an array of either when `multiple`. The portable API contract is the
 * storage id(s), so each upload param is reduced to its id via `fileIdOf`, the
 * same extractor the field widgets use, so the two surfaces cannot drift on
 * what counts as an id. An object carrying no id is left intact, so the failure
 * is visible rather than silently POSTing `undefined`. Every non-upload value is
 * returned as-is. Pure + exported so the mapping is unit-testable without the
 * dialog render tree.
 *
 * `datetime` params pass through here untouched, and that is the fix for
 * objectstack#5061 — the previous version of this function converted them back
 * to the control's zone-less local wall clock (`YYYY-MM-DDTHH:mm`), which is
 * the one shape the platform's `datetime` value contract REJECTS. Since 17.0
 * the dispatcher validates a params bag against the action's declaration before
 * the handler runs (ADR-0104 D2, `validateActionParams` →
 * `InstantValueSchema`), and that contract is an ISO-8601 instant with an
 * explicit zone. A zone-less wall clock earned a 400 on every UI submission, so
 * no value a user could pick could pass: the renderer and the validator wanted
 * disjoint shapes.
 *
 * No conversion is needed at this boundary, because `DateTimeField` is already
 * ISO-canonical on both sides (objectui#3127/#3565): it takes the record's ISO
 * instant in, and hands an ISO instant back out — seconds and milliseconds
 * included, zone explicit. #3565 added the back-conversion to keep the wire
 * shape byte-identical while it fixed a display bug, and said so: moving action
 * params onto ISO is a contract change of its own. objectstack#5061 is that
 * change, and it only removes the conversion — every param value the dialog can
 * hold is already zoned (widget output, or a `defaultFromRow` seed read from a
 * stored instant). Deliberately NOT normalized here: an authored
 * `defaultValue` written as a zone-less wall clock. That value is ambiguous
 * metadata (whose zone?), the spec types it `unknown` so nothing rejects it at
 * authoring time yet, and coercing it in the renderer would make it "work" in
 * the UI while the identical literal still 400s from REST/MCP — the worst split
 * to debug. It stays loud until the spec validates a param default against the
 * param's own value contract (objectstack#6970).
 *
 * A `carryOver` param is exempt from all of it (objectui#6246): the spec's
 * contract is that its row value is submitted VERBATIM, so even a carried value
 * bound to an upload field goes out exactly as it was seeded.
 *
 * A `url` param's typed string goes out as `normalizeUrlFieldValue` stores it
 * (`example.com` → `https://example.com`): the dialog accepts a bare domain by
 * the form's shared url rule, so the action receives what a record write of
 * the same value would store.
 */
export function serializeParamValues(
  params: ActionParamDef[],
  values: Record<string, any>,
): Record<string, any> {
  const uploadNames = new Set<string>();
  const urlNames = new Set<string>();
  for (const p of params) {
    if (p.carryOver) continue;
    const t = paramToField(p).type;
    if (t === 'file' || t === 'image') uploadNames.add(p.name);
    if (resolveParamWidgetType(p.type) === 'url' && typeof values[p.name] === 'string') urlNames.add(p.name);
  }
  if (uploadNames.size === 0 && urlNames.size === 0) return values;
  const toId = (item: any) => fileIdOf(item) ?? item;
  const out: Record<string, any> = { ...values };
  for (const name of urlNames) out[name] = normalizeUrlFieldValue(out[name]);
  for (const name of uploadNames) {
    const v = out[name];
    if (v == null) continue;
    out[name] = Array.isArray(v) ? v.map(toId) : toId(v);
  }
  return out;
}

/**
 * Of the params a dialog offers, those it asks for with what is entered now,
 * each with the `required` that holds now (objectstack#47671): `visibleWhen` /
 * `requiredWhen` judged over the values as they would be sent. `declared` names
 * every param of the action, so one the page withholds reads as `null` in a
 * condition. Without a condition among them the offered params come back as
 * they are. Pure + exported for its tests.
 */
export function askedActionParams(
  declared: ActionParamDef[],
  offered: ActionParamDef[],
  values: Record<string, any>,
  currentUser: unknown,
  where: { label?: string; timezone?: string } = {},
): ActionParamDef[] {
  if (!offered.some(isConditionalParam)) return offered;
  const names = new Set(offered.map((p) => p.name));
  const offeredValues = Object.fromEntries(Object.entries(values).filter(([name]) => names.has(name)));
  const { hidden, required } = judgeActionParamConditions(
    declared,
    serializeParamValues(offered, offeredValues),
    currentUser,
    where,
  );
  return offered
    .filter((p) => !hidden.has(p.name))
    .map((p) => (isConditionalParam(p) ? { ...p, required: required.has(p.name) } : p));
}

function isConditionalParam(param: ActionParamDef): boolean {
  return param.visibleWhen !== undefined || param.requiredWhen !== undefined;
}

/** `values` without those of the offered params that are not asked for. */
function withoutUnasked(
  offered: ActionParamDef[],
  asked: ActionParamDef[],
  values: Record<string, any>,
): Record<string, any> {
  if (asked.length === offered.length) return values;
  const kept = { ...values };
  for (const p of offered) delete kept[p.name];
  for (const p of asked) if (p.name in values) kept[p.name] = values[p.name];
  return kept;
}

/** Skeleton shown while a lazy field widget's chunk loads. */
/**
 * The i18n key of the format rule a typed value breaks, or `null`. The rule is
 * the one the object form checks the same field type with
 * (`buildValidationRules`: email, url and phone), so a param and a form field of one
 * type accept the same values. An empty value is the required check's; a
 * carried-over value is not the user's to fix.
 */
export function paramFormatErrorKey(param: ActionParamDef, value: unknown): string | null {
  if (param.carryOver || typeof value !== 'string' || value === '') return null;
  const pattern = buildValidationRules({ type: resolveParamWidgetType(param.type) })?.pattern;
  if (!pattern || !(pattern.value instanceof RegExp)) return null;
  return pattern.value.test(value) ? null : (pattern.messageKey ?? 'validation.pattern');
}

/**
 * The i18n key of the borrowed field's limit a given value breaks, or `null`.
 * The rules are the ones the object form checks the same field with
 * (`buildValidationRules`): `min`, `max`, `minLength` and `maxLength`. A value
 * outside them is marked before it is sent. As with the format, an empty or carried-over value is not judged.
 */
function paramLimitErrorKey(param: ActionParamDef, value: unknown): string | null {
  if (param.carryOver || isMissingValue(value)) return null;
  const { min, max, minLength, maxLength } = param;
  const rules = buildValidationRules({ min, max, minLength, maxLength });
  if (!rules) return null;
  if (typeof value === 'number') {
    if (rules.min && value < rules.min.value) return rules.min.messageKey;
    if (rules.max && value > rules.max.value) return rules.max.messageKey;
  }
  if (typeof value === 'string') {
    if (rules.minLength && value.length < rules.minLength.value) return rules.minLength.messageKey;
    if (rules.maxLength && value.length > rules.maxLength.value) return rules.maxLength.messageKey;
  }
  return null;
}

/** The numbers a limit's message names: a length rule counts characters. */
function paramLimitNumbers(param: ActionParamDef, key: string): { min?: number; max?: number } {
  return key === 'validation.minLength' || key === 'validation.maxLength'
    ? { min: param.minLength, max: param.maxLength }
    : { min: param.min, max: param.max };
}

/**
 * The mark of an amount with more decimal places than its currency has. Its
 * sentence is `amountRefusals`' own, not a key of this dialog.
 */
const REFUSED_AMOUNT = 'refusedAmount';

/** Whether a param value counts as not given — the required check's rule. */
function isMissingValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  // Boolean false is a VALID value — only treat undefined/null as missing.
  return false;
}

/** The params a preflight URL template reads, by `${param.NAME}` hole. */
function preflightHoleParams(template: string | undefined): string[] {
  if (!template) return [];
  return [...template.matchAll(/\$\{param\.(\w+)\}/g)].map((match) => match[1]);
}

/**
 * Where the preflight read stands, as the panel draws it.
 *
 * - `refused`: the spec refuses the stored block, or the filled URL is not a
 *   path on this origin; nothing was sent.
 * - `waiting`: a param a hole reads has no value yet; nothing was sent.
 * - `unbound`: a `${ctx.*}` hole has no value on this dispatch; nothing was sent.
 * - `loading` / `failed` / `ready`: the read for the current URL.
 */
type PreflightView =
  | { status: 'refused'; detail: string }
  | { status: 'waiting'; params: string[] }
  | { status: 'unbound'; detail: string }
  | { status: 'loading' }
  | { status: 'failed'; detail: string; userMessage?: string }
  | { status: 'ready'; data: unknown };

/** The sentence each problem draws, spelled out so a key census can see it. */
const PREFLIGHT_PROBLEM_KEYS = {
  refused: 'actionDialog.preflight.refused',
  unbound: 'actionDialog.preflight.unbound',
  failed: 'actionDialog.preflight.failed',
} as const;

/** The answer to one read, with the URL it answers. */
type PreflightAnswer =
  | { url: string; ok: true; data: unknown; seeded: Record<string, unknown> }
  | { url: string; ok: false; error: string; userMessage?: string };

/**
 * The declared preflight's panel (objectstack#31808): a heading, then what the
 * read stands at. A failed read whose answer carries a sentence written for
 * the person shows that sentence alone. A ready answer draws each declared field through the result
 * dialog's own format renderer (`ResultField`), or the whole selected answer
 * as JSON when the block declares no `fields`, as the result dialog does.
 */
function PreflightPanel({ preflight, view }: { preflight: DeclaredPreflight | undefined; view: PreflightView }) {
  const { t } = useObjectTranslation();
  const fields = useMemo(() => {
    if (view.status !== 'ready') return [];
    const declared = preflight?.fields && preflight.fields.length > 0
      ? preflight.fields
      : [{ path: '', format: 'json' as const }];
    return declared.flatMap((field) => {
      if (field.path === '') return [{ field, value: view.data }];
      const selected = selectElementApiPath(view.data, field.path);
      // A field the answer does not carry is left out, as the result dialog
      // leaves it out: a labelled empty row tells the reader nothing.
      return selected.found ? [{ field, value: selected.value }] : [];
    });
  }, [preflight, view]);
  const problem = view.status === 'refused' || view.status === 'unbound' || view.status === 'failed';
  return (
    <section
      className={cn(
        'grid grid-cols-1 gap-2 rounded-md border p-3',
        problem ? 'border-destructive/50 bg-destructive/10' : 'bg-muted/40',
      )}
      data-testid="action-preflight-panel"
      data-status={view.status}
      aria-busy={view.status === 'loading' || undefined}
    >
      <h3 className="text-sm font-medium">{t('actionDialog.preflight.heading')}</h3>
      {view.status === 'loading' && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" aria-hidden="true" />
          {t('actionDialog.preflight.loading')}
        </p>
      )}
      {view.status === 'waiting' && (
        <p className="text-xs text-muted-foreground">
          {t('actionDialog.preflight.waiting', { fields: view.params.join(', ') })}
        </p>
      )}
      {view.status === 'failed' && view.userMessage && (
        <p role="alert" className="whitespace-pre-line text-sm text-destructive">{view.userMessage}</p>
      )}
      {problem && !(view.status === 'failed' && view.userMessage) && (
        <div role="alert" className="grid grid-cols-1 gap-1 text-xs text-destructive">
          <p>{t(PREFLIGHT_PROBLEM_KEYS[view.status])}</p>
          {/* The technical reason is its own node, verbatim in every locale:
              it names a URL, a path or the spec's refusal. */}
          <p className="font-mono break-all">{view.detail}</p>
        </div>
      )}
      {/* A record opens in a new tab: this dialog holds what the user typed. */}
      {view.status === 'ready' && (
        <AnswerRecordLinks fields={preflight?.fields} answer={view.data}>
          {fields.map(({ field, value }, index) => (
            <ResultField key={`${field.path}-${index}`} field={field} value={value} />
          ))}
        </AnswerRecordLinks>
      )}
    </section>
  );
}

function WidgetFallback() {
  return <div className="h-9 w-full animate-pulse rounded-md bg-muted" aria-hidden="true" />;
}

/** The longest text a locked row shows whole; a longer one is folded. */
const LOCKED_ROW_TEXT_MAX = 120;

/**
 * The types whose own read face draws an object or a list value short: a file's
 * name, an address, the picked options. Any other object value is JSON.
 */
const LOCKED_ROW_OBJECT_TYPES: ReadonlySet<string> = new Set([
  'file', 'image', 'avatar', 'video', 'audio', 'signature', 'location', 'geolocation', 'address',
  'select', 'multiselect', 'radio', 'checkboxes', 'tags',
]);

/** Whether a string holds a JSON object or array, as a JSON column stores one. */
function isJsonContainerText(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The text of a locked value that is folded away, or `null` for a value its row
 * shows itself. JSON and long text are folded: the permission-set Clone
 * action's row-level security facet is a JSON array of many policy objects. A
 * masked type is never folded, so its value is never printed.
 *
 * A string is given exactly as it will be sent, with no re-indentation of a
 * JSON column, so what the user reads is what the action submits.
 */
function foldedText(type: string, value: unknown): string | null {
  if (EXPANDABLE_FIELD_TYPES.has(type) || isMaskedFieldType(type)) return null;
  if (typeof value === 'string') {
    if (LOCKED_ROW_OBJECT_TYPES.has(type)) return null;
    const long = value.length > LOCKED_ROW_TEXT_MAX || value.trim().includes('\n');
    return long || isJsonContainerText(value) ? value : null;
  }
  if (typeof value !== 'object' || value === null || LOCKED_ROW_OBJECT_TYPES.has(type)) return null;
  return JSON.stringify(value, null, 2) ?? String(value);
}

/**
 * A param the user reads and cannot change: a declared `carryOver`
 * (`@objectstack/spec`'s `ActionParamSchema`, objectui#6246), or one the
 * preflight answer fills. It reads as a read-only field of the Console does:
 * the label, the value, a lock.
 *
 * ⛔ No editing affordance is built for it, not even a disabled one: a disabled
 * input is still an input some host, extension or devtools session can
 * re-enable. The value lives only in the dialog's `values` and is submitted
 * from there verbatim; nothing here writes to it.
 *
 * A reference is drawn by its field widget's `readonly` face, which is text
 * alone: the record's name, "loading" while it is read, and for a record this
 * person may not read, or whose read failed, a sentence that never carries the
 * id. The list cell prints the id in the last case. Every other value is drawn
 * by its type's cell.
 */
function LockedParam({
  param,
  value,
  record,
  params,
  hint,
  error,
}: {
  param: ActionParamDef;
  value: unknown;
  /** The dialog's values, which an amount reads its currency off and a quantity its unit. */
  record: Record<string, any>;
  /** The dialog's params: a quantity among them makes the param it points at a unit code. */
  params: ActionParamDef[];
  /** A sentence beside the lock. Absent, the lock says "Read-only" to assistive technology. */
  hint?: string;
  error?: string;
}) {
  const { t } = useObjectTranslation();
  const labelId = useId();
  const field = withObjectUnitCode(paramToField(param), param.name, params);
  const folded = foldedText(field.type, value);
  const label = (
    <>
      {param.label}
      {param.required && <span className="text-destructive ms-1" aria-hidden="true">*</span>}
    </>
  );
  const lock = (
    <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
      <Lock className="size-3" aria-hidden="true" />
      {hint ?? <span className="sr-only">{t('actionDialog.carryOverHint')}</span>}
    </span>
  );
  const Reference = EXPANDABLE_FIELD_TYPES.has(field.type) ? getLazyFieldWidget(field.type) : undefined;
  // Both are registry lookups that answer one cached component per type; neither
  // creates one during render, which the rule cannot see through the call.
  const Cell = getCellRenderer(resolveCellRendererType(field));
  return (
    <div className="grid grid-cols-1 gap-2" data-testid={`param-carry-over-${param.name}`}>
      {folded === null ? (
        <>
          <span id={labelId} className="text-sm font-medium leading-none">{label}</span>
          <div
            role="group"
            aria-labelledby={labelId}
            className="flex min-h-9 items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
          >
            {/* A cell cuts its text to one line; this is the one place the value is read, so it wraps. */}
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere] [&_.truncate]:overflow-visible [&_.truncate]:whitespace-normal">
              {Reference ? (
                <Suspense fallback={<WidgetFallback />}>
                  {/* eslint-disable-next-line react-hooks/static-components */}
                  <Reference value={value ?? null} onChange={() => {}} field={field} readonly />
                </Suspense>
              ) : (
                // eslint-disable-next-line react-hooks/static-components
                <Cell value={value} field={field as FieldMetadata} dependentValues={record} absoluteDate />
              )}
            </div>
            {lock}
          </div>
        </>
      ) : (
        <Collapsible className="rounded-md border bg-muted/40">
          <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-start text-sm font-medium">
            <span className="min-w-0">{label}</span>
            <span className="flex items-center gap-1">
              {lock}
              <ChevronDown
                className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
                aria-hidden="true"
              />
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre dir="auto" className="max-h-48 overflow-auto whitespace-pre-wrap break-all border-t px-3 py-2 font-mono text-xs">
              {folded}
            </pre>
          </CollapsibleContent>
        </Collapsible>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
      {param.helpText && <p className="whitespace-pre-line text-xs text-muted-foreground">{param.helpText}</p>}
    </div>
  );
}

/**
 * Which widgets in this dialog are handed the dialog's live record as
 * `dependentValues`. A **currency** box reads a `record`-mode amount's code off
 * it, for its symbol and decimals. For the rest the reason is not one rule but
 * TWO, over overlapping families, exactly as the object form already splits them
 * (`form.tsx`'s `needsDataSourceWiring` line beside its
 * `CASCADE_OPTION_WIDGET_TYPES` line).
 *
 * 1. **Option widgets** — {@link CASCADE_OPTION_WIDGET_TYPES}. Their OFFERED
 *    SET is re-resolved against the record (`visibleWhen`, `dependsOn` gating)
 *    by the shared evaluator. This half has been supplied since objectui#3765.
 * 2. **Reference-bearing pickers** — {@link EXPANDABLE_FIELD_TYPES}. They have
 *    no options list to narrow; they narrow a QUERY. `LookupField` turns the
 *    field's declared `dependsOn` into a hard `$filter` (`dependentFilter` →
 *    `popoverFilter` / `baseFilter`, feeding the quick-select popover, the
 *    Level-2 table picker and PeoplePicker alike) and gates the trigger while
 *    a named parent is still empty. objectui#8672, ruling A — the maintainer's
 *    decision batch #115 — wires this half up here.
 *
 * ⭐ **Why this is not `CASCADE_OPTION_WIDGET_TYPES.add('lookup')`.** That set
 * is shared verbatim by the object form and `plugin-grid`'s `BulkActionDialog`,
 * and its members mean one specific thing: "this widget's offered OPTION set is
 * re-resolved by `resolveCascadingOptions`". A lookup's is not — it has no
 * option set. Adding a member would silently change the form's cascade-CLEAR
 * loop and the bulk dialog too, deciding objectui#4771's open boundary for two
 * surfaces this card never measured. So the families stay separate and this
 * surface ORs them, which is the extension shape `paramToField.ts` names and
 * the form has shipped all along. ⛔ Never `new Set([...A, ...B])` — a copy
 * re-forks a shared table.
 *
 * ⚠️ `EXPANDABLE_FIELD_TYPES` is read over WIDGET keys here (the output of
 * `paramToField`, i.e. `resolveParamWidgetType`), the same coincidence the form
 * documents: each reference type maps onto a same-named widget id. `tree`
 * resolves to `lookup` before it reaches this test, so that member is inert
 * here — as it is on the form. A picker that degraded to `text` for want of a
 * declared target is a `text` widget by then, and correctly gets nothing.
 */
function paramNeedsDependentValues(widgetType: string): boolean {
  return (
    CASCADE_OPTION_WIDGET_TYPES.has(widgetType)
    || EXPANDABLE_FIELD_TYPES.has(widgetType)
    || widgetType === 'currency'
  );
}

export function ActionParamDialog({ state, onOpenChange }: ActionParamDialogProps) {
  const { t, language } = useObjectTranslation();
  const { currency: tenantCurrency } = useLocalization();
  const [values, setValues] = useState<Record<string, any>>({});
  // Whether `values` belongs to this opening yet (the reset effect sets it):
  // the preflight read waits for it, so it never reads with the last
  // opening's values.
  const [valuesSeeded, setValuesSeeded] = useState(false);
  // The opening `values` belongs to: the params it was opened with, the names
  // of those visible now, and of those that opened with no default worked out.
  // `null` while the dialog is closed.
  const opening = useRef<{ params: ActionParamDef[]; visible: Set<string>; waiting: Set<string> } | null>(null);
  // The preflight read's last answer, with the URL it answers
  // (objectstack#31808).
  const [answer, setAnswer] = useState<PreflightAnswer | null>(null);
  // The URL the dialog is reading NOW — what the stale-answer guard compares
  // an arriving answer against.
  const currentReadUrl = useRef<string | null>(null);
  // Each failing param's message, as an i18n key (`actionDialog.requiredError`
  // a format rule's key, or `REFUSED_AMOUNT`), rendered with the param's label.
  const [marks, setErrors] = useState<Record<string, string>>({});
  // Params whose upload widget (file/image/avatar) is mid-upload. Confirm stays
  // disabled while any is in flight so a param can't be submitted before its
  // fileId resolves (the value is only the fileId once the upload settles).
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const anyUploading = Object.values(uploading).some(Boolean);
  // A run started from Confirm is in flight (objectui#13161): Confirm and
  // Cancel are disabled and the dialog refuses to close, because the run
  // cannot be called back and closing would hide its outcome.
  const [submitting, setSubmitting] = useState(false);
  // The last run's refusal, shown above the buttons until the next Confirm.
  const [refusal, setRefusal] = useState<string | null>(null);
  // The reasons a refusal that names several listed (objectstack#36877), shown
  // one per line in the refusal box.
  const [refusalLines, setRefusalLines] = useState<ActionResult['refusals']>(undefined);
  // Whether the refusal shown is the producer-marked `userMessage` itself,
  // which is shown whole (objectstack#40210).
  const [refusalMarked, setRefusalMarked] = useState(false);

  // ── The declared preflight read (objectstack#31808; see the header) ──────
  const preflightCompanion = state.companion?.kind === 'preflight' ? state.companion : undefined;
  const hostChrome = state.companion?.kind === 'user-assigned-work'
    ? state.companion
    : preflightCompanion?.hostChrome;
  const declaredPreflight = preflightCompanion?.judged.ok ? preflightCompanion.judged.preflight : undefined;
  const seedNames = useMemo(
    () => new Set((declaredPreflight?.seed ?? []).map((entry) => entry.param)),
    [declaredPreflight],
  );
  const template = declaredPreflight?.read.url;
  const holeParams = useMemo(() => preflightHoleParams(template), [template]);
  const waitingOn = holeParams.filter((name) => isMissingValue(values[name]));
  const interpolateRead = preflightCompanion?.interpolateRead;
  const filledUrl = useMemo(() => {
    if (!valuesSeeded || !template || waitingOn.length > 0 || !interpolateRead) return null;
    return interpolateRead(template, values);
    // `waitingOn` is derived from `values` and `holeParams`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valuesSeeded, template, interpolateRead, values, holeParams]);
  const readUrl = filledUrl !== null && isSameOriginApiTarget(filledUrl) ? filledUrl : null;
  // The answer to the CURRENT URL, or none. Seeds come from it alone, so a
  // change of URL clears them the moment it happens, and what is submitted is
  // what the panel shows.
  const currentAnswer = answer && answer.url === readUrl ? answer : null;

  // A param may carry a `visible` predicate (CEL) gating it on the same scope as
  // action visibility (features / user / app / data) — e.g. `create_user`'s
  // phoneNumber param is `features.phoneNumber == true`, so the form never offers
  // a field the backend rejects. Absent = visible; a predicate that cannot be
  // evaluated is shown AND reported once, naming this action and the param
  // (objectui#4640) — `state.title` is the action's own label, so the console
  // line points at the dialog the user is looking at.
  //
  // An action that declares a preflight binds its answer as `preflight` for the
  // params' predicates: null until the current URL answers, and when it fails.
  // A param a hole of that URL reads is judged WITHOUT it (objectstack#44049):
  // hiding it would clear the URL and the answer with it, which would show it
  // again and send the read again, without end. A predicate that asks anyway
  // faults like any other unknown name: the param stays, and the console says so.
  const scope = usePredicateScope();
  const { organizationTimezone } = useLocalization();
  const preflightData = currentAnswer?.ok ? currentAnswer.data : null;
  // Each param with the value its default gives this opening: a literal as
  // written, `today()` the organization's day (objectstack#48143). A value
  // seeded from a carried-over row is not a declaration and is left alone.
  const openedParams = useMemo(
    () => (state.open ? state.params.map((p) => {
      if (p.carryOver || p.defaultValue === undefined) return p;
      const defaultValue = dialogParamDefault(p.name, p.defaultValue, { type: p.type, timeZone: organizationTimezone, scope });
      return Object.is(defaultValue, p.defaultValue) ? p : { ...p, defaultValue };
    }) : state.params),
    [state.open, state.params, organizationTimezone, scope],
  );
  const visibleParams = useMemo(() => {
    if (!preflightCompanion) return filterVisibleParams(openedParams, scope, state.title);
    const answerScope = { ...scope, preflight: preflightData };
    return openedParams.filter((p) =>
      filterVisibleParams([p], holeParams.includes(p.name) ? scope : answerScope, state.title).length > 0);
  }, [openedParams, scope, state.title, preflightCompanion, preflightData, holeParams]);

  /**
   * Params whose FIELD-BACKED declaration could not be resolved against object
   * metadata — `resolveActionParams()` names the `<object>.<field>` pair it
   * could not find on each one (`6cc910b6d`).
   *
   * ## Why the dialog REFUSES instead of rendering an input
   *
   * An unresolved param has no type, no options and no picker target: the
   * resolver's `type: param.type ?? 'text'` is a placeholder for a contract it
   * could not read, not a reading of one. Rendering it is a lie in both
   * directions — a `lookup` becomes an empty box with no dropdown and no
   * request for the referenced object on the wire, and a `select` loses the
   * option list that was the only legal input. When such a param is `required`
   * the action cannot be launched from the UI at all, which is exactly the
   * state that hid this defect for a whole version: the dialog LOOKED usable.
   *
   * The refusal is deliberately not gated on `required`. A param that cannot be
   * read is a broken action declaration whether or not a value is mandatory,
   * and a silent optional param is the same invisible failure one submit later.
   *
   * ⛔ Not a validation error: the user cannot fix it, so it is not reported on
   * the control. It names the object and field an administrator must repair.
   */
  const unresolvedParams = visibleParams.filter((p) => !!p.unresolvedField);
  /** Primitive digest — ⛔ never the array's identity (AGENTS.md #10). */
  const unresolvedKey = unresolvedParams.map((p) => `${p.name}=${p.unresolvedField}`).join('|');

  // Loud in EVERY build, not just dev: the whole defect this refuses was
  // invisible in a shipped one. Fired once per dialog opening — the effect is
  // keyed on the digest above, so a re-render with the same params says nothing.
  useEffect(() => {
    if (!state.open || !unresolvedKey) return;
    for (const p of unresolvedParams) {
      console.error(
        `[ActionParamDialog] Action "${typeof state.title === 'string' && state.title ? state.title : '(untitled)'}" `
          + `declares a field-backed param "${p.name}" whose backing field \`${p.unresolvedField}\` is not in `
          + 'the object metadata. The param\'s type, options and picker target are therefore unknown, so the '
          + 'dialog refuses it instead of offering an input built from a contract it could not read. '
          + 'Fix the action declaration (field name / `objectOverride`) or publish the missing field.',
      );
    }
    // `unresolvedParams` is derived from `unresolvedKey`'s source each render;
    // keying on the digest is what keeps this from re-firing on identity churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.open, state.title, unresolvedKey]);

  // One opening keeps what the user typed (objectstack#43014; see the header).
  // The defaults fill the values once, when the dialog opens or the host hands
  // it other params. A later scope only drops the params it hides and starts
  // the ones it reveals from their defaults.
  useEffect(() => {
    const opened = opening.current;
    if (state.open && opened?.params === state.params) {
      const visible = new Set(visibleParams.map((p) => p.name));
      const hidden = [...opened.visible].filter((name) => !visible.has(name));
      const revealed = visibleParams.filter((p) => !opened.visible.has(p.name));
      // A default that waited for the organization's zone, served since.
      const settled = visibleParams.filter((p) => opened.waiting.has(p.name) && p.defaultValue !== undefined);
      if (hidden.length === 0 && revealed.length === 0 && settled.length === 0) return;
      opened.visible = visible;
      for (const p of settled) opened.waiting.delete(p.name);
      const without = <T,>(prev: Record<string, T>): Record<string, T> => {
        const next = { ...prev };
        for (const name of hidden) delete next[name];
        return next;
      };
      setValues((prev) => {
        const next = without(prev);
        for (const param of revealed) {
          if (param.defaultValue !== undefined) next[param.name] = param.defaultValue;
        }
        for (const param of settled) {
          if (!(param.name in prev)) next[param.name] = param.defaultValue;
        }
        return next;
      });
      setErrors(without);
      // A hidden param's widget is gone, so its upload would hold Confirm for good.
      setUploading(without);
      return;
    }
    opening.current = state.open
      ? {
          params: state.params,
          visible: new Set(visibleParams.map((p) => p.name)),
          waiting: new Set(openedParams.filter((p) => p.defaultValue === undefined).map((p) => p.name)),
        }
      : null;
    if (state.open) {
      const defaults: Record<string, any> = {};
      for (const param of visibleParams) {
        if (param.defaultValue !== undefined) {
          defaults[param.name] = param.defaultValue;
        }
      }
      setValues(defaults);
      setErrors({});
      setUploading({});
      setSubmitting(false);
      setRefusal(null);
      // The last opening's answer is not this opening's, even for one URL.
      setAnswer(null);
    }
    // The preflight reads from the values of THIS opening only: until the
    // reset above has run, `values` may still hold the last opening's.
    setValuesSeeded(state.open);
  }, [state.open, state.params, openedParams, visibleParams]);

  // A seeded param is the answer's to fill: carried as a `carryOver` value is,
  // so it is submitted verbatim and never format-checked as typed input.
  // Placement params (unit + positions) narrowed to the caller's delegable
  // scope, or left out when there is none (`actionParamPlacement.ts`).
  const placedParams = useDelegablePlacement(state.open, visibleParams);
  const offeredParams = useMemo(
    () => (seedNames.size === 0
      ? placedParams
      : placedParams.map((p) => (seedNames.has(p.name) ? { ...p, carryOver: true } : p))),
    [placedParams, seedNames],
  );
  const doFetch: ApiFetch = useContext(SchemaRendererContext)?.apiFetch ?? fetch;

  useEffect(() => {
    currentReadUrl.current = readUrl;
    if (!readUrl) return;
    const path = declaredPreflight?.path;
    const seeds = declaredPreflight?.seed ?? [];
    const url = readUrl;
    readElementApi(url, doFetch).then(
      (body) => {
        // The stale-answer guard: an answer to a URL the dialog has moved on
        // from is dropped. Kept, it would replace the current URL's answer
        // and take its seeds with it.
        if (currentReadUrl.current !== url) return;
        const selected = selectElementApiPath(body, path);
        if (!selected.found) {
          setAnswer({ url, ok: false, error: `preflight.path "${path}" selects nothing in the answer of GET ${url}: it has no "${selected.segment}".` });
          return;
        }
        // All seeds or none: a seed whose path selects nothing makes the
        // answer the wrong shape, and half-filled values would submit part of
        // an answer the user was not shown as whole.
        const seeded: Record<string, unknown> = {};
        for (const entry of seeds) {
          const value = selectElementApiPath(selected.value, entry.path);
          if (!value.found) {
            setAnswer({ url, ok: false, error: `The preflight seed for "${entry.param}" reads "${entry.path}", and the answer of GET ${url} has no "${value.segment}".` });
            return;
          }
          seeded[entry.param] = value.value;
        }
        setAnswer({ url, ok: true, data: selected.value, seeded });
      },
      (error: unknown) => {
        if (currentReadUrl.current !== url) return;
        const userMessage = declaredUserMessage(error);
        setAnswer({
          url,
          ok: false,
          error: error instanceof Error ? error.message : `GET ${url} failed.`,
          ...(userMessage ? { userMessage } : {}),
        });
      },
    );
    // Keyed on the URL (a string) and the declaration: `doFetch` is the
    // host's one fetch, and a new identity of it is no new question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readUrl, declaredPreflight]);

  // A param its `visible` hides is not submitted, so its seed is left out too.
  const formValues = useMemo(() => {
    if (!currentAnswer?.ok || seedNames.size === 0) return values;
    const next = { ...values };
    for (const { name } of visibleParams) {
      if (seedNames.has(name)) next[name] = currentAnswer.seeded[name];
    }
    return next;
  }, [values, currentAnswer, seedNames, visibleParams]);

  // Of the offered params, the ones asked for with what is entered now, each
  // with the `required` that holds now (objectstack#47671; see the header).
  const currentUser = scope.current_user;
  const dialogParams = useMemo(
    () => askedActionParams(state.params, offeredParams, formValues, currentUser, {
      label: state.title,
      timezone: organizationTimezone,
    }),
    [state.params, state.title, offeredParams, formValues, currentUser, organizationTimezone],
  );
  const askedValues = useMemo(
    () => withoutUnasked(offeredParams, dialogParams, formValues),
    [offeredParams, dialogParams, formValues],
  );
  // What an option's `visibleWhen` and a picker's `dependsOn` read.
  const cascadeValues = useMemo(
    () => withoutUnasked(offeredParams, dialogParams, values),
    [offeredParams, dialogParams, values],
  );
  // A param that is not asked for is not drawn, so it holds nothing back.
  const asksUnresolved = dialogParams.some((p) => !!p.unresolvedField);
  // A mark belongs to a field on screen, and "is required" to one that still
  // is; the upload of a field that left the dialog would hold Confirm for good.
  useEffect(() => {
    const asked = new Map(dialogParams.map((p) => [p.name, p]));
    const dropped = offeredParams.filter((p) => !asked.has(p.name)).map((p) => p.name);
    const drop = <T,>(prev: Record<string, T>, names: string[]): Record<string, T> => {
      const present = names.filter((name) => prev[name]);
      if (present.length === 0) return prev;
      const next = { ...prev };
      for (const name of present) delete next[name];
      return next;
    };
    setUploading((prev) => drop(prev, dropped));
    setErrors((prev) => drop(prev, [
      ...dropped,
      ...dialogParams
        .filter((p) => isConditionalParam(p) && !p.required && prev[p.name] === 'actionDialog.requiredError')
        .map((p) => p.name),
    ]));
  }, [offeredParams, dialogParams]);

  // The amounts the person typed that have more decimal places than their
  // currency has (objectstack#48064). One the dialog opened with, or draws
  // locked, is not theirs to correct; one not asked for now is not sent.
  const typedParams = dialogParams.filter((p) => !p.carryOver && !p.unresolvedField);
  const refusedAmounts = amountRefusals({
    fields: Object.fromEntries(typedParams.map((p) => [p.name, paramToField(p)])),
    changes: Object.fromEntries(typedParams.map((p) => [p.name, askedValues[p.name]])),
    saved: { ...askedValues, ...Object.fromEntries(typedParams.map((p) => [p.name, p.defaultValue])) },
    tenantCurrency,
    labelOf: (name) => pickLocalized(typedParams.find((p) => p.name === name)?.label, language) || name,
    t,
  });
  // Another currency picked in the dialog can make a marked amount right.
  const errors = Object.fromEntries(
    Object.entries(marks).filter(([name, key]) => key !== REFUSED_AMOUNT || refusedAmounts?.[name]),
  );

  const preflightView: PreflightView | null = (() => {
    if (!preflightCompanion) return null;
    if (!preflightCompanion.judged.ok) return { status: 'refused', detail: preflightCompanion.judged.refusal };
    if (waitingOn.length > 0) {
      const labels = waitingOn.map((name) => {
        const param = visibleParams.find((p) => p.name === name);
        return param ? pickLocalized(param.label, language) || name : name;
      });
      return { status: 'waiting', params: labels };
    }
    if (!valuesSeeded) return { status: 'loading' };
    if (filledUrl === null) {
      return {
        status: 'unbound',
        detail: template ?? '',
      };
    }
    if (readUrl === null) return { status: 'refused', detail: filledUrl };
    if (!currentAnswer) return { status: 'loading' };
    return currentAnswer.ok
      ? { status: 'ready', data: currentAnswer.data }
      : { status: 'failed', detail: currentAnswer.error, userMessage: currentAnswer.userMessage };
  })();

  const handleSubmit = async () => {
    // A run is already in flight; Confirm is disabled too.
    if (submitting) return;
    // An upload is still in flight — the param value isn't its fileId yet, so
    // block the submit (Confirm is also disabled; this guards keyboard submit).
    if (anyUploading) return;
    // A param the resolver could not read has no value this dialog could
    // legitimately collect, so the action is not launchable from here. Confirm
    // is disabled too; this guards keyboard submit (`6cc910b6d`).
    if (asksUnresolved) return;
    // Validate required fields, then the format and the limits of what was
    // typed, so a value that breaks one is marked on its field.
    const newErrors: Record<string, string> = {};
    for (const param of dialogParams) {
      if (param.required && isMissingValue(formValues[param.name])) {
        newErrors[param.name] = 'actionDialog.requiredError';
        continue;
      }
      const value = formValues[param.name];
      const brokenRule = paramFormatErrorKey(param, value) ?? paramLimitErrorKey(param, value);
      if (brokenRule) newErrors[param.name] = brokenRule;
    }
    for (const name of Object.keys(refusedAmounts ?? {})) newErrors[name] ??= REFUSED_AMOUNT;
    // Positions are held in a unit; a unit alone is fine (`actionParamPlacement.ts`).
    // The pair is found by its widget hints, which `dialogParams` no longer
    // carries: read the declared params, of those asked for now.
    const asked = new Set(dialogParams.map((p) => p.name));
    const missingUnit = missingPlacementUnitParam(visibleParams.filter((p) => asked.has(p.name)), askedValues);
    if (missingUnit && !newErrors[missingUnit]) newErrors[missingUnit] = 'actionDialog.placementIncomplete';
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }
    // Map upload params (file/image) from their rich widget objects to the
    // storage id(s) the API expects before resolving.
    const collected = serializeParamValues(dialogParams, askedValues);
    if (state.run) {
      // Run from inside the dialog and close only on success (objectui#13161).
      // Closing first is what lost the input: the refusal landed on a dialog
      // that no longer existed, and only the toast remained.
      setRefusal(null);
      setSubmitting(true);
      let result: ActionResult;
      try {
        result = await state.run(collected);
      } finally {
        setSubmitting(false);
      }
      if (!result.success) {
        const { marks, complete } = refusalParamMarks(result, dialogParams);
        setErrors(marks);
        const text = complete ? null : actionRefusalText(result);
        setRefusal(text);
        setRefusalLines(result.refusals);
        setRefusalMarked(isMarkedRefusal(result, text));
        return;
      }
    }
    // Settled with the values that ran, even if the user typed on while the
    // run was in flight.
    state.resolve?.(collected);
    onOpenChange(false);
  };

  const handleCancel = () => {
    // The run in flight cannot be called back; Cancel is disabled meanwhile,
    // and this guards Escape, an outside click and the header close button.
    if (submitting) return;
    state.resolve?.(null);
    onOpenChange(false);
  };

  const updateValue = (name: string, value: any) => {
    // An upload can settle after a new scope hid its param; a hidden param's
    // value is not submitted.
    if (!opening.current?.visible.has(name)) return;
    setValues(prev => ({ ...prev, [name]: value }));
    setErrors(prev => ({ ...prev, [name]: '' }));
  };

  // A long list widens to two columns (objectui#12080 — see the header).
  const isLongList = visibleParams.length > NARROW_PARAM_MAX_COUNT;

  // Focus opens on the first editable param (its widget is lazy, so it lands
  // after the content mounts) and returns to the control that opened the
  // dialog. Editable rows carry `data-field`; carry-over and unresolved rows
  // do not, so a dialog of carried-over values opens on itself.
  const initialFocus = useInitialFieldFocus();
  const returnFocus = useActionDialogReturnFocus(state.open);
  const errorText = (param: ActionParamDef): string | undefined => {
    const key = errors[param.name];
    if (key === REFUSED_AMOUNT) return refusedAmounts?.[param.name];
    return key ? t(key, { label: param.label, field: param.label, ...paramLimitNumbers(param, key) }) : undefined;
  };

  return (
    <Dialog open={state.open} onOpenChange={(open) => {
      if (!open) handleCancel();
    }}>
      {/* Bounded (objectui#12080): a flex column at most 90vh tall, in which
          only the body below can give up height (`min-h-0`) and scroll, so the
          header and the footer always stay on screen.
          `break-words`, inherited by everything here, breaks a word too long
          for its line, such as an address in a help text (objectstack#43776).
          It needs a column that a word cannot widen, hence `grid-cols-1` on
          every grid of this dialog: a grid with no declared column is as wide
          as its longest word. */}
      <DialogContent
        ref={returnFocus.contentRef}
        className={cn('flex max-h-[90vh] flex-col break-words', isLongList && `sm:max-w-3xl ${DIALOG_VIEWPORT_GUTTER}`)}
        onOpenAutoFocus={initialFocus.onOpenAutoFocus}
        onCloseAutoFocus={(event) => {
          initialFocus.onCloseAutoFocus(event);
          returnFocus.onCloseAutoFocus(event);
        }}
      >
        <DialogHeader>
          <DialogTitle>{state.title || t('actionDialog.title')}</DialogTitle>
          {/* The action's declared notices, above the description (`ActionSchema.notices`). */}
          <ActionDialogNoticeList notices={state.notices} actionLabel={state.title} />
          {/* `whitespace-pre-line` so a description composed of more than one
              paragraph renders as authored. objectui#5178 puts an admin-override
              warning ahead of the action's declared description here; collapsed
              to one run-on paragraph the warning stops reading as a warning. */}
          <DialogDescription className="whitespace-pre-line">
            {/* The ban action's own description names what a person loses, so on
                an AI service account's row the host words it (objectstack#43870). */}
            {hostChrome?.agentRow
              ? t('console.banDialog.agentDescription')
              : state.description || t('actionDialog.description')}
          </DialogDescription>
        </DialogHeader>

        {/* The ONE scrolling region (objectui#12080). `-mx-6 px-6` runs it to
            the dialog's edges, so the scrollbar sits on the border and a
            control's focus ring is not clipped at the sides. */}
        <div
          className={cn('-mx-6 grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto px-6 py-4', isLongList && 'sm:grid-cols-2')}
          data-testid="action-param-body"
        >
          {/* The declared read first, then any host chrome (objectstack#31808). */}
          {preflightView && <PreflightPanel preflight={declaredPreflight} view={preflightView} />}
          {hostChrome && (
            // Keyed by the user: another user is another subject, never a
            // stale count carried over.
            <UserAssignedWorkPanel key={hostChrome.userId} userId={hostChrome.userId} agentRow={hostChrome.agentRow} />
          )}
          {dialogParams.map((rawParam) => {
            const param = {
              ...rawParam,
              label: pickLocalized(rawParam.label, language),
              helpText: rawParam.helpText != null
                ? fillHoles(pickLocalized(rawParam.helpText, language), state.interpolate)
                : rawParam.helpText,
              options: rawParam.options?.map((o) => ({ ...o, label: pickLocalized(o.label, language) })),
            };
            // The refusal comes FIRST — ahead of `paramToField()`, which would
            // otherwise build a widget from the placeholder type the resolver
            // fell back to (`6cc910b6d`).
            if (rawParam.unresolvedField) {
              return (
                <div key={param.name} className="grid grid-cols-1 gap-2">
                  <Label>{param.label}</Label>
                  <div
                    role="alert"
                    data-testid={`param-unresolved-${param.name}`}
                    className="grid grid-cols-1 gap-1 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive"
                  >
                    <p>{t('actionDialog.unresolvedParam')}</p>
                    {/* The locator is its own node rather than an interpolation
                        (`6cc910b6d`): `<object>.<field>` is an identifier, so
                        it must render verbatim in every locale, never be
                        re-ordered by a translator, and stay readable when the
                        surrounding sentence has not been translated yet. */}
                    <p className="font-mono">{rawParam.unresolvedField}</p>
                  </div>
                </div>
              );
            }
            // A seeded param is the preflight answer's to fill (objectstack#31808):
            // shown read-only like a carry-over, under its own hint, its value
            // the current answer's seed (`formValues`) and nothing else.
            if (seedNames.has(rawParam.name)) {
              // Optional and empty: nothing to show. A server refusal marked
              // on it still draws it, so the mark has a place.
              if (!param.required && isMissingValue(formValues[param.name]) && !errors[param.name]) return null;
              return (
                <LockedParam
                  key={param.name}
                  param={param}
                  value={formValues[param.name]}
                  record={formValues}
                  params={dialogParams}
                  hint={t('actionDialog.preflight.seededHint')}
                  // A mark from a Confirm made before the answer came is
                  // stale once the answer fills the value.
                  error={isMissingValue(formValues[param.name]) ? errorText(param) : undefined}
                />
              );
            }
            // A declared carry-over is shown, never collected (objectui#6246):
            // it returns before any editing control is built, so nothing but the
            // row seed ever writes its `values` entry.
            if (rawParam.carryOver) {
              return (
                <LockedParam
                  key={param.name}
                  param={param}
                  value={values[param.name]}
                  record={values}
                  params={dialogParams}
                  error={errorText(param)}
                />
              );
            }
            const field = paramToField(param);
            const Widget = getLazyFieldWidget(field.type);
            // Only upload widgets emit upload-in-progress; wiring the callback
            // to non-upload widgets would spread an unknown prop toward the DOM.
            // `avatar` joined when its pick started waiting on a network
            // upload (objectui#10785).
            const isUploadWidget = field.type === 'file' || field.type === 'image' || field.type === 'avatar';
            const uploadProps = isUploadWidget
              ? { onUploadingChange: (u: boolean) => setUploading((prev) => ({ ...prev, [param.name]: u })) }
              : {};
            // The dialog's own in-progress values ARE the record its option
            // predicates are resolved against (objectui#3765, maintainer ruling
            // 2026-08-11, Option B: "the dialog is a small form"). Until this
            // prop existed the dialog passed nothing, so `useCascadingOptions`
            // resolved the EMPTY record — and a `visibleWhen` written against a
            // sibling PARAM could never see the value the user had just picked
            // in this same dialog. The evaluator is untouched: this is the
            // supply half that was missing.
            //
            // ⚠️ This used to say the fall-through reached "`SchemaRendererContext`'s
            // `formValues` / `data` — the OUTER page's record". It did not, and
            // no host could have made it: `SchemaRendererContextType` declares
            // exactly `dataSource` / `debug` / `debugFlags` / `apiFetch`, so
            // that tail was unconditionally `{}` — unsettable, not merely
            // unset. It has since been retired under ADR-0049 enforce-or-remove
            // (objectui#7206), and `useCascadingOptions` now reads
            // `dependentValues ?? {}`. The fall-through reached `{}` then and
            // resolves `{}` now, which is why a predicate the dialog has no
            // param for comes back UNRESOLVABLE rather than resolved against
            // some outer record.
            //
            // Ruled cost, recorded rather than worked around: because a
            // supplied record wins that chain outright, a predicate naming a
            // ROW field the dialog has no param for (`record.owner_id`) does not
            // resolve against the host page here. It becomes unresolvable, which
            // `resolveVisibleOptions` fails OPEN — the option is offered, never
            // wrongly hidden. ⚠️ Measured, that cost is not a loss: the same
            // predicate was ALREADY unresolvable before this prop existed,
            // because the chain's tail could not reach a host record then
            // either. Merging the two records (`{ ...row, ...values }`) was
            // option C on the card and was NOT ruled: it invents a third scope
            // dialect that would have to be written into the contract first.
            //
            // ⭐ objectui#8672, ruling A — the record now reaches the
            // reference-bearing PICKERS too, not only the option widgets.
            // WHICH record the dialog holds was the measurement the ruling left
            // to the implementer, and the answer is that there is exactly one:
            // `values`, its own in-progress params. The grid's `#7165` shape
            // (`dependentValues={ctx.pendingRow ?? ctx.row}`) has a persisted
            // row to merge staged edits into; this dialog has no row at all —
            // it is not scoped to a record, its params ARE the record, and the
            // option widgets beside it have been resolved against that same
            // `values` since objectui#3765. So `values` is the dialog's whole
            // equivalent of `pendingRow ?? row`, with no second candidate to
            // rank against it.
            //
            // Before this, a lookup param declaring `dependsOn` rendered a
            // trigger that was disabled forever: `LookupField` reached the
            // context tail that objectui#7206 measured as unconditionally `{}`,
            // so `dependenciesMissing` could never clear and the prompt named a
            // field the user had already filled. ⛔ Nothing about the cascade
            // itself is implemented here — `LookupField`'s `dependentFilter`
            // chain was always live and host-independent; this line supplies
            // the one INPUT no host could otherwise deliver.
            const cascadeProps = paramNeedsDependentValues(field.type)
              ? { dependentValues: cascadeValues }
              : {};
            // A picker param that fell back to text for want of a declared
            // target keeps the "paste an ID" placeholder/help hints (objectstack-ai/objectstack#3405).
            //
            // WHICH params fell back is asked of the adapter that performs the
            // fallback — never restated here (objectui#5654). This line used to
            // carry its own literal over RAW spellings
            // (`param.type === 'lookup' || param.type === 'reference'`), a set
            // that was neither a subset nor a superset of the one that actually
            // degrades: `master_detail` degraded and got NO hints, while
            // `reference` was a hand-copy of an alias-table row this side of the
            // adapter never sees. One member set, answered once.
            //
            // The `field.type === 'text'` conjunct the two readers below used to
            // carry is subsumed, not dropped: it was their proxy for "did this
            // param degrade?", and the predicate answers that exactly — it is
            // true only when the `paramToField(param)` call above returned the
            // text fallback (equivalence pinned in `paramToField.test.ts`).
            const degradedPicker = paramDegradesWithoutTarget(param);
            if (field.type === 'select' && !field.placeholder) {
              field.placeholder = t('actionDialog.selectPlaceholder', { label: param.label });
            }
            if (degradedPicker && !field.placeholder) {
              field.placeholder = t('actionDialog.lookupPlaceholder', { label: param.label });
            }

            // Boolean → inline checkbox row (label sits beside the control
            // instead of above it; help text appears underneath).
            if (field.type === 'boolean') {
              return (
                <div key={param.name} className="grid grid-cols-1 gap-1" data-field={param.name}>
                  <div className="flex items-start gap-2">
                    <Suspense fallback={<div className="size-4 mt-0.5 animate-pulse rounded-sm bg-muted" aria-hidden="true" />}>
                      <Widget
                        // The HOST owns the control id (objectui#3962), exactly
                        // as the generic branch below does. Omitting it made
                        // this branch's `<Label htmlFor>` association IMPLICIT:
                        // it only resolved because `BooleanField`'s id fallback
                        // chain reaches `config.name`, which `paramToField`
                        // seeds from `param.name` — a host living off another
                        // package's fallback. Worse, a widget that receives no
                        // host id cannot know the host already rendered a label,
                        // so it emitted its own `sr-only` copy too, and two
                        // label elements referencing one control CONCATENATE
                        // into the accessible name (accname §2D): the checkbox
                        // announced "Confirm This Confirm This". Passing the id
                        // makes the association explicit and suppresses the
                        // duplicate (PR #3959's `emitOwnLabel = !hostId`).
                        id={param.name}
                        value={values[param.name] === true}
                        onChange={(checked: unknown) => updateValue(param.name, checked === true)}
                        field={field}
                        className="mt-0.5"
                        // Required is a STATE, so it rides the state channel to the
                        // control (objectui#3299, same shape as #3290/#3298). The
                        // widget's `toDomProps` whitelist forwards `aria-*` by
                        // prefix, so this lands on the rendered control. `|| undefined`
                        // so an optional param carries no attribute at all.
                        aria-required={param.required || undefined}
                      />
                    </Suspense>
                    <Label htmlFor={param.name} className="min-w-0 font-normal cursor-pointer">
                      {param.label}
                      {/* Visual-only: the state is announced via `aria-required` on
                          the control; without `aria-hidden` the bare `*` would fold
                          into the accessible name ("Label asterisk"). */}
                      {param.required && <span className="text-destructive ms-1" aria-hidden="true">*</span>}
                    </Label>
                  </div>
                  {errors[param.name] && (
                    <p className="text-xs text-destructive ms-6">{errorText(param)}</p>
                  )}
                  {param.helpText && (
                    <p className="whitespace-pre-line text-xs text-muted-foreground ms-6">{param.helpText}</p>
                  )}
                </div>
              );
            }

            return (
            <div key={param.name} className="grid grid-cols-1 gap-2" data-field={param.name}>
              <Label htmlFor={param.name}>
                {param.label}
                {/* Visual-only (objectui#3299): `aria-required` on the widget is
                    the announced channel; hiding the `*` keeps it out of the
                    control's accessible name. */}
                {param.required && <span className="text-destructive ms-1" aria-hidden="true">*</span>}
              </Label>

              <Suspense fallback={<WidgetFallback />}>
                <Widget
                  id={param.name}
                  value={values[param.name] ?? null}
                  onChange={(v: unknown) => updateValue(param.name, v)}
                  field={field}
                  className={errors[param.name] ? 'border-destructive' : ''}
                  // The widget's validation slot: it sets `aria-invalid` on its
                  // control. The message itself is drawn below, once.
                  error={errorText(param)}
                  // State channel for required (objectui#3299) — deliberately NOT
                  // the native `required` attribute (#3290 ruling: that would arm
                  // the browser's constraint-validation bubble alongside the
                  // dialog's own `requiredError` messages — two validators, one
                  // field). Widgets forward `aria-*` via their `toDomProps`
                  // whitelist, so this reaches the real control.
                  aria-required={param.required || undefined}
                  {...uploadProps}
                  {...cascadeProps}
                />
              </Suspense>

              {errors[param.name] && (
                <p className="text-xs text-destructive">{errorText(param)}</p>
              )}
              {param.helpText && (
                // Kept line breaks: a help text may give one line per option.
                <p className="whitespace-pre-line text-xs text-muted-foreground">{param.helpText}</p>
              )}
              {degradedPicker && !param.helpText && (
                <p className="text-xs text-muted-foreground">
                  {t('actionDialog.lookupHelpText')}
                </p>
              )}
            </div>
            );
          })}
        </div>

        {/* The refused run's own words (objectui#13161), outside the scrolling
            region so a long param list cannot scroll it out of view. */}
        {refusal && (
          <div
            role="alert"
            data-testid="action-param-refusal"
            className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive whitespace-pre-line"
          >
            <RefusalMessage text={refusal} lines={refusalLines} marked={refusalMarked} />
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" className="h-11 sm:h-10" onClick={handleCancel} disabled={submitting}>{state.cancelText || t('actionDialog.cancel')}</Button>
          <Button
            variant={state.destructive ? 'destructive' : undefined}
            className="h-11 sm:h-10"
            onClick={() => { void handleSubmit(); }}
            disabled={submitting || anyUploading || asksUnresolved}
            aria-busy={submitting || undefined}
          >
            {submitting && <Loader2 className="me-2 size-4 animate-spin" aria-hidden="true" />}
            {anyUploading ? t('actionDialog.uploading') : (state.submitText || t('actionDialog.confirm'))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
