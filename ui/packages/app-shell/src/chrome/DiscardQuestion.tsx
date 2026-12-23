// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The in-app question a page asks before its own Cancel or Discard drops
 * unsaved work (objectstack#43645): 「Discard changes?」, what is lost, and two
 * answers, keep editing or discard.
 *
 * Leaving the page is another matter: that asks through `unsavedEdits.ts`,
 * whose native `confirm` its header explains. Here nothing is navigated, so an
 * in-app dialog can wait for the answer.
 *
 * The caller asks only when something would be lost; with nothing unsaved its
 * Cancel runs at once. Escape and 「Keep editing」 run nothing.
 */

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import { useSafeTranslate } from '@object-ui/i18n';

export interface DiscardQuestion {
  /** What is lost, already translated: one sentence per line. */
  readonly lost: readonly string[];
  /** Drops it: run once, when the author agrees. */
  readonly onDiscard: () => void;
}

export interface DiscardQuestionControl {
  /** Open the question. */
  readonly ask: (question: DiscardQuestion) => void;
  /** Render this anywhere in the caller: it draws in a portal. */
  readonly dialog: React.ReactElement;
}

export function useDiscardQuestion(): DiscardQuestionControl {
  const tt = useSafeTranslate();
  const [open, setOpen] = React.useState(false);
  // Kept after the answer, so the closing dialog does not blank its text.
  const [question, setQuestion] = React.useState<DiscardQuestion | null>(null);
  const ask = (next: DiscardQuestion) => {
    setQuestion(next);
    setOpen(true);
  };
  const dialog = (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent data-testid="discard-question">
        <AlertDialogHeader>
          <AlertDialogTitle>{tt('form.discardTitle', 'Discard changes?')}</AlertDialogTitle>
          <AlertDialogDescription data-testid="discard-question-lost">
            {question?.lost.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="discard-question-keep">{tt('form.keepEditing', 'Keep editing')}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            data-testid="discard-question-discard"
            onClick={() => question?.onDiscard()}
          >
            {tt('form.discard', 'Discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { ask, dialog };
}
