// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An agent, tool record or skill address opened on a deployment that serves no
 * AI says so in one sentence instead of drawing the page (objectstack#42404).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

let adapter: unknown = null;
/** A host that hands a fresh adapter object on every render (test doubles do). */
let freshAdapterEachRender = false;
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => (freshAdapterEachRender && adapter ? { ...(adapter as object) } : adapter),
}));

import { AiServiceTypeGate } from './AiServiceTypeGate';
import { useEffect } from 'react';
import { readAiServicePresence, resetAiServicePresenceCache } from '../../hooks/useAiService';

const OPEN_EDITION = { routes: { data: '/api/v1/data' }, services: { ai: { enabled: false, status: 'unavailable' } } };
const AI_SERVED = {
  routes: { data: '/api/v1/data', ai: '/api/v1/ai' },
  services: { ai: { enabled: true, status: 'available', handlerReady: true } },
};

let probeStatus = 404;
const fetchSpy = vi.fn(async () => new Response('{}', { status: probeStatus }));

beforeEach(() => {
  resetAiServicePresenceCache();
  freshAdapterEachRender = false;
  probeStatus = 404;
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function page(type: string) {
  return render(
    <AiServiceTypeGate type={type}>
      <div data-testid="the-page">page</div>
    </AiServiceTypeGate>,
  );
}

describe('AiServiceTypeGate (objectstack#42404)', () => {
  it('replaces an agent, tool or skill page with the notice on the open edition', async () => {
    adapter = { getDiscovery: async () => OPEN_EDITION };
    for (const type of ['agent', 'tool', 'skill']) {
      const view = page(type);
      expect(await screen.findByText('This deployment has no AI service')).toBeInTheDocument();
      expect(screen.queryByTestId('the-page')).not.toBeInTheDocument();
      view.unmount();
    }
    // Discovery already said so: no request was sent.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('replaces the page where discovery advertises AI but the AI routes answer 501', async () => {
    adapter = { getDiscovery: async () => AI_SERVED };
    probeStatus = 501;
    page('agent');
    expect(await screen.findByTestId('ai-service-absent')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('draws the page where the deployment serves AI', async () => {
    adapter = { getDiscovery: async () => AI_SERVED };
    page('agent');
    expect(await screen.findByTestId('the-page')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-service-absent')).not.toBeInTheDocument();
  });

  it('never touches another type, and asks nothing for it', async () => {
    adapter = { getDiscovery: vi.fn(async () => OPEN_EDITION) };
    page('object');
    expect(screen.getByTestId('the-page')).toBeInTheDocument();
    expect((adapter as { getDiscovery: ReturnType<typeof vi.fn> }).getDiscovery).not.toHaveBeenCalled();
  });

  it('settles once where the host hands a fresh adapter object on every render', async () => {
    freshAdapterEachRender = true;
    adapter = { getDiscovery: async () => AI_SERVED };
    let renders = 0;
    function Counted() {
      renders += 1;
      return <div data-testid="the-page">page</div>;
    }
    render(
      <AiServiceTypeGate type="agent">
        <Counted />
      </AiServiceTypeGate>,
    );
    expect(await screen.findByTestId('the-page')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    // One answer, one render: a new adapter object neither asks again nor re-renders.
    expect(renders).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  // objectstack#43258 — a list page is one page across every type's list.
  it('keeps the page mounted between an ordinary type and an AI one, once the deployment has answered', async () => {
    adapter = { getDiscovery: async () => AI_SERVED };
    // Studio's menu asked at mount, before anyone could click an entry.
    await readAiServicePresence(adapter as { getDiscovery: () => Promise<unknown> });
    let mounts = 0;
    function List() {
      useEffect(() => {
        mounts += 1;
      }, []);
      return <div data-testid="the-page">page</div>;
    }
    const at = (type: string) => (
      <AiServiceTypeGate type={type}>
        <List />
      </AiServiceTypeGate>
    );
    const view = render(at('object'));
    for (const type of ['agent', 'tool', 'flow', 'skill', 'object']) {
      view.rerender(at(type));
      expect(screen.getByTestId('the-page')).toBeInTheDocument();
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(mounts).toBe(1);
  });

  it('shows the notice at once where the deployment is already known to serve no AI, and the next list again', async () => {
    adapter = { getDiscovery: async () => OPEN_EDITION };
    await readAiServicePresence(adapter as { getDiscovery: () => Promise<unknown> });
    const at = (type: string) => (
      <AiServiceTypeGate type={type}>
        <div data-testid="the-page">page</div>
      </AiServiceTypeGate>
    );
    const view = render(at('object'));
    view.rerender(at('agent'));
    expect(screen.getByTestId('ai-service-absent')).toBeInTheDocument();
    expect(screen.queryByTestId('the-page')).not.toBeInTheDocument();
    view.rerender(at('object'));
    expect(screen.getByTestId('the-page')).toBeInTheDocument();
  });
});
