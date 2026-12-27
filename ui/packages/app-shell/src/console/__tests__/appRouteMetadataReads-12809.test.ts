// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12809 — the enumeration of route readers of the lazy metadata
 * buckets.
 *
 * `AppContent` no longer preloads `object`, `dashboard`, `report` and `page`
 * before every route. Each route waits for the buckets
 * `APP_ROUTE_METADATA_READS` declares for it, so a route missing from that
 * table would render against an empty bucket: an empty list or a "not found"
 * where a record should be. This file reads the `<Route path>` table out of
 * `AppContent.tsx` itself (both branches, nested routes joined) and fails on
 * any route the reads table does not declare, and on any row that names no
 * route. It also pins how a URL is matched to its row, ranked as `<Routes>`
 * ranks it, host routes included.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { Route } from 'react-router-dom';
import ts from 'typescript';
import {
  APP_ROUTE_METADATA_READS,
  ALL_LAZY_METADATA_TYPES,
  collectHostRoutes,
  metadataReadsForAppRoute,
  routeReadsOwnObjects,
  type AppRouteHandle,
  type LazyMetadataType,
} from '../appRouteMetadataReads';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_CONTENT = readFileSync(join(HERE, '..', 'AppContent.tsx'), 'utf8');
// Read from the source rather than imported: `AppContent` pulls the whole
// console module graph, and this pin only needs the route table's text.
const RECORD_NAMED_PAGE_ROUTE = /export const RECORD_NAMED_PAGE_ROUTE = '([^']+)'/.exec(APP_CONTENT)?.[1] ?? 'NOT FOUND';

/** Every `<Route>` path `AppContent.tsx` declares, nested paths joined. */
function declaredRoutePaths(source: string): string[] {
  const file = ts.createSourceFile('AppContent.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const attr = (attrs: ts.JsxAttributes, name: string) =>
    attrs.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(file) === name);
  const pathOf = (attrs: ts.JsxAttributes): string | null => {
    const a = attr(attrs, 'path');
    if (!a?.initializer) return null;
    if (ts.isStringLiteral(a.initializer)) return a.initializer.text;
    const expr = ts.isJsxExpression(a.initializer) ? a.initializer.expression : undefined;
    if (expr && ts.isIdentifier(expr) && expr.text === 'RECORD_NAMED_PAGE_ROUTE') return RECORD_NAMED_PAGE_ROUTE;
    throw new Error(`unreadable <Route path> at ${a.getText(file)}`);
  };
  const visit = (node: ts.Node, parent: string) => {
    let opening: ts.JsxOpeningLikeElement | null = null;
    if (ts.isJsxElement(node)) opening = node.openingElement;
    else if (ts.isJsxSelfClosingElement(node)) opening = node;
    if (opening && opening.tagName.getText(file) === 'Route') {
      const own = pathOf(opening.attributes);
      const isIndex = !!attr(opening.attributes, 'index');
      const path = own ? (parent ? `${parent}/${own}` : own) : parent;
      if (own || isIndex) out.push(path === '/' || path === '' ? '/' : path);
      if (ts.isJsxElement(node)) node.children.forEach((c) => visit(c, path));
      return;
    }
    ts.forEachChild(node, (c) => visit(c, parent));
  };
  visit(file, '');
  return out;
}

const tablePaths = new Set(APP_ROUTE_METADATA_READS.map((r) => r.path));

describe('every route AppContent declares has its metadata reads declared (objectui#12809)', () => {
  const declared = declaredRoutePaths(APP_CONTENT);

  it('the source read finds the route table (positive control)', () => {
    expect(declared).toContain(':objectName');
    expect(declared).toContain('metadata/:type/:name/history');
    expect(declared).toContain('/');
    expect(declared).toContain(RECORD_NAMED_PAGE_ROUTE);
  });

  it('no route is missing from APP_ROUTE_METADATA_READS', () => {
    expect([...new Set(declared)].filter((p) => !tablePaths.has(p))).toEqual([]);
  });

  it('no row names a route AppContent does not declare', () => {
    const declaredSet = new Set(declared);
    expect([...tablePaths].filter((p) => !declaredSet.has(p))).toEqual([]);
  });
});

describe('a URL is matched to the reads of the route that renders it (objectui#12809)', () => {
  it.each([
    ['', ['object']],
    ['account', ['object']],
    ['account/view/all', ['object']],
    ['account/record/r1', ['object', 'page']],
    ['account/record/r1/page/print', ['object', 'page']],
    ['account/record/r1/edit', ['object']],
    ['dashboard/sales', ['dashboard', 'object']],
    ['report/pipeline', ['report', 'object']],
    ['page/welcome', ['page', 'object']],
    ['metadata/object/account', ['object']],
    ['metadata/package/x', []],
    ['system/marketplace', []],
    ['account/abc123def', []],
    ['component/ns/name/deep', ALL_LAZY_METADATA_TYPES],
  ])('%s → %j', (subPath, reads) => {
    expect(metadataReadsForAppRoute(subPath as string)).toEqual(reads);
  });

  it('a host route that declares nothing waits for every bucket, ranked above the generic object routes', () => {
    const host = collectHostRoutes(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Route, { path: 'system/settings' }),
        React.createElement(
          Route,
          { path: 'docs', element: 'docs layout' },
          React.createElement(Route, { index: true }),
          React.createElement(Route, { path: ':slug' }),
        ),
      ),
    );
    expect(new Set(host.map((r) => r.path))).toEqual(new Set(['system/settings', 'docs', 'docs/:slug']));
    // Without the host routes, `system/settings` would read as the record-id
    // redirect and `docs` as an object list.
    expect(metadataReadsForAppRoute('system/settings')).toEqual([]);
    expect(metadataReadsForAppRoute('system/settings', host)).toEqual(ALL_LAZY_METADATA_TYPES);
    expect(metadataReadsForAppRoute('docs', host)).toEqual(ALL_LAZY_METADATA_TYPES);
    expect(metadataReadsForAppRoute('docs/intro', host)).toEqual(ALL_LAZY_METADATA_TYPES);
  });
});

describe('a host route declares its reads on the route itself (objectstack#42692)', () => {
  const route = (props: Record<string, unknown>, ...children: React.ReactNode[]) =>
    React.createElement(Route, props as React.ComponentProps<typeof Route>, ...children);
  const reading = (...metadataReads: LazyMetadataType[]) => ({ metadataReads }) satisfies AppRouteHandle;

  it('waits for what it declares, and a sibling that declares nothing for all four', () => {
    const host = collectHostRoutes(
      React.createElement(
        React.Fragment,
        null,
        route({ path: 'system/settings', handle: reading(), element: 'hub' }),
        route({ path: 'system/settings/:namespace', handle: reading(), element: 'page' }),
        route({ path: 'system/audit-log', handle: reading('object'), element: 'log' }),
        route({ path: 'system/apps', element: 'apps' }),
        route({ path: 'system/other', handle: { crumb: 'x' }, element: 'other' }),
      ),
    );
    expect(metadataReadsForAppRoute('system/settings', host)).toEqual([]);
    expect(metadataReadsForAppRoute('system/settings/company', host)).toEqual([]);
    expect(metadataReadsForAppRoute('system/audit-log', host)).toEqual(['object']);
    expect(metadataReadsForAppRoute('system/apps', host)).toEqual(ALL_LAZY_METADATA_TYPES);
    // Another use of `handle` is not a declaration.
    expect(metadataReadsForAppRoute('system/other', host)).toEqual(ALL_LAZY_METADATA_TYPES);
  });

  it('also waits for what the elements around it read', () => {
    const host = collectHostRoutes(
      React.createElement(
        React.Fragment,
        null,
        route({ path: 'a', element: 'undeclared layout' }, route({ path: 'x', handle: reading(), element: 'x' })),
        route({ path: 'b', handle: reading('page'), element: 'layout' }, route({ path: 'x', handle: reading('object'), element: 'x' })),
        route({ path: 'c' }, route({ path: 'x', handle: reading(), element: 'x' })),
      ),
    );
    expect(metadataReadsForAppRoute('a/x', host)).toEqual(ALL_LAZY_METADATA_TYPES);
    expect(metadataReadsForAppRoute('b/x', host)).toEqual(['object', 'page']);
    expect(metadataReadsForAppRoute('c/x', host)).toEqual([]);
  });

  it('a path both fragments declare waits for what either reads', () => {
    const declared = route({ path: 'system/settings', handle: reading(), element: 'hub' });
    const undeclared = route({ path: 'system/settings', element: 'hub' });
    expect(metadataReadsForAppRoute('system/settings', collectHostRoutes(declared, declared))).toEqual([]);
    expect(metadataReadsForAppRoute('system/settings', collectHostRoutes(declared, undeclared))).toEqual(ALL_LAZY_METADATA_TYPES);
    expect(metadataReadsForAppRoute('system/settings', collectHostRoutes(undeclared, declared))).toEqual(ALL_LAZY_METADATA_TYPES);
  });
});

describe('the inbox (objectstack#42692)', () => {
  it('waits for no metadata list, and its shell reads only its own names', () => {
    for (const subPath of ['inbox', 'inbox/approvals', '/inbox/activity']) {
      expect(metadataReadsForAppRoute(subPath)).toEqual([]);
      expect(routeReadsOwnObjects(subPath)).toBe(true);
    }
  });

  it('CONTROL: no other route is taken for one that reads its own objects', () => {
    for (const subPath of ['', 'crm_lead', 'crm_lead/record/r1', 'search', 'system/marketplace', 'inbox/approvals/more']) {
      expect(routeReadsOwnObjects(subPath)).toBe(false);
    }
    expect(routeReadsOwnObjects('inbox', ['inbox'])).toBe(routeReadsOwnObjects('inbox'));
  });
});
