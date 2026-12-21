// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A custom page draws the console page header (objectstack#36111): from the
 * phone breakpoint up, every page under `/apps/APP/page/NAME` opens with the
 * header lists, dashboards and reports draw, the page's name and description
 * on its left and the shell's top-right button group on its right.
 *
 * - The page renderer's own title and description move into that header
 *   (`PageTitleHostContext`), as a dashboard's do into its header: the page
 *   names itself once, in one `h1`.
 * - What the author composed is drawn as written. An authored `page:header`
 *   with a title keeps it, one heading level down (`h2`), so the document
 *   keeps one `h1` (objectui#3434).
 * - The floating 「Edit in studio」 pencil is the phone's alone; a phone keeps
 *   the face it had: no console header, the renderer's own title, the pencil.
 *
 * objectstack#41435 (ADR-0167 D3) narrows the first two bullets to TOOLBAR
 * pages. On a COLUMN page (`utility`, `home`, `app`) the page renderer draws
 * the title, the page's one `h1`, first in its content column, and the header
 * is the 44px bar naming the page as plain text: the route sets no
 * `PageTitleHostContext` for it. Those cases are pinned below, beside the
 * toolbar case; the column itself is pinned in `@object-ui/components`
 * `page-content-column-41435`.
 *
 * Real subjects: `PageView` and the real page renderer from
 * `@object-ui/components` (`page`, `page:header`, `element:text`), under a
 * router at the page's route. The shell's group is pinned in
 * `layout/__tests__/ShellPageActions-36111`; here only where it goes.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { PageSchema } from '@objectstack/spec/ui';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', role: 'user', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (k: string, o?: { defaultValue?: string; name?: string }) => o?.defaultValue ?? o?.name ?? k, language: 'en' }),
}));

/** The stored page document the next mount resolves. */
let storedPage: Record<string, unknown> = {};

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ pages: [storedPage], objects: [], apps: [], getTypeStatus: () => 'ready' }),
}));

vi.mock('../MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));

// Module scope, never a `beforeAll`: the `page`, `page:header` and
// `element:text` renderers.
import '@object-ui/components';
// Loaded on demand by the expression provider: paid at collection, never
// inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { AdapterCtx, FilterScopeProvider, SchemaRendererProvider } from '@object-ui/react';
import { PageView } from '../PageView';
import { ShellPageActionsScope } from '../../layout/ShellPageActions';

const text = (id: string, content: string) => ({ type: 'element:text', id, properties: { content } });

/** A page with no header of its own: the renderer drew its name as an `h1`. */
const PLAIN = {
  name: 'welcome',
  label: 'Welcome',
  description: 'Where the team starts the day.',
  type: 'app',
  regions: [{ name: 'main', components: [text('body', 'Body copy')] }],
};

/** A page whose author wrote a titled `page:header` that differs from the page's name. */
const AUTHORED = {
  name: 'contact',
  label: 'Contact Form',
  type: 'app',
  regions: [
    { name: 'header', components: [{ type: 'page:header', properties: { title: 'Get in touch', subtitle: 'We answer within a day.' } }] },
    { name: 'main', components: [text('body', 'Body copy')] },
  ],
};

function mount(page: Record<string, unknown>, { shell }: { shell?: boolean } = {}) {
  storedPage = page;
  const ds = { find: vi.fn(async () => ({ data: [] })), findOne: vi.fn(async () => null) };
  const route = (
    <MemoryRouter initialEntries={[`/apps/cloud/page/${page.name as string}`]}>
      <Routes>
        <Route path="/apps/:app/page/:pageName" element={<PageView />} />
      </Routes>
    </MemoryRouter>
  );
  render(
    <AdapterCtx.Provider value={ds as never}>
      <SchemaRendererProvider dataSource={ds as never}>
        <FilterScopeProvider currentUserId="u1" currentOrgId="o1">
          {shell === undefined ? route : <ShellPageActionsScope on={shell}>{route}</ShellPageActionsScope>}
        </FilterScopeProvider>
      </SchemaRendererProvider>
    </AdapterCtx.Provider>,
  );
}

const settle = (ms = 50) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });

beforeEach(() => {
  setWidth(1280);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })));
});

afterEach(() => {
  cleanup();
  setWidth(1024);
  vi.unstubAllGlobals();
});

describe('objectstack#36111 — a custom page opens with the console page header', () => {
  it('the fixtures are pages the spec accepts', () => {
    for (const page of [PLAIN, AUTHORED]) {
      const parsed = PageSchema.safeParse(page);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  it('a column page with no header of its own: the bar names it as plain text, the column holds its `h1` and description, once', async () => {
    mount(PLAIN);
    await screen.findByText('Body copy');
    const header = screen.getByTestId('page-header');
    expect(header).toHaveAttribute('data-posture', 'column');
    expect(within(header).queryByRole('heading')).toBeNull();
    expect(within(header).getByTestId('page-header-name').textContent).toBe('Welcome');
    expect(within(header).queryByText('Where the team starts the day.')).toBeNull();
    // The renderer draws the title and the description in the column, once.
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Welcome');
    expect(header.contains(h1s[0])).toBe(false);
    expect(screen.getAllByText('Where the team starts the day.')).toHaveLength(1);
    // The header sits above the page's scroller, not inside it.
    expect(header.parentElement?.querySelector(':scope > .overflow-auto')).not.toBeNull();
  });

  it('a column page that authors a titled `page:header`: the author\'s title is the page\'s one `h1`, not stepped down', async () => {
    mount(AUTHORED);
    await screen.findByText('Body copy');
    const header = screen.getByTestId('page-header');
    expect(within(header).queryByRole('heading')).toBeNull();
    expect(within(header).getByTestId('page-header-name').textContent).toBe('Contact Form');
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Get in touch');
    expect(screen.queryByRole('heading', { level: 2, name: 'Get in touch' })).toBeNull();
    expect(screen.getByText('We answer within a day.')).toBeInTheDocument();
  });

  it('a toolbar page (`record`) keeps the header above: its name in the header\'s `h1`, once', async () => {
    mount({ ...PLAIN, name: 'welcome_record', type: 'record' });
    await screen.findByText('Body copy');
    const header = screen.getByTestId('page-header');
    expect(header).toHaveAttribute('data-posture', 'row');
    expect(within(header).getByRole('heading', { level: 1 }).textContent).toBe('Welcome');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('the shell\'s button group sits at the header\'s right once the shell turns it on, and nowhere while it is off', async () => {
    mount(PLAIN, { shell: true });
    await screen.findByText('Body copy');
    const header = screen.getByTestId('page-header');
    expect(within(header).getByTestId('shell-page-actions')).toBeInTheDocument();
    expect(screen.getAllByTestId('shell-page-actions')).toHaveLength(1);
    cleanup();

    mount(PLAIN, { shell: false });
    await screen.findByText('Body copy');
    expect(screen.queryByTestId('shell-page-actions')).not.toBeInTheDocument();
  });

  it('a phone keeps the face it had: no console header, the renderer\'s own title', async () => {
    setWidth(375);
    mount(PLAIN, { shell: true });
    await screen.findByText('Body copy');
    await settle();
    expect(screen.queryByTestId('page-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('shell-page-actions')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome');
  });
});

/**
 * objectstack#41710 — a source page (`kind: 'html'`) of type `record`, or with
 * no type, has its one `h1` at every width (ADR-0167 D3, "A source page"). From
 * 768 px up the console header draws it (a toolbar page); on a phone no header
 * is drawn, and the frame draws it above the source. Before the fix the phone
 * case had none: the frame delegated a record page's `h1` to a `page:header` a
 * source page cannot hold. The frame's half is pinned in `@object-ui/components`
 * `page-single-h1`.
 */
describe('objectstack#41710 — a record or untyped source page has exactly one h1 at phone and desktop width', () => {
  const sourcePage = (type?: string) => ({
    name: type ? `desk_${type}` : 'desk_untyped',
    label: 'Task desk',
    ...(type ? { type } : {}),
    kind: 'html',
    source: '<flex><action:button label="Open the desk" /></flex>',
  });

  it('the fixtures are pages the spec accepts', () => {
    for (const page of [sourcePage('record'), sourcePage()]) {
      const parsed = PageSchema.safeParse(page);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  for (const type of ['record', undefined]) {
    const name = type ?? 'no type';

    it(`${name}, 390 px: no console header, the frame's h1 names the page, once`, async () => {
      setWidth(390);
      mount(sourcePage(type));
      await screen.findByText('Open the desk');
      await settle();
      expect(screen.queryByTestId('page-header')).not.toBeInTheDocument();
      const h1s = screen.getAllByRole('heading', { level: 1 });
      expect(h1s).toHaveLength(1);
      expect(h1s[0].textContent).toBe('Task desk');
    });

    it(`${name}, 1280 px: the console header's h1 names the page, once`, async () => {
      mount(sourcePage(type));
      await screen.findByText('Open the desk');
      const header = screen.getByTestId('page-header');
      const h1s = screen.getAllByRole('heading', { level: 1 });
      expect(h1s).toHaveLength(1);
      expect(header.contains(h1s[0])).toBe(true);
      expect(h1s[0].textContent).toBe('Task desk');
    });
  }
});
