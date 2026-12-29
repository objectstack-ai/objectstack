/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `rows` sizes the INLINE editor of both long-text widgets (objectui#6140).
 *
 * The read (`richField?.rows || 8` / `textareaField?.rows || 4`) predates this
 * card; what the card changed is the CONTRACT — `rows` became a declared
 * member of `MarkdownFieldMetadata` and `HtmlFieldMetadata` (maintainer
 * 2026-08-25, Option A, aligning the `TextareaFieldMetadata` precedent), so
 * the field literals below carry it under the excess-property check rather
 * than through a cast. The `richtext` registry key resolves to the same
 * widget (objectui#5498) and now has a union member of its own too
 * (`RichtextFieldMetadata`, objectui#7083), so all three literals here are
 * annotated and this file holds no `as` at all — the deliberate cast that used
 * to sit on the richtext case WAS the only evidence that the third key had no
 * declarable face, and it went with the gap it recorded.
 *
 * Direction of the DOM assertion: `rows` lands on the HTML `rows` attribute of
 * the inline `<Textarea>`; the fullscreen dialog deliberately ignores it
 * (`rows={fullHeight ? undefined : rows}`), pinned by the fullscreen tests.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type {
  HtmlFieldMetadata,
  MarkdownFieldMetadata,
  RichtextFieldMetadata,
  TextareaFieldMetadata,
} from '@object-ui/types';

import { RichTextField, RichTextSourceField } from '../RichTextField';
// Module scope: `richtext`'s formatted editor sits behind `import()` (objectstack#40012).
import { minHeightClassForRows } from '../rich-text-editor/RichTextEditor.js';
import '../rich-text-editor/MarkdownEditor.js';
import { TextAreaField } from '../TextAreaField';

describe('RichTextField — declared `rows` sizes the inline editor (#6140)', () => {
  it('markdown: an authored rows is the visual editor\'s minimum height (objectstack#40474)', async () => {
    const field: MarkdownFieldMetadata = { type: 'markdown', name: 'notes', rows: 12 };
    render(<RichTextField value="# hi" onChange={() => {}} field={field} />);
    const editor = await screen.findByRole('textbox');
    expect(editor).toHaveAttribute('contenteditable', 'true');
    expect(editor).toHaveClass(minHeightClassForRows(12));
  });

  it('html: an authored rows lands on the textarea', () => {
    const field: HtmlFieldMetadata = { type: 'html', name: 'body', rows: 6 };
    render(<RichTextField value="<p>hi</p>" onChange={() => {}} field={field} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('rows', '6');
  });

  it('richtext: the third registry key of the same widget honours rows too, as the formatted editor\'s minimum height (objectstack#40012)', async () => {
    const field: RichtextFieldMetadata = { type: 'richtext', name: 'doc', rows: 10 };
    render(<RichTextField value="<p>hi</p>" onChange={() => {}} field={field} />);
    const editor = await screen.findByRole('textbox');
    expect(editor).toHaveAttribute('contenteditable', 'true');
    expect(editor).toHaveClass(minHeightClassForRows(10));
    expect(minHeightClassForRows(10)).not.toBe(minHeightClassForRows(8));
  });

  it('richtext: the grid cell panel\'s source editor lands rows on the textarea', () => {
    const field: RichtextFieldMetadata = { type: 'richtext', name: 'doc', rows: 10 };
    render(<RichTextSourceField value="<p>hi</p>" onChange={() => {}} field={field} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('rows', '10');
  });

  it('defaults to 8 rows when the key is omitted', () => {
    const field: HtmlFieldMetadata = { type: 'html', name: 'notes' };
    render(<RichTextField value="" onChange={() => {}} field={field} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('rows', '8');
  });
});

describe('TextAreaField — the precedent widget, same key, same channel', () => {
  it('an authored rows lands on the textarea', () => {
    const field: TextareaFieldMetadata = { type: 'textarea', name: 'summary', rows: 9 };
    render(<TextAreaField value="" onChange={() => {}} field={field} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('rows', '9');
  });

  it('defaults to 4 rows when the key is omitted', () => {
    const field: TextareaFieldMetadata = { type: 'textarea', name: 'summary' };
    render(<TextAreaField value="" onChange={() => {}} field={field} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('rows', '4');
  });
});
