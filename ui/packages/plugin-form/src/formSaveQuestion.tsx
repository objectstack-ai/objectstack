/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The host's question before a form saves (objectstack#48224), asked by
 * `ObjectForm` and `ModalForm` once the save is known and before any of it is
 * sent. Which saves are asked about, and the words, are the host's
 * (`FormSaveQuestionContext`).
 */

import * as React from 'react';
import { AlertDialog, AlertDialogContent } from '@object-ui/components';
import { FormSaveQuestionContext, type FormSave, type FormSaveQuestion } from './formSaveQuestionContext';
import { focusFirstEditableField, focusNamedField } from './initialFieldFocus';

/** How many frames the field may take to be enabled again: the form locks its fields while a save runs. */
const FOCUS_FRAMES = 30;

export function useFormSaveQuestion(): {
  /** Whether the save may be sent. `false`: the person went back to the form, or the form is gone. */
  mayBeSaved: (save: FormSave) => Promise<boolean>;
  /** ⛔ Render it inside the host's overlay content, as `CloseGuardAlert` says, and directly in the element that holds the fields. */
  saveQuestionDialog: React.ReactNode;
} {
  const host = React.useContext(FormSaveQuestionContext);
  const [question, setQuestion] = React.useState<FormSaveQuestion | null>(null);
  const answerRef = React.useRef<((save: boolean) => void) | null>(null);
  const formRef = React.useRef<HTMLElement | null>(null);
  const returnToRef = React.useRef<string | null>(null);
  const goneRef = React.useRef(false);
  const frameRef = React.useRef(0);

  const answer = React.useCallback((save: boolean) => {
    answerRef.current?.(save);
    answerRef.current = null;
    setQuestion(null);
  }, []);

  // A form torn down with the question open writes nothing, and its submit never hangs.
  React.useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      window.cancelAnimationFrame(frameRef.current);
      answer(false);
    };
  }, [answer]);

  const mayBeSaved = React.useCallback(async (save: FormSave): Promise<boolean> => {
    let asked: FormSaveQuestion | null = null;
    try {
      asked = (await host?.ask(save)) ?? null;
    } catch (err) {
      console.warn('[plugin-form] the question before a save failed; the save is sent without it', err);
    }
    if (!asked) return true;
    if (goneRef.current) return false;
    returnToRef.current = null;
    return new Promise<boolean>((resolve) => {
      answerRef.current = resolve;
      setQuestion(asked);
    });
  }, [host]);

  const onReturn = () => {
    returnToRef.current = question?.returnToField ?? null;
    answer(false);
  };

  // The dialog is gone from the page by now, so the form under it can be reached again.
  const onCloseAutoFocus = (event: Event) => {
    const field = returnToRef.current;
    const form = formRef.current;
    if (field === null || !form) return;
    event.preventDefault();
    let frames = 0;
    const attempt = () => {
      if (focusNamedField(form, field)) return;
      if (++frames < FOCUS_FRAMES) frameRef.current = window.requestAnimationFrame(attempt);
      // The form does not draw that field: focus must not stay on the page body.
      else focusFirstEditableField(form);
    };
    frameRef.current = window.requestAnimationFrame(attempt);
  };

  const Content = question?.Content;
  const saveQuestionDialog = (
    <>
      {question && <span hidden ref={(marker) => { if (marker) formRef.current = marker.parentElement; }} />}
      <AlertDialog open={!!question} onOpenChange={(open) => { if (!open) onReturn(); }}>
        <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} data-testid="form-save-question">
          {Content && <Content onSave={() => answer(true)} onReturn={onReturn} />}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return { mayBeSaved, saveQuestionDialog };
}
