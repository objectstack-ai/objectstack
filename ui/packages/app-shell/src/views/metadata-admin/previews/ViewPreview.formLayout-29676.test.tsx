// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29676, at the `@objectstack/spec` 19 answer (ADR-0159 D7) — the
 * Studio view canvas draws no form.
 *
 * Until spec 19 a `view` item could be a form (`viewKind: 'form'`), and
 * `ViewPreview` had a form route that built an `object-form` schema from the
 * item's `config`; #29676 made that route honour the form's `layout` and carry
 * the other keys `ObjectForm` reads (`columns`, `defaultTab`, `tabPosition`,
 * `allowSkip`, `showStepIndicator`). A view is a list now: a form is a `form`
 * item, with its own editor and canvas, and no `view` read serves a form row.
 *
 * So the cases #29676 pinned are kept as what the canvas answers for a draft
 * that still names the retired family: whatever its `layout` or form type, in
 * Run and in Design, no form field item and no form tab is drawn, and the
 * module has no form schema builder to ask. The `object-form` renderer is
 * registered here, so a route that still reached it would draw.
 */

import '@testing-library/jest-dom/vitest';
import '@object-ui/plugin-form';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { SchemaRendererProvider } from '@object-ui/react';
import type { DataSource } from '@object-ui/types';
import { ViewPreview } from './ViewPreview';
import * as ViewPreviewModule from './ViewPreview';

afterEach(cleanup);

const objectDef = {
  name: 'task',
  label: 'Task',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' },
    status: { name: 'status', label: 'Status', type: 'text' },
  },
};

function createDataSource(): DataSource {
  return {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => objectDef),
  } as unknown as DataSource;
}

/** A draft naming the retired form family; `layout` is set only when the case names one. */
function formView(layout?: 'horizontal' | 'vertical', type = 'simple') {
  return {
    name: 'task.intake',
    object: 'task',
    viewKind: 'form',
    label: 'Task intake',
    config: {
      type,
      ...(layout ? { layout } : {}),
      sections: [{ name: 'overview', label: 'Overview', fields: ['title', 'status'] }],
    },
  };
}

/** Let every effect a mounted form would run settle, so "never drawn" is a reading. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** Mount the canvas for `draft` and return its container once effects have settled. */
async function renderCanvas(draft: Record<string, unknown>, editing = false): Promise<HTMLElement> {
  const { container } = render(
    <SchemaRendererProvider dataSource={createDataSource()}>
      <ViewPreview type="view" name="task.intake" draft={draft} locale="en-US" editing={editing} />
    </SchemaRendererProvider>,
  );
  await settle();
  return container;
}

/** No form is on the canvas: no field item of the form renderer, and no form element. */
function expectNoForm(container: HTMLElement) {
  expect(container.querySelector('[data-field="title"]')).toBeNull();
  expect(container.querySelector('[data-field="status"]')).toBeNull();
  expect(container.querySelector('form')).toBeNull();
}

describe('objectstack#29676 at spec 19 — the view canvas draws no form, whatever layout the draft names', () => {
  it('horizontal: no form field item is drawn (Run)', async () => {
    expectNoForm(await renderCanvas(formView('horizontal')));
  });

  it('horizontal: the same in Design, which renders through the same route', async () => {
    expectNoForm(await renderCanvas(formView('horizontal'), true));
  });

  it('horizontal on a tabbed draft: no form field item, and no tab', async () => {
    expectNoForm(await renderCanvas(formView('horizontal', 'tabbed')));
    expect(screen.queryByRole('tab', { name: 'Overview' })).toBeNull();
  });

  it('vertical: no form field item is drawn', async () => {
    expectNoForm(await renderCanvas(formView('vertical')));
  });

  it('no layout: no form field item is drawn', async () => {
    expectNoForm(await renderCanvas(formView()));
  });

  it('the draft\'s own label is still the canvas heading: the one route draws it', async () => {
    await renderCanvas(formView('horizontal'));
    expect(screen.getByRole('heading', { name: 'Task intake' })).toBeInTheDocument();
  });
});

describe('objectstack#29676 at spec 19 — the module builds no form canvas schema', () => {
  it('exports no form schema builder: the canvas is the list one', () => {
    expect(Object.keys(ViewPreviewModule)).not.toContain('buildFormPreviewSchema');
    expect(Object.keys(ViewPreviewModule).sort()).toEqual(['ViewPreview', 'resolveObjectName']);
  });

  it('a tabbed draft with `defaultTab` draws no tab strip of its sections', async () => {
    const draft = {
      ...formView(undefined, 'tabbed'),
      config: {
        type: 'tabbed',
        defaultTab: 'details',
        columns: 3,
        tabPosition: 'left',
        sections: [
          { name: 'overview', label: 'Overview', fields: ['title'] },
          { name: 'details', label: 'Details', fields: ['status'] },
        ],
      },
    };
    const container = await renderCanvas(draft);
    expectNoForm(container);
    expect(screen.queryByRole('tab', { name: 'Details' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Overview' })).toBeNull();
  });

  it('CONTROL: the `object-form` renderer is registered here, so a form route would have drawn', async () => {
    const { ComponentRegistry } = await import('@object-ui/core');
    expect(ComponentRegistry.get('object-form')).toBeTruthy();
  });
});
