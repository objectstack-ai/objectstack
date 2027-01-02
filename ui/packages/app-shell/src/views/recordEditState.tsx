/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's EDIT STATE — "Edit" turns the overview into a form: the
 * record's fields become inputs (the record-level inline-edit session), the
 * master-detail body tables become editable lines, and ONE Save writes the
 * record's changes and every table's creates / updates / deletes in one
 * `POST /api/v1/batch`, one transaction: all of it lands, or none of it does.
 *
 * Pieces, each consumed by `RecordDetailView`:
 *
 *   - {@link RecordEditStateController} — mounted under the page's
 *     `InlineEditProvider`; enters the session, owns Save / Cancel (the header's
 *     two buttons call it), places a refused save's reasons on the field or line
 *     they are about, and registers the unsaved edits with the shell's
 *     leave guard. While the state is open it draws each body table as
 *     `@object-ui/plugin-form`'s `RecordBodyTableEditor`, through
 *     `@object-ui/plugin-detail`'s `RecordBodyTableEditorSlotContext`: the page
 *     keeps its `record:related_list` nodes, and each one whose relationship
 *     is a body table renders the editor in its place. The editor is a host
 *     element, never a registered node type a page could carry.
 *   - {@link bodyTablesSaveTogether} — whether the batch path can carry the
 *     tables at all (the card's item 5, see there).
 *   - {@link withDetailWritesWithheld} — ruling A's client half: a locked
 *     record's master-detail children draw no New / Edit / Delete.
 *   - {@link withReadOnlyMasterDetails} — the same for a reader who may not
 *     edit the record, on the children written by the right to it.
 *
 * [ADR-0162 D4] A Save whose field draft puts the record into one of its
 * object's `closedStates` writes the record's update after every line write
 * (`buildRecordEditBatch`), so the lines never meet a closed record. The
 * declaration is read off the object definition the page hands its
 * `RecordContextProvider`: no request.
 *
 * Save is guarded as the record form's is (objectstack#43692), through the
 * same `useOccSave`: the record's update carries the version of the record as
 * the page had read it when the first field was changed, and each line's
 * update or delete the version of the line as its editor read it. A record or
 * line somebody else saved meanwhile refuses the whole save, and the form's
 * "Save conflict" dialog asks: Keep editing writes nothing and keeps every
 * edit, Overwrite writes over the newer version.
 *
 * One edit state is one save until it is confirmed (objectstack#45565), as in
 * the forms (`useRepeatableSave`): a Save whose answer was lost goes out again
 * under the same key, edited in between or not, and stores the lines once.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RecordEditSessionContext,
  attributeRecordEditRefusal,
  buildRecordEditBatch,
  masterDetailBaseRecords,
  useRepeatableSave,
  SaveConfirming,
  RecordBodyTableEditor,
  type BodyTableEditHandle,
  type RecordEditSession,
} from '@object-ui/plugin-form';
import { useOccSave } from '@object-ui/plugin-form/core';
import { UploadInFlightNotice, amountRefusals, isUntouchedNewRow, refusedLinesText } from '@object-ui/fields';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  toast,
} from '@object-ui/components';
import {
  draftHoldsChanges,
  notExecutedSaveMessage,
  saveOutcomeMessage,
  saveTooLargeMessage,
  serverFaultMessage,
  useDroppableRecordChanges,
  useInlineEdit,
  useOpenRowEdit,
  usePredicateScope,
  useRecordChangesHold,
  useRecordContext,
  useReportRecordChanges,
  type RelatedRecordActionsValue,
} from '@object-ui/react';
import { useLocalization, useObjectTranslation, useSafeFieldLabel } from '@object-ui/i18n';
import { RecordBodyTableEditorSlotContext, draftToWrite, useInlineEditUploadGate, type RecordBodyTableEditorSlot } from '@object-ui/plugin-detail';
import { canServeApiOperation } from '@objectstack/spec/browser-safe';
import { useRegisterUnsavedEdits } from '../chrome/unsavedEdits.js';

/**
 * Can ONE batch carry this record's body tables (the card's item 5)?
 *
 * `POST /api/v1/batch` is a bulk surface: every object it writes must grant the
 * `bulk` primitive AND the write it performs (`bulk ∧ child`, the REST batch
 * route's gate, read here through the same spec derivation
 * `canServeApiOperation`). The record needs `bulk ∧ update`; each body table's
 * child `bulk ∧ create / update / delete`. When any is refused the page does
 * not offer an edit it cannot save: the tables stay read-only in the edit state
 * with a notice saying why, and the record's own fields save through the plain
 * update they always used. Decided from the objects' `enable` blocks the page
 * already holds — no request.
 */
export function bodyTablesSaveTogether(
  objectDef: { enable?: unknown } | null | undefined,
  objects: ReadonlyArray<any> | null | undefined,
  bodyTableIds: ReadonlySet<string>,
): boolean {
  if (bodyTableIds.size === 0) return false;
  if (!canServeApiOperation(objectDef?.enable as any, 'bulk', { bulkChild: 'update' })) return false;
  for (const id of bodyTableIds) {
    const child = id.slice(0, id.indexOf('.'));
    const def = (objects ?? []).find((o) => o?.name === child);
    for (const op of ['create', 'update', 'delete'] as const) {
      if (!canServeApiOperation(def?.enable, 'bulk', { bulkChild: op })) return false;
    }
  }
  return true;
}

/**
 * Is `childObject.fk` a master-detail child of `parentObject` — a detail row
 * ruling A's lock holds? Read off the child's own field definition.
 */
export function isMasterDetailChild(
  objects: ReadonlyArray<any> | null | undefined,
  parentObject: string | undefined,
  childObject: string,
  fk: string | undefined,
): boolean {
  if (!parentObject || !fk) return false;
  const def = (objects ?? []).find((o) => o?.name === childObject);
  const field = def?.fields?.[fk];
  return field?.type === 'master_detail' && (field.reference === parentObject || field.referenceTo === parentObject);
}

/**
 * Ruling A, client half (「一起锁」): what the related-record bridge serves while
 * the record is held by a locking approval — its master-detail children's
 * lists and body tables draw no New, Import, Edit or Delete, because the server refuses
 * each of them `RECORD_LOCKED`. Everything else the bridge serves, and every
 * other child, is untouched. Handed to `RelatedRecordActionsBridge`'s existing
 * `serve` prop.
 */
export function withDetailWritesWithheld(
  bridge: RelatedRecordActionsValue,
  isDetail: (childObject: string, fk: string | undefined) => boolean,
): RelatedRecordActionsValue {
  return {
    ...bridge,
    resolve: (input) => {
      const handlers = bridge.resolve(input);
      if (!isDetail(input.objectName, input.relationshipField)) return handlers;
      // Import creates children too (objectstack#42538).
      const { onCreate: _create, onImport: _import, onEdit: _edit, onDelete: _delete, ...rest } = handlers;
      return rest;
    },
  };
}

/**
 * objectstack#47355 — the related-record bridge for a reader the server says
 * may not edit THIS record. A `controlled_by_parent` detail takes the right to
 * write its rows from the right to edit the master, so its list draws no New,
 * Import, Add, Edit or Delete. The object's own two opt-ins keep what they
 * admit: `writeRequiresMasterRead` everything, `ownerMayEdit` the edit of a
 * row, which the server judges row by row. Every other child is written by
 * rights of its own and is untouched, as are authored actions.
 */
export function withReadOnlyMasterDetails(
  bridge: RelatedRecordActionsValue,
  objects: ReadonlyArray<any> | null | undefined,
  parentObject: string | undefined,
  parentId: string | undefined,
): RelatedRecordActionsValue {
  return {
    ...bridge,
    resolve: (input) => {
      const handlers = bridge.resolve(input);
      // A list bound to a record of its own hangs under that one.
      const under = input.pressedRecord;
      if (under && (under.objectName !== parentObject || under.recordId !== parentId)) return handlers;
      const child = (objects ?? []).find((o) => o?.name === input.objectName);
      // Read as `controlledByParentWriteRequiresMasterRead` and
      // `controlledByParentOwnerMayEdit` of `@objectstack/spec/data` read them,
      // which would bring the schemas into this chunk; a test pins the parity.
      const optIns = child?.sharing?.controlledByParent;
      if (
        (child?.sharingModel ?? child?.security?.sharingModel) !== 'controlled_by_parent'
        || optIns?.writeRequiresMasterRead === true
        || !isMasterDetailChild(objects, parentObject, input.objectName, input.relationshipField)
      ) return handlers;
      const { onCreate: _create, onImport: _import, onDelete: _delete, ...kept } = handlers;
      if (optIns?.ownerMayEdit === true) return { ...kept, addWithheld: true };
      const { onEdit: _edit, ...rest } = kept;
      return { ...rest, addWithheld: true, rowEditWithheld: true };
    },
  };
}

/** What the header's Cancel / Save call. */
export interface RecordEditStateControl {
  save: () => Promise<void>;
  cancel: () => void;
}

/**
 * What the header's Edit calls to ENTER the edit state (ruling B, 「全部保留」:
 * inline edit and the edit state are two modes, one at a time). With no inline
 * session it enters; with an inline session holding no changes it ends that
 * session and enters; with unsaved inline changes it asks first — discard
 * them and enter, or keep editing inline and save them through the save bar.
 * Changes a block of the page keeps to itself (typed lines of a
 * `record:line_items`) are asked about the same way (objectstack#44855).
 */
export interface RecordEditStateEntry {
  requestEnter: () => void;
  /** Edit on a page with no edit state: opens the record form, after the same question. */
  requestForm: (open: () => void) => void;
}

/** Why the header's Edit is off: an upload runs while the page is out of its edit state. */
export interface RecordEditHold {
  /**
   * The upload belongs to an edit that was cancelled, so no open editor says
   * why and the page does ({@link RecordEditUploadNotice}).
   */
  cancelled: boolean;
}

export interface RecordEditStateControllerProps {
  /** The page is in its edit state. */
  active: boolean;
  /** Leave the edit state (after a save, or a cancel). */
  onExit: () => void;
  /** Enter the edit state (once any inline session is out of the way). */
  onEnter: () => void;
  /** Filled each render with the controller's Save / Cancel. */
  controlRef: React.MutableRefObject<RecordEditStateControl | null>;
  /** Filled each render with the controller's enter request. */
  enterRef: React.MutableRefObject<RecordEditStateEntry | null>;
  /** The discard confirm's title, message and two buttons. */
  discardInlineTitle: string;
  discardInlineMessage: string;
  discardLabel: string;
  keepEditingLabel: string;
  /** A save started or settled — the header greys its two buttons meanwhile. */
  onSavingChange: (saving: boolean) => void;
  /**
   * A file of the edit state started or finished uploading: the Save label
   * meanwhile, or `null`. The header disables its Save on it (objectstack#44729).
   */
  onUploadingChange: (busyLabel: string | null) => void;
  /**
   * What the header's Save reads while an earlier attempt is not cleared up
   * ("Check again", "Open saved version"), or `null` (objectstack#45565).
   */
  onSaveLabelChange: (label: string | null) => void;
  /**
   * Out of the edit state, an upload started or finished: the header's Edit is
   * off meanwhile, because entering would drop the file or let it land in the
   * new edit (objectstack#44729).
   */
  onEditHeldChange: (held: RecordEditHold | null) => void;
  dataSource: any;
  objectName: string | undefined;
  recordId: string | number | null | undefined;
  /** Re-read the record after a save. */
  refresh: () => void | Promise<void>;
  /** The page's body tables, by relationship id (`CHILD_OBJECT.FK_FIELD`). */
  bodyTableIds: ReadonlySet<string>;
  /** The body tables are edited (one batch can carry them) — see {@link bodyTablesSaveTogether}. */
  bodyTablesEditable: boolean;
  /** The page draws body tables that stay read-only (the batch cannot carry them). */
  bodyTablesReadOnly: boolean;
  /** The notice shown when they do. */
  readOnlyNotice: string;
  /** The question asked before unsaved edits are dropped. */
  unsavedMessage: string;
  /**
   * The notice after a save that skipped `count` lines Add started on their
   * defaults and nobody edited (objectstack#35940, ruling 7056413638).
   */
  untouchedNotSaved: (count: number) => string;
  children: React.ReactNode;
}

/**
 * Why the edit state's Save is off while a file uploads (objectstack#44729).
 * The page draws it where that Save is: before the header's buttons (`row`),
 * or on its own line above them in a phone's bottom bar (`bar`).
 * `reason`: the sentence for an Edit that is off instead.
 */
export function RecordEditUploadNotice({ face, reason }: { face: 'row' | 'bar'; reason?: string }): React.ReactElement | null {
  const gate = useInlineEditUploadGate();
  if (!gate?.uploading) return null;
  return (
    <div
      // `bar`: the header portals its buttons into the same bar, so the DOM
      // order is not the drawn order. `row`: a narrow header wraps the sentence.
      className={face === 'bar' ? 'order-first text-center' : 'min-w-32 flex-1 text-end leading-tight'}
      data-record-edit-upload-notice={face}
    >
      <UploadInFlightNotice gate={reason ? { ...gate, reason } : gate} />
    </div>
  );
}

export const RecordEditStateController: React.FC<RecordEditStateControllerProps> = ({
  active,
  onExit,
  onEnter,
  controlRef,
  enterRef,
  discardInlineTitle,
  discardInlineMessage,
  discardLabel,
  keepEditingLabel,
  onSavingChange,
  onUploadingChange,
  onSaveLabelChange,
  onEditHeldChange,
  dataSource,
  objectName,
  recordId,
  refresh,
  bodyTableIds,
  bodyTablesEditable,
  bodyTablesReadOnly,
  readOnlyNotice,
  unsavedMessage,
  untouchedNotSaved,
  children,
}) => {
  const inline = useInlineEdit();
  // objectstack#44729 — a file still uploading, on the record or in a line, is
  // in neither the draft nor the table yet.
  const uploadGate = useInlineEditUploadGate();
  const uploading = !!uploadGate?.uploading;
  const uploadingLabel = active && uploading ? uploadGate?.busyLabel ?? null : null;
  const pageRecord = useRecordContext();
  const predicateScope = usePredicateScope();
  // [ADR-0162 D4] The object's `closedStates`, as the page's own object
  // definition carries it (the `RecordContextProvider` above this controller).
  const closedStates = (pageRecord?.objectSchema as { closedStates?: unknown } | undefined)?.closedStates;
  const { saveWithOcc, saveBatchWithOcc, conflictDialog } = useOccSave();
  const tablesRef = useRef(new Map<string, BodyTableEditHandle>());
  const [dirtyTables, setDirtyTables] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const { t } = useObjectTranslation();
  const { fieldLabel } = useSafeFieldLabel();
  const { currency: tenantCurrency } = useLocalization();
  // A line that is no refusal ("not submitted, the environment is starting",
  // "not known yet whether this was saved"), held beside the session's `error`
  // it was put in: it is drawn as a warning only while the two are still the
  // same text, so every clear of `error` retires it.
  const [notice, setNotice] = useState<string | null>(null);
  // objectstack#45565 — one save per edit state until it is confirmed: what is
  // saved from the next one is another save.
  const { step: saveStep, attempt: attemptSave, startOver } = useRepeatableSave(
    JSON.stringify([objectName, String(recordId)]),
  );
  useEffect(() => { startOver(); }, [active, startOver]);
  const saveOpen = saveStep !== null;
  const saveLabel = !active
    ? null
    : saveStep?.is === 'stored'
      ? t('form.saveOutcome.openSaved', { defaultValue: 'Open saved version' })
      : saveStep?.is === 'unconfirmed' && saveStep.canAskAgain
        ? t('form.saveOutcome.checkAgain', { defaultValue: 'Check again' })
        : null;
  // Stable by construction (a `useState` initializer), never a memo's identity
  // (ui AGENTS.md #10): the editors key their registration effect on these.
  const [api] = useState(() => ({
    register: (handle: BodyTableEditHandle) => {
      tablesRef.current.set(handle.id, handle);
      return () => {
        if (tablesRef.current.get(handle.id) === handle) tablesRef.current.delete(handle.id);
      };
    },
    reportDirty: (id: string, dirty: boolean) => {
      setDirtyTables((prev) => {
        if (prev.has(id) === dirty) return prev;
        const next = new Set(prev);
        if (dirty) next.add(id); else next.delete(id);
        return next;
      });
    },
  }));
  const session: RecordEditSession = { register: api.register, reportDirty: api.reportDirty, saving };

  // The body tables drawn as editors while the state is open (and one batch
  // can carry them). Keyed on the ids' content, not the set's identity: the
  // page computes the set afresh each render, and every related list on the
  // page reads this value.
  const editedTablesKey = active && bodyTablesEditable ? [...bodyTableIds].sort().join('\n') : '';
  const editorSlot = useMemo<RecordBodyTableEditorSlot | null>(
    () => (editedTablesKey
      ? {
          ids: new Set(editedTablesKey.split('\n')),
          render: ({ objectName: child, relationshipField, title }) => (
            <RecordBodyTableEditor objectName={child} relationshipField={relationshipField} title={title} />
          ),
        }
      : null),
    [editedTablesKey],
  );

  // Enter the record-level session once the edit state opens (the provider's
  // `canEdit` admits it on the render that set `active`), and leave the edit
  // state if the session ends some other way.
  const editing = !!inline?.editing;
  // The page is not read again over an edit (objectstack#44608): the whole page
  // is one edit while the state is open, and outside it so is whatever a part
  // of the page reports as unsaved or saving, such as typed lines.
  const changesHold = useRecordChangesHold();
  useOpenRowEdit(recordId, active || changesHold !== null);
  const canEdit = !!inline?.canEdit;
  const enter = inline?.enter;
  const enteredRef = useRef(false);
  useEffect(() => {
    if (!active) {
      enteredRef.current = false;
      return;
    }
    if (!enteredRef.current && canEdit && !editing) {
      enteredRef.current = true;
      enter?.();
    }
  }, [active, canEdit, editing, enter]);
  const wasEditingRef = useRef(false);
  useEffect(() => {
    if (active && wasEditingRef.current && !editing && !saving) onExit();
    wasEditingRef.current = editing;
  }, [active, editing, saving, onExit]);
  useEffect(() => {
    if (!active) setDirtyTables((prev) => (prev.size === 0 ? prev : new Set()));
  }, [active]);

  useEffect(() => { onSavingChange(saving); }, [saving, onSavingChange]);
  useEffect(() => { onUploadingChange(uploadingLabel); }, [uploadingLabel, onUploadingChange]);
  useEffect(() => { onSaveLabelChange(saveLabel); }, [saveLabel, onSaveLabelChange]);
  // An upload outlives the edit it was started in. One started in a field's
  // in-place editor never had this page's session open: that editor says why.
  const sessionOpen = active || editing;
  const uploadOfSessionRef = useRef(false);
  useEffect(() => {
    if (!uploading) uploadOfSessionRef.current = false;
    else if (sessionOpen) uploadOfSessionRef.current = true;
    onEditHeldChange(uploading && !active
      ? { cancelled: uploadOfSessionRef.current && !sessionOpen }
      : null);
  }, [uploading, active, sessionOpen, onEditHeldChange]);

  const draftKeys = inline ? Object.keys(inline.draft) : [];
  const stored = pageRecord?.data as Record<string, unknown> | null | undefined;
  const dirty = active && ((!!inline && draftHoldsChanges(inline.draft, stored)) || dirtyTables.size > 0);
  useRegisterUnsavedEdits(dirty, unsavedMessage);
  // objectstack#44855 — the edited lines, and the save until the page has read
  // the record again; the field draft is reported by the session itself.
  useReportRecordChanges({ unsaved: active && dirtyTables.size > 0, saving });
  const { droppable, discard } = useDroppableRecordChanges();

  // objectstack#43692 — the record the field draft was typed over, whose version
  // the save sends. While no field is changed it follows the page's reads (all
  // the user sees is the newest read). From the first change on it is held: the
  // page may read the record again meanwhile, and sending that newer version
  // would write the draft over a change the user never answered for.
  const baseRecordRef = useRef<unknown>(undefined);
  const recordRead = pageRecord?.data;
  const drafting = active && draftKeys.length > 0;
  useEffect(() => {
    if (!drafting) baseRecordRef.current = recordRead;
  }, [drafting, recordRead]);
  // The user kept editing after a conflict: what the page shows is older than
  // what is stored, so leaving without saving reads the page again.
  const outdatedRef = useRef(false);
  const reread = pageRecord?.reread;

  const finish = useCallback(async () => {
    outdatedRef.current = false;
    inline?.reset();
    setDirtyTables(new Set());
    onExit();
    await refresh();
  }, [inline, onExit, refresh]);

  const cancel = useCallback(() => {
    inline?.cancel();
    setDirtyTables(new Set());
    onExit();
    // An attempt nobody cleared up may be stored: show what the server holds.
    if (outdatedRef.current || saveOpen) {
      outdatedRef.current = false;
      // The page's re-read after a 409: the newer save may be on the record or on a line.
      void (reread ?? refresh)();
    }
  }, [inline, onExit, reread, refresh, saveOpen]);

  const save = useCallback(async () => {
    if (!inline || saving || uploading || !dataSource || !objectName || recordId == null) return;
    // "Open saved version". ⛔ Never saves what is on screen: lines the earlier
    // attempt created would be created a second time.
    if (saveStep?.is === 'stored') {
      cancel();
      return;
    }
    // Less what the edit itself hid again (objectstack#45513).
    const draft = draftToWrite(inline.draft, {
      saved: pageRecord?.data as Record<string, unknown> | null | undefined,
      objectSchema: pageRecord?.objectSchema,
      scope: predicateScope,
    });
    const handles = [...tablesRef.current.values()];
    inline.setError(null);
    inline.setFieldErrors(null);
    for (const h of handles) h.setErrors(null);
    // A typed amount past its currency's decimal places is refused before
    // anything is written, and never rounded (objectstack#47742).
    const fields = (pageRecord?.objectSchema as { fields?: Record<string, { label?: string } | undefined> } | undefined)?.fields;
    const refused = amountRefusals({
      fields,
      changes: draft,
      saved: pageRecord?.data as Record<string, unknown> | null | undefined,
      tenantCurrency,
      labelOf: (name) => fieldLabel(objectName, name, fields?.[name]?.label || name),
      t,
    });
    const refusedLines = bodyTablesEditable ? handles.flatMap((h) => h.refusedAmounts()) : [];
    if (refused || refusedLines.length > 0) {
      inline.setFieldErrors(refused);
      inline.setError([...Object.values(refused ?? {}), ...(refusedLines.length > 0 ? [refusedLinesText(refusedLines, t)] : [])].join('; '));
      return;
    }
    const tables = bodyTablesEditable
      ? handles.flatMap((h) => {
          const snap = h.snapshot();
          return snap ? [{ id: h.id, ...snap }] : [];
        })
      : [];
    const built = buildRecordEditBatch(objectName, String(recordId), draft, tables, { closedStates });
    // objectstack#35940 — the lines the batch skips untouched: never written,
    // and said so once the save has landed (or had nothing else to write).
    const skipped = tables.reduce((n, table) => n + table.rows.filter(isUntouchedNewRow).length, 0);
    const sayWhatWasSkipped = () => {
      if (skipped > 0) toast.info(untouchedNotSaved(skipped));
    };
    // An untouched record writes no update of its own: the record's op goes
    // when the draft is empty. Found by its owner, not by its index: a closing
    // update is the last op, not op 0.
    const hasDraft = Object.keys(draft).length > 0;
    const kept = built.owners.map((owner) => hasDraft || owner.kind !== 'parent');
    const ops = built.ops.filter((_, i) => kept[i]);
    const owners = built.owners.filter((_, i) => kept[i]);
    if (ops.length === 0) {
      // Everything taken back while an attempt may be stored: read it all again, as Cancel does.
      if (saveOpen) cancel();
      else await finish();
      sayWhatWasSkipped();
      return;
    }
    setSaving(true);
    inline.setSaving(true);
    let landed = false;
    try {
      const baseRecord = baseRecordRef.current;
      // The page behind the edit state shows the stored record: leaving it,
      // with the re-read a conflict owes, loads the other version.
      let leftForTheirs = false;
      const onLoadTheirs = () => {
        leftForTheirs = true;
        outdatedRef.current = true;
        cancel();
      };
      const outcome = tables.length === 0
        // The record alone: a plain update.
        ? await saveWithOcc({ dataSource, objectName, recordId, payload: draft, baseRecord, onLoadTheirs })
        : await attemptSave((options) => saveBatchWithOcc({
            dataSource,
            options,
            onLoadTheirs,
            operations: ops,
            baseRecords: masterDetailBaseRecords(
              ops,
              owners.findIndex((owner) => owner.kind === 'parent'),
              baseRecord,
              tables,
            ),
          }));
      // Nothing was written. "Keep editing": every edit stays, and the page's
      // copy is behind the stored record until it is read again.
      if (outcome.status === 'cancelled') {
        if (!leftForTheirs) outdatedRef.current = true;
        return;
      }
      landed = true;
      await finish();
      sayWhatWasSkipped();
    } catch (err) {
      // The environment was still starting and executed nothing: every edit
      // stays and the notice says the save was not submitted
      // (objectstack#43218). Only the write is asked about: once it landed, a
      // refused re-read says nothing about the save.
      const notExecuted = landed ? null : notExecutedSaveMessage(err, t);
      if (notExecuted) {
        setNotice(notExecuted);
        inline.setError(notExecuted);
        return;
      }
      // More changes than one save takes: none was written, and no field or
      // line of the draft is to blame (objectstack#45358).
      const tooLarge = saveTooLargeMessage(err, t);
      if (tooLarge) {
        inline.setError(tooLarge);
        return;
      }
      // Not known yet, stored by an earlier attempt, or not now: no refusal
      // either, and nothing of the draft is to blame (objectstack#45565).
      const outcome = landed ? null : saveOutcomeMessage(err, t, { inForm: true });
      if (outcome) {
        setNotice(outcome);
        inline.setError(outcome);
        return;
      }
      const refusal = attributeRecordEditRefusal(err, ops, owners);
      inline.setFieldErrors(refusal.fieldErrors);
      // A crash the server withheld names no field and says nothing in its own
      // words (objectstack#46557). Not said once the write landed.
      inline.setError((landed ? null : serverFaultMessage(err, t)) ?? refusal.message);
      for (const h of handles) {
        h.setErrors(refusal.rowErrors[h.id] ?? null, refusal.tableErrors[h.id] ?? null);
      }
    } finally {
      inline.setSaving(false);
      setSaving(false);
    }
  }, [inline, saving, uploading, dataSource, objectName, recordId, bodyTablesEditable, closedStates, pageRecord, predicateScope, finish, cancel, saveOpen, saveStep, untouchedNotSaved, saveWithOcc, attemptSave, saveBatchWithOcc, fieldLabel, tenantCurrency, t]);

  controlRef.current = active ? { save, cancel } : null;

  // Ruling B (「全部保留」): one mode at a time. The edit state enters the same
  // inline session, so an inline session already open is ended first — after
  // a confirm when it holds changes. `wasEditingRef` is cleared before the
  // session ends, so ending it is not read as leaving the edit state.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** What Discard opens in place of the edit state: the record form. */
  const openFormRef = useRef<(() => void) | null>(null);
  const enterNow = () => {
    if (inline?.editing) {
      wasEditingRef.current = false;
      inline.cancel();
    }
    onEnter();
  };
  enterRef.current = active
    ? null
    : {
        requestEnter: () => {
          // Entering would drop a file still uploading, or let it land in the
          // new edit; the header's Edit is off and says so (objectstack#44729).
          if (uploading) return;
          openFormRef.current = null;
          if (droppable || (inline?.editing && draftHoldsChanges(inline.draft, stored))) setConfirmDiscard(true);
          else enterNow();
        },
        requestForm: (open) => {
          openFormRef.current = open;
          if (droppable) setConfirmDiscard(true);
          else open();
        },
      };

  const barShown = Boolean(inline?.error || bodyTablesReadOnly || saveOpen);

  return (
    <RecordEditSessionContext.Provider value={active && bodyTablesEditable ? session : null}>
      <RecordBodyTableEditorSlotContext.Provider value={editorSlot}>
        {children}
      </RecordBodyTableEditorSlotContext.Provider>
      {conflictDialog}
      <AlertDialog open={confirmDiscard} onOpenChange={(open) => { if (!open) setConfirmDiscard(false); }}>
        <AlertDialogContent data-record-edit-discard-inline="">
          <AlertDialogHeader>
            <AlertDialogTitle>{discardInlineTitle}</AlertDialogTitle>
            <AlertDialogDescription>{discardInlineMessage}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{keepEditingLabel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmDiscard(false);
                discard();
                (openFormRef.current ?? enterNow)();
              }}
            >
              {discardLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Mounted while the edit state is on: `SaveConfirming` is a live region,
          and one that appears together with its text is not read out. */}
      {active && (
        <div
          className={barShown
            ? 'sticky bottom-4 z-30 m-4 mb-[max(env(safe-area-inset-bottom),1rem)] space-y-1 rounded-md border bg-background/95 px-3 py-2 text-xs shadow-sm'
            : 'sr-only'}
          data-record-edit-state={barShown ? '' : undefined}
          data-fab-yield={barShown ? '' : undefined}
        >
          {bodyTablesReadOnly && (
            <p className="text-muted-foreground" data-record-edit-tables-read-only="">{readOnlyNotice}</p>
          )}
          {inline?.error && (
            <p
              role="alert"
              className={inline.error === notice
                ? 'rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-warning-subtle-foreground'
                : 'text-destructive'}
              data-record-edit-error=""
            >
              {inline.error}
            </p>
          )}
          <SaveConfirming step={saveStep} />
        </div>
      )}
    </RecordEditSessionContext.Provider>
  );
};
