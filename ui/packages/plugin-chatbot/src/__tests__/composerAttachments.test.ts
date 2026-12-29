/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from 'vitest';
import { CHAT_COMPOSER_ACCEPTED_FILE_TYPES, sortComposerFiles } from '../core';

const limits = { acceptedFileTypes: CHAT_COMPOSER_ACCEPTED_FILE_TYPES, maxFileSize: 10 };
const file = (name: string, type: string, size = 1) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe("sortComposerFiles: a native pick sorted the way the composer's PromptInput sorts one", () => {
  it('admits by extension (case-insensitive) and by MIME prefix, and refuses the rest as accept', () => {
    const sheet = file('Deals.CSV', '');
    const photo = file('receipt', 'image/png');
    const pdf = file('contract.pdf', 'application/pdf');
    const { accepted, refusals } = sortComposerFiles([sheet, pdf, photo], limits);
    expect(accepted).toEqual([sheet, photo]);
    expect(refusals).toEqual([expect.objectContaining({ code: 'accept', files: [pdf] })]);
  });

  it('refuses an admitted file over the limit as max_file_size; a refused type is not also sized', () => {
    const big = file('scan.png', 'image/png', 11);
    const bigPdf = file('big.pdf', 'application/pdf', 11);
    const atLimit = file('notes.txt', 'text/plain', 10);
    const { accepted, refusals } = sortComposerFiles([big, bigPdf, atLimit], limits);
    expect(accepted).toEqual([atLimit]);
    expect(refusals.map((r) => [r.code, r.files])).toEqual([
      ['accept', [bigPdf]],
      ['max_file_size', [big]],
    ]);
  });

  it('an empty accept list admits every type', () => {
    const pdf = file('contract.pdf', 'application/pdf');
    expect(sortComposerFiles([pdf], { acceptedFileTypes: '', maxFileSize: 10 })).toEqual({ accepted: [pdf], refusals: [] });
  });
});
