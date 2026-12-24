// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The design mode's 「Header buttons」 (objectstack#36366): drawn only while
 * the mode is on; it shows the scope's arrangement (the object's arm, else the
 * header's own first three pinned and the rest in their default order), moves
 * an action between 「Pinned to header」 and 「Other」, refuses a fourth with a
 * toast, lists a name the scope no longer offers, stages the change so the
 * header draws it, and 「Save」 writes the arm whole (`{ pinned, more }`).
 *
 * Real subjects: `DesignModeHeaderPins` (and the panel it loads), `useObjectPins`,
 * `useDesignModeController`, `DesignModeProvider`, `DesignModeBar`,
 * `saveObjectPins`. The metadata client and the package doors are fakes that
 * record what is written.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) =>
      String(o?.defaultValue ?? k).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(o?.[name] ?? '')),
    language: 'en',
  }),
}));

const toastInfo = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { info: toastInfo, error: toastError, success: vi.fn() },
}));

const written = vi.hoisted(() => [] as Array<[string, ...unknown[]]>);
const client = vi.hoisted(() => ({
  layered: async () => ({ code: { name: 'crm_lead', label: 'Lead' } }),
  get: async () => ({}),
  save: async (...args: unknown[]) => {
    written.push(['save', ...args]);
    return {};
  },
  publish: async (...args: unknown[]) => {
    written.push(['publish', ...args]);
    return {};
  },
  reset: async () => ({}),
}));
vi.mock('../../views/metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
vi.mock('../../views/studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureCustomizationPackage: async () => {
    throw new Error('not expected');
  },
}));
vi.mock('../../views/studio-design/packageSummaryRead', () => ({
  fetchListedPackageSummaries: async () =>
    new Map([['com.acme.crm', { id: 'com.acme.crm', name: 'CRM', writable: true, manifest: { version: '1.0.0' } }]]),
}));

import { DesignModeProvider, useDesignMode, useDesignModeController } from '../designMode';
import { DesignModeBar } from '../DesignModeBar';
import { DesignModeHeaderPins, DesignModeStagedPinsBridge, useObjectPins } from '../DesignModeHeaderPins';
import { useStagedActionLayout } from '@object-ui/plugin-grid/core';
// The save reads its publish pin through spec schemas it loads with `import()`
// (objectstack#40029). Importing that module here loads it before any test, so
// the fixed flushes below measure the save and not a cold transform of it.
import '../../specApiSchemas';

const ACTIONS = [
  { name: 'convert', label: 'Convert', locations: ['record_page'], order: 1 },
  { name: 'mark_won', label: 'Mark won', locations: ['record_page'], order: 2 },
  { name: 'clone', label: 'Clone', locations: ['record_page'], order: 3 },
  { name: 'log_call', label: 'Log call', locations: ['record_page'], component: 'action:menu', order: 4 },
];

function Harness({ objectDef }: { objectDef: Record<string, unknown> }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {/* Mounted as `ConsoleLayout` mounts it (objectstack#36820). */}
      <DesignModeStagedPinsBridge changes={mode.changes}>
        {mode.active && <DesignModeBar mode={mode} />}
        <Enter />
        <HeaderReadout objectDef={objectDef} />
        <GridReadout name={String(objectDef.name)} />
        <GridReadout name="crm_account" />
        <DesignModeHeaderPins objectDef={objectDef} page="record" actions={ACTIONS} />
      </DesignModeStagedPinsBridge>
    </DesignModeProvider>
  );
}

/** What the page header would draw: the pins `useObjectPins` answers. */
function HeaderReadout({ objectDef }: { objectDef: Record<string, unknown> }) {
  const pins = useObjectPins(objectDef);
  return <output data-testid="header-pins">{JSON.stringify(pins)}</output>;
}

/** What a grid under the shell reads for `name` (objectstack#36820): the staged arrangement, or none. */
function GridReadout({ name }: { name: string }) {
  const staged = useStagedActionLayout(name);
  return <output data-testid={`grid-staged-${name}`}>{staged === undefined ? 'none' : JSON.stringify(staged)}</output>;
}

function Enter() {
  const mode = useDesignMode();
  return (
    <button type="button" onClick={mode?.enter}>
      enter
    </button>
  );
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const SERVED = { name: 'crm_lead', _packageId: 'com.acme.crm', actions: ACTIONS };

function start(objectDef: Record<string, unknown> = SERVED, enter = true) {
  render(
    <MemoryRouter initialEntries={['/apps/crm']}>
      <Harness objectDef={objectDef} />
    </MemoryRouter>,
  );
  if (enter) fireEvent.click(screen.getByText('enter'));
}

async function openPanel() {
  // The panel is loaded once the mode is on.
  fireEvent.click(await screen.findByTestId('design-header-pins', {}, { timeout: 5000 }));
  await flush();
  return screen.getByTestId('design-header-pins-panel');
}

/** The ids listed in a section of the panel, in order. */
function listed(section: 'pinned' | 'other'): string[] {
  return [...screen.getByTestId(`design-header-pins-${section}`).querySelectorAll('li')].map((li) =>
    (li.getAttribute('data-testid') ?? '').slice('design-header-pin-'.length),
  );
}

const toggle = (id: string) => fireEvent.click(within(screen.getByTestId(`design-header-pin-${id}`)).getByTestId('design-header-pin-toggle'));

beforeEach(() => {
  written.length = 0;
  toastInfo.mockReset();
  toastError.mockReset();
});
afterEach(cleanup);

describe('「Header buttons」 under the design mode (objectstack#36366)', () => {
  it('is not drawn outside the mode, and the header draws the object as served', () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['clone'] } } }, false);
    expect(screen.queryByTestId('design-header-pins')).toBeNull();
    expect(screen.getByTestId('header-pins').textContent).toBe('{"record":{"pinned":["clone"]}}');
  });

  it("with no pins set it shows the header's own first three as pinned, the rest under Other, 3/3", async () => {
    start();
    await openPanel();
    expect(listed('pinned')).toEqual(['convert', 'mark_won', 'clone']);
    expect(listed('other')).toEqual(['log_call']);
    expect(screen.getByTestId('design-header-pins-pinned')).toHaveTextContent('3/3');
  });

  it('a fourth pin is refused with a toast and changes nothing', async () => {
    start();
    await openPanel();
    toggle('log_call');
    expect(toastInfo).toHaveBeenCalledWith('At most 3 buttons are pinned to the header. Unpin one first.');
    expect(listed('pinned')).toEqual(['convert', 'mark_won', 'clone']);
    expect(screen.getByTestId('design-mode-save')).toBeDisabled();
  });

  it('moving an action is staged, the header draws it at once, and 「Save」 writes the arm whole', async () => {
    start();
    await openPanel();
    toggle('mark_won');
    expect(listed('other')).toEqual(['mark_won', 'log_call']);
    toggle('log_call');
    expect(listed('pinned')).toEqual(['convert', 'clone', 'log_call']);
    expect(listed('other')).toEqual(['mark_won']);
    expect(screen.getByTestId('header-pins').textContent).toBe(
      '{"record":{"pinned":["convert","clone","log_call"],"more":["mark_won"]}}',
    );
    expect(written).toEqual([]);

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    await flush();
    const [save, publish] = written;
    expect(save).toEqual([
      'save',
      'object',
      'crm_lead',
      { name: 'crm_lead', label: 'Lead', actionLayout: { record: { pinned: ['convert', 'clone', 'log_call'], more: ['mark_won'] } } },
      { mode: 'draft', packageId: 'com.acme.crm', ifNoneMatch: '*' },
    ]);
    expect(publish).toEqual(['publish', 'object', 'crm_lead', { packageId: 'com.acme.crm' }]);
  });

  it("an object's own pins are what the panel starts from; unpinning back to them stages nothing", async () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['log_call'] } } });
    await openPanel();
    expect(listed('pinned')).toEqual(['log_call']);
    expect(listed('other')).toEqual(['convert', 'mark_won', 'clone']);
    expect(screen.getByTestId('design-header-pins-pinned')).toHaveTextContent('1/3');
    toggle('convert');
    expect(screen.getByTestId('design-mode-save')).toBeEnabled();
    toggle('convert');
    expect(screen.getByTestId('design-mode-save')).toBeDisabled();
  });

  it('「Cancel」 drops the change: the header draws the object as served again', async () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['log_call'] } } });
    await openPanel();
    toggle('log_call');
    expect(screen.getByTestId('header-pins').textContent).toBe(
      '{"record":{"pinned":[],"more":["log_call","convert","mark_won","clone"]}}',
    );
    fireEvent.click(screen.getByTestId('design-mode-cancel'));
    fireEvent.click(screen.getByTestId('discard-question-discard'));
    await flush();
    expect(screen.getByTestId('header-pins').textContent).toBe('{"record":{"pinned":["log_call"]}}');
    expect(written).toEqual([]);
  });

  it("「Other」 starts from the object's `more`, in its order, then the rest in the default order", async () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['convert'], more: ['log_call', 'clone'] } } });
    await openPanel();
    expect(listed('pinned')).toEqual(['convert']);
    expect(listed('other')).toEqual(['log_call', 'clone', 'mark_won']);
  });

  it('a name the arrangement sets that the scope no longer offers is listed as left out, and a save writes without it', async () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['gone_action', 'convert'], more: ['clone'] } } });
    await openPanel();
    expect(screen.getByTestId('design-header-pins-stale')).toHaveTextContent(
      'No longer offered here, left out when you save: gone_action',
    );
    expect(listed('pinned')).toEqual(['convert']);
    toggle('mark_won');
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    await flush();
    expect(written[0]?.[3]).toEqual({
      name: 'crm_lead',
      label: 'Lead',
      actionLayout: { record: { pinned: ['convert', 'mark_won'], more: ['clone', 'log_call'] } },
    });
  });

  it('control: an arrangement every name of which is offered lists nothing as left out', async () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['convert'] } } });
    await openPanel();
    expect(screen.queryByTestId('design-header-pins-stale')).toBeNull();
  });
});

describe('the row menus preview the staged arrangement too (objectstack#36820)', () => {
  const gridReads = (name = 'crm_lead') => screen.getByTestId(`grid-staged-${name}`).textContent;

  it('a staged change reaches the grids under the shell, for its object only, as the header draws it', async () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['log_call'] } } });
    expect(gridReads()).toBe('none');
    await openPanel();
    toggle('convert');
    expect(gridReads()).toBe(screen.getByTestId('header-pins').textContent);
    expect(JSON.parse(gridReads() ?? '')).toEqual({ record: { pinned: ['log_call', 'convert'], more: ['mark_won', 'clone'] } });
    expect(gridReads('crm_account')).toBe('none');
  });

  it('「Cancel」 drops it: the grids read the object as served again', async () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['log_call'] } } });
    await openPanel();
    toggle('convert');
    expect(gridReads()).not.toBe('none');
    fireEvent.click(screen.getByTestId('design-mode-cancel'));
    fireEvent.click(screen.getByTestId('discard-question-discard'));
    await flush();
    expect(gridReads()).toBe('none');
  });

  it('control: outside the mode nothing is staged, and the grids read the object as served', () => {
    start({ ...SERVED, actionLayout: { record: { pinned: ['clone'] } } }, false);
    expect(gridReads()).toBe('none');
  });
});
