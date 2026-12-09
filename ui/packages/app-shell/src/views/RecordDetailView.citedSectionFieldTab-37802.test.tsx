// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37802 — a cited section (`?section=ANCHOR`, ADR-0160 D9) whose
 * field sits in one of the object's field tabs (`ObjectSchema.fieldTabs`)
 * opens that tab first, then scrolls to and marks the heading, through the
 * REAL `RecordDetailView` (the harness is objectstack#37365's):
 *
 * - the `body` group drawn as the tab `fields:body`: `?section=duties`, a
 *   heading of its `textarea` field `steps`, opens that tab
 *   (`?related=fields:body` beside `?section=` in the address) and scrolls
 *   to the field in it;
 * - a long-text field of that group (`content`, markdown) draws in its own
 *   tab (`field:content`, objectstack#40473), never the field tab: its cited
 *   heading opens that tab and is marked in it, with or (CONTROL) without
 *   `fieldTabs`;
 * - a cited field the overview draws (`notes`, the `basic` group) opens
 *   「Details」 (`?related=overview`), which the long-text tab leads on a
 *   narrow page (objectstack#40473 items 2 and 8); CONTROL: with no
 *   long-text field it opens no tab.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, act, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u-ada', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

// The markdown face is lazily loaded by the cell renderer; importing it here
// moves its load into the import phase (ui/AGENTS.md, flaky-test discipline).
import '../../../fields/src/widgets/MarkdownContent';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RecordDetailView } from './RecordDetailView';
import { RECORD_SECTION_TARGET_ATTR } from './recordSectionAnchor';

const OBJECT_NAME = 'policy';
const RECORD_ID = 'pol_7';

const BODY = ['# Intro', '', 'Hello.', '', '## Scope', '', 'Everyone.'].join('\n');
const NOTES = ['# Steps', '', 'Sign the sheet.'].join('\n');
const STEPS = ['# Duties', '', 'Read it.'].join('\n');

const FIELDS = {
  id: { type: 'text', label: 'Id' },
  title: { type: 'text', label: 'Title', group: 'basic' },
  content: { type: 'markdown', label: 'Content', group: 'body' },
  notes: { type: 'textarea', label: 'Notes', group: 'basic' },
  steps: { type: 'textarea', label: 'Steps', group: 'body' },
};
const FIELD_GROUPS = [
  { key: 'basic', label: 'Basic' },
  { key: 'body', label: 'Body' },
];
/** The policy as served: its body group drawn as a field tab, or (CONTROL) in the overview. */
const objectsWith = (fieldTabs?: unknown, extra: Record<string, unknown> = {}) => [
  { name: OBJECT_NAME, label: 'Policy', fields: FIELDS, fieldGroups: FIELD_GROUPS, enable: { feeds: false }, ...(fieldTabs ? { fieldTabs } : {}), ...extra },
];
let OBJECTS = objectsWith();

function makeDataSource(content = BODY) {
  return {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async (_o: string, id: string) => ({ id, title: `Policy ${id}`, content, notes: NOTES, steps: STEPS })),
    create: vi.fn(async (_o: string, data: any) => ({ id: 'x', ...data })),
    update: vi.fn(async (_o: string, id: string, patch: any) => ({ id, ...patch })),
    delete: vi.fn(async () => true),
  } as any;
}

function metadata() {
  return {
    objects: OBJECTS,
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: (type: string) => (type === 'object' ? OBJECTS : []),
    getTypeStatus: () => 'ready',
  } as any;
}

const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const PERMS = {
  authenticated: true,
  userId: 'u-ada',
  tenantId: null,
  positions: ['member'],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: ['member'],
  objects: { [OBJECT_NAME]: FULL },
  fields: {},
} as MePermissionsAuthenticatedResponse;

/** The router's current search, written after each render the probe makes. */
const probe = { search: '' };
function LocationProbe() {
  const location = useLocation();
  React.useEffect(() => {
    probe.search = location.search;
  });
  return null;
}

async function mount(search: string) {
  // The page opens a tab off the window's address (`openEnlargedRelated`), as
  // the browser router keeps it: the memory router's entry is mirrored there.
  window.history.replaceState(null, '', `/apps/compliance/${OBJECT_NAME}/record/${RECORD_ID}${search}`);
  const rendered = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MePermissionsProvider initialPermissions={PERMS}>
        <MemoryRouter initialEntries={[`/apps/compliance/${OBJECT_NAME}/record/${RECORD_ID}${search}`]}>
          <LocationProbe />
          <MetadataCtx.Provider value={metadata()}>
            <RecordDetailView
              dataSource={makeDataSource()}
              objects={OBJECTS}
              onEdit={() => {}}
              objectNameOverride={OBJECT_NAME}
              recordIdOverride={RECORD_ID}
            />
          </MetadataCtx.Provider>
        </MemoryRouter>
      </MePermissionsProvider>
    </I18nProvider>,
  );
  await within(rendered.container)
    .findAllByText(`Policy ${RECORD_ID}`, undefined, { timeout: 4000 })
    .catch(() => undefined);
  await act(async () => {});
  return rendered;
}

let scrolled: HTMLElement[] = [];
const originalScroll = HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  scrolled = [];
  probe.search = '';
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this);
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })),
  );
});

afterEach(async () => {
  cleanup();
  // The page forgets the section it opened once it has stayed unmounted (objectstack#37487 S5).
  await new Promise((resolve) => setTimeout(resolve, 0));
  HTMLElement.prototype.scrollIntoView = originalScroll;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  OBJECTS = objectsWith();
  window.history.replaceState(null, '', '/');
});

const marked = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(`[${RECORD_SECTION_TARGET_ATTR}]`));
const openTab = () => new URLSearchParams(probe.search).get('related');
const citedSection = () => new URLSearchParams(probe.search).get('section');

describe('a cited section inside a field tab (objectstack#37802)', () => {
  it('opens the field tab first, then scrolls to the cited field in it', async () => {
    OBJECTS = objectsWith([{ key: 'body', groups: ['body'] }]);
    const { container } = await mount('?section=duties');
    await waitFor(() => expect(openTab()).toBe('fields:body'), { timeout: 4000 });
    // The citation stays in the address beside the open tab.
    expect(citedSection()).toBe('duties');
    await waitFor(() => expect(scrolled).toHaveLength(1), { timeout: 4000 });
    expect(scrolled[0].getAttribute('data-detail-field')).toBe('steps');
    expect(scrolled[0].closest('[data-record-field-tab="fields:body"]')).not.toBeNull();
    expect(marked(container)).toHaveLength(0);
  });

  it("a long-text field of the field tab's group opens its own tab, and its heading is marked there (objectstack#40473)", async () => {
    // A declared relatedLists does not move the long-text tab: it stays first,
    // ahead of the field tab (ruling 7535965032).
    OBJECTS = objectsWith([{ key: 'body', groups: ['body'] }], { relatedLists: ['sys_activity'] });
    const { container } = await mount('?section=scope');
    await waitFor(() => expect(openTab()).toBe('field:content'), { timeout: 4000 });
    const row = Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => tab.getAttribute('data-record-tab'));
    expect(row.slice(0, 3)).toEqual(['field:content', 'overview', 'fields:body']);
    expect(citedSection()).toBe('scope');
    await waitFor(() => expect(marked(container)).toHaveLength(1), { timeout: 4000 });
    const heading = marked(container)[0];
    expect(heading.textContent).toBe('Scope');
    expect(heading.closest('[data-record-long-text-tab="field:content"]')).not.toBeNull();
    expect(heading.closest('[data-record-field-tab]')).toBeNull();
    expect(scrolled).toEqual([heading]);
  });

  it('CONTROL: without fieldTabs the long-text field opens its own tab the same way', async () => {
    const { container } = await mount('?section=scope');
    await waitFor(() => expect(marked(container)).toHaveLength(1), { timeout: 4000 });
    expect(marked(container)[0].closest('[data-record-long-text-tab="field:content"]')).not.toBeNull();
    expect(openTab()).toBe('field:content');
  });

  it('a cited field the overview draws opens Details, which the long-text tab leads (objectstack#40473)', async () => {
    OBJECTS = objectsWith([{ key: 'body', groups: ['body'] }]);
    const { container } = await mount('?section=steps');
    await waitFor(() => expect(openTab()).toBe('overview'), { timeout: 4000 });
    await waitFor(() => expect(scrolled).toHaveLength(1), { timeout: 4000 });
    expect(scrolled[0].getAttribute('data-detail-field')).toBe('notes');
    const selected = container.querySelector('[role="tab"][aria-selected="true"]');
    expect(selected?.getAttribute('data-record-tab')).toBe('overview');
  });

  it('CONTROL: with no long-text field, a cited field the overview draws opens no tab', async () => {
    OBJECTS = [{ ...objectsWith([{ key: 'body', groups: ['body'] }])[0], fields: { ...FIELDS, content: { type: 'textarea', label: 'Content', group: 'body' } } }];
    await mount('?section=steps');
    await waitFor(() => expect(scrolled).toHaveLength(1), { timeout: 4000 });
    expect(scrolled[0].getAttribute('data-detail-field')).toBe('notes');
    expect(openTab()).toBeNull();
  });
});
