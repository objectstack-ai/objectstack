/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A document keeps its open line (objectstack#45671). A line's full form holds
 * what was typed in its own form until Apply, so a save now would leave it out,
 * and another line opened now would take its place. One rule for a new and a
 * stored document, whatever asked: while that form holds changes nobody applied,
 * nothing is written and no other line opens, the form stays as it is, and the
 * action bar says what to do. An open form nobody changed holds nothing. And the
 * form stays with its line when lines are removed or moved ({@link lineNowAt}).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Skeleton } from '@object-ui/components';
import { useFormChromeTranslation } from './formChrome';

export interface OpenLineHold {
  /** The open line's form holds changes that are not applied. */
  dirty: boolean;
  /** The line form's own verdict, as its renderer reports it. Stable. */
  reportDirty: (dirty: boolean) => void;
  /** Asked before a save, and before another line opens: `true` refuses it, says why and brings the line's form into view. Stable. */
  refuse: () => boolean;
  /** On the frame of the open line's full form. */
  frameRef: React.RefObject<HTMLDivElement | null>;
  /** Something was refused, and the changes it waits for are still open. */
  refused: boolean;
}

type Line = Record<string, unknown>;

/**
 * Where the line at `index` of `before` stands in `after`, the lines as the
 * grid's own change left them; `-1` when it is gone. The grid hands the lines it
 * did not touch back as they were, unless the change renumbers `sortField`:
 * then every line is a copy, equal in all but that field.
 */
export function lineNowAt(before: readonly Line[], after: readonly Line[], index: number, sortField: string | undefined): number {
  const line = before[index];
  const at = after.indexOf(line);
  if (at >= 0 || !line) return at;
  if (sortField && !after.some((row) => before.includes(row))) {
    const isCopy = (row: Line) => Object.keys({ ...line, ...row }).every((name) => name === sortField || Object.is(line[name], row[name]));
    const copies = after.flatMap((row, i) => (isCopy(row) ? [i] : []));
    // Lines with the same cells keep their order.
    const nth = before.slice(0, index).filter(isCopy).length;
    if (copies.length > 0) return copies[Math.min(nth, copies.length - 1)];
  }
  // Its own cell was edited: no line came or went.
  return after.length === before.length ? index : -1;
}

/**
 * The line as its open form reads it: its place in the collection stays the one
 * it opened with. A line's number moves with the others while the form is open,
 * and a changed opening would reset the form.
 */
export function lineAsOpened(line: Line, sortField: string | undefined, place: unknown): Line {
  if (!sortField || Object.is(line[sortField], place)) return line;
  if (place !== undefined) return { ...line, [sortField]: place };
  const { [sortField]: _now, ...rest } = line;
  return rest;
}

/** `opening` names one opening of a line's full form, `null` when none is open. */
export function useOpenLineHold(opening: number | null): OpenLineHold {
  const [dirty, setDirty] = useState(false);
  const [refused, setRefused] = useState(false);
  // Read when something is asked for, which can be before the report's render.
  const dirtyRef = useRef(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const reportDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
    if (!next) setRefused(false);
  }, []);
  // A closed form holds no draft, and another line's opens without one: the
  // renderer reports nothing on its way out.
  useEffect(() => { reportDirty(false); }, [opening, reportDirty]);
  const refuse = useCallback(() => {
    if (!dirtyRef.current) return false;
    setRefused(true);
    frameRef.current?.scrollIntoView?.({ block: 'nearest' });
    return true;
  }, []);
  return { dirty, reportDirty, refuse, frameRef, refused: refused && opening !== null };
}

/** Why Save, Add or another line did nothing, above Save. */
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
