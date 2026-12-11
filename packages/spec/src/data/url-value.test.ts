// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  isBareDomainUrl,
  normalizeUrlFieldValue,
  URL_FIELD_ACCEPTED_VALUE_RE,
  URL_FIELD_DEFAULT_SCHEME,
  URL_FIELD_STORED_VALUE_RE,
} from './url-value';

describe('normalizeUrlFieldValue — the url field bare-domain rule', () => {
  it.each([
    ['acme.example', 'https://acme.example'],
    ['www.acme.example', 'https://www.acme.example'],
    ['www.acme.example/path', 'https://www.acme.example/path'],
    ['acme.example/a/b?q=1#frag', 'https://acme.example/a/b?q=1#frag'],
    ['acme.example?q=1', 'https://acme.example?q=1'],
    ['acme.example:8080', 'https://acme.example:8080'],
    ['acme.example:8080/x', 'https://acme.example:8080/x'],
    ['  acme.example  ', 'https://acme.example'],
    ['sub-domain.acme.co.uk', 'https://sub-domain.acme.co.uk'],
    ['例子.中国', 'https://例子.中国'],
    ['192.168.0.1', 'https://192.168.0.1'],
    ['192.168.0.1:3000/admin', 'https://192.168.0.1:3000/admin'],
  ])('prefixes the bare domain %j', (written, stored) => {
    expect(normalizeUrlFieldValue(written)).toBe(stored);
    expect(isBareDomainUrl(written.trim())).toBe(true);
  });

  // Every shape the record validator's url pattern accepts today is left
  // exactly as written — the rule only ever reaches values it refused.
  it.each([
    'https://acme.example',
    'http://acme.example/path',
    'ftp://x',
    'libsql://db.turso.io',
    'a.b://x',
    '/api/v1/storage/files/1',
    '//cdn.example/a.png',
    'data:image/png;base64,iVBORw0KGgo',
    'blob:https://app.example/8f3c-1a2b',
  ])('leaves the already-valid %j unchanged', (value) => {
    expect(normalizeUrlFieldValue(value)).toBe(value);
  });

  // Not host-shaped: left as written, for the validator to refuse.
  it.each([
    'not a url',
    'notaurl',
    'javascript:alert(1)',
    'javascript://acme.example/%0aalert(1)',
    'data:text/html,hi',
    'mailto:bob@acme.example',
    'bob@acme.example',
    '3.14',
    '1.2.3',
    'acme.',
    '.acme',
    'acme..example',
    'acme.example:port',
    'acme.example foo',
    'localhost',
    'localhost:3000',
    '',
    '   ',
  ])('leaves %j unchanged', (value) => {
    expect(normalizeUrlFieldValue(value)).toBe(value);
  });

  // A stored value with surrounding whitespace (a pasted URL) is trimmed; the
  // whitespace inside a value is never touched.
  it.each([
    ['  https://acme.example  ', 'https://acme.example'],
    [' http://acme.example/path', 'http://acme.example/path'],
    ['ftp://x\n', 'ftp://x'],
    ['\t/api/v1/storage/files/1 ', '/api/v1/storage/files/1'],
    [' data:image/png;base64,iVBORw0KGgo ', 'data:image/png;base64,iVBORw0KGgo'],
  ])('trims the surrounding whitespace of %j', (written, stored) => {
    expect(normalizeUrlFieldValue(written)).toBe(stored);
  });

  it.each([' https://acme.example/a b ', 'https://acme .example', ' not a url ', ' javascript:alert(1) '])(
    'leaves %j, whitespace inside, unchanged',
    (value) => {
      expect(normalizeUrlFieldValue(value)).toBe(value);
    },
  );

  it('stores https, never http', () => {
    expect(URL_FIELD_DEFAULT_SCHEME).toBe('https://');
  });
});

// The client's accept rule is the server's verdict after the rule, as one
// RegExp: accepted ⇔ the stored-value pattern matches the normalized value.
describe('URL_FIELD_ACCEPTED_VALUE_RE — the server accept set, after the rule', () => {
  const accepted = [
    'acme.example',
    '  acme.example  ',
    ' https://acme.example',
    'https://acme.example ',
    '\t/api/v1/storage/files/1\n',
    'www.acme.example/path?q=1',
    'acme.example:8080',
    '192.168.0.1:3000/admin',
    '例子.中国',
    'https://acme.example',
    'HTTP://ACME.EXAMPLE',
    'ftp://x',
    'libsql://db.turso.io',
    '/api/v1/storage/files/1',
    '//cdn.example/a.png',
    'data:image/png;base64,iVBORw0KGgo',
    'data:text/html,x',
    'blob:https://app.example/8f3c-1a2b',
  ];
  const refused = [
    'not a url',
    'notaurl',
    'javascript:alert(1)',
    'mailto:bob@acme.example',
    'bob@acme.example',
    '3.14',
    'localhost:3000',
    ' https://acme.example/a b ',
    'https://acme .example',
    ' javascript:alert(1) ',
    '',
    '   ',
    // Non-ASCII letters that `[a-z]` case-folds to under the `u` flag (U+212A
    // Kelvin sign, U+017F long s): the server refuses them as a scheme.
    '\u212A://x',
    '\u017F://x',
  ];

  it.each(accepted)('accepts %j, as the server does', (value) => {
    expect(URL_FIELD_STORED_VALUE_RE.test(normalizeUrlFieldValue(value))).toBe(true);
    expect(URL_FIELD_ACCEPTED_VALUE_RE.test(value)).toBe(true);
  });

  it.each(refused)('refuses %j, as the server does', (value) => {
    expect(URL_FIELD_STORED_VALUE_RE.test(normalizeUrlFieldValue(value))).toBe(false);
    expect(URL_FIELD_ACCEPTED_VALUE_RE.test(value)).toBe(false);
  });

  it('the stored-value pattern alone still refuses a bare domain', () => {
    expect(URL_FIELD_STORED_VALUE_RE.test('acme.example')).toBe(false);
  });
});
