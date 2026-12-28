// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46167 — the data source a page's blocks read through on the
 * Design canvas and in Preview: the canvas's own ({@link useCanvasDataSource})
 * with every write taken away (`../../readOnlySource.ts`, which says what
 * becomes of each member).
 *
 * A record page's blocks read through the data source their record context
 * carries, so the canvas has to carry one for a related list to show the sample
 * record's rows. The same data source is what those blocks write through, and
 * the sample is a real record. Preview has no click-trap, so the data source is
 * where the canvas stops a write.
 *
 * Every kind of page, and a view in its editor, is drawn over it, through
 * `ReadOnlyPreview`.
 *
 * ⚠️ What this cannot stop is a block that writes past the data source, with a
 * fetch of its own or through the host's action runner.
 * `RecordAttachmentsPanel` (the storage routes) is one, and withholds its own
 * controls in preview mode.
 *
 * Internal to app-shell: not exported from the package root.
 */

import type { DataSource } from '@object-ui/types';
import { readOnlyCanvasSource } from '../../readOnlySource.js';
import { t as tr } from '../i18n.js';
import { useCanvasDataSource } from './canvasDataSource.js';

/**
 * The data source of a page's Design canvas and Preview (see the file header).
 * `undefined` with no adapter mounted, where the blocks draw what they draw
 * without one.
 */
export function useReadOnlyCanvasDataSource(locale: string | undefined): DataSource | undefined {
  const source = useCanvasDataSource();
  if (!source || typeof source !== 'object') return undefined;
  return readOnlyCanvasSource(source, canvasRefusalSentence(locale));
}

/**
 * What a refused write says: the Studio form preview's own sentence. The draft
 * is what is drawn, and nothing is saved from it.
 */
export function canvasRefusalSentence(locale: string | undefined): string {
  return tr('engine.studio.data.form.draftChipTitle', locale);
}
