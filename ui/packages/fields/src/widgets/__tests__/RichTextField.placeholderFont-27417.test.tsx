/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack-ai/objectstack#27417 — the markdown / html / richtext editor's
 * placeholder is prose, not source.
 *
 * The textarea is `font-mono` because what a person types into it is markdown
 * or HTML source. Its placeholder inherited the same face, so a public form's
 * "Describe your request" read as code. The placeholder now takes the sans
 * stack and the typed source keeps mono.
 *
 * jsdom computes no `::placeholder` style, so this pins the utility pair on
 * the control; the computed `font-family` of the placeholder was measured in
 * real Chromium on the console's public form page (the PR's Verification).
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { HtmlFieldMetadata, MarkdownFieldMetadata, RichtextFieldMetadata } from '@object-ui/types';

import { RichTextField, RichTextSourceField } from '../RichTextField';

// `richtext` and `markdown` are read through their SOURCE editor (the grid cell
// panel's, and the formatted editor's fallback and source mode): the formatted
// editor itself draws prose, not source, so it has no mono stack to keep
// (objectstack#40012, objectstack#40474).
const FIELDS: Array<MarkdownFieldMetadata | HtmlFieldMetadata | RichtextFieldMetadata> = [
  { type: 'markdown', name: 'notes', placeholder: 'Describe your request' },
  { type: 'html', name: 'body', placeholder: 'Describe your request' },
  { type: 'richtext', name: 'doc', placeholder: 'Describe your request' },
];

describe('RichTextField — the placeholder takes the sans stack, the source stays mono (#27417)', () => {
  it.each(FIELDS.map((f) => [f.type, f] as const))('%s', (type, field) => {
    const Widget = type === 'html' ? RichTextField : RichTextSourceField;
    render(<Widget value="" onChange={() => {}} field={field} />);
    const box = screen.getByPlaceholderText('Describe your request');
    expect(box).toHaveClass('placeholder:font-sans');
    expect(box).toHaveClass('font-mono');
  });
});
