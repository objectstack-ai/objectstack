/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Saving a block pasted into the list, or a range cleared (objectstack#45404):
 * the select-first table's `saveRange`.
 *
 * - A move of a state-machine field is asked about once for the whole write;
 *   no cancels all of it, the other columns included.
 * - Every record goes with its own changes and the version the reader saw, so a
 *   record someone else changed meanwhile is left alone and said so.
 * - One record's refusal never stops the others. The reader gets one message:
 *   how much changed, what did not and why, with Undo for the whole write.
 */

import React from 'react';
import type { DataSource, RecordUpdate, RecordUpdateOutcome } from '@object-ui/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  type GridRangeRefusal,
  type GridRangeWrite,
} from '@object-ui/components';
import { captureUpdateUndoData, declaredUserMessage } from '@object-ui/core';
import { notifyDataChanged } from '@object-ui/react';
import { collectRequiredWhenPromptFields, requiredWhenPromptAsksOn, requiredWhenPromptReads } from '@object-ui/fields';
import { useGridRangeNamespace } from '@object-ui/i18n/namespaces/grid-range';
import { useGridRangeTranslation } from './objectGridTranslations';
import type { CellUndoStack, RangeSaveUndo } from './objectGridCellUndo';
import { isStateMachineField } from './objectGridStateConfirm';
import { rowVersionOf } from './objectGridRowVersion';

/** The most reasons one message lists; the cells carry the rest. */
const REASONS_SAID = 3;

/** How long a message that gives reasons stays: several lines to read, then View or Undo to reach. */
const REASONS_SHOWN_MS = 10_000;

/** The toast a range write is told on. */
export interface RangeToast {
  success: (title: string, options?: RangeToastOptions) => unknown;
  warning: (title: string, options?: RangeToastOptions) => unknown;
}
interface RangeToastOptions {
  description?: string;
  descriptionClassName?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
  cancel?: { label: string; onClick: () => void };
}

export interface GridRangeSaveInputs {
  objectName: string | undefined;
  objectSchema: unknown;
  objectFields: Record<string, any> | null | undefined;
  dataSource: DataSource | undefined;
  toast: RangeToast;
  /** A field's name as the reader sees it. */
  labelOf: (field: string) => string;
  /** Whether a column shows a field: the record's own, or a related record's. */
  showsField: (column: string) => boolean;
  /** A state-machine field's value as the reader sees it. */
  stateLabel: (field: string, value: unknown) => string;
  /** Whether this reader may write a field from the list. */
  fillable: (name: string, def: Record<string, unknown>) => boolean;
  recordIdOf: (row: any) => string | undefined;
  /** The version to send for a record whose changes began on `readVersion`. */
  versionToSend: (id: string, readVersion: string | undefined) => string | undefined;
  /** The version this grid's own newest write of the record answered. */
  writtenVersion: (id: string) => string | undefined;
  rememberWrite: (id: string, readVersion: string | undefined, sentVersion: string | undefined, record: unknown) => void;
  /** Keep the list from reading again for this grid's own write of a record, until released. */
  holdOwnWrite: (id: string, changes: Record<string, unknown>) => () => void;
  /** Draw a written record in place. */
  drawSaved: (id: string, changes: Record<string, unknown>, row: any, shown: Record<string, unknown>, record: unknown) => void;
  /** The row the grid draws for a record now. */
  currentRowOf: (id: string) => any;
  undoStack: CellUndoStack;
}

interface StateMove {
  /** The state fields the write changes, as the reader sees them. */
  fields: string;
  /** The one value they all take, when it is one field and one value. */
  to: string | null;
  count: number;
}

/** The lines under a message's title, each on its own line. */
const saidLines = (lines: readonly string[]): RangeToastOptions =>
  (lines.length > 0 ? { description: lines.join('\n'), descriptionClassName: 'whitespace-pre-line', duration: REASONS_SHOWN_MS } : {});

/** Update records one by one, for a data source that takes no batch. */
async function updateOneByOne(dataSource: DataSource, resource: string, records: RecordUpdate[]): Promise<RecordUpdateOutcome[]> {
  const outcomes: RecordUpdateOutcome[] = [];
  for (const { id, data, ifMatch } of records) {
    try {
      outcomes.push({ id, ok: true, record: await dataSource.update(resource, id, data, ifMatch ? { ifMatch } : undefined) });
    } catch (error) {
      const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
      const userMessage = declaredUserMessage(error);
      outcomes.push({
        id,
        ok: false,
        ...(typeof code === 'string' ? { code } : {}),
        error: typeof message === 'string' ? message : '',
        ...(userMessage === null ? {} : { userMessage }),
        // A lost connection says nothing of what was written before it broke.
        written: error instanceof TypeError ? 'unknown' : 'no',
      });
    }
  }
  return outcomes;
}

/** Fetches the `grid-range` words in the page's language, and draws nothing. */
export function GridRangeStrings(): null {
  useGridRangeNamespace();
  return null;
}

/**
 * The range write a grid hands its table, and the question it renders once.
 * `bind` gives it what this render holds; the grid calls it where its helpers
 * are in scope, which is after the renders that return early.
 */
export function useGridRangeSave(): {
  bind: (inputs: GridRangeSaveInputs) => void;
  /** `objectName` is the object the write was made on: the grid may show another by its turn. */
  saveRange: (write: GridRangeWrite, objectName: string | undefined) => Promise<GridRangeRefusal[] | null>;
  undoRange: (entry: RangeSaveUndo) => Promise<void>;
  renderDialog: () => React.ReactNode;
} {
  const { t } = useGridRangeTranslation();
  const latest = React.useRef<GridRangeSaveInputs>(null!);
  const bind = (inputs: GridRangeSaveInputs) => { latest.current = inputs; };

  const [move, setMove] = React.useState<StateMove | null>(null);
  const answerRef = React.useRef<((confirmed: boolean) => void) | null>(null);
  const answer = (confirmed: boolean) => {
    const resolve = answerRef.current;
    answerRef.current = null;
    setMove(null);
    resolve?.(confirmed);
  };
  // Leaving the grid answers an open question no: nothing was written yet. One
  // still to be asked then has nobody to answer it, and is a no said aloud.
  const goneRef = React.useRef(false);
  React.useEffect(() => {
    goneRef.current = false;
    return () => { goneRef.current = true; answerRef.current?.(false); answerRef.current = null; };
  }, []);
  // One question at a time: the next waits for the answer.
  const askedRef = React.useRef<Promise<boolean>>(Promise.resolve(false));
  const askMove = (asked: StateMove): Promise<boolean> => {
    askedRef.current = askedRef.current.then(() => {
      if (goneRef.current) {
        latest.current.toast.warning(t('grid.range.nothing'));
        return false;
      }
      return new Promise<boolean>((resolve) => {
        answerRef.current = resolve;
        setMove(asked);
      });
    });
    return askedRef.current;
  };
  // A write waits for the one before it on the same records, an Undo included:
  // it reads the values and the versions that one left.
  const turnsRef = React.useRef<Map<string, Promise<unknown>>>(new Map());
  const inTurn = async <T,>(ids: readonly string[], write: () => Promise<T>): Promise<T> => {
    const turns = turnsRef.current;
    const earlier = ids.flatMap((id) => turns.get(id) ?? []);
    const turn = earlier.length > 0 ? Promise.allSettled(earlier).then(write) : write();
    for (const id of ids) turns.set(id, turn);
    try {
      return await turn;
    } finally {
      for (const id of ids) if (turns.get(id) === turn) turns.delete(id);
    }
  };

  const send = async (records: RecordUpdate[]): Promise<RecordUpdateOutcome[]> => {
    const { dataSource, objectName } = latest.current;
    try {
      return typeof dataSource!.updateRecords === 'function'
        ? await dataSource!.updateRecords(objectName!, records)
        : await updateOneByOne(dataSource!, objectName!, records);
    } catch (error) {
      const message = (error as { message?: unknown } | null)?.message;
      return records.map(({ id }) => ({ id, ok: false, error: typeof message === 'string' ? message : '', written: 'unknown' }));
    }
  };
  const isConflict = (outcome: RecordUpdateOutcome): boolean => !outcome.ok && outcome.code === 'CONCURRENT_UPDATE';
  const reasonOf = (outcome: Extract<RecordUpdateOutcome, { ok: false }>): string => {
    if (isConflict(outcome)) return t('grid.range.changedMeanwhile');
    if (outcome.written === 'unknown') return t('grid.range.notKnown');
    return outcome.userMessage || outcome.error || t('table.saveFailed');
  };
  /** Write `records`, drawing what lands; the list reads the records someone else changed. */
  const writeRecords = async (
    records: Array<{ id: string; row: any; changes: Record<string, unknown>; shown: Record<string, unknown>; readVersion: string | undefined; ifMatch: string | undefined }>,
  ): Promise<RecordUpdateOutcome[]> => {
    const releases = records.map(({ id, changes }) => latest.current.holdOwnWrite(id, changes));
    let outcomes: RecordUpdateOutcome[];
    try {
      outcomes = await send(records.map(({ id, changes, ifMatch }) => ({ id, data: changes, ...(ifMatch ? { ifMatch } : {}) })));
      outcomes.forEach((outcome, at) => {
        if (!outcome.ok) return;
        const { id, row, changes, shown, readVersion, ifMatch } = records[at];
        latest.current.rememberWrite(id, readVersion, ifMatch, outcome.record);
        const written = (values: Record<string, unknown>) =>
          Object.fromEntries(Object.entries(values).filter(([field]) => !outcome.dropped?.includes(field)));
        latest.current.drawSaved(id, written(changes), row, written(shown), outcome.record);
      });
    } finally {
      for (const release of releases) release();
    }
    const { objectName } = latest.current;
    if (outcomes.some(isConflict)) notifyDataChanged({ objectName: objectName! });
    return outcomes;
  };

  /** Each reason once, with how many cells or records it is about, the most frequent first. */
  const reasonLines = (reasons: readonly string[], line: string): string[] => {
    const counts = new Map<string, number>();
    for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    const lines = Array.from(counts).sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => t(line, { reason: reason.replace(/[.。]$/, ''), count }));
    return lines.length > REASONS_SAID ? [...lines.slice(0, REASONS_SAID), t('grid.range.moreReasons')] : lines;
  };

  const undoRange = async (entry: RangeSaveUndo): Promise<void> => {
    const { dataSource, objectName, undoStack } = latest.current;
    if (!dataSource || !objectName || !undoStack.take(entry)) return;
    await inTurn(entry.rows.map(({ id }) => id), () => writeUndo(entry));
  };
  const writeUndo = async (entry: RangeSaveUndo): Promise<void> => {
    const { objectName, toast } = latest.current;
    // The grid may have been pointed at another object since, or while the Undo waited.
    if (entry.objectName !== objectName) {
      toast.warning(t('grid.range.nothing'));
      return;
    }
    const records = entry.rows.map(({ id, version, restore, shown, row }) => ({
      id, changes: restore, shown, row: latest.current.currentRowOf(id) ?? row, readVersion: version,
      ifMatch: latest.current.writtenVersion(id) ?? version,
    }));
    // A record written without one of its fields, which the server kept, is not undone.
    const left = (await writeRecords(records)).flatMap((outcome) => (
      outcome.ok ? (outcome.dropped?.length ? [t('grid.range.keptByServer')] : []) : [reasonOf(outcome)]));
    if (left.length === 0) {
      toast.success(t('actions.undone'));
      return;
    }
    toast.warning(
      t('grid.range.undoneSome', { count: records.length - left.length, left: left.length }),
      saidLines(reasonLines(left, 'grid.range.reasonRecords')),
    );
  };

  /** The cells a follow-up field keeps from being written: that field has to be filled first. */
  const lackingFollowUps = (row: any, changes: Record<string, unknown>): { fields: string; columns: string[] } | null => {
    const { objectFields, fillable, labelOf } = latest.current;
    if (!objectFields || !requiredWhenPromptAsksOn(objectFields, Object.keys(changes), { fillable })) return null;
    // A row the list read in part is judged by the server, which has it whole.
    if (requiredWhenPromptReads(objectFields, { fillable }).some((key) => !(key in changes) && !(key in row))) return null;
    const lacking = collectRequiredWhenPromptFields(objectFields, row, changes, { fillable });
    if (lacking.length === 0) return null;
    return {
      fields: lacking.map(({ name }) => labelOf(name)).join(t('validation.formInvalidJoiner')),
      columns: Object.keys(changes).filter((column) => requiredWhenPromptAsksOn(objectFields, [column], { fillable })),
    };
  };

  const saveRange = (write: GridRangeWrite, madeOn: string | undefined): Promise<GridRangeRefusal[] | null> => inTurn(
    write.rows.flatMap(({ row }) => latest.current.recordIdOf(row) ?? []).map(String), async () => {
      const { objectName, toast } = latest.current;
      if (madeOn === objectName) return writeRange(write);
      toast.warning(t('grid.range.nothing'));
      return null;
    },
  );
  const writeRange = async (write: GridRangeWrite): Promise<GridRangeRefusal[] | null> => {
    const { objectName, objectSchema, objectFields, recordIdOf, currentRowOf, versionToSend, undoStack, labelOf, showsField, stateLabel, toast } = latest.current;
    const refused: GridRangeRefusal[] = [];
    const rows = write.rows.flatMap(({ row: gathered, startedOn, changes }) => {
      const id = recordIdOf(gathered);
      // The record as it stands now: its cell's own save may have ended since.
      const row = (id === undefined ? undefined : currentRowOf(String(id))) ?? gathered;
      const lacking = lackingFollowUps(row, changes);
      const kept = { ...changes };
      for (const columnKey of lacking?.columns ?? []) {
        delete kept[columnKey];
        refused.push({ row, columnKey, reason: t('grid.range.needsFields', { fields: lacking!.fields }) });
      }
      return id === undefined || Object.keys(kept).length === 0 ? [] : [{ id: String(id), row, startedOn, changes: kept }];
    });

    const moves = rows.flatMap(({ changes }) => Object.entries(changes).filter(([field]) => isStateMachineField(objectSchema, field)));
    if (moves.length > 0) {
      const fields = Array.from(new Set(moves.map(([field]) => field)));
      const values = new Set(moves.map(([, value]) => String(value ?? '')));
      const confirmed = await askMove({
        fields: fields.map(labelOf).join(t('validation.formInvalidJoiner')),
        to: fields.length === 1 && values.size === 1 ? stateLabel(fields[0], moves[0][1]) : null,
        count: rows.filter(({ changes }) => fields.some((field) => field in changes)).length,
      });
      if (!confirmed) return null;
    }

    const records = rows.map(({ id, row, startedOn, changes }) => ({
      id, row, changes, shown: changes, readVersion: rowVersionOf(startedOn), ifMatch: versionToSend(id, rowVersionOf(startedOn)),
    }));
    const outcomes = records.length > 0 ? await writeRecords(records) : [];

    const undo: RangeSaveUndo['rows'] = [];
    let changed = 0;
    outcomes.forEach((outcome, at) => {
      const { id, row, changes } = records[at];
      const left = outcome.ok ? outcome.dropped ?? [] : Object.keys(changes);
      const reason = outcome.ok ? t('grid.range.keptByServer') : reasonOf(outcome);
      refused.push(...left.map((columnKey) => ({ row, columnKey, reason })));
      const written = Object.keys(changes).filter((field) => !left.includes(field));
      if (written.length === 0) return;
      changed += 1;
      const restore = captureUpdateUndoData(written, row, objectFields as never);
      if (!restore) return;
      undo.push({
        id, row, restore,
        version: outcome.ok ? rowVersionOf(outcome.record) : undefined,
        shown: Object.fromEntries(written.map((field) => [field, row[field]])),
      });
    });

    const left = [...write.skipped, ...refused];
    const lines = reasonLines(left.map(({ reason }) => reason), 'grid.range.reasonCells');
    // A column that is no field (the row's own buttons) is nothing the reader pasted into.
    const readOnly = write.readOnlyColumns.filter(showsField);
    if (readOnly.length > 0) lines.push(t('grid.range.readOnlyColumns', { fields: readOnly.map(labelOf).join(t('validation.formInvalidJoiner')) }));
    if (write.rowsOutside > 0 || write.columnsOutside > 0) {
      lines.push(t('grid.range.outside', { rows: write.rowsOutside, columns: write.columnsOutside }));
    }
    const title = changed === 0 ? t('grid.range.nothing')
      : left.length > 0 ? t('grid.range.changedSome', { count: changed, left: left.length })
        : t('grid.range.changed', { count: changed });
    const options: RangeToastOptions = saidLines(lines);
    if (undo.length > 0 && objectName) {
      const entry: RangeSaveUndo = { objectName, rows: undo };
      undoStack.push(entry);
      options.action = { label: t('actions.undo'), onClick: () => { void undoRange(entry); } };
    }
    if (left.length > 0) options.cancel = { label: t('grid.range.view'), onClick: () => write.reveal(left[0].row, left[0].columnKey) };
    if (lines.length > 0 || changed === 0) toast.warning(title, options);
    else toast.success(title, options);
    return refused;
  };

  const renderDialog = (): React.ReactNode => (
    <>
      <GridRangeStrings />
      <AlertDialog open={move !== null} onOpenChange={(open) => { if (!open) answer(false); }}>
        <AlertDialogContent onCloseAutoFocus={(e) => e.preventDefault()}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('grid.range.stateTitle', { fields: move?.fields ?? '', count: move?.count ?? 0 })}</AlertDialogTitle>
            <AlertDialogDescription>
              {move?.to != null
                ? t('grid.range.stateTo', { fields: move.fields, to: move.to })
                : t('grid.range.stateEach', { fields: move?.fields ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('grid.stateChange.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => answer(true)}>{t('grid.stateChange.confirm')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return { bind, saveRange, undoRange, renderDialog };
}
