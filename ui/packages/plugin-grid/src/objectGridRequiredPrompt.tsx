/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35956 — a list cell's change that makes other fields required
 * asks for them in place, before anything is written.
 *
 * Changing 「阶段」 to 「赢单」 when 「赢单原因」 is required on 赢单 used to be
 * written alone, refused by the engine, and left the reader with a red cell and
 * often no place to type the reason (a column the view does not draw). Now the
 * select-first grid's `confirmCommit` asks first: when the new value makes
 * fields required that are still empty (`collectRequiredWhenPromptFields`, the
 * one pre-evaluation the kanban drop and the record page use), the shared
 * `RequiredFieldsDialog` opens. Save writes the cell's value and the typed
 * values in ONE update through the grid's own row save (`save`, the same
 * guarded write a cell commit makes, so the row redraws in place and the save
 * toast offers Undo); a refusal stays in the dialog. Cancel writes nothing and
 * the cell shows what it showed before.
 *
 * Either way the table is told "no" (`confirmCommit` resolves `false`): the
 * write, when there is one, was the grid's, not the table's.
 *
 * ## Judged on what the record holds, not on what the list fetched
 *
 * A list row is a PROJECTION: the grid asks the server for the columns it
 * draws. A `requiredWhen` field that is not a column, or an operand its
 * predicate reads, is simply absent from the row, and an absent key reads as
 * empty. Judged on the row alone, a stored 「赢单原因」 would be asked for again
 * and overwritten by what the reader types (L1 7057894230 M1). So when the
 * row lacks a key the judgment reads (`requiredWhenPromptReads`), the record's
 * missing keys are read first (`read`, one `findOne` with `$select` those
 * keys), and the change is judged on the row with them filled in. A read that
 * fails asks nothing: the write goes ahead and the server judges it, as before
 * this card.
 *
 * The read is made only when the edited column can open the dialog at all
 * (`requiredWhenPromptAsksOn`): a column that no askable field's `requiredWhen`
 * reads leaves every verdict where it was, so its commit reads nothing.
 *
 * ## More than one change at a time (objectstack#44659)
 *
 * The list stays usable during that read, so other changes can be committed
 * before it answers. One dialog shows at a time: a change whose turn comes
 * later is judged again then, on what the record holds by then. A newer change
 * of the same cell replaces the one still being read. Once the grid is gone
 * nobody can fill anything in: the change is written and the server judges it.
 */

import React from 'react';
import { fieldStaticallyReadOnlyByHand, getRecordDisplayName, resolveFieldAffordance, withObjectUnitCode } from '@object-ui/core';
import {
  collectRequiredWhenPromptFields,
  requiredWhenPromptReads,
  requiredWhenPromptAsksOn,
  hasFieldEditWidget,
  RequiredFieldsDialog,
  type RequiredFieldsDialogField,
  type RequiredFieldsDialogChange,
  type RequiredWhenPromptField,
} from '@object-ui/fields';
import { stateLabelOf } from './objectGridStateConfirm';

type FieldDefs = Record<string, any> | undefined;

export interface CellRequiredPromptInputs {
  objectName: string | undefined;
  objectSchema: unknown;
  objectFields: FieldDefs;
  perms: Parameters<typeof resolveFieldAffordance>[1];
  /** The grid's field label (the column header when it draws one). */
  labelOf: (field: string) => string;
  /** The grid's option localisation. */
  translateOptions: (objectName: string, field: string, options: any[]) => any[];
  /** The grid's option label for one stored code. */
  optionLabel: (field: string, code: string, fallback: string) => string;
  /** The grid's word for no value. */
  emptyText: string;
  /** The grid's row save: one update of `changes` over `row`, guarded by the version of `startedOn`. */
  save: (row: any, changes: Record<string, unknown>, startedOn: any) => Promise<void>;
  /**
   * Reads `keys` of the record `row` stands for (the keys the row lacks).
   * Absent: the row is judged as it is (a host whose rows are whole records).
   */
  read?: (row: any, keys: string[]) => Promise<Record<string, unknown> | null | undefined>;
}

interface PendingPrompt {
  /** The grid's row, as the table handed it (what the save is keyed on). */
  row: any;
  /** The row the edit began on (objectstack#44385). */
  startedOn: any;
  /** The record the change is judged on: the row with the keys it lacked read in. */
  record: any;
  columnKey: string;
  value: unknown;
  fields: RequiredWhenPromptField[];
  /** Tells one dialog from the next, so none opens with another's typing. */
  turn: number;
  resolve: (written: boolean) => void;
}

/**
 * The ask `confirmCommit` makes, and the dialog the grid renders once.
 * `renderDialog` is called from the grid's JSX, after every helper `inputs`
 * reads is in scope (the labels read the grid's columns).
 */
export function useCellRequiredPrompt(inputs: CellRequiredPromptInputs): {
  /**
   * `otherwise` is the grid's next question (the state-machine confirm), asked
   * when this one has nothing to ask; `null` from it means "write".
   */
  ask: (
    row: any,
    columnKey: string,
    value: unknown,
    otherwise: () => Promise<boolean> | null,
    startedOn?: any,
  ) => Promise<boolean> | null;
  renderDialog: () => React.ReactNode;
} {
  const [pending, setPending] = React.useState<PendingPrompt | null>(null);
  const pendingRef = React.useRef<PendingPrompt | null>(null);
  const { objectName, objectSchema, objectFields, perms } = inputs;

  // A field this reader may write from the list: the field grant the cell
  // editors ask (`listInlineEdit`).
  const fillable = (name: string, def: Record<string, unknown>): boolean =>
    !fieldStaticallyReadOnlyByHand(def)
    && (!objectName || resolveFieldAffordance('listInlineEdit', perms, objectName, name));

  const label = (f: RequiredWhenPromptField): RequiredFieldsDialogField => {
    const options = f.def.options;
    const localized = objectName && Array.isArray(options)
      ? inputs.translateOptions(objectName, f.name, options)
      : options;
    const def = withObjectUnitCode({ ...f.def, ...(localized ? { options: localized } : {}) }, f.name, objectFields);
    return { ...f, def, label: inputs.labelOf(f.name) };
  };

  const settle = (written: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(written);
  };

  // Unmounting the grid answers an open ask "no", as the state confirm does.
  const goneRef = React.useRef(false);
  React.useEffect(() => {
    goneRef.current = false;
    return () => { goneRef.current = true; pendingRef.current?.resolve(false); pendingRef.current = null; };
  }, []);

  // The changes still being asked about, the newest of each cell only.
  const asksRef = React.useRef(new Set<{ record: unknown; columnKey: string }>());
  // The question on screen: the next one waits for it.
  const shownRef = React.useRef<Promise<boolean> | null>(null);
  const turnRef = React.useRef(0);
  const show = (question: Promise<boolean> | null): Promise<boolean> | null => {
    if (!question) return null;
    shownRef.current = question;
    const over = () => { if (shownRef.current === question) shownRef.current = null; };
    question.then(over, over);
    return question;
  };

  const open = (row: any, startedOn: any, record: any, columnKey: string, value: unknown, fields: RequiredWhenPromptField[]) =>
    // The table writes nothing either way: the grid's own save did, or the
    // reader cancelled.
    new Promise<boolean>((resolve) => {
      const next: PendingPrompt = { row, startedOn, record, columnKey, value, fields, turn: ++turnRef.current, resolve: () => resolve(false) };
      pendingRef.current = next;
      setPending(next);
    });

  const judgeAndAsk = (
    row: any,
    columnKey: string,
    value: unknown,
    otherwise: () => Promise<boolean> | null,
    startedOn: any,
    isNewest: () => boolean,
  ): Promise<boolean> | null => {
    const judge = (record: any) =>
      collectRequiredWhenPromptFields(objectFields, record, { [columnKey]: value }, { fillable });
    const reads = requiredWhenPromptReads(objectFields, { fillable }).filter((key) => key !== columnKey);
    const lacking = reads.filter((key) => !(key in row));
    const read = inputs.read;
    if ((lacking.length === 0 || !read) && !shownRef.current) {
      const fields = judge(row);
      return show(fields.length > 0 ? open(row, startedOn, row, columnKey, value, fields) : otherwise());
    }
    // A column no askable predicate reads cannot move any verdict, so the read
    // could change nothing: the change goes on as if nothing were asked.
    if (lacking.length > 0 && !requiredWhenPromptAsksOn(objectFields, [columnKey], { fillable })) return show(otherwise());
    // The record as the change is judged on it, or `null` when it is not known:
    // then nothing is asked, the write goes ahead and the server judges it, as
    // it did before this card. Only `keys` are read: the rest of the row is
    // what the reader sees and what the write is guarded on. A key the read did
    // not answer (no value, or not readable) stays absent and reads as empty.
    const recordWith = async (keys: string[]): Promise<any> => {
      if (keys.length === 0 || !read) return row;
      try {
        const fresh = await read(row, keys);
        if (!fresh || typeof fresh !== 'object') return null;
        return { ...row, ...Object.fromEntries(keys.map((key) => [key, (fresh as Record<string, unknown>)[key]])) };
      } catch {
        return null;
      }
    };
    return (async () => {
      let keys = lacking;
      for (;;) {
        const record = await recordWith(keys);
        if (!isNewest()) return false;
        const fields = record ? judge(record) : [];
        if (goneRef.current && fields.length > 0) return true;
        if (!shownRef.current) {
          return (await show(fields.length > 0 ? open(row, startedOn, record, columnKey, value, fields) : otherwise())) ?? true;
        }
        // Its turn comes after the question on screen, whose save may have
        // written this very record: judged again then, on what it holds.
        await shownRef.current.catch(() => false);
        keys = reads;
      }
    })();
  };

  const ask = (
    row: any,
    columnKey: string,
    value: unknown,
    otherwise: () => Promise<boolean> | null,
    startedOn: any = row,
  ): Promise<boolean> | null => {
    if (!row || typeof row !== 'object') return otherwise();
    const asks = asksRef.current;
    const mine = { record: row._id ?? row.id ?? row, columnKey };
    const older = Array.from(asks).find((a) => a.record === mine.record && a.columnKey === columnKey);
    if (older) asks.delete(older);
    // Back to the stored value: the older change is taken back, with nothing to ask.
    if (older && (value ?? '') === (row[columnKey] ?? '')) return null;
    asks.add(mine);
    const over = () => { asks.delete(mine); };
    const answer = judgeAndAsk(row, columnKey, value, otherwise, startedOn, () => asks.has(mine));
    if (answer) answer.then(over, over);
    else over();
    return answer;
  };

  const renderDialog = (): React.ReactNode => {
    if (!pending) return null;
    const { row, startedOn, record, columnKey, value } = pending;
    const changes: RequiredFieldsDialogChange[] = [{
      name: columnKey,
      label: inputs.labelOf(columnKey),
      value: stateLabelOf(
        objectFields?.[columnKey]?.options,
        value,
        (code, fallback) => inputs.optionLabel(columnKey, code, fallback),
        inputs.emptyText,
      ),
    }];
    const refusalField = (name: string): RequiredFieldsDialogField | null => {
      const def = objectFields?.[name];
      if (!def || typeof def !== 'object' || name === columnKey) return null;
      // A field a refusal names joins the dialog when it could have been asked
      // for: it has an edit widget and this reader may write it.
      if (!hasFieldEditWidget(def.type) || !fillable(name, def)) return null;
      // The record the change would leave, the merge the collector judges its
      // rows on, so the row's options read the change (objectstack#37270).
      return label({ name, def: { name, ...def }, record: { ...record, [columnKey]: value } });
    };
    return (
      <RequiredFieldsDialog
        key={pending.turn}
        open
        fields={pending.fields.map(label)}
        recordName={getRecordDisplayName(objectSchema, record)}
        changes={changes}
        moreFields={(values) => collectRequiredWhenPromptFields(
          objectFields,
          record,
          { [columnKey]: value, ...values },
          { exclude: [columnKey], fillable },
        ).map(label)}
        refusalField={refusalField}
        labelOf={(name) => (objectFields?.[name] ? inputs.labelOf(name) : undefined)}
        onCancel={() => settle(false)}
        onSubmit={async (values) => {
          await inputs.save(row, { [columnKey]: value, ...values }, startedOn);
          settle(true);
        }}
      />
    );
  };
  return { ask, renderDialog };
}
