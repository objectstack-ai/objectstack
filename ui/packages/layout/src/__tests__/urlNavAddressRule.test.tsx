/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An app navigation address opens only http, https, mailto or an in-app path.
 *
 * `resolveHref`, case `url`, asks `classifyNavItemUrl` (`@object-ui/core`) and
 * answers `{ href: '#', external: false }` for any other stored value, so no
 * opener that reads it (the sidebar row, the phone bottom bar, the `nav:menu`
 * block, the design-mode menu, pinned rows, the search results page, the
 * account menu, the command palette and Studio's app preview) is handed that
 * address. The spec refuses the same set at publish (`UrlNavItemSchema.url`).
 *
 * The pins:
 *
 * 1. `resolveHref` answers `#` for every address outside the rule, `_blank`
 *    included, and keeps every admitted address as before (CONTROL).
 * 2. The sidebar row and the bottom-bar tab draw such an entry with `#`: no
 *    `href` names the stored address, and no new tab is opened.
 * 3. `resolveHref` reads the rule from `@object-ui/core` and keeps no scheme
 *    list of its own.
 */

import { describe, it, expect } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { AppSchemaRenderer } from '../AppSchemaRenderer';
import { resolveHref } from '../NavigationRenderer';

const BASE = '/apps/crm';

const urlItem = (id: string, label: string, url: string, target?: '_blank' | '_self'): NavigationItem => ({
  id,
  type: 'url',
  label,
  url,
  ...(target ? { target } : {}),
});

const OUTSIDE = [
  'javascript:void(0)',
  'JAVASCRIPT:void(0)',
  ' javascript:void(0)',
  'java\tscript:void(0)',
  'data:text/plain,hello',
  'vbscript:msgbox',
  'tel:+15550100',
  '//example.com/x',
  '/\\example.com',
  './thanks',
  'thanks',
  '',
];

describe('resolveHref: a url entry outside the navigation address rule resolves to no link', () => {
  it.each(OUTSIDE)('%j → #, in the same tab or a new one', (url) => {
    expect(resolveHref(urlItem('n', 'N', url), BASE)).toEqual({ href: '#', external: false });
    expect(resolveHref(urlItem('n', 'N', url, '_blank'), BASE)).toEqual({ href: '#', external: false });
  });

  it.each([
    ['https://help.example.com', '_blank', { href: 'https://help.example.com', external: true }],
    ['https://status.example.com', undefined, { href: 'https://status.example.com', external: false }],
    ['mailto:support@example.com', undefined, { href: 'mailto:support@example.com', external: false }],
    ['/apps/crm/page/home', undefined, { href: '/apps/crm/page/home', external: false }],
    ['/api/v1/x', undefined, { href: '/api/v1/x', external: false, server: true }],
  ] as const)('CONTROL: %s resolves as before', (url, target, expected) => {
    expect(resolveHref(urlItem('n', 'N', url, target), BASE)).toEqual(expected);
  });
});

describe('the sidebar row and the bottom-bar tab never link to an address outside the rule', () => {
  it.each([['_self', undefined], ['_blank', '_blank' as const]])('target %s', (_name, target) => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppSchemaRenderer
          schema={{
            type: 'app',
            name: 'crm',
            title: 'CRM',
            navigation: [urlItem('bad', 'Bad link', 'javascript:void(0)', target), urlItem('good', 'Good link', 'https://help.example.com', target)],
          }}
          basePath={BASE}
          mobileNavMode="bottom_nav"
        >
          <div />
        </AppSchemaRenderer>
      </MemoryRouter>,
    );
    const anchors = Array.from(container.querySelectorAll('a'));
    const bad = anchors.filter((a) => a.textContent === 'Bad link');
    // One in the sidebar, one in the bottom bar.
    expect(bad.length).toBe(2);
    for (const a of bad) {
      expect(a.getAttribute('href')).not.toMatch(/script/i);
      expect(a.getAttribute('target')).toBeNull();
    }
    // CONTROL: the admitted entry still links to its address.
    const good = anchors.filter((a) => a.textContent === 'Good link');
    expect(good.length).toBe(2);
    for (const a of good) expect(a.getAttribute('href')).toBe('https://help.example.com');
    expect(anchors.every((a) => !/^\s*javascript:/i.test(a.getAttribute('href') ?? ''))).toBe(true);
  });
});

describe('one rule', () => {
  it('resolveHref asks `classifyNavItemUrl` from @object-ui/core and keeps no scheme list of its own', () => {
    const HERE = __dirname;
    const src = readFileSync(resolve(HERE, '../NavigationRenderer.tsx'), 'utf8');
    expect(src).toMatch(/import \{[^}]*\bclassifyNavItemUrl\b[^}]*\} from '@object-ui\/core'/);
    const urlCase = src.slice(src.indexOf("case 'url': {"), src.indexOf("case 'component': {"));
    expect(urlCase).toMatch(/classifyNavItemUrl\(item\.url\) === null\) return \{ href: '#', external: false \}/);
    // No prefix test or pattern of its own: the answer is the shared classifier's.
    expect(urlCase).not.toMatch(/startsWith\(|\.test\(/);
  });
});
