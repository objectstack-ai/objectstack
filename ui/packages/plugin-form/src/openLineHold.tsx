/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The save of a document waits for its open line (objectstack#45671). A line's
 * full form holds what was typed in its own form until Apply, so a save now
 * would leave it out, and the save's own changes to the lines would take it off
 * the screen. One rule for a new and a stored document, whatever asked for the
 * save: while that form holds changes nobody applied, nothing is written, the
 * form stays as it is, and the action bar says what to do. An open form nobody
 * changed holds nothing.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Skeleton } from '@object-ui/components';
import { useFormChromeTranslation } from './formChrome';

export interface OpenLineHold {
  /** The open line's form holds changes that are not applied. */
  dirty: boolean;
  /** The line form's own verdict, as its renderer reports it. Stable. */
  reportDirty: (dirty: boolean) => void;
  /** Asked before a save: `true` refuses it, says why and brings the line's form into view. Stable. */
  refuseSave: () => boolean;
  /** On the frame of the open line's full form. */
  frameRef: React.RefObject<HTMLDivElement | null>;
  /** A save was refused, and the changes it waits for are still open. */
  refused: boolean;
}

/** `openLine` names the line whose full form is open, `null` when none is. */
export function useOpenLineHold(openLine: string | null): OpenLineHold {
  const [dirty, setDirty] = useState(false);
  const [refused, setRefused] = useState(false);
  // Read when a save is asked for, which can be before the report's render.
  const dirtyRef = useRef(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const reportDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
    if (!next) setRefused(false);
  }, []);
  // A closed form holds no draft, and another line's opens without one: the
  // renderer reports nothing on its way out.
  useEffect(() => { reportDirty(false); }, [openLine, reportDirty]);
  const refuseSave = useCallback(() => {
    if (!dirtyRef.current) return false;
    setRefused(true);
    frameRef.current?.scrollIntoView?.({ block: 'nearest' });
    return true;
  }, []);
  return { dirty, reportDirty, refuseSave, frameRef, refused: refused && openLine !== null };
}

/** Why Save did nothing, above it. */
export const OpenLineNotice: React.FC<{ hold: OpenLineHold }> = ({ hold }) => {
  const { t } = useFormChromeTranslation();
  if (!hold.refused) return null;
  return (
    <p role="alert" className="mb-2 text-sm text-destructive" data-testid="md-open-line-hold">
      {t('form.masterDetail.openLineChanged', { apply: t('form.masterDetail.applyRow'), cancel: t('common.cancel') })}
    </p>
  );
};

/** In the place of the open line's fields while the code of one of them loads. */
export const OpenLinePending: React.FC = () => (
  <div className="space-y-4" data-testid="md-open-line-pending" aria-hidden="true">
    {[1, 2].map((i) => (
      <div key={i} className="space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-10 w-full" />
      </div>
    ))}
  </div>
);
