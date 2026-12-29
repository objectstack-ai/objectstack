// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#30327 and the ui half of objectstack#30331 — the New datasource
 * dialog.
 *
 * #30327: the dialog started on the managed schema mode, which has no Sync and
 * whose schema sync adds an object's columns to an existing table of the same
 * name, on a page whose purpose is to read an existing database. Nothing said
 * what either mode does, and a managed row just had no Sync button.
 * #30331: a text box's default (SQLite's `:memory:`) was the box's VALUE, read
 * as a hint, so a typed path was appended to it (`:memory:/tmp/parts.db`).
 *
 * What is pinned:
 *  - (a) a new datasource starts on External, the select says what External
 *    does and when to pick it, and Create sends `schemaMode: 'external'` with
 *    the `external: {}` block the schema requires;
 *  - (b) choosing Managed swaps the sentence for the managed one, and Create
 *    sends `managed` with no block;
 *  - (c) a text or number box with a default starts empty with the default as
 *    its placeholder; a typed path is the whole value, and Test and Create
 *    send exactly it;
 *  - (d) CONTROL: a box left empty sends its default, so the request is what
 *    it was; a switch keeps its default as its value;
 *  - (e) an edit shows the stored values, no placeholder, and sends them as
 *    they stand;
 *  - (f) a managed row says why it has no Sync; an external row and the
 *    primary datasource say nothing;
 *  - (g) zh: the sentences read in Chinese.
 *
 * objectstack#31389 — a driver the catalog marks `federationOnly` (Oracle, SQL
 * Server) is offered the federation modes alone:
 *  - (h) its Schema mode select has no Managed option, the reason sentence
 *    shows, and Create sends `external` with the block;
 *  - (i) a Managed choice made on another driver moves to External when such a
 *    driver is chosen;
 *  - (j) CONTROL: an unmarked driver (PostgreSQL) still offers all three modes
 *    and shows no reason sentence.
 *
 * objectstack#39398 (ADR-0070 D1) — a create naming no package is refused
 * `422 WRITABLE_PACKAGE_REQUIRED` with `details.writablePackages`:
 *  - (k) the dialog asks in the console's language, never in the server's
 *    sentence, with one button per package it named, raises no toast, and
 *    stays open;
 *  - (l) picking one sends the same create again with that `package`, and the
 *    created datasource is reported;
 *  - (m) no writable package: the line stands alone, nothing is chosen;
 *  - (n) CONTROL: another refusal of the create is the toast it was.
 *  Those four run with a package list that cannot be read.
 *
 * objectstack#43582 — the form asks for the owning package first:
 *  - (o) opened from a package (`?package=`), it is chosen: one press of
 *    Create names it, and nothing is refused;
 *  - (p) opened from Setup, nothing is chosen and Create waits; the options are
 *    the packages the server says are writable; the first create names the pick;
 *  - (q) opened from a read-only base, its listed `.custom` pair is chosen; a
 *    package that is not offered is not;
 *  - (t) the only package on offer is chosen;
 *  - (r) with no writable package the field says so, offers a new one, and
 *    Create waits;
 *  - (s) an edit has no such field and sends no package.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@object-ui/i18n';
import { toast } from 'sonner';
import { twoLanguageSay, type SetupAccessKey, type WordValues } from '../../setup/positions/setupAccessWords.js';

type Reply = { ok: boolean; status: number; text: () => Promise<string>; json: () => Promise<unknown> };

const state = vi.hoisted(() => ({
  fetch: (async () => undefined) as unknown as (url: string, init?: RequestInit) => Promise<unknown>,
  // STABLE identity, like the real memoized client.
  metadataClient: {},
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => (url: string, init?: RequestInit) => state.fetch(url, init),
}));
vi.mock('../useMetadata.js', () => ({
  useMetadataClient: () => state.metadataClient,
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() },
}));

import { DatasourceResourcePage } from './DatasourceResourcePage';

// The zh rows (g) reads live in the `studio` namespace's lazily fetched `zh`
// catalogue; resident before any case, so they read synchronously.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
// The page loads these on demand: paid here, so no clocked case waits for them.
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';

/** The page's own word, read from the catalogue the page draws (objectstack#44832). */
const word = (key: SetupAccessKey<'datasources'>, locale: string, values?: WordValues) =>
  twoLanguageSay('datasources', locale)(key, values);
await loadStudioCatalogue('zh');

afterEach(() => {
  cleanup();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

const reply = (status: number, payload: unknown): Reply => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(payload),
  json: async () => payload,
});
const ok = (data: unknown, status = 200) => reply(status, { success: true, data });

/** The catalog's SQLite entry as `GET /datasources/drivers` serves it: a defaulted text box and a defaulted switch. */
const SQLITE = {
  id: 'sqlite',
  label: 'SQLite',
  configSchema: {
    properties: {
      filename: { type: 'string', title: 'Filename', default: ':memory:', description: 'Database file path, or ":memory:" for an ephemeral database' },
      wal: { type: 'boolean', title: 'WAL', default: true },
    },
  },
};
/** A defaulted number box beside a defaulted text box. */
const POSTGRES = {
  id: 'postgres',
  label: 'PostgreSQL',
  configSchema: {
    properties: {
      host: { type: 'string', title: 'Host', default: 'localhost' },
      port: { type: 'integer', title: 'Port', default: 5432 },
      database: { type: 'string', title: 'Database' },
    },
  },
};

/**
 * The catalog's federation-only entries, as `GET /datasources/drivers` serves
 * them: the mark is the catalog's `federationOnly`, the form keeps no driver
 * list of its own (objectstack#31389).
 */
const ORACLE = {
  id: 'oracle',
  label: 'Oracle Database',
  federationOnly: true,
  configSchema: { properties: { connectString: { type: 'string', title: 'Connect string' } } },
};
const MSSQL = {
  id: 'mssql',
  label: 'SQL Server',
  federationOnly: true,
  configSchema: {
    properties: {
      host: { type: 'string', title: 'Host' },
      database: { type: 'string', title: 'Database' },
    },
  },
};

interface Seen { method: string; url: string; body?: Record<string, unknown> }

function renderPage(opts: {
  rows?: unknown[];
  stored?: Record<string, unknown>;
  language?: string;
  /** Answers a create in place of the default `201` (objectstack#39398). */
  post?: (body: Record<string, unknown> | undefined) => Reply | undefined;
  /** The rows `GET /packages` serves; absent, that read fails (objectstack#43582). */
  packages?: unknown[];
} = {}) {
  const seen: Seen[] = [];
  state.fetch = (async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    seen.push({ method, url, body });
    if (url === '/api/v1/datasources/drivers') return ok({ drivers: [SQLITE, POSTGRES, ORACLE, MSSQL] });
    if (url === '/api/v1/datasources' && method === 'GET') return ok({ datasources: opts.rows ?? [] });
    if (url === '/api/v1/datasources' && method === 'POST') return opts.post?.(body) ?? ok({ datasource: { name: body?.name } }, 201);
    if (url === '/api/v1/packages' && method === 'GET' && opts.packages) return ok({ packages: opts.packages });
    if (url === '/api/v1/datasources/test') return ok({ result: { ok: true } });
    if (opts.stored && url === `/api/v1/datasources/${String(opts.stored.name)}` && method === 'GET') {
      return ok({ datasource: opts.stored });
    }
    if (opts.stored && url === `/api/v1/datasources/${String(opts.stored.name)}` && method === 'PATCH') {
      return ok({ datasource: { name: opts.stored.name } });
    }
    return reply(404, { success: false, error: { code: 'NOT_FOUND', message: `unexpected ${method} ${url}` } });
  }) as typeof state.fetch;
  render(
    <I18nProvider config={{ defaultLanguage: opts.language ?? 'en', detectBrowserLanguage: false }}>
      <DatasourceResourcePage />
    </I18nProvider>,
  );
  return seen;
}

/** The input or select trigger beside a form label (the page's labels carry no `htmlFor`). */
function controlUnder(label: string | RegExp): HTMLElement {
  const lab = screen.getByText(label, { selector: 'label' });
  // A switch sits beside the div that holds its label; every other control under it.
  const control = lab.parentElement?.querySelector('input, [role="combobox"], [role="switch"]')
    ?? lab.parentElement?.parentElement?.querySelector('[role="switch"]');
  expect(control, `no control beside the "${String(label)}" label`).toBeTruthy();
  return control as HTMLElement;
}

async function openNew(language = 'en') {
  fireEvent.click(await screen.findByRole('button', { name: word('new', language === 'zh' ? 'zh-CN' : 'en-US') }));
  return screen.findByRole('dialog');
}

async function chooseDriver(label: string) {
  await userEvent.click(controlUnder(/^Driver/));
  await userEvent.click(await screen.findByRole('option', { name: label }));
}

async function chooseMode(name: RegExp) {
  await userEvent.click(controlUnder('Schema mode'));
  await userEvent.click(await screen.findByRole('option', { name }));
}

const lastWrite = (seen: Seen[], method: string, url: string) => {
  const hits = seen.filter((r) => r.method === method && r.url === url);
  expect(hits.length, `a ${method} ${url} was sent`).toBeGreaterThan(0);
  return hits[hits.length - 1].body ?? {};
};

const EN = 'en-US';
const ZH = 'zh-CN';

describe('New datasource — starts on External and says what each schema mode does (objectstack#30327)', () => {
  it('(a) starts on External with its sentence, and Create sends external with the block', async () => {
    const seen = renderPage();
    const dialog = await openNew();
    expect(within(controlUnder('Schema mode')).getByText(word('schemaModeExternal', EN))).toBeTruthy();
    expect(within(dialog).getByTestId('datasource-schema-mode-hint').textContent).toBe(word('schemaModeExternalHint', EN));
    fireEvent.change(controlUnder('Name *'), { target: { value: 'parts_db' } });
    fireEvent.change(controlUnder('Filename'), { target: { value: '/srv/data/parts.db' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Create datasource/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const post = lastWrite(seen, 'POST', '/api/v1/datasources');
    expect(post).toMatchObject({ name: 'parts_db', driver: 'sqlite', schemaMode: 'external', config: { filename: '/srv/data/parts.db' } });
    expect(post.external).toEqual({});
  });

  it('(b) Managed swaps the sentence, and Create sends managed with no block', async () => {
    const seen = renderPage();
    const dialog = await openNew();
    await chooseMode(/^Managed/);
    expect(within(dialog).getByTestId('datasource-schema-mode-hint').textContent).toBe(word('schemaModeManagedHint', EN));
    await chooseMode(/^Validate only/);
    expect(within(dialog).getByTestId('datasource-schema-mode-hint').textContent).toBe(word('schemaModeValidateOnlyHint', EN));
    await chooseMode(/^Managed/);
    fireEvent.change(controlUnder('Name *'), { target: { value: 'scratch' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Create datasource/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const post = lastWrite(seen, 'POST', '/api/v1/datasources');
    expect(post.schemaMode).toBe('managed');
    expect('external' in post).toBe(false);
  });
});

describe('New datasource — a box default is a placeholder, not a value (objectstack#30331)', () => {
  it('(c) Filename starts empty with :memory: as its placeholder; a typed path is the whole value', async () => {
    const seen = renderPage();
    const dialog = await openNew();
    const filename = controlUnder('Filename') as HTMLInputElement;
    expect(filename.value).toBe('');
    expect(filename.placeholder).toBe(':memory:');
    await userEvent.type(filename, '/srv/data/parts.db');
    expect(filename.value).toBe('/srv/data/parts.db');
    fireEvent.click(within(dialog).getByRole('button', { name: /Test connection/ }));
    await waitFor(() => expect(seen.some((r) => r.url === '/api/v1/datasources/test')).toBe(true));
    expect(lastWrite(seen, 'POST', '/api/v1/datasources/test')).toMatchObject({ driver: 'sqlite', config: { filename: '/srv/data/parts.db', wal: true } });
  });

  it('(d) CONTROL: boxes left empty send their defaults; a switch keeps its default as its value', async () => {
    const seen = renderPage();
    const dialog = await openNew();
    expect((controlUnder('WAL')).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(dialog).getByRole('button', { name: /Test connection/ }));
    await waitFor(() => expect(seen.some((r) => r.url === '/api/v1/datasources/test')).toBe(true));
    expect(lastWrite(seen, 'POST', '/api/v1/datasources/test').config).toEqual({ filename: ':memory:', wal: true });

    await chooseDriver('PostgreSQL');
    const host = controlUnder('Host') as HTMLInputElement;
    const port = controlUnder('Port') as HTMLInputElement;
    expect([host.value, host.placeholder]).toEqual(['', 'localhost']);
    expect([port.value, port.placeholder]).toEqual(['', '5432']);
    fireEvent.change(controlUnder('Name *'), { target: { value: 'warehouse' } });
    fireEvent.change(controlUnder('Database'), { target: { value: 'wh' } });
    // Typed then cleared counts as empty.
    fireEvent.change(host, { target: { value: 'db' } });
    fireEvent.change(host, { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Create datasource/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(lastWrite(seen, 'POST', '/api/v1/datasources').config).toEqual({ host: 'localhost', port: 5432, database: 'wh' });
  });

  it('(e) an edit shows the stored values with no placeholder, and sends them as they stand', async () => {
    const stored = { name: 'parts_db', driver: 'sqlite', schemaMode: 'external', config: { filename: '/srv/data/parts.db' }, origin: 'runtime', hasSecret: false };
    const seen = renderPage({ rows: [{ name: 'parts_db', driver: 'sqlite', origin: 'runtime', status: 'ok', schemaMode: 'external' }], stored });
    fireEvent.click(await screen.findByTitle(word('edit', EN)));
    const dialog = await screen.findByRole('dialog');
    const filename = controlUnder('Filename') as HTMLInputElement;
    expect(filename.value).toBe('/srv/data/parts.db');
    expect(filename.placeholder).toBe('');
    fireEvent.click(within(dialog).getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(lastWrite(seen, 'PATCH', '/api/v1/datasources/parts_db').config).toEqual({ filename: '/srv/data/parts.db' });
  });
});

describe('A managed row says why it has no Sync (objectstack#30327)', () => {
  const rows = [
    { name: 'default', driver: 'sqlite', origin: 'code', status: 'ok', schemaMode: 'managed' },
    { name: 'scratch', driver: 'sqlite', origin: 'runtime', status: 'ok', schemaMode: 'managed' },
    { name: 'parts_db', driver: 'sqlite', origin: 'runtime', status: 'ok', schemaMode: 'external' },
  ];
  const rowOf = (name: string) => {
    const row = screen.getByText(name, { selector: 'code' }).closest('div.flex.items-center.gap-3');
    if (!(row instanceof HTMLElement)) throw new Error(`no ${name} row`);
    return row;
  };

  it('(f) the managed row carries the note; the external row and the primary datasource do not', async () => {
    renderPage({ rows });
    await screen.findByText('scratch', { selector: 'code' });
    expect(within(rowOf('scratch')).getByTestId('datasource-no-sync-note').textContent).toBe(word('noSyncManaged', EN));
    expect(within(rowOf('scratch')).queryByRole('button', { name: word('sync', EN) })).toBeNull();
    expect(within(rowOf('parts_db')).queryByTestId('datasource-no-sync-note')).toBeNull();
    expect(within(rowOf('parts_db')).getByRole('button', { name: word('sync', EN) })).toBeTruthy();
    expect(within(rowOf('default')).queryByTestId('datasource-no-sync-note')).toBeNull();
  });

  it('(g) zh: the mode sentences and the note read in Chinese', async () => {
    for (const key of [
      'schemaModeExternal',
      'schemaModeManaged',
      'schemaModeExternalHint',
      'schemaModeManagedHint',
      'schemaModeValidateOnlyHint',
      'noSyncManaged',
    ] as const) {
      expect(word(key, ZH), key).toMatch(/\p{Script=Han}/u);
      expect(word(key, ZH), key).not.toBe(word(key, EN));
    }
    renderPage({ rows, language: 'zh' });
    await screen.findByText('scratch', { selector: 'code' });
    expect(within(rowOf('scratch')).getByTestId('datasource-no-sync-note').textContent).toBe(word('noSyncManaged', ZH));
    const dialog = await openNew('zh');
    expect(within(dialog).getByTestId('datasource-schema-mode-hint').textContent).toBe(word('schemaModeExternalHint', ZH));
  });
});

/** The Schema mode select's option names, read with the select open. */
async function modeOptions(): Promise<string[]> {
  await userEvent.click(controlUnder('Schema mode'));
  const names = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
  await userEvent.keyboard('{Escape}');
  return names;
}

describe('A federation-only driver is offered the federation modes alone (objectstack#31389)', () => {
  const FEDERATION_MODES = [word('schemaModeExternal', EN), word('schemaModeValidateOnly', EN)];

  it.each([
    ['Oracle Database', 'oracle', 'Connect string', { connectString: 'db.example.com:1521/ORCLPDB1' }],
    ['SQL Server', 'mssql', 'Host', { host: 'sql.example.com' }],
  ] as const)('(h) %s: no Managed, the reason shows, and Create sends external', async (label, id, field, config) => {
    const seen = renderPage();
    const dialog = await openNew();
    await chooseDriver(label);
    expect(await modeOptions()).toEqual(FEDERATION_MODES);
    expect(within(dialog).getByTestId('datasource-schema-mode-federation-only').textContent)
      .toBe(word('schemaModeFederationOnly', EN));
    fireEvent.change(controlUnder('Name *'), { target: { value: 'legacy_erp' } });
    fireEvent.change(controlUnder(field), { target: { value: Object.values(config)[0] } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Create datasource/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const post = lastWrite(seen, 'POST', '/api/v1/datasources');
    expect(post).toMatchObject({ name: 'legacy_erp', driver: id, schemaMode: 'external', config });
    expect(post.external).toEqual({});
  });

  it('(i) Managed chosen on PostgreSQL moves to External when SQL Server is chosen', async () => {
    renderPage();
    const dialog = await openNew();
    await chooseDriver('PostgreSQL');
    await chooseMode(/^Managed/);
    await chooseDriver('SQL Server');
    expect(within(controlUnder('Schema mode')).getByText(word('schemaModeExternal', EN))).toBeTruthy();
    expect(within(dialog).getByTestId('datasource-schema-mode-hint').textContent).toBe(word('schemaModeExternalHint', EN));
  });

  it('(j) CONTROL: PostgreSQL offers all three modes and no reason sentence', async () => {
    renderPage();
    const dialog = await openNew();
    await chooseDriver('PostgreSQL');
    expect(await modeOptions()).toEqual([
      word('schemaModeExternal', EN),
      word('schemaModeManaged', EN),
      word('schemaModeValidateOnly', EN),
    ]);
    expect(within(dialog).queryByTestId('datasource-schema-mode-federation-only')).toBeNull();
  });

  it('zh: the reason reads in Chinese', () => {
    const key = 'schemaModeFederationOnly';
    expect(word(key, ZH)).toMatch(/\p{Script=Han}/u);
    expect(word(key, ZH)).not.toBe(word(key, EN));
  });
});

describe('New datasource — the package it is saved in (objectstack#39398, ADR-0070 D1)', () => {
  const SENTENCE = "Cannot create datasource 'parts_db' with no package: name one with `package` in the request body. Nothing was saved.";
  const landingRefusal = (writablePackages: string[]) =>
    reply(422, { success: false, error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: SENTENCE, details: { writablePackages } } });
  /** Refuses a create naming no package; saves one naming a package. */
  const landingDoor = (writablePackages: string[]) => (body: Record<string, unknown> | undefined) =>
    body?.package === undefined ? landingRefusal(writablePackages) : ok({ datasource: { name: body?.name } }, 201);

  async function createParts() {
    const dialog = await openNew();
    fireEvent.change(controlUnder('Name *'), { target: { value: 'parts_db' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Create datasource/ }));
    return dialog;
  }

  it('(k) a create naming no package asks for one, with one button per writable package', async () => {
    const seen = renderPage({ post: landingDoor(['sales_pkg', 'ops_pkg']) });
    const dialog = await createParts();
    const pick = await within(dialog).findByTestId('datasource-landing-pick');

    expect(within(pick).getByRole('alert').textContent).toBe(word('packagePick', EN));
    expect(dialog.textContent).not.toContain(SENTENCE);
    expect(within(pick).getAllByRole('button').map((b) => b.getAttribute('data-testid')))
      .toEqual(['datasource-landing-ops_pkg', 'datasource-landing-sales_pkg']);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(lastWrite(seen, 'POST', '/api/v1/datasources').package).toBeUndefined();
  });

  it('(l) picking a package sends the same create again into it', async () => {
    const seen = renderPage({ post: landingDoor(['sales_pkg', 'ops_pkg']) });
    const dialog = await createParts();
    fireEvent.click(await within(dialog).findByTestId('datasource-landing-sales_pkg'));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const posts = seen.filter((r) => r.method === 'POST' && r.url === '/api/v1/datasources');
    expect(posts.map((p) => p.body?.package)).toEqual([undefined, 'sales_pkg']);
    expect({ ...posts[1].body, package: undefined }).toEqual({ ...posts[0].body, package: undefined });
  });

  it('(m) no writable package: the line stands alone and nothing is chosen', async () => {
    const seen = renderPage({ post: landingDoor([]) });
    const dialog = await createParts();
    const pick = await within(dialog).findByTestId('datasource-landing-pick');

    expect(within(pick).getByRole('alert').textContent).toBe(word('packageRefused', EN));
    expect(dialog.textContent).not.toContain(SENTENCE);
    expect(within(pick).queryAllByRole('button')).toEqual([]);
    expect(seen.filter((r) => r.method === 'POST' && r.url === '/api/v1/datasources')).toHaveLength(1);
  });

  it('(n) CONTROL: another refusal of the create is a toast, with no package pick', async () => {
    renderPage({ post: () => reply(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'bad config' } }) });
    const dialog = await createParts();

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(within(dialog).queryByTestId('datasource-landing-pick')).toBeNull();
  });
});

describe('New datasource — the form asks for the owning package (objectstack#43582)', () => {
  const pkg = (id: string, name: string, writable = true) => ({ manifest: { id, name, version: '1.0.0' }, writable });
  const SALES = pkg('com.acme.sales', 'Sales');
  const OPS = pkg('com.acme.ops', 'Operations');
  const CODE_BASE = pkg('com.acme.crm', 'CRM', false);

  const from = (search: string) => window.history.replaceState(null, '', `/apps/setup/metadata/datasource${search}`);
  afterEach(() => from(''));

  const createButton = (dialog: HTMLElement) =>
    within(dialog).getByRole('button', { name: /Create datasource/ }) as HTMLButtonElement;
  const posts = (seen: Seen[]) => seen.filter((r) => r.method === 'POST' && r.url === '/api/v1/datasources');
  async function openNamed() {
    const dialog = await openNew();
    fireEvent.change(controlUnder('Name *'), { target: { value: 'parts_db' } });
    return dialog;
  }

  it('(o) opened from a package, that package is chosen and one press of Create names it', async () => {
    from('?package=com.acme.sales');
    const seen = renderPage({ packages: [OPS, SALES] });
    const dialog = await openNamed();
    expect(within(dialog).getByTestId('datasource-package').textContent).toContain('com.acme.sales');
    fireEvent.click(createButton(dialog));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(posts(seen).map((p) => p.body?.package)).toEqual(['com.acme.sales']);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a chosen package that is synced with files says that a datasource cannot be synced (objectstack#46783)', async () => {
    from('?package=com.acme.sales');
    renderPage({ packages: [OPS, { ...SALES, syncedTypes: ['object'] }] });
    const dialog = await openNamed();
    expect(within(dialog).getByTestId('package-ask-synced-note').textContent).toContain('Sales');
    expect(createButton(dialog).disabled).toBe(false);
  });

  it('(p) opened from Setup, Create waits for a pick among the writable packages, and the first create names it', async () => {
    const seen = renderPage({ packages: [SALES, CODE_BASE, OPS] });
    const dialog = await openNamed();
    expect(createButton(dialog).disabled).toBe(true);

    await userEvent.click(within(dialog).getByTestId('datasource-package'));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.getAttribute('data-testid')))
      .toEqual(['datasource-package-option-com.acme.ops', 'datasource-package-option-com.acme.sales']);
    await userEvent.click(options[0]);
    expect(createButton(dialog).disabled).toBe(false);
    fireEvent.click(createButton(dialog));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(posts(seen).map((p) => p.body?.package)).toEqual(['com.acme.ops']);
  });

  it('(q) opened from a read-only base, its listed pair is chosen; without the pair, nothing is', async () => {
    from('?package=com.acme.crm');
    renderPage({ packages: [SALES, CODE_BASE, pkg('com.acme.crm.custom', 'CRM customization')] });
    expect(within(await openNew()).getByTestId('datasource-package').textContent).toContain('com.acme.crm.custom');
    cleanup();

    renderPage({ packages: [SALES, OPS, CODE_BASE] });
    const dialog = await openNamed();
    expect(within(dialog).getByTestId('datasource-package').textContent).toBe(word('packageChoose', EN));
    expect(createButton(dialog).disabled).toBe(true);
  });

  it('(t) opened from Setup, the only package on offer is chosen', async () => {
    renderPage({ packages: [CODE_BASE, SALES] });
    const dialog = await openNamed();
    expect(within(dialog).getByTestId('datasource-package').textContent).toContain('com.acme.sales');
    expect(createButton(dialog).disabled).toBe(false);
  });

  it('(r) with no writable package the field says so and offers a new one, and Create waits', async () => {
    renderPage({ packages: [CODE_BASE] });
    const dialog = await openNamed();
    const field = within(dialog).getByTestId('datasource-package-field');
    expect(field.textContent).toContain(word('packageNone', EN));
    expect(within(field).queryByTestId('datasource-package')).toBeNull();
    expect(within(field).getByTestId('datasource-package-new')).toBeTruthy();
    expect(createButton(dialog).disabled).toBe(true);
  });

  it('(s) an edit has no package field and sends no package', async () => {
    const row = { name: 'parts_db', driver: 'sqlite', schemaMode: 'external', origin: 'runtime' };
    const seen = renderPage({ rows: [row], stored: { ...row, config: { filename: '/srv/parts.db' } }, packages: [SALES] });
    fireEvent.click(await screen.findByTitle(word('edit', EN)));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByTestId('datasource-package-field')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: word('saveChanges', EN) }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(lastWrite(seen, 'PATCH', '/api/v1/datasources/parts_db')).not.toHaveProperty('package');
  });
});
