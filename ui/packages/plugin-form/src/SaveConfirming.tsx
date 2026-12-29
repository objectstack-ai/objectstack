/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { Loader2 } from 'lucide-react';
import type { SaveStep } from './useRepeatableSave';
import { useFormChromeTranslation } from './formChrome';

/** Beside the Save button while a save whose answer was lost is asked about, or stays open after a refusal. */
export const SaveConfirming: React.FC<{ step: SaveStep | null }> = ({ step }) => {
  const { t } = useFormChromeTranslation();
  // The live region stays mounted, and while empty it is `sr-only`, ⛔ never `hidden`:
  // one that appears with its text is not read out, and `display: none` counts as absent.
  // It is out of the flow then, so a host inside a scroller draws it in a `relative` box:
  // without one the scroller's frame could be scrolled past its content (objectstack#35092).
  return (
    <p role="status" className="me-auto basis-full text-sm text-muted-foreground empty:sr-only sm:basis-auto" data-testid="save-confirming">
      {step?.is === 'confirming' && (
        <span className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('form.saveOutcome.confirming')}
        </span>
      )}
      {step?.is === 'unconfirmed' && step.refused && t('form.saveOutcome.earlierAttempt')}
    </p>
  );
};
