/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The title an `object-grid` draws above its rows: its `label`, or the
 * deprecated `title` when `label` resolves to nothing.
 *
 * Both are the spec's `I18nLabel`, so a per-locale map resolves against the
 * display locale; a page bundle's translation reaches `label` before the
 * renderer does. A grid with neither draws no title and no empty strip.
 *
 * The title is drawn where the reader looks first, above the rows, in the
 * treatment a chart's title and a compact list's title take, instead of as a
 * muted `caption` under the last row (and none at all over an empty grid).
 */

import React from 'react';
import type { ObjectGridSchema } from '@object-ui/types';
import { resolveI18nLabel } from '@objectstack/spec/browser-safe';

/** The grid's resolved title text, or `undefined` when it declares none. */
export function resolveObjectGridTitle(
  schema: Pick<ObjectGridSchema, 'label' | 'title'>,
  displayLocale: string,
): string | undefined {
  return resolveI18nLabel(schema.label, displayLocale)
    || resolveI18nLabel(schema.title, displayLocale)
    || undefined;
}

/** The grid's title line, or `null` when there is no text to draw. */
export function ObjectGridTitle({ id, text }: { id: string; text: string | undefined }): React.ReactElement | null {
  if (!text) return null;
  return (
    <h3
      id={id}
      className="px-3 sm:px-4 pt-2 text-sm font-medium leading-tight text-foreground break-words"
      data-testid="object-grid-title"
    >
      {text}
    </h3>
  );
}
