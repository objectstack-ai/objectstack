/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { cn } from '@object-ui/components';
import { ImageField, readFileValues } from '@object-ui/fields';
import type { FieldMetadata } from '@object-ui/types';

/**
 * Whether a section that asks for large pictures has any to draw for this
 * field: an image or a signature with at least one file in it. An `avatar` is
 * neither: it is a mark beside a name.
 */
export function holdsLargeImages(type: string | undefined, value: unknown): boolean {
  return (type === 'image' || type === 'signature') && readFileValues(value, '').some((view) => view.url);
}

/** Read-only, `ImageField` never calls its `onChange`; its contract asks for one. */
const ignoreReadOnlyChange = (): void => {};

/**
 * A click on a picture opens it and is not a click on the row, which would
 * copy the value or open its editor. The opened picture is a portal: a click
 * in it reaches this handler from outside the element.
 */
const keepPictureClicks = (event: React.MouseEvent<HTMLElement>): void => {
  const target = event.target as Element;
  if (target.closest('button, a') || !event.currentTarget.contains(target)) event.stopPropagation();
};

/**
 * The pictures of one field, every one of them, whole, two in a row: the face
 * of `imageSize: 'large'` on a detail section (objectstack#45681).
 *
 * It is the read display of the field's own widget, as a long text and a code
 * field have in this grid, so a click opens the picture among the others and a
 * file the reader may not open keeps its lock. The widget draws 80 px tiles
 * and takes no size, so the size is set here, on the elements it draws.
 *
 * - Two columns at every width: a sheet of paper is not as wide as the window,
 *   and a breakpoint would lay the sheet out otherwise than its preview.
 * - A picture keeps its proportions and is not drawn larger than it is. Its
 *   height is capped, so that two rows fit on an A4 sheet.
 * - A picture that does not fit on the rest of a sheet moves to the next one.
 */
export function LargeImages({ field, value }: { field: FieldMetadata; value: unknown }): React.ReactElement {
  return (
    <div
      data-large-images=""
      onClick={keepPictureClicks}
      className={cn(
        '[&>div]:grid [&>div]:grid-cols-2 [&>div]:items-start [&>div]:gap-3',
        '[&_button]:min-w-0 [&_button]:justify-self-start [&_button]:break-inside-avoid',
        '[&_img]:h-auto [&_img]:w-auto [&_img]:max-h-[28rem] [&_img]:max-w-full [&_img]:object-contain',
      )}
    >
      <ImageField field={field as never} value={value} onChange={ignoreReadOnlyChange} readonly />
    </div>
  );
}
