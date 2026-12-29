/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11201 (ruling B, stage 1), objectstack#40663 — the app wizard
 * writes the object entries it generates with no `label`.
 *
 * Ruling B keeps one rule, the spec's: a present label renders verbatim, and an
 * absent one inherits its target's current label at render time, which is the
 * text that localises. The wizard generated one entry per selected object with
 * `label: pluralLabel || label`, and `CreateAppPage` / `EditAppPage` hand it
 * `label: obj.label || obj.name`, so an unlabelled object's entry stored the
 * object's MACHINE NAME, and a labelled one stored a copy of the label the
 * entry would inherit anyway.
 *
 * Stage 1 still wrote an object's declared plural label, the one text
 * inheritance could not produce then. Since objectstack#40629 an unlabelled
 * object entry inherits the plural (`pluralLabel`, else `label`) at render
 * time, so objectstack#40663 writes no label at all: a written plural froze the
 * authored English into every locale and stopped following a rename.
 *
 * Driven through the REAL `CreateAppPage` → `AppCreationWizard`, reading the
 * body that reaches `saveItem`, and the Navigation step's preview:
 *   - no generated entry carries a `label` key, a declared plural included;
 *   - no authored read is made: there is nothing left for it to decide;
 *   - the preview names an object entry as the console's sidebar does: the
 *     served plural label, else the served label.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { AppSchema as SpecAppSchema } from '@objectstack/spec/ui';

const saveItem = vi.fn().mockResolvedValue({});

vi.mock('react-router-dom', () => ({
  useParams: () => ({}),
  useNavigate: () => vi.fn(),
}));

/** The objects as their authors stored them (the untranslated layers). */
const AUTHORED: Record<string, Record<string, unknown>> = {
  account: { name: 'account', label: 'Account', pluralLabel: 'Accounts', icon: 'Building' },
  invoice: { name: 'invoice', label: 'Invoice', icon: 'Receipt' },
  bare_thing: { name: 'bare_thing' },
  people: { name: 'people', label: 'Person', pluralLabel: 'People' },
  project: { name: 'project', label: 'Project', pluralLabel: 'Projects' },
  task: { name: 'task', label: 'Task', pluralLabel: 'Tasks' },
  packaged_thing: { name: 'packaged_thing', label: 'Widget', pluralLabel: 'Widgets' },
  unreadable: { name: 'unreadable', label: 'Secret', pluralLabel: 'Secrets' },
};

/**
 * The same objects as the metadata list SERVES them to a zh-CN console: every
 * label translated (objectstack#35101). `project`'s translated plural differs
 * from its translated label; `task`'s translated plural equals it.
 */
const OBJECTS = [
  { name: 'account', label: '客户', pluralLabel: '客户列表', icon: 'Building' },
  { name: 'invoice', label: '发票', icon: 'Receipt' },
  { name: 'bare_thing' },
  { name: 'people', label: '人员', pluralLabel: '人员' },
  { name: 'project', label: '项目', pluralLabel: '项目列表' },
  { name: 'task', label: '任务', pluralLabel: '任务' },
  { name: 'packaged_thing', label: '部件', pluralLabel: '部件列表', _packageId: 'com.acme.widgets' },
  { name: 'unreadable', label: '机密', pluralLabel: '机密列表' },
];

const getAuthoredItem = vi.fn(async (type: string, name: string, _options?: { packageId?: string }) => {
  expect(type).toBe('object');
  if (name === 'unreadable') throw Object.assign(new Error('Forbidden'), { status: 403 });
  return AUTHORED[name] ?? null;
});

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useAdapter: () => ({ getClient: () => ({ meta: { saveItem } }), getAuthoredItem }),
    useMetadata: () => ({ apps: [], objects: OBJECTS, refresh: () => Promise.resolve() }),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { CreateAppPage } from '../pages/CreateAppPage';

const next = () => fireEvent.click(screen.getByTestId('wizard-next'));

/** Create an app with every object selected; return the navigation `saveItem` received. */
async function createWithAllObjects(): Promise<Array<Record<string, unknown>>> {
  render(<CreateAppPage />);
  fireEvent.change(screen.getByTestId('app-name-input'), { target: { value: 'acme_crm' } });
  fireEvent.change(screen.getByTestId('app-title-input'), { target: { value: 'Acme CRM' } });
  next(); // → objects
  for (const o of OBJECTS) fireEvent.click(screen.getByTestId(`object-card-${o.name}`));
  next(); // → navigation, generated from the selected objects
  await screen.findByTestId('wizard-step-navigation-content');
  next(); // → branding
  fireEvent.click(screen.getByTestId('wizard-complete'));
  await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(1));
  const [type, name, body] = saveItem.mock.calls[0];
  expect([type, name]).toEqual(['app', 'acme_crm']);
  expect(SpecAppSchema.safeParse(body).success).toBe(true);
  return (body as { navigation: Array<Record<string, unknown>> }).navigation;
}

const entryFor = (navigation: Array<Record<string, unknown>>, objectName: string) => {
  const entry = navigation.find((e) => e.type === 'object' && e.objectName === objectName);
  expect(entry, `no generated entry for ${objectName}`).toBeDefined();
  return entry as Record<string, unknown>;
};

beforeEach(() => {
  saveItem.mockClear();
  getAuthoredItem.mockClear();
  localStorage.clear();
});
afterEach(() => cleanup());

describe('objectui#11201 — the wizard’s generated object entries are label-less standard entries', () => {
  it('an unlabelled object’s entry carries NO `label` key (it used to store the machine name)', async () => {
    const entry = entryFor(await createWithAllObjects(), 'bare_thing');
    expect(entry).not.toHaveProperty('label');
  });

  it('a singular-labelled object’s entry carries NO `label` key: it inherits that label', async () => {
    const entry = entryFor(await createWithAllObjects(), 'invoice');
    expect(entry).not.toHaveProperty('label');
    expect(entry).toMatchObject({ id: 'invoice', type: 'object', icon: 'Receipt', objectName: 'invoice' });
  });

  it('a declared plural label that spells the object’s machine name is not written', async () => {
    const entry = entryFor(await createWithAllObjects(), 'people');
    expect(entry).not.toHaveProperty('label');
  });

  it('a declared plural label is not written either: the entry inherits it (objectstack#40663)', async () => {
    const entry = entryFor(await createWithAllObjects(), 'account');
    expect(entry).not.toHaveProperty('label');
    expect(entry).toMatchObject({ id: 'account', type: 'object', icon: 'Building', objectName: 'account' });
  });
});

describe('objectstack#40663 — a generated entry stores no label, so nothing is read to decide one', () => {
  it('no generated entry carries a `label` key, whatever the object declares', async () => {
    const navigation = await createWithAllObjects();
    expect(navigation.map((e) => e.objectName)).toEqual(OBJECTS.map((o) => o.name));
    for (const entry of navigation) expect(entry).not.toHaveProperty('label');
  });

  it('no authored object read is made, and the Navigation step opens without waiting on one', async () => {
    render(<CreateAppPage />);
    fireEvent.change(screen.getByTestId('app-name-input'), { target: { value: 'acme_crm' } });
    fireEvent.change(screen.getByTestId('app-title-input'), { target: { value: 'Acme CRM' } });
    next(); // → objects
    fireEvent.click(screen.getByTestId('object-card-project'));
    next(); // → navigation
    expect(screen.getByTestId('wizard-step-navigation-content')).toBeTruthy();
    next(); // → branding
    fireEvent.click(screen.getByTestId('wizard-complete'));
    await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(1));
    expect(getAuthoredItem).not.toHaveBeenCalled();
  });
});

describe('objectstack#40663 — the Navigation step previews an object entry as the console names it', () => {
  /** The text the preview row of `objectName`'s generated entry shows. */
  async function previewOf(objectName: string): Promise<HTMLElement> {
    render(<CreateAppPage />);
    fireEvent.change(screen.getByTestId('app-name-input'), { target: { value: 'acme_crm' } });
    fireEvent.change(screen.getByTestId('app-title-input'), { target: { value: 'Acme CRM' } });
    next(); // → objects
    for (const o of OBJECTS) fireEvent.click(screen.getByTestId(`object-card-${o.name}`));
    next(); // → navigation
    return screen.findByTestId(`nav-item-${objectName}`);
  }

  it('an object with a served plural label previews the plural, not the singular', async () => {
    const row = await previewOf('project');
    expect(within(row).queryByText('项目列表')).not.toBeNull();
    expect(within(row).queryByText('项目')).toBeNull();
  });

  it('an object with no plural label previews its label', async () => {
    const row = await previewOf('invoice');
    expect(within(row).queryByText('发票')).not.toBeNull();
  });
});
