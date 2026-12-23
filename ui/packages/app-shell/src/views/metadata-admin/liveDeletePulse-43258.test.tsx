// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43258 — a live delete through the console's metadata client is
 * announced once on the metadata-refresh bus, whether or not the page that
 * asked for it announces it too.
 *
 * Real: `useMetadataClient` and the client it builds, and the bus. Stubbed: the
 * transport (`globalThis.fetch`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { emitMetadataRefresh, subscribeMetadataRefresh } from '../../assistant/assistantBus';
import { useMetadataClient } from './useMetadata';

function consoleClient(): MetadataClient {
  let client: MetadataClient | null = null;
  function Probe() {
    client = useMetadataClient();
    return null;
  }
  render(<Probe />);
  return client!;
}

const settled = () => new Promise((r) => setTimeout(r, 10));

let status = 200;
let pulses = 0;
let stop = () => {};

beforeEach(() => {
  status = 200;
  pulses = 0;
  stop = subscribeMetadataRefresh(() => {
    pulses += 1;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ success: status < 400 }), { status, headers: { 'content-type': 'application/json' } })),
  );
});

afterEach(() => {
  stop();
  cleanup();
  vi.unstubAllGlobals();
});

describe('installLiveDeletePulse (objectstack#43258)', () => {
  it('announces a live delete whose caller says nothing, after the caller has the answer', async () => {
    const client = consoleClient();
    await client.reset('hook', 'stamp', { packageId: 'app.a' });
    expect(pulses).toBe(0);
    await settled();
    expect(pulses).toBe(1);
  });

  it('adds no second pulse when the caller announces the delete itself', async () => {
    const client = consoleClient();
    await client.reset('flow', 'approval', { packageId: 'app.a' });
    emitMetadataRefresh();
    await settled();
    expect(pulses).toBe(1);
  });

  it('says nothing for a discarded draft, nor for a refused delete', async () => {
    const client = consoleClient();
    await client.reset('hook', 'stamp', { state: 'draft', packageId: 'app.a' });
    status = 403;
    await expect(client.reset('hook', 'stamp', { packageId: 'app.a' })).rejects.toThrow();
    await settled();
    expect(pulses).toBe(0);
  });
});
