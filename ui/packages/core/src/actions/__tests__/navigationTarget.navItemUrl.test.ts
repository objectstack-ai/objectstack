/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An app navigation address opens only http, https, mailto or an in-app path
 * (`classifyNavItemUrl`). The spec refuses the same set at publish
 * (`UrlNavItemSchema.url`); this is the console half, so an address stored
 * before that refusal is never opened either. It is the runner's
 * `classifyNavigationTarget` answer minus a `./` path.
 */

import { describe, it, expect } from 'vitest';
import { classifyNavigationTarget, classifyNavItemUrl } from '../navigationTarget';

describe('classifyNavItemUrl: what an app navigation address may open', () => {
  it.each([
    ['https://help.example.com/service', 'web'],
    ['http://intranet.example.com', 'web'],
    ['HTTPS://example.com', 'web'],
    ['mailto:support@example.com', 'mail'],
    ['MAILTO:support@example.com', 'mail'],
    ['/apps/setup/system/settings/company', 'path'],
    ['/organizations?manage=1', 'path'],
    ['/api/v1/cloud/environments/production/detail', 'path'],
  ] as const)('ADMITS %s as %s', (url, kind) => {
    expect(classifyNavItemUrl(url)).toBe(kind);
  });

  it.each([
    ['javascript:', 'javascript:void(0)'],
    ['JAVASCRIPT: in upper case', 'JAVASCRIPT:void(0)'],
    ['a leading space', ' javascript:void(0)'],
    ['a leading control character', '\u0001javascript:void(0)'],
    ['a tab inside the scheme', 'java\tscript:void(0)'],
    ['data:', 'data:text/plain,hello'],
    ['vbscript:', 'vbscript:msgbox'],
    ['tel:', 'tel:+15550100'],
    ['a protocol-relative //host', '//example.com/x'],
    ['a backslash after the slash', '/\\example.com'],
    ['https without the //', 'https:example.com'],
    ['a ./ path', './thanks'],
    ['a template', '${ctx.origin}/x'],
    ['a bare relative target', 'thanks'],
    ['the empty string', ''],
    ['no value', undefined],
    ['a non-string', 42],
  ])('REFUSES %s', (_name, url) => {
    expect(classifyNavItemUrl(url)).toBeNull();
  });

  it('is the runner classifier minus a `./` path, and nothing else', () => {
    const samples = ['https://x.example', 'mailto:a@b.example', '/x', './x', 'javascript:x', '//x', 'tel:1', ''];
    for (const url of samples) {
      const runner = classifyNavigationTarget(url);
      expect(classifyNavItemUrl(url), url).toBe(url.startsWith('./') ? null : runner);
    }
  });
});
