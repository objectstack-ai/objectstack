// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The design mode bar's × back to Studio (objectstack#39375, epic
 * objectstack#39368): while the mode was entered from a Studio list (a click
 * on a dashboard there opens its app with the dashboard selected), the bar
 * draws a × that goes back to that list, wherever in the app the mode has
 * moved since. Leaving for Studio leaves the app and drops whatever the mode
 * holds, so while anything is staged the × asks first (the mode's own
 * question, through the shell's unsaved-edits seam), and staying keeps it
 * all; going, it leaves the mode, then the app.
 *
 * One way back at a time: while the bar draws its ×, an app page's own ×
 * (`StudioReturnButton`) is not drawn ({@link useDesignModeStudioReturn}).
 * Once the mode is off, after a save, a cancel or a reload, the page's ×
 * reads the address's `?studio=` again, which is still there.
 *
 * @module
 */

import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { Button } from '@object-ui/components';
import { useSafeTranslate } from '@object-ui/i18n';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { readStudioReturn, STUDIO_RETURN_PARAM } from '../views/studio-design/studioAddress.js';
import { useDesignMode, type DesignModeValue } from './designMode.js';

/** The Studio list `mode` goes back to, read as a Studio address or not at all. */
function studioReturnOf(mode: DesignModeValue | null): string | null {
  if (!mode?.active || !mode.studioReturn) return null;
  return readStudioReturn(new URLSearchParams([[STUDIO_RETURN_PARAM, mode.studioReturn]]));
}

/** The Studio list the bar's × goes back to while the mode is on, or `null` when the bar draws no ×. */
export function useDesignModeStudioReturn(): string | null {
  return studioReturnOf(useDesignMode());
}

/** The bar's ×: drawn only while the mode holds a Studio list to go back to. */
export function DesignModeStudioReturn({ mode }: { mode: DesignModeValue }) {
  const to = studioReturnOf(mode);
  return to ? <StudioReturnX mode={mode} to={to} /> : null;
}

function StudioReturnX({ mode, to }: { mode: DesignModeValue; to: string }) {
  const tt = useSafeTranslate();
  const navigate = useNavigate();
  const label = tt('studioReturn.closeLabel', 'Close and go back to the App Studio list');
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-8 gap-1.5 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
      aria-label={label}
      title={label}
      disabled={mode.saving}
      data-testid="design-mode-studio-return"
      data-target={to}
      onClick={() =>
        confirmUnsavedLeave(() => {
          mode.cancel();
          navigate(to);
        })
      }
    >
      <X className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">{tt('studioReturn.close', 'Back to App Studio')}</span>
    </Button>
  );
}
