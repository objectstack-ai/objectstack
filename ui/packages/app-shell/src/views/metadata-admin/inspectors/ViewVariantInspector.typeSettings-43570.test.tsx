// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43570 — trying another view type in the View inspector and going
 * back leaves a body the server takes. Driven through the panel's own rows: the
 * View type select and the Timeline section of the spec form.
 */

import '@testing-library/jest-dom/vitest';
// Loaded here, during collection: the inspector's CEL editor imports them on demand.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]) },
}));
vi.mock('../useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../useMetadata')>();
  return { ...mod, useMetadataClient: () => state.metadataClient };
});

import { ViewVariantInspector } from './ViewVariantInspector';

afterEach(cleanup);

type Draft = Record<string, unknown>;

const GRID: Draft = {
  name: 'job.all_jobs',
  object: 'job',
  viewKind: 'list',
  label: 'All jobs',
  config: { type: 'grid', data: { provider: 'object', object: 'job' }, columns: ['name'] },
};

/** The host: the draft it holds, and the body its Save would send. */
function renderPanel(initial: Draft) {
  const held = { current: initial };
  function Host() {
    const [draft, setDraft] = React.useState(initial);
    React.useEffect(() => {
      held.current = draft;
    }, [draft]);
    return (
      <ViewVariantInspector
        variantKey="config"
        isHome
        type="view"
        name="job.all_jobs"
        draft={draft}
        onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        onSelectionChange={vi.fn()}
        readOnly={false}
        locale={'en-US' as never}
        objectFieldsOverride={[
          { name: 'name', label: 'Name', type: 'text', hidden: false },
          { name: 'start_date', label: 'Start date', type: 'date', hidden: false },
        ]}
      />
    );
  }
  render(<Host />);
  return { sent: () => JSON.parse(JSON.stringify(held.current)) as Draft };
}

function choose(control: HTMLElement, option: RegExp) {
  fireEvent.keyDown(control, { key: 'ArrowDown' });
  fireEvent.click(screen.getByRole('option', { name: option }));
}
const chooseType = (option: RegExp) => choose(screen.getByRole('combobox', { name: 'View type' }), option);
const settingsRow = (key: string) => document.getElementById(`mdf-timeline.${key}`)!;

describe('View inspector — trying another view type (objectstack#43570)', () => {
  it('a half-filled timeline does not travel with the grid, and is there on return', () => {
    const { sent } = renderPanel(GRID);
    chooseType(/^Timeline/);
    choose(settingsRow('titleField'), /^Name/);
    expect(sent().config).toMatchObject({ type: 'timeline', timeline: { titleField: 'name' } });

    chooseType(/^Table/);
    expect(sent()).toEqual(GRID);

    chooseType(/^Timeline/);
    expect(settingsRow('titleField')).toHaveTextContent('Name');
  });

  it('a stored timeline a grid carries is untouched by trying a third type', () => {
    const timeline = { startDateField: 'start_date', titleField: 'name' };
    const stored = { ...GRID, config: { ...(GRID.config as Draft), timeline } };
    const { sent } = renderPanel(stored);
    chooseType(/^Kanban/);
    chooseType(/^Table/);
    expect(sent()).toEqual(stored);
  });
});
