/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the record-write tool card reads from a write result.
 */
import { FILE_REFERENCE_TYPES, isFileIdToken } from '@objectstack/spec/browser-safe';
import type { RecordWriteField } from '../mapMessages';
import type { ToolDecisionState } from './types';

/**
 * What a record-write card says about the person's decision, read from the
 * host's decision for the tool call and nothing else. The card body and its
 * header badge both read this one answer, so the badge can never still say
 * "Awaiting approval" while the body says the record was written. Absent
 * while no decision is made: the badge then follows the tool part's state.
 *
 * - `submitting`: the approve or reject is in flight.
 * - `written`: the write was confirmed and done.
 * - `cancelled`: the person rejected it (Cancel, or Open the full form).
 * - `held`: a policy holds the confirmed write for another approver.
 * - `expired`: the pending action lapsed before the decision reached it.
 * - `error`: the decision failed; the body shows the server's reason.
 */
export type RecordWriteOutcome = 'submitting' | 'written' | 'cancelled' | 'held' | 'expired' | 'error';

export function recordWriteOutcomeOf(decision: ToolDecisionState | undefined): RecordWriteOutcome | undefined {
  if (!decision) return undefined;
  switch (decision.state) {
    case 'error':
      return 'error';
    case 'held':
      return 'held';
    case 'expired':
      return 'expired';
    case 'pending':
      return 'submitting';
    case 'success':
      return decision.decision === 'rejected' ? 'cancelled' : 'written';
  }
}

/** A record-write card value as a person reads it: nothing, a list, or the value itself. */
export function formatRecordWriteValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.map((v) => formatRecordWriteValue(v)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * Is this card field a file or image field? Read from the field TYPE the
 * card carries (the object field's own type), never from the value's shape:
 * the proposed value of a file field is a bare `sys_file` id, which reads like
 * any other string, and the stored value is a read-form object.
 */
export function isRecordWriteFileField(field: Pick<RecordWriteField, 'type'>): boolean {
  return FILE_REFERENCE_TYPES.has(field.type);
}

/**
 * One file on a record-write card. `name` is absent when nothing the card
 * carries names the file (a bare id with no read-form twin, or a read the
 * server refused); the card then draws a neutral label, never the raw id.
 * `state` says what the write does to it: an update keeps a file present on
 * both sides, adds one only the proposal holds, and removes one only the
 * stored value holds. Every file on a create is `added`.
 */
export interface RecordWriteFile {
  id?: string;
  name?: string;
  state: 'kept' | 'added' | 'removed';
}

/** A file field's two sides, in the one display form both use. */
export interface RecordWriteFileChange {
  /** The stored files an update replaces; absent on a create. */
  current?: RecordWriteFile[];
  value: RecordWriteFile[];
}

/**
 * The files of one value, in order. A file value is the stored form (the bare
 * `sys_file` id), the read form (`{ id?, url, name?, … }`, or
 * `{ id, metadataRefused: true }` for a reader refused the file), or a list
 * of either on a multi-file field. A string that is not an id token is a
 * legacy value (a URL) and reads as its own name.
 */
function filesOf(value: unknown): Array<{ id?: string; name?: string }> {
  if (value === null || value === undefined || value === '') return [];
  if (Array.isArray(value)) return value.flatMap((v) => filesOf(v));
  if (typeof value === 'string') return isFileIdToken(value) ? [{ id: value }] : [{ name: value }];
  if (typeof value !== 'object') return [];
  const o = value as Record<string, unknown>;
  const id = typeof o.id === 'string' && o.id ? o.id : undefined;
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : undefined;
  return id || name ? [{ ...(id ? { id } : {}), ...(name ? { name } : {}) }] : [];
}

/** What tells two sides' files apart: the id, else (a legacy value) the name. */
function fileKey(file: { id?: string; name?: string }): string | undefined {
  return file.id !== undefined ? `id:${file.id}` : file.name !== undefined ? `name:${file.name}` : undefined;
}

/**
 * A file or image field's change as the card draws it, or `undefined` for any
 * other field (which keeps {@link formatRecordWriteValue}). A bare id in the
 * proposal takes its name from the same id in the stored read-form value;
 * no other lookup is made, so a file new to the record stays unnamed.
 */
export function recordWriteFileChange(field: RecordWriteField): RecordWriteFileChange | undefined {
  if (!isRecordWriteFileField(field)) return undefined;
  const isUpdate = 'current' in field;
  const current = isUpdate ? filesOf(field.current) : [];
  const proposed = filesOf(field.value);
  const names = new Map<string, string>();
  for (const f of [...current, ...proposed]) if (f.id && f.name && !names.has(f.id)) names.set(f.id, f.name);
  const named = (f: { id?: string; name?: string }) => {
    const name = f.name ?? (f.id ? names.get(f.id) : undefined);
    return { ...(f.id ? { id: f.id } : {}), ...(name ? { name } : {}) };
  };
  const currentKeys = new Set(current.map(fileKey));
  const proposedKeys = new Set(proposed.map(fileKey));
  const value = proposed.map((f): RecordWriteFile => ({
    ...named(f),
    state: isUpdate && currentKeys.has(fileKey(f)) ? 'kept' : 'added',
  }));
  if (!isUpdate) return { value };
  return {
    current: current.map((f): RecordWriteFile => ({
      ...named(f),
      state: proposedKeys.has(fileKey(f)) ? 'kept' : 'removed',
    })),
    value,
  };
}

/**
 * The card's text for one file: its name, else the neutral label the host
 * gives. The raw id is never the text a person reads.
 */
export function formatRecordWriteFile(file: RecordWriteFile, unnamedLabel: string): string {
  return file.name ?? unnamedLabel;
}

/**
 * The record a confirmed write answered with — `{ status:'written', objectName,
 * recordId, label? }` from the dispatcher — so the card can link to it.
 */
export function writtenRecordOf(
  result: unknown,
): { objectName: string; recordId: string; label?: string } | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const r = result as Record<string, unknown>;
  if (r.status !== 'written') return undefined;
  const objectName = typeof r.objectName === 'string' ? r.objectName : '';
  const recordId = typeof r.recordId === 'string' ? r.recordId : '';
  if (!objectName || !recordId) return undefined;
  return { objectName, recordId, ...(typeof r.label === 'string' && r.label ? { label: r.label } : {}) };
}
