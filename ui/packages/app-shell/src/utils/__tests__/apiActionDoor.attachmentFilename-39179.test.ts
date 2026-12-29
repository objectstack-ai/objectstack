/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39179 item 10 — the name a saved file takes is read from the
 * `Content-Disposition` value as RFC 6266 parameters, so a quoted `filename`
 * whose own text holds `; filename*=` names that text and never a second
 * parameter. A real `filename*` parameter still wins over `filename`.
 */

import { describe, it, expect } from 'vitest';
import { attachmentFilename } from '../apiActionDoor';

/**
 * The print route's header (`pdfContentDisposition` in
 * `@objectstack/service-print`), restated: an ASCII `filename=` fallback in
 * which every character outside printable ASCII and `"` and `\` become `_`,
 * then the RFC 5987 `filename*=UTF-8''…` form.
 */
function routeDisposition(name: string): string {
  const asciiFallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

describe('attachmentFilename reads quoted strings as RFC 6266 does (objectstack#39179)', () => {
  it('a requested name holding `; filename*=` is saved under that name, never under the token inside the fallback', () => {
    const name = "报价; filename*=UTF-8''evil.exe; y.pdf";
    expect(attachmentFilename(routeDisposition(name))).toBe(name);
  });

  it('a requested name holding `;filename*=` with no charset is saved under that name, never under its ASCII fallback', () => {
    const name = '报价;filename*=x.pdf';
    expect(attachmentFilename(routeDisposition(name))).toBe(name);
  });

  it('a quoted `filename` holding the token, with no `filename*` at all, names its own text', () => {
    expect(attachmentFilename("attachment; filename=\"a; filename*=UTF-8''evil.exe; b.pdf\"")).toBe(
      "a; filename*=UTF-8''evil.exe; b.pdf",
    );
  });

  it('round-trips the names the route is given', () => {
    for (const name of ['INV-0001.pdf', '报价单.pdf', '发票 INV-1.pdf', "it's (1) 100%.pdf", 'a;b.pdf', 'say "hi".pdf']) {
      expect(attachmentFilename(routeDisposition(name)), name).toBe(name);
    }
  });

  it('a real `filename*` parameter wins over `filename`, whichever comes first', () => {
    expect(attachmentFilename("attachment; filename=\"invoice.pdf\"; filename*=UTF-8''%E5%8F%91%E7%A5%A8.pdf")).toBe('发票.pdf');
    expect(attachmentFilename("attachment; filename*=UTF-8''%E5%8F%91%E7%A5%A8.pdf; filename=\"invoice.pdf\"")).toBe('发票.pdf');
    expect(attachmentFilename("ATTACHMENT; FILENAME*=utf-8'en'%E5%8F%91%E7%A5%A8.pdf")).toBe('发票.pdf');
  });

  it('falls back to `filename` when `filename*` is malformed, and to `download` when neither names a file', () => {
    expect(attachmentFilename("attachment; filename=\"plain.pdf\"; filename*=UTF-8''%E5%ZZ.pdf")).toBe('plain.pdf');
    expect(attachmentFilename('attachment; filename="plain.pdf"; filename*=no-quotes.pdf')).toBe('plain.pdf');
    expect(attachmentFilename('attachment; filename=report.csv')).toBe('report.csv');
    expect(attachmentFilename('attachment; filename="a\\"b.pdf"')).toBe('a"b.pdf');
    expect(attachmentFilename('attachment')).toBe('download');
    expect(attachmentFilename('attachment; filename=""')).toBe('download');
    expect(attachmentFilename(null)).toBe('download');
  });

  it('keeps a path separator out of the saved name', () => {
    expect(attachmentFilename("attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd")).toBe('.._.._etc_passwd');
  });
});
