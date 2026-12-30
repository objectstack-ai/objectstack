// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { formatBaseUrlFix, formatDifferingBaseUrlNotice } from './public-address-notice.js';

const BASE = 'https://base.example.com';

describe('formatBaseUrlFix', () => {
  it.each(['OS_AUTH_URL', 'BETTER_AUTH_URL'] as const)('%s: set OS_BASE_URL and remove the older name', (name) => {
    const text = formatBaseUrlFix(name);
    expect(text).toContain('Fix: set OS_BASE_URL');
    expect(text).toContain(`remove the variable ${name}`);
  });

  it.each(['OS_BASE_URL', null] as const)('%s: names no older variable', (name) => {
    const text = formatBaseUrlFix(name);
    expect(text).toContain('Fix: set OS_BASE_URL');
    expect(text).not.toContain('AUTH_URL');
  });
});

describe('formatDifferingBaseUrlNotice', () => {
  it.each(['OS_AUTH_URL', 'BETTER_AUTH_URL'] as const)('%s names another address: says which one is used and what to remove', (name) => {
    const text = formatDifferingBaseUrlNotice({ [name]: 'https://auth.example.com/', OS_BASE_URL: BASE }) ?? '';
    expect(text).toContain(`OS_BASE_URL (${BASE}) is ignored`);
    expect(text).toContain('built under https://auth.example.com.');
    expect(text).toContain(`remove ${name}.`);
  });

  it.each([
    ['only OS_BASE_URL', { OS_BASE_URL: BASE }],
    ['only OS_AUTH_URL', { OS_AUTH_URL: BASE }],
    ['none', {}],
    ['one address in two spellings', { OS_AUTH_URL: 'HTTPS://Base.Example.com:443/', OS_BASE_URL: BASE }],
    ['an unusable older name, which another diagnostic reports', { OS_AUTH_URL: '', OS_BASE_URL: BASE }],
  ])('%s: silent', (_label, env) => {
    expect(formatDifferingBaseUrlNotice(env)).toBeNull();
  });
});
