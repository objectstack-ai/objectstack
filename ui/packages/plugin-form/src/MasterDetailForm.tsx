/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * MasterDetailForm — enter a parent record together with its child "line
 * items" in a single screen, and persist them as one client-orchestrated
 * transaction (see ADR-0001).
 *
 * The parent fields are rendered by the existing <ObjectForm>; the child
 * collection(s) by <LineItemsField>. On submit we build ONE ordered
 * cross-object operation list — parent create/update as op 0, each child a
 * create/update/delete linked to it (via `{ $ref: 0 }` on create, or the
 * known parent id on edit) — and hand it to `dataSource.batchTransaction`
 * through {@link runBatchTransaction}. Client-side rollups are folded into the
 * parent payload so they commit in the same batch.
 *
 * The form is deliberately ignorant of atomicity: a server with the
 * transactional `/api/v1/batch` endpoint commits all-or-nothing, while an
 * adapter without one emulates the batch internally (sequential writes with
 * best-effort compensation, see `emulateBatchTransaction` in `@object-ui/core`).
 * Either way there is no master-detail-specific cleanup code here (ObjectStack
 * objectui #2679 / framework ADR-0034 item 4).
 *
 * No `@objectstack/spec` change: the relationship is a `master_detail` (or
 * `lookup`) FK on the child object.
 */

import React, { Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { BatchTransactionOperation, DataSource, GridFieldMetadata, I18nLabel } from '@object-ui/types';
import { documentLineOrder, evalFieldPredicate, fieldReadOnlyByHand, relatedCreateVisible, resolveAffordance, type FieldRulePredicate, type LineOrderEntry, type runBatchTransaction, type SchemaLike } from '@object-ui/core';
import { computeRow, totalAwaitsSave, decimalSum, isUntouchedNewRow, lineAmountRefusals, refusedLinesText, LineItemsField, preloadGridField, lookupAutofillByField, openLinePicks, columnHelpByField, UNTOUCHED_NEW_ROW, useBooleanValueLabel, withStoredFiles, type BooleanValueLabel, type ColumnHelp, type GridColumn, type LineFieldAccess, type LinePickHost, type LookupAutofillByField } from '@object-ui/fields';
import { Button, cn, toast, FormErrorCount, FormErrorCountContext, FormKeepsInputContext, FormLiveValuesContext, type ComputedDefaultsForm } from '@object-ui/components';
import {
  formatDisplayNumber,
  pickLocalized,
  useDisplayLocale,
  useLocalization,
  useObjectTranslation,
} from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { dataChangeMatches, extractFieldErrors, notifyDataChanged, PredicateScopeProvider, subscribeDataChanges, usePredicateScope, useSafeFieldLabel } from '@object-ui/react';
import { ObjectForm } from './ObjectForm';
import { collectionHeading } from './collectionHeading';
import { closedFormAffordance, fieldWriteGate, lineFieldAccess, type FieldWritePrincipal } from './fieldWriteGate';
import { servedAmountField, servedColumns } from './servedColumns';
import { totalsToCorrect, type TotalledLines } from './storedTotals';
import { amountCurrencyOf, amountsByCurrency, lineCurrencyServed, lineTotal, NoLineTotal, noLineTotalMessage, type CurrencyFieldDef, type LineAmountField } from './lineTotal';
import { useUploadGate, UploadGateProvider, UploadInFlightNotice } from './uploadGate';
import { FormDirtyReportContext, SaveUnknownReportContext } from './formDirtyReport';
import { RecordFieldAccessForForm } from './recordFieldAccess';
import { underLineHeader, useHeldHeader, useHeldValue, type LineHeaderHandoff } from './lineHeader';
import { headerAsStored, taxPercentOf, useHeaderAsStored, type StoredHeader } from './headerAsStored';
import { MasterDetailFrameContext } from './masterDetailFrame';
import { useFormChromeTranslation } from './formChrome';
import { CreatedRecordLine, sitsInPage, usePageCreate } from './createdRecordLine';
import { LineDialog, type LineStep } from './LineDialog';
import { useRepeatedPressGuard } from './repeatedPress';
import { OpenLineNotice, lineAsOpened, markOpenLine, nextPlace, openLineAt, useOpenLineHold, withOwnMarks } from './openLineHold';
import { formSlotGroupRule, FormSlotStore, type FormSlotHandoff, type FormSlotRequest } from './formSlots';
import {
  buildMasterDetailBatch,
  buildMasterDetailEditBatch,
  editBatchParentIndex,
  idOf,
  isBlankRow,
  type BatchEditDetailInput,
  type ChildSchema,
} from './masterDetailTx';
import { isSameStoredValue } from './sanitize';
import { SaveConfirming } from './SaveConfirming';
import { useRepeatableSave } from './useRepeatableSave';
import { OCC_SAVE_KEPT_EDITING, useOccSave, type OccBatchOutcome } from './occSave';
import { masterDetailBaseRecords } from './masterDetailVersions';
import { editHeaderWrite, storedHeaderTotals, type WrittenTotals } from './masterDetailHeader';
import { resolveInitialRecord } from './initialRecord';
import { sectionEntryName } from './sectionFields';
import { deriveDetail, lockColumnsByParentHandLock, offGridAmountColumns, offGridDependentColumns } from './deriveMasterDetail';
import { schemaDefaultValues } from './schemaDefaults';
import { initialRowsFor } from './initialRows';
import { rowAfterEditor, rowForEditor, settleRows } from './computedRowCells';
import { useCreateDefaultsFacts } from './useComputedDefaultsSource';
import { LinesNotRead, linesStatus, type LinesRead, type LinesStatus } from './linesRead';
import { currencyFieldDefsOf, parentCurrencyFieldsOf, followedColumnCurrencies, lineColumnCurrencies } from './parentCurrencyColumns';
// objectui#11428 — the per-row form's offer test is the spec's rule.
import { deriveInlineGridSortField, isInlineRowFormOffered } from '@objectstack/spec/browser-safe';
// objectui#11396 — one `details` entry, by reference: the spec's own type for
// `ComponentPropsMap['object-master-detail-form'].details[]`. Type-only.
import type { ObjectMasterDetailFormProps } from '@objectstack/spec/ui';

/**
 * One detail collection: the `details` entry of
 * `ComponentPropsMap['object-master-detail-form']` in `@objectstack/spec`, on
 * its authoring face (`z.input`, what a document writes), taken by reference
 * rather than restated here (objectui#11396). Since 17.6.0 the spec judges that
 * entry as a closed shape (objectstack-ai/objectstack#21215): `childObject`
 * required, every other member optional, `columns` the spec's inline grid
 * column (the type the line grid's `GridColumn` is), an undeclared key refused
 * by name. `@object-ui/types` takes the whole props row by reference, so
 * `objectui validate` gives the spec's verdict on an entry; this is the
 * TypeScript face of that entry, and
 * `__tests__/masterDetailDetailsMembers-8071.test.tsx` holds the two equal at
 * compile time.
 *
 * ONE key is left off, and it is no longer a fork: `sortField`. This form
 * reads no such member — objectui#11070 round 9 retired the authored override:
 * the child field the grid stamps with each line's position is DERIVED from
 * the child object (`deriveDetail` picks its `position` / `sort_order` / …
 * field) and carried on the resolved entry, and row 2c of that test pins that a
 * written `sortField` is read by nothing. Through 17.6.0 the spec entry still
 * declared it; `@objectstack/spec` 17.7.0 retires it — a `retiredKey()`
 * tombstone on the entry (objectstack-ai/objectstack#21589, landed by PR
 * objectstack-ai/objectstack#21632 as `6ec54f00`) — so both published zod faces
 * refuse an authored `sortField` with the spec's retired-key message
 * (objectui#11717). The entry still LISTS the key as that tombstone, and the
 * omission below keeps it off this face rather than offer a member whose only
 * legal value is absence. That omission is the whole of what is hand-written
 * about the shape.
 *
 * Where each member lands — the renderer's reading, which the spec's
 * description does not carry:
 * - `childObject` names the child object; `relationshipField` is the FK on the
 *   child back to the parent, auto-detected from the child's `master_detail` /
 *   `lookup` field that references the parent when omitted.
 * - `columns` are the line grid's editable columns, derived from the child's
 *   fields (via `DataSource.getObjectSchema`) when omitted; `formFields` are
 *   the per-row expand form's field names (broader than `columns`: rich types
 *   included), derived likewise.
 * - `inlineMode`: `grid` = editable cells, `form` = read-only list + per-row
 *   full form; resolved from the parent field group that places the child
 *   (`fieldGroups[].inlineEdit`) when omitted, and `'grid'` when that is
 *   absent too (never picked from the child's shape).
 * - `amountField` is the CHILD column summed, and reaches the grid as its
 *   `totalField`; `totalField` is the PARENT field the sum is saved to, and is
 *   not forwarded to the grid. The sum saved to `totalField` is taken from the
 *   resolved `amountField` alone (authored, else the placing field group's
 *   `amountField`): no column is summed for its name, and the spec
 *   refuses an entry that names `totalField` without `amountField`
 *   (objectstack#41466).
 * - `title` heads the collection's section; unset, the label of the parent
 *   field group that places it, else the child's plural label, else `Line
 *   Items` (objectstack#41075, `collectionHeading.ts`);
 *   `minRows`, `maxRows` and `addLabel` reach the grid under the same names.
 * - `initialRows` is how many blank lines a grid collection starts with on a
 *   create form, capped at `maxRows` (objectstack#41374, `initialRows.ts`).
 */
export type MasterDetailDetailConfig = Omit<
  NonNullable<ObjectMasterDetailFormProps['details']>[number],
  'sortField'
>;

export interface MasterDetailFormSchema {
  type?: 'object-master-detail-form';
  /** Parent object name, e.g. 'expense_claim'. */
  objectName: string;
  mode?: 'create' | 'edit';
  /**
   * `string | number` to match `ObjectFormSchema` and the drawer/modal/
   * tabbed/wizard envelopes that hand a record straight through to this form —
   * a numeric primary key is a real backend shape. Narrowed to a string only at
   * the batch-transaction boundary, whose `BatchTransactionOperation.id` is a
   * string by protocol.
   */
  recordId?: string | number;
  /** Prefilled parent header values (create mode) — seeds the parent form's
   *  initial values, e.g. a conversion wizard carrying the lead/account over. */
  initialValues?: Record<string, any>;
  initialData?: Record<string, any>;
  /** Parent form sections/fields — passed straight through to ObjectForm. */
  sections?: any[];
  fields?: any[];
  formType?: 'simple' | 'tabbed';
  /**
   * The parent header form's initially active tab (a section name) and tab
   * strip position, read when `formType` is `'tabbed'`, and its field layout —
   * passed straight through to the header `ObjectForm`, as `sections` are
   * (objectstack-ai/objectstack#26843).
   */
  defaultTab?: string;
  tabPosition?: 'top' | 'bottom' | 'left' | 'right';
  layout?: 'vertical' | 'horizontal';
  /**
   * `title`, `submitText` and `cancelText` are the spec's `I18nLabel`, as
   * `ComponentPropsMap['object-master-detail-form']` in `@objectstack/spec`
   * declares them: a plain string or an inline per-locale map such as
   * `{ en: 'Purchase order', 'zh-CN': '采购单' }`. The form resolves each one
   * with `pickLocalized` against the active UI language
   * (`useObjectTranslation().language`) before it reaches the screen
   * (objectui#10935).
   *
   * `title` names the record in the built-in edit-save toast ("… saved",
   * pack key `form.savedNamed`), which shows only when the host supplies no
   * `onSuccess`.
   */
  title?: I18nLabel;
  /** Label of the Save button. Defaults to the session locale's `common.save`
   *  (edit) or `form.create` ('Save' / 'Create' in English). */
  submitText?: I18nLabel;
  /** Label for the Cancel button in the action bar, which renders only when the
   *  host supplies `onCancel`. Defaults to the session locale's `common.cancel`
   *  ('Cancel' in English); an authored label, a string or a per-locale map,
   *  always wins (objectui#11039). */
  cancelText?: I18nLabel;
  /** Hide the bottom Save/Cancel action bar — e.g. a non-persisting design
   *  preview. Defaults to shown (the form owns the only Save in this layout). */
  showSubmit?: boolean;
  /** One or more child collections. */
  details: MasterDetailDetailConfig[];
  /** Parent header field holding a tax rate (percent). When the parent form has
   *  this field, a live Subtotal / Tax / Total stack renders under the lines.
   *  Defaults to `tax_rate`; the stack only appears if the field is present. */
  taxRateField?: string;
  /**
   * Called with the saved header. `outcome.openSaved`: the person asked for the
   * version an earlier attempt had stored, so the host opens that record.
   */
  onSuccess?: (parent: any, outcome?: { openSaved?: boolean }) => void | Promise<void>;
  /**
   * Called after a refused save, for bookkeeping only (logging, custom focus
   * handling, …) — NOT for showing the failure to the user. The form
   * renderer already toasts every rejected write for any host `submitHandler`
   * (objectui#7354); a host that also toasts here puts the same refusal on
   * screen twice.
   */
  onError?: (err: Error) => void;
  onCancel?: () => void;
  className?: string;
}

/** Rows keyed by their persisted id (when known), for edit-mode diffing. */
interface RowState {
  rows: Record<string, any>[];
  /**
   * Snapshot of the persisted rows (edit mode) for diffing on submit. Two
   * writers: the children-fetch effect sets it from the read, and every
   * successful edit save advances it to what that save wrote
   * ({@link childRowsAfterSave}, objectui#10564).
   */
  original: Record<string, any>[];
  /** The first read these rows came with (edit mode), or its failure (objectstack#44936). */
  read?: LinesRead;
}

/** One detail collection as the edit batch was built from it. */
interface SavedDetailInput {
  entryId: string;
  /** The exact input handed to `buildMasterDetailEditBatch`. */
  input: BatchEditDetailInput;
}

/**
 * What one SUCCESSFUL edit batch wrote to one detail collection: the child-row
 * form of `advanceLoadedRecord`, the parent record's baseline advance
 * (objectui#10156 / objectui#10564).
 */
interface SavedChildRows {
  entryId: string;
  /**
   * The `original` the batch diffed against. The advance lands only while it
   * is still the collection's baseline: a reload that replaced the row state
   * while the save was in flight has set a newer one.
   */
  diffedAgainst: Record<string, unknown>[];
  /** Each row the batch CREATED (the row object it was built from) → the id the server gave it. */
  createdIds: Map<object, unknown>;
  /** The baseline after the save: every persisted row, laid over with what this batch wrote to it. */
  original: Record<string, unknown>[];
}

/**
 * Whether a `create` operation's payload was built from `row`: every field it
 * writes, other than the parent link the builder sets, holds the row's value.
 * The builder only drops keys from a row (sanitize) and writes its files as the
 * ids the server stores, so `row` is handed in with its files in that form too
 * (objectstack#47935).
 */
function isBuiltFrom(
  data: Record<string, unknown> | undefined,
  row: Record<string, unknown>,
  relationshipField: string,
): boolean {
  return Object.entries(data ?? {}).every(
    ([k, v]) => k === relationshipField || isSameStoredValue(v, row[k]),
  );
}

/**
 * The child rows' baseline after an edit batch COMMITTED (objectui#10564).
 *
 * A form that stays mounted after a save must not diff its next save against
 * the rows as FIRST read. Against that stale baseline a row the save created
 * is still id-less and is created again; a row the save deleted is deleted
 * again; and a cell changed back to its first-read value compares clean and is
 * dropped while the server keeps the saved value.
 *
 * Two facts come from the batch, and nothing is inferred beyond them:
 *
 * - **Ids.** `batchTransaction` answers `results` index-aligned with the
 *   operations, a create echoing the record it wrote (`DataSource`'s contract;
 *   the server's `/batch` and `emulateBatchTransaction` both do). The edit
 *   builder puts the parent at index 0 and then, collection by collection in
 *   the order it was handed them, one `create` per non-blank row without an
 *   id, in row order; a parent update that closes the record goes last
 *   instead (ADR-0162 D4), so the parent is skipped by its index, `parentIndex`. Each such row is paired with the next create operation,
 *   and the pair is checked ({@link isBuiltFrom}) before it is trusted. A pair
 *   that does not check out stops the pairing: the rows left unpaired stay
 *   creates, which is the behaviour before this advance, never a row updating
 *   another row's record. A create echo without an id leaves its row a create
 *   too.
 * - **Written values.** What the batch sent, laid over the row as read — the
 *   same rule `advanceLoadedRecord` applies to the parent. A row the batch
 *   deleted leaves the baseline; a row it did not touch keeps its snapshot.
 *
 * Pure, and it does not throw: it runs between a committed batch and the
 * parent's own advance, where a throw would report a save that landed as a
 * failure.
 */
function childRowsAfterSave(
  ops: BatchTransactionOperation[],
  results: unknown,
  details: SavedDetailInput[],
  parentIndex: number,
): SavedChildRows[] {
  const echoes = Array.isArray(results) ? results : [];
  const creates: Array<{ op: BatchTransactionOperation; echo: unknown }> = [];
  ops.forEach((op, k) => {
    if (k !== parentIndex && op.action === 'create') creates.push({ op, echo: echoes[k] });
  });
  let nextCreate = 0;
  let pairingLost = false;

  const saved = details.map(({ entryId, input }): SavedChildRows => {
    const { childObject, relationshipField } = input;
    const rows = input.rows || [];
    const original = input.original || [];
    const createdIds = new Map<object, unknown>();
    const written = new Map<unknown, Record<string, unknown>>();

    for (const row of rows) {
      if (pairingLost) break;
      if (idOf(row) != null || isBlankRow(row, relationshipField)) continue;
      const pair = creates[nextCreate];
      if (!pair || pair.op.object !== childObject || !isBuiltFrom(pair.op.data, withStoredFiles(row, input.childSchema?.fields), relationshipField)) {
        pairingLost = true;
        break;
      }
      nextCreate += 1;
      const id = idOf(pair.echo);
      if (id == null) continue;
      createdIds.set(row, id);
      written.set(id, pair.op.data ?? {});
    }
    for (let k = 0; k < ops.length; k++) {
      const op = ops[k];
      if (k !== parentIndex && op.action === 'update' && op.object === childObject && op.id != null) {
        written.set(op.id, op.data ?? {});
      }
    }

    const before = new Map<unknown, Record<string, unknown>>();
    for (const r of original) {
      const id = idOf(r);
      if (id != null) before.set(id, r);
    }
    const next: Record<string, unknown>[] = [];
    for (const row of rows) {
      const id = idOf(row) ?? createdIds.get(row);
      if (id == null) continue;
      const was = before.get(id);
      const wrote = written.get(id);
      if (!was && !wrote) continue;
      const entry: Record<string, unknown> = { ...(was ?? {}), ...(wrote ?? {}) };
      if (idOf(entry) == null) entry.id = id;
      next.push(entry);
    }
    return { entryId, diffedAgainst: input.original, createdIds, original: next };
  });

  if (pairingLost || nextCreate !== creates.length) {
    console.warn(
      '[MasterDetailForm] could not pair every row created by this save with its create operation; an unpaired row keeps no id, and the next save creates it again.',
    );
  }
  return saved;
}

/**
 * What happened to one detail entry's schema resolution (objectui#6372).
 *
 * A plain `MasterDetailDetailConfig[]` cannot express this. An entry whose
 * fetch FAILED and one that is STILL IN FLIGHT are represented identically —
 * both are simply an entry with no `columns` — so the renderer showed the same
 * "Loading columns…" for both. For the failed one that message never ends: the
 * fetch that would have supplied those columns has already failed and is not
 * retried, so nothing can ever replace it.
 */
type DetailResolution =
  /** The schema fetch has not settled yet — "Loading columns…" is TRUE here. */
  | 'pending'
  /** No `childObject` was authored, so no fetch was made (objectui#5940). */
  | 'declined'
  /** Columns are hydrated, or were fully authored to begin with. */
  | 'ready'
  /** The schema fetch THREW — columns can never arrive (objectui#6372). */
  | 'failed'
  /**
   * The schema LOADED FINE, but `deriveDetail` threw on it (objectui#6394) —
   * almost always "no lookup/master_detail field on the child references the
   * parent". A CONFIGURATION error, not a load error, which is why it is a
   * state of its own rather than a second reading of `failed`: the remedy is a
   * key the author writes (`relationshipField`), not a reload, and the two
   * placeholders must not borrow each other's copy.
   */
  | 'underivable';

/** A detail that names its relationship and gives every column a `type`: nothing of it is derived. */
const isFullyConfigured = (d: MasterDetailDetailConfig): boolean =>
  !!d.relationshipField && !!d.columns?.length && d.columns.every((c) => !!c.type);

/**
 * One authored detail collection, plus the two pieces of per-entry metadata a
 * bare `MasterDetailDetailConfig[]` could not carry: WHICH entry this is, and
 * WHAT happened to it.
 *
 * ⭐ Both defects this record closes came from the same absence. With no
 * per-entry metadata, "what happened to this entry" (objectui#6372) and "which
 * entry is this" (objectui#6371) were BOTH inferred from the entry's position
 * in the array. One record answers both, which is why they land together:
 * either one alone would have reshaped this structure and the second would
 * then have rewritten the first.
 */
interface DetailEntry {
  /**
   * Stable identity, synthesized ONCE from the incoming config — never the map
   * index of the rendered array. See {@link synthesizeDetailIds}.
   */
  id: string;
  /** The authored config, with derived columns / FK folded in once resolved. */
  config: MasterDetailDetailConfig;
  status: DetailResolution;
  /**
   * The child field the line grid stamps with each line's position, so a
   * drag-reorder persists: `deriveDetail`'s pick (the child object's
   * `position` / `sort_order` / … field), handed to the grid as `sortField`.
   * Derived only, never authored (objectui#11070 round 9), so it lives here
   * beside the other resolved state rather than on the authored config. A fully
   * configured entry takes it off the child too (objectstack#46750). Absent
   * when the child could not be read or has no such field.
   */
  sortField?: string;
  /** objectstack#46624 — the order the lines are read in: `deriveDetail`'s, like `sortField`. */
  lineOrder?: LineOrderEntry[];
  /**
   * The child object's own definition of `config.amountField`, kept from the
   * schema the resolve effect loaded, so the document totals stack can read the
   * amount's currency off the FIELD (objectui#11132). A fully configured entry
   * gets it where the lines are drawn (objectstack#45940).
   * Absent when no schema was loaded or the child declares no such field; the
   * stack then resolves to the tenant's currency. Internal state, never part of
   * the authored config.
   */
  amountFieldDef?: CurrencyFieldDef;
  /**
   * The resolve effect's column derivation for this entry, re-runnable with
   * another `booleanLabel` (objectui#12924): the same `deriveDetail` call over
   * the same child schema and authored config. The line grid's columns are
   * drawn through it at render, keyed on the session's two boolean words, so
   * a catalogue that lands after the child schema re-labels a derived
   * `boolean` / `toggle` column's options without re-running the effect.
   * Absent when the entry was not derived. Internal state, never part of the
   * authored config.
   */
  columnsWith?: (booleanLabel: BooleanValueLabel) => GridColumn[];
  /**
   * The amount column and the computed fields it reads that `config.columns`
   * leaves out (`offGridAmountColumns`, objectstack#45096), and the fields an
   * edit of another cell may empty (`offGridDependentColumns`,
   * objectstack#46040), set where the lines are drawn. Internal state, never part of the authored config.
   */
  offGridColumns?: GridColumn[];
  /**
   * Which child fields the save writes for this person (`lineFieldAccess`), set
   * where the lines are drawn. Internal state, never part of the authored config.
   */
  fieldAccess?: LineFieldAccess;
  /**
   * The child fields' declared `lookupAutofill` pairs, by lookup field name,
   * read from the schema the resolve effect loaded and handed to the line grid
   * (`GridField`'s `lookupAutofill`): a grid column carries no field
   * definition. A fully configured entry takes them too (objectstack#46433):
   * no column key states them. Absent when no schema was loaded for this
   * entry. Internal state, never authored.
   */
  lookupAutofill?: LookupAutofillByField;
  /**
   * The child fields' help text, by field name (`columnHelpByField`), read
   * from the schema the resolve effect loaded, the definition the record form
   * reads too, and handed to the line grid's column headers (`GridField`'s
   * `columnHelp`, objectstack#35804). Absent when no schema was loaded for
   * this entry. Internal state, never authored.
   */
  columnHelp?: ColumnHelp;
  /**
   * The child fields whose currency follows the header through this entry's
   * relationship (ADR-0144 D2 as amended), by name, read from the schema the
   * resolve effect loaded (`parentCurrencyFieldsOf`). The line grid draws
   * those columns, and the totals stack an amount among them, in the header's
   * currency. Internal state, never authored.
   */
  parentCurrencyFields?: ReturnType<typeof parentCurrencyFieldsOf>;
  /**
   * The child fields that hold an amount of money, by name
   * (`currencyFieldDefsOf`): a pick copies an amount into a line column only
   * in the same currency (objectstack#36249). Internal state, never authored.
   */
  currencyFields?: ReturnType<typeof currencyFieldDefsOf>;
}

/**
 * The child object's definition of `fieldName`, or `undefined` when the name is
 * unset or the child declares no such field.
 */
function childFieldDef(
  childSchema: { fields?: Record<string, unknown> } | undefined,
  fieldName: string | undefined,
): CurrencyFieldDef {
  if (!fieldName) return undefined;
  const def = childSchema?.fields?.[fieldName];
  return def && typeof def === 'object' ? (def as CurrencyFieldDef) : undefined;
}

/** The header object's definition of `fieldName`, once the header form's read of it landed. */
function headerFieldDef(objectSchema: unknown, fieldName: string | undefined): unknown {
  const fields = (objectSchema as { fields?: Record<string, unknown> } | null | undefined)?.fields;
  return fieldName ? fields?.[fieldName] : undefined;
}

/** An entry's amount field and what says its currency, or `undefined` when it names none. */
function lineAmountFieldOf(entry: DetailEntry): LineAmountField | undefined {
  const { amountField, relationshipField } = entry.config;
  return amountField
    ? { amountField, relationshipField, amountFieldDef: entry.amountFieldDef, parentCurrencyFields: entry.parentCurrencyFields }
    : undefined;
}

/**
 * The document's subtotal in each currency its lines hold, in the order the
 * lines name them. Amounts in two currencies are never added
 * (objectstack#46010); an amount with no known currency is in a sum of its own,
 * as in the line grid's total row. Before any line has an amount there is one
 * sum, 0, in the currency every collection's amount field states, if it is one.
 *
 * A line the save skips adds nothing (`amountsByCurrency`).
 */
function subtotalsByCurrency(
  entries: DetailEntry[],
  linesOf: (entry: DetailEntry) => Record<string, any>[],
  tenantCurrency: string | undefined,
  header: Readonly<Record<string, unknown>>,
): [currency: string | undefined, subtotal: number][] {
  const amounts = new Map<string | undefined, number[]>();
  const stated = new Set<string | undefined>();
  for (const entry of entries) {
    const field = lineAmountFieldOf(entry);
    if (!field) continue;
    const currencyOf = amountCurrencyOf(field, tenantCurrency, header);
    stated.add(currencyOf());
    for (const [currency, counted] of amountsByCurrency(linesOf(entry), field, currencyOf)) {
      amounts.set(currency, [...(amounts.get(currency) ?? []), ...counted]);
    }
  }
  if (amounts.size === 0) amounts.set(stated.size === 1 ? [...stated][0] : undefined, []);
  return [...amounts].map(([currency, counted]) => [currency, decimalSum(counted)]);
}

/**
 * The fraction width of a totals line with no currency: the historical two
 * places the stack always showed, which is also `CurrencyField`'s width when
 * no currency resolves.
 */
const PLAIN_AMOUNT_DIGITS = 2;

/**
 * One line of the document totals stack, in the display locale (objectui#9909).
 *
 * With a currency, the amount is `Intl`'s own currency format through
 * `formatDisplayNumber`, the formatter the line grid's currency cells use. So
 * the sign sits where the locale puts it (`$1,234.50`, `1.234,50 $` in de-DE)
 * and the width is the currency's CLDR fraction digits, the default `Intl`
 * applies to `style: 'currency'`: 2 for USD, 0 for JPY, 3 for KWD. A
 * currency's decimal places are the currency's, not a setting.
 *
 * Without one, a plain number at {@link PLAIN_AMOUNT_DIGITS}. A code `Intl`
 * refuses (`RangeError: Invalid currency code`) is shown as the code beside
 * that plain number, as `CurrencyField` and the grid cells show one, rather
 * than taking the form down; the digits stay in the display locale.
 */
function formatTotalsAmount(n: number, currency: string | undefined, locale: string): string {
  const plain = () =>
    formatDisplayNumber(n, { locale, minimumFractionDigits: PLAIN_AMOUNT_DIGITS, maximumFractionDigits: PLAIN_AMOUNT_DIGITS });
  if (!currency) return plain();
  try {
    return formatDisplayNumber(n, { locale, currency });
  } catch {
    return `${currency} ${plain()}`;
  }
}

/**
 * Give every authored detail entry an identity that does not change when a
 * SIBLING moves.
 *
 * ## The hazard, stated correctly
 *
 * ⛔ The old key — `${d.childObject}` joined to the map index — did NOT
 * collide. The index is unique among siblings by construction, so two declined
 * details keyed as `undefined-0` and `undefined-1`: distinct, no React
 * duplicate-key warning, no remount collision. Anyone re-deriving this starts
 * from the INDEX-IDENTITY hazard, never from a collision claim (objectui#6371
 * corrects the record on that point).
 *
 * The real defect: for a declined entry the DATA half of that key is
 * `undefined`, so the entry's identity was purely its POSITION — and the
 * row-state store was addressed the same way. Reordering or removing an entry
 * therefore re-associated a collection's DOM node, its rows, AND its
 * contribution to the document subtotal with a different collection.
 *
 * ## What the identity is
 *
 * A named collection is identified by the child object it lists: the half of
 * the old key that actually carried data, and the half that survives a
 * reorder. A DECLINED entry has no such half — the decline is precisely the
 * absence of one — so its identity is its AUTHORED POSITION in the incoming
 * `details` array, synthesized here, once, at config time.
 *
 * Two collections may legitimately list the SAME child object, so an
 * occurrence counter separates them without sending the named case back to
 * position. Two entries indistinguishable in the config stay indistinguishable
 * here: that ambiguity is authored, not introduced.
 */
function synthesizeDetailIds(raw: MasterDetailDetailConfig[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((d, authoredPosition) => {
    // The prefixes keep the two namespaces apart, so a child object literally
    // named `pos:0` cannot take a declined entry's identity.
    const base = d.childObject ? `obj:${d.childObject}` : `pos:${authoredPosition}`;
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    return nth === 0 ? base : `${base}~${nth}`;
  });
}

/**
 * objectui#10853 — `useDataInvalidation` (`@object-ui/react`) for a SET of
 * objects: each name's nonce moves once per change the data-invalidation bus
 * reports for it.
 *
 * The edit-mode lines read one child object per detail collection, and the
 * collections are authored, so there is no fixed number of hook calls to make.
 * This is the same bus and the same test, not a second channel:
 * `subscribeDataChanges` is the listener set `useDataInvalidation` subscribes
 * through, and `dataChangeMatches` its matcher. It is applied object-level (no
 * `recordId`), because a collection is many records of its object.
 *
 * Keyed on the set's CONTENT, so a fresh array of the same names neither
 * resubscribes nor resets a nonce (AGENTS.md #10).
 */
function useObjectsInvalidation(objectNames: readonly string[]): Readonly<Record<string, number>> {
  const namesKey = JSON.stringify(Array.from(new Set(objectNames)).sort());
  const [nonces, setNonces] = useState<Record<string, number>>({});
  useEffect(() => {
    const names = JSON.parse(namesKey) as string[];
    if (names.length === 0) return;
    const unsubscribe = subscribeDataChanges((change) => {
      const hit = names.filter((name) => dataChangeMatches(change, name));
      if (hit.length === 0) return;
      setNonces((prev) => {
        const next = { ...prev };
        for (const name of hit) next[name] = (next[name] ?? 0) + 1;
        return next;
      });
    });
    return () => {
      unsubscribe();
    };
  }, [namesKey]);
  return nonces;
}

/**
 * objectui#10853 — whether one collection holds lines the user has not saved:
 * the edit save's own row diff (`buildMasterDetailEditBatch`) finds something
 * to write to it OTHER than the parent link. A user's edit therefore reads as
 * unsaved exactly when the save would send it, and a line changed back to its
 * stored value (a revert) reads as saved again.
 *
 * The parent link is set aside on purpose, and it is the one place the two
 * disagree. The save restates the link on every row it writes, as the parent
 * id in string form, and a row read back can carry it in another form (a
 * numeric id, an expanded lookup); against such a backend the save restates it
 * on every row while this reads the lines as saved. That restatement is not the
 * user's input, so it does not hold a re-read.
 */
function linesUnsaved(
  state: RowState | undefined,
  detail: MasterDetailDetailConfig,
  parentId: string,
  childSchema: ChildSchema,
  perms: FieldWritePrincipal,
): boolean {
  if (!state || !detail.relationshipField) return false;
  const relationshipField = detail.relationshipField;
  const ops = buildMasterDetailEditBatch('', parentId, {}, [
    {
      childObject: detail.childObject,
      relationshipField,
      rows: state.rows,
      original: state.original.map((row) => ({ ...row, [relationshipField]: parentId })),
      childSchema,
      perms,
    },
  ]);
  // Op 0 is the (empty) parent update the builder always leads with.
  return ops.length > 1;
}

/**
 * The header's RECORD, as the header itself obtained it (objectui#13062): the
 * record its edit-mode read answered, or the record a create form opens on;
 * and the header object's FIELD NAMES, as its schema read answered them.
 *
 * The line grids evaluate their `parent.*` rules against the record, and the
 * totals stack asks whether the header carries the tax-rate field. Before
 * #13062 both read a DOM scrape of the header taken at mount and on three
 * timers (120 / 360 / 800 ms), so a header that answered later than the last
 * tick left `parent` empty: a stored paid invoice opened with its locked line
 * cells editable.
 *
 * A listener set, not React state in <MasterDetailForm>: a landing reaches only
 * <MasterDetailLines>, and never re-renders the header <ObjectForm> (#1581).
 */
interface HeaderRecordFeed extends StoredHeader {
  /** The header object's field names, once its schema read has answered. */
  objectFields: readonly string[] | null;
  /**
   * The header object's whole-record hand lock (`ObjectSchema.uiReadonlyWhen`),
   * landed with its field names (objectstack#38249); `undefined` until then or
   * when the object declares none.
   */
  objectHandLock: unknown;
  /**
   * The header object's `closedStates`, landed with its field names: the edit
   * save writes a header write that closes the record last (ADR-0162 D4).
   * `undefined` until then or when the object declares none.
   */
  objectClosedStates: unknown;
  /**
   * The header object's `fieldGroups`, landed with its field names: a
   * collection a group places is headed with that group's label
   * (objectstack#41075, `collectionHeading.ts`). `undefined` until then.
   */
  objectFieldGroups: unknown;
  /**
   * The header object's definition itself, landed with its field names: the
   * line that names a created record reads its name field off it
   * (objectstack#44210), and the header's reading as stored its fields.
   * `undefined` until then.
   */
  objectSchema: unknown;
  /**
   * The header's own `getObjectSchema(objectName)` answer, once it asked
   * (objectstack#41414): the collections' resolution reads the parent's field
   * groups off it instead of asking a second time.
   */
  objectSchemaAnswer: Promise<unknown> | undefined;
  /** Bumped per header record read started, so only the newest answer lands. */
  seq: number;
  /**
   * Takes every value the header form holds, unsaved edits included
   * (`FormLiveValuesContext`, objectstack#45389). A field the form has not
   * registered yet reads `undefined`: the record's own value stands for it.
   */
  report: (values: Readonly<Record<string, unknown>>) => void;
}

function createHeaderRecordFeed(opening: Record<string, unknown>, isNew: boolean): HeaderRecordFeed {
  const feed: HeaderRecordFeed = {
    isNew, record: opening, values: null, objectFields: null, objectHandLock: undefined, objectClosedStates: undefined, objectFieldGroups: undefined, objectSchema: undefined, objectSchemaAnswer: undefined, seq: 0, listeners: new Set(),
    report: (values) => {
      feed.values = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
      feed.listeners.forEach((listener) => listener('values'));
    },
  };
  return feed;
}

/**
 * The full form of one line, its pickers reading the header as the user has it
 * (objectstack#45389), as the line's cells in the grid do. A component of its
 * own, so a header edit redraws this form and never the header.
 *
 * A pick in it fills what the same pick in the grid fills (objectstack#46308):
 * `pickHost` is what the grid judges by, and the line carries what the picks
 * filled from the grid to this form and back.
 */
function LineObjectForm({ header, line, storedLine, pickHost, relationshipField, childSchema, schema, dataSource }: {
  header: HeaderRecordFeed;
  /** The line as this form opened on it. */
  line: Record<string, unknown>;
  /** The line as the server holds it; `undefined` on one not saved yet. */
  storedLine: Record<string, unknown> | undefined;
  pickHost: LinePickHost;
  relationshipField: string | undefined;
  childSchema: { fields?: Record<string, unknown> } | undefined;
  schema: Record<string, unknown> & { onSuccess: (values: Record<string, any>) => void };
  dataSource: DataSource | undefined;
}) {
  const [picks] = useState(() => openLinePicks(line));
  const linePicks = useMemo(() => ({ line: picks, host: pickHost }), [picks, pickHost]);
  const record = useHeldHeader(header, [{ relationshipField, defs: Object.values(childSchema?.fields ?? {}) }]);
  const lineHeader = useMemo(
    () => (record && relationshipField ? { field: relationshipField, record } : undefined),
    [record, relationshipField],
  );
  const onSuccess = (values: Record<string, any>) => schema.onSuccess(picks.appliedTo(values));
  // The line's rules read the document as `parent`, as they do in the grid.
  const parent = useHeaderAsStored(header);
  const ambient = usePredicateScope();
  const scope = useMemo(() => ({ ...ambient, parent }), [ambient, parent]);
  const handoff: LineHeaderHandoff = { lineHeader, linePicks, storedLine };
  return (
    <PredicateScopeProvider scope={scope}>
      <ObjectForm schema={{ ...schema, onSuccess, ...handoff } as any} dataSource={dataSource} />
    </PredicateScopeProvider>
  );
}

/**
 * The data source the header <ObjectForm> reads through, observing the two
 * reads that ARE the header's record and field set: `findOne(objectName,
 * recordId)` and `getObjectSchema(objectName)`. The header's own value channels
 * do not carry them. <ObjectForm> forwards no value callback to its host, and
 * the form renderer's `onChange` keeps a `defaultValues` reset (the record
 * landing) off its channel by design (#2968, #5235). The read itself is the
 * moment the record lands, and every re-read of it (a data-invalidation
 * re-read, a remount) lands here too.
 *
 * Every call is passed through untouched: the same arguments, the same
 * promise back (its rejection still reaches the header), with `this` the
 * caller's own data source. A read of any other record or object (a lookup's
 * display read, say) is not observed.
 */
function observeHeaderReads(
  dataSource: DataSource | undefined,
  objectName: string,
  recordId: string | number | undefined,
  feed: HeaderRecordFeed,
): DataSource | undefined {
  if (!dataSource) return dataSource;
  const readsRecord = recordId !== undefined && recordId !== null && recordId !== '';
  const bound = new Map<PropertyKey, unknown>();
  const observe = (answer: unknown, land: (value: unknown) => void) => {
    // The header reports its own failed read; nothing lands here.
    Promise.resolve(answer).then(land, () => undefined);
  };
  return new Proxy(dataSource, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (!bound.has(prop)) {
        const call = (args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(target, args);
        let wrapped: unknown;
        if (prop === 'findOne' && readsRecord) {
          wrapped = (...args: unknown[]) => {
            const answer = call(args);
            if (args[0] === objectName && String(args[1]) === String(recordId)) {
              const seq = ++feed.seq;
              observe(answer, (record) => {
                if (seq !== feed.seq) return; // a newer read superseded this one
                feed.record = (record ?? {}) as Record<string, unknown>;
                feed.listeners.forEach((listener) => listener('record'));
              });
            }
            return answer;
          };
        } else if (prop === 'getObjectSchema') {
          wrapped = (...args: unknown[]) => {
            const answer = call(args);
            if (args[0] === objectName) {
              feed.objectSchemaAnswer = Promise.resolve(answer);
              observe(answer, (objectSchema) => {
                const served = objectSchema as {
                  fields?: Record<string, unknown>;
                  uiReadonlyWhen?: unknown;
                  closedStates?: unknown;
                  fieldGroups?: unknown;
                } | null;
                const fields = served?.fields;
                feed.objectFields = fields ? Object.keys(fields) : [];
                feed.objectHandLock = served?.uiReadonlyWhen ?? undefined;
                feed.objectClosedStates = served?.closedStates ?? undefined;
                feed.objectFieldGroups = served?.fieldGroups ?? undefined;
                feed.objectSchema = served ?? undefined;
                feed.listeners.forEach((listener) => listener('objectFields'));
              });
            }
            return answer;
          };
        } else {
          wrapped = (value as (...a: unknown[]) => unknown).bind(target);
        }
        bound.set(prop, wrapped);
      }
      return bound.get(prop);
    },
  });
}

/**
 * The header fields an author DECLARED for the form — its `sections`' members,
 * else its `fields` — or null when it declares none and the header draws the
 * object's own field set. The same precedence <ObjectForm> draws by.
 */
function declaredHeaderFields(schema: {
  sections?: ReadonlyArray<{ fields?: unknown[] } | null | undefined>;
  fields?: unknown[];
}): string[] | null {
  const names = (entries: unknown[] | undefined) =>
    (entries ?? []).map(sectionEntryName).filter((n): n is string => typeof n === 'string');
  if (schema.sections?.length) return schema.sections.flatMap((section) => names(section?.fields));
  if (schema.fields?.length) return names(schema.fields);
  return null;
}

/**
 * A configuration hint's pack sentence, with each `{{hole}}` rendered as code
 * (objectui#11160).
 *
 * The three collection hints below name what the author has to find or set: a
 * property (`childObject`, `relationshipField`) or an object's name. Those stay
 * code and are never translated, so the pack sentence carries a hole for each.
 * The caller asks `t` for the sentence with every hole filled by itself, and
 * this splits the text on the holes and puts each one's value in its place, in
 * whatever order the locale's word order puts them. `LineItemsPanel`'s
 * `form.lineItems.noChildObject` split is the one-hole form of the same move.
 */
function withCodeHoles(sentence: string, holes: Record<string, string | undefined>): React.ReactNode[] {
  const names = Object.keys(holes);
  const pattern = new RegExp(`(${names.map((name) => `\\{\\{${name}\\}\\}`).join('|')})`);
  return sentence.split(pattern).map((part, i) => {
    const name = names.find((n) => part === `{{${n}}}`);
    return name === undefined ? part : (
      <code key={i} className="font-mono">{holes[name]}</code>
    );
  });
}

/**
 * A line without the untouched mark `LineItemsField`'s Add gives a line it
 * starts on its defaults (`UNTOUCHED_NEW_ROW`): the row editor's Apply is
 * input, and an object spread would carry the mark over.
 */
function withoutUntouchedMark(row: Record<string, any>): Record<string, any> {
  const { [UNTOUCHED_NEW_ROW]: _untouched, ...rest } = row as Record<string, any> & { [UNTOUCHED_NEW_ROW]?: true };
  return rest;
}

/** Every column a collection's lines are worked out over: the drawn ones and {@link DetailEntry.offGridColumns}. */
const workedOutColumnsOf = (entry: DetailEntry): GridColumn[] => [
  ...((entry.config.columns ?? []) as GridColumn[]),
  ...(entry.offGridColumns ?? []),
];

interface MasterDetailLinesProps {
  entries: DetailEntry[];
  /** Row state addressed by ENTRY ID, never by array position (objectui#6371). */
  rowState: Record<string, RowState>;
  /** Each collection's lines as the server last answered them, by entry id. */
  linesAsRead: Readonly<Record<string, readonly Record<string, unknown>[]>>;
  /** Whether a collection holds its stored lines; until it does, its grid is not drawn (objectstack#44936). */
  linesStatusOf: (entry: DetailEntry) => LinesStatus;
  /** Reads a collection's lines again after its first read failed. */
  onRetryLines: (entryId: string) => void;
  setRows: (entryId: string, rows: Record<string, any>[]) => void;
  /**
   * Put the computed defaults of a collection's new lines right, in place of
   * the `from` rows they were worked out over (objectstack#44589). Not an
   * edit: the lines are still nobody's input.
   */
  settleLines: (entryId: string, from: Record<string, any>[], settled: Record<string, any>[]) => void;
  /** Each child object's served definition, by CHILD object name. */
  childSchemas: Readonly<Record<string, { fields?: Record<string, any> }>>;
  /**
   * A save is in flight: every grid takes no input (objectui#10631). A created
   * row takes its echoed id by identity with the row object the batch was built
   * from, and a grid with a sort field maps EVERY row to a new object on any
   * change, so a single keystroke during the save would leave every row it
   * created without its id.
   */
  saving: boolean;
  taxRateField: string;
  /**
   * The header's record, its form's live values and its object's field set
   * (objectui#13062). A new feed per record and per header remount (after
   * create), which drops the edits made over the old one.
   */
  headerRecord: HeaderRecordFeed;
  /** The header fields the author declared, or null for the object's own set. */
  declaredHeaderFieldNames: readonly string[] | null;
  onRowExpand: (entryId: string, rowIdx: number) => void;
  onAddViaForm: (entryId: string) => void;
  /** Filled here, where the columns and the header's currency are known: the computed cells of a line the row editor changed. */
  recomputeLineRef: React.MutableRefObject<((entryId: string, row: Record<string, any>, before: Record<string, any>) => Record<string, any>) | null>;
  /** The collections that take a new line now, by entry id: as their grid's own Add does. */
  addableRef: React.MutableRefObject<Record<string, boolean>>;
  /** What each collection is called on the form and the rule of the group that places it, by entry id (objectstack#48364). */
  placesRef: React.MutableRefObject<Record<string, { place: string; rule: unknown }>>;
  /**
   * The PARENT object's name, for the `underivable` config hint — "which parent
   * this collection could not be linked to" is half the diagnosis, and the
   * entry's own config cannot carry it (objectui#6394).
   */
  parentObjectName: string;
  /**
   * The form's mode: only an edit form's Remove asks the child's delete grant
   * (objectui#12082), as a create form's lines are drafts, and only an edit form
   * is held by the parent's hand lock.
   */
  formMode: 'create' | 'edit';
  /**
   * The header is locked as a whole, so no line is added, changed or removed
   * and no row editor opens (objectstack#48083).
   */
  formClosed: boolean;
  /** Where the header form placed each collection (objectstack#35889, `formSlots.ts`). */
  slotStore: FormSlotStore;
  /**
   * The values a new line starts with, by CHILD object name (objectstack#35940):
   * the child's static defaults, seeded as a create form seeds them. A child
   * whose schema has not answered has no entry, and its new lines start blank.
   */
  newRowValuesByChild: Readonly<Record<string, Record<string, unknown>>>;
  /**
   * Each child object's served label and plural label, by CHILD object name,
   * from the same schema answers `newRowValuesByChild` is built from: a
   * collection with no title and no labelled placing group is headed with its
   * child's list name (objectstack#41075). A child whose schema has not
   * answered has no entry.
   */
  childDefs: Readonly<Record<string, { label?: unknown; pluralLabel?: unknown }>>;
  /**
   * A save of this form was tried since the lines were last saved: from then
   * on a new line's empty required cell reads red (objectstack#35940). Before
   * it, a line the user just added is not flagged for a cell they have not
   * reached yet.
   */
  newRowRequiredShown: boolean;
}

/**
 * Draws `children` where the header form placed collection `id`: in its slot
 * element through a portal, in place when no drawn layout claims it, and
 * nowhere while a claimed slot's element is not mounted (objectstack#35889).
 * Its own component, so a slot landing re-renders only what it moves.
 *
 * The slot element sits inside the header's `<form>`, so a portaled collection
 * is wrapped in a form of its own: its controls then belong to that form, not
 * the header's, exactly as they belonged to none below the form. The header's
 * `requestSubmit()` validates only its own fields (a line cell's bad input
 * never blocks Save with a browser bubble), a line button without a `type`
 * submits only the wrapper, which does nothing, and Enter in a cell finds the
 * wrapper's disabled default button and submits nothing.
 */
const preventSubmit = (event: React.FormEvent) => event.preventDefault();

/** The outcome of an edit save that changed neither the header nor any line. */
const NOTHING_TO_WRITE: OccBatchOutcome = { status: 'saved', result: { results: [] } };

/** The position of the operation the server names as the failed one. */
function failedOperationOf(err: unknown): number | undefined {
  const index = (err as { details?: { failedOperation?: { index?: unknown } } } | null)?.details?.failedOperation?.index;
  return typeof index === 'number' ? index : undefined;
}

const carries = (op: BatchTransactionOperation | undefined, field: string): boolean =>
  !!op && op.action !== 'delete' && !!op.data && Object.prototype.hasOwnProperty.call(op.data, field);

/**
 * The fields a batch refused on its lines names, told from the header's own by
 * the evidence {@link refusedChildObjects} reads. Not asked that each is a key
 * some line carries: a required cell left empty may have been sent without one.
 */
function refusedLineFields(err: unknown, ops: readonly BatchTransactionOperation[], parentIndex: number): string[] {
  const named = (extractFieldErrors(err) ?? []).map(({ field }) => field);
  return failedOperationOf(err) !== undefined ? named : named.filter((field) => !carries(ops[parentIndex], field));
}

/**
 * The child objects a refused batch was refused on, presented from the
 * refusal and never re-derived (the record page's `attributeRecordEditRefusal`
 * reads the same evidence): the operation the server names as the failed one,
 * else each field it names that only line operations write (a field the
 * parent's own operation carries is the header form's to mark). The parent is
 * operation `parentIndex`: 0 in both batch builders, or the last operation of
 * an edit batch whose header write closes the record (ADR-0162 D4). A refusal
 * that names neither, a lock or a permission denial, is on no collection.
 */
function refusedChildObjects(
  err: unknown,
  ops: readonly BatchTransactionOperation[],
  parentIndex: number,
): Set<string> {
  const out = new Set<string>();
  const failed = failedOperationOf(err);
  if (failed !== undefined) {
    if (failed !== parentIndex && ops[failed]?.object) out.add(ops[failed].object);
    return out;
  }
  for (const { field } of extractFieldErrors(err) ?? []) {
    if (carries(ops[parentIndex], field)) continue;
    ops.forEach((op, k) => {
      if (k !== parentIndex && carries(op, field)) out.add(op.object);
    });
  }
  return out;
}

/**
 * What the header form reads off a refusal to say where the hidden lines are:
 * `RefusedPart` in `@object-ui/components` `renderers/form/hiddenPart.ts`, the
 * one place that words it. `Symbol.for`, as `OCC_SAVE_KEPT_EDITING` is shared.
 */
const REFUSED_PARTS = Symbol.for('objectui.form.refusedParts');

/** `err` with what the header form is to say of it; the same object, so every other reader sees the refusal it knows. */
function withRefusedParts<E>(
  err: E,
  parts: ReadonlyArray<{ hidden: ReadonlyArray<{ place: string; rules: readonly unknown[] }>; text?: string; fields?: readonly string[] }>,
): E {
  if (err && typeof err === 'object' && Object.isExtensible(err)) {
    Object.defineProperty(err, REFUSED_PARTS, { value: parts, configurable: true });
  }
  return err;
}

const FormSlotPlacement: React.FC<{
  store: FormSlotStore;
  id: string;
  /** Its group's rule, for the collection no layout has placed: a placed one's slot is the form's to hide. */
  shownInline: boolean;
  children: React.ReactNode;
}> = ({ store, id, shownInline, children }) => {
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  const at = store.placement(id);
  if (at === 'inline') return shownInline ? <>{children}</> : null;
  if (!at) return null;
  return createPortal(
    <form noValidate onSubmit={preventSubmit} data-form-slot-owner="">
      <button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />
      {children}
    </form>,
    at,
  );
};

/**
 * Set once this module's own `preloadGridField()` has settled, so a form that
 * mounts after that renders its grids at its first paint.
 */
let gridBodySettled = false;

/**
 * Whether the line grid's body is here (objectstack#36102). The grid is drawn
 * only once it is, so a collection stays on "Loading columns…" until then and
 * the grid never mounts on its loading placeholder, however its columns were
 * reached: derived from the child schema, authored in full, or authored
 * untyped and drawn while the derivation is still in flight. A failed load
 * settles too: the grid then reports it, through the nearest error boundary.
 */
function useGridBodySettled(): boolean {
  const [settled, setSettled] = useState(gridBodySettled);
  useEffect(() => {
    if (settled) return;
    let live = true;
    void preloadGridField().then(() => {
      gridBodySettled = true;
      if (live) setSettled(true);
    });
    return () => { live = false; };
  }, [settled]);
  return settled;
}

/**
 * The line-item grids + document totals, isolated from the header form.
 *
 * It owns `parentRecord` — the header as a save would store it, the user's live
 * edits included (`useHeaderAsStored`) — and binds it to every grid as
 * `contextRecord`, so a column's `readonlyWhen` / `requiredWhen` CEL rule can
 * react to the header (the "paid invoice → lock lines" case,
 * `parent.status == 'paid'`; see #1581 / ADR-0036).
 *
 * Holding `parentRecord` HERE rather than in <MasterDetailForm> is the whole
 * point: a header keystroke re-renders only these lines, never the header
 * <ObjectForm> whose react-hook-form state would otherwise reset mid-edit.
 */
const MasterDetailLines: React.FC<MasterDetailLinesProps> = ({
  entries: resolvedEntries,
  rowState,
  linesAsRead,
  linesStatusOf,
  onRetryLines,
  setRows,
  settleLines,
  childSchemas,
  saving,
  taxRateField,
  headerRecord,
  declaredHeaderFieldNames,
  onRowExpand,
  onAddViaForm,
  recomputeLineRef,
  addableRef,
  placesRef,
  parentObjectName,
  formMode,
  formClosed,
  slotStore,
  newRowValuesByChild,
  childDefs,
  newRowRequiredShown,
}) => {
  // The subtotal / tax / grand-total stack formats in the display locale; it
  // used to pass `toLocaleString` an explicit `undefined`, i.e. the MACHINE's
  // locale (objectui#9909).
  const displayLocale = useDisplayLocale();
  const gridBodyReady = useGridBodySettled();
  // The tenant default currency (ADR-0053): the totals stack's currency when
  // the amount field fixes none (objectui#11132).
  const { currency: tenantCurrency } = useLocalization();
  // The collection placeholder, the document totals stack and the in-form
  // collection's default add label, in the session locale (objectui#11071).
  // Since objectui#11145 also a collection's heading when it authors no
  // `title`: the key the record page's line-items panel reads for its own.
  // Since objectui#11160 also the three collection hints (no `childObject`,
  // a schema that failed to load, no relationship field to the parent).
  const { t } = useFormChromeTranslation();
  // The caller's field-level grants on each CHILD object. With no provider
  // mounted this is the fail-open answer (`isLoaded` false) and every grid below
  // renders exactly as it did before permissions existed (objectui#10163).
  const perms = usePermissions();
  // objectstack#44800 — each collection with the columns and the amount this
  // reader has values for; everything drawn below reads these.
  const entries = useMemo(
    () => resolvedEntries.map((entry) => {
      const d = entry.config;
      const served = { objectName: d.childObject, objectSchema: childSchemas[d.childObject], perms };
      const columns = d.columns && servedColumns(d.columns, served);
      const amountField = servedAmountField(d.amountField, served, linesAsRead[entry.id]);
      const childFields = childSchemas[d.childObject]?.fields;
      return {
        ...entry,
        config: { ...d, columns, amountField },
        // An entry with every column typed takes no field facts in the resolve
        // effect, and its amounts, and the totals over them, are in the currency
        // their fields say all the same (objectstack#45940).
        amountFieldDef: entry.amountFieldDef ?? childFieldDef(childSchemas[d.childObject], amountField),
        parentCurrencyFields: entry.parentCurrencyFields ?? parentCurrencyFieldsOf(childFields, d.relationshipField),
        currencyFields: entry.currencyFields ?? currencyFieldDefsOf(childFields),
        offGridColumns: servedColumns([
          ...offGridAmountColumns(columns, amountField, childSchemas[d.childObject]),
          ...offGridDependentColumns(columns, childSchemas[d.childObject], d.relationshipField),
        ], served),
        fieldAccess: lineFieldAccess(perms, d.childObject, childSchemas[d.childObject]),
      };
    }),
    [resolvedEntries, childSchemas, perms, linesAsRead],
  );
  // The header's record, whenever it lands (objectui#13062) — no timer bounds
  // it, so a header that answers late still locks a paid invoice's lines.
  const [loadedRecord, setLoadedRecord] = useState<Record<string, unknown>>(headerRecord.record);
  const [objectFields, setObjectFields] = useState<readonly string[] | null>(headerRecord.objectFields);
  const [parentHandLock, setParentHandLock] = useState<unknown>(headerRecord.objectHandLock);
  // objectstack#41075 — the parent's field groups, for a placed collection's heading.
  const [parentFieldGroups, setParentFieldGroups] = useState<unknown>(headerRecord.objectFieldGroups);
  const fieldLabels = useSafeFieldLabel();
  const { sectionLabel } = fieldLabels;
  const { language } = useObjectTranslation();
  const objectPluralLabel = 'objectPluralLabel' in fieldLabels
    ? fieldLabels.objectPluralLabel
    : (def: { label: string }) => def.label;
  useEffect(() => {
    const land = (landed: 'record' | 'objectFields' | 'values') => {
      if (landed === 'values') return; // read by `useHeaderAsStored` and `useHeldHeader`
      if (landed === 'objectFields') {
        setObjectFields(headerRecord.objectFields);
        setParentHandLock(headerRecord.objectHandLock);
        setParentFieldGroups(headerRecord.objectFieldGroups);
        return;
      }
      setLoadedRecord(headerRecord.record);
    };
    // What landed before this subscription (or a new feed's opening).
    land('record');
    land('objectFields');
    headerRecord.listeners.add(land);
    return () => {
      headerRecord.listeners.delete(land);
    };
  }, [headerRecord]);

  const parentRecord = useHeaderAsStored(headerRecord);
  // objectstack#45389 — the header the line pickers' filters read.
  const pickerHeader = useHeldHeader(
    headerRecord,
    entries.map(({ config }) => ({ relationshipField: config.relationshipField, defs: config.columns ?? [] })),
  );

  // objectstack#38249 — the PARENT's whole-record hand lock covers its lines.
  // Judged as the header's own fields judge it: over the live header record
  // (every header field seeded `null`, as the form seeds it), the stored one
  // as `previous`, in the host's predicate scope, through the one hand-lock
  // verdict (`fieldReadOnlyByHand` of a field that declares nothing, i.e. the
  // object's lock itself, failing closed on a fault). A create is not judged.
  // While it holds, no line is added, duplicated, removed, reordered or opened
  // in the row editor, and every cell whose child field owns no hand lock is
  // locked (`lockColumnsByParentHandLock`).
  const predicateScope = usePredicateScope();
  // Per collection, the child's `create.visibleWhen`, by New's own function
  // over the parent as a save of this form would store it (objectstack#45599).
  // A create form has no parent record yet, so there it is not judged.
  const createVisible = useHeldValue(headerRecord, () => (formMode !== 'edit' ? '' : entries.map(({ config: { childObject } }) => {
    const objectSchema = (childSchemas[childObject] ?? null) as SchemaLike | null;
    const visible = relatedCreateVisible(resolveAffordance('relatedNew', { objectSchema, objectName: childObject, perms }).predicates, {
      record: headerAsStored(headerRecord),
      fields: (headerRecord.objectSchema as { fields?: unknown } | undefined)?.fields,
      scope: predicateScope,
    });
    return visible ? 'y' : 'n';
  }).join('')));
  const parentHandLocked = useMemo(() => {
    if (formMode !== 'edit' || parentHandLock == null) return false;
    const ruleRecord: Record<string, unknown> = {};
    for (const name of objectFields ?? []) ruleRecord[name] = null;
    for (const [k, v] of Object.entries(parentRecord)) if (v !== undefined) ruleRecord[k] = v;
    return fieldReadOnlyByHand({}, ruleRecord, {
      object: { uiReadonlyWhen: parentHandLock },
      previous: loadedRecord,
      scope: predicateScope,
      fieldContext: `object '${parentObjectName}' uiReadonlyWhen`,
    });
  }, [formMode, parentHandLock, objectFields, parentRecord, loadedRecord, predicateScope, parentObjectName]);

  const linesHeld = formClosed || parentHandLocked;

  // objectstack#48062 — the collections whose placing group's `visibleWhen`
  // does not admit them, for a layout that places none of them (its sections
  // name no declared group). Judged as the form judges a group: over the live
  // header, hidden on a fault. Only the drawing stops: the lines keep their
  // rows, and a save still writes them, as it writes a hidden group's fields.
  const hiddenByGroup = useMemo(() => {
    const hidden = new Set<string>();
    for (const { id, config } of entries) {
      const visibleWhen = config.childObject && formSlotGroupRule(parentFieldGroups, {
        id, childObject: config.childObject, relationshipField: config.relationshipField,
      });
      if (!visibleWhen) continue;
      const over = (record: Record<string, unknown>) =>
        ({ ...Object.fromEntries((objectFields ?? []).map((name) => [name, null])), ...record });
      const admits = evalFieldPredicate(
        visibleWhen as FieldRulePredicate, over(parentRecord), false, formMode === 'edit' ? over(loadedRecord) : undefined, predicateScope,
        { context: `visibleWhen of the field group placing '${config.childObject}' — fail-closed, the group is hidden` },
      );
      if (!admits) hidden.add(id);
    }
    return hidden;
  }, [entries, parentFieldGroups, objectFields, parentRecord, loadedRecord, formMode, predicateScope]);

  // objectstack#44589 — a new line shows its child's computed defaults, and
  // each follows the cells it reads. After every change of the lines, whatever
  // made it, and in the same commit; a settled line settles to itself. Held
  // while a save is in flight, which knows each row by identity.
  const defaultsFacts = useCreateDefaultsFacts();
  // The collections drawn with their child's fixed defaults: Add starts a line on them from then on.
  const drawnWithDefaultsRef = useRef(new Set<string>());
  useLayoutEffect(() => {
    if (saving) return;
    for (const entry of entries) {
      const rows = rowState[entry.id]?.rows;
      const startsOn = newRowValuesByChild[entry.config.childObject] ?? null;
      const addedBefore = !drawnWithDefaultsRef.current.has(entry.id);
      if (startsOn) drawnWithDefaultsRef.current.add(entry.id);
      if (!rows?.length || !entry.config.columns?.length) continue;
      const columns = workedOutColumnsOf(entry);
      const settled = settleRows(rows, {
        childSchema: childSchemas[entry.config.childObject],
        relationshipField: entry.config.relationshipField,
        facts: defaultsFacts,
        columns,
        canCreate: fieldWriteGate(perms, entry.config.childObject, 'create'),
        // The grid is drawn, and Add with it, before the child schema answers.
        startsOn,
        addedBefore,
        recompute: (row) =>
          computeRow(columns, row, tenantCurrency, lineColumnCurrencies(row, followedColumnCurrencies(entry.parentCurrencyFields, parentRecord, tenantCurrency), entry.currencyFields, tenantCurrency), entry.fieldAccess),
      });
      if (settled !== rows) settleLines(entry.id, rows, settled);
    }
  }, [entries, rowState, childSchemas, newRowValuesByChild, defaultsFacts, perms, saving, settleLines, tenantCurrency, parentRecord]);

  // objectstack#45096 — a line applied from its full form is worked out as an
  // edited cell's line is: that form holds no computed field, so its amount
  // would stay as stored.
  useLayoutEffect(() => {
    recomputeLineRef.current = (entryId, row, before) => {
      const entry = entries.find((e) => e.id === entryId);
      if (!entry) return row;
      return computeRow(workedOutColumnsOf(entry), row, tenantCurrency, lineColumnCurrencies(row, followedColumnCurrencies(entry.parentCurrencyFields, parentRecord, tenantCurrency), entry.currencyFields, tenantCurrency), entry.fieldAccess, before);
    };
  });

  // Document totals: Subtotal (Σ line amounts) → Tax (header rate %) → Total.
  // Shown only when the header carries the tax-rate field AND a detail has an
  // amount column; otherwise each grid keeps its own footer total.
  // "The header carries the field" is the header's field set, not whether the
  // record happens to hold a value for it (objectui#13062).
  const headerCarriesTax =
    Object.prototype.hasOwnProperty.call(loadedRecord, taxRateField) ||
    (declaredHeaderFieldNames ?? objectFields ?? []).includes(taxRateField);
  const taxRate = !headerCarriesTax ? null : taxPercentOf(
    parentRecord[taxRateField],
    headerFieldDef(headerRecord.objectSchema, taxRateField),
  );
  // ⚠️ Addressed by ENTRY ID. This reducer read `state[i]` — so a reorder did
  // not merely show a collection the wrong grid, it MIS-COMPUTED the document
  // total: each entry summed a different collection's rows, under its own
  // `amountField` (objectui#6371).
  // Only a DECLARED amount column is added: the same entries that switch the
  // stack on (`showTaxStack`), i.e. those with an `amountField`. An entry that
  // declares none adds nothing, even when its child has a column named `amount`.
  const subtotals = subtotalsByCurrency(entries, (e) => rowState[e.id]?.rows ?? [], tenantCurrency, parentRecord);
  // One collection whose amounts this reader is not served leaves the document
  // totals short, so there is no stack then (objectstack#44800).
  const amountRefused = entries.some((e, i) => !e.config.amountField && !!resolvedEntries[i].config.amountField);
  const showTaxStack = taxRate !== null && !amountRefused && entries.some((e) => !!e.config.amountField);
  const taxPct = taxRate ?? 0;
  // No amount is stated over lines that were not read (objectstack#44936): one
  // block of dashes, whatever currencies the lines that were read hold.
  const amountsRead = entries.every((e) => !e.config.amountField || linesStatusOf(e) === 'read');
  const money = (n: number, currency: string | undefined) => (amountsRead ? formatTotalsAmount(n, currency, displayLocale) : '—');

  return (
    <>
      {/* Line items below the header. Rendered as a light section (label + the
          grid's own bordered table) rather than a heavy Card — a Card here would
          double-frame the grid and its p-6 padding wastes the width the line
          table needs. */}
      {entries.map((entry, entryIndex) => {
        const d = entry.config;
        // objectui#12082 — adding and removing a line are rows of the
        // affordance-to-grant map, asked of the CHILD object, the same two
        // rows `LineItemsPanel` reads for the same two writes: a new line is a
        // child created under this parent (`relatedNew`), a removed line a
        // child deleted (`relatedRowDelete`). Each is the child's policy, its
        // effective operation set and the caller's grant on it; the policy half
        // reads the default bucket, whatever child schema is loaded, and only
        // the create condition (`createVisible`) reads that schema. Remove asks only on an EDIT form: a
        // create form's batch holds nothing but creates
        // (`buildMasterDetailBatch`), so a line removed there is a draft dropped
        // before it is ever written, never a server delete. With no permission
        // provider mounted both read open, as before.
        const lineSource = { objectSchema: null, objectName: d.childObject, perms };
        const lineAddGranted = resolveAffordance('relatedNew', lineSource).allowed && createVisible[entryIndex] !== 'n';
        addableRef.current[entry.id] = lineAddGranted && !linesHeld;
        const lineRemoveGranted =
          formMode === 'create' || resolveAffordance('relatedRowDelete', lineSource).allowed;
        // A column the caller may not read is left out above (`servedColumns`);
        // a cell they may not write is locked by the grid (`fieldAccess`).
        const gridColumns = underLineHeader(
          (parentHandLocked && d.columns ? lockColumnsByParentHandLock(d.columns) : d.columns) ?? [],
          pickerHeader && d.relationshipField ? { field: d.relationshipField, record: pickerHeader } : undefined,
        );
        const addLabel = d.inlineMode === 'form' ? (d.addLabel || t('detail.add')) : d.addLabel;
        const lineStatus = linesStatusOf(entry);
        // For whose save empties the field: a reader who is not sent the lines'
        // currency writes no total.
        const amounts = d.totalField && lineStatus === 'read' && d.amountField
          && lineCurrencyServed(d.amountField, { objectName: d.childObject, objectSchema: childSchemas[d.childObject], perms })
          ? lineAmountFieldOf(entry)
          : undefined;
        const noTotal = amounts && noLineTotalMessage(
          lineTotal(rowState[entry.id]?.rows ?? [], amounts, headerFieldDef(headerRecord.objectSchema, d.totalField), tenantCurrency, parentRecord),
          t,
        );
        const heading = collectionHeading({
          title: d.title,
          childObject: d.childObject,
          relationshipField: d.relationshipField,
          parentObjectName,
          parentFieldGroups,
          childDef: d.childObject ? childDefs[d.childObject] : undefined,
          language,
          sectionLabel,
          objectPluralLabel,
          fallback: t('form.lineItems.title'),
        });
        placesRef.current[entry.id] = {
          place: heading,
          rule: d.childObject
            ? formSlotGroupRule(parentFieldGroups, { id: entry.id, childObject: d.childObject, relationshipField: d.relationshipField })
            : undefined,
        };
        return (
        // Keyed on the entry's SYNTHESIZED identity, not on the map index. The
        // old key put `d.childObject` — `undefined` for a declined entry —
        // ahead of the index, which left such a section with no identity beyond
        // its position, so a sibling moving above it re-associated the section
        // and its rows with a different collection (objectui#6371).
        <FormSlotPlacement key={entry.id} store={slotStore} id={entry.id} shownInline={!hiddenByGroup.has(entry.id)}>
        <section className="space-y-2" data-testid="md-collection" data-md-entry={entry.id} data-md-collection={d.childObject}>
          <h3 className="text-sm font-medium text-foreground">
            {heading}
          </h3>
          {/* A detail whose child object never resolved gets its OWN branch,
              ahead of the columns/loading one (objectui#6360) — the render half
              of the decline at `MasterDetailForm`'s resolve effect, and the same
              shape `LineItemsPanel` takes for this exact key (objectui#6194)
              following objectui#5940's config-hint precedent. It must not sit on
              "Loading columns…": the decline is precisely the guarantee that
              those columns can never arrive, so the spinner-shaped message is
              permanently, unfixably wrong and never names the key the author has
              to set. Checked BEFORE the columns arm because nothing is pending —
              there is no first paint where "loading" is true. */}
          {!d.childObject ? (
            <p
              className="py-4 text-sm text-muted-foreground"
              data-testid="md-detail-no-child-object"
            >
              {withCodeHoles(
                t('form.masterDetail.noChildObject', { property: '{{property}}' }),
                { property: 'childObject' },
              )}
            </p>
          ) : entry.status === 'failed' ? (
            /* The OTHER arm of the same resolver (objectui#6372). This entry
               DOES name a child object, so it skips the config hint above — and
               before this branch existed it fell through to "Loading columns…"
               and stayed there forever, because the fetch that would have
               supplied those columns already failed and is not retried.
               Distinguishing it from a genuinely-pending entry is exactly what
               `entry.status` exists for: on a bare `MasterDetailDetailConfig[]`
               the two states are identical (no `columns`).
               Shaped on `AdvancedChartImpl`'s refusal placeholders — a refusal
               is a state, not an alert, so `role="status"` — and it NAMES the
               child object, because "which collection refused" is the whole
               diagnosis for the author reading it. */
            <p
              className="py-4 text-sm text-muted-foreground"
              role="status"
              data-testid="md-detail-schema-unavailable"
            >
              {withCodeHoles(
                t('form.masterDetail.schemaUnavailable', { object: '{{object}}' }),
                { object: d.childObject },
              )}
            </p>
          ) : entry.status === 'underivable' ? (
            /* The THIRD arm of the same resolver (objectui#6394): the schema
               LOADED, and `deriveDetail` then threw on it — no lookup /
               master_detail field on the child references the parent. Before
               this branch existed it fell through to "Loading columns…" and
               stayed there forever, exactly like the two arms above, because
               the derive is not retried either.
               ⛔ NOT the refusal placeholder above: that one states the schema
               could not be LOADED, which is false here — "dishonest copy for a
               schema that loaded fine" (objectui#6394 triage). This is a
               CONFIGURATION error with a named remedy, so it takes the config
               hint shape of the `!d.childObject` branch (objectui#5940 /
               objectui#6360) and NAMES `relationshipField` as the key to set —
               the same key the thrown message names, which is why that error is
               also logged rather than discarded. */
            <p
              className="py-4 text-sm text-muted-foreground"
              data-testid="md-detail-no-relationship-field"
            >
              {withCodeHoles(
                t('form.masterDetail.noRelationshipField', {
                  object: '{{object}}',
                  parent: '{{parent}}',
                  property: '{{property}}',
                }),
                { object: d.childObject, parent: parentObjectName, property: 'relationshipField' },
              )}
            </p>
          ) : !d.columns?.length || !gridBodyReady ? (
            <p className="py-4 text-sm text-muted-foreground">{t('form.masterDetail.loadingColumns')}</p>
          ) : lineStatus !== 'read' ? (
            <LinesNotRead
              status={lineStatus}
              columns={gridColumns}
              addLabel={lineAddGranted && !linesHeld ? (addLabel ?? '') : null}
              onRetry={() => onRetryLines(entry.id)}
            />
          ) : (
            <LineItemsField
              value={rowState[entry.id]?.rows ?? []}
              storedRows={rowState[entry.id]?.original}
              linesOf={{ parentObject: parentObjectName, childObject: d.childObject, relationshipField: d.relationshipField }}
              onChange={(rows) => setRows(entry.id, rows)}
              // The grid's own `disabled`: cells locked, and no add,
              // duplicate, remove or reorder while the save is in flight
              // (objectui#10631). Its row "expand" control stays; the editor it
              // opens is held by the same state in <MasterDetailForm>.
              disabled={saving || formClosed}
              // The live header record — a line cell's readonlyWhen/requiredWhen
              // CEL rule evaluates against it as `parent` (e.g. lock when
              // parent.status == 'paid').
              contextRecord={parentRecord}
              // The child fields' declared `lookupAutofill` pairs: a lookup
              // cell's pick fills their targets in the row.
              lookupAutofill={entry.lookupAutofill}
              // Each child field's help, on its column header (objectstack#35804).
              columnHelp={entry.columnHelp}
              // The amount this collection sums, when no column draws it.
              offGridColumns={entry.offGridColumns}
              fieldAccess={entry.fieldAccess}
              // The columns whose amount follows this header's currency
              // (ADR-0144 D2 as amended), in the header's live code.
              columnCurrencies={followedColumnCurrencies(entry.parentCurrencyFields, parentRecord, tenantCurrency)}
              // Each currency column's own currency (a `fixed` code, a code on
              // the line), for a pick's cross-currency rule (objectstack#36249).
              columnFields={entry.currencyFields}
              // objectstack#35940 — a new line starts on the child's defaults,
              // and its empty required cell reads red once a save was tried,
              // as on the record page's edit state.
              newRowValues={newRowValuesByChild[d.childObject]}
              newRowRequiredShown={newRowRequiredShown}
              // Per-row "expand to full form" is offered when it adds something:
              // always in form mode (it IS the editor), and in grid mode only
              // when the full form has fields the grid omits. A thin grid whose
              // columns already cover every field (e.g. invoice lines) shows no
              // redundant expand button. The test is `@objectstack/spec`'s
              // `isInlineRowFormOffered` (objectui#11428), asked with the
              // collection's RESOLVED form factor and lists, authored or derived.
              // No row editor under the parent's hand lock (objectstack#38249):
              // it edits every child field, owned lock or not.
              {...(!linesHeld && isInlineRowFormOffered({ inlineMode: d.inlineMode, formFields: d.formFields, columns: d.columns })
                ? { onRowExpand: (rowIdx: number) => onRowExpand(entry.id, rowIdx) }
                : {})}
              displayMode={d.inlineMode === 'form' ? 'list' : 'grid'}
              {...(d.inlineMode === 'form' ? { onAdd: () => onAddViaForm(entry.id) } : {})}
              field={
                ({
                  columns: gridColumns,
                  // Show the per-grid running total whenever an amount column is
                  // set — unless the document totals stack below subsumes it.
                  // The grid's `totalField` names the CHILD column summed (this
                  // detail's `amountField`); the detail's own `totalField` is the
                  // PARENT field the sum is saved to, and never reaches the grid.
                  // No column is summed for its name: an entry with no
                  // `amountField` draws no footer, whatever `totalField` says
                  // (objectstack#41466).
                  totalField: d.amountField && !showTaxStack ? d.amountField : undefined,
                  sortField: entry.sortField,
                  minRows: d.minRows,
                  maxRows: d.maxRows,
                  // The map rows above: the grid's Add and Duplicate follow
                  // `allowAdd`, its per-row Remove `allowDelete`.
                  // The parent's hand lock withholds all three, and reorder
                  // (objectstack#38249).
                  allowAdd: lineAddGranted && !linesHeld,
                  allowDelete: lineRemoveGranted && !linesHeld,
                  ...(linesHeld ? { allowReorder: false } : {}),
                  addLabel,
                  // Checked against the grid's published type (objectui#11610), so
                  // a key the grid does not declare, or one of its retired
                  // snake_case spellings, fails to compile here.
                } satisfies Partial<GridFieldMetadata>) as GridFieldMetadata
              }
            />
          )}
          {noTotal && <NoLineTotal>{noTotal}</NoLineTotal>}
        </section>
        </FormSlotPlacement>
        );
      })}

      {/* Document totals stack (Subtotal / Tax / Total) — the right-aligned block
          every invoicing tool shows, once for each currency the lines hold.
          Live as lines and the header tax rate change. */}
      {showTaxStack && (
        <div className="flex justify-end">
          <div className="w-64 space-y-4 text-sm" data-testid="md-totals">
            {(amountsRead ? subtotals : subtotals.slice(0, 1)).map(([currency, subtotal]) => {
              const taxAmount = subtotal * (taxPct / 100);
              return (
                <dl key={currency ?? ''} className="space-y-1.5" data-testid="md-totals-currency">
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">{t('form.masterDetail.subtotal')}</dt>
                    <dd className="tabular-nums" data-testid="md-subtotal">{money(subtotal, currency)}</dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">{t('form.masterDetail.tax', { rate: taxPct })}</dt>
                    <dd className="tabular-nums" data-testid="md-tax">{money(taxAmount, currency)}</dd>
                  </div>
                  <div className="flex items-center justify-between border-t border-border pt-1.5 text-base font-medium">
                    <dt>{t('form.masterDetail.total')}</dt>
                    <dd className="tabular-nums" data-testid="md-grand-total">{money(subtotal + taxAmount, currency)}</dd>
                  </div>
                </dl>
              );
            })}
            {entries.some((e) => !!e.config.amountField && totalAwaitsSave(rowState[e.id]?.rows ?? [], e.config.amountField)) && (
              <p className="text-xs text-muted-foreground" data-testid="md-totals-await-save">{t('fields.grid.totalAwaitsSave')}</p>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export interface MasterDetailFormProps {
  schema: MasterDetailFormSchema;
  dataSource?: DataSource;
  className?: string;
}

export const MasterDetailForm: React.FC<MasterDetailFormProps> = (props) => {
  // A new number mounts the document again, read from the server.
  const [reading, setReading] = useState(0);
  const readAgain = useCallback(() => setReading((n) => n + 1), []);
  // The record's own refusal reaches the lines and Save as it reaches the header
  // (objectstack#48083); inside a form that asked already, its answer is reused.
  return (
    <RecordFieldAccessForForm schema={props.schema} dataSource={props.dataSource}>
      <MasterDetailDocument key={reading} {...props} readAgain={readAgain} />
    </RecordFieldAccessForForm>
  );
};

const MasterDetailDocument: React.FC<MasterDetailFormProps & { readAgain: () => void }> = ({
  schema,
  dataSource,
  className,
  readAgain,
}) => {
  // The line grid's body loads on first use (objectstack#36102). Start it now,
  // while the child schema is fetched, so the grid is there before its columns.
  preloadGridField();
  const rawDetails = schema.details || [];
  const isEdit = schema.mode === 'edit' && !!schema.recordId;
  // objectstack#44210 — a create form that sits in a page says what it created,
  // and a press on the cleared form writes nothing. Asked of the WHOLE form's
  // schema: the header form and the row editor are handed an `onSuccess` and a
  // `submitHandler` of this form's own, so neither starts a rule of its own.
  const pageCreate = sitsInPage({ ...schema, mode: schema.mode ?? 'create' }, dataSource);
  const { created, recordCreated, nextEntryStarted, userActs, once } = usePageCreate();
  // The header object's definition as the save left it: the header remounts
  // after a create and reads its definition again.
  const [createdObjectSchema, setCreatedObjectSchema] = useState<unknown>(undefined);
  // `title` / `submitText` / `cancelText` are `I18nLabel` (see the schema
  // above), so a locale map is resolved here, against the UI language — the
  // source `ObjectMetricWidget` resolves its own `I18nLabel` members against.
  // Read raw, a map threw "Objects are not valid as a React child" as a Button
  // child and toasted "[object Object] saved" (objectui#10935).
  const { language } = useObjectTranslation();
  const titleText = pickLocalized(schema.title, language);
  // The defaults behind those three, and the built-in save toast, in the
  // session locale (objectui#11039). See `formChrome.ts`.
  const { t } = useFormChromeTranslation();
  // The session's word for a boolean value, which draws a derived `boolean` /
  // `toggle` column's two option labels (objectui#12924). The resolve effect
  // derives with the words of the latest render (the ref); the line grid then
  // re-labels at render with the current words (`linesEntries` below), so a
  // catalogue that lands after the child schema still reaches the options.
  // ⛔ Not an effect dependency: re-running the effect re-resolves every
  // entry, and a new `resolvedEntries` re-reads the lines.
  const booleanLabel = useBooleanValueLabel();
  const booleanLabelRef = useRef(booleanLabel);
  booleanLabelRef.current = booleanLabel;
  const booleanTrueWord = booleanLabel(true);
  const booleanFalseWord = booleanLabel(false);

  // A detail can be configured with just `{ childObject }` — the relationship
  // FK and grid columns are then derived from the child object's metadata
  // (DataSource.getObjectSchema). We also resolve when columns are hand-authored
  // as bare `{ name, label }` (no `type`): those need their widget type
  // hydrated from the child schema, else every cell falls back to a text input.
  // A detail configured in full keeps its columns as authored, and still reads
  // the child for the lines' position field and order (objectstack#46750) and
  // its lookups' declared pairs (objectstack#46433), which no key states. A data source with no `getObjectSchema` cannot answer
  // that, and leaves such a detail as it is.
  const needsDerive = rawDetails.some((d) => !isFullyConfigured(d));
  const readsChildren = needsDerive
    || (typeof (dataSource as any)?.getObjectSchema === 'function' && rawDetails.some((d) => !!d.childObject));
  /**
   * Per-entry identity, synthesized ONCE from the incoming config — the anchor
   * everything below is addressed by (objectui#6371). Recomputed only when the
   * authored `details` array itself changes, never per render and never from a
   * map index.
   */
  const detailIds = useMemo(
    () => synthesizeDetailIds(rawDetails),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schema.details],
  );

  /**
   * objectstack#35889 — the collections the header form may place at the
   * field group that names them (`formSlots.ts`), from the AUTHORED entries so
   * the header's schema does not change when the child schemas resolve. A
   * derived entry already carries its FK (`attachInlineSubforms`); one with no
   * FK is placed only by a group naming its bare child object.
   */
  const slotRequests = useMemo<FormSlotRequest[]>(
    () =>
      rawDetails.flatMap((d, i) =>
        typeof d?.childObject === 'string' && d.childObject
          ? [{
              id: detailIds[i],
              childObject: d.childObject,
              ...(typeof d.relationshipField === 'string' ? { relationshipField: d.relationshipField } : {}),
            }]
          : [],
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schema.details, detailIds],
  );
  // One store per form instance, in a ref (never a memo, AGENTS.md #10).
  const slotStoreRef = useRef<FormSlotStore | null>(null);
  if (!slotStoreRef.current) slotStoreRef.current = new FormSlotStore();
  const slotStore = slotStoreRef.current;

  /** The unresolved entries — what renders until (or unless) the fetch lands. */
  const baseEntries = useMemo<DetailEntry[]>(
    () =>
      rawDetails.map((d, i) => ({
        id: detailIds[i],
        config: d,
        status: readsChildren ? ('pending' as const) : ('ready' as const),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schema.details, detailIds, readsChildren],
  );

  const [resolvedEntries, setResolvedEntries] = useState<DetailEntry[] | null>(null);
  const entries = resolvedEntries ?? baseEntries; // length always matches rawDetails
  /**
   * What the line grids draw: `entries`, each derived entry's columns re-run
   * with the CURRENT session words (objectui#12924). A host that has not
   * awaited the active catalogue renders through the `en` fallback until it
   * lands, and a child schema that arrives first is derived with the `en`
   * words; this is what re-labels those options when the catalogue lands or
   * the language is switched. Keyed on the two WORDS, not on `booleanLabel`,
   * a new function every render (AGENTS.md #10). ⛔ Only the grids read it:
   * `entries` and `resolvedEntries` keep their identity, so the lines are not
   * re-read and an unsaved edit survives.
   */
  const linesEntries = useMemo(
    () =>
      entries.map((e) =>
        e.columnsWith ? { ...e, config: { ...e.config, columns: e.columnsWith(booleanLabel) } } : e,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `booleanLabel` keyed on its WORDS, see above
    [entries, booleanTrueWord, booleanFalseWord],
  );

  useEffect(() => {
    if (!readsChildren) { setResolvedEntries(baseEntries); return; }
    if (!dataSource || typeof (dataSource as any).getObjectSchema !== 'function') return;
    let cancelled = false;
    (async () => {
      // objectstack#41414 — the parent's own field groups: the group that
      // places a child answers its form factor and totals column where the
      // entry sets neither (the child FK's `inlineEdit` / `inlineAmountField`
      // were retired in spec 19.1.0). Read off the header form's own schema
      // read when it has asked (it renders first, so it usually has), else
      // asked here; a parent schema that fails to load leaves every entry on
      // its own keys.
      let parentFieldGroups: unknown;
      try {
        const asked = headerReadRef.current?.feed.objectSchemaAnswer;
        const parent = !needsDerive ? undefined : (await (asked ?? dataSource.getObjectSchema(schema.objectName))) as { fieldGroups?: unknown } | null | undefined;
        parentFieldGroups = parent?.fieldGroups;
      } catch {
        parentFieldGroups = undefined;
      }
      const out = await Promise.all(
        baseEntries.map(async (entry): Promise<DetailEntry> => {
          const d = entry.config;
          // Fully configured (FK + every column typed): the columns stay as
          // authored. Only what no column key states is read off the child: the
          // position field and the order of the lines (objectstack#46750), and
          // the lookups' declared pairs (objectstack#46433). A child that
          // cannot be read leaves the entry without them.
          if (isFullyConfigured(d)) {
            try {
              const child = d.childObject ? await dataSource.getObjectSchema(d.childObject) : undefined;
              if (child) {
                return {
                  ...entry,
                  status: 'ready',
                  sortField: deriveInlineGridSortField(child),
                  lineOrder: documentLineOrder(child),
                  lookupAutofill: lookupAutofillByField(child.fields as Record<string, unknown> | undefined),
                };
              }
            } catch { /* The entry stands without them. */ }
            return { ...entry, status: 'ready' };
          }
          // Decline to fetch when the child object never resolved (objectui#5940).
          // `childObject` is REQUIRED on `MasterDetailDetailConfig`, but a detail
          // entry reaches this renderer straight off an authored schema, so a
          // malformed one (or a bare string) arrives with it `undefined` — and the
          // fetch below then asked the data layer for an object literally named
          // `undefined`. A real backend receives that query and whatever it returns
          // becomes the console's problem. `RelatedList` already takes the other
          // choice for the same class of missing key ("has no referenceField/parentId
          // — refusing to fetch all rows", RelatedList.tsx), and the sibling effect
          // below already spells it `.filter(Boolean)`; this makes the three agree.
          // Left as-is rather than dropped: `details` stays length-matched to
          // `rawDetails` (the row-state array is indexed against it), and the
          // `!d.childObject` branch in <MasterDetailLines> renders a config hint
          // naming this key. That hint did not exist when this comment was first
          // written — the branch showed "Loading columns…" forever, and a reader
          // who trusted the claim had to run the component to find out
          // (objectui#6360). Do not restore the claim that the `catch` below
          // behaves the same way: it does not (objectui#6372).
          if (!d.childObject) {
            console.warn(
              `[MasterDetailForm] a detail collection has no childObject — refusing to fetch its schema. Set childObject to the child object the collection lists.`,
            );
            return { ...entry, status: 'declined' };
          }
          // ⭐ The FETCH and the DERIVE are caught SEPARATELY, because they are
          // different failures with different truths to tell. The bare `catch`
          // this replaces covered both, so both showed the same permanent
          // "Loading columns…" — and folding both into the new refusal
          // placeholder would be just as wrong in the other direction: it says
          // the schema could not be loaded, which is FALSE for a schema that
          // loaded fine and then failed to yield a relationship field.
          // Measured while building this: `deriveDetail` throwing is what the
          // objectui#6360 fixture actually hits, not a pending fetch.
          let childSchema: Awaited<ReturnType<DataSource['getObjectSchema']>>;
          try {
            childSchema = await dataSource.getObjectSchema(d.childObject);
          } catch (err) {
            // THE FETCH FAILED — objectui#6372's subject. The entry is kept (not
            // dropped) so `entries` stays length-matched to `rawDetails` and the
            // author still sees WHICH collection failed; what changes is that
            // the failure is now RECORDED. `status: 'failed'` is the smallest
            // shape that tells this apart from "still in flight": on a bare
            // `MasterDetailDetailConfig[]` the two are identical (no `columns`),
            // which is why the renderer showed the same spinner-shaped message
            // for both, and why for this one it never ended — the fetch is not
            // retried, so nothing can ever replace it.
            //
            // The thrown error used to be DISCARDED, so whoever debugged this
            // had neither a message nor a stack. The parity bar is the decline
            // arm above, which has warned since objectui#5940; the error object
            // itself is passed through because the stack is the half that makes
            // the failure actionable.
            console.warn(
              `[MasterDetailForm] could not load the schema of child object "${d.childObject}" — its columns cannot be derived, so the collection renders a refusal placeholder instead of a permanent "Loading columns…".`,
              err,
            );
            return { ...entry, status: 'failed' };
          }
          try {
            // ONE derivation for every entry that reaches here. With authored
            // `columns`, `deriveDetail` keeps them: its `columns` is
            // `hydrateColumns(d.columns, childSchema)`. The amount column is
            // not picked from that set: it is an authored `amountField`, else
            // the placing group's `amountField`, else none (no total
            // line). The sort field is the derived one, full
            // stop: there is no authored override to weigh it against
            // (objectui#11070 round 9).
            const overrides = {
              relationshipField: d.relationshipField,
              columns: d.columns,
              amountField: d.amountField,
              parentFieldGroups,
            };
            const derived = deriveDetail(d.childObject, childSchema, schema.objectName, {
              booleanLabel: booleanLabelRef.current,
              ...overrides,
            });
            // The same derivation with the words of a later render — see
            // `DetailEntry.columnsWith`. Pure over inputs that already derived
            // once, so it cannot throw where this call did not.
            const columnsWith = (label: BooleanValueLabel) =>
              deriveDetail(d.childObject, childSchema, schema.objectName, { booleanLabel: label, ...overrides }).columns;
            const amountField = d.amountField ?? derived.amountField;
            // Author gave the FK + an explicit column set but left some columns
            // untyped — hydrate just their widget types from the schema, keeping
            // their exact column set / order / labels (don't re-derive columns),
            // and their own `formFields` / `inlineMode`. The sort field and the
            // amount field are still taken from the derivation: a child whose
            // placing group declares `formColumns` lands here, and nothing
            // else supplies them (the spec has no inline sort-field key), so
            // skipping them lost the drag-reorder `position` and the running
            // total (objectui#11144).
            if (d.relationshipField && d.columns?.length) {
              return {
                ...entry,
                config: { ...d, columns: derived.columns, amountField },
                status: 'ready',
                sortField: derived.sortField,
                lineOrder: derived.lineOrder,
                amountFieldDef: childFieldDef(childSchema, amountField),
                columnsWith,
                lookupAutofill: lookupAutofillByField(childSchema?.fields as Record<string, unknown> | undefined),
                columnHelp: columnHelpByField(childSchema?.fields as Record<string, unknown> | undefined),
                parentCurrencyFields: parentCurrencyFieldsOf(childSchema?.fields as Record<string, unknown> | undefined, d.relationshipField),
                currencyFields: currencyFieldDefsOf(childSchema?.fields as Record<string, unknown> | undefined),
              };
            }
            return {
              ...entry,
              status: 'ready',
              config: {
                ...d,
                relationshipField: derived.relationshipField,
                columns: derived.columns,
                formFields: d.formFields ?? derived.formFields,
                inlineMode: d.inlineMode ?? derived.mode,
                amountField,
              },
              sortField: derived.sortField,
              lineOrder: derived.lineOrder,
              amountFieldDef: childFieldDef(childSchema, amountField),
              columnsWith,
              lookupAutofill: lookupAutofillByField(childSchema?.fields as Record<string, unknown> | undefined),
              columnHelp: columnHelpByField(childSchema?.fields as Record<string, unknown> | undefined),
              parentCurrencyFields: parentCurrencyFieldsOf(childSchema?.fields as Record<string, unknown> | undefined, derived.relationshipField),
              currencyFields: currencyFieldDefsOf(childSchema?.fields as Record<string, unknown> | undefined),
            };
          } catch (err) {
            // THE DERIVE FAILED, on a schema that loaded fine — almost always
            // "no lookup/master_detail field on the child references the
            // parent", i.e. a configuration error the author fixes by setting
            // `relationshipField`.
            //
            // ⛔ Still NOT the refusal placeholder above: that one states the
            // schema could not be loaded, and here it was — triage's words,
            // "dishonest copy for a schema that loaded fine". What changed in
            // objectui#6394 is the OTHER half: this arm used to return the entry
            // UNRESOLVED (`return entry`), so it fell through to "Loading
            // columns…" and stayed there forever — the derive is not retried, so
            // those columns can never arrive, the same unbounded-wait-shown-as-a
            // -spinner defect objectui#5940 / objectui#6360 / objectui#6372
            // removed one arm at a time. `status: 'underivable'` routes it to a
            // config hint of its own, naming `relationshipField`.
            //
            // The error stays logged, not discarded (objectui#6372): it carries
            // the whole diagnosis — which child object, which parent, which key
            // to set — and the placeholder deliberately shows the author the
            // key, not the raw message.
            console.warn(
              `[MasterDetailForm] loaded the schema of child object "${d.childObject}" but could not derive its detail configuration; the collection cannot render its columns. Set relationshipField (and columns) explicitly on the detail entry.`,
              err,
            );
            return { ...entry, status: 'underivable' };
          }
        }),
      );
      if (!cancelled) setResolvedEntries(out);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, schema.objectName, schema.details]);

  /**
   * One row-state per detail collection, addressed by the collection's
   * SYNTHESIZED ENTRY ID.
   *
   * ⚠️ This used to be an ARRAY indexed in parallel with `details`, seeded once
   * at mount from the original `rawDetails` and never re-synced when the
   * authored config changed. Reordering or removing an entry therefore handed a
   * collection a different collection's rows — visible in the grid, in the
   * document subtotal, and in the batch payload on save (objectui#6371). Keyed
   * by identity, a collection can only ever read its own slot: an entry whose
   * identity is new simply finds nothing, which is the correct answer.
   */
  const [rowState, setRowState] = useState<Record<string, RowState>>({});
  const rowStateRef = useRef(rowState);
  rowStateRef.current = rowState;
  // objectstack#45942 — what the server answered, which a save does not touch:
  // `original` moves on to what the save wrote, and that holds no amount the
  // server computes.
  const [linesAsRead, setLinesAsRead] = useState<Record<string, readonly Record<string, unknown>[]>>({});
  const linesAsReadRef = useRef(linesAsRead);
  linesAsReadRef.current = linesAsRead;

  /**
   * objectstack#44936 — whether a collection holds the stored lines of the
   * record this form is open on. Only an edit form reads lines, so every other
   * form's are its own from the start. An entry whose columns and relationship
   * are still being derived has nothing to read by yet: it is loading.
   */
  const derivesEntries = readsChildren && typeof (dataSource as any)?.getObjectSchema === 'function';
  const linesStatusOf = useCallback(
    (entry: DetailEntry): LinesStatus => {
      if (!isEdit || !dataSource) return 'read';
      if (derivesEntries && entry.status === 'pending') return 'loading';
      return linesStatus(rowStateRef.current[entry.id]?.read, {
        dataSource, recordId: schema.recordId, relationshipField: entry.config.relationshipField,
      });
    },
    [isEdit, dataSource, schema.recordId, derivesEntries],
  );

  // Cache of child object schemas (keyed by childObject), fetched once so the
  // client-orchestrated and atomic-batch child writes can strip computed /
  // read-only columns from each row — parity with the parent form's
  // `sanitizeFormData`. Child rows are seeded from a full record read, so an
  // edit would otherwise round-trip formula/summary columns the server rejects.
  // A ref (not state) so a late-arriving schema never re-renders — and thus
  // never resets — the header <ObjectForm> (see #1581). Reads happen at submit
  // time, long after the fetch resolves.
  const childSchemasRef = useRef<Record<string, { fields?: Record<string, any> }>>({});
  // objectstack#35940 — the same answer for the lines' new-line defaults, which
  // are read at render. It lands once, in the render the lines' own load lands
  // in, and the header <ObjectForm>'s props do not depend on it.
  const [childSchemas, setChildSchemas] = useState<Record<string, { fields?: Record<string, any> }>>({});
  // objectstack#41374 — whether the child schemas' read has answered (each
  // child with its schema or without), so a create form's starting lines are
  // seeded once, on the defaults that answer carries.
  const [childSchemasSettled, setChildSchemasSettled] = useState(false);
  useEffect(() => {
    const ds: any = dataSource;
    if (!ds || typeof ds.getObjectSchema !== 'function') {
      setChildSchemasSettled(true);
      return;
    }
    let cancelled = false;
    const objects = Array.from(new Set(rawDetails.map((d) => d.childObject).filter(Boolean)));
    (async () => {
      const entries = await Promise.all(
        objects.map(async (obj) => {
          try { return [obj, await ds.getObjectSchema(obj)] as const; }
          catch { return [obj, null] as const; }
        }),
      );
      if (cancelled) return;
      const next: Record<string, { fields?: Record<string, any> }> = {};
      for (const [obj, sch] of entries) if (sch) next[obj] = sch;
      childSchemasRef.current = next;
      setChildSchemas(next);
      setChildSchemasSettled(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, schema.objectName, schema.details]);

  // objectstack#35940 — every new line is a child record to create, so it
  // starts on the values a create form of the child seeds: its static
  // defaults, with the same session facts `ObjectForm` threads (the acting
  // user, the organization's currency and time zone). An expression default is
  // shown by `settleRows`; `NOW()` is left to the server.
  const perms = usePermissions();
  // Read at submit time, so an answer that lands late never re-renders the
  // header <ObjectForm> through its `submitHandler`.
  const permsRef = useRef(perms);
  permsRef.current = perms;
  const { currency: homeCurrency, organizationTimezone: homeTimeZone, organizationLocale: homeLocale } = useLocalization();
  const newRowValuesByChild = useMemo(() => {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [childObject, childSchema] of Object.entries(childSchemas)) {
      out[childObject] = schemaDefaultValues(childSchema, { currentUserId: perms.userId, homeCurrency, homeTimeZone, homeLocale });
    }
    return out;
  }, [childSchemas, perms.userId, homeCurrency, homeTimeZone, homeLocale]);
  // objectstack#41075 — each child's list name, for a collection's heading.
  const childDefs = useMemo(() => {
    const out: Record<string, { label?: unknown; pluralLabel?: unknown }> = {};
    for (const [childObject, childSchema] of Object.entries(childSchemas)) {
      const served = childSchema as { label?: unknown; pluralLabel?: unknown };
      out[childObject] = { label: served.label, pluralLabel: served.pluralLabel };
    }
    return out;
  }, [childSchemas]);
  // objectstack#35940 — set when a save is tried, cleared when one lands: a
  // new line's empty required cell reads red from the try on.
  const [saveTried, setSaveTried] = useState(false);
  // objectstack#35940 (ruling 7056413638) — how many lines the batch in flight
  // skips because Add started them on their defaults and nobody edited them.
  // A save that lands says so; such a line is never written.
  const untouchedSkippedRef = useRef(0);
  // The roll-up totals this form's own edit saves wrote over the header it read.
  const writtenTotalsRef = useRef<WrittenTotals | null>(null);

  // Bumped after a successful CREATE to remount the parent <ObjectForm> (which
  // owns react-hook-form state) so its fields clear for the next entry.
  const [formKey, setFormKey] = useState(0);

  /**
   * objectstack#41374 — a create form's collection starts with the blank lines
   * its entry's `initialRows` asks for (`initialRows.ts`): once per collection,
   * when its columns are resolved and the child's defaults have answered, and
   * again for the next record after a create empties the lines. A collection
   * that already holds lines keeps them. An edit form seeds nothing.
   */
  const seededEntriesRef = useRef(new Set<string>());
  useEffect(() => {
    if (isEdit || !childSchemasSettled) return;
    const seeded: Record<string, RowState> = {};
    for (const e of entries) {
      if (e.status !== 'ready' || seededEntriesRef.current.has(e.id)) continue;
      seededEntriesRef.current.add(e.id);
      const rows = initialRowsFor(e.config, newRowValuesByChild[e.config.childObject]);
      if (rows.length > 0) seeded[e.id] = { rows, original: [] };
    }
    if (Object.keys(seeded).length === 0) return;
    setRowState((prev) => {
      const next = { ...prev };
      for (const [id, state] of Object.entries(seeded)) if (!prev[id]?.rows.length) next[id] = state;
      return next;
    });
  }, [isEdit, childSchemasSettled, entries, newRowValuesByChild, formKey]);
  /**
   * The save guard: set from the moment a save is asked for until its OUTCOME
   * (objectui#10631). While it is set, Save and Cancel are disabled and the
   * lines take no input (`MasterDetailLines`, the row editor below).
   */
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  /**
   * Armed by a Save click and cleared as soon as that submit reaches the batch.
   * It covers only the stretch BEFORE the batch: see `handleSave`.
   */
  const saveGuardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Set while `submitViaBatch` has a batch in flight. One batch at a time: a
   * second batch built from the same baseline writes every created row twice
   * (objectui#10631).
   */
  const batchInFlightRef = useRef(false);
  /**
   * The sonner id BOTH save outcomes of THIS form are published under.
   *
   * `handleSaved` and `handleError` below each raised their toast under
   * sonner's auto-generated id, so nothing here held a handle on the previous
   * attempt's. A save the server refused left its error toast on screen, and
   * when the user corrected the input and saved again inside that toast's
   * lifetime the confirmation landed BESIDE the refusal — the form ending on a
   * screen that asserted both outcomes at once (objectui#7345, the
   * objectui#7252 defect class).
   *
   * One stable id closes both halves. Reusing an id sonner already holds
   * UPDATES that toast rather than stacking a second one, so the later outcome
   * supersedes the earlier; and the dismissal at the top of `handleSave`
   * retires it the moment a new attempt starts — which is the half that matters
   * when a host supplies `onSuccess`, because the built-in confirmation is then
   * skipped and a shared id alone would leave the stale refusal standing over a
   * save that succeeded.
   *
   * Scoped to this form instance (`React.useId()`) on purpose: a blanket
   * `toast.dismiss()` would take unrelated toasts down with it. Same spelling
   * the form renderer and the console's `FormPage` publish under (#7342).
   */
  const formInstanceId = React.useId();
  const outcomeToastId = `form-outcome:${formInstanceId}`;
  const clearSaveGuardTimer = useCallback(() => {
    if (saveGuardTimer.current) {
      clearTimeout(saveGuardTimer.current);
      saveGuardTimer.current = null;
    }
  }, []);
  const releaseSave = useCallback(() => {
    savingRef.current = false;
    setSaving(false);
    clearSaveGuardTimer();
  }, [clearSaveGuardTimer]);
  // objectstack#42729 — the batch carries each record's version, and a stale
  // one opens the same conflict dialog the single-record forms open.
  const { saveBatchWithOcc, conflictDialog } = useOccSave();
  // objectstack#44545 — one save per document until it is confirmed.
  const { step: saveStep, attempt: attemptSave, startOver } = useRepeatableSave(
    JSON.stringify([schema.objectName, isEdit ? String(schema.recordId) : null]),
  );
  const saveOpen = saveStep !== null;
  /**
   * A batch is about to go out: hold the guard until its outcome. Also reached
   * by a submit that did not come through the Save button (an implicit
   * submission of the header form), which must hold the form just the same.
   */
  const holdSaveForBatch = useCallback(() => {
    savingRef.current = true;
    setSaving(true);
    clearSaveGuardTimer();
  }, [clearSaveGuardTimer]);

  // Per-row "expand to full form": opens the child's complete form (all business
  // fields, incl. rich types the grid omits) in a drawer, pre-filled with the
  // row. Saving writes back into the in-memory row — the atomic batch still
  // persists everything on the parent Save (no separate backend write here).
  // `isNew` marks a row created by "Add" in list/form mode — cancelling the
  // editor without applying discards that empty row.
  const [expanded, setExpanded] = useState<{ entryId: string; rowIdx: number; opening: number; place: unknown; isNew?: boolean } | null>(null);
  // Names each opening, so the form drawn for one goes with its line when the line moves.
  const openingsRef = useRef(0);
  // The opening whose form has been applied: a second submit of it does nothing.
  const appliedRef = useRef(0);
  // A double click on what opens or closes the line is one press.
  useRepeatedPressGuard(expanded !== null);
  // `added` is the line Add is putting there, not in the lines yet.
  const openRow = useCallback((entryId: string, rowIdx: number, added?: Record<string, any>) => {
    openingsRef.current += 1;
    const line = added ?? rowStateRef.current[entryId]?.rows[rowIdx];
    if (line) markOpenLine(line, openingsRef.current);
    const sortField = entries.find((e) => e.id === entryId)?.sortField;
    const place = sortField && line?.[sortField];
    setExpanded({ entryId, rowIdx, isNew: added !== undefined, opening: openingsRef.current, place });
  }, [entries]);
  // objectui#10853 — the collection the row editor is open on. The editor holds
  // its draft in its own form, not in `rowState`, so the rows alone cannot say
  // that collection is being edited; the bus re-read reads this instead.
  // Mirrored in render, as `rowStateRef` is, so a read that lands later sees
  // the editor as it stands.
  const rowEditorEntryRef = useRef<string | null>(null);
  rowEditorEntryRef.current = expanded?.entryId ?? null;
  // Another record's lines: an editor still open is on a line this one does not hold.
  useEffect(() => { setExpanded(null); }, [schema.recordId]);

  /**
   * objectui#10853 — the edit-mode lines read the data-invalidation bus
   * (`notifyDataChanged` from `@object-ui/react`), the objectui#10623 /
   * objectui#10778 way: a change the bus reports for a collection's CHILD
   * object (or `'*'`) re-reads that collection's lines in place. Before, they
   * were read only when the record, the adapter or the resolved details
   * changed, so a page action over raw HTTP left them stale unless the host
   * remounted this form, and `PageView` is to stop doing that
   * (objectui#10519). The header re-reads through its own `<ObjectForm>`
   * (objectui#10572).
   *
   * Subscribed only for what the reads below can query: edit mode, an adapter,
   * and a collection whose relationship field has resolved.
   *
   * Unsaved lines are the objectui#10712 R3 / objectui#10572 rule applied per
   * collection: a collection holding lines the user has not saved
   * ({@link linesUnsaved}), or with the row editor open on it, HOLDS its
   * re-read. One re-read is replayed once the editor is closed and the lines
   * read as saved again (a revert), or once this form's save lands. An open
   * editor is never reset, re-keyed or disabled by a re-read.
   */
  const linesReadObjects =
    isEdit && dataSource
      ? entries.flatMap((e) => (e.config.childObject && e.config.relationshipField ? [e.config.childObject] : []))
      : [];
  const linesBusNonces = useObjectsInvalidation(linesReadObjects);
  /** Bumped when the load effect below is torn down: every read in flight is then superseded. */
  const linesReadGenRef = useRef(0);
  /** The number of each collection's latest read: only that read commits. */
  const linesReadSeqRef = useRef<Record<string, number>>({});
  /** Collections whose bus re-read is held behind unsaved lines. */
  const heldLinesRereadRef = useRef<Set<string>>(new Set());
  /** Collections a save has written since the lines were last replayed. */
  const linesSavedRef = useRef<Set<string>>(new Set());
  /** Per collection, the bus nonce of its child object already answered. */
  const linesBusSeenRef = useRef<Record<string, number>>({});

  const parentIdKey = String(schema.recordId);
  const unsavedLines = useCallback(
    (entry: DetailEntry) =>
      rowEditorEntryRef.current === entry.id ||
      linesUnsaved(
        rowStateRef.current[entry.id],
        entry.config,
        parentIdKey,
        childSchemasRef.current[entry.config.childObject],
        permsRef.current,
      ),
    [parentIdKey],
  );

  /**
   * Read one collection's lines. `origin`:
   * - `'load'`: the record, the adapter or the resolved details changed.
   * - `'bus'`: the bus reported a change to the child object.
   * - `'replay'`: a held re-read, replayed after a revert or a save.
   * What the read may do turns on whether this record's lines are here
   * (`linesStatusOf`, objectstack#44936), not on who asked:
   * - Not read yet, or the first read failed: the collection takes no input, so
   *   the answer sets its rows and baseline. A failure is recorded as one.
   * - Read: IN PLACE. HELD while the collection holds unsaved lines (a replay
   *   is not). It keeps the grid drawn over the lines on screen and commits
   *   only over those same lines: if they were edited while it was in flight,
   *   its answer is not committed and the re-read is asked for again, so it is
   *   held behind the edit. A failure keeps the lines on screen.
   */
  const readLines = useCallback(
    async function readLinesOf(entry: DetailEntry, origin: 'load' | 'bus' | 'replay'): Promise<void> {
      const inPlace = linesStatusOf(entry) === 'read';
      if (inPlace && origin !== 'replay') {
        if (unsavedLines(entry)) {
          heldLinesRereadRef.current.add(entry.id);
          return;
        }
        heldLinesRereadRef.current.delete(entry.id);
      }
      const gen = linesReadGenRef.current;
      const seq = (linesReadSeqRef.current[entry.id] ?? 0) + 1;
      linesReadSeqRef.current[entry.id] = seq;
      const isCurrent = () => linesReadGenRef.current === gen && linesReadSeqRef.current[entry.id] === seq;
      const d = entry.config;
      if (!dataSource || !d.relationshipField || (derivesEntries && entry.status === 'pending')) {
        // Not resolved yet: nothing to read, and no lines to show.
        setRowState((prev) => ({ ...prev, [entry.id]: { rows: [], original: [] } }));
        return;
      }
      const read: LinesRead = { dataSource, recordId: schema.recordId, relationshipField: d.relationshipField, failed: false };
      const rowsAtIssue = rowStateRef.current[entry.id]?.rows;
      let rows: RowState['rows'];
      try {
        const res = await dataSource.find(d.childObject, {
          $filter: { [d.relationshipField]: schema.recordId },
          // objectui#12286 — the lines open in their STORED order: ascending by
          // the sort field the grid stamps, the record id breaking ties (two
          // lines on one position, or none on any), so the same lines always
          // open in the same order. Unsorted, the grid drew the server's order
          // and its next renumber wrote that order over every line.
          // objectstack#46624 — lines with no position field open in the order
          // every other surface reads them in.
          $orderby: entry.lineOrder ?? documentLineOrder(undefined),
          $top: 500,
        });
        rows = (res?.data ?? []) as Record<string, any>[];
      } catch (err) {
        if (!isCurrent()) return;
        console.warn(
          `[MasterDetailForm] could not ${inPlace ? 're-read' : 'read'} the lines of "${d.childObject}"; ${inPlace ? 'the lines on screen are kept' : 'the collection stays closed until a read answers'}.`,
          err,
        );
        if (inPlace) return;
        rows = [];
        read.failed = true;
      }
      if (!isCurrent()) return;
      if (inPlace && rowEditorEntryRef.current === entry.id) {
        // The row editor was opened while this read was in flight: its commit
        // would reset the editor's draft. Held, and replayed when it closes.
        heldLinesRereadRef.current.add(entry.id);
        return;
      }
      if (inPlace && rowStateRef.current[entry.id]?.rows !== rowsAtIssue) {
        // Edited while this read was in flight: its answer would overwrite the
        // edit. Ask again, which holds it behind the edit while it is unsaved.
        void readLinesOf(entry, 'bus');
        return;
      }
      setLinesAsRead((prev) => ({ ...prev, [entry.id]: rows }));
      // Keyed by entry id, so a collection's rows land in ITS slot regardless
      // of where it currently sits in the authored array.
      setRowState((prev) => {
        if (inPlace && (prev[entry.id]?.rows !== rowsAtIssue || rowEditorEntryRef.current === entry.id)) {
          heldLinesRereadRef.current.add(entry.id);
          return prev;
        }
        return { ...prev, [entry.id]: { rows: rows.map((r) => ({ ...r })), original: rows.map((r) => ({ ...r })), read } };
      });
    },
    [dataSource, schema.recordId, derivesEntries, linesStatusOf, unsavedLines],
  );

  /** The failed state's Retry: the collection is loading again, and read again. */
  const retryLines = useCallback((entryId: string) => {
    setRowState(({ [entryId]: _failed, ...rest }) => rest);
    const entry = entries.find((e) => e.id === entryId);
    if (entry) void readLines(entry, 'load');
  }, [entries, readLines]);

  // Edit mode: load existing children for each detail collection.
  useEffect(() => {
    heldLinesRereadRef.current.clear();
    linesSavedRef.current.clear();
    if (isEdit && dataSource) {
      for (const e of entries) void readLines(e, 'load');
    }
    return () => {
      linesReadGenRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, dataSource, schema.recordId, resolvedEntries]);

  // objectui#10853 — the bus reported a change to a collection's child object.
  // A nonce the collection has not seen before is taken as seen: the load
  // above reads it. Values, not identities, decide here, so a run for any
  // other reason re-reads nothing.
  useEffect(() => {
    for (const e of entries) {
      const obj = e.config.childObject;
      if (!obj || !e.config.relationshipField) continue;
      const nonce = linesBusNonces[obj] ?? 0;
      const seen = linesBusSeenRef.current[e.id];
      linesBusSeenRef.current[e.id] = nonce;
      if (seen === undefined || seen === nonce) continue;
      void readLines(e, 'bus');
    }
  }, [linesBusNonces, entries, readLines]);

  // objectui#10853 — a held re-read is replayed once its collection's lines
  // read as saved again (a revert), or once this form's save has written them.
  // Not while a save is in flight: the lines take no input then, and its
  // outcome decides. Never while the row editor is open on the collection: it
  // runs here again when the editor closes (Apply or cancel).
  useEffect(() => {
    if (saving) return;
    const held = heldLinesRereadRef.current;
    for (const e of entries) {
      if (!held.has(e.id)) continue;
      if (rowEditorEntryRef.current === e.id) continue;
      if (!linesSavedRef.current.has(e.id) && unsavedLines(e)) continue;
      held.delete(e.id);
      void readLines(e, 'replay');
    }
    linesSavedRef.current.clear();
  }, [rowState, saving, expanded, entries, readLines, unsavedLines]);

  // The grid's own change: the user added, edited, pasted, moved or removed a
  // line, so the next entry has started. The starting lines a collection is
  // seeded with (`initialRowsFor`) never come through here.
  // objectstack#45351 — not from another record's grid either: a file picked
  // there reaches it when its upload ends, after this form may have moved on.
  const linesOwner = useMemo(() => ({ recordId: schema.recordId }), [schema.recordId]);
  const linesOwnerRef = useRef(linesOwner);
  linesOwnerRef.current = linesOwner;
  const setRows = useCallback((entryId: string, changed: Record<string, any>[]) => {
    if (linesOwnerRef.current !== linesOwner) return;
    nextEntryStarted(true);
    // The open full form goes with its line, and closes with it.
    const rows = withOwnMarks(changed);
    setExpanded((cur) => {
      if (cur?.entryId !== entryId) return cur;
      const rowIdx = openLineAt(rows, cur.opening);
      return rowIdx < 0 ? null : { ...cur, rowIdx };
    });
    setRowState((prev) => ({
      ...prev,
      [entryId]: { ...prev[entryId], rows, original: prev[entryId]?.original ?? [] },
    }));
  }, [nextEntryStarted, linesOwner]);

  const settleLines = useCallback<MasterDetailLinesProps['settleLines']>((entryId, from, settled) => {
    setRowState((prev) => (prev[entryId]?.rows === from ? { ...prev, [entryId]: { ...prev[entryId], rows: settled } } : prev));
  }, []);

  /**
   * Whether this document holds input a close would discard, reported to the
   * hosting overlay's close guard (`formDirtyReport.ts`): the header form's
   * renderer verdict, the open row editor's, or any collection whose lines the
   * save would write ({@link linesUnsaved}, the edit save's own row diff — so a
   * blank ghost line is not input and a reverted edit reads as saved).
   *
   * The header and the row editor report through reporters this form provides
   * around them, never to the host directly. A save clears the header's
   * verdict (a create remounts it; an edit's next keystroke reports again) and
   * advances or empties the lines, so a saved document reads as pristine.
   */
  const reportUnsaved = useContext(FormDirtyReportContext);
  // A host frame of fixed height (the record dialog, objectstack#34819): the
  // body scrolls in its own box and the bar sits below it. See `masterDetailFrame`.
  const frame = useContext(MasterDetailFrameContext);
  const [headerDirty, setHeaderDirty] = useState(false);
  const openLine = useOpenLineHold(expanded ? expanded.opening : null);
  const { reportDirty: reportOpenLineDirty, refuse: openLineRefuses } = openLine;
  // In a tabbed document the open line can be in a tab that is not shown: mark it.
  const refusedEntry = openLine.refused ? expanded?.entryId : undefined;
  useEffect(() => { slotStore.hold(refusedEntry); }, [slotStore, refusedEntry]);
  // The user's first change in the header or in the row editor also starts a
  // page's next entry (`usePageCreate`).
  const reportHeaderDirty = useCallback((dirty: boolean) => {
    nextEntryStarted(dirty);
    setHeaderDirty(dirty);
  }, [nextEntryStarted]);
  const reportRowEditorDirty = useCallback((dirty: boolean) => {
    nextEntryStarted(dirty);
    reportOpenLineDirty(dirty);
  }, [nextEntryStarted, reportOpenLineDirty]);
  const linesDirty = useMemo(
    () =>
      entries.some((e) =>
        linesUnsaved(rowState[e.id], e.config, parentIdKey, childSchemasRef.current[e.config.childObject], perms),
      ),
    [entries, rowState, parentIdKey, perms],
  );
  const unsavedInput = headerDirty || openLine.dirty || linesDirty;
  useEffect(() => {
    reportUnsaved?.(unsavedInput);
  }, [reportUnsaved, unsavedInput]);
  // Unmounted (the overlay closed, or the host swapped forms): nothing of this
  // document is on screen to discard any more.
  useEffect(() => () => reportUnsaved?.(false), [reportUnsaved]);
  const reportSaveUnknown = useContext(SaveUnknownReportContext);
  const saveUnknown = saveStep?.is === 'confirming' || saveStep?.is === 'unconfirmed';
  useEffect(() => {
    reportSaveUnknown?.(saveUnknown);
    return () => reportSaveUnknown?.(false);
  }, [reportSaveUnknown, saveUnknown]);

  // Header tax-rate field name — the live value is read by <MasterDetailLines>
  // (from the header record and the user's edits) and drives the Subtotal / Tax
  // / Total stack.
  const taxRateField = schema.taxRateField || 'tax_rate';

  const openEntryRows = expanded ? rowState[expanded.entryId]?.rows : undefined;
  const openLines = openEntryRows || [];
  const expandedRow = expanded ? openLines[expanded.rowIdx] : undefined;
  const expandedEntry = expanded ? entries.find((e) => e.id === expanded.entryId) : undefined;
  const expandedDetail = expandedEntry?.config;

  // The declared or derived fields, else the child's own, always without the link to the parent.
  const rowFormFields = (
    expandedDetail?.formFields?.length
      ? expandedDetail.formFields
      : Object.keys(childSchemas[expandedDetail?.childObject ?? '']?.fields ?? {})
  ).filter((name) => name !== expandedDetail?.relationshipField);

  // What a pick in the open line's form is judged by, as the grid judges its own.
  const openStoredRows = expanded ? rowState[expanded.entryId]?.original : undefined;
  const openLineId = idOf(expandedRow);
  const openStoredLine = openLineId == null ? undefined : (openStoredRows?.find((r) => idOf(r) === openLineId) ?? expandedRow ?? undefined);
  const linePickHost = useMemo((): LinePickHost => {
    const { childObject = '', columns, relationshipField } = expandedDetail ?? {};
    const childSchema = childSchemas[childObject];
    const followed = expandedEntry?.parentCurrencyFields ?? parentCurrencyFieldsOf(childSchema?.fields, relationshipField);
    const header = () => headerReadRef.current && headerAsStored(headerReadRef.current.feed);
    return {
      columns: servedColumns(columns ?? [], { objectName: childObject, objectSchema: childSchema, perms }),
      newRowValues: newRowValuesByChild[childObject],
      columnCurrencies: () => followedColumnCurrencies(followed, header(), homeCurrency),
      columnFields: childSchema?.fields,
      storedRows: openStoredRows,
      lines: openEntryRows,
      parent: () => header() ?? undefined,
    };
  }, [expandedEntry, expandedDetail, childSchemas, perms, newRowValuesByChild, homeCurrency, openStoredRows, openEntryRows]);

  const defaultsFacts = useCreateDefaultsFacts();
  // The open row editor's answer to "did somebody empty this field".
  const rowEditorRef = useRef<ComputedDefaultsForm | null>(null);
  const addableRef = useRef<Record<string, boolean>>({});
  const placesRef = useRef<Record<string, { place: string; rule: unknown }>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const recomputeLineRef = useRef<((entryId: string, row: Record<string, any>, before: Record<string, any>) => Record<string, any>) | null>(null);
  const applyRowEdit = useCallback(
    (entryId: string, rowIdx: number, values: Record<string, any>) => {
      nextEntryStarted(true);
      const config = entries.find((e) => e.id === entryId)?.config;
      const defaultsInput = {
        childSchema: childSchemas[config?.childObject ?? ''],
        relationshipField: config?.relationshipField,
        facts: defaultsFacts,
        columns: [],
        canCreate: fieldWriteGate(perms, config?.childObject ?? '', 'create'),
      };
      const isEmptied = (name: string) => rowEditorRef.current?.isEmptied(name) ?? false;
      const recompute = recomputeLineRef.current;
      const applied = (r: Record<string, any>) => {
        const line = rowAfterEditor(withoutUntouchedMark(r), values, defaultsInput, isEmptied);
        return recompute ? recompute(entryId, line, r) : line;
      };
      setRowState((prev) => {
        const cur = prev[entryId] ?? { rows: [], original: [] };
        return {
          ...prev,
          // An applied editor is input, so the line loses the untouched mark
          // an Add on its defaults gave it (objectstack#35940).
          [entryId]: { ...cur, rows: cur.rows.map((r, j) => (j === rowIdx ? applied(r) : r)) },
        };
      });
    },
    [nextEntryStarted, entries, childSchemas, defaultsFacts, perms],
  );

  /**
   * List/form mode "Add": append a line and open it in the full form. It starts
   * as a line of the grid's Add does: on the child's defaults, those of a field
   * the form does not draw or this person may not write included, and untouched
   * until the form is applied, so no save writes it and no total counts it.
   */
  const addOpenLine = useCallback((entryId: string, after?: Array<Record<string, any>>) => {
    nextEntryStarted(true);
    const entry = entries.find((e) => e.id === entryId);
    const childObject = entry?.config.childObject;
    const rows = rowStateRef.current[entryId]?.rows ?? [];
    const line = {
      ...(childObject ? newRowValuesByChild[childObject] : undefined),
      // After the last one, as the grid numbers a line it adds: lines of one
      // number come back from the server in no order.
      ...(entry?.sortField ? { [entry.sortField]: nextPlace(after ?? rows, entry.sortField) } : {}),
      [UNTOUCHED_NEW_ROW]: true,
    };
    openRow(entryId, rows.length, line);
    setRowState((prev) => {
      const cur = prev[entryId] ?? { rows: [], original: [] };
      return { ...prev, [entryId]: { ...cur, rows: [...cur.rows, line] } };
    });
  }, [nextEntryStarted, entries, newRowValuesByChild, openRow]);
  const addRowViaForm = useCallback((entryId: string) => {
    if (!openLineRefuses()) addOpenLine(entryId);
  }, [addOpenLine, openLineRefuses]);

  /**
   * Where the line's dialog goes from the open line: it closes, or stays on
   * another one. `applied` is what was just put on the line, not in the lines yet.
   */
  const stepFromLine = useCallback((step: LineStep, applied?: Record<string, any>) => {
    if (!expanded) return;
    if (step === 'add') {
      const rows = rowStateRef.current[expanded.entryId]?.rows ?? [];
      addOpenLine(expanded.entryId, rows.map((r, j) => (j === expanded.rowIdx ? { ...r, ...applied } : r)));
    }
    else if (step === 'close') setExpanded(null);
    else openRow(expanded.entryId, expanded.rowIdx + (step === 'next' ? 1 : -1));
  }, [expanded, addOpenLine, openRow]);

  /** The open line is left as it was: one just added is dropped. */
  const leaveLine = useCallback((step: LineStep) => {
    if (expanded?.isNew) {
      setRowState((prev) => {
        const s = prev[expanded.entryId];
        if (!s) return prev;
        return { ...prev, [expanded.entryId]: { ...s, rows: s.rows.filter((_, j) => j !== expanded.rowIdx) } };
      });
    }
    stepFromLine(step);
  }, [expanded, stepFromLine]);

  /**
   * Built-in feedback so a save is NEVER silent (a silent success looks broken
   * and invites duplicate submits). On CREATE also clears the form for the next
   * entry by resetting the line items + remounting the parent form.
   *
   * The success toast is only our fallback: when the host supplies `onSuccess`
   * it owns confirmation (e.g. the console toasts a localized message via its
   * crud-success handler), so we stay quiet to avoid double-confirming — the
   * same contract flat `ObjectForm` follows. Without a host `onSuccess` we keep
   * the built-in toast so the save is never silent — except on a create form
   * that sits in a page, where the line that names the new record says it
   * (objectstack#44210).
   */
  const handleSaved = useCallback(
    async (parent: any, outcome?: { openSaved?: boolean }) => {
      releaseSave();
      setHeaderDirty(false);
      setSaveTried(false);
      if (pageCreate) {
        setCreatedObjectSchema(headerReadRef.current?.feed.objectSchema);
        recordCreated(parent ?? {});
      } else if (!schema.onSuccess) {
        toast.success(
          isEdit
            ? (titleText ? t('form.savedNamed', { title: titleText }) : t('form.saved'))
            : t('form.created'),
          { id: outcomeToastId },
        );
      }
      // Said whoever owns the confirmation: a host's own toast cannot know
      // that lines were left out.
      const skipped = untouchedSkippedRef.current;
      untouchedSkippedRef.current = 0;
      if (skipped > 0) {
        toast.info(t('form.lineItems.untouchedNotSaved', { count: skipped }), { id: `form-untouched:${formInstanceId}` });
      }
      // An edit keeps its rows: `submitViaBatch` has already advanced their
      // baseline to what this save wrote (objectui#10564).
      if (!isEdit) {
        // Every collection back to empty for the next entry. Dropping the whole
        // record is the same statement the per-detail rebuild made, without
        // re-deriving it from positions.
        setRowState({});
        // An open full form is on a line that is gone with them.
        setExpanded(null);
        seededEntriesRef.current.clear();
        setFormKey((k) => k + 1);
      }
      await (outcome ? schema.onSuccess?.(parent, outcome) : schema.onSuccess?.(parent));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isEdit, schema.onSuccess, titleText, entries.length, releaseSave, outcomeToastId, formInstanceId, t, pageCreate, recordCreated],
  );

  /**
   * Release the save guard and forward the failure to the host's own
   * `onError`, WITHOUT toasting it here.
   *
   * This form's parent `<ObjectForm>` always re-throws after calling this
   * callback (see its `handleSubmit` catch), and that throw surfaces in the
   * form renderer's own catch (`packages/components/.../form.tsx`), which
   * ALREADY toasts every rejected write for ANY host `submitHandler` — not
   * just this one. Toasting here too put the identical message on screen
   * twice, under two different sonner ids (`form-outcome:<id>` where `<id>`
   * is each site's own independently-generated `React.useId()` — the shared
   * PREFIX from objectui#7345 never bought de-duplication across the two
   * raisers, only within each one's own retries) — objectui#7354.
   *
   * Removing the toast from THIS raiser, rather than the renderer's, is the
   * fix that generalizes: the renderer's catch is the one raiser every
   * `submitHandler` host shares, so it is the one that must stay. It is also
   * the richer of the two — `declaredUserMessage` / `isPermissionError` /
   * `extractWriteErrorMessage` — where this callback only ever showed the
   * raw `err.message`. `schema.onError` is still called: a host may still
   * want to know the write failed for its own bookkeeping (logging, focusing
   * a field, etc.) even though it no longer owns display.
   */
  const handleError = useCallback(
    (err: Error) => {
      // A submit refused because another batch is still in flight (see
      // `submitViaBatch`) is not that batch's outcome: releasing here would
      // re-arm Save and the grid under a save that has not landed. Every other
      // failure, including the in-flight batch's own, has settled by now.
      if (!batchInFlightRef.current) releaseSave();
      schema.onError?.(err);
    },
    [schema, releaseSave],
  );

  /** The collection's name and rule while its group hides it; `undefined` while it is drawn (objectstack#48364). */
  const hiddenCollection = useCallback((entryId: string) => {
    const known = placesRef.current[entryId];
    const drawn = rootRef.current?.querySelector(`[data-md-entry=${JSON.stringify(entryId)}]`);
    return known && !drawn ? { place: known.place, rules: [known.rule] } : undefined;
  }, []);

  // Persistence ALWAYS goes through dataSource.batchTransaction: the parent and
  // all child collections are expressed as one ordered operation list and
  // handed to runBatchTransaction, which uses the adapter's atomic endpoint
  // when present and emulates it (sequential + best-effort compensation)
  // otherwise. This covers BOTH create (parent + child creates via `$ref`) and
  // edit (parent update + child create/update/delete diffs). There is no
  // separate client-orchestrated / cleanup path anymore (#2679).
  const sendBatch = useCallback(
    async (parentValues: Record<string, any>) => {
      if (!dataSource) throw new Error('MasterDetailForm: dataSource is required');
      const totals: Record<string, number | null> = {};
      const totalled = new Map<string, Pick<TotalledLines, 'amountField' | 'totalField' | 'totalOf'>>();
      const headerFeed = headerReadRef.current?.feed;
      const headerNow = headerFeed && headerAsStored(headerFeed);
      // objectstack#48064 — an amount the line grid marks is never sent. Refused
      // by throwing, so the header form says why, as for a refused batch.
      const refused = entries.flatMap((e) => {
        const childFields = childSchemasRef.current[e.config.childObject]?.fields as Record<string, unknown> | undefined;
        const lines = lineAmountRefusals({
          columns: e.config.columns ?? [],
          rows: rowStateRef.current[e.id]?.rows ?? [],
          storedRows: rowStateRef.current[e.id]?.original,
          tenantCurrency: homeCurrency,
          columnCurrencies: followedColumnCurrencies(
            e.parentCurrencyFields ?? parentCurrencyFieldsOf(childFields, e.config.relationshipField), headerNow, homeCurrency,
          ),
          columnFields: e.currencyFields ?? currencyFieldDefsOf(childFields),
          fieldAccess: lineFieldAccess(permsRef.current, e.config.childObject, childSchemasRef.current[e.config.childObject]),
          t,
        });
        return lines.length > 0 ? [{ id: e.id, lines }] : [];
      });
      if (refused.length > 0) {
        slotStore.refuse(refused.map((e) => e.id));
        const said = refused.map((e) => ({ hidden: [hiddenCollection(e.id)].flatMap((h) => h ?? []), text: refusedLinesText(e.lines, t) }));
        const refusal = new Error(said.map((part) => part.text).join('; '));
        throw said.some((part) => part.hidden.length > 0) ? withRefusedParts(refusal, said) : refusal;
      }
      untouchedSkippedRef.current = entries
        .filter((e) => e.config.relationshipField)
        .reduce((n, e) => n + (rowStateRef.current[e.id]?.rows ?? []).filter(isUntouchedNewRow).length, 0);
      // Client-side rollups merged into the parent payload (hooks can't do
      // nested writes — see ADR-0001).
      // The sum is taken from the resolved `amountField` alone, never from a
      // column chosen by its name (objectstack#41466): the spec refuses a
      // `totalField` with no `amountField`, so an entry here without one is
      // off-spec input (or a JSX `subforms` prop no parse judged), and its
      // parent field is left unwritten, loudly.
      entries.forEach((e) => {
        const d = e.config;
        // A sum of lines that were not read is 0, and would replace the stored
        // total (objectstack#44936).
        if (!d.totalField || linesStatusOf(e) !== 'read') return;
        if (!d.amountField) {
          console.warn(
            `[MasterDetailForm] the "${d.childObject}" collection names totalField "${d.totalField}" but no amountField — the parent total is not written. Set amountField to the child column to sum.`,
          );
          return;
        }
        // A sum of amounts this reader is not served is 0, and would replace
        // the stored total (objectstack#44800).
        const served = { objectName: d.childObject, objectSchema: childSchemasRef.current[d.childObject], perms: permsRef.current };
        const amountField = servedAmountField(d.amountField, served, linesAsReadRef.current[e.id]);
        if (!amountField || !lineCurrencyServed(amountField, served)) return;
        // Lines in several currencies have no one total: the field is emptied
        // and the note under the lines says why (`lineTotal`).
        const childFields = childSchemasRef.current[d.childObject]?.fields as Record<string, unknown> | undefined;
        const field: LineAmountField = {
          amountField,
          amountFieldDef: e.amountFieldDef ?? childFieldDef(childSchemasRef.current[d.childObject], amountField),
          parentCurrencyFields: e.parentCurrencyFields ?? parentCurrencyFieldsOf(childFields, d.relationshipField),
          relationshipField: d.relationshipField,
        };
        const totalOf = (lines: Record<string, any>[]) =>
          lineTotal(lines, field, headerFieldDef(headerFeed?.objectSchema, d.totalField), homeCurrency, headerNow);
        totals[d.totalField] = totalOf(rowStateRef.current[e.id]?.rows ?? []).sum;
        totalled.set(e.id, { amountField, totalField: d.totalField, totalOf });
      });
      // ⚠️ Read by ENTRY ID. This was
      // `.filter(…).map((d, i) => stateRef.current[i])`, where `i` indexes
      // the FILTERED array while the row state was indexed against the
      // FULL one — so a declined or unresolved entry sitting above a real
      // collection shifted every read below it by one and that
      // collection's rows were silently dropped from the transaction.
      // Data loss on save, not a display defect (objectui#6371).
      // Kept beside its entry id: the same inputs advance the baseline once
      // the batch has committed (objectui#10564).
      // Lines that were not read are not this save's to write: what the slot
      // holds may be another record's (objectstack#44936).
      const savedDetails: SavedDetailInput[] = entries
        .filter((e) => e.config.relationshipField && (!isEdit || linesStatusOf(e) === 'read'))
        .map((e) => ({
          entryId: e.id,
          input: {
            childObject: e.config.childObject,
            relationshipField: e.config.relationshipField!,
            rows: rowStateRef.current[e.id]?.rows ?? [],
            original: rowStateRef.current[e.id]?.original ?? [],
            childSchema: childSchemasRef.current[e.config.childObject],
            perms: permsRef.current,
          },
        }));
      const editDetails = isEdit ? savedDetails : null;
      // objectstack#43205 — an edit writes to the header only the fields the
      // user changed and the roll-ups that moved. `null`: it writes nothing
      // there, and the batch carries no header operation.
      const headerRead = headerReadRef.current?.feed.record;
      const headerWrite = editDetails
        ? editHeaderWrite(parentValues, totals, storedHeaderTotals(headerRead, writtenTotalsRef.current))
        : null;
      // [ADR-0162 D4] A header write that closes the record goes after the
      // line writes, judged against the header object's `closedStates` as the
      // header's own schema read served it.
      const ops = editDetails
        ? buildMasterDetailEditBatch(
            schema.objectName,
            String(schema.recordId),
            headerWrite,
            editDetails.map((d) => d.input),
            { closedStates: headerReadRef.current?.feed.objectClosedStates },
          )
        : buildMasterDetailBatch(
            schema.objectName,
            { ...parentValues, ...totals },
            savedDetails.map((d) => d.input),
          );
      const parentIndex = editDetails
        ? editBatchParentIndex(ops, schema.objectName, String(schema.recordId))
        : 0;
      if (ops.length === 0 && saveOpen) {
        // Every change was taken back, but an earlier attempt may have stored
        // them: show what the server holds (objectstack#44545).
        releaseSave();
        readAgain();
        return OCC_SAVE_KEPT_EDITING;
      }
      let res: Awaited<ReturnType<typeof runBatchTransaction>>;
      try {
        // objectstack#42729 — every update and delete carries the version of
        // the record it addresses, as this form read it: a stale save is
        // refused whole (409 CONCURRENT_UPDATE) instead of overwriting a newer
        // one, and the conflict dialog decides. A create form reads nothing.
        // An edit with nothing to write anywhere sends no request.
        const outcome = ops.length === 0 ? NOTHING_TO_WRITE : await attemptSave((options) => saveBatchWithOcc({
          dataSource,
          options,
          operations: ops,
          baseRecords: editDetails
            ? masterDetailBaseRecords(
                ops,
                parentIndex,
                headerRead,
                editDetails.map((d) => ({ childObject: d.input.childObject, original: d.input.original })),
              )
            : [],
        }));
        // "Keep editing": nothing was written. The draft and every baseline
        // stay as they were, the guard is released, and the header form skips
        // its success path.
        if (outcome.status === 'cancelled') {
          releaseSave();
          return OCC_SAVE_KEPT_EDITING;
        }
        res = outcome.result;
      } catch (err) {
        // A refusal on a placed collection marks the tab that holds it.
        const refused = refusedChildObjects(err, ops, parentIndex);
        const refusedEntries = entries.filter((e) => refused.has(e.config.childObject));
        slotStore.refuse(refusedEntries.map((e) => e.id));
        const hidden = refusedEntries.flatMap((e) => hiddenCollection(e.id) ?? []);
        // One of them drawn: its cells carry the marks, and the refusal may be its.
        if (hidden.length > 0 && hidden.length === refusedEntries.length) {
          const fields = refusedLineFields(err, ops, parentIndex);
          if (fields.length > 0) throw withRefusedParts(err, [{ hidden, fields }]);
        }
        throw err;
      }
      // The lines are stored, with the amounts the server gave them. A total
      // summed without one of those is written again (objectstack#45942). The
      // save itself has landed, so a refusal here is said and never thrown.
      let corrected: Record<string, number | null> = {};
      const headerId = isEdit ? String(schema.recordId) : idOf(res?.results?.[parentIndex]);
      if (headerId != null && totalled.size > 0) {
        try {
          const correct = await totalsToCorrect(
            dataSource,
            ops,
            res?.results,
            savedDetails.map((d) => ({ ...d.input, ...totalled.get(d.entryId) })),
            totals,
            parentIndex,
          );
          if (Object.keys(correct).length > 0) {
            await dataSource.update(schema.objectName, headerId, correct);
            corrected = correct;
            Object.assign(totals, correct);
          }
        } catch (err) {
          console.error('[MasterDetailForm] the lines are saved, but the total they add up to was not', err);
          toast.error(t('form.lineItems.totalNotSaved'), { id: `form-total:${formInstanceId}` });
        }
      }
      // The batch COMMITTED: advance the child rows' baseline from it, so a
      // form that stays mounted diffs its next save against what this one
      // wrote (objectui#10564). The parent's baseline advances in the header
      // `<ObjectForm>` once this handler resolves, from the same save. A batch
      // that rejects skips both, so the retry still carries every operation;
      // `childRowsAfterSave` does not throw, so a committed batch never reads
      // as a failed save with one baseline moved. Create mode has no baseline:
      // `handleSaved` empties the rows for the next entry.
      if (editDetails) {
        const saved = childRowsAfterSave(ops, res?.results, editDetails, parentIndex);
        // objectui#10853 — these lines are now what the server holds, so a bus
        // re-read held behind them (this save's own echo included) is replayed
        // once the save has settled.
        for (const s of saved) linesSavedRef.current.add(s.entryId);
        setRowState((prev) => {
          let next = prev;
          for (const s of saved) {
            const cur = prev[s.entryId];
            if (!cur || cur.original !== s.diffedAgainst) continue;
            // A created row takes its id by identity with the row the batch
            // was built from. The lines take no input while the save is in
            // flight (objectui#10631), so every such row is still that object.
            // Were one replaced anyway, it keeps no id: the next save then
            // deletes the created record and creates the row as it now stands.
            // A line the save skipped untouched (objectstack#35940) leaves
            // with the save, as it does on the record page: it was never
            // written, and the notice above says so. Not while a row editor is
            // open on the collection: it holds its line by position, and that
            // line is untouched until Apply.
            const editing = rowEditorEntryRef.current === s.entryId;
            const rows = (s.createdIds.size === 0
              ? cur.rows
              : cur.rows.map((r) => {
                  const id = s.createdIds.get(r);
                  return id === undefined ? r : { ...r, id };
                })).filter((r) => editing || !isUntouchedNewRow(r));
            next = { ...next, [s.entryId]: { ...cur, rows, original: s.original } };
          }
          return next;
        });
      }
      if (editDetails) {
        // Written now or already stored, these are the header's totals: the
        // next save from this form compares against them.
        writtenTotalsRef.current = { read: headerRead, totals };
        // The lines alone were written. Their header may still have moved on
        // the server (a roll-up), and no operation names it, so its readers
        // are told here, as the header operation's own echo tells them.
        if (parentIndex < 0 && ops.length > 0) {
          notifyDataChanged({ objectName: schema.objectName, recordId: String(schema.recordId) });
        }
      }
      // The header as the server returned it. With no header operation (or no
      // echo of it), the header as this form holds it.
      const header = res?.results?.[parentIndex];
      return header
        ? { ...header, ...corrected }
        : { ...(editDetails ? headerRead : {}), ...parentValues, ...totals, id: schema.recordId };
    },
    [dataSource, entries, schema.objectName, schema.recordId, isEdit, slotStore, attemptSave, saveOpen, readAgain, saveBatchWithOcc, releaseSave, linesStatusOf, formInstanceId, t, homeCurrency, hiddenCollection],
  );

  /**
   * Leave the entry on screen for the version an earlier attempt stored: a
   * create goes on as after any save, with that record; an edit reads the
   * record and its lines again. ⛔ Never saves what is on screen: lines that
   * attempt created would be created a second time.
   */
  const storedHeader = saveStep?.is === 'stored' && !isEdit ? saveStep.results?.[0] : undefined;
  const openStored = useCallback(() => {
    if (isEdit) {
      readAgain();
      return;
    }
    startOver();
    untouchedSkippedRef.current = 0;
    void handleSaved(storedHeader, { openSaved: true });
  }, [isEdit, readAgain, startOver, handleSaved, storedHeader]);

  /** One batch out, with the save guard held until its outcome. */
  const writeBatch = useCallback(
    async (parentValues: Parameters<typeof sendBatch>[0]) => {
      batchInFlightRef.current = true;
      setSaveTried(true);
      // Past validation: the last refusal's marks retire, as the form's own do.
      slotStore.refuse([]);
      holdSaveForBatch();
      try {
        return await sendBatch(parentValues);
      } finally {
        // Cleared before the header form sees the outcome, so `handleSaved` and
        // `handleError` read this save as settled.
        batchInFlightRef.current = false;
      }
    },
    [sendBatch, holdSaveForBatch, slotStore],
  );

  /**
   * The header form's `submitHandler`: one batch at a time, with the save
   * guard held until its outcome (objectui#10631).
   *
   * A second batch built while the first is in flight diffs against the same
   * baseline and writes every created row again. The Save button cannot start
   * one while the guard holds it, but a submit of the header form that does
   * not come through that button can (an implicit submission, when the header
   * has a single text input). That submit is refused by THROWING, so the
   * header `ObjectForm` neither advances its baseline nor reports a success
   * for a write that was never sent, and `handleError` releases nothing.
   *
   * A submit while the open line holds changes nobody applied sends nothing
   * either (`openLineHold.tsx`), whatever asked for it.
   *
   * On a page's create form one entry is written once (`usePageCreate`,
   * objectstack#44210): a press on the cleared, untouched form sends no batch,
   * answers the header form as an unsent save, and gives the guard back.
   */
  const submitViaBatch = useCallback(
    async (parentValues: Parameters<typeof sendBatch>[0]) => {
      if (batchInFlightRef.current) {
        throw new Error('This save was not sent: another save of this form was still in progress.');
      }
      if (openLineRefuses()) {
        releaseSave();
        return OCC_SAVE_KEPT_EDITING;
      }
      const writeEntry = () => writeBatch(parentValues);
      if (!pageCreate) return writeEntry();
      const saved = await once(writeEntry);
      if (saved !== undefined) return saved;
      releaseSave();
      // No save was tried: a line added next is not flagged for a cell the
      // user has not reached (objectstack#35940).
      setSaveTried(false);
      return OCC_SAVE_KEPT_EDITING;
    },
    [pageCreate, once, writeBatch, releaseSave, openLineRefuses],
  );

  // The parent form renders WITHOUT its own submit button — the master-detail
  // form owns a single action bar at the bottom (header → lines → Save), the
  // layout every mainstream enterprise platform uses for header+line entry.
  const parentSchema = useMemo(
    () => ({
      type: 'object-form',
      objectName: schema.objectName,
      mode: schema.mode ?? 'create',
      recordId: schema.recordId,
      // Carry prefilled header values into the parent form (create-mode
      // wizards, e.g. lead conversion prefilling name/account).
      initialValues: schema.initialValues,
      initialData: schema.initialData,
      formType: schema.formType,
      defaultTab: schema.defaultTab,
      tabPosition: schema.tabPosition,
      layout: schema.layout,
      sections: schema.sections,
      fields: schema.fields,
      // The resolved string: `ObjectFormSchema.title` is a `string`.
      title: titleText || undefined,
      showSubmit: false,
      showCancel: false,
      // ObjectForm validates + hands the parent values to submitViaBatch (which
      // persists parent + children as one batch via dataSource.batchTransaction),
      // then handleSaved (toast + reset + page onSuccess).
      submitHandler: submitViaBatch,
      onSuccess: handleSaved,
      onError: handleError,
      // objectstack#35889 — each collection at its field group in the header.
      formSlots: { requests: slotRequests, host: slotStore },
    } satisfies FormSlotHandoff & Record<string, unknown>),
    [schema, titleText, submitViaBatch, handleSaved, handleError, slotRequests, slotStore],
  );

  const formHostRef = useRef<HTMLDivElement>(null);

  // The header's record for the line grids' `parent.*` rules (objectui#13062).
  // A form that READS its record (the header <ObjectForm>'s own test: a
  // `recordId`, not create mode) publishes the read's answer when it lands; a
  // create form opens on its seed record. A new feed per record and per header
  // remount, keyed on those PRIMITIVES in a ref, never on a memo's identity
  // (AGENTS.md #10): a discarded memo would hand the header a new data source,
  // and its read effect would re-run.
  const headerReadsRecord = !!schema.recordId && (schema.mode ?? 'create') !== 'create';
  const headerOpening = headerReadsRecord ? {} : resolveInitialRecord(schema);
  let headerFeedKey: string;
  try {
    headerFeedKey = JSON.stringify([schema.objectName, headerReadsRecord ? String(schema.recordId) : null, formKey, headerOpening]);
  } catch {
    headerFeedKey = JSON.stringify([schema.objectName, headerReadsRecord ? String(schema.recordId) : null, formKey]);
  }
  const headerReadRef = useRef<{
    key: string;
    source: DataSource | undefined;
    feed: HeaderRecordFeed;
    dataSource: DataSource | undefined;
  } | null>(null);
  if (!headerReadRef.current || headerReadRef.current.key !== headerFeedKey || headerReadRef.current.source !== dataSource) {
    const feed = headerReadRef.current?.key === headerFeedKey
      ? headerReadRef.current.feed
      : createHeaderRecordFeed(headerOpening, !headerReadsRecord);
    headerReadRef.current = {
      key: headerFeedKey,
      source: dataSource,
      feed,
      dataSource: observeHeaderReads(dataSource, schema.objectName, headerReadsRecord ? schema.recordId : undefined, feed),
    };
  }
  const { feed: headerRecord, dataSource: headerDataSource } = headerReadRef.current;
  // objectstack#48083 — the verdict that locks the header locks the lines and
  // Save with it. Read off the feed, so this form renders again only when the
  // verdict changes.
  const formClosed = useHeldValue(headerRecord, () => closedFormAffordance({
    perms,
    objectName: schema.objectName,
    mode: schema.mode ?? 'create',
    objectSchema: headerRecord.objectSchema as SchemaLike | undefined,
  }) ?? '') !== '';
  // A save already sent keeps its button: its outcome is still to be asked or
  // opened, and the save itself may be what closed the record.
  const offersSave = !formClosed || saving || saveOpen;

  const submitText = pickLocalized(schema.submitText, language) || (isEdit ? t('common.save') : t('form.create'));
  const cancelText = pickLocalized(schema.cancelText, language) || t('common.cancel');

  // Upload-in-flight gate (objectui#10166), and this host is the reason the
  // scope CHAINS rather than shadows. The parent fields and every expanded row
  // are nested `ObjectForm`s with scopes of their own, and this Save persists
  // parent AND children in one batch — so a gate that saw only the parent's
  // uploads would refuse nothing while a child row's attachment was still in
  // flight, and would read as coverage. Chaining makes those inner scopes
  // report up to this one, so `uploading` here is true for an upload anywhere
  // in the document.
  const uploadGate = useUploadGate();
  // How many fields a refused submit left to fix: the form counts, the bar this
  // host draws outside the form says it beside Save.
  const [errorCount, setErrorCount] = React.useState(0);

  const handleSave = useCallback(() => {
    // An upload is still in flight somewhere in this document — the parent
    // fields, a line-item grid cell, or an expanded row's editor
    // (objectui#10166). The batch would persist that row without its
    // attachment and report success. The action-bar Save is disabled and
    // labelled for this; this arm covers every other route into it.
    if (uploadGate.uploading) {
      toast.error(uploadGate.reason);
      return;
    }
    // Drive the (button-less) parent form's submit so its validation + RHF
    // onSubmit fire; success chains into child persistence via onSuccess.
    if (savingRef.current) return; // guard against duplicate submits
    const form = formHostRef.current?.querySelector('form') as HTMLFormElement | null;
    if (!form) return;
    savingRef.current = true;
    setSaving(true);
    setSaveTried(true);
    // The previous attempt's outcome belongs to the previous attempt: retire it
    // the moment a new one starts, so no host can confirm a success while this
    // form's last refusal is still on screen (objectui#7345).
    toast.dismiss(outcomeToastId);
    // IMPORTANT: defer the submit out of this click's React dispatch AND
    // re-query the <form> inside the timer. Calling requestSubmit()
    // synchronously inside the onClick (or on a form reference captured before
    // the setSaving() re-render) intermittently fails to invoke react-hook-form's
    // onSubmit — the nested submit event is dropped — which made "Create" feel
    // unresponsive (only the occasional lucky click submitted). A fresh query in
    // a macrotask reliably triggers RHF validation + submit.
    setTimeout(() => {
      const liveForm = formHostRef.current?.querySelector('form') as HTMLFormElement | null;
      liveForm?.requestSubmit();
    }, 0);
    // Safety net for the stretch BEFORE the batch: react-hook-form blocks an
    // invalid submit without firing onSuccess/onError, and the deferred submit
    // above has been seen to drop, either of which would otherwise leave the
    // button stuck. Release the guard after a beat so the user can correct
    // fields and retry. `submitViaBatch` clears this timer the moment the
    // submit reaches the batch: from there only the batch's outcome releases
    // the guard. Releasing on this timer whatever the batch was doing re-armed
    // Save under a batch slower than it, and a second click wrote the same
    // records again (objectui#10631).
    saveGuardTimer.current = setTimeout(() => releaseSave(), 1500);
  }, [releaseSave, outcomeToastId, uploadGate.uploading, uploadGate.reason]);

  useEffect(() => () => { if (saveGuardTimer.current) clearTimeout(saveGuardTimer.current); }, []);

  const body = (
    <>
      {/* 1) Header fields on top */}
      <div ref={formHostRef}>
        {created != null && (
          <CreatedRecordLine objectName={schema.objectName} objectSchema={createdObjectSchema} record={created} />
        )}
        <FormDirtyReportContext.Provider value={reportHeaderDirty}>
          <FormLiveValuesContext.Provider value={headerRecord.report}>
            <FormErrorCountContext.Provider value={schema.showSubmit !== false ? setErrorCount : null}>
              <ObjectForm key={formKey} schema={parentSchema as any} dataSource={headerDataSource} />
            </FormErrorCountContext.Provider>
          </FormLiveValuesContext.Provider>
        </FormDirtyReportContext.Provider>
      </div>

      {/* 2) Line items + document totals, in a sibling component that owns the
          live header record (the header's record, with the user's edits over
          it — objectui#13062) so header edits never
          re-render — and thus never reset — the header <ObjectForm> (see #1581). */}
      <MasterDetailLines
        entries={linesEntries}
        rowState={rowState}
        linesAsRead={linesAsRead}
        linesStatusOf={linesStatusOf}
        onRetryLines={retryLines}
        setRows={setRows}
        settleLines={settleLines}
        childSchemas={childSchemas}
        saving={saving}
        taxRateField={taxRateField}
        headerRecord={headerRecord}
        declaredHeaderFieldNames={declaredHeaderFields(schema)}
        onRowExpand={(entryId, rowIdx) => {
          const isOpen = expanded?.entryId === entryId && expanded.rowIdx === rowIdx;
          if (!isOpen && !openLineRefuses()) openRow(entryId, rowIdx);
        }}
        onAddViaForm={addRowViaForm}
        recomputeLineRef={recomputeLineRef}
        addableRef={addableRef}
        placesRef={placesRef}
        parentObjectName={schema.objectName}
        formMode={isEdit ? 'edit' : 'create'}
        formClosed={formClosed}
        slotStore={slotStore}
        newRowValuesByChild={newRowValuesByChild}
        childDefs={childDefs}
        newRowRequiredShown={saveTried}
      />

      {/* Per-row "expand to full form": the line's dialog, over this form. It is
          rendered inside this form's tree, so Radix stacks it on the dialog this
          form may be in itself (New-from-list); measured there and on a page
          (objectstack#46173). Edits the row in the child's COMPLETE form (rich
          types the grid omits) and writes the values back into the in-memory
          row; the atomic batch persists everything on the parent Save. */}
      {expanded && expandedDetail && (
        <LineDialog
          title={t('form.masterDetail.rowTitle', {
            title: expandedDetail.title || t('form.masterDetail.lineItem'),
            row: expanded.rowIdx + 1,
          })}
          lineKey={expanded.opening}
          contentRef={openLine.frameRef}
          dirty={openLine.dirty}
          isNew={expanded.isNew === true}
          saving={saving}
          steps={{
            previous: expanded.rowIdx > 0,
            next: expanded.rowIdx < openLines.length - 1,
            add: addableRef.current[expanded.entryId] === true && (expandedDetail.maxRows == null || openLines.length < expandedDetail.maxRows),
          }}
          onLeave={leaveLine}
          returnFocusTo={() =>
            rootRef.current?.querySelector<HTMLElement>(
              `[data-md-entry=${JSON.stringify(expanded.entryId)}] [data-testid="line-items-expand-${expanded.rowIdx}"]`,
            )}
          notice={<OpenLineNotice hold={openLine} />}
        >
          {({ formId, takeStep }) => (
            // Held while a save is in flight, like the grid (objectui#10631):
            // "Apply" writes the edited values over the row as a NEW object, and
            // a created row takes its echoed id by identity with the row the
            // batch was built from, so an apply mid-save would cost that row its
            // id. The dialog's own buttons are held with it.
            <fieldset disabled={saving} className="min-w-0">
              <FormDirtyReportContext.Provider value={reportRowEditorDirty}>
              {/* The form's own boundary: a field widget still loading would
                  otherwise suspend the host's, which hides the whole form. */}
              <Suspense fallback={<p className="text-sm text-muted-foreground" role="status">{t('common.loading')}</p>}>
              {/* A line changed under its open form reaches it as its new
                  opening value: what was typed here stays (objectstack#45941). */}
              <FormKeepsInputContext.Provider value>
              <LineObjectForm
                key={`row-${expanded.opening}`}
                header={headerRecord}
                line={expandedRow ?? {}}
                storedLine={openStoredLine}
                pickHost={linePickHost}
                relationshipField={expandedDetail.relationshipField}
                childSchema={childSchemas[expandedDetail.childObject]}
                schema={{
                  type: 'object-form',
                  objectName: expandedDetail.childObject,
                  // A new line is saved as a create, so its form asks the
                  // create right, as its cells in the grid do (`fieldAccess`).
                  mode: idOf(expandedRow) == null ? 'create' : 'edit',
                  connectComputedDefaults: (form: ComputedDefaultsForm) => { rowEditorRef.current = form; },
                  // No recordId → ObjectForm uses initialData (no backend fetch).
                  initialData: rowForEditor(lineAsOpened(expandedRow ?? {}, expandedEntry?.sortField, expanded.place), childSchemas[expandedDetail.childObject]),
                  // Never the link to the parent: this form's record is the
                  // parent, one being created has no row to pick, and the save
                  // writes the link itself.
                  ...(rowFormFields?.length ? { fields: rowFormFields } : {}),
                  // Two where the dialog is wide enough, one on a phone.
                  columns: 2,
                  // The dialog draws the buttons and submits this form by its id.
                  formId,
                  showSubmit: false,
                  showCancel: false,
                  // Non-persisting: return the values; the atomic batch on the
                  // parent Save does the real write.
                  submitHandler: async (values: any) => values,
                  onSuccess: (values: any) => {
                    const sortField = expandedEntry?.sortField;
                    const { [sortField ?? '']: place, ...typed } = values;
                    if (appliedRef.current === expanded.opening) return;
                    appliedRef.current = expanded.opening;
                    const applied = Object.is(place, expanded.place) ? typed : values;
                    applyRowEdit(expanded.entryId, expanded.rowIdx, applied);
                    stepFromLine(takeStep(), applied);
                  },
                }}
                dataSource={dataSource}
              />
              </FormKeepsInputContext.Provider>
              </Suspense>
              </FormDirtyReportContext.Provider>
            </fieldset>
          )}
        </LineDialog>
      )}
    </>
  );

  return (
    <UploadGateProvider gate={uploadGate}>
    <div
      ref={rootRef}
      className={cn(frame ? 'flex min-h-0 flex-1 flex-col' : 'space-y-6', className, schema.className)}
      {...(pageCreate ? userActs : undefined)}
    >
      {frame ? (
        <div className={cn('min-h-0 flex-1 overflow-y-auto space-y-6', frame.bodyClassName)} data-testid="md-form-body">
          {body}
        </div>
      ) : (
        body
      )}

      {/* Single action bar at the bottom — suppressed when the host opts out
          (e.g. the Studio screen-preview, which must never persist).
          Pinned to the bottom edge of whatever scroll frame hosts this form —
          the dialog body, the drawer, the record page — so Save and Cancel
          stay in view at any scroll position (objectstack#34599). Sticky
          resolves against the nearest scrolling ancestor, so it is a direct
          child of this form's root and nothing between it and the host's
          scroller may set `overflow`. Sticky stops at the scroller's CONTENT
          edge: the `after:` strip paints over the host's bottom padding below
          it, so lines never scroll through that gap. Owned here, not by the
          host (ADR-0035 Decision §6: the form owns its Save).
          In a host frame of fixed height (objectstack#34819) the bar is not
          sticky: it is the flex row below the body's own scroller, outside
          the scrolled content, so nothing the body holds can lift it off the
          frame's bottom edge. */}
      {schema.showSubmit !== false && (offersSave || schema.onCancel) && (
        <div
          className={cn(
            'border-t border-border bg-background',
            frame
              ? cn('shrink-0', frame.actionsClassName)
              : 'sticky bottom-0 z-10 pt-4 pb-3 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-6 after:bg-background',
          )}
          data-testid="md-form-actions"
        >
          {/* Why Save is unavailable — above the row so it reads before the
              dead control (objectui#10166). */}
          <UploadInFlightNotice gate={uploadGate} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <FormErrorCount count={errorCount} className="me-2" />
            <SaveConfirming step={saveStep} />
            {schema.onCancel && (
              <Button
                type="button"
                variant="outline"
                onClick={schema.onCancel}
                disabled={saving}
                className="min-h-[44px] sm:min-h-0"
                data-testid="md-form-cancel"
              >
                {cancelText}
              </Button>
            )}
            {saveStep?.is === 'stored' && (isEdit || storedHeader) ? (
              <Button type="button" onClick={openStored} className="min-h-[44px] sm:min-h-0" data-testid="md-form-open-saved">
                {t('form.saveOutcome.openSaved')}
              </Button>
            ) : offersSave && (
              <Button
                type="button"
                onClick={handleSave}
                disabled={saving || (readsChildren && !resolvedEntries) || uploadGate.uploading}
                className="min-h-[44px] sm:min-h-0"
                data-testid="md-form-submit"
              >
                {uploadGate.uploading
                  ? uploadGate.busyLabel
                  : saving
                    ? t('detail.saving')
                    : saveStep?.is === 'unconfirmed' && saveStep.canAskAgain ? t('form.saveOutcome.checkAgain') : submitText}
              </Button>
            )}
          </div>
        </div>
      )}
      {conflictDialog}
    </div>
    </UploadGateProvider>
  );
};
