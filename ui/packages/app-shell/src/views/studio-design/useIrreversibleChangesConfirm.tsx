// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@object-ui/components';
import { t } from '../metadata-admin/i18n.js';
import type { IrreversibleChange } from './objectSaveConfirm.js';

/**
 * Asks, before anything is sent, about the irreversible changes a Save would
 * make live: `ask` answers whether to go on, `dialog` is what the caller
 * renders. Closing the dialog, or leaving the page, answers no.
 */
export function useIrreversibleChangesConfirm(locale: string): {
  ask: (changes: readonly IrreversibleChange[]) => Promise<boolean>;
  dialog: React.ReactElement;
} {
  const [changes, setChanges] = React.useState<readonly IrreversibleChange[] | null>(null);
  const answerRef = React.useRef<((go: boolean) => void) | null>(null);
  const answer = React.useCallback((go: boolean) => {
    answerRef.current?.(go);
    answerRef.current = null;
    setChanges(null);
  }, []);
  const ask = React.useCallback((asked: readonly IrreversibleChange[]) => {
    answerRef.current?.(false);
    setChanges(asked);
    return new Promise<boolean>((resolve) => {
      answerRef.current = resolve;
    });
  }, []);
  React.useEffect(() => () => {
    answerRef.current?.(false);
    answerRef.current = null;
  }, []);
  const dialog = (
    <AlertDialog open={changes !== null} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialogContent data-testid="object-irreversible-confirm">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('engine.studio.save.confirmTitle', locale)}</AlertDialogTitle>
          <AlertDialogDescription>{t('engine.studio.save.confirmDesc', locale)}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-64 space-y-1 overflow-auto text-sm">
          {changes?.map((c) => (
            <li key={`${c.kind}|${c.field}`} className="border-s-2 border-amber-500 ps-2">{c.text}</li>
          ))}
        </ul>
        <AlertDialogFooter>
          <Button variant="ghost" data-testid="object-irreversible-cancel" onClick={() => answer(false)}>
            {t('engine.cancel', locale)}
          </Button>
          <Button variant="destructive" data-testid="object-irreversible-go" onClick={() => answer(true)}>
            {t('engine.studio.save.confirmAction', locale)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { ask, dialog };
}
