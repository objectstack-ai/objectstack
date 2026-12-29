/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A document keeps its open line (objectstack#45671). A line's full form holds
 * what was typed in its own form until Apply, so a save now would leave it out,
 * and another line opened now would take its place. One rule for a new and a
 * stored document, whatever asked: while that form holds changes nobody applied,
 * nothing is written and no other line opens, the form stays as it is, and its
 * dialog says what to do. An open form nobody changed holds nothing. And the form
 * stays with its line when lines are removed or moved ({@link openLineAt}).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
 * The opening (`opening`) of the full form that is open on a line. The line
 * carries it, so its form finds it again after any change of the lines, also
 * among lines alike in every cell (objectstack#45941). A symbol key, as the
 * untouched mark of a new line is: the grid's own copies of the line keep it,
 * and it reaches no payload.
 */
const OPEN_LINE: unique symbol = Symbol('@object-ui/plugin-form.openLine');
const openingOf = (line: Line): number | undefined => (line as { [OPEN_LINE]?: number })[OPEN_LINE];

/**
 * Marks `line` as the one opening `opening` is on. In place: a save under way
 * gives a created line its id by the identity of its row.
 */
export function markOpenLine(line: Line, opening: number): void {
  Object.assign(line, { [OPEN_LINE]: opening });
}

/**
 * `lines` as the grid's own change left them, with each mark on one line. A
 * duplicate takes over its original's mark and is put below it, so of two lines
 * with one mark the first keeps it.
 */
export function withOwnMarks<T extends Line>(lines: T[]): T[] {
  const seen = new Set<number>();
  return lines.map((line) => {
    const opening = openingOf(line);
    if (opening === undefined) return line;
    if (!seen.has(opening)) {
      seen.add(opening);
      return line;
    }
    const { [OPEN_LINE]: _copied, ...rest } = line as T & { [OPEN_LINE]?: number };
    return rest as unknown as T;
  });
}

/** Where the line `opening` is on stands in `lines`; `-1` when it is gone. */
export function openLineAt(lines: readonly Line[], opening: number): number {
  return lines.findIndex((line) => openingOf(line) === opening);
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

/** The place of a line added after `lines`: one past the last, `0` for the first. */
export function nextPlace(lines: readonly Line[], sortField: string): number {
  return lines.reduce((next, line) => {
    const place = Number(line[sortField] ?? NaN);
    return Number.isFinite(place) && place >= next ? place + 1 : next;
  }, lines.length);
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

/** Why Save, Add or another line did nothing, above the open line's own buttons. */
export const OpenLineNotice: React.FC<{ hold: OpenLineHold }> = ({ hold }) => {
  const { t } = useFormChromeTranslation();
  if (!hold.refused) return null;
  return (
    <p role="alert" className="mb-2 text-sm text-destructive" data-testid="md-open-line-hold">
      {t('form.masterDetail.openLineChanged', { apply: t('form.masterDetail.applyRow'), cancel: t('common.cancel') })}
    </p>
  );
};
