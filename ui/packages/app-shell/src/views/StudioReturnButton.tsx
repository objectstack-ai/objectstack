// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The × of an app page that Studio opened (objectstack#36906, epic #36890
 * decision 15): a dashboard, a report, or the new-report page that a Studio
 * list opened in its app. The page's address carries the Studio list
 * (`?studio=`, `STUDIO_RETURN_PARAM`), so the × is still there after a
 * reload and still goes back to that list, with its filters and sort.
 *
 * A page that holds edits it would drop says so with `dirty`: the × asks
 * first, as Studio's own × does (decision 12).
 *
 * While the design mode holds a Studio list to go back to, its bar draws the
 * × (objectstack#39375, `DesignModeStudioReturn`) and this one is not drawn:
 * one way back at a time.
 *
 * A page that lives in Setup was not opened over the Studio list: it is the
 * other half of one. There the control is a way back, not a close, so it draws
 * the arrow Studio's own way back to Setup draws (`variant="back"`).
 *
 * @module
 */

import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, X } from 'lucide-react';
import { Button } from '@object-ui/components';
import { useSafeTranslate } from '@object-ui/i18n';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { readStudioReturn } from './studio-design/studioAddress.js';
import { useDesignModeStudioReturn } from '../layout/DesignModeStudioReturn.js';

/** The Studio address this app page returns to, or `null` when Studio did not open it. */
export function useStudioReturnPath(): string | null {
  const { search } = useLocation();
  return readStudioReturn(search);
}

/** The ask a dirty page's × makes before it drops the edits. */
export function useStudioReturnLeaveMessage(): string {
  const tt = useSafeTranslate();
  return tt('studioReturn.leaveConfirm', 'Leave without saving? Your unsaved changes will be lost.');
}

export function StudioReturnButton({ to, dirty = false, variant = 'close' }: { to: string; dirty?: boolean; variant?: 'close' | 'back' }) {
  const tt = useSafeTranslate();
  const navigate = useNavigate();
  const leaveMessage = useStudioReturnLeaveMessage();
  const barDrawsIt = useDesignModeStudioReturn() !== null;
  const word = tt('studioReturn.close', 'Back to App Studio');
  const closeLabel = tt('studioReturn.closeLabel', 'Close and go back to the App Studio list');
  const label = variant === 'back' ? word : closeLabel;
  const Icon = variant === 'back' ? ArrowLeft : X;
  if (barDrawsIt) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      // 44 px tall below `sm`, a phone's touch-target floor (objectstack#29078).
      className="min-h-11 sm:min-h-0"
      aria-label={label}
      title={label}
      data-testid="studio-return"
      data-target={to}
      onClick={() => {
        if (dirty) {
          if (window.confirm(leaveMessage)) navigate(to);
          return;
        }
        confirmUnsavedLeave(() => navigate(to));
      }}
    >
      <Icon className={variant === 'back' ? 'h-4 w-4 me-1.5' : 'h-4 w-4 sm:me-1.5'} aria-hidden="true" />
      {/* A close reads as its glyph on a phone; a way back says where to. */}
      <span className={variant === 'back' ? undefined : 'hidden sm:inline'}>{word}</span>
    </Button>
  );
}
