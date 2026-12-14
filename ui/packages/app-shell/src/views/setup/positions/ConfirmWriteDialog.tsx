// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the confirm a destructive write asks (remove a set,
 * delete a position). The write runs while the dialog stays open; a refusal
 * is shown in it, in the server's words, and nothing closes until the write
 * either lands or the person cancels.
 */

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@object-ui/components';
import { usePositionsCopy } from './positionsCopy.js';

export interface ConfirmWriteDialogProps {
  title: string;
  body: string;
  confirm: string;
  /** Runs the write; answers the refusal sentence to show, or `null` when it landed. */
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
  testId?: string;
}

export function ConfirmWriteDialog({ title, body, confirm, onConfirm, onClose, testId }: ConfirmWriteDialogProps) {
  const { c } = usePositionsCopy();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent data-testid={testId ?? 'position-confirm'}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="position-confirm-error">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{c('form.cancel')}</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy}
            data-testid="position-confirm-ok"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const refusal = await onConfirm();
                if (refusal === null) onClose();
                else setError(refusal);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? c('write.working') : confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
