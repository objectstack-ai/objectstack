/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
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
import { useFormChromeTranslation } from './formChrome';

export interface CloseGuardAlertProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The save on screen got no answer, so it may be stored already. */
  saveUnknown: boolean;
  /** The host's own `form.discard*` table. */
  t: (key: string) => string;
  onKeep: () => void;
  onClose: () => void;
}

/**
 * What `ModalForm` and `DrawerForm` ask before they close over unsaved input,
 * or over a save that got no answer. ⛔ Render it inside the host's overlay
 * content: as a sibling, the open overlay swallows its button clicks.
 */
export const CloseGuardAlert: React.FC<CloseGuardAlertProps> = ({ open, onOpenChange, saveUnknown, t, onKeep, onClose }) => {
  const { t: chrome } = useFormChromeTranslation();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {saveUnknown ? chrome('form.saveOutcome.closeTitle') : t('form.discardTitle')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {saveUnknown ? chrome('form.saveOutcome.closeMessage') : t('form.discardMessage')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onKeep}>{t('form.keepEditing')}</AlertDialogCancel>
          <AlertDialogAction onClick={onClose}>
            {saveUnknown ? chrome('form.saveOutcome.closeAnyway') : t('form.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
