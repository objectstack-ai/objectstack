/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * InlineEditSaveBar — the record-level sticky Save/Cancel bar for inline edit
 * (objectui#2407 P1). Reads the shared `InlineEditContext` (draft / editing /
 * saving / error) and commits the WHOLE draft in ONE atomic write, so
 * cross-field validation runs against a consistent record instead of the old
 * per-field save-on-blur loop.
 *
 * Two persistence modes:
 *   - **DataSource mode** (record page): one `dataSource.update(obj, id, draft,
 *     { ifMatch: data.updated_at })` → `refresh()`. A `409 CONCURRENT_UPDATE`
 *     opens `<ConcurrentUpdateDialog>` (reload / overwrite), reusing the OCC UX
 *     that previously lived in `record:details`.
 *   - **Callback mode** (standalone drawer): loops a caller-supplied
 *     `onFieldSave(field, value)` over the draft, preserving the drawer's
 *     existing per-field persistence contract with plugin-gantt/calendar/kanban.
 *     The one exception is a draft that makes other fields required
 *     (objectstack#35995): see `handleSave`.
 *
 * While the session is active the bar also owns the record-level keyboard
 * shortcuts (objectui#2572): **Esc** cancels (when no popover/dialog is open
 * over the session) and **Cmd/Ctrl+Enter** saves — both respecting
 * `saving`/`locked`. In a record pane (the side preview's drawer) the session
 * owns the pane's Esc too (objectstack#36472): the first Esc ends the edit and
 * the pane stays open, as the full page does.
 *
 * The bar renders nothing unless the record is actively being edited.
 *
 * ## Validation authority on this surface: the SERVER (objectui#6868)
 *
 * ⚖️ Ruled by the maintainer on 2026-08-31 (decision batch #13, on
 * https://github.com/objectstack-ai/objectui/issues/6868). Recorded here
 * because, until that ruling, the inline-edit surface's lack of client-side
 * validation was an ABSENCE, and an absence and a decision look identical in
 * code. This comment is the difference.
 *
 * The ruling, in its own words:
 *
 *   1. 正式记录:行内编辑面的校验权威是**服务端**…此前这是一个「缺席」,现在是
 *      一个「决定」——在相应模块注释写明并指向本裁定。
 *   2. 交付物:把服务端 `VALIDATION_FAILED` 拒绝**映射为就地字段提示**(拒绝信息
 *      已含字段与规则,缺的只是呈现层)——用户不再看到原始服务器错误。
 *   3. ⛔ 不抽取共享求值器。
 *   4. ⛔ 照旧不写第二套校验实现——服务端是唯一规则源,前端只做呈现。
 *
 * What that means for anyone editing this module:
 *
 *   - ⛔ Do NOT add a client-side rule evaluator here, and do NOT call
 *     `buildValidationRules` from this surface. The form surface's producer
 *     emits a react-hook-form rule DESCRIPTOR, not a verdict; RHF is the only
 *     evaluator in the repo, and this package depends on neither. Wiring one
 *     up would create a second rule source that can disagree with the server —
 *     which is precisely how AI-authored metadata gets a green form and a
 *     rejected write.
 *   - ✅ DO present what the server already decided. The refusal envelope is
 *     field-scoped: `@objectstack/objectql`'s validators throw
 *     `VALIDATION_FAILED` with `fields[]`, and `@object-ui/react`'s
 *     `extractFieldErrors` is the ONE in-repo normaliser for it (the same one
 *     `form.tsx` uses). This module reads that normaliser and renders per-field
 *     reasons; it never re-derives a rule.
 *
 * The rule kinds the engine refuses on this surface were measured on a real
 * ObjectQL engine before the ruling: `required` (empty AND null), `minLength`,
 * `maxLength`, `email`, `url`, `min`, `max` — every one a `VALIDATION_FAILED`
 * with the prior value left in storage. So no invalid value reachable here
 * survives the write; the only defect was the SHAPE of the refusal the user saw.
 */

import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { Check, X, Loader2 } from 'lucide-react';
import {
  useInlineEdit,
  useOpenRowEdit,
  usePredicateScope,
  useRecordContext,
  useSafeFieldLabel,
  declaredUserMessage,
  extractFieldErrors,
  extractWriteErrorMessage,
  notExecutedSaveMessage,
  isExternalWriteRefusal,
  apiMethodRefusalMessage,
  serverFaultMessage,
  type WriteFieldError,
} from '@object-ui/react';
import { useLocalization, useObjectLabel } from '@object-ui/i18n';
import { fieldReadOnlyByHand, getRecordDisplayName, resolveFieldAffordance, withObjectUnitCode, writePastMovedTotals } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import {
  amountRefusals,
  collectRequiredWhenPromptFields,
  hasFieldEditWidget,
  RequiredFieldsDialog,
  UploadInFlightNotice,
  type RequiredFieldsDialogField,
  type RequiredWhenPromptField,
} from '@object-ui/fields';
import { isComputedDetailField } from './fieldEnrichment';
import { draftToWrite } from './fieldPredicateVisibility';
import { NON_EDITABLE_SYSTEM_FIELDS } from './systemFields';
import { useDetailTranslation } from './useDetailTranslation';
import { useInlineEditUploadGate } from './inlineEditUploadGate';
import {
  ConcurrentUpdateDialog,
  isConcurrentUpdateError,
  type ConcurrentUpdateConflict,
} from './ConcurrentUpdateDialog';

export interface InlineEditSaveBarProps {
  /** DataSource for the atomic-update path (record page). */
  dataSource?: any;
  /** Object machine name for the atomic-update path. */
  objectName?: string;
  /** Record id for the atomic-update path. */
  recordId?: string | number | null;
  /** Current server record — supplies `updated_at` for the OCC `ifMatch` token. */
  data?: any;
  /** Re-fetch the record after a successful save / reload. */
  refresh?: () => void | Promise<void>;
  /**
   * Map a field machine name to a user-facing label. Optional: without it (or
   * where it resolves none) the bar labels a field from the record context's
   * object — see `labelForField`.
   */
  fieldLabelFor?: (name: string) => string | undefined;
  /**
   * Callback-persistence mode (drawer): when provided, the save loops this
   * per-field callback over the draft instead of issuing a DataSource update.
   * Takes precedence over the DataSource path — except for a draft that makes
   * other fields required (objectstack#35995): when the DataSource props are
   * given too, that draft asks for the fields and writes the draft and the
   * typed values in ONE guarded DataSource update, as the record page does.
   */
  onFieldSave?: (field: string, value: any) => void | Promise<void>;
  /** When true, disables Save and shows a lock hint (e.g. approval-locked). */
  locked?: boolean;
  /** Tooltip/label explaining why the record is locked. */
  lockedHint?: string;
  className?: string;
  /**
   * How the session is committed (objectstack#36475).
   *
   * - `bar` (default) — the sticky Save / Cancel bar, with the session's
   *   Cmd/Ctrl+Enter and Esc shortcuts.
   * - `field` — the session edits ONE field of the record page in place
   *   (`FieldInPlaceEditor`): no bar and no shortcuts are drawn, because the
   *   field's editor saves on Enter or a click elsewhere and owns Esc. Every
   *   write behaviour stays this component's: the one guarded update, the
   *   refusal attributed per field, the 409 dialog and the fill-in dialog for
   *   a value that makes other fields required.
   */
  face?: 'bar' | 'field';
  /**
   * For a `field` face host, which draws the session's `error` itself: told
   * the line when a save met a starting environment that executed nothing
   * (objectstack#43218), and `null` for any other refusal, so the host can
   * draw it as a warning instead of a failure.
   */
  onNotExecuted?: (notice: string | null) => void;
  /**
   * Receives this bar's save, for a `field` face host to call when its editor
   * is done. Called with a draft, the save writes that draft instead of the
   * session's: a pick that saves at once hands its value over before the
   * session's own state has caught up with it.
   */
  saveRef?: React.MutableRefObject<InlineEditSave | null>;
}

/** The save an {@link InlineEditSaveBar} hands its `field` face host. */
export type InlineEditSave = (draft?: Record<string, unknown>) => Promise<void>;

/**
 * The shape `isConcurrentUpdateError` narrows to, DERIVED from the predicate
 * rather than restated here (objectui#6477).
 *
 * `buildConflict` below is that predicate's ONLY in-repo consumer, and it used
 * to take `err: any` — which discarded the narrowing one line after the call
 * site drew it, so the predicate's return type reached no typed consumer at
 * all. objectui#6421 / PR #6474 had just made that return type honest
 * (`code?: 'CONCURRENT_UPDATE'`, optional because the `name` limb carries no
 * `code`); this alias is what makes something listen.
 *
 * Derived, not copied, on purpose: a restated literal shape is a second
 * declaration that drifts silently, and the two disagreeing is exactly the
 * failure this card was opened to rule out. Written this way the compiler
 * re-checks every read in `buildConflict` against whatever the predicate
 * currently promises, so a future narrowing that stops covering
 * `currentRecord` / `currentVersion` is a red build here rather than a fresh
 * `any`.
 */
/**
 * A draft waiting on the fill-in dialog (objectstack#35956). `ifMatch` is
 * present only for the callback mode (objectstack#35995): the version its edit
 * session began on, which guards the combined write. The atomic mode reads the
 * record's version when Save is pressed, as its plain Save does.
 */
interface RequiredAsk {
  draft: Record<string, unknown>;
  fields: RequiredWhenPromptField[];
  ifMatch?: string | undefined;
}

type NarrowedBy<F> = F extends (arg: unknown) => arg is infer N ? N : never;
type ConcurrentUpdateErrorShape = NarrowedBy<typeof isConcurrentUpdateError>;

/**
 * Signature of the module-local `buildConflict` callback. Exported as a TYPE
 * only, for its pin test to reach — the callback itself stays inside the
 * component. Deliberately NOT re-exported from `src/index.tsx`, which lists
 * every published name explicitly, so the package surface is unchanged.
 */
export type BuildConflict = (
  draft: Record<string, any>,
  err: ConcurrentUpdateErrorShape,
) => ConcurrentUpdateConflict;

/**
 * Strip noisy backend prefixes so the inline error reads cleanly.
 *
 * The LAST-RESORT channel since objectui#6868: it is what the user sees only
 * when the refusal is not field-scoped (a transport failure, a permission
 * denial, a bare `Error`). A `VALIDATION_FAILED` never reaches it — that path
 * goes through {@link attributeInlineRefusal} and renders per field.
 */
function cleanError(err: any): string {
  const raw = err?.message || err?.error || String(err ?? 'Save failed');
  return String(raw)
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/^[A-Z][A-Z0-9_]+:\s*/, '');
}

/**
 * The whole refusal as one sentence: the one the server marked for the person
 * where it carries one (`declaredUserMessage`, the reader the New and Edit
 * forms ask first), else {@link cleanError}'s text.
 */
function refusalSentence(err: unknown): string {
  return declaredUserMessage(err) ?? cleanError(err);
}

/**
 * Attribute a rejected inline save to the FIELDS it is about, or answer `null`
 * when it is not field-scoped (objectui#6868 deliverable 2).
 *
 * Two sources, in strict order, and neither of them guesses:
 *
 *  1. **The envelope.** `extractFieldErrors` — `@object-ui/react`'s single
 *     in-repo normaliser, the same one `form.tsx` reads — accepts the three
 *     shapes a `VALIDATION_FAILED` can arrive in (`validationErrors` from
 *     `@object-ui/data-objectstack`'s re-wrap, `details.fields` from the raw
 *     `@objectstack/client` error, or a bare `fields`) and drops any entry with
 *     no usable `field`. That drop is the point: a wrong mark on an innocent
 *     input is worse than the undirected string it replaces. This is the ONLY
 *     source for the DataSource path, whose write is one atomic multi-key
 *     update — nothing else there can say which key the server refused.
 *
 *  2. **The call shape, in callback mode only.** The drawer's persistence
 *     contract loops `onFieldSave(field, value)` one field at a time, so a
 *     rejection from that call belongs to that field by CONSTRUCTION, not by
 *     inference — the write in flight carried exactly one key. `inFlightField`
 *     is passed only from that loop; the atomic path passes `undefined`, so a
 *     multi-key write can never be attributed this way.
 *
 * ⚠️ This function evaluates NOTHING. It reads the server's verdict and says
 * which input it belongs beside. Adding a rule check here would be the second
 * validation implementation the ruling forbids.
 *
 * Module-local on purpose: its pin drives it through the rendered bar, which is
 * how the mapping is actually reached, so exporting it would widen the module's
 * name surface (and its fast-refresh footprint) for nothing.
 */
function attributeInlineRefusal(
  err: unknown,
  inFlightField: string | undefined,
  t: Parameters<typeof serverFaultMessage>[1],
): WriteFieldError[] | null {
  const fromEnvelope = extractFieldErrors(err);
  if (fromEnvelope) return fromEnvelope;
  if (!inFlightField) return null;
  // Field-scoped by the call shape, but the envelope carried no per-field text
  // — fall back to the envelope's top-level reason rather than marking an input
  // with no reason next to it (the rule `form.tsx` applies to the same case).
  // A crash the server withheld has no reason of its own: the shared sentence.
  const message = declaredUserMessage(err) ?? serverFaultMessage(err, t) ?? (extractWriteErrorMessage(err) || cleanError(err));
  return [{ field: inFlightField, message }];
}

/**
 * The `field` the server names on an OBJECT-LEVEL refusal (objectui#13292).
 *
 * `@objectstack/objectql`'s rule validator attributes a rule to its first
 * declared field and, when the rule declares none (a `script` rule, or a rule
 * whose `fields` is empty), to this sentinel instead — the documented contract
 * ("`_record` for an object-level rule"). It names no input, so it is never a
 * label and never a per-field hint.
 */
const RECORD_LEVEL_FIELD = '_record';

/**
 * A refusal split by what each entry is ABOUT (objectui#13292): `fieldLevel`
 * entries name a field of the record and are presented as today — labelled in
 * the banner and published as a per-field hint; `recordLevel` messages name no
 * field, so they are shown alone, the way `form.tsx` falls back to the
 * envelope's own text when an entry names no field it renders.
 */
interface SplitRefusal {
  fieldLevel: WriteFieldError[];
  recordLevel: string[];
}

/**
 * Sort attributed entries into field-level and record-level.
 *
 * `extractFieldErrors` is shared and keeps any entry with a non-empty `field`,
 * so the `_record` sentinel (and a `field` naming nothing on the object) passes
 * through it; deciding what such an entry is belongs HERE, on the surface that
 * presents it — not in the shared normaliser.
 */
function splitRefusal(
  entries: WriteFieldError[],
  isRecordField: (name: string) => boolean,
): SplitRefusal {
  const fieldLevel: WriteFieldError[] = [];
  const recordLevel: string[] = [];
  for (const entry of entries) {
    if (entry.field !== RECORD_LEVEL_FIELD && isRecordField(entry.field)) {
      fieldLevel.push(entry);
    } else if (entry.message) {
      recordLevel.push(entry.message);
    }
  }
  return { fieldLevel, recordLevel };
}

/**
 * Issue a partial-record update through whichever method the DataSource
 * exposes. Mirrors the update/updateOne/patch fallback + `ifMatch` OCC token
 * that `record:details` used for its per-field save.
 *
 * Exported for the package's other in-place writer, `record:path`'s stage
 * press, so the record page has one update path; not re-exported from
 * `src/index.tsx`.
 */
export async function updateVia(
  ds: any,
  objectName: string,
  recordId: string | number,
  patch: Record<string, any>,
  opts?: { ifMatch?: string },
): Promise<void> {
  if (typeof ds?.update === 'function') {
    await ds.update(objectName, recordId, patch, opts);
  } else if (typeof ds?.updateOne === 'function') {
    await ds.updateOne(objectName, recordId, patch, opts);
  } else if (typeof ds?.patch === 'function') {
    await ds.patch(objectName, recordId, patch, opts);
  } else {
    throw new Error(
      '[InlineEditSaveBar] DataSource exposes no update/updateOne/patch method; cannot persist inline edit',
    );
  }
}

/**
 * Whether an `Esc` belongs to a layer over the edit session: open floating
 * content (a lookup or select popover, a menu, a tooltip), an alert, or an
 * open dialog the session is not inside (the conflict or fill-in dialog, a
 * confirm). The dialog that holds the session — a record pane's drawer — is
 * not one (objectstack#36472).
 */
function escapeOwnedByLayerOver(bar: Element | null): boolean {
  const doc = bar?.ownerDocument ?? document;
  if (doc.querySelector('[data-radix-popper-content-wrapper], [role="alertdialog"][data-state="open"]')) return true;
  return Array.from(doc.querySelectorAll('[role="dialog"][data-state="open"]')).some(
    (dialog) => !bar || !dialog.contains(bar),
  );
}

/** Whether the session is drawn inside a pane's dialog (the side preview's drawer). */
function paneHolding(bar: Element | null): boolean {
  return !!bar?.closest('[role="dialog"]');
}

export const InlineEditSaveBar: React.FC<InlineEditSaveBarProps> = ({
  dataSource,
  objectName,
  recordId,
  data,
  refresh,
  fieldLabelFor,
  onFieldSave,
  locked = false,
  lockedHint,
  className,
  face = 'bar',
  onNotExecuted,
  saveRef,
}) => {
  const { t } = useDetailTranslation();
  const inline = useInlineEdit();
  const { currency: tenantCurrency } = useLocalization();
  // objectstack#44729 — a file still uploading is not in the draft yet.
  const uploadGate = useInlineEditUploadGate();
  const uploading = !!uploadGate?.uploading;
  const [conflict, setConflict] = React.useState<ConcurrentUpdateConflict | null>(null);
  const [conflictBusy, setConflictBusy] = React.useState(false);

  const canAtomic = !!dataSource && !!objectName && recordId != null;

  // objectstack#35956 — a draft that makes other fields required asks for
  // them before the write, in the dialog the list cell and the kanban drop
  // open, and Save writes the draft and those values in ONE update. That
  // update is the DataSource one, so the ask needs the DataSource props in
  // both modes: the drawer's per-field callback has no one write to put them
  // in, and objectstack#35995 has the drawer hand those props over too. The
  // fields come from the record context, which describes this record only
  // when it names the same object.
  const recordCtx = useRecordContext();
  const perms = usePermissions();
  const { fieldLabel, translateOptions, fieldOptionLabel } = useSafeFieldLabel();
  const { objectLabel } = useObjectLabel();
  const objectSchema = recordCtx?.objectName === objectName ? recordCtx?.objectSchema : undefined;
  const objectFields = (objectSchema as { fields?: Record<string, unknown> } | undefined)?.fields;
  /**
   * The ONE rule this bar names a field by — the refusal lines, the conflict
   * rows and the fill-in dialog all read it: the host's label when it gives
   * one, otherwise the field's translated label, falling back to its declared
   * label and only then to the machine name. That fallback is the rule the
   * record body (`DetailSection`) labels the same input by, so a host that
   * passes no `fieldLabelFor` (the record overlay) reads alike.
   */
  const labelForField = React.useCallback(
    (name: string): string => {
      const hosted = fieldLabelFor?.(name);
      if (hosted) return hosted;
      const declared = (objectFields?.[name] as { label?: unknown } | undefined)?.label;
      const fallback = typeof declared === 'string' && declared.length > 0 ? declared : name;
      return objectName ? fieldLabel(objectName, name, fallback) : fallback;
    },
    [fieldLabelFor, objectFields, objectName, fieldLabel],
  );
  const [requiredAsk, setRequiredAsk] = React.useState<RequiredAsk | null>(null);
  // The write a conflict raised from that dialog was making (the draft AND the
  // typed values), so the conflict dialog's overwrite sends all of it rather
  // than the draft alone, which the server would refuse again. `null` for a
  // conflict of the plain Save, whose write is the draft.
  const conflictWriteRef = React.useRef<Record<string, unknown> | null>(null);
  // The host's predicate scope, as the edit dialog binds it (objectstack#36806).
  const predicateScope = usePredicateScope();
  /** A field this reader may fill on this page: the question the inline editors ask. */
  const fillable = React.useCallback(
    (name: string, def: Record<string, unknown>) =>
      // The one hand-lock verdict over this record (`fieldReadOnlyByHand`).
      !fieldReadOnlyByHand(def, data, { object: objectSchema, scope: predicateScope })
      && !isComputedDetailField(undefined, def as never)
      && !NON_EDITABLE_SYSTEM_FIELDS.has(name)
      && !!objectName
      && resolveFieldAffordance('recordEdit', perms, objectName, name),
    [objectName, perms, data, predicateScope, objectSchema],
  );

  /**
   * Record-level lines of the last refusal, held beside the banner text they
   * were rendered into (objectui#13292). Shown only while the session's
   * `error` is still that same text, so the context's own clears (`enter()`,
   * teardown, the next save) retire them without a second reset path.
   */
  const [recordRefusal, setRecordRefusal] = React.useState<{
    error: string;
    messages: string[];
  } | null>(null);

  // The "not submitted, the environment is starting" line (objectstack#43218),
  // held and retired the same way; drawn as a warning, not as a failure.
  const [notExecutedNotice, setNotExecutedNotice] = React.useState<string | null>(null);

  /**
   * Whether `name` is a field of the record this bar is editing — the only
   * names that may carry a label and a per-field hint (objectui#13292). It
   * accepts what it can see: a key the user staged, a key of the server
   * record, or a name `labelForField` resolves to a label of its own (a name
   * that only echoes back as itself resolves nothing).
   */
  const isRecordField = React.useCallback(
    (name: string) => {
      if (inline && Object.prototype.hasOwnProperty.call(inline.draft, name)) return true;
      if (data && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name)) {
        return true;
      }
      return labelForField(name) !== name;
    },
    [inline, data, labelForField],
  );

  /**
   * Present a rejected save. A field-scoped refusal is published to the shared
   * session as a per-field map, which the field renderers (`DetailSection`,
   * `HeaderHighlight`) draw beside the input the server named — the in-place
   * hint objectui#6868 asks for. The record-level `error` is set either way, so
   * the bar keeps a summary for a field that is collapsed or scrolled out of
   * view, the same reason `form.tsx` keeps its banner.
   *
   * Publishing through the context rather than local state is also what makes
   * the attribution unable to outlive its session: `enter()` and teardown clear
   * both slots, so a stale hint cannot reappear over a later edit.
   */
  const presentRefusal = React.useCallback(
    (err: unknown, inFlightField?: string, partlyWritten = false) => {
      if (!inline) return;
      // The environment was still starting and executed nothing: the draft
      // stays and the bar says the save was not submitted (objectstack#43218).
      // Not said once a write of this save has landed. A field edited in place
      // saves by itself, so its line points at no Save button.
      const notExecuted = partlyWritten ? null : notExecutedSaveMessage(err, t, { button: face === 'field' ? null : undefined });
      setNotExecutedNotice(notExecuted);
      onNotExecuted?.(notExecuted);
      if (notExecuted) {
        setRecordRefusal(null);
        inline.setFieldErrors(null);
        inline.setError(notExecuted);
        return;
      }
      // A write the object's external datasource does not admit (ADR-0015,
      // `EXTERNAL_WRITE_FORBIDDEN`) is about the whole object, not a field:
      // it reads the read-only line and marks no input.
      if (isExternalWriteRefusal(err)) {
        setRecordRefusal(null);
        inline.setFieldErrors(null);
        inline.setError(t('form.readOnlyExternalSource'));
        return;
      }
      // An object whose API does not serve updates answers
      // `405 OBJECT_API_METHOD_NOT_ALLOWED` with an English sentence for
      // developers. The person reads the shared reader's sentence instead, in
      // their language: the object could not be changed here and why, then any
      // hint the app marked for them. It is about the whole object, so it marks
      // no input. Asked before `extractWriteErrorMessage`, which shows the English.
      const methodRefusal = objectName
        ? apiMethodRefusalMessage(err, t, {
          change: 'update',
          object: objectName,
          label: (name) => objectLabel({
            name,
            label: name === objectName ? ((objectSchema as { label?: string } | undefined)?.label ?? name) : name,
          }),
        })
        : null;
      if (methodRefusal) {
        setRecordRefusal(null);
        inline.setFieldErrors(null);
        inline.setError(methodRefusal);
        return;
      }
      // A crash the server withheld is about no field either, and its fixed
      // English phrase says nothing (objectstack#46557). Not said once a write of
      // this save has landed: a crashed re-read is no unfinished save, and in the
      // callback mode the line names the field whose write crashed.
      const fault = partlyWritten ? null : serverFaultMessage(err, t);
      if (fault) {
        setRecordRefusal(null);
        inline.setFieldErrors(null);
        inline.setError(fault);
        return;
      }
      const attributed = attributeInlineRefusal(err, inFlightField, t);
      if (!attributed) {
        setRecordRefusal(null);
        inline.setFieldErrors(null);
        inline.setError(refusalSentence(err));
        return;
      }
      const { fieldLevel, recordLevel } = splitRefusal(attributed, isRecordField);
      // objectui#13292: an object-level rule's refusal names no field, so its
      // message reads alone — no label prefix, and no per-field hint.
      const lines = [
        ...fieldLevel.map((r) => `${labelForField(r.field)}: ${r.message}`),
        ...recordLevel,
      ];
      const error = lines.length > 0 ? lines.join('; ') : refusalSentence(err);
      setRecordRefusal(recordLevel.length > 0 ? { error, messages: recordLevel } : null);
      inline.setFieldErrors(
        fieldLevel.length > 0 ? Object.fromEntries(fieldLevel.map((r) => [r.field, r.message])) : null,
      );
      inline.setError(error);
    },
    [inline, labelForField, isRecordField, t, face, onNotExecuted, objectName, objectLabel, objectSchema],
  );

  /**
   * Build the conflict payload for `<ConcurrentUpdateDialog>` from a 409. A
   * single-field draft shows the classic per-field before/after; a multi-field
   * draft names the record and lists each field with its label and both values
   * (`fields`, objectstack#33346), never the two maps as raw JSON.
   */
  const buildConflict = React.useCallback<BuildConflict>(
    (draft, err) => {
      const keys = Object.keys(draft);
      // No `as` cast here: the narrowed type already declares `currentRecord`
      // as `Record<string, unknown> | null`, which is exactly what the conflict
      // payload takes. That cast was the only type this value ever got.
      const current = err?.currentRecord ?? null;
      if (keys.length === 1) {
        const f = keys[0];
        return {
          field: f,
          label: labelForField(f),
          pendingValue: draft[f],
          currentValue: current ? current[f] : undefined,
          currentVersion: err?.currentVersion,
          currentRecord: current,
        };
      }
      const currentSubset = current
        ? Object.fromEntries(keys.map((k) => [k, current[k]]))
        : undefined;
      return {
        field: keys.join(', '),
        label: t('detail.concurrentUpdateRecordLabel', { defaultValue: 'this record' }),
        pendingValue: draft,
        currentValue: currentSubset,
        currentVersion: err?.currentVersion,
        currentRecord: current,
        fields: keys.map((k) => ({
          field: k,
          label: labelForField(k),
          pendingValue: draft[k],
          currentValue: current ? current[k] : undefined,
        })),
      };
    },
    [labelForField, t],
  );

  // objectstack#35685 — the record's version when this edit session began. A
  // record read again meanwhile at another version was changed elsewhere (a
  // list cell beside the drawer, another tab): the draft stays as typed and
  // Save writes it over the record as it is now, so the bar says so.
  const editing = !!inline?.editing;
  // The page's own re-read waits for the session, its save included. A `field`
  // face's host holds it itself: it outlives this bar, which its layers remount.
  useOpenRowEdit(recordId, editing && face === 'bar' && canAtomic && !onFieldSave);
  const dataVersion = typeof data?.updated_at === 'string' ? (data.updated_at as string) : undefined;
  const [editBase, setEditBase] = React.useState<{ version: string | undefined } | null>(null);
  React.useEffect(() => {
    if (!editing) {
      setEditBase(null);
      return;
    }
    setEditBase((prev) => prev ?? { version: dataVersion });
  }, [editing, dataVersion]);

  /** The draft less what the edit itself hid again (objectstack#45513). */
  const writable = React.useCallback(
    (draft: Record<string, unknown>) => draftToWrite(draft, { saved: data, objectSchema, scope: predicateScope }),
    [data, objectSchema, predicateScope],
  );

  const handleSave = React.useCallback<InlineEditSave>(async (handed) => {
    // Refused here, not only on the button, so the keyboard and the in-place
    // editor's save are refused too; the notice says why (objectstack#44729).
    if (!inline || uploading) return;
    const draft = writable(handed ?? inline.draft);
    const entries = Object.entries(draft);
    // No edits staged → just leave edit mode (matches the old empty-save path).
    if (entries.length === 0) {
      inline.reset();
      return;
    }
    // A typed amount past its currency's decimal places is refused before
    // anything is written, and never rounded (objectstack#47742). The stored
    // value is not judged.
    const refused = amountRefusals({ fields: objectFields, changes: draft, saved: data, tenantCurrency, labelOf: labelForField, t });
    if (refused) {
      setRecordRefusal(null);
      inline.setFieldErrors(refused);
      inline.setError(Object.values(refused).join('; '));
      return;
    }
    // Asked in both modes before anything is written (objectstack#35995):
    // the callback mode's first `onFieldSave` would otherwise land the change
    // alone, and the server refuses it for the empty field. The callback mode
    // guards the combined write with the version the edit session began on.
    if (canAtomic && data && typeof data === 'object') {
      const fields = collectRequiredWhenPromptFields(objectFields, data, draft, { fillable });
      if (fields.length > 0) {
        inline.setError(null);
        inline.setFieldErrors(null);
        setRequiredAsk(onFieldSave ? { draft, fields, ifMatch: editBase?.version ?? dataVersion } : { draft, fields });
        return;
      }
    }
    inline.setSaving(true);
    inline.setError(null);
    inline.setFieldErrors(null);
    // Callback mode persists ONE key per call, so the key in flight is what a
    // rejection is about. Stays `undefined` on the atomic path, where the write
    // carries every edited key at once and only the envelope can attribute it.
    let inFlightField: string | undefined;
    // A write of this save has landed: a field of the callback mode's loop, or
    // the whole draft before the re-read.
    let written = false;
    try {
      if (onFieldSave) {
        // Callback mode (drawer): persist each edited field sequentially so a
        // single backend rejection short-circuits, preserving the caller's
        // per-field contract.
        for (const [field, value] of entries) {
          inFlightField = field;
          await onFieldSave(field, value);
          written = true;
        }
        inFlightField = undefined;
      } else if (canAtomic) {
        // DataSource mode (record page): ONE atomic write of only the edited
        // keys, OCC-guarded by the record's current updated_at.
        const ifMatch =
          typeof data?.updated_at === 'string' ? (data.updated_at as string) : undefined;
        await writePastMovedTotals({
          version: ifMatch,
          read: data,
          loadFields: () => objectFields,
          write: (version) => updateVia(dataSource, objectName!, recordId!, draft, version ? { ifMatch: version } : undefined),
        });
        written = true;
        await refresh?.();
      }
      inline.reset();
    } catch (err) {
      // The callback mode's writes are the host's, so its conflict is
      // presented like any other refusal: the dialog's overwrite writes
      // through the DataSource, which is not the path that refused.
      if (isConcurrentUpdateError(err) && canAtomic && !onFieldSave) {
        // Stay in edit mode; the dialog drives reload / overwrite.
        setConflict(buildConflict(draft, err));
      } else {
        // objectui#6868: the server is the validation authority here, so a
        // refusal is PRESENTED, never re-derived.
        presentRefusal(err, inFlightField, written);
      }
    } finally {
      inline.setSaving(false);
    }
  }, [inline, uploading, onFieldSave, canAtomic, data, dataSource, objectName, recordId, refresh, buildConflict, presentRefusal, objectFields, fillable, editBase, dataVersion, writable, labelForField, t, tenantCurrency]);

  const closeConflict = React.useCallback(() => {
    conflictWriteRef.current = null;
    setConflict(null);
    setConflictBusy(false);
  }, []);

  const handleConflictReload = React.useCallback(async () => {
    setConflictBusy(true);
    try {
      await refresh?.();
    } finally {
      // Discard the pending draft — the user chose the server's version.
      setRequiredAsk(null);
      inline?.reset();
      closeConflict();
    }
  }, [refresh, inline, closeConflict]);

  const handleConflictOverwrite = React.useCallback(async () => {
    if (!conflict || !canAtomic) {
      closeConflict();
      return;
    }
    setConflictBusy(true);
    let written = false;
    try {
      // Re-key the write against the version the server reported in the 409 —
      // "I've seen the newer record, apply my whole draft on top of it."
      const draft = conflictWriteRef.current ?? writable(inline?.draft ?? {});
      const opts = conflict.currentVersion ? { ifMatch: conflict.currentVersion } : undefined;
      await updateVia(dataSource, objectName!, recordId!, draft, opts);
      written = true;
      setRequiredAsk(null);
      await refresh?.();
      inline?.reset();
    } catch (err) {
      // Same presentation contract as the first save — an overwrite the server
      // refuses on validation grounds gets per-field reasons, not a raw string.
      // They are drawn by the save bar, so a fill-in dialog above it closes.
      setRequiredAsk(null);
      presentRefusal(err, undefined, written);
    } finally {
      closeConflict();
    }
  }, [conflict, canAtomic, inline, dataSource, objectName, recordId, refresh, closeConflict, presentRefusal, writable]);

  // Record-level keyboard shortcuts for the shared edit session
  // (objectui#2572 item 5): Cmd/Ctrl+Enter commits the draft, Esc cancels.
  // Installed only while editing. Esc defers to any open Radix layer over the
  // session (popover / select / dropdown / dialog) — those own Escape for
  // "close the layer", so the session only cancels when nothing is stacked on
  // top. Both respect the in-flight `saving` state; save also respects
  // `locked` and stands down while the conflict dialog drives the session.
  //
  // objectstack#36472 — in a record pane (the side preview's drawer) the
  // dialog that HOLDS the session is not a layer over it. The drawer holds
  // itself open while the bar is drawn (`data-owns-pane-escape` below), and
  // marks the key handled to do so, so inside a pane `defaultPrevented` says
  // nothing; whether a layer was stacked over the session is read when the
  // key is pressed — on the window in the capture phase, before any layer
  // closes on it — instead.
  const saving = !!inline?.saving;
  const cancel = inline?.cancel;
  const conflictOpen = !!conflict;
  const barRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    // The `field` face's editor owns its keys (objectstack#36475).
    if (!editing || face === 'field') return;
    let layeredPress: KeyboardEvent | null = null;
    const onKeyDownCapture = (e: KeyboardEvent) => {
      layeredPress = e.key === 'Escape' && escapeOwnedByLayerOver(barRef.current) ? e : null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        if (saving || locked || conflictOpen) return;
        e.preventDefault();
        void handleSave();
        return;
      }
      if (e.key === 'Escape') {
        const layered = layeredPress === e;
        layeredPress = null;
        if (saving || conflictOpen) return;
        // On the full page a key already handled is not the session's; in a
        // pane the pane marks every key it holds itself open on.
        if (e.defaultPrevented && !paneHolding(barRef.current)) return;
        // An open floating layer (lookup/select popover, dropdown, dialog)
        // owns this Esc — let it close instead of tearing down the draft.
        if (layered || escapeOwnedByLayerOver(barRef.current)) return;
        e.preventDefault();
        cancel?.();
      }
    };
    window.addEventListener('keydown', onKeyDownCapture, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDownCapture, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [editing, saving, locked, conflictOpen, handleSave, cancel, face]);

  React.useEffect(() => {
    if (!saveRef) return undefined;
    saveRef.current = handleSave;
    return () => {
      if (saveRef.current === handleSave) saveRef.current = null;
    };
  }, [saveRef, handleSave]);

  const changedWhileEditing =
    !saving && editBase !== null && editBase.version !== undefined && dataVersion !== undefined && dataVersion !== editBase.version;

  /** The fill-in dialog for a draft that needs fields filled (objectstack#35956). */
  const renderRequiredAsk = (ask: RequiredAsk) => {
    const objectKey = objectName ?? '';
    const label = (f: RequiredWhenPromptField): RequiredFieldsDialogField => {
      const options = f.def.options;
      const localized = objectKey && Array.isArray(options) ? translateOptions(objectKey, f.name, options) : options;
      const def = withObjectUnitCode({ ...f.def, ...(localized ? { options: localized } : {}) }, f.name, objectFields);
      return { ...f, def, label: labelForField(f.name) };
    };
    const shownValue = (name: string, value: unknown): string => {
      if (value === undefined || value === null || value === '') return '—';
      const options = (objectFields?.[name] as { options?: unknown } | undefined)?.options;
      const one = (v: unknown): string => {
        const code = String(v);
        const option = Array.isArray(options)
          ? (options as Array<{ value?: unknown; label?: unknown }>).find((o) => o && String(o.value) === code)
          : undefined;
        const declared = typeof option?.label === 'string' && option.label ? option.label : code;
        return objectKey && option ? fieldOptionLabel(objectKey, name, code, declared) : declared;
      };
      return Array.isArray(value) ? value.map(one).join(', ') : one(value);
    };
    const exclude = Object.keys(ask.draft);
    // The record the draft would leave: the merge the collector judges its
    // rows on. A row a refusal names carries it too (objectstack#37270).
    const drafted = { ...data, ...ask.draft };
    return (
      <RequiredFieldsDialog
        open
        fields={ask.fields.map(label)}
        recordName={data ? getRecordDisplayName(objectSchema, data) : undefined}
        changes={exclude.map((name) => ({ name, label: labelForField(name), value: shownValue(name, ask.draft[name]) }))}
        moreFields={(values) => collectRequiredWhenPromptFields(
          objectFields,
          data,
          { ...ask.draft, ...values },
          { exclude, fillable },
        ).map(label)}
        refusalField={(name) => {
          const def = objectFields?.[name] as Record<string, unknown> | undefined;
          if (!def || typeof def !== 'object' || exclude.includes(name)) return null;
          if (!hasFieldEditWidget(def.type as string | undefined) || !fillable(name, def)) return null;
          return label({ name, def: { name, ...def }, record: drafted });
        }}
        labelOf={(name) => (objectFields?.[name] ? labelForField(name) : undefined)}
        // Cancel writes nothing and leaves the edit session as it was: the
        // draft is still the reader's to change or cancel.
        onCancel={() => setRequiredAsk(null)}
        onSubmit={async (values) => {
          const ifMatch = 'ifMatch' in ask
            ? ask.ifMatch
            : typeof data?.updated_at === 'string' ? (data.updated_at as string) : undefined;
          inline?.setSaving(true);
          const write = { ...ask.draft, ...values };
          try {
            await writePastMovedTotals({
              version: ifMatch,
              read: data,
              loadFields: () => objectFields,
              write: (version) => updateVia(dataSource, objectName!, recordId!, write, version ? { ifMatch: version } : undefined),
            });
          } catch (err) {
            // Someone else saved the record meanwhile: the same conflict
            // dialog a plain Save opens (L1 7057894230 S1), over this one.
            // Its overwrite sends the draft and the typed values; its Cancel
            // comes back here with them still typed; Reload drops the edit.
            if (isConcurrentUpdateError(err)) {
              conflictWriteRef.current = write;
              setConflict(buildConflict(write, err));
              return;
            }
            throw err;
          } finally {
            inline?.setSaving(false);
          }
          setRequiredAsk(null);
          await refresh?.();
          inline?.reset();
        }}
      />
    );
  };

  // Render nothing unless a provider is present and the record is being edited.
  if (!inline || !inline.editing) return null;

  // The `field` face draws no bar: its editor shows the reason under the
  // field, and only the dialogs a save may open are drawn here.
  if (face === 'field') {
    return (
      <>
        {requiredAsk && renderRequiredAsk(requiredAsk)}
        <ConcurrentUpdateDialog
          open={!!conflict}
          conflict={conflict}
          busy={conflictBusy}
          onCancel={closeConflict}
          onReload={handleConflictReload}
          onOverwrite={handleConflictOverwrite}
        />
      </>
    );
  }

  const recordMessages =
    recordRefusal && recordRefusal.error === inline.error ? recordRefusal.messages : [];

  return (
    <>
      <div
        className={cn(
          'sticky bottom-0 z-30 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-md border bg-background/95 px-3 py-2 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-background/80',
          className,
        )}
        ref={barRef}
        role="region"
        aria-label={t('detail.editFieldsInline')}
        // objectstack#36472: while the edit session is drawn, a record pane
        // round it (the side preview's drawer) leaves every Esc to it — the
        // first Esc ends the edit, the next one closes the pane.
        data-owns-pane-escape=""
        // objectui#12248: this bar sticks to the bottom edge with Save at its
        // right end, which is where a host's floating launcher sits (the
        // console assistant's button covered Save at 1440 wide). The marker
        // asks such chrome to step aside while the two overlap; the console's
        // `ConsoleChatbotFab` reads it. A DOM attribute, not a prop.
        data-fab-yield=""
      >
        {/* objectui#6868: a field-scoped refusal reads as one reason PER FIELD,
            named by the field's own label, instead of the raw server string.
            The SAME reasons are drawn beside each input by the field renderers
            (they read `fieldErrors` off this session); this summary stays
            because a rejected field can be collapsed or scrolled out of view —
            the reason `form.tsx` keeps its banner too. */}
        {inline.error && (
          <div
            role="alert"
            className={cn(
              'me-auto max-w-md rounded-md border px-2 py-1 text-xs',
              inline.error === notExecutedNotice
                ? 'border-warning/40 bg-warning-subtle text-warning-subtle-foreground'
                : 'border-destructive/20 bg-destructive/10 text-destructive',
            )}
          >
            {inline.fieldErrors || recordMessages.length > 0 ? (
              <ul className="space-y-0.5">
                {Object.entries(inline.fieldErrors ?? {}).map(([field, message]) => (
                  <li key={field} data-inline-field-error={field}>
                    <span className="font-medium">{labelForField(field)}</span>
                    {': '}
                    {message}
                  </li>
                ))}
                {/* objectui#13292: record-level reasons name no field — the
                    rule's own sentence, with no label in front of it. */}
                {recordMessages.map((message, i) => (
                  <li key={`record-${i}`} data-inline-record-error="">
                    {message}
                  </li>
                ))}
              </ul>
            ) : (
              inline.error
            )}
          </div>
        )}
        {changedWhileEditing && (
          <div
            role="status"
            data-inline-record-changed=""
            className="me-auto max-w-md rounded-md border bg-muted px-2 py-1 text-xs text-muted-foreground"
          >
            {t('detail.inlineEditRecordChanged')}
          </div>
        )}
        {uploadGate?.uploading && (
          <div className="me-auto">
            <UploadInFlightNotice gate={uploadGate} />
          </div>
        )}
        {/* The lock REASON is surfaced by DetailView's approval-lock band; here
            we only disable Save so a locked record can't be written. */}
        <Button
          variant="ghost"
          size="sm"
          onClick={inline.cancel}
          disabled={inline.saving}
          className="h-11 gap-2 sm:h-9"
        >
          <X className="h-4 w-4" />
          <span>{t('detail.cancel')}</span>
        </Button>
        <Button
          variant="default"
          size="sm"
          onClick={() => void handleSave()}
          disabled={inline.saving || locked || uploading}
          className="h-11 gap-2 sm:h-9"
          title={locked ? lockedHint : undefined}
        >
          {inline.saving || uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          <span>{inline.saving ? t('detail.saving') : uploading ? uploadGate?.busyLabel : t('detail.save')}</span>
        </Button>
      </div>
      {requiredAsk && renderRequiredAsk(requiredAsk)}
      <ConcurrentUpdateDialog
        open={!!conflict}
        conflict={conflict}
        busy={conflictBusy}
        onCancel={closeConflict}
        onReload={handleConflictReload}
        onOverwrite={handleConflictOverwrite}
      />
    </>
  );
};

export default InlineEditSaveBar;
