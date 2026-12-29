/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46000: a file's kind, and that every kind is drawn with its own
 * shape. The shape is what tells the kinds apart; the colour only repeats it.
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { FileTypeIcon, fileTypeKind, type FileTypeKind } from '../custom/file-type-icon';

const OOXML = 'application/vnd.openxmlformats-officedocument';

/** One stored file per kind, as a browser uploads it. */
const FILES: ReadonlyArray<readonly [name: string, type: string, kind: FileTypeKind]> = [
  ['contract.docx', `${OOXML}.wordprocessingml.document`, 'word'],
  ['budget.xlsx', `${OOXML}.spreadsheetml.sheet`, 'spreadsheet'],
  ['pitch.pptx', `${OOXML}.presentationml.presentation`, 'presentation'],
  ['invoice.pdf', 'application/pdf', 'pdf'],
  ['photo.png', 'image/png', 'image'],
  ['drawings.zip', 'application/zip', 'archive'],
  ['call.mp3', 'audio/mpeg', 'audio'],
  ['demo.mp4', 'video/mp4', 'video'],
  ['notes.txt', 'text/plain', 'text'],
  ['model.step', 'model/step', 'other'],
];

describe('fileTypeKind (objectstack#46000)', () => {
  it.each(FILES)('%s (%s) is %s', (name, type, kind) => {
    expect(fileTypeKind(type, name)).toBe(kind);
  });

  it.each([
    ['application/msword', 'word'],
    ['application/rtf', 'word'],
    ['text/rtf', 'word'],
    ['application/vnd.oasis.opendocument.text', 'word'],
    ['application/vnd.ms-excel', 'spreadsheet'],
    ['application/vnd.ms-excel.sheet.macroEnabled.12', 'spreadsheet'],
    ['text/csv; charset=utf-8', 'spreadsheet'],
    ['application/vnd.ms-powerpoint', 'presentation'],
    ['application/wps-office.wps', 'word'],
    ['application/kset', 'spreadsheet'],
    ['application/wps-office.dps', 'presentation'],
    ['application/x-zip-compressed', 'archive'],
    ['application/json', 'text'],
    ['application/ld+json', 'text'],
    ['application/atom+xml; charset=utf-8', 'text'],
    ['image/svg+xml', 'image'],
    ['model/x3d+xml', 'other'],
    ['IMAGE/JPEG', 'image'],
  ] as const)('the type alone: %s is %s', (type, kind) => {
    expect(fileTypeKind(type)).toBe(kind);
  });

  it('the extension decides when the type is missing or unspecific', () => {
    for (const type of [undefined, null, '', 'application/octet-stream', 'binary/octet-stream']) {
      for (const [name, , kind] of FILES) expect(fileTypeKind(type, name), `${type} ${name}`).toBe(kind);
      expect(fileTypeKind(type, 'Q3 REPORT.DOCX')).toBe('word');
      expect(fileTypeKind(type, 'backup.tar.gz')).toBe('archive');
      expect(fileTypeKind(type, '公文.wps')).toBe('word');
      expect(fileTypeKind(type, '台账.et')).toBe('spreadsheet');
      expect(fileTypeKind(type, '汇报.dps')).toBe('presentation');
    }
  });

  it('the type wins over the name when it says something', () => {
    expect(fileTypeKind('application/pdf', 'contract.docx')).toBe('pdf');
    expect(fileTypeKind('application/x-unlisted', 'contract.docx')).toBe('other');
  });

  it('a .wps file recorded as Microsoft Works, as the common MIME tables do, is a Word file', () => {
    expect(fileTypeKind('application/vnd.ms-works', '公文.wps')).toBe('word');
  });

  it('no type and no known extension is other', () => {
    for (const name of [undefined, null, '', 'File', 'README', 'archive.', 'part.sldprt', 'x.constructor']) {
      expect(fileTypeKind(undefined, name), String(name)).toBe('other');
    }
  });
});

describe('FileTypeIcon (objectstack#46000)', () => {
  const draw = (type: string, name: string, className?: string) =>
    render(<FileTypeIcon mimeType={type} name={name} className={className} />).container.querySelector('svg')!;

  it('draws ten kinds with ten shapes', () => {
    const shapes = FILES.map(([name, type, kind]) => {
      const icon = draw(type, name);
      expect(icon).toHaveAttribute('data-file-kind', kind);
      return icon.innerHTML;
    });
    expect(new Set(shapes).size).toBe(FILES.length);
  });

  it('is hidden from assistive tech, and takes a size from its host', () => {
    const icon = draw('application/pdf', 'invoice.pdf', 'size-3');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon).toHaveClass('size-3', 'shrink-0');
    expect(icon).not.toHaveClass('size-4');
  });
});
