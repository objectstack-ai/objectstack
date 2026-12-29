/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46000: every face of a `file` value draws the icon of its type:
 * the form's row, the line grid's chip, and the link the record page and list
 * cells share. An image keeps its thumbnail, a restricted file its lock.
 */
import * as React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { FileCellRenderer } from '../index';
import { FileCell, FileField } from '../widgets/FileField';

afterEach(() => cleanup());

const file = (id: string, name: string, mimeType: string) => ({
  id, name, mimeType, size: 2048, url: `/api/v1/storage/files/${id}`,
});
const VALUE = [
  file('f1', 'contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
  file('f2', 'pitch.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'),
  file('f3', 'invoice.pdf', 'application/pdf'),
  file('f4', 'letter.docx', 'application/octet-stream'),
  file('f5', 'model.step', 'model/step'),
];
const KINDS = ['word', 'presentation', 'pdf', 'word', 'other'];
const PHOTO = file('f6', 'photo.png', 'image/png');
const RESTRICTED = { id: 'f7', metadataRefused: true };

const field = { name: 'files', label: 'Files', type: 'file', multiple: true } as React.ComponentProps<typeof FileField>['field'];
const kindsOf = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-file-kind]'), (icon) => icon.getAttribute('data-file-kind'));

const FACES: ReadonlyArray<readonly [string, (value: unknown) => React.ReactElement]> = [
  ['the form row', (value) => <FileField field={field} value={value} onChange={vi.fn()} />],
  ['the line grid chip', (value) => <FileCell value={value} multiple onChange={vi.fn()} />],
];

describe.each(FACES)('file type icons on %s (objectstack#46000)', (_face, face) => {
  it('one icon per file, by its type', () => {
    const { container } = render(face(VALUE));
    expect(kindsOf(container)).toEqual(KINDS);
  });

  it('an image keeps its thumbnail and a restricted file its lock', () => {
    const { container } = render(face([PHOTO, RESTRICTED]));
    expect(kindsOf(container)).toEqual([]);
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(container.querySelectorAll('svg.lucide-lock')).toHaveLength(1);
  });
});

describe('file type icons on the file link (objectstack#46000)', () => {
  const cell = (value: unknown) =>
    render(<FileCellRenderer value={value} field={{ ...field, multiple: false } as never} />).container;

  it('the link of a single value carries the icon of its type', () => {
    expect(VALUE.map((value) => { const kinds = kindsOf(cell(value)); cleanup(); return kinds; })).toEqual(KINDS.map((k) => [k]));
  });

  it('a restricted file keeps its lock', () => {
    const container = cell(RESTRICTED);
    expect(kindsOf(container)).toEqual([]);
    expect(container.querySelectorAll('svg.lucide-lock')).toHaveLength(1);
  });
});
