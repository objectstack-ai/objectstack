// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The Connect an AI Assistant page is a full-width page (ADR-0167 D2).
//
// An `app`, `home` or `utility` region page is drawn in a 720px column unless
// its `main` region declares `width: 'full'`; the console's resolver is
// `pageColumnWidth` in `@object-ui/components`, which this package does not
// depend on, and whose own suite pins that a `main` `width: 'full'` answers
// null. What this file pins is the half this package owns: the page reaches
// that branch — a region page (not a source page, which keeps its type's cap)
// whose `main` region declares `width: 'full'`, and is valid page metadata.

import { describe, expect, it } from 'vitest';
import { PageSchema } from '@objectstack/spec/ui';
import { CONNECT_AGENT_PAGE, CONNECT_AGENT_UI_BUNDLE } from './connect-ui.js';

describe('CONNECT_AGENT_PAGE is a full-width page', () => {
  it('its `main` region declares `width: \'full\'`', () => {
    const main = CONNECT_AGENT_PAGE.regions?.filter((r) => r.name === 'main') ?? [];
    expect(main).toHaveLength(1);
    expect(main[0]!.width).toBe('full');
    expect(main[0]!.components.map((c) => c.type)).toEqual(['mcp:connect-agent']);
  });

  it('is a region page, so the `main` width is what decides its column', () => {
    expect(CONNECT_AGENT_PAGE.type).toBe('app');
    expect(['html', 'react']).not.toContain(CONNECT_AGENT_PAGE.kind);
  });

  it('parses as page metadata with the width kept', () => {
    const parsed = PageSchema.safeParse(CONNECT_AGENT_PAGE);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data!.regions?.find((r) => r.name === 'main')?.width).toBe('full');
  });

  it('the bundle ships this page', () => {
    expect(CONNECT_AGENT_UI_BUNDLE.pages).toEqual([CONNECT_AGENT_PAGE]);
  });
});
