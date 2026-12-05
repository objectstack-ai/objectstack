// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Design this page in Studio」 (objectstack#39378, epic #39368 decision 5):
 * a custom app page is not designed in place under the design mode this round,
 * so the page the mode has selected says where it is designed and opens it.
 *
 * `studioPath` is the answer of `useStudioDesignGate` (the gate the page's own
 * Edit in App Studio pencil reads): `null` for a caller who may not author
 * metadata, a read-only package, or no answer yet, and the strip is then not
 * drawn. The way back is not carried here: the shell records every app page
 * (`utils/appReturnPage.ts`) and Studio's back button returns to it.
 *
 * Leaving drops what the mode has staged, so the open goes through
 * {@link confirmUnsavedLeave}, which asks the mode's own leave question.
 *
 * @module
 */

import { useNavigate } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { useDesignModeActive } from '../layout/designMode.js';

export function PageDesignInStudio({ studioPath }: { studioPath: string | null }) {
  const active = useDesignModeActive();
  const navigate = useNavigate();
  const { t } = useObjectTranslation();
  if (!active || studioPath === null) return null;
  const open = t('designMode.pageInStudio.open', { defaultValue: 'Design this page in Studio' });
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-sm"
      data-testid="design-mode-page-in-studio"
    >
      <span className="text-muted-foreground">
        {t('designMode.pageInStudio.hint', { defaultValue: 'This custom page is designed in App Studio.' })}
      </span>
      <button
        type="button"
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-sm hover:bg-accent hover:text-accent-foreground"
        data-testid="design-mode-page-in-studio-open"
        onClick={() => confirmUnsavedLeave(() => navigate(studioPath))}
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
        {open}
      </button>
    </div>
  );
}
