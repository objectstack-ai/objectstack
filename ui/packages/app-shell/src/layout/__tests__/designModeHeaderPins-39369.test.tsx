// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A change the design mode could not save is refused when its item is
 * selected, not at 「Save」 (objectstack#39369, epic objectstack#39368
 * invariant 3), for the page header's 「Header buttons」:
 *
 * - an object with a draft pending in App Studio opens its control on the
 *   reason, read-only: no panel, nothing staged, 「Save」 stays off, and the
 *   header keeps the arrangement it is served with;
 * - control: the same object with no draft pending opens the panel;
 * - the check itself (`objectPinsSelectionRefusal`) reads where the save
 *   would write: the object's own package, else the pair (walled door, pair
 *   listed read-only, the extension's draft pending there), and a package
 *   the server does not list.
 *
 * Real subjects: `DesignModeHeaderPins` (and what it loads),
 * `useDesignModeController`, `DesignModeProvider`, `DesignModeBar`,
 * `useDesignModeRefusal`, `objectPinsSelectionRefusal`. The metadata client
 * and the package list are fakes.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) =>
      String(o?.defaultValue ?? k).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(o?.[name] ?? '')),
    language: 'en',
  }),
}));

vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
}));

const pending = vi.hoisted(() => ({ draft: false }));
const client = vi.hoisted(() => ({
  layered: vi.fn(async () => ({
    code: { name: 'crm_lead', label: 'Lead' },
    ...(pending.draft ? { draft: { name: 'crm_lead', label: 'Lead (draft)' } } : {}),
  })),
  get: async () => ({}),
  save: vi.fn(async () => ({})),
  publish: vi.fn(async () => ({})),
  reset: async () => ({}),
}));
vi.mock('../../views/metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
vi.mock('../../views/studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
}));
vi.mock('../../views/studio-design/packageSummaryRead', () => ({
  fetchListedPackageSummaries: async () =>
    new Map([['com.acme.crm', { id: 'com.acme.crm', name: 'CRM', writable: true, manifest: { version: '1.0.0' } }]]),
}));

import { DesignModeProvider, useDesignMode, useDesignModeController } from '../designMode';
import { DesignModeBar } from '../DesignModeBar';
import { DesignModeHeaderPins, useObjectPins } from '../DesignModeHeaderPins';
import { objectPinsSelectionRefusal, type ObjectPinsSelectionDoors } from '../designModeHeaderPinsSave';

const ACTIONS = [
  { name: 'convert', label: 'Convert', locations: ['record_page'], order: 1 },
  { name: 'clone', label: 'Clone', locations: ['record_page'], order: 2 },
];
const SERVED = { name: 'crm_lead', _packageId: 'com.acme.crm', actions: ACTIONS, actionLayout: { record: { pinned: ['clone'] } } };

function Harness() {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      <Enter />
      <HeaderReadout />
      <DesignModeHeaderPins objectDef={SERVED} page="record" actions={ACTIONS} />
    </DesignModeProvider>
  );
}

function HeaderReadout() {
  return <output data-testid="header-pins">{JSON.stringify(useObjectPins(SERVED))}</output>;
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

async function selectPins() {
  render(
    <MemoryRouter initialEntries={['/apps/crm']}>
      <Harness />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('enter'));
  fireEvent.click(await screen.findByTestId('design-header-pins', {}, { timeout: 5000 }));
  await flush();
}

beforeEach(() => {
  pending.draft = false;
  client.layered.mockClear();
  client.save.mockClear();
  client.publish.mockClear();
});
afterEach(cleanup);

describe('「Header buttons」 refuses an object with a pending draft when it is selected (objectstack#39369)', () => {
  it('opens on the reason, read-only: no panel, nothing staged, and the header as served', async () => {
    pending.draft = true;
    await selectPins();

    expect(screen.getByTestId('design-header-pins')).toHaveAttribute('data-refused', 'true');
    expect(screen.getByTestId('design-header-pins-refused')).toHaveTextContent(
      'This object has unpublished changes in App Studio. Publish or discard them there to change its header buttons here.',
    );
    expect(screen.queryByTestId('design-header-pins-panel')).toBeNull();
    expect(screen.getByTestId('design-mode-save')).toBeDisabled();
    expect(screen.getByTestId('header-pins').textContent).toBe('{"record":{"pinned":["clone"]}}');
    // Read where the save would write; nothing written.
    expect(client.layered).toHaveBeenCalledWith('object', 'crm_lead', { packageId: 'com.acme.crm' });
    expect(client.save).not.toHaveBeenCalled();
  });

  it('control: with no draft pending the panel opens', async () => {
    await selectPins();
    expect(screen.getByTestId('design-header-pins-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('design-header-pins-refused')).toBeNull();
  });
});

describe('objectPinsSelectionRefusal reads where the save would write (objectstack#39369)', () => {
  const TEXTS = { notListed: 'not listed', pendingDraft: 'pending', walled: 'walled', pairNotWritable: 'pair read-only' };
  const manifests = (entries: Array<[string, boolean]>) =>
    new Map(entries.map(([id, writable]) => [id, { id, name: id, writable, manifest: { version: '1.0.0' } }]));
  const doors = (
    listed: Array<[string, boolean]>,
    reads: { draft?: unknown; extensionDraft?: unknown } = {},
  ): ObjectPinsSelectionDoors & { calls: unknown[][] } => {
    const calls: unknown[][] = [];
    return {
      calls,
      listPackages: async () => manifests(listed),
      client: {
        layered: async (...args: unknown[]) => {
          calls.push(['layered', ...args]);
          return { code: {}, ...(reads.draft ? { draft: reads.draft } : {}) };
        },
        getDraft: async (...args: unknown[]) => {
          calls.push(['getDraft', ...args]);
          return reads.extensionDraft ?? null;
        },
      },
    };
  };
  const input = (walled = false) => ({ objectName: 'crm_lead', packageId: 'com.acme.crm', walled });

  it('a writable package: refused while the object has a draft pending, else nothing', async () => {
    expect(await objectPinsSelectionRefusal(input(), TEXTS, doors([['com.acme.crm', true]], { draft: { name: 'crm_lead' } }))).toBe(
      'pending',
    );
    expect(await objectPinsSelectionRefusal(input(), TEXTS, doors([['com.acme.crm', true]]))).toBeNull();
  });

  it('a package the server does not list is refused before anything else is read', async () => {
    const d = doors([]);
    expect(await objectPinsSelectionRefusal(input(), TEXTS, d)).toBe('not listed');
    expect(d.calls).toEqual([]);
  });

  it('an installed package: a walled door, a pair listed read-only, or the extension draft pending in the pair refuse', async () => {
    const PAIR = 'com.acme.crm.custom';
    expect(await objectPinsSelectionRefusal(input(true), TEXTS, doors([['com.acme.crm', false]]))).toBe('walled');
    expect(await objectPinsSelectionRefusal(input(), TEXTS, doors([['com.acme.crm', false], [PAIR, false]]))).toBe(
      'pair read-only',
    );
    const d = doors([['com.acme.crm', false], [PAIR, true]], { extensionDraft: { item: { extend: 'crm_lead' } } });
    expect(await objectPinsSelectionRefusal(input(), TEXTS, d)).toBe('pending');
    expect(d.calls).toEqual([['getDraft', 'object_extension', 'crm_lead', { packageId: PAIR }]]);
    // control: a writable pair with nothing pending, and no pair yet (the save makes it), refuse nothing.
    expect(await objectPinsSelectionRefusal(input(), TEXTS, doors([['com.acme.crm', false], [PAIR, true]]))).toBeNull();
    expect(await objectPinsSelectionRefusal(input(), TEXTS, doors([['com.acme.crm', false]]))).toBeNull();
  });
});
