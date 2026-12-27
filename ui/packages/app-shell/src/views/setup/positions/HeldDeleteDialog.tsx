// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's delete of a position or a permission set, and its second step while
 * people still hold it: 「移除这 N 条分配并删除」.
 *
 * The first confirm sends the delete alone. The server refuses it
 * (`409 RESOURCE_CONFLICT`) while assignments still carry the name, after every
 * other door passed, so a delete refused for another reason removes nobody. The
 * dialog then stays open, says the server's reason, and offers to remove the
 * assignments this caller can read and delete again. It offers that only where
 * the assignments are what holds the item: while something else does too
 * (`heldOtherwise`), the second delete would be refused after people had lost
 * it, so the server's reason stands alone. So it does for a caller whose grant
 * on the assignment object admits no delete (`relatedRowDelete`, the row the
 * Members tab's own Remove asks).
 *
 * A platform operator also reads the assignments of organizations their writes
 * do not reach (objectstack#43763). One such row keeps the item whatever else
 * is removed, so the dialog then offers no removal: it says how many there are
 * and who can remove them, before anybody has lost anything. ⛔ It counts only
 * rows this caller read. One they cannot read is not hinted at beyond the
 * server's own reason.
 *
 * Every removal is the caller's own data write, one row at a time, so the
 * server decides each. What the caller may not remove, or cannot read, still
 * holds the name: the definition is kept, and the dialog says how many went
 * and why the rest stay.
 */

import * as React from 'react';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { useAdapter, useMetadata } from '@object-ui/react';
import { errorCodeIs } from '@object-ui/types';
import { ConfirmWriteDialog } from './ConfirmWriteDialog.js';
import { refusalSentence } from './positionWrites.js';
import { usePositionsCopy } from './positionsCopy.js';
import { isRowAlreadyGone } from './members/membersModel.js';
import { useWritableOrganizations } from '../permission-sets/organizationScope.js';

/** The slice of a `DataSource` the removals use. */
export interface HeldRowSource {
  find(resource: string, params?: Record<string, unknown>): Promise<unknown>;
  delete(resource: string, id: string): Promise<unknown>;
}

/** One assignment, and the organization it is in (`null`: it names none, so nothing is said of it). */
export interface HeldRow {
  id: string;
  organizationId: string | null;
}

/** The assignments of the item this caller can read, a page of them. */
export interface HeldRows {
  rows: readonly HeldRow[];
  /** The server holds more than were read. */
  truncated: boolean;
}

/** What the delete itself answered. */
export type HeldDeleteOutcome =
  | { kind: 'done' }
  | { kind: 'refused'; error: unknown }
  /** Stopped before the server was asked, in words. */
  | { kind: 'said'; sentence: string };

/** Did the delete door refuse because the name is still held? The one conflict it answers for an item named with its package. */
export function isHeldRefusal(error: unknown): boolean {
  return (error as { status?: unknown } | null)?.status === 409 && errorCodeIs(error, 'RESOURCE_CONFLICT');
}

/** Reads a page of the assignments; `where` narrows it further. */
export type ReadHeldRows = (source: HeldRowSource, where?: Record<string, unknown>) => Promise<HeldRows>;

/**
 * The assignments outside the organizations this caller's writes reach, as many
 * as they can read. A first page that is not the whole answer may hold none of
 * them, so they are then asked for by name.
 */
export async function countOutside(
  source: HeldRowSource,
  read: ReadHeldRows,
  page: HeldRows,
  writable: readonly string[] | null,
): Promise<{ count: number; more: boolean }> {
  if (!writable) return { count: 0, more: false };
  const outside = (rows: readonly HeldRow[]) => rows.filter((r) => r.organizationId !== null && !writable.includes(r.organizationId)).length;
  if (!page.truncated) return { count: outside(page.rows), more: false };
  const others = await read(source, { organization_id: { $nin: [...writable] } });
  return { count: outside(others.rows), more: others.truncated };
}

/** Remove the rows, page by page, until none is left that this caller can remove. */
export async function removeHeldRows(
  source: HeldRowSource,
  object: string,
  read: ReadHeldRows,
): Promise<{ removed: number; refused: number; error: unknown }> {
  /** Rows not to try again: refused, or gone already. */
  const settled = new Set<string>();
  let removed = 0;
  let refused = 0;
  let error: unknown = null;
  for (;;) {
    const page = await read(source);
    const next = page.rows.map((r) => r.id).filter((id) => !settled.has(id));
    for (const id of next) {
      try {
        await source.delete(object, id);
        removed += 1;
      } catch (failure) {
        settled.add(id);
        if (isRowAlreadyGone(failure)) continue;
        refused += 1;
        error ??= failure;
      }
    }
    if (!page.truncated || next.length === 0) break;
  }
  return { removed, refused, error };
}

/** Two sentences, the second only when there is one: no space after a Chinese full stop. */
const joined = (first: string, second: string) => (second ? `${first}${first.endsWith('。') ? '' : ' '}${second}` : first);

export interface HeldDeleteDialogProps {
  testId: string;
  title: string;
  body: string;
  confirm: string;
  /** The object that stores the assignments. */
  object: string;
  readRows: ReadHeldRows;
  /** Does something the removal would not clear hold the item too? Then no removal is offered. */
  heldOtherwise: (source: HeldRowSource) => Promise<boolean>;
  runDelete: () => Promise<HeldDeleteOutcome>;
  onDone: () => Promise<void>;
  onClose: () => void;
}

export function HeldDeleteDialog({ testId, title, body, confirm, object, readRows, heldOtherwise, runDelete, onDone, onClose }: HeldDeleteDialogProps) {
  const { c } = usePositionsCopy();
  const source = useAdapter() as unknown as HeldRowSource | null;
  const { objects } = useMetadata();
  const perms = usePermissions();
  const canRemove = !!source && resolveAffordance('relatedRowDelete', {
    objectSchema: ((objects ?? []).find((o) => (o as { name?: unknown } | null)?.name === object) ?? null) as SchemaLike | null,
    objectName: object,
    perms,
  }).allowed;
  const writable = useWritableOrganizations();
  const [held, setHeld] = React.useState<HeldRows | null>(null);

  /**
   * The rows to offer, or none when removing them would not free the item or
   * they cannot be read: the server's reason stands alone then. `elsewhere` is
   * the sentence on the rows out of this caller's reach, when there are any.
   */
  const readHeld = async (): Promise<{ offer: HeldRows | null; elsewhere: string }> => {
    const nothing = { offer: null, elsewhere: '' };
    if (!source) return nothing;
    try {
      const page = await readRows(source);
      const outside = await countOutside(source, readRows, page, writable);
      if (outside.count > 0) {
        return { offer: null, elsewhere: c('delete.heldElsewhere', { count: outside.count, more: outside.more ? '+' : '' }) };
      }
      if (!canRemove || page.rows.length === 0 || (await heldOtherwise(source))) return nothing;
      return { offer: page, elsewhere: '' };
    } catch {
      return nothing;
    }
  };

  const deleteAlone = async (): Promise<string | null> => {
    const outcome = await runDelete();
    if (outcome.kind === 'said') return outcome.sentence;
    if (outcome.kind === 'refused') {
      const sentence = c('write.failed', { reason: refusalSentence(outcome.error) });
      if (!isHeldRefusal(outcome.error)) return sentence;
      const { offer, elsewhere } = await readHeld();
      setHeld(offer);
      return joined(sentence, elsewhere);
    }
    await onDone();
    return null;
  };

  const removeAndDelete = async (): Promise<string | null> => {
    let result: Awaited<ReturnType<typeof removeHeldRows>>;
    try {
      result = await removeHeldRows(source!, object, readRows);
    } catch (error) {
      return c('write.failed', { reason: refusalSentence(error) });
    }
    if (result.refused > 0) {
      const { offer, elsewhere } = await readHeld();
      setHeld(offer);
      return joined(c('delete.heldSomeRefused', { n: result.removed, m: result.refused, reason: refusalSentence(result.error) }), elsewhere);
    }
    const outcome = await runDelete();
    if (outcome.kind === 'done') {
      await onDone();
      return null;
    }
    setHeld(null);
    const reason = outcome.kind === 'said' ? outcome.sentence : refusalSentence(outcome.error);
    return outcome.kind === 'refused' && isHeldRefusal(outcome.error)
      ? c('delete.heldLeft', { n: result.removed, reason })
      : c('delete.heldRemovedOnly', { n: result.removed, reason });
  };

  const n = held ? `${held.rows.length}${held.truncated ? '+' : ''}` : '';
  return (
    <ConfirmWriteDialog
      testId={testId}
      title={title}
      body={held ? c('delete.heldBody', { n }) : body}
      confirm={held ? c('delete.heldConfirm', { n }) : confirm}
      onClose={onClose}
      onConfirm={held ? removeAndDelete : deleteAlone}
    />
  );
}
