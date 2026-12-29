/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One line of a document, open over it (objectstack#46173): all its fields, and
 * the way to the line before, the line after and one more new line.
 *
 * What is typed stays in the line's own form until it is applied, and applying
 * writes to the document on screen, not to the server: the document's one Save
 * stores it. *Apply* and *Add another line* apply; *Previous* and *Next* apply
 * what was changed and go on. A line its form refuses stays open. Every way out
 * closes the line only. *Cancel* drops what was typed, as in the record's own
 * dialog; Escape, the X and a press beside the dialog ask first.
 *
 * ⛔ Render it inside the tree of the form that owns the lines, never beside the
 * overlay that hosts that form: Radix stacks a dialog on the one it is rendered
 * in, and one outside that tree is locked out by it (its clicks do nothing).
 */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button, DIALOG_VIEWPORT_GUTTER, Dialog, DialogDescription, DialogHeader, DialogTitle, MobileDialogContent, cn } from '@object-ui/components';
import { CloseGuardAlert } from './CloseGuardAlert';
import { isSubmitShortcut } from './createMore';
import { useFormChromeTranslation } from './formChrome';
import { useRecordFormFocus } from './initialFieldFocus';
import { useUploadGate, UploadGateProvider, UploadInFlightNotice } from './uploadGate';

/** Where the person goes once the open line is applied, or has nothing to apply. */
export type LineStep = 'close' | 'previous' | 'next' | 'add';

export interface LineDialogProps {
  title: string;
  /** Names the open line: another value is another line in the same dialog. */
  lineKey: number;
  /** The line's form holds changes that are not applied. */
  dirty: boolean;
  /** A line just added, not applied yet. Untouched, it stays the open one when another is asked for. */
  isNew: boolean;
  /** The document is being saved: nothing here may change a line. */
  saving: boolean;
  /** The steps this line has. `close` is always there. */
  steps: { previous: boolean; next: boolean; add: boolean };
  /** Goes there without applying anything; an untouched new line is dropped. */
  onLeave: (step: LineStep) => void;
  /** The control that opens this line, which takes the focus back; else the one the dialog was opened from. */
  returnFocusTo?: () => HTMLElement | null | undefined;
  /** Above the buttons: why the document asked to keep this line open. */
  notice?: React.ReactNode;
  contentRef?: React.Ref<HTMLDivElement>;
  /**
   * The line's form. It carries `formId`, and reads `takeStep()` once it has
   * applied: where its submit was to lead.
   */
  children: (form: { formId: string; takeStep: () => LineStep }) => React.ReactNode;
}

export const LineDialog: React.FC<LineDialogProps> = ({
  title, lineKey, dirty, isNew, saving, steps, onLeave, returnFocusTo, notice, contentRef, children,
}) => {
  const { t } = useFormChromeTranslation();
  const formId = useId();
  const uploads = useUploadGate();
  const focus = useRecordFormFocus(true);
  const [asking, setAsking] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Where the submit under way leads. Written as the form submits, so Enter in a
  // field after a refused *Next* applies and closes, as it says.
  const askedRef = useRef<LineStep>('close');
  const stepRef = useRef<LineStep>('close');
  // The height of the body as the open line is left. The next line's form loads
  // for a moment, and the dialog would shrink and move its buttons meanwhile.
  const heightRef = useRef(0);
  const keepHeight = () => { heightRef.current = bodyRef.current?.offsetHeight ?? 0; };

  const lineForm = () => {
    const form = bodyRef.current?.ownerDocument.getElementById(formId);
    return form instanceof HTMLFormElement ? form : null;
  };
  const applyThen = (step: LineStep) => {
    askedRef.current = step;
    lineForm()?.requestSubmit();
    askedRef.current = 'close';
  };
  const focusForm = () => {
    const content = bodyRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (content) focus.onOpenAutoFocus({ currentTarget: content, preventDefault: () => {} } as unknown as Event);
  };
  const go = (step: Exclude<LineStep, 'close'>) => {
    keepHeight();
    if (dirty) applyThen(step);
    // The new line asked for is this one: nothing is typed in it yet.
    else if (isNew && step === 'add') focusForm();
    else onLeave(step);
  };
  const close = () => {
    if (saving) return;
    if (dirty || uploads.uploading) setAsking(true);
    else onLeave('close');
  };

  // Another line in the same dialog: its first field takes the focus, and the
  // body starts at its top.
  const openedRef = useRef(lineKey);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || openedRef.current === lineKey) return;
    openedRef.current = lineKey;
    body.scrollTop = 0;
    if (heightRef.current === 0 || lineForm()) return;
    body.style.minHeight = `${heightRef.current}px`;
    const drawn = new MutationObserver(() => { if (lineForm()) letGo(); });
    const letGo = () => {
      drawn.disconnect();
      body.style.minHeight = '';
    };
    drawn.observe(body, { childList: true, subtree: true });
    return letGo;
  }, [lineKey]);
  const focusedRef = useRef(lineKey);
  useEffect(() => {
    if (focusedRef.current === lineKey) return;
    focusedRef.current = lineKey;
    focusForm();
  }, [lineKey]);

  const held = saving || uploads.uploading;
  // On a phone a long label takes a second line inside its half of the row, and
  // the narrowest ones leave the icons out: one long word needs the whole half.
  const size = 'h-auto min-h-[44px] whitespace-normal px-2 max-[375px]:px-1.5 [overflow-wrap:anywhere] sm:h-10 sm:min-h-0 sm:whitespace-nowrap sm:px-4';
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <MobileDialogContent
        ref={contentRef}
        onOpenAutoFocus={focus.onOpenAutoFocus}
        onCloseAutoFocus={(event) => {
          focus.onCloseAutoFocus(event);
          const own = returnFocusTo?.();
          if (!own) return;
          event.preventDefault();
          own.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          if (!event.currentTarget.contains(event.target as Node)) return;
          if (!isSubmitShortcut({ ...event, isComposing: event.nativeEvent.isComposing })) return;
          event.preventDefault();
          event.stopPropagation();
          if (!held) applyThen('close');
        }}
        className={cn('flex h-[100dvh] flex-col gap-0 overflow-hidden p-0 sm:h-auto sm:max-h-[90vh] sm:max-w-3xl sm:p-0', DIALOG_VIEWPORT_GUTTER)}
        data-testid="md-row-form"
      >
        <DialogHeader className="shrink-0 border-b px-4 pb-3 pe-12 pt-4 text-start sm:px-5 sm:pe-12">
          <DialogTitle className="text-base [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="sr-only">{t('form.dialogDescriptionFallback')}</DialogDescription>
        </DialogHeader>
        <div
          ref={bodyRef}
          className="@container relative min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5"
          onSubmitCapture={() => { stepRef.current = askedRef.current; keepHeight(); }}
        >
          <UploadGateProvider gate={uploads}>
            {children({ formId, takeStep: () => stepRef.current })}
          </UploadGateProvider>
        </div>
        <div className="shrink-0 border-t px-4 py-3 sm:px-5" data-testid="md-row-form-actions">
          <UploadInFlightNotice gate={uploads} />
          {notice}
          {/* Two rows of two on a phone, where the X is the way out. From there
              on the ways between lines and the rest each keep to one row, and
              the rest goes below where the dialog has no room for both. */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <div className="contents sm:flex sm:gap-2">
              <Button type="button" variant="outline" className={size} disabled={held || !steps.previous} onClick={() => go('previous')} data-testid="md-row-previous">
                <ChevronLeft className="me-1 h-4 w-4 shrink-0 max-[375px]:hidden rtl:rotate-180" aria-hidden="true" />
                {t('form.masterDetail.previousLine')}
              </Button>
              <Button type="button" variant="outline" className={size} disabled={held || !steps.next} onClick={() => go('next')} data-testid="md-row-next">
                {t('form.masterDetail.nextLine')}
                <ChevronRight className="ms-1 h-4 w-4 shrink-0 max-[375px]:hidden rtl:rotate-180" aria-hidden="true" />
              </Button>
            </div>
            <div className="contents sm:ms-auto sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
              <Button type="button" variant="outline" className={cn(size, 'hidden sm:inline-flex')} disabled={saving} onClick={() => onLeave('close')} data-testid="md-row-cancel">
                {t('common.cancel')}
              </Button>
              {steps.add && (
                <Button type="button" variant="outline" className={size} disabled={held} onClick={() => go('add')} data-testid="md-row-add-another">
                  <Plus className="me-1 h-4 w-4 shrink-0 max-[375px]:hidden" aria-hidden="true" />
                  {t('form.masterDetail.addAnotherLine')}
                </Button>
              )}
              <Button type="submit" form={formId} className={cn(size, !steps.add && 'col-span-2')} disabled={held} data-testid="md-row-apply">
                {uploads.uploading ? uploads.busyLabel : t('form.masterDetail.applyRow')}
              </Button>
            </div>
          </div>
        </div>
        <CloseGuardAlert open={asking} onOpenChange={setAsking} saveUnknown={false} t={t} onKeep={() => {}} onClose={() => onLeave('close')} />
      </MobileDialogContent>
    </Dialog>
  );
};
