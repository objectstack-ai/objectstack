/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46763 — a reader the record is open to only because a pending
 * approval step waits on them reads it and decides, and nothing else: the
 * server refuses their every other write on it. The page payload says so
 * (`readBasis`, `RecordPageReadBasisSchema` in `@objectstack/spec`), and
 * the page draws none of the controls that would end in that refusal.
 *
 * ⛔ Hides, never grants: each control keeps the gates it had. ⛔ Never read off
 * the approval request: somebody the step waits on may hold a right of their
 * own, and then loses nothing. A missing or refused answer is "not known", and
 * the page is as it was before the answer existed.
 */

import type { RecordPagePayload } from '@object-ui/types';
import type { RelatedRecordActionsValue } from '@object-ui/react';
import { isMasterDetailChild } from './recordEditState.js';

/** Whether the payload says that only a waiting approval step opens the record. */
export function readsByApprovalStepOnly(page: Pick<RecordPagePayload, 'readBasis'> | null | undefined): boolean {
  return page?.readBasis === 'approval_step';
}

/**
 * The page's related-record handlers for such a reader. Every list hanging
 * under the record offers no New and no Import, which would link a new row to
 * it, and its toolbar runs nothing on it. A detail whose rows are written by
 * the right to its master (`controlled_by_parent`) offers no Edit, no Delete
 * and no row action either. A row the reader may write by a right of their own
 * keeps its menu, and opening a row or the whole list stays everywhere.
 *
 * A list bound to a record of its own (`parentDataSource`) hangs under that one,
 * and is left as it is.
 */
export function withRecordWritesWithheld(
  bridge: RelatedRecordActionsValue,
  objects: ReadonlyArray<any> | null | undefined,
  parentObject: string | undefined,
  parentId: string | undefined,
): RelatedRecordActionsValue {
  return {
    ...bridge,
    resolve: (input) => {
      const handlers = bridge.resolve(input);
      // A list that names no relationship does not hang under the record.
      if (!input.relationshipField) return handlers;
      const under = input.pressedRecord;
      if (under && (under.objectName !== parentObject || under.recordId !== parentId)) return handlers;
      const { onCreate: _create, onImport: _import, ...listed } = handlers;
      const child = (objects ?? []).find((o) => o?.name === input.objectName);
      if (
        child?.sharingModel !== 'controlled_by_parent'
        || !isMasterDetailChild(objects, parentObject, input.objectName, input.relationshipField)
      ) return { ...listed, parentWritesWithheld: true };
      const { onEdit: _edit, onDelete: _delete, ...rest } = listed;
      return { ...rest, parentWritesWithheld: true, rowWritesWithheld: true };
    },
  };
}
