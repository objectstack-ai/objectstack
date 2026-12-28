// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The review notes of a drafted or imported table: how many columns there are
 * to look at, then each column with its remote type and the server's own note.
 * Draws nothing where there are none.
 */

import { AlertTriangle } from 'lucide-react';
import { tFormat } from '../i18n.js';
import type { ObjectDraft } from './api.js';

export type ReviewNote = ObjectDraft['review'][number];

/** "2 columns need review", in the designer locale. */
export function reviewCount(count: number, locale: string): string {
  return tFormat(
    count === 1 ? 'engine.externalDatasource.import.reviewOne' : 'engine.externalDatasource.import.reviewOther',
    locale,
    { count },
  );
}

/**
 * The notes an import answers that its draft did not carry (objectstack#45055):
 * a table imported again names the fields that take fewer digits than before.
 */
export function notesNewSince(draft: readonly ReviewNote[], answered: readonly ReviewNote[]): ReviewNote[] {
  const shown = new Set(draft.map((r) => JSON.stringify([r.column, r.note])));
  return answered.filter((r) => !shown.has(JSON.stringify([r.column, r.note])));
}

export function ReviewNoteList({ notes }: { notes: readonly ReviewNote[] }) {
  return (
    <ul className="mt-1.5 space-y-1 text-2xs text-start">
      {notes.map((r, i) => (
        <li key={`${r.column}:${i}`} className="flex flex-wrap gap-x-1.5">
          <span className="font-mono">{r.column}</span>
          <span>({r.remoteType})</span>
          <span>— {r.note}</span>
        </li>
      ))}
    </ul>
  );
}

export function ReviewNotes({ notes, locale }: { notes: readonly ReviewNote[]; locale: string }) {
  if (notes.length === 0) return null;
  return (
    <div className="rounded border border-warning/40 bg-warning-subtle p-2.5 text-warning-subtle-foreground" data-testid="import-review-notes">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <AlertTriangle className="h-3.5 w-3.5" />
        {reviewCount(notes.length, locale)}
      </div>
      <ReviewNoteList notes={notes} />
    </div>
  );
}
