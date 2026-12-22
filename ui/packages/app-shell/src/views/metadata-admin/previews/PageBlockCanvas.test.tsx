// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen, cleanup } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
// Module scope: the canvas reaches these by dynamic import, and a first load
// belongs to collection, not to a clocked case.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { PageBlockCanvas, toCanvasSchema } from './PageBlockCanvas';

afterEach(cleanup);

/**
 * Empty-canvas messaging. Region-composed pages with no regions yet invite
 * the author to add one. (ADR-0047 interface pages never reach this canvas —
 * PagePreview renders them as a live InterfaceListPage in both modes — so
 * there is no interface-specific empty state here.)
 */
describe('PageBlockCanvas — empty state', () => {
  it('a region-composed page shows the "No regions yet / Add region" empty state', () => {
    render(<PageBlockCanvas draft={{ name: 'home', type: 'home', regions: [] }} onPatch={() => {}} />);
    expect(screen.getByText(/No regions yet/i)).toBeInTheDocument();
    expect(screen.getByText(/Add region/i)).toBeInTheDocument();
    expect(screen.queryByText(/configured in Properties/i)).not.toBeInTheDocument();
  });
});


/**
 * Overlay form-type guard. A live `object-form` block with `formType: 'drawer'`
 * (or `'modal'`) would mount a portalled, focus-trapping modal over the design
 * canvas and lock the whole editor ("the UI freezes"). toCanvasSchema coerces
 * those overlay types to an inline `simple` form so the canvas shows the field
 * layout in place — mirroring ViewPreview. Regression guard for that freeze.
 */
describe('toCanvasSchema — overlay form coercion', () => {
  it('coerces a drawer object-form to an inline simple form (no modal on the canvas)', () => {
    const schema = toCanvasSchema({
      type: 'object-form',
      properties: { objectName: 'showcase_project', mode: 'create', formType: 'drawer' },
    }) as any;
    expect(schema.type).toBe('object-form');
    expect(schema.properties.formType).toBe('simple');
    expect(schema.properties.objectName).toBe('showcase_project'); // siblings preserved
  });

  it('coerces a modal form type too', () => {
    const schema = toCanvasSchema({ type: 'object-form', properties: { formType: 'modal' } }) as any;
    expect(schema.properties.formType).toBe('simple');
  });

  it('also neutralises a top-level (hoisted) overlay formType', () => {
    const schema = toCanvasSchema({ type: 'object-form', formType: 'drawer' } as any) as any;
    expect(schema.formType).toBe('simple');
  });

  it('leaves inline form types untouched', () => {
    for (const ft of ['simple', 'tabbed', 'wizard']) {
      const schema = toCanvasSchema({ type: 'object-form', properties: { formType: ft } }) as any;
      expect(schema.properties.formType).toBe(ft);
    }
  });

  it('does not mutate the input block', () => {
    const block: any = { type: 'object-form', properties: { formType: 'drawer' } };
    toCanvasSchema(block);
    expect(block.properties.formType).toBe('drawer');
  });

  it('leaves non-form blocks unchanged', () => {
    const schema = toCanvasSchema({ type: 'element:text', properties: { content: 'hi' } }) as any;
    expect(schema.type).toBe('element:text');
    expect(schema.properties.content).toBe('hi');
  });
});

/**
 * A block that waits for its own code (a form's lazily loaded field editors)
 * suspends. That wait stays inside the block's card: were it to reach the
 * host's `Suspense`, the whole editor would be hidden while the code loads, and
 * a press on "Add block" released during it would open no picker.
 */
describe('PageBlockCanvas — a block whose code is still loading', () => {
  it('keeps the canvas on screen and swaps the block in when the code arrives', async () => {
    let arrive!: (mod: { default: React.ComponentType }) => void;
    const LateEditor = React.lazy(
      () => new Promise<{ default: React.ComponentType }>((resolve) => { arrive = resolve; }),
    );
    const type = 'test-late-block';
    ComponentRegistry.register(type, () => <LateEditor />);
    try {
      render(
        <React.Suspense fallback={<div data-testid="host-fallback" />}>
          <PageBlockCanvas
            draft={{ name: 'late', type: 'app', regions: [{ name: 'main', components: [{ type }] }] }}
            onPatch={() => {}}
          />
        </React.Suspense>,
      );
      expect(screen.queryByTestId('host-fallback')).not.toBeInTheDocument();
      const addBlock = screen.getByRole('button', { name: /Add block/i });
      expect(addBlock).toBeVisible();

      await act(async () => { arrive({ default: () => <div data-testid="late-editor" /> }); });
      expect(screen.getByTestId('late-editor')).toBeVisible();
      expect(screen.getByRole('button', { name: /Add block/i })).toBe(addBlock);
    } finally {
      ComponentRegistry.unregister(type);
    }
  });
});
