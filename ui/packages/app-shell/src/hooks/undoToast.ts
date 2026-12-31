// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Undo of an action's toast, for the two surfaces that raise one: the
 * console's action runtime and the record page.
 *
 * @module
 */
import { toast } from 'sonner';
import { globalUndoManager, type ToastHandler, type UndoableOperation } from '@object-ui/core';
import { extractWriteErrorMessage, serverFaultMessage, type useGlobalUndo } from '@object-ui/react';

type ToastUndo = NonNullable<NonNullable<Parameters<ToastHandler>[1]>['undo']>;
type ToastId = string | number;

/**
 * Raises a toast with the Undo button `undo` asks for, or with none. The button
 * undoes the operation the toast is about, whatever is on top of the shared
 * stack, and the toast leaves once that operation is undone some other way
 * (objectstack#47537).
 */
export function raiseWithUndo(
  undo: ToastUndo | undefined,
  undoCtl: Pick<ReturnType<typeof useGlobalUndo>, 'undo' | 'undoOperation'>,
  raise: (button: { action?: { label: string; onClick: () => void } }) => ToastId,
): ToastId {
  if (!undo) return raise({});
  const { operation } = undo;
  const id = raise({
    action: {
      label: undo.label || 'Undo',
      onClick: () => { void (operation ? undoCtl.undoOperation(operation) : undoCtl.undo()); },
    },
  });
  if (operation) closeOnceUndone(operation, id);
  return id;
}

function closeOnceUndone(operation: UndoableOperation, id: ToastId): void {
  const stop = globalUndoManager.subscribe(() => {
    if (globalUndoManager.findUndo(operation)) return;
    stop();
    toast.dismiss(id);
  });
}

/**
 * Says that an undo or redo did not go through, for any reason but a newer
 * change of the record, with the server's own sentence (objectstack#47536).
 */
export function toastUndoFailure(t: (key: string) => string, error: unknown): void {
  const description = serverFaultMessage(error, t) ?? extractWriteErrorMessage(error);
  toast.error(t('actions.failed'), description ? { description } : undefined);
}
