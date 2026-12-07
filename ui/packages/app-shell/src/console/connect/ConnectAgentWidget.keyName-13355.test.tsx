// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Connect an Agent → New API key mints a key only under a name the person
 * typed, and only after a confirm that names it (objectui#13355).
 *
 * The defect: `mintKey` posted `name: keyName.trim() || 'agent-key'`, so one
 * click on "Create key" with the name box empty minted a key called
 * `agent-key`, with no confirm. Setup → API Keys → Create Key (the
 * `sys_api_key` `create_api_key` action) requires the name. This file holds the
 * widget to that:
 *
 *  - §1 a blank (or whitespace-only) name cannot mint: the button is disabled
 *    and `POST /api/v1/keys` is never sent;
 *  - §2 a typed name opens the in-app confirm naming the key, and Cancel mints
 *    nothing;
 *  - §3 confirming posts exactly the typed (trimmed) name, never a default, and
 *    the key is revealed once.
 *
 * Since objectstack#39906 the key form sits at the bottom of the Connected
 * rail, behind New API key, so those cases open it first. The later blocks
 * hold the page's shape: a picker of six assistants that remembers the choice
 * on this browser, three steps for the chosen one, and the SKILL.md download
 * and the way to a new key in the footer line. The reachability block holds
 * that claude.ai (web) and Doubao Work's cloud tasks are marked not available
 * on an address that is not public HTTPS, in step 2 only. The packs block holds
 * that no protocol word appears in any pack except where a client's own form
 * or menu names it.
 *
 * `fetch` is stubbed by path; `t` echoes the KEY (with the `name`, `address`
 * or `assistant` option appended when one is passed), as the sibling suites
 * do, so the assertions read which string the widget asked for and with which
 * value.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: { name?: string; address?: string; assistant?: string }) => {
      const arg = opts?.name ?? opts?.address ?? opts?.assistant;
      return typeof arg === 'string' ? `«${key}|${arg}»` : `«${key}»`;
    },
    language: 'en',
  }),
}));

// The Connected rail (and the New API key form at its bottom) renders for a
// signed-in person with an adapter: both empty lists.
const adapter = {
  getClient: () => ({
    oauth: { authorizedClients: { list: vi.fn(async () => ({ clients: [], truncated: false })) } },
  }),
  find: vi.fn(async () => ({ data: [] })),
  update: vi.fn(),
};
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'user_me' }, activeOrganization: null, organizations: [] }),
}));

import { ConnectAgent } from './ConnectAgentWidget';
import { isPublicHttpsAddress } from './deploymentReach';
import { builtInLocales } from '@object-ui/i18n/locales';

const MINTED_KEY = 'osk_test_0123456789';

let fetchMock: ReturnType<typeof vi.fn>;
/** The `routes.mcp` discovery answers; a case may point it at another address. */
let discoveredMcp = '/api/v1/mcp';

/** The bodies of every `POST /api/v1/keys` the widget sent. */
function keyPosts(): unknown[] {
  return fetchMock.mock.calls
    .filter(([input]) => String(input).includes('/api/v1/keys'))
    .map(([, init]) => JSON.parse(String((init as RequestInit | undefined)?.body ?? 'null')));
}

beforeEach(() => {
  window.localStorage.clear();
  discoveredMcp = '/api/v1/mcp';
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/v1/discovery')) {
      return new Response(JSON.stringify({ data: { routes: { mcp: discoveredMcp } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/api/v1/keys')) {
      const sent = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
      return new Response(
        JSON.stringify({ success: true, data: { name: sent.name, key: MINTED_KEY } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Render and wait for discovery to settle: the assistant picker is up. */
async function renderPage() {
  const view = render(<ConnectAgent />);
  await screen.findByRole('radiogroup', { name: '«connectAgent.client.title»' });
  return view;
}

/** The key form waits behind the rail's New API key button; open it and return its name box. */
async function renderSettled() {
  await renderPage();
  const rail = await screen.findByTestId('connected-rail');
  fireEvent.click(within(rail).getByRole('button', { name: '«connectAgent.access.newKey»' }));
  return screen.findByPlaceholderText('«connectAgent.apiKey.namePlaceholder»');
}

/** Pick an assistant in the picker. */
function pickClient(label: string) {
  fireEvent.click(screen.getByRole('radio', { name: label }));
}

const PICKER_LABELS = [
  'Claude',
  'Codex',
  'Cursor',
  'WorkBuddy',
  // Product names a pack may write in its own script (zh: 豆包工作 / 千问办公).
  '«connectAgent.doubao.title»',
  '«connectAgent.qwenwork.title»',
];

const pickerTiles = () =>
  within(screen.getByRole('radiogroup', { name: '«connectAgent.client.title»' })).getAllByRole('radio');

const createButton = () => screen.getByRole('button', { name: '«connectAgent.apiKey.mint»' });

/** The confirm's own Create key: the form's one sits behind the modal. */
function confirmButton(dialog: HTMLElement): HTMLElement {
  const confirm = Array.from(dialog.querySelectorAll('button')).find(
    (b) => b.textContent === '«connectAgent.apiKey.mint»',
  );
  expect(confirm, 'the confirm offers a Create key action').toBeDefined();
  return confirm!;
}

describe('Connect an Agent mints a key only under a typed, confirmed name (objectui#13355)', () => {
  it('§1 a blank or whitespace-only name cannot mint', async () => {
    const input = await renderSettled();

    expect(createButton()).toBeDisabled();
    fireEvent.click(createButton());

    fireEvent.change(input, { target: { value: '   ' } });
    expect(createButton()).toBeDisabled();
    fireEvent.click(createButton());

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(keyPosts()).toEqual([]);
  });

  it('§2 a typed name opens a confirm naming the key, and Cancel mints nothing', async () => {
    const input = await renderSettled();
    fireEvent.change(input, { target: { value: 'ci-agent' } });
    expect(createButton()).toBeEnabled();

    fireEvent.click(createButton());
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('«connectAgent.apiKey.confirmTitle|ci-agent»');
    // Opening the confirm is not minting.
    expect(keyPosts()).toEqual([]);

    fireEvent.click(within(dialog).getByRole('button', { name: '«common.cancel»' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(keyPosts()).toEqual([]);
    // The typed name survives a Cancel, so the person can try again.
    expect(input).toHaveValue('ci-agent');
  });

  it('§3 confirming posts exactly the typed name and reveals the key once', async () => {
    const input = await renderSettled();
    fireEvent.change(input, { target: { value: '  ci-agent  ' } });
    fireEvent.click(createButton());

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('«connectAgent.apiKey.confirmTitle|ci-agent»');
    fireEvent.click(confirmButton(dialog));

    await waitFor(() => expect(keyPosts()).toEqual([{ name: 'ci-agent' }]));
    expect(await screen.findByText('«connectAgent.apiKey.showOnce|ci-agent»')).toBeInTheDocument();
    expect(screen.getByText(MINTED_KEY)).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('§4 the request-header spellings wait behind one button', async () => {
    const input = await renderSettled();
    fireEvent.change(input, { target: { value: 'ci-agent' } });
    fireEvent.click(createButton());
    fireEvent.click(confirmButton(await screen.findByRole('alertdialog')));
    await screen.findByText(MINTED_KEY);

    expect(screen.queryByText(`Authorization: Bearer ${MINTED_KEY}`)).not.toBeInTheDocument();
    const show = screen.getByRole('button', { name: '«connectAgent.apiKey.showHeaders»' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(show);
    expect(screen.getByText(`Authorization: Bearer ${MINTED_KEY}`)).toBeInTheDocument();
    expect(screen.getByText(`x-api-key: ${MINTED_KEY}`)).toBeInTheDocument();
  });
});

describe('Connect an Agent offers six assistants, international first, then WorkBuddy, Doubao Work and QwenWork', () => {
  const MCP_URL = `${window.location.origin}/api/v1/mcp`;

  /** Every copy-ready value the widget renders: snippets (`code`) and form rows (`dd`). */
  const copyable = () =>
    Array.from(document.querySelectorAll('code, dd')).map((el) => el.textContent ?? '');

  it('offers one picker of six tiles, each a letter placeholder and the name, no connected mark', async () => {
    await renderPage();
    const tiles = pickerTiles();
    // The letter is decoration (aria-hidden): each tile's name is the assistant's alone.
    expect(tiles.map((tile) => tile.getAttribute('data-client'))).toEqual([
      'claude', 'codex', 'cursor', 'workbuddy', 'doubao', 'qwenwork',
    ]);
    PICKER_LABELS.forEach((label, index) => {
      expect(tiles[index]).toBe(screen.getByRole('radio', { name: label }));
      // Placeholder letter + name, and nothing else (no "connected" dot).
      expect(tiles[index].textContent).toBe(`${Array.from(label)[0].toUpperCase()}${label}`);
    });
    for (const dropped of ['DuMate', 'VS Code / Copilot']) {
      expect(screen.queryByText(dropped)).not.toBeInTheDocument();
    }
    for (const [label, key] of [
      ['Codex', 'codex'],
      ['WorkBuddy', 'workbuddy'],
      ['«connectAgent.doubao.title»', 'doubao'],
      ['«connectAgent.qwenwork.title»', 'qwenwork'],
    ]) {
      pickClient(label);
      expect(await screen.findByText(`«connectAgent.${key}.body»`)).toBeInTheDocument();
      expect(screen.getByText(`«connectAgent.${key}.hint»`)).toBeInTheDocument();
      expect(screen.getByText(`«connectAgent.steps.addTitle|${label}»`)).toBeInTheDocument();
    }
  });

  it('hands each client its own transport spelling for this deployment\'s MCP URL', async () => {
    await renderPage();
    const json = (type: string) =>
      JSON.stringify({ mcpServers: { objectstack: { type, url: MCP_URL } } }, null, 2);
    // WorkBuddy's mcp.json and QwenWork's JSON import spell Streamable HTTP differently.
    pickClient('WorkBuddy');
    await waitFor(() => expect(copyable()).toContain(json('streamableHttp')));
    pickClient('«connectAgent.qwenwork.title»');
    await waitFor(() => expect(copyable()).toContain(json('streamable-http')));
    // The Codex app and Doubao Work are dialog forms: name, transport and URL, each copyable
    // (after step 1's own URL).
    pickClient('Codex');
    await waitFor(() => expect(copyable()).toEqual([MCP_URL, 'objectstack', 'Streamable HTTP', MCP_URL]));
    // The Codex steps describe the app's form, not a config.toml snippet.
    expect(copyable().some((v) => v.includes('[mcp_servers.objectstack]'))).toBe(false);
    pickClient('«connectAgent.doubao.title»');
    await waitFor(() => expect(copyable()).toEqual([MCP_URL, 'objectstack', 'HTTP', MCP_URL]));
  });
});

describe('Connect an Agent asks which assistant the person uses and shows only its three steps', () => {
  const PREFERENCE_KEY = 'os:pref:connect.client';
  const CLAUDE_CODE = /^claude mcp add --transport http objectstack /;

  it('§1 picker, then steps 1–3, then the footer line; no Advanced section', async () => {
    await renderPage();
    const picker = screen.getByRole('radiogroup', { name: '«connectAgent.client.title»' });
    const steps = [1, 2, 3].map((n) => screen.getByTestId(`connect-step-${n}`));
    const footer = screen.getByTestId('connect-footer');
    for (const [before, after] of [[picker, steps[0]], [steps[0], steps[1]], [steps[1], steps[2]], [steps[2], footer]]) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // Step 1: the address, with the primary copy button.
    expect(within(steps[0]).getByText('«connectAgent.steps.copyTitle»')).toBeInTheDocument();
    expect(within(steps[0]).getByRole('button', { name: '«connectAgent.steps.copy»' })).toBeInTheDocument();
    // The footer: SKILL.md, and the way to a key for scripts and CI.
    expect(within(footer).getByRole('link', { name: /«connectAgent\.url\.downloadSkill»/ })).toHaveAttribute(
      'download',
      'SKILL.md',
    );
    expect(within(footer).getByRole('button', { name: '«connectAgent.access.newKey»' })).toBeInTheDocument();
    expect(screen.queryByText(/connectAgent\.advanced\./)).not.toBeInTheDocument();
    // A person who never chose sees Claude, and only Claude.
    expect(screen.getByRole('radio', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');
    for (const key of ['codex', 'cursor', 'workbuddy', 'doubao', 'qwenwork']) {
      expect(screen.queryByText(`«connectAgent.${key}.body»`)).not.toBeInTheDocument();
    }
  });

  it('§2 one click switches assistants, and this browser remembers the choice', async () => {
    const first = await renderPage();
    pickClient('Cursor');
    expect(await screen.findByText('«connectAgent.cursor.body»')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Cursor' })).toHaveAttribute('aria-checked', 'true');
    expect(JSON.parse(window.localStorage.getItem(PREFERENCE_KEY) ?? 'null')).toEqual({ client: 'cursor', v: 1 });

    first.unmount();
    await renderPage();
    expect(screen.getByRole('radio', { name: 'Cursor' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('«connectAgent.cursor.body»')).toBeInTheDocument();
  });

  it('§3 a stored client the page does not offer reads as no choice', async () => {
    window.localStorage.setItem(PREFERENCE_KEY, JSON.stringify({ client: 'copilot', v: 1 }));
    await renderPage();
    expect(screen.getByRole('radio', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');
  });

  it('§4 Claude: a segmented control between claude.ai / Desktop and Claude Code', async () => {
    discoveredMcp = 'https://crm.example.com/api/v1/mcp';
    await renderPage();
    const ways = screen.getByRole('radiogroup', { name: '«connectAgent.claude.wayLabel»' });
    const web = within(ways).getByRole('radio', { name: '«connectAgent.claude.web»' });
    const code = within(ways).getByRole('radio', { name: 'Claude Code' });
    // On public HTTPS the web way is the default.
    expect(web).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('«connectAgent.claude.body»')).toBeInTheDocument();
    expect(screen.queryByText(CLAUDE_CODE)).not.toBeInTheDocument();
    fireEvent.click(code);
    expect(code).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(CLAUDE_CODE)).toBeInTheDocument();
    expect(screen.queryByText('«connectAgent.claude.body»')).not.toBeInTheDocument();
  });

  it('§5 step 3 shows one request as a bubble, with two alternatives a click away', async () => {
    await renderPage();
    const step3 = screen.getByTestId('connect-step-3');
    expect(within(step3).getByTestId('try-request')).toHaveTextContent('«connectAgent.examples.first»');
    const chips = within(step3).getAllByRole('button').filter((b) => /examples\./.test(b.textContent ?? ''));
    expect(chips.map((c) => c.textContent)).toEqual([
      '«connectAgent.examples.second»',
      '«connectAgent.examples.third»',
    ]);
    fireEvent.click(chips[1]);
    expect(within(step3).getByTestId('try-request')).toHaveTextContent('«connectAgent.examples.third»');
    expect(within(step3).getByText('«connectAgent.steps.afterFirstCall»')).toBeInTheDocument();
  });
});

describe('Connect an Agent marks the cloud-connected ways in as not available on an address that is not public HTTPS', () => {
  const notes = () => screen.queryAllByRole('note').map((n) => n.textContent ?? '');

  it('§1 classifies the address: http, localhost, single-label and private hosts are not public HTTPS', () => {
    for (const address of [
      'http://crm.example.com/api/v1/mcp',
      'https://localhost:3000/api/v1/mcp',
      'https://app.localhost/api/v1/mcp',
      'https://crm/api/v1/mcp',
      'https://crm.local/api/v1/mcp',
      'https://10.1.2.3/api/v1/mcp',
      'https://172.20.0.5/api/v1/mcp',
      'https://192.168.1.10/api/v1/mcp',
      'https://127.0.0.1/api/v1/mcp',
      'https://169.254.1.1/api/v1/mcp',
      'https://100.64.0.1/api/v1/mcp',
      'https://[::1]/api/v1/mcp',
      'https://[fd12:3456::1]/api/v1/mcp',
      'https://[fe80::1]/api/v1/mcp',
      'https://[::ffff:10.0.0.1]/api/v1/mcp',
      'not a url',
    ]) {
      expect(isPublicHttpsAddress(address), address).toBe(false);
    }
    for (const address of [
      'https://crm.example.com/api/v1/mcp',
      'https://crm.example.com:8443/api/v1/mcp',
      'https://8.8.8.8/api/v1/mcp',
      'https://172.32.0.1/api/v1/mcp',
      'https://[2001:db8::1]/api/v1/mcp',
    ]) {
      expect(isPublicHttpsAddress(address), address).toBe(true);
    }
  });

  it('§2 on http://localhost, Claude opens on Claude Code with the web way struck and the reason in step 2; Doubao says its own; local clients unchanged', async () => {
    discoveredMcp = 'http://localhost:3000/api/v1/mcp';
    await renderPage();
    const ways = screen.getByRole('radiogroup', { name: '«connectAgent.claude.wayLabel»' });
    const web = within(ways).getByRole('radio', { name: '«connectAgent.claude.web»' });
    expect(within(ways).getByRole('radio', { name: 'Claude Code' })).toHaveAttribute('aria-checked', 'true');
    expect(web).toHaveAttribute('aria-checked', 'false');
    expect(web).toHaveAttribute('data-struck', 'true');
    expect(web.className).toContain('line-through');
    expect(screen.getByText(/^claude mcp add --transport http objectstack http:\/\/localhost:3000\/api\/v1\/mcp$/)).toBeInTheDocument();
    expect(notes()).toEqual([
      '«connectAgent.unreachable.claudeWebTitle»«connectAgent.unreachable.claudeWebReason|http://localhost:3000»«connectAgent.unreachable.remedy»',
    ]);
    // The note is step 2's, nowhere else.
    expect(within(screen.getByTestId('connect-step-2')).getByRole('note')).toBeInTheDocument();
    for (const n of [1, 3]) expect(within(screen.getByTestId(`connect-step-${n}`)).queryByRole('note')).toBeNull();
    expect(screen.queryByText('«connectAgent.claude.reachability»')).not.toBeInTheDocument();

    pickClient('«connectAgent.doubao.title»');
    await screen.findByText('«connectAgent.doubao.body»');
    expect(notes()).toEqual([
      '«connectAgent.unreachable.doubaoCloudTitle»«connectAgent.unreachable.doubaoCloudReason|http://localhost:3000»«connectAgent.unreachable.remedy»',
    ]);

    for (const local of ['Codex', 'Cursor', 'WorkBuddy', '«connectAgent.qwenwork.title»']) {
      pickClient(local);
      await waitFor(() => expect(screen.getByRole('radio', { name: local })).toHaveAttribute('aria-checked', 'true'));
      expect(notes()).toEqual([]);
    }
  });

  it('§3 on a public HTTPS address nothing is marked', async () => {
    discoveredMcp = 'https://crm.example.com/api/v1/mcp';
    await renderPage();
    expect(notes()).toEqual([]);
    expect(screen.getByRole('radio', { name: '«connectAgent.claude.web»' })).not.toHaveAttribute('data-struck');
    expect(screen.getByText('«connectAgent.claude.reachability»')).toBeInTheDocument();
    pickClient('«connectAgent.doubao.title»');
    await screen.findByText('«connectAgent.doubao.body»');
    expect(notes()).toEqual([]);
  });
});

describe('Connect an Agent speaks in plain words in every pack', () => {
  /**
   * The `connectAgent.*` strings that may name a protocol: a client's own menu
   * or form spells it there (Codex's "MCP servers", WorkBuddy's "Configure
   * MCP", QwenWork's Streamable HTTP transport choice), or the operator's
   * setting is quoted by name (`OS_MCP_SERVER_ENABLED`).
   */
  const CLIENT_FORM_KEYS = new Set(['codex.body', 'workbuddy.body', 'qwenwork.hint', 'disabled.body']);
  const PROTOCOL_WORDS = /\bMCP\b|OAuth|Streamable HTTP/;

  function flatten(node: unknown, prefix = ''): Array<[string, string]> {
    if (typeof node === 'string') return [[prefix, node]];
    if (!node || typeof node !== 'object') return [];
    return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
      flatten(v, prefix ? `${prefix}.${k}` : k),
    );
  }

  it('§1 every pack says the try-it requests in its own words', () => {
    const en = new Map(flatten((builtInLocales.en as Record<string, unknown>).connectAgent));
    const keys = ['examples.first', 'examples.second', 'examples.third', 'steps.afterFirstCall', 'access.body'];
    for (const [lang, pack] of Object.entries(builtInLocales)) {
      const strings = new Map(flatten((pack as Record<string, unknown>).connectAgent));
      for (const key of keys) {
        const text = strings.get(key);
        expect(text, `${lang} ${key}`).toBeTruthy();
        if (lang !== 'en') expect(text, `${lang} ${key}`).not.toBe(en.get(key));
      }
    }
  });

  it('§2 no protocol word appears in any pack except where a client form names it', () => {
    const offenders: string[] = [];
    for (const [lang, pack] of Object.entries(builtInLocales)) {
      for (const [key, text] of flatten((pack as Record<string, unknown>).connectAgent)) {
        if (!CLIENT_FORM_KEYS.has(key) && PROTOCOL_WORDS.test(text)) offenders.push(`${lang} ${key}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('§3 the hints that fall back to an API key point to New API key in the Connected rail, in every pack', () => {
    for (const [lang, pack] of Object.entries(builtInLocales)) {
      const strings = new Map(flatten((pack as Record<string, unknown>).connectAgent));
      const newKey = String(strings.get('access.newKey'));
      const rail = String(strings.get('access.title'));
      for (const key of ['codex.hint', 'workbuddy.hint', 'doubao.hint', 'qwenwork.hint']) {
        expect(strings.get(key), `${lang} ${key}`).toContain(newKey);
        expect(strings.get(key), `${lang} ${key}`).toContain(rail);
      }
    }
  });
});
