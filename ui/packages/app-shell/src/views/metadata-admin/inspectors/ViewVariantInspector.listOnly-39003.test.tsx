// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39003 — the view inspector edits list views only.
 *
 * From `@objectstack/spec` 19 a `view` holds lists only and a form is its own
 * `form` item (ADR-0159 D7). The inspector used to derive a FORM family from a
 * draft's `viewKind: 'form'` (or a form layout `type`) and then offer the form
 * layouts (`simple`, `tabbed`, `wizard`) in its type picker; that family, and
 * the picker's form roster, are gone. So a draft that still says
 * `viewKind: 'form'` (a stored pre-19 row) is read as a list: the picker offers
 * the list types, and a form layout `type` is flagged as not one of them, the
 * way any off-spec list type is. The list side is pinned beside it, unchanged.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const state = vi.hoisted(() => {
  const metadataClient: Record<string, unknown> = {
    get: vi.fn(async () => undefined),
    list: vi.fn(async (type: string) => (type === 'object' ? [{ name: 'crm_lead', label: 'Lead' }] : ([] as unknown[]))),
  };
  // The bound object's field read goes through the draft-overlaid door.
  metadataClient.withPreviewDrafts = () => metadataClient;
  return { metadataClient };
});
vi.mock('../useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../useMetadata')>();
  return { ...mod, useMetadataClient: () => state.metadataClient };
});

import { ViewDefaultInspector } from './ViewInspector';
import { t } from '../i18n';

afterEach(cleanup);

const LOCALE = 'en-US';

/** A view item as the server serves it: `{ name, object, viewKind, config }` (ADR-0017). */
function renderView(viewKind: string, config: Record<string, unknown>) {
  render(
    <ViewDefaultInspector
      type="view"
      name={`crm_lead.${viewKind}`}
      draft={{ name: `crm_lead.${viewKind}`, object: 'crm_lead', viewKind, config }}
      onPatch={vi.fn()}
      onSelectionChange={vi.fn()}
      readOnly={false}
      locale={LOCALE as never}
    />,
  );
  return screen.getByRole('combobox', { name: t('engine.inspector.view.type', LOCALE) });
}

/**
 * The options the open picker offers, by their text: read in the listbox this
 * trigger controls, so a list another case left in the document is never read.
 */
async function optionsOf(trigger: HTMLElement): Promise<string[]> {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const listbox = await waitFor(() => {
    const id = trigger.getAttribute('aria-controls');
    const el = id ? document.getElementById(id) : null;
    expect(el).not.toBeNull();
    expect(within(el!).queryAllByRole('option').length).toBeGreaterThan(0);
    return el!;
  });
  return within(listbox).getAllByRole('option').map((o) => (o.textContent ?? '').trim());
}

const formType = (value: string) => t(`engine.inspector.pageBlock.option.formType.${value}`, LOCALE);
const listType = (value: string) => t(`engine.inspector.view.type.${value}`, LOCALE);

describe('the view inspector derives no family but list (objectstack#39003)', () => {
  it('a draft that says viewKind form is offered the list types, never the form layouts', async () => {
    const trigger = renderView('form', { type: 'simple', sections: [] });
    // A form layout is not a list type: flagged, like any off-spec list type.
    expect(trigger.textContent).toContain(t('engine.form.notFound', LOCALE));
    const offered = await optionsOf(trigger);
    expect(offered).toContain(listType('grid'));
    expect(offered).not.toContain(formType('simple'));
    expect(offered).not.toContain(formType('tabbed'));
  });

  it('a draft that says viewKind form with no type reads the list default, grid', () => {
    const trigger = renderView('form', { sections: [] });
    expect(trigger.textContent).toContain(listType('grid'));
    expect(trigger.textContent).not.toContain(formType('simple'));
  });

  it('CONTROL: a list view offers the list types', async () => {
    const trigger = renderView('list', { type: 'kanban', columns: ['name'] });
    expect(trigger.textContent).toContain(listType('kanban'));
    const offered = await optionsOf(trigger);
    expect(offered).toContain(listType('grid'));
    expect(offered).toContain(listType('kanban'));
  });
});
