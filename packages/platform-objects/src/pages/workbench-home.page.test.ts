// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home as a declared page (objectstack#39884): the shipped page
 * definition carries the home's blocks in the default order, and it is a page
 * the spec's own contract accepts as written.
 *
 * Read from the shipped page metadata, through `PageSchema`, so the pin fails
 * if the page stops parsing, if a block goes missing, or if the default order
 * moves. The console draws the blocks in the order read here
 * (`ui/packages/app-shell/src/console/workbench/workbenchHomeLayout.ts`).
 */

import { describe, expect, it } from 'vitest';
import { PageSchema, isKnownComponentType, hasReservedComponentNamespace } from '@objectstack/spec/ui';
import { WorkbenchHomePage } from './workbench-home.page.js';

type Rec = Record<string, unknown>;

/** The default arrangement: region by region, block by block. */
const DEFAULT_ORDER = {
  header: ['workbench:greeting', 'workbench:ask', 'workbench:apps'],
  main: [
    'workbench:today',
    'workbench:recent',
    'workbench:start',
    'workbench:drafts',
    'workbench:activity',
    'workbench:connect-assistant',
  ],
};

const typesOf = (page: Rec, region: string): string[] =>
  ((page.regions as Rec[]).find((r) => r.name === region)?.components as Rec[] | undefined)?.map(
    (c) => c.type as string,
  ) ?? [];

describe('workbench_home — the home as a declared page of registered blocks', () => {
  it('parses under the spec page contract as written', () => {
    const parsed = PageSchema.safeParse(WorkbenchHomePage);
    expect(parsed.success ? 'ok' : parsed.error.issues).toBe('ok');
  });

  it('is a full home page with the header and main regions, in that order', () => {
    const page = PageSchema.parse(WorkbenchHomePage) as unknown as Rec;
    expect(page).toMatchObject({ name: 'workbench_home', type: 'home', kind: 'full' });
    expect((page.regions as Rec[]).map((r) => r.name)).toEqual(['header', 'main']);
  });

  it('finds the blocks in the default order', () => {
    const page = PageSchema.parse(WorkbenchHomePage) as unknown as Rec;
    expect({ header: typesOf(page, 'header'), main: typesOf(page, 'main') }).toEqual(DEFAULT_ORDER);
  });

  it('places every block bare: no block takes properties', () => {
    for (const region of WorkbenchHomePage.regions ?? []) {
      for (const block of region.components) {
        expect({ type: block.type, properties: block.properties ?? {} }).toEqual({ type: block.type, properties: {} });
      }
    }
  });

  it('keeps its blocks outside the namespaces the spec vocabulary claims', () => {
    // A `workbench:` type is a console-registered block, like `mcp:connect-agent`:
    // the spec neither declares it nor closes its namespace, so the
    // `component-type-unknown` authoring rule leaves it alone.
    for (const type of [...DEFAULT_ORDER.header, ...DEFAULT_ORDER.main]) {
      expect({ type, reserved: hasReservedComponentNamespace(type), known: isKnownComponentType(type) }).toEqual({
        type,
        reserved: false,
        known: false,
      });
    }
  });
});
