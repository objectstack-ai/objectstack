/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40630 — the url field's read-only link and client-side check
 * read the spec's rule:
 *  - the url cell renderer (list and detail views, through
 *    `getCellRenderer('url')`) links a stored bare domain to its `https://`
 *    form, and links only http(s) values and same-origin root-relative paths
 *    (`/api/…`, not `//host`): anything else prints as text;
 *  - `buildValidationRules` gives a url field the server's accept set after
 *    the bare-domain rule — the pattern the record form and the inline grid
 *    both check — so it accepts what the server accepts and refuses
 *    `not a url`.
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import * as React from 'react';
import { buildValidationRules, getCellRenderer } from '../index';

const UrlCellRenderer = getCellRenderer('url');

function renderUrlCell(value: unknown) {
  return render(<UrlCellRenderer value={value} field={{ name: 'site', type: 'url' } as never} />);
}

describe('url cell renderer — links only http(s) values and same-origin paths (objectstack#40630)', () => {
  it('a stored bare domain links to its https form, and shows the stored text', () => {
    const { container } = renderUrlCell('acme.example');
    const anchor = container.querySelector('a');
    expect(anchor).not.toBeNull();
    expect(anchor).toHaveAttribute('href', 'https://acme.example');
    expect(anchor).toHaveAttribute('target', '_blank');
    expect(anchor).toHaveAttribute('rel', 'noopener noreferrer');
    expect(anchor).toHaveTextContent('acme.example');
  });

  it.each(['https://acme.example/a?q=1', 'http://acme.example', '/api/v1/storage/files/1'])('%j links to itself', (value) => {
    const anchor = renderUrlCell(value).container.querySelector('a');
    expect(anchor).toHaveAttribute('href', value);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'JAVASCRIPT:alert(1)',
    'ftp://files.acme.example/a.txt',
    // protocol-relative: another origin
    '//evil.example/a.png',
    // browsers read `/\host` as `//host`, and drop a tab inside a URL
    '/\\evil.example',
    '/\t/evil.example',
    'not a url',
    // an http(s) URL later in the value does not make it one: the guard
    // reads the start of the value
    'javascript:alert(1)//https://x.example',
    'ftp://h/https://x',
    'data:text/html,http://x.example',
  ])('%j renders as text, with no anchor', (value) => {
    const { container } = renderUrlCell(value);
    expect(container.querySelector('a')).toBeNull();
    // raw textContent: `toHaveTextContent` collapses the tab row's whitespace
    expect(container.textContent).toContain(value);
  });
});

describe('buildValidationRules — a url field checks the server accept set (objectstack#40630)', () => {
  const pattern: RegExp = buildValidationRules({ type: 'url', name: 'site' }).pattern.value;

  it.each([
    'acme.example',
    'www.acme.example/path?q=1',
    'https://acme.example',
    'ftp://x',
    '/api/v1/storage/files/1',
    'data:image/png;base64,iVBORw0KGgo',
    'blob:https://app.example/8f3c-1a2b',
    '  https://acme.example  ',
  ])('accepts %j, as the server does', (value) => {
    expect(pattern.test(value)).toBe(true);
  });

  it.each(['not a url', 'notaurl', 'javascript:alert(1)', 'bob@acme.example', ' https://acme.example/a b '])(
    'refuses %j, as the server does',
    (value) => {
      expect(pattern.test(value)).toBe(false);
    },
  );

  it('keeps its localized message key', () => {
    expect(buildValidationRules({ type: 'url', name: 'site' }).pattern.messageKey).toBe('validation.url');
  });
});
