/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * How the console STARTS a flow from a click, and which door it knocks on
 * (objectui#12037). Module-internal: the two flow-launch handlers —
 * `useConsoleActionRuntime`'s and `RecordDetailView`'s — call
 * {@link launchConsoleFlow}, and nothing outside this package can import it
 * (it is not re-exported from `utils/index` or the package entry).
 *
 * ## Two doors, chosen by a lookup, not a guess
 *
 * A flow can be started two ways, and they do not apply the same gates:
 *
 * - **the action door**, `POST /api/v1/actions/:object/:action` — the server
 *   resolves the DECLARED action by name and runs every gate the declaration
 *   carries before the flow starts: its `requiredPermissions` (ADR-0066 D4,
 *   whose UI half only hides the button), its activation switch, its param
 *   contract, and a caller-scoped load of the subject record;
 * - **the trigger route**, `POST /api/v1/automation/:flow/trigger` — starts a
 *   flow by name. Ruling A (objectstack-ai/objectstack#22424) refuses a
 *   non-system caller an elevated self-triggered flow there exactly as at the
 *   action door; nothing else about an action applies, because there is none.
 *
 * A click goes through the action door EXACTLY when its object and its `name`
 * resolve to a declared action of type `flow` with the same target, in the
 * object metadata the console already holds ({@link findDeclaredFlowAction}).
 * Every other flow click stays on the trigger route. That is not a fallback
 * for a door that failed: a flow start that names no declared action has no
 * action gate to apply, so the trigger route IS its door. The spec authors two
 * such starts on purpose (triage ruling B on objectui#12037):
 *
 * - an inline page `action:button` (and its `action:icon` / `action:group` /
 *   `action:menu` siblings) with `actionType: 'flow'` and a `target`, whose
 *   `name` is optional ("an inline page button is not a registered object
 *   action") or names no declared action;
 * - a dashboard header action `{ actionType: 'flow', actionUrl }`, which the
 *   dashboard renderer dispatches as `{ name: actionUrl, target: actionUrl }`.
 *
 * ⚠️ **What the lookup cannot see, said rather than assumed.** The object
 * metadata carries an object's own `actions[]`, which since `defineStack`'s
 * bound-action merge includes every `defineAction({ objectName })` declared
 * beside it. It does NOT carry an object-LESS declared action, nor a
 * standalone authored action row that no object definition embeds. A click on
 * either takes the trigger route — what every flow click did before this
 * module existed, so it is no regression, and the elevation refusal above
 * still holds for it. Seeing those would take a click-time `action` metadata
 * fetch, which this module deliberately does not make.
 *
 * ## Who owns which half of the door's exchange
 *
 * The `/actions` REQUEST belongs to `@object-ui/core`'s dispatcher —
 * `createServerActionHandler` owns name-only identity (ADR-0110 D1), the
 * `{ recordId, params }` body and the `_rowRecord` strip, and app-shell names
 * that route nowhere else (`actions-envelope.ratchet.test.ts`). Its ANSWER is
 * not an action envelope, though: it is the flow's `AutomationResult`, and it
 * is read by the flow rule (`interpretFlowResponse` / `judgeFlowLaunch`), so a
 * paused screen run still opens `FlowRunner`, a refused end still opens the
 * Close-only notice, and a `FLOW_FAILED` still prefers the author's
 * `errorMessage`. The dispatcher's own reading (`interpretActionResponse`) has
 * none of those arms, so the transport is injected and the raw answer is read
 * here; the dispatcher's `ActionResult` is used only when no answer arrived.
 *
 * ## The one toast a launch speaks itself (objectui#12274)
 *
 * A run that goes straight through is closed by the ActionRunner's success
 * toast, which knows the action's copy and its own default and nothing else.
 * When the flow's own `successMessage` is the copy the run closes with — the
 * action declares none — the judgement says so (`successToast`, with a
 * `silent` result), and it is spoken here, once for both hosts, the way
 * `FlowRunner` speaks a paused run's closing copy. Which copy wins is not
 * decided here: see `flowSuccessCopy` in `utils/flowResponse`.
 *
 * ## A run that waits off screen is told as waiting (objectstack#44726)
 *
 * A run paused with no screen has not completed. The invoking action's
 * `successMessage` still speaks, through the ActionRunner, since its author
 * wrote it for what the click starts (`flowWaitingCopy` in
 * `utils/flowResponse`). Without one, or when the dispatch turns that toast off
 * (a per-record bulk run does), {@link announceFlowWaiting} says that the run
 * goes on later, and `FlowRunner` speaks the same sentence through it when a
 * resume ends in such a pause. Both name the flow by
 * {@link displayFlowLabel}, the one label rule. The launch hosts hand over no
 * i18next instance, so a launch reads the one react-i18next holds
 * (`activeTranslationResources`).
 *
 * ## The flow's own toasts reach the user in their language (objectstack#28054)
 *
 * The engine renders the flow's `successMessage` and `errorMessage` and picks
 * their `flows.FLOW.*` translations in the run's locale, so a launch speaks
 * them as served, exactly as a paused run's runner does. It is handed the
 * host's active language only for the permission line a refused write reads
 * (`interpretFlowResponse`).
 */

import { toast } from 'sonner';
import { createServerActionHandler, readActionPayload } from '@object-ui/core';
import type { ActionContext, ActionDef, ActionResult, ServerActionFetch, ServerActionHandler } from '@object-ui/core';
import {
  asDroppedFieldsNotice,
  isWireDroppedFieldsEntry,
  type DroppedFieldsNotice,
  type ObjectStackAdapter,
} from '@object-ui/data-objectstack';
import {
  activeFlowsBundle,
  activeTranslationResources,
  flowsResolveOptions,
  type TranslationResourceReader,
} from '@object-ui/i18n';
import { translateFlow } from '@objectstack/spec/browser-safe';
import type { ResolveOptions, TranslationBundle } from '@objectstack/spec/system';
import {
  emitWriteWarning,
  type FieldLabelFn,
  type TranslateFn,
  type WriteWarningSink,
} from '../providers/writeWarningToast.js';
import { interpretFlowResponse, judgeFlowLaunch, refusedWriteReason, type FlowLaunchJudgement } from './flowResponse.js';

/*
 * ## The ONE reader of a flow run's `droppedFields` (objectstack#33009, the
 * console half of objectstack#32861)
 *
 * A flow's `update_record` / `create_record` step that writes a field the data
 * engine will not store (the #32666 case: 「提交审批」 writes `status`, which
 * is `readonly: true`) used to lose the value in silence: the step succeeded,
 * the run answered success, the record stayed 「草稿」 and the person who
 * clicked saw nothing. The run's answer now names those fields
 * (`AutomationResult.droppedFields`, objectstack#32861): the data engine's own
 * `DroppedFieldsEvent`s, one per object and reason, set only when a field was
 * dropped. {@link announceFlowDroppedFields} turns that member into the
 * same warning toast a record save shows for the same strip.
 *
 * Three hosts read a flow answer and all three come through here: the two
 * launch handlers (`useConsoleActionRuntime`, `RecordDetailView`) through
 * `launchConsoleFlow`, and `FlowRunner`'s resume of a paused screen run, whose
 * terminal answer is where a write after the pause reports its drop.
 *
 * - **Parse**: `@object-ui/data-objectstack`'s own wire gate and parser
 *   (`isWireDroppedFieldsEntry`, `asDroppedFieldsNotice`), with its skew arm
 *   for a `reason` this bundle's spec pin cannot name. ⛔ Never a second copy.
 * - **Speak**: `writeWarningToast.emitWriteWarning`, the record save's own
 *   message — the same title, the same per-reason sentence, the same field
 *   labels. The flow DID write the record, so its "Saved — but some fields did
 *   not take effect" title is true here too.
 * - **Labels**: from the host's `dataSource`, which in the console IS the
 *   `ObjectStackAdapter` (`useAdapter()`, cached `getObjectSchema`), so the
 *   label path is the one `AdapterProvider` hands the save toast. Each host
 *   already holds it (it is what renders its forms), so no host gains a new
 *   dependency. A data source without `getObjectSchema` (a test stub) names
 *   fields by api name, which is still the truthful answer.
 *
 * One event per object: a flow can write any object, and a label is looked up
 * on the object the entry names. Folding a second object's fields under the
 * clicked record's object would label `status` with that object's `status`.
 *
 * A PRESENT member is a drop; an ABSENT one is not proof of none (a child run
 * that failed hands none up), so nothing here ever says "every field was
 * written".
 */

/**
 * What an entry whose wire `object` is missing is attributed to: nothing.
 * The spec requires `object`, so only an off-spec answer reaches this; a flow
 * can write any object, so the clicked record's object would be a guess.
 * Falsy on purpose: `emitWriteWarning` skips the label lookup for an empty
 * resource and names the fields by api name.
 */
const UNATTRIBUTED_FLOW_DROP = '';

/** What the hosts hand the reader: the translator, the label convention, the data source. */
export interface FlowDroppedFieldsContext {
  t: TranslateFn;
  fieldLabel: FieldLabelFn;
  /** The host's data source; read for `getObjectSchema` only. */
  dataSource: unknown;
}

/**
 * {@link FlowDroppedFieldsContext} with the label convention of an object
 * (`useObjectLabel().objectLabel`): what a run's refused records are named
 * with too (objectstack#46716).
 */
export interface FlowWriteNoticeContext extends FlowDroppedFieldsContext {
  objectLabel: (objectDef: { name: string; label: string }) => string;
}

/**
 * The parsed `droppedFields` of a flow answer (`{ success, data: AutomationResult }`),
 * in wire order; empty when the answer carries none.
 */
export function flowAnswerDroppedFields(json: unknown): DroppedFieldsNotice[] {
  return parseDroppedFields((json as { data?: { droppedFields?: unknown } } | null | undefined)?.data?.droppedFields);
}

/**
 * An answer's `droppedFields` member, parsed, in wire order; empty when it is
 * absent or not an array. The ONE parse every answer reader here goes
 * through: a flow run's (`AutomationResult.droppedFields`) and a declarative
 * update action's (objectstack#38103), both the data engine's own events.
 */
function parseDroppedFields(wire: unknown): DroppedFieldsNotice[] {
  if (!Array.isArray(wire)) return [];
  return wire
    .filter(isWireDroppedFieldsEntry)
    .map((e) => asDroppedFieldsNotice(e, UNATTRIBUTED_FLOW_DROP));
}

function schemaSource(dataSource: unknown): Pick<ObjectStackAdapter, 'getObjectSchema'> | null {
  const ds = dataSource as { getObjectSchema?: unknown } | null | undefined;
  return ds && typeof ds.getObjectSchema === 'function'
    ? (ds as Pick<ObjectStackAdapter, 'getObjectSchema'>)
    : null;
}

/**
 * Warn the person who started the run about every field its write steps
 * dropped: one `emitWriteWarning` per object, nothing when the answer names
 * none. Never throws — the run already happened, and a failed label lookup
 * must not turn it into an error.
 */
export async function announceFlowDroppedFields(
  json: unknown,
  ctx: FlowDroppedFieldsContext,
  sink: WriteWarningSink = toast,
): Promise<void> {
  await announceDroppedFields(flowAnswerDroppedFields(json), ctx, sink);
}

/** The object and the numbers of one `refusedWrites` entry the toast shows, and its reason. */
interface RefusedWritesNotice {
  object: string;
  total: number;
  refused: number;
  first: unknown;
}

/**
 * The `refusedWrites` of a flow answer, in wire order: the entries whose
 * object and two numbers can be shown. The body is parsed JSON the type system
 * has not vouched for, so an entry without them is left out, never shown with
 * a hole.
 */
function flowAnswerRefusedWrites(json: unknown): RefusedWritesNotice[] {
  const wire = (json as { data?: { refusedWrites?: unknown } } | null | undefined)?.data?.refusedWrites;
  if (!Array.isArray(wire)) return [];
  return wire.filter((e): e is RefusedWritesNotice =>
    typeof e?.object === 'string' && e.object !== '' && Number.isInteger(e?.total) && Number.isInteger(e?.refused) && e.refused > 0);
}

/**
 * The name the reader knows an object by: its label in their language, from the
 * host's data source, or its API name where that cannot be read.
 */
async function objectLabelOf(name: string, ctx: Pick<FlowWriteNoticeContext, 'objectLabel' | 'dataSource'>): Promise<string> {
  let label: unknown;
  try {
    label = (await schemaSource(ctx.dataSource)?.getObjectSchema(name) as { label?: unknown } | undefined)?.label;
  } catch {
    // Metadata unreachable: the API name is still a truthful answer.
  }
  return ctx.objectLabel({ name, label: typeof label === 'string' && label ? label : name });
}

/**
 * Tell the person who started the run how many of its records were not
 * created, and why (`AutomationResult.refusedWrites`, objectstack#46716). A
 * step that creates a list of records succeeds when some, or all, of them are
 * refused, and the run answers success, so its success toast alone reads as
 * if every record were there.
 *
 * One warning per object, which it names, beside the answer's own toast. The
 * reason is the
 * FIRST refusal's, by the rule a failed run's reason follows
 * ({@link refusedWriteReason}); with more than one record refused the text says
 * that it is the first one's, because the others can have another reason. An
 * entry without a coded refusal shows the numbers alone.
 *
 * Same hosts and same silence as {@link announceFlowDroppedFields}: an absent
 * member is not proof that every record was created, and nothing here says so.
 * Never throws.
 */
export async function announceFlowRefusedWrites(
  json: unknown,
  ctx: Pick<FlowWriteNoticeContext, 't' | 'objectLabel' | 'dataSource'> & { language: string },
  sink: Pick<WriteWarningSink, 'warning'> = toast,
): Promise<void> {
  const { t, language } = ctx;
  for (const { object, total, refused, first } of flowAnswerRefusedWrites(json)) {
    const reason = refusedWriteReason(first, language);
    const title = t('flowRunner.recordsNotCreated', {
      object: await objectLabelOf(object, ctx),
      refused,
      total,
      defaultValue: 'Records not created ({{object}}): {{refused}} of {{total}}',
    });
    if (reason === undefined) sink.warning(title);
    else {
      sink.warning(title, {
        description: refused === 1
          ? reason
          : t('flowRunner.firstRefusedRecord', { reason, defaultValue: 'The first one: {{reason}}' }),
      });
    }
  }
}

/**
 * The reader both answer kinds speak through: one `emitWriteWarning` per
 * object the notices name, nothing when there are none. Never throws.
 */
async function announceDroppedFields(
  notices: readonly DroppedFieldsNotice[],
  ctx: FlowDroppedFieldsContext,
  sink: WriteWarningSink,
): Promise<void> {
  const byObject = new Map<string, DroppedFieldsNotice[]>();
  for (const notice of notices) {
    const object = notice.object ?? UNATTRIBUTED_FLOW_DROP;
    byObject.set(object, [...(byObject.get(object) ?? []), notice]);
  }
  const adapter = schemaSource(ctx.dataSource);
  for (const [object, droppedFields] of byObject) {
    try {
      await emitWriteWarning(
        // `operation` is required by the event type and read only by a record
        // save surface's answer-warnings claim, which a flow event (no
        // `warnings`, no `notice`) never reaches; the toast does not show it.
        { operation: 'update', resource: object, droppedFields },
        ctx.t,
        adapter,
        ctx.fieldLabel,
        sink,
      );
    } catch (err) {
      console.warn('flowLaunch: could not announce dropped fields', err);
    }
  }
}

/**
 * A host's server-action handler that also warns about the fields a
 * declarative update action's write did not store (objectstack#38103).
 *
 * An `operation: 'update'` action's answer carries the data write's
 * `droppedFields` (the engine's own events, the member a record save's answer
 * carries) when the engine stripped a field from the action's `patch`. The
 * person who clicked is warned with the record save's own stripped-fields
 * toast ("Saved — but some fields did not take effect"), beside the action's
 * own toast and never folded into it — the same second toast a record save and
 * a flow button raise, whatever the action's `toast` settings say, because the
 * author's switch is about the success message, not about a value that was
 * lost. Not on a failed dispatch, and not for any other action: only the
 * update answer declares the member, so a script's own `droppedFields` key is
 * never read as one.
 *
 * `ctx` is a thunk so the host's live translator, label convention and data
 * source are read per dispatch while the handler instance stays stable. The
 * handler's members (`refuseBeforeInput`) are kept.
 */
export function withAnnouncedUpdateDroppedFields(
  handler: ServerActionHandler,
  ctx: () => FlowDroppedFieldsContext,
  sink: WriteWarningSink = toast,
): ServerActionHandler {
  const wrapped = async (action: ActionDef, context?: ActionContext): Promise<ActionResult> => {
    const result = await handler(action, context);
    if (result.success && action.operation === 'update') {
      const payload = readActionPayload(result.data) as { droppedFields?: unknown } | null | undefined;
      const notices = parseDroppedFields(payload && typeof payload === 'object' ? payload.droppedFields : undefined);
      // Not awaited: the label lookup must not hold the click's outcome, and
      // the reader never rejects.
      if (notices.length > 0) void announceDroppedFields(notices, ctx(), sink);
    }
    return result;
  };
  return Object.assign(wrapped, { refuseBeforeInput: handler.refuseBeforeInput });
}

/**
 * The name the user reads for the flow (objectui#11092 — see `FlowRunner`'s
 * header): the active language's `flows.<flow>.label`, then the served
 * `flowLabel`, then `flowName`. `translateFlow` takes the first two steps:
 * handed the served label as the authored one, it answers the bundle's string
 * where the bundle has one and that label otherwise.
 */
export function displayFlowLabel(
  flowName: string,
  flowLabel: string | undefined,
  bundle: TranslationBundle | undefined,
  resolveOptions: ResolveOptions,
): string {
  return translateFlow({ name: flowName, label: flowLabel }, bundle, resolveOptions).label || flowName;
}

/**
 * Tell the person who started or resumed a run that it is not finished: it
 * waits, and continues when the wait is over (objectstack#44726). Information,
 * not success. What it waits for is not on the answer (a timer, a signal, a
 * person), so the sentence promises no time and names no cause.
 *
 * One toast per flow at a time (`id`): a per-record bulk run that leaves many
 * runs waiting says it once.
 */
export function announceFlowWaiting(input: {
  t: TranslateFn;
  /** The tree the flow's translated label is read from. */
  resources: TranslationResourceReader | undefined;
  language: string;
  flowName: string;
  flowLabel: string | undefined;
}): void {
  const { t, resources, language, flowName, flowLabel } = input;
  const bundle = activeFlowsBundle(resources, language, flowName);
  toast.info(
    t('flowRunner.waiting', {
      flow: displayFlowLabel(flowName, flowLabel, bundle, flowsResolveOptions(resources, language, flowName)),
      defaultValue: 'Flow "{{flow}}" is not finished yet. It is waiting, and will continue when the wait is over.',
    }),
    { id: `flow-waiting:${flowName}` },
  );
}

/** The door a flow click went through. */
export type ConsoleFlowLaunchDoor = 'action' | 'trigger';

/** The keys of a declared action the lookup reads. */
interface DeclaredActionShape {
  name?: unknown;
  type?: unknown;
  target?: unknown;
}

/**
 * The declared action a flow click names, or `undefined` when it names none.
 *
 * A match needs all four: the object is in `objects`, it declares an action
 * of this `name`, that action's `type` is `'flow'`, and its `target` is the
 * flow the click would start. A same-named action of another type, or one
 * aimed at another flow, is not the click's declaration — routing the click
 * to it would run something the click did not ask for.
 */
export function findDeclaredFlowAction(
  objects: readonly unknown[] | undefined,
  objectName: string | undefined,
  actionName: string | undefined,
  flowName: string,
): (DeclaredActionShape & { name: string; target: string }) | undefined {
  if (!objectName || !actionName || !Array.isArray(objects)) return undefined;
  const objectDef = objects.find(
    (o) => (o as { name?: unknown } | null | undefined)?.name === objectName,
  ) as { actions?: unknown } | undefined;
  const actions: unknown[] = Array.isArray(objectDef?.actions) ? objectDef.actions : [];
  const declared = actions.find(
    (a) => (a as DeclaredActionShape | null | undefined)?.name === actionName,
  ) as DeclaredActionShape | undefined;
  if (!declared || declared.type !== 'flow' || declared.target !== flowName) return undefined;
  return declared as DeclaredActionShape & { name: string; target: string };
}

export interface ConsoleFlowLaunchInput {
  /** The host's authenticated transport. */
  fetch: ServerActionFetch;
  baseUrl: string;
  /** The clicked action. Its flow is `target`, else its `name`. */
  action: ActionDef;
  /** The object the click acts on — the action's own, else the host's. */
  objectName: string | undefined;
  /** The record the click acts on, already resolved by the host. */
  recordId: unknown;
  /** The trigger route's params bag, `_rowRecord` already stripped. */
  triggerParams: Record<string, unknown>;
  /** The object metadata the host already holds. */
  objects: readonly unknown[] | undefined;
  /** The host's active language, which a refused write's permission line is read in. */
  language: string;
  /**
   * What the run's `droppedFields` and `refusedWrites` warnings are spoken
   * with: the host's `t`, its label conventions and its data source
   * (objectstack#33009, objectstack#46716).
   */
  droppedFields: FlowWriteNoticeContext;
}

export interface ConsoleFlowLaunch<S = unknown> {
  door: ConsoleFlowLaunchDoor;
  /**
   * The flow the run belongs to — what `FlowRunner` resumes it under. On the
   * action door it is the declaration's `target`, which the lookup required to
   * equal the click's flow.
   */
  flowName: string;
  judged: FlowLaunchJudgement<S>;
}

/**
 * Hand the launch back to its host, first speaking the success toast the
 * ActionRunner cannot (see the header), or that the run waits off screen, when
 * the runner has no action copy to speak for it (objectstack#44726). The result
 * is `silent` whenever `successToast` or `waiting` is set, so the user reads one
 * toast either way.
 *
 * Then the answer's `droppedFields` (objectstack#33009): a write step that
 * dropped a read-only field ran and the run succeeded, so the user is warned
 * beside the success, not instead of it. Not on a failed launch: its toast
 * says the run failed, and "saved, but" beside it would contradict it.
 *
 * And its `refusedWrites` (objectstack#46716), by the same rule: the run
 * succeeded and some of the records it was to create were not created.
 */
function settled<S>(
  launch: ConsoleFlowLaunch<S>,
  json: unknown,
  droppedFields: FlowWriteNoticeContext,
  language: string,
): ConsoleFlowLaunch<S> {
  if (launch.judged.successToast) toast.success(launch.judged.successToast);
  if (launch.judged.waiting) {
    announceFlowWaiting({
      t: droppedFields.t,
      resources: activeTranslationResources(),
      language,
      flowName: launch.flowName,
      flowLabel: launch.judged.waiting.flowLabel,
    });
  }
  // Not awaited: the label lookup must not hold the click's outcome (or its
  // refresh), and the reader never rejects.
  if (launch.judged.result.success !== false) {
    void announceFlowDroppedFields(json, droppedFields);
    void announceFlowRefusedWrites(json, { ...droppedFields, language });
  }
  return withHandOffVerdict(launch);
}

/**
 * A run handed off to a follow-up answers which hand-off it was on its result,
 * beside the follow-up that opens the host's surface: a run that ended `refused` carries
 * `ActionResult.refusal`, and a run that paused at a screen carries
 * `ActionResult.paused` (objectstack#36931). The judged results of those two
 * arms are byte for byte the same `{ success, silent, handedOff }`, so without
 * the member a caller that counts outcomes (the grid's per-record bulk
 * fan-out) could tell neither from a completed run: a refused record would
 * read as done, and so would one whose run still waits at a screen. A run that
 * waits off screen (objectstack#44726) has no follow-up and carries neither:
 * `judgeFlowLaunch` marks its result `ActionResult.waiting` (objectstack#48595).
 */
function withHandOffVerdict<S>(launch: ConsoleFlowLaunch<S>): ConsoleFlowLaunch<S> {
  const followUp = launch.judged.followUp;
  const verdict = followUp?.kind === 'refusal'
    ? { refusal: { message: followUp.message } }
    : followUp?.kind === 'screen'
      ? { paused: { runId: followUp.runId } }
      : undefined;
  if (!verdict) return launch;
  return {
    ...launch,
    judged: { ...launch.judged, result: { ...launch.judged.result, ...verdict } },
  };
}

/** Start the flow a click names, through the door {@link findDeclaredFlowAction} picks. */
export async function launchConsoleFlow<S = unknown>(
  input: ConsoleFlowLaunchInput,
): Promise<ConsoleFlowLaunch<S>> {
  const { action, objectName, recordId, baseUrl } = input;
  const clickedFlow = String(action.target || action.name || '');
  const declared = findDeclaredFlowAction(input.objects, objectName, action.name, clickedFlow);

  if (declared) {
    const flowName = declared.target;
    let answered: { res: { ok: boolean; status: number }; json: unknown } | undefined;
    const keepAnswer: ServerActionFetch = async (url, init) => {
      const res = await input.fetch(url, init);
      const json = await res.json().catch(() => null);
      answered = { res: { ok: res.ok, status: res.status }, json };
      return { ok: res.ok, status: res.status, json: async () => json };
    };
    const dispatch = createServerActionHandler({
      fetch: keepAnswer,
      baseUrl,
      // The host already resolved the record (its own selection and
      // record-page rules); the dispatcher must not re-derive it.
      resolveRecordId: () => ({ recordId }),
    });
    const dispatched: ActionResult = await dispatch({ ...action, objectName });
    if (!answered) {
      return { door: 'action', flowName, judged: { result: dispatched, refresh: false } };
    }
    return settled({
      door: 'action',
      flowName,
      judged: judgeFlowLaunch(
        interpretFlowResponse<S>(answered.res, answered.json, `Flow "${flowName}"`, input.language),
        action.refreshAfter,
        action.successMessage,
        action.toast?.showOnSuccess,
      ),
    }, answered.json, input.droppedFields, input.language);
  }

  const res = await input.fetch(
    `${baseUrl}/api/v1/automation/${encodeURIComponent(clickedFlow)}/trigger`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recordId, objectName, params: input.triggerParams }),
    },
  );
  const json = await res.json().catch(() => null);
  return settled({
    door: 'trigger',
    flowName: clickedFlow,
    judged: judgeFlowLaunch(
      interpretFlowResponse<S>(res, json, `Flow "${clickedFlow}"`, input.language),
      action.refreshAfter,
      action.successMessage,
      action.toast?.showOnSuccess,
    ),
  }, json, input.droppedFields, input.language);
}
