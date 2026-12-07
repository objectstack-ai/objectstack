// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * LanguageDialog — the account menu's 「Language」 row opens this
 * (objectstack#39902). The menu row carries no current value; the dialog
 * draws the shared list ({@link LanguageOptions}) and checks the current one.
 *
 * The open state lives with the menu's host, outside the menu content, as the
 * help menu's About dialog does: the menu closes when its row is chosen.
 *
 * A pick asks a page holding unsaved edits first; on Cancel the language, the
 * edits and the dialog all stay. On yes the dialog closes explicitly before
 * the switch, because the shell remounts its pages under the new language.
 * Esc closes it and returns focus to the element passed as `returnFocusTo`
 * (the menu's trigger).
 *
 * @module
 */

import type { RefObject } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { LanguageOptions, useLanguageOptions } from './LanguageOptions.js';

export interface LanguageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes when the dialog closes: the trigger of the menu that opened it. */
  returnFocusTo?: RefObject<HTMLElement | null>;
}

export function LanguageDialog({ open, onOpenChange, returnFocusTo }: LanguageDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <LanguageDialogContent onOpenChange={onOpenChange} returnFocusTo={returnFocusTo} />}
    </Dialog>
  );
}

/** The dialog's content, mounted only while it is open: the list is read then. */
function LanguageDialogContent({ onOpenChange, returnFocusTo }: Omit<LanguageDialogProps, 'open'>) {
  const { t } = useObjectTranslation();
  const { codes, current, appContentInDefault, pick } = useLanguageOptions();

  return (
    <DialogContent
      className="flex max-h-[85vh] flex-col md:max-w-[640px]"
      data-testid="language-dialog"
      onCloseAutoFocus={(event) => {
        const target = returnFocusTo?.current;
        if (!target) return;
        event.preventDefault();
        target.focus();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t('user.language', { defaultValue: 'Language' })}</DialogTitle>
        <DialogDescription>
          {t('user.languageDialogDescription', {
            defaultValue: 'The language of the interface and of the messages sent to you.',
          })}
        </DialogDescription>
      </DialogHeader>
      <LanguageOptions
        className="-mx-1 overflow-y-auto px-1 pb-1"
        codes={codes}
        current={current}
        appContentInDefault={appContentInDefault}
        onPick={(code) => pick(code, () => onOpenChange(false))}
        testId="language-dialog-option"
      />
    </DialogContent>
  );
}
