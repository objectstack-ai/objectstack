// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41034 (ADR-0164 point 4, ADR-0126 §4) — the agent's on/off switch on its
 * Studio page, at the top of its Details tab (#41899). One switch for every customer agent, a packaged one sealed
 * where it is installed and one the customer authored alike: it shows the
 * activation ledger's state (never the definition's `active` key), writes the
 * activation door, and shows the door's answer. Admin-only; a platform agent
 * has none. A name two packages hold (ADR-0150 D4) is read and switched by
 * the agent's own package: another package's agent of the name switched off
 * neither shows it off nor gets its switch refused.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AiAgentBackgroundErrorSchema } from '@objectstack/spec/api';
// `catalog-activation.ts` dynamic-imports this specifier (`audienceAnchorsOf`); paid in the import phase.
import '@objectstack/spec/identity';
import { useAgentItemTabs } from './AgentItemTabs';
// The switch loads lazily behind the Details tab (`AgentItemTabs.tsx`): its first load is paid at collection.
import { AgentActivationSwitch } from './AgentActivationSwitch';
import { useAgentActivation } from './useAgentActivation';
import { isAgentActive } from '../catalog-activation';

const canAuthor = vi.hoisted(() => ({ value: true }));
vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => canAuthor.value }));

let ledgerRows: Record<string, unknown>[] = [];
let ledgerRefusal: { status: number; body: unknown } | null = null;
let doorAnswer: ((enabled: boolean) => { status: number; body: unknown }) | null = null;
const posts: Array<{ url: string; body: unknown }> = [];
const ledgerReads: string[] = [];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  canAuthor.value = true;
  ledgerRows = [];
  ledgerRefusal = null;
  doorAnswer = null;
  posts.length = 0;
  ledgerReads.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const path = new URL(url, 'http://x').pathname;
      const method = init?.method ?? 'GET';
      if (method === 'GET' && path.endsWith('/data/sys_metadata_activation')) {
        ledgerReads.push(url);
        if (ledgerRefusal) return json(ledgerRefusal.status, ledgerRefusal.body);
        return json(200, { object: 'sys_metadata_activation', ...dataDoorPage(url) });
      }
      if (method === 'POST' && path.includes('/security/_activation/')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        posts.push({ url, body });
        if (doorAnswer) {
          const answer = doorAnswer(body.enabled);
          return json(answer.status, answer.body);
        }
        return json(200, { success: true, data: { enabled: body.enabled } });
      }
      if (path.endsWith('/background')) {
        return json(501, {
          success: false,
          error: AiAgentBackgroundErrorSchema.parse({ code: 'NOT_IMPLEMENTED', message: 'no background runs' }),
        });
      }
      return json(404, { success: false, error: { message: `unexpected ${method} ${url}` } });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The data door's list, as `GET /data/:object` answers it: `?filter=` (a JSON
 * field map) narrows the rows by equality, `?top=` caps the page, and
 * `hasMore` says the page left rows behind.
 */
function dataDoorPage(url: string): { records: Record<string, unknown>[]; hasMore: boolean } {
  const params = new URL(url, 'http://x').searchParams;
  const filter = params.has('filter') ? (JSON.parse(params.get('filter')!) as Record<string, unknown>) : {};
  const top = Number(params.get('top') ?? Infinity);
  const matched = ledgerRows.filter((row) => Object.entries(filter).every(([key, value]) => row[key] === value));
  return { records: matched.slice(0, top), hasMore: matched.length > top };
}

/** A ledger past one page (1000 rows): every other type's rows, and many agents', ahead of `row`. */
function ledgerPastOnePage(row: Record<string, unknown>): Record<string, unknown>[] {
  const others = Array.from({ length: 1200 }, (_, i) => ({
    metadata_type: i % 2 ? 'flow' : 'agent',
    name: `item_${i}`,
    active: false,
  }));
  return [...others, row];
}

/** A customer agent sealed in an installed package (its definition says `active: true`). */
const PACKAGED = {
  name: 'invoice_checker',
  label: 'Invoice Checker',
  instructions: 'Check invoices.',
  skills: ['read_invoice'],
  active: true,
  _packageId: 'com.acme.finance',
};
/** A customer agent the customer authored in a package of their own. */
const AUTHORED = {
  name: 'ticket_summarizer',
  label: 'Ticket Summarizer',
  instructions: 'Summarize tickets.',
  skills: ['summarize'],
};

/**
 * The top of the agent's Details tab (objectstack#41899): the switch moved
 * there from the retired canvas summary, for the same callers and agents.
 */
function DetailsTop({ name, draft, baseline }: { name: string; draft: Record<string, unknown>; baseline?: Record<string, unknown> }) {
  const tabs = useAgentItemTabs({ enabled: true, name, draft, baseline, activeTab: 'details', selectTab: () => undefined });
  return <div data-testid="details-top">{tabs.detailsTop}</div>;
}

async function shownSwitch(checked: 'true' | 'false') {
  const sw = await screen.findByTestId('agent-activation-switch');
  await waitFor(() => expect(sw).toHaveAttribute('aria-checked', checked));
  return sw;
}

describe('#41034 the agent switch on the agent page (administrator)', () => {
  it('shows a packaged agent off when the ledger says off, though its definition says active, and switches it on through the door', async () => {
    ledgerRows = [
      { metadata_type: 'agent', name: 'invoice_checker', active: false },
      { metadata_type: 'permission', name: 'invoice_checker', active: true },
    ];
    render(<DetailsTop name="invoice_checker" draft={PACKAGED} />);
    const sw = await shownSwitch('false');
    expect(screen.getByTestId('agent-activation-hint').textContent).toMatch(/every run of this agent is refused/i);
    expect(screen.getByTestId('agent-activation-state').textContent).toBe('Off');

    fireEvent.click(sw);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(new URL(posts[0].url, 'http://x').pathname).toBe('/api/v1/security/_activation/agent/invoice_checker');
    expect(posts[0].body).toEqual({ enabled: true });
    await shownSwitch('true');
    expect(screen.getByTestId('agent-activation-state').textContent).toBe('On');
    // Switching on asks nothing first.
    expect(screen.queryByTestId('agent-activation-confirm')).toBeNull();
  });

  it('switches an authored agent off only after the confirm, and shows the state the door reports', async () => {
    // The door answers the state it recorded; the page shows that, not the click.
    doorAnswer = () => ({ status: 200, body: { success: true, data: { enabled: false } } });
    render(<DetailsTop name="ticket_summarizer" draft={AUTHORED} />);
    fireEvent.click(await shownSwitch('true'));
    expect(await screen.findByTestId('agent-activation-confirm')).toBeTruthy();
    expect(posts).toHaveLength(0);

    fireEvent.click(screen.getByTestId('agent-activation-confirm-off'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(new URL(posts[0].url, 'http://x').pathname).toBe('/api/v1/security/_activation/agent/ticket_summarizer');
    expect(posts[0].body).toEqual({ enabled: false });
    await shownSwitch('false');
  });

  it('writes nothing when the confirm is cancelled', async () => {
    render(<DetailsTop name="ticket_summarizer" draft={AUTHORED} />);
    fireEvent.click(await shownSwitch('true'));
    fireEvent.click(await screen.findByTestId('agent-activation-cancel'));
    await waitFor(() => expect(screen.queryByTestId('agent-activation-confirm')).toBeNull());
    expect(posts).toHaveLength(0);
    await shownSwitch('true');
  });

  it("shows the door's refusal as sent and keeps the ledger's state", async () => {
    doorAnswer = () => ({
      status: 409,
      body: { success: false, error: { code: 'CONFLICT', message: 'Two packages hold agent ticket_summarizer.' } },
    });
    render(<DetailsTop name="ticket_summarizer" draft={AUTHORED} />);
    fireEvent.click(await shownSwitch('true'));
    fireEvent.click(await screen.findByTestId('agent-activation-confirm-off'));
    expect((await screen.findByTestId('agent-activation-error')).textContent).toContain(
      'Two packages hold agent ticket_summarizer.',
    );
    await shownSwitch('true');
  });

  it('says the state is unknown, and offers no switch, when the ledger cannot be read', async () => {
    ledgerRefusal = { status: 403, body: { success: false, error: { code: 'PERMISSION_DENIED', message: 'Not allowed.' } } };
    render(<DetailsTop name="ticket_summarizer" draft={AUTHORED} />);
    await waitFor(() => expect(screen.getByTestId('agent-activation-hint').textContent).toContain('Not allowed.'));
    expect(screen.queryByTestId('agent-activation-switch')).toBeNull();
  });
});

describe('#41034 who gets no switch', () => {
  it('a session without manage_metadata sees no switch, and the ledger is not read', async () => {
    canAuthor.value = false;
    render(<DetailsTop name="invoice_checker" draft={PACKAGED} />);
    expect(screen.queryByTestId('agent-activation')).toBeNull();
    expect(ledgerReads).toHaveLength(0);
  });

  it.each(['ask', 'build', 'data_chat', 'metadata_assistant'])('the platform agent %s has no switch', (name) => {
    render(<DetailsTop name={name} draft={{ ...AUTHORED, name }} />);
    expect(screen.queryByTestId('agent-activation')).toBeNull();
    expect(ledgerReads).toHaveLength(0);
  });

  it('an agent not saved yet has no switch', () => {
    render(<DetailsTop name="" draft={AUTHORED} />);
    expect(screen.queryByTestId('agent-activation')).toBeNull();
  });
});

describe("#41034 the ledger's reading of an agent (core's agentSwitchedOff)", () => {
  it('no row is on; any row of the name that is off switches it off; other types and names are skipped', () => {
    expect(isAgentActive([], 'a')).toBe(true);
    expect(isAgentActive([{ metadata_type: 'agent', name: 'a', active: true }], 'a')).toBe(true);
    expect(isAgentActive([{ metadata_type: 'agent', name: 'a', active: 0 }], 'a')).toBe(false);
    expect(
      isAgentActive(
        [
          { metadata_type: 'agent', name: 'a', active: true },
          { metadata_type: 'agent', name: 'a', active: false },
        ],
        'a',
      ),
    ).toBe(false);
    expect(isAgentActive([{ metadata_type: 'flow', name: 'a', active: false }], 'a')).toBe(true);
    expect(isAgentActive([{ metadata_type: 'agent', name: 'b', active: false }], 'a')).toBe(true);
  });
});

describe('#41034 the agent page reads its own ledger rows, not the whole ledger', () => {
  it('pushes the type and the name down into the read, and answers from a ledger larger than one page', async () => {
    ledgerRows = ledgerPastOnePage({ metadata_type: 'agent', name: 'invoice_checker', active: false });
    render(<DetailsTop name="invoice_checker" draft={PACKAGED} />);
    await shownSwitch('false');
    expect(ledgerReads).toHaveLength(1);
    const params = new URL(ledgerReads[0], 'http://x').searchParams;
    expect(JSON.parse(params.get('filter')!)).toEqual({ metadata_type: 'agent', name: 'invoice_checker' });
    expect(params.get('top')).toBe('1000');
  });

  it('reads an agent with no row of its own as on, in a ledger larger than one page', async () => {
    ledgerRows = ledgerPastOnePage({ metadata_type: 'flow', name: 'ticket_summarizer', active: false });
    render(<DetailsTop name="ticket_summarizer" draft={AUTHORED} />);
    await shownSwitch('true');
  });

  it('CONTROL: a page the door reports truncated still reads as unknown, never as on', async () => {
    // More than one page of rows for the one (type, name): the guard is kept.
    ledgerRows = Array.from({ length: 1001 }, () => ({ metadata_type: 'agent', name: 'ticket_summarizer', active: true }));
    render(<DetailsTop name="ticket_summarizer" draft={AUTHORED} />);
    await waitFor(() =>
      expect(screen.getByTestId('agent-activation-hint').textContent).toContain('more than 1000 rows'),
    );
    expect(screen.queryByTestId('agent-activation-switch')).toBeNull();
  });
});

describe("ADR-0150 D4: a name two packages hold — the switch reads and writes the agent's own package", () => {
  const PKG_A = 'com.acme.alpha';
  const PKG_B = 'com.acme.beta';
  const NAME = 'invoice_checker';

  /** The switch, fed by the hook for one package's agent of the name (`packageId` left out: by the name alone). */
  function HeldSwitch({ packageId }: { packageId?: string }) {
    const activation = useAgentActivation(NAME, true, packageId);
    return <AgentActivationSwitch activation={activation} agentName={NAME} />;
  }

  /** The door as the server answers it: the bare name of a name two packages hold is refused 409. */
  const twoHolderDoor = () => {
    doorAnswer = (enabled) => {
      const url = posts[posts.length - 1].url;
      const pkg = new URL(url, 'http://x').searchParams.get('package');
      if (pkg === PKG_A || pkg === PKG_B) return { status: 200, body: { success: true, data: { enabled, packageId: pkg } } };
      return {
        status: 409,
        body: { success: false, error: { code: 'RESOURCE_CONFLICT', message: `Agent '${NAME}' is held by two packages.` } },
      };
    };
  };

  it("package A's agent off, package B's of the same name on: B's switch shows on and switches off without a 409", async () => {
    ledgerRows = [{ metadata_type: 'agent', name: NAME, package_id: PKG_A, active: false }];
    twoHolderDoor();
    render(<HeldSwitch packageId={PKG_B} />);
    const sw = await shownSwitch('true');
    expect(screen.getByTestId('agent-activation-state').textContent).toBe('On');

    fireEvent.click(sw);
    fireEvent.click(await screen.findByTestId('agent-activation-confirm-off'));
    await waitFor(() => expect(posts).toHaveLength(1));
    const posted = new URL(posts[0].url, 'http://x');
    expect(posted.pathname).toBe(`/api/v1/security/_activation/agent/${NAME}`);
    expect(posted.searchParams.get('package')).toBe(PKG_B);
    expect(posts[0].body).toEqual({ enabled: false });
    await shownSwitch('false');
    expect(screen.queryByTestId('agent-activation-error')).toBeNull();
  });

  it("CONTROL: the same ledger read and written by the name alone shows B off and is refused 409", async () => {
    ledgerRows = [{ metadata_type: 'agent', name: NAME, package_id: PKG_A, active: false }];
    twoHolderDoor();
    render(<HeldSwitch />);
    fireEvent.click(await shownSwitch('false'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(new URL(posts[0].url, 'http://x').searchParams.has('package')).toBe(false);
    expect((await screen.findByTestId('agent-activation-error')).textContent).toContain('held by two packages');
  });

  it("the agent page passes its served definition's package: another package's agent off leaves it on, and its write names its package", async () => {
    ledgerRows = [{ metadata_type: 'agent', name: NAME, package_id: PKG_A, active: false }];
    twoHolderDoor();
    render(<DetailsTop name={NAME} draft={PACKAGED} baseline={{ ...PACKAGED, _packageId: PKG_B }} />);
    fireEvent.click(await shownSwitch('true'));
    fireEvent.click(await screen.findByTestId('agent-activation-confirm-off'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(new URL(posts[0].url, 'http://x').searchParams.get('package')).toBe(PKG_B);
    await shownSwitch('false');
    expect(screen.queryByTestId('agent-activation-error')).toBeNull();
  });

  /** The packaged agent's definition as a draft that names no package: the `_packageId` key is absent, not empty. */
  const { _packageId: _dropped, ...UNPACKAGED_DRAFT } = PACKAGED;

  it.each([
    ['names no package (an MCP-door draft)', UNPACKAGED_DRAFT],
    ["names package A (its row's address or an echo)", { ...PACKAGED, _packageId: PKG_A }],
  ])("a pending draft that %s, the served definition held by B: the switch reads and writes B's row", async (_label, draftBase) => {
    expect('_packageId' in UNPACKAGED_DRAFT).toBe(false);
    ledgerRows = [{ metadata_type: 'agent', name: NAME, package_id: PKG_A, active: false }];
    twoHolderDoor();
    render(<DetailsTop name={NAME} draft={{ ...draftBase, label: 'Draft label' }} baseline={{ ...PACKAGED, _packageId: PKG_B }} />);
    fireEvent.click(await shownSwitch('true'));
    fireEvent.click(await screen.findByTestId('agent-activation-confirm-off'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(new URL(posts[0].url, 'http://x').searchParams.get('package')).toBe(PKG_B);
    await shownSwitch('false');
    expect(screen.queryByTestId('agent-activation-error')).toBeNull();
  });

  it('an agent never published (no served definition) writes by the name alone, though its draft names a package', async () => {
    render(<DetailsTop name={NAME} draft={PACKAGED} />);
    fireEvent.click(await shownSwitch('true'));
    fireEvent.click(await screen.findByTestId('agent-activation-confirm-off'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(new URL(posts[0].url, 'http://x').searchParams.has('package')).toBe(false);
  });

  it("the holder's own row decides; with none, a row naming no package that is off keeps it off; another package's row never does", () => {
    const own = (packageId: string | undefined, active: boolean | number) => ({
      metadata_type: 'agent',
      name: NAME,
      ...(packageId !== undefined ? { package_id: packageId } : {}),
      active,
    });
    expect(isAgentActive([own(PKG_A, false)], NAME, PKG_B)).toBe(true);
    expect(isAgentActive([own(PKG_A, false)], NAME, PKG_A)).toBe(false);
    expect(isAgentActive([own(PKG_A, false), own(PKG_B, true)], NAME, PKG_B)).toBe(true);
    expect(isAgentActive([own(PKG_B, 0)], NAME, PKG_B)).toBe(false);
    expect(isAgentActive([own(undefined, false)], NAME, PKG_B)).toBe(false);
    expect(isAgentActive([own(undefined, false), own(PKG_B, true)], NAME, PKG_B)).toBe(true);
    // An empty package_id is no package, as core's ledger store reads it.
    expect(isAgentActive([own('', false)], NAME, PKG_B)).toBe(false);
    // By the name alone, as before: any row of the name that is off.
    expect(isAgentActive([own(PKG_A, false), own(PKG_B, true)], NAME)).toBe(false);
  });
});

describe('both switches count: the switch says when the definition is inactive', () => {
  it("a definition that says active: false shows the switch saying the agent is off whatever it shows, the ledger's chip still On", async () => {
    render(<DetailsTop name="ticket_summarizer" draft={{ ...AUTHORED, active: false }} />);
    await shownSwitch('true');
    expect(screen.getByTestId('agent-activation-state').textContent).toBe('On');
    expect(screen.getByTestId('agent-activation-definition-off').textContent?.trim()).toBeTruthy();
  });

  it('with the ledger on, the hint does not say the agent can run: the definition line stands in its place', async () => {
    render(<DetailsTop name="ticket_summarizer" draft={{ ...AUTHORED, active: false }} />);
    await shownSwitch('true');
    const hint = screen.getByTestId('agent-activation-hint');
    expect(hint.textContent).not.toContain('This agent can run.');
    expect(hint).toContainElement(screen.getByTestId('agent-activation-definition-off'));
    expect(screen.queryByText('This agent can run.')).toBeNull();
  });

  it('with the ledger off, the off-hint stays and the definition line follows it', async () => {
    ledgerRows = [{ metadata_type: 'agent', name: 'ticket_summarizer', active: false }];
    render(<DetailsTop name="ticket_summarizer" draft={{ ...AUTHORED, active: false }} />);
    await shownSwitch('false');
    expect(screen.getByTestId('agent-activation-hint').textContent).toMatch(/every run of this agent is refused/i);
    expect(screen.getByTestId('agent-activation-definition-off')).toBeTruthy();
  });

  it('CONTROL: both on (definition active: true, no ledger row) shows no such line', async () => {
    render(<DetailsTop name="invoice_checker" draft={PACKAGED} />);
    await shownSwitch('true');
    expect(screen.queryByTestId('agent-activation-definition-off')).toBeNull();
    expect(screen.getByTestId('agent-activation-hint').textContent).toBe('This agent can run.');
  });

  it('CONTROL: a definition with no active key is active (the schema default) and shows no such line', async () => {
    expect('active' in AUTHORED).toBe(false);
    render(<DetailsTop name="ticket_summarizer" draft={AUTHORED} />);
    await shownSwitch('true');
    expect(screen.queryByTestId('agent-activation-definition-off')).toBeNull();
  });
});
