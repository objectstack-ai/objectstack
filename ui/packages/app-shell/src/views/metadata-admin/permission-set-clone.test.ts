// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42658 — a refused clone keeps the findings the server names, so
 * a dialog can tell one rule's refusal from another without reading the
 * sentence. The sentence itself still reaches the caller as sent.
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

const wire = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => wire.fetch,
}));

// The `unit` project runs `isolate: false`: a file that ran earlier in the same
// worker and loaded `permission-set-clone` leaves a cached copy bound to the
// REAL `createAuthenticatedFetch`, and a static import here would read that copy.
// So the module is taken after `resetModules`, at module scope, where no test or
// hook timeout covers the load. The reset at the end keeps the copy bound to the
// mock from reaching the files that run after this one.
vi.resetModules();
const { clonePermissionSet } = await import('./permission-set-clone');
afterAll(() => vi.resetModules());

const answer = (status: number, body: unknown) =>
  wire.fetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const clone = () => clonePermissionSet('sales_rep', { name: 'my_rep', label: 'My rep' }, (status) => `HTTP ${status}`);

afterEach(() => wire.fetch.mockReset());

describe('[#42658] a refused clone', () => {
  it('rejects with the server sentence and the findings it names', async () => {
    const issues = [{ path: 'objects.crm_lead.readScope', rule: 'hierarchy-scope-capability-required', message: 'no resolver' }];
    answer(422, { success: false, error: { code: 'INVALID_METADATA', message: 'refused at publish', details: { issues } } });
    const error = await clone().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: 'refused at publish', issues });
  });

  it('CONTROL — a refusal that names no findings carries none', async () => {
    answer(409, { success: false, error: { code: 'RESOURCE_CONFLICT', message: 'the name is taken' } });
    const error = await clone().catch((err: unknown) => err);
    expect(error).toMatchObject({ message: 'the name is taken' });
    expect(error).not.toHaveProperty('issues');
  });
});
