// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `SuggestedBindingsPanel` after objectstack#22854 (#22801 → A): an accept by a
 * `manage_metadata` holder takes effect for the whole deployment, a dismiss on
 * an accepted row revokes it, a `guest` row cannot be accepted, and a caller
 * without the authority is refused the list (objectui#7611, C9 part 2).
 *
 * Pinned here, one test per state and per action:
 *
 *  - the states a row is drawn in — pending, accepted, accepted but not yet
 *    in force (a `200` answered `bindingCreated: false`), dismissed or
 *    revoked — and the one it is not drawn in (a baseline row, `confirmed`
 *    without a deployment decision, which this surface does not decide);
 *  - a `guest` row offers no Accept and says why, and keeps Dismiss;
 *  - Accept, Dismiss and Revoke each call their route, and the row takes the
 *    state the server answered;
 *  - a dismissed or revoked row offers Reconsider, which calls the re-open
 *    route once and redraws the row as pending, with Accept and Dismiss; no
 *    other state offers it, and its 404 / 409 / 501 are surfaced like the
 *    other refusals (objectstack#30199);
 *  - a `403` or `409` on an action shows the server's own message, never a
 *    silent no-op, and the panel then re-reads the list;
 *  - a `403` on the list renders nothing.
 *
 * Real subjects: the panel and the real `suggestedBindingsApi` client over a
 * stubbed `fetch` answering the server's envelopes (`{ data: { suggestions,
 * synced } }`, `{ data: { suggestion, bindingCreated } }`, `{ data: {
 * suggestion } }`, and ADR-0112's `{ error: { code, message } }`). Row shapes
 * are the ones the list route answers at objectstack `main` (measured on the
 * PR). `sonner` is mocked so the toasts can be read.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
// Imported at module scope: `@object-ui/components` is a heavy barrel, and
// resolving it mid-assertion races the RTL timeouts (AGENTS.md § 测试纪律).
import '@object-ui/components';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(),
  }),
}));

import { toast } from 'sonner';
import { SuggestedBindingsPanel, type SuggestedBindingsStrings } from './SuggestedBindingsPanel';
import type { SuggestedBinding } from '../services/suggestedBindingsApi';

const PKG = 'com.acme.crm';

function row(overrides: Partial<SuggestedBinding> & { permission_set_name: string }): SuggestedBinding {
  return {
    id: `sug_${overrides.permission_set_name}`,
    package_id: PKG,
    anchor: 'everyone',
    status: 'pending',
    deployment_decision: false,
    resolved_by: null,
    resolved_at: null,
    ...overrides,
  };
}

const STRINGS: SuggestedBindingsStrings = {
  describe: (s) => `PROMPT ${s.anchor} ${s.permission_set_name}`,
  confirm: 'Accept',
  confirming: 'Accepting',
  dismiss: 'Dismiss',
  confirmedToast: (s) => `GRANTED ${s.permission_set_name}`,
  dismissedToast: (s) => `DISMISSED ${s.permission_set_name}`,
  guestUnsupported: 'GUEST CANNOT BE ACCEPTED',
  acceptedState: (s) => `ACCEPTED ${s.permission_set_name}`,
  notInForceState: (s) => `NOT IN FORCE ${s.permission_set_name}`,
  notInForceReason: (s) => `BECAUSE ${s.not_in_force?.kind ?? 'THE LOG SAYS'}`,
  dismissedState: (s) => `NOT GRANTED ${s.permission_set_name}`,
  revoke: 'Revoke',
  revoking: 'Revoking',
  revokedToast: (s) => `REVOKED ${s.permission_set_name}`,
  reopen: 'Reconsider',
  reopening: 'Reopening',
  reopenedToast: (s) => `REOPENED ${s.permission_set_name}`,
};

type Answer = { status: number; body: unknown };
const ok = (data: unknown): Answer => ({ status: 200, body: { data } });
const refused = (status: number, code: string, message: string): Answer => ({
  status, body: { error: { code, message } },
});
const listed = (suggestions: SuggestedBinding[]): Answer =>
  ok({ suggestions, synced: { created: 0, confirmedObserved: 0, pruned: 0, reopened: 0, refused: 0 } });

/**
 * A `fetch` that answers each route from a queue (the last answer repeats),
 * and records every call as `METHOD path`.
 */
function serve(routes: { list: Answer[]; confirm?: Answer[]; dismiss?: Answer[]; reopen?: Answer[] }) {
  const calls: string[] = [];
  const next = (q: Answer[] | undefined): Answer => {
    if (!q || q.length === 0) throw new Error('unexpected route');
    return q.length > 1 ? q.shift()! : q[0];
  };
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push(`${method} ${url.pathname}${url.search}`);
    const answer = url.pathname.endsWith('/confirm')
      ? next(routes.confirm)
      : url.pathname.endsWith('/dismiss')
        ? next(routes.dismiss)
        : url.pathname.endsWith('/reopen')
          ? next(routes.reopen)
          : next(routes.list);
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchStub);
  return calls;
}

const panel = () => render(<SuggestedBindingsPanel packageId={PKG} strings={STRINGS} />);
const rowEl = (set: string) => screen.findByTestId(`suggested-binding-${set}`);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('SuggestedBindingsPanel — the state of each row (objectui#7611)', () => {
  it('lists every status for the package, not pending only', async () => {
    const calls = serve({ list: [listed([row({ permission_set_name: 'crm_reader' })])] });
    panel();
    await rowEl('crm_reader');
    expect(calls).toEqual([`GET /api/v1/security/suggested-bindings?packageId=${encodeURIComponent(PKG)}`]);
  });

  it('a pending row offers Accept and Dismiss', async () => {
    serve({ list: [listed([row({ permission_set_name: 'crm_reader' })])] });
    panel();
    const el = await rowEl('crm_reader');
    expect(el.dataset.state).toBe('pending');
    expect(el.textContent).toContain('PROMPT everyone crm_reader');
    expect(screen.getByTestId('suggested-binding-confirm-crm_reader')).toBeTruthy();
    expect(screen.getByTestId('suggested-binding-dismiss-crm_reader')).toBeTruthy();
    expect(screen.queryByTestId('suggested-binding-revoke-crm_reader')).toBeNull();
  });

  it('an accepted row (confirmed by a deployment decision) offers Revoke and no Accept', async () => {
    serve({ list: [listed([row({ permission_set_name: 'crm_reader', status: 'confirmed', deployment_decision: true, resolved_by: 'u_admin' })])] });
    panel();
    const el = await rowEl('crm_reader');
    expect(el.dataset.state).toBe('accepted');
    expect(el.textContent).toContain('ACCEPTED crm_reader');
    expect(screen.getByTestId('suggested-binding-revoke-crm_reader')).toBeTruthy();
    expect(screen.queryByTestId('suggested-binding-confirm-crm_reader')).toBeNull();
    expect(screen.queryByTestId('suggested-binding-dismiss-crm_reader')).toBeNull();
  });

  it('an accepted row the server says is not in force says so and why on every read, and keeps Revoke (objectstack#45238)', async () => {
    const accepted = { status: 'confirmed' as const, deployment_decision: true };
    serve({
      list: [listed([
        row({ ...accepted, permission_set_name: 'crm_reader', in_force: false, not_in_force: { kind: 'not_default' } }),
        row({ ...accepted, permission_set_name: 'crm_underived', in_force: false }),
        row({ ...accepted, permission_set_name: 'crm_given', in_force: true }),
      ])],
    });
    const first = panel();
    expect((await rowEl('crm_reader')).dataset.state).toBe('notInForce');
    // The page opened again: the state is the server's, not this session's.
    first.unmount();
    panel();
    const el = await rowEl('crm_reader');
    expect(el.dataset.state).toBe('notInForce');
    expect(el.textContent).toContain('NOT IN FORCE crm_reader');
    expect(el.textContent).toContain('BECAUSE not_default');
    expect(el.textContent).not.toContain('ACCEPTED');
    expect(screen.getByTestId('suggested-binding-revoke-crm_reader')).toBeTruthy();
    expect((await rowEl('crm_underived')).textContent).toContain('BECAUSE THE LOG SAYS');
    const given = await rowEl('crm_given');
    expect(given.dataset.state).toBe('accepted');
    expect(given.textContent).not.toContain('BECAUSE');
  });

  it('a dismissed or revoked row says it is not granted and offers Reconsider only', async () => {
    serve({ list: [listed([row({ permission_set_name: 'crm_reader', status: 'dismissed', deployment_decision: true, resolved_by: 'u_admin' })])] });
    panel();
    const el = await rowEl('crm_reader');
    expect(el.dataset.state).toBe('dismissed');
    expect(el.textContent).toContain('NOT GRANTED crm_reader');
    expect(el.querySelectorAll('button')).toHaveLength(1);
    expect(screen.getByTestId('suggested-binding-reopen-crm_reader')).toBeTruthy();
    expect(screen.queryByTestId('suggested-binding-confirm-crm_reader')).toBeNull();
    expect(screen.queryByTestId('suggested-binding-dismiss-crm_reader')).toBeNull();
    expect(screen.queryByTestId('suggested-binding-revoke-crm_reader')).toBeNull();
  });

  it('CONTROL: no pending, guest, accepted or not-in-force row offers Reconsider', async () => {
    const pending = row({ permission_set_name: 'crm_pending' });
    const guest = row({ permission_set_name: 'site_visitor', anchor: 'guest' });
    const accepted = row({ permission_set_name: 'crm_accepted', status: 'confirmed', deployment_decision: true, resolved_by: 'u_admin' });
    const toNotInForce = row({ permission_set_name: 'crm_nif' });
    serve({
      list: [listed([pending, guest, accepted, toNotInForce])],
      confirm: [ok({ suggestion: { ...toNotInForce, status: 'confirmed', deployment_decision: true, resolved_by: 'u_admin' }, bindingCreated: false })],
    });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_nif'));
    await waitFor(async () => expect((await rowEl('crm_nif')).dataset.state).toBe('notInForce'));
    const states: Record<string, string | undefined> = {};
    for (const set of ['crm_pending', 'site_visitor', 'crm_accepted', 'crm_nif']) {
      states[set] = (await rowEl(set)).dataset.state;
      expect(screen.queryByTestId(`suggested-binding-reopen-${set}`), set).toBeNull();
    }
    expect(states).toEqual({ crm_pending: 'pending', site_visitor: 'guest', crm_accepted: 'accepted', crm_nif: 'notInForce' });
  });

  it('a caller who may not decide (the list answers 403) is offered no Reconsider', async () => {
    const calls = serve({ list: [refused(403, 'PERMISSION_DENIED', '[Security] Access denied: listing audience-binding suggestions requires the `manage_metadata` capability.')] });
    const { container } = panel();
    await waitFor(() => expect(calls).toHaveLength(1));
    await Promise.resolve();
    expect(container.querySelector('[data-testid^="suggested-binding-reopen-"]')).toBeNull();
    expect(container.innerHTML).toBe('');
  });

  it('a baseline row (confirmed, no deployment decision) is not drawn — this surface does not decide the baseline', async () => {
    serve({
      list: [listed([
        row({ permission_set_name: 'baseline_set', status: 'confirmed', deployment_decision: false }),
        row({ permission_set_name: 'crm_reader' }),
      ])],
    });
    panel();
    await rowEl('crm_reader');
    expect(screen.queryByTestId('suggested-binding-baseline_set')).toBeNull();
  });

  it('CONTROL for the above: a panel holding only a baseline row renders nothing', async () => {
    const calls = serve({ list: [listed([row({ permission_set_name: 'baseline_set', status: 'confirmed', deployment_decision: false })])] });
    const { container } = panel();
    await waitFor(() => expect(calls).toHaveLength(1));
    await Promise.resolve();
    expect(container.innerHTML).toBe('');
  });

  it('a guest row offers no Accept, says why, and keeps Dismiss', async () => {
    serve({ list: [listed([row({ permission_set_name: 'site_visitor', anchor: 'guest' })])] });
    panel();
    const el = await rowEl('site_visitor');
    expect(el.dataset.state).toBe('guest');
    expect(el.textContent).toContain('PROMPT guest site_visitor');
    expect(el.textContent).toContain('GUEST CANNOT BE ACCEPTED');
    expect(screen.queryByTestId('suggested-binding-confirm-site_visitor')).toBeNull();
    expect(screen.getByTestId('suggested-binding-dismiss-site_visitor')).toBeTruthy();
  });

  it('a 403 on the list renders nothing (a caller without manage_metadata)', async () => {
    const calls = serve({ list: [refused(403, 'PERMISSION_DENIED', '[Security] Access denied: listing audience-binding suggestions requires the `manage_metadata` capability.')] });
    const { container } = panel();
    await waitFor(() => expect(calls).toHaveLength(1));
    await Promise.resolve();
    expect(container.innerHTML).toBe('');
  });
});

describe('SuggestedBindingsPanel — the actions (objectui#7611)', () => {
  it('Accept answered bindingCreated: true → the row is accepted, with Revoke, and the success toast', async () => {
    const pending = row({ permission_set_name: 'crm_reader' });
    const accepted = { ...pending, status: 'confirmed' as const, deployment_decision: true, resolved_by: 'u_admin' };
    const calls = serve({ list: [listed([pending])], confirm: [ok({ suggestion: accepted, bindingCreated: true })] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_reader'));
    await screen.findByTestId('suggested-binding-revoke-crm_reader');
    expect((await rowEl('crm_reader')).dataset.state).toBe('accepted');
    expect(calls).toContain('POST /api/v1/security/suggested-bindings/sug_crm_reader/confirm');
    expect(toast.success).toHaveBeenCalledWith('GRANTED crm_reader');
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('Accept answered 200 with bindingCreated: false → accepted but NOT in force, a warning and no success toast', async () => {
    const pending = row({ permission_set_name: 'crm_reader' });
    const accepted = { ...pending, status: 'confirmed' as const, deployment_decision: true, resolved_by: 'u_admin' };
    serve({ list: [listed([pending])], confirm: [ok({ suggestion: accepted, bindingCreated: false })] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_reader'));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('notInForce'));
    expect((await rowEl('crm_reader')).textContent).toContain('NOT IN FORCE crm_reader');
    expect(toast.warning).toHaveBeenCalledWith('NOT IN FORCE crm_reader');
    expect(toast.success).not.toHaveBeenCalled();
    // The acceptance is recorded, so it can be revoked.
    expect(screen.getByTestId('suggested-binding-revoke-crm_reader')).toBeTruthy();
  });

  it('Accept answered bindingCreated: false on a row the server says IS in force → accepted, and the success toast', async () => {
    // The definition named the set before this request (the baseline gives it), so nothing was created.
    const pending = row({ permission_set_name: 'crm_reader' });
    const accepted = { ...pending, status: 'confirmed' as const, deployment_decision: true, in_force: true };
    serve({ list: [listed([pending])], confirm: [ok({ suggestion: accepted, bindingCreated: false })] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_reader'));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('accepted'));
    expect(toast.success).toHaveBeenCalledWith('GRANTED crm_reader');
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('Dismiss on a pending row calls dismiss, and the row says it is not granted', async () => {
    const pending = row({ permission_set_name: 'crm_reader' });
    const dismissed = { ...pending, status: 'dismissed' as const, deployment_decision: true, resolved_by: 'u_admin' };
    const calls = serve({ list: [listed([pending])], dismiss: [ok({ suggestion: dismissed })] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-dismiss-crm_reader'));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('dismissed'));
    expect(calls).toContain('POST /api/v1/security/suggested-bindings/sug_crm_reader/dismiss');
    expect(toast.success).toHaveBeenCalledWith('DISMISSED crm_reader');
  });

  it('Revoke on an accepted row is the dismiss call; the row says it is not granted and the revoke toast shows', async () => {
    const accepted = row({ permission_set_name: 'crm_reader', status: 'confirmed', deployment_decision: true, resolved_by: 'u_admin' });
    const revoked = { ...accepted, status: 'dismissed' as const };
    const calls = serve({ list: [listed([accepted])], dismiss: [ok({ suggestion: revoked })] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-revoke-crm_reader'));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('dismissed'));
    expect(calls).toContain('POST /api/v1/security/suggested-bindings/sug_crm_reader/dismiss');
    expect(calls.some((c) => c.endsWith('/confirm'))).toBe(false);
    expect(toast.success).toHaveBeenCalledWith('REVOKED crm_reader');
  });

  it('Revoke refused 409 → the server message is shown, and the panel re-reads and shows what the server holds', async () => {
    const accepted = row({ permission_set_name: 'crm_reader', status: 'confirmed', deployment_decision: true, resolved_by: 'u_admin' });
    const elsewhere = { ...accepted, status: 'dismissed' as const };
    const message = "Audience-binding suggestion 'sug_crm_reader' is already dismissed — only a pending or accepted suggestion can be dismissed.";
    const calls = serve({
      list: [listed([accepted]), listed([elsewhere])],
      dismiss: [refused(409, 'SUGGESTION_STATE', message)],
    });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-revoke-crm_reader'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('dismissed'));
    expect(calls.filter((c) => c.startsWith('GET '))).toHaveLength(2);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('Accept refused 403 (a bit the everyone anchor forbids) → the server message is shown and the row stays pending', async () => {
    const pending = row({ permission_set_name: 'crm_risky' });
    const message = "[Security] Access denied: permission set 'crm_risky' cannot be given to the 'everyone' audience anchor — it carries viewAllRecords on crm_account (ADR-0090 D5/D7).";
    serve({ list: [listed([pending])], confirm: [refused(403, 'PERMISSION_DENIED', message)] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_risky'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect((await rowEl('crm_risky')).dataset.state).toBe('pending');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('Revoke refused 403 and the re-read refused 403 → the message is shown, then the panel renders nothing', async () => {
    const accepted = row({ permission_set_name: 'crm_reader', status: 'confirmed', deployment_decision: true, resolved_by: 'u_admin' });
    const message = '[Security] Access denied: dismissing an audience-binding suggestion requires the `manage_metadata` capability.';
    serve({
      list: [listed([accepted]), refused(403, 'PERMISSION_DENIED', message)],
      dismiss: [refused(403, 'PERMISSION_DENIED', message)],
    });
    const { container } = panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-revoke-crm_reader'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });
});

describe('SuggestedBindingsPanel — Reconsider a dismissed or revoked row (objectstack#30199)', () => {
  const dismissed = row({ permission_set_name: 'crm_reader', status: 'dismissed', deployment_decision: true, resolved_by: 'u_admin', resolved_at: '2026-11-05T00:00:00.000Z' });
  // What the re-open door answers: pending again, the decision cleared.
  const reopened = { ...dismissed, status: 'pending' as const, deployment_decision: false, resolved_by: null, resolved_at: null };

  it('one click calls the re-open route once; the row redraws as pending with Accept and Dismiss', async () => {
    const calls = serve({ list: [listed([dismissed])], reopen: [ok({ suggestion: reopened })] });
    const onResolved = vi.fn();
    render(<SuggestedBindingsPanel packageId={PKG} strings={STRINGS} onResolved={onResolved} />);
    fireEvent.click(await screen.findByTestId('suggested-binding-reopen-crm_reader'));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('pending'));
    expect(calls.filter((c) => c.startsWith('POST '))).toEqual([
      'POST /api/v1/security/suggested-bindings/sug_crm_reader/reopen',
    ]);
    expect(screen.getByTestId('suggested-binding-confirm-crm_reader')).toBeTruthy();
    expect(screen.getByTestId('suggested-binding-dismiss-crm_reader')).toBeTruthy();
    expect(screen.queryByTestId('suggested-binding-reopen-crm_reader')).toBeNull();
    expect(toast.success).toHaveBeenCalledWith('REOPENED crm_reader');
    expect(onResolved).toHaveBeenCalledWith(reopened);
    // A re-open grants nothing: no accept is sent on its behalf.
    expect(calls.some((c) => c.endsWith('/confirm'))).toBe(false);
  });

  it('dismiss, reconsider, then accept: each step calls its own route once, in order', async () => {
    const pending = row({ permission_set_name: 'crm_reader' });
    const accepted = { ...pending, status: 'confirmed' as const, deployment_decision: true, resolved_by: 'u_admin' };
    const calls = serve({
      list: [listed([pending])],
      dismiss: [ok({ suggestion: dismissed })],
      reopen: [ok({ suggestion: reopened })],
      confirm: [ok({ suggestion: accepted, bindingCreated: true })],
    });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-dismiss-crm_reader'));
    fireEvent.click(await screen.findByTestId('suggested-binding-reopen-crm_reader'));
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_reader'));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('accepted'));
    expect(calls.filter((c) => c.startsWith('POST '))).toEqual([
      'POST /api/v1/security/suggested-bindings/sug_crm_reader/dismiss',
      'POST /api/v1/security/suggested-bindings/sug_crm_reader/reopen',
      'POST /api/v1/security/suggested-bindings/sug_crm_reader/confirm',
    ]);
    expect(toast.success).toHaveBeenCalledWith('GRANTED crm_reader');
  });

  it('a re-opened guest row redraws as guest: Dismiss, and still no Accept', async () => {
    const guestDismissed = row({ permission_set_name: 'site_visitor', anchor: 'guest', status: 'dismissed', deployment_decision: true, resolved_by: 'u_admin' });
    serve({ list: [listed([guestDismissed])], reopen: [ok({ suggestion: { ...guestDismissed, status: 'pending', deployment_decision: false, resolved_by: null } })] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-reopen-site_visitor'));
    await waitFor(async () => expect((await rowEl('site_visitor')).dataset.state).toBe('guest'));
    expect(screen.queryByTestId('suggested-binding-confirm-site_visitor')).toBeNull();
    expect(screen.getByTestId('suggested-binding-dismiss-site_visitor')).toBeTruthy();
  });

  it('re-open refused 409 (the set is no longer suggested) → the server message is shown, and the panel re-reads', async () => {
    const message = "Permission set 'crm_reader' no longer declares isDefault: true — nothing is suggested.";
    const calls = serve({ list: [listed([dismissed]), listed([dismissed])], reopen: [refused(409, 'SUGGESTION_STATE', message)] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-reopen-crm_reader'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    await waitFor(() => expect(calls.filter((c) => c.startsWith('GET '))).toHaveLength(2));
    expect((await rowEl('crm_reader')).dataset.state).toBe('dismissed');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('re-open refused 404 (the row is gone) → the server message is shown, and the re-read drops the row', async () => {
    const message = "Audience-binding suggestion 'sug_crm_reader' not found";
    const other = row({ permission_set_name: 'crm_other' });
    serve({ list: [listed([dismissed, other]), listed([other])], reopen: [refused(404, 'SUGGESTION_NOT_FOUND', message)] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-reopen-crm_reader'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    await waitFor(() => expect(screen.queryByTestId('suggested-binding-crm_reader')).toBeNull());
    expect((await rowEl('crm_other')).dataset.state).toBe('pending');
  });

  it('re-open answered 501 (a security service without the door) → its message is shown and the dismissal stands', async () => {
    const message = "This deployment's security service does not implement re-opening a dismissed audience-binding suggestion, so the dismissal stands.";
    serve({ list: [listed([dismissed])], reopen: [refused(501, 'NOT_IMPLEMENTED', message)] });
    panel();
    fireEvent.click(await screen.findByTestId('suggested-binding-reopen-crm_reader'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect((await rowEl('crm_reader')).dataset.state).toBe('dismissed');
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('SuggestedBindingsPanel — Grant asks first when the mount supplies the question (objectstack#39472)', () => {
  const ASKING: SuggestedBindingsStrings = {
    ...STRINGS,
    grantConfirm: {
      title: (s) => `GRANT ${s.permission_set_name} TO EVERYONE?`,
      body: (s) => `EVERY SIGNED-IN USER GETS ${s.permission_set_name} FROM Acme CRM`,
      confirm: 'Grant to everyone',
      cancel: 'Cancel',
    },
  };
  const asking = () => render(<SuggestedBindingsPanel packageId={PKG} strings={ASKING} />);
  const confirms = (calls: string[]) => calls.filter((c) => c.endsWith('/confirm'));

  it('Grant opens the dialog with the copy naming the position and the package, and makes no call yet', async () => {
    const calls = serve({ list: [listed([row({ permission_set_name: 'crm_reader' })])] });
    asking();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_reader'));
    const dialog = await screen.findByTestId('suggested-binding-grant-confirm-dialog');
    expect(dialog.textContent).toContain('GRANT crm_reader TO EVERYONE?');
    expect(dialog.textContent).toContain('EVERY SIGNED-IN USER GETS crm_reader FROM Acme CRM');
    expect(confirms(calls)).toHaveLength(0);
    expect((await rowEl('crm_reader')).dataset.state).toBe('pending');
  });

  it('Cancel closes the dialog and grants nothing: no confirm call, no toast, the row stays pending', async () => {
    const calls = serve({ list: [listed([row({ permission_set_name: 'crm_reader' })])] });
    asking();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_reader'));
    fireEvent.click(await screen.findByTestId('suggested-binding-grant-confirm-cancel'));
    await waitFor(() => expect(screen.queryByTestId('suggested-binding-grant-confirm-dialog')).toBeNull());
    expect(confirms(calls)).toHaveLength(0);
    expect(toast.success).not.toHaveBeenCalled();
    expect((await rowEl('crm_reader')).dataset.state).toBe('pending');
  });

  it('Confirm runs the accept exactly once, and the row takes the state the server answered', async () => {
    const pending = row({ permission_set_name: 'crm_reader' });
    const accepted = { ...pending, status: 'confirmed' as const, deployment_decision: true, resolved_by: 'u_admin' };
    const calls = serve({ list: [listed([pending])], confirm: [ok({ suggestion: accepted, bindingCreated: true })] });
    asking();
    fireEvent.click(await screen.findByTestId('suggested-binding-confirm-crm_reader'));
    fireEvent.click(await screen.findByTestId('suggested-binding-grant-confirm-accept'));
    await waitFor(async () => expect((await rowEl('crm_reader')).dataset.state).toBe('accepted'));
    expect(confirms(calls)).toEqual(['POST /api/v1/security/suggested-bindings/sug_crm_reader/confirm']);
    expect(toast.success).toHaveBeenCalledWith('GRANTED crm_reader');
  });

  it('Dismiss and Revoke do not ask', async () => {
    const pending = row({ permission_set_name: 'crm_reader' });
    const accepted = row({ permission_set_name: 'crm_writer', status: 'confirmed', deployment_decision: true, resolved_by: 'u_admin' });
    serve({
      list: [listed([pending, accepted])],
      dismiss: [ok({ suggestion: { ...pending, status: 'dismissed' as const } }), ok({ suggestion: { ...accepted, status: 'dismissed' as const } })],
    });
    asking();
    fireEvent.click(await screen.findByTestId('suggested-binding-dismiss-crm_reader'));
    fireEvent.click(await screen.findByTestId('suggested-binding-revoke-crm_writer'));
    await waitFor(async () => expect((await rowEl('crm_writer')).dataset.state).toBe('dismissed'));
    expect(screen.queryByTestId('suggested-binding-grant-confirm-dialog')).toBeNull();
  });
});
