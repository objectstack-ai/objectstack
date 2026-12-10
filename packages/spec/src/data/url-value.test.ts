// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { isBareDomainUrl, normalizeUrlFieldValue, URL_FIELD_DEFAULT_SCHEME } from './url-value';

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

  it('stores https, never http', () => {
    expect(URL_FIELD_DEFAULT_SCHEME).toBe('https://');
  });
});
