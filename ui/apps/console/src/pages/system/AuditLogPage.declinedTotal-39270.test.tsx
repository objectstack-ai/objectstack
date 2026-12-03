// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39270 (ruling C) — the standalone audit page declines the total.
 *
 * The page pages on the row past its window (`$top` = page size + 1) and never
 * reads `total`, so it asks the server not to count (`count=false`): the exact
 * total is a `count(*)` over the whole filtered ledger, seconds on a grown
 * ledger, with the process stalled on SQLite. It still turns to the next page
 * on that extra row.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { ADAPTER } = vi.hoisted(() => ({
  ADAPTER: {
    find: async () => ({ data: [], total: 0 }),
    findOne: async () => null,
    getObjectSchema: async () => undefined,
  },
}));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));

import { AuditLogPage } from './AuditLogPage';

const PAGE = 50;
const rowsFrom = (start: number, n: number) => Array.from({ length: n }, (_, i) => ({
  id: `a${start + i}`,
  created_at: '2026-11-24T10:00:00.000Z',
  action: 'create',
  object_name: `obj_${start + i}`,
  record_id: `r${start + i}`,
}));

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

let ledgerReads: URL[] = [];

/** A ledger of 70 rows that answers `count=false` as the server door does: no `total`. */
function serveLedger() {
  ledgerReads = [];
  const all = rowsFrom(0, 70);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      if (!url.pathname.endsWith('/data/sys_audit_log')) return reply({});
      ledgerReads.push(url);
      const top = Number(url.searchParams.get('$top'));
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const records = all.slice(skip, skip + top);
      const declined = url.searchParams.get('count') === 'false';
      return reply({ object: 'sys_audit_log', records, ...(declined ? {} : { total: all.length }), hasMore: records.length === top });
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('objectstack#39270 — the audit page declines the total it never reads', () => {
  it('every ledger read sends `count=false`, and the page still turns on the row past its window', async () => {
    serveLedger();
    render(<MemoryRouter><AuditLogPage /></MemoryRouter>);
    expect(await screen.findByText('obj_0')).toBeInTheDocument();
    expect(ledgerReads.length).toBeGreaterThan(0);
    for (const url of ledgerReads) {
      expect(url.searchParams.get('count')).toBe('false');
      expect(url.searchParams.get('$top')).toBe(String(PAGE + 1));
    }
    // The 51st row says there is more; the next page reaches it.
    expect(screen.queryByText(`obj_${PAGE}`)).toBeNull();
    const next = screen.getAllByRole('button').find((b) => /next/i.test(b.textContent ?? '') || /next/i.test(b.getAttribute('aria-label') ?? ''));
    expect(next).toBeDefined();
    expect(next).toBeEnabled();
    fireEvent.click(next!);
    expect(await screen.findByText(`obj_${PAGE}`)).toBeInTheDocument();
    await waitFor(() => expect(ledgerReads[ledgerReads.length - 1].searchParams.get('$skip')).toBe(String(PAGE)));
    expect(ledgerReads[ledgerReads.length - 1].searchParams.get('count')).toBe('false');
  });
});
