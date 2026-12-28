// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46493 — as the design mode starts, the app menu preloads its
 * design-mode panel of areas, a best-effort import() nothing awaits. When that
 * load fails (a chunk that did not arrive in a browser, a test file that ended
 * while it was in flight), the preload answers its own rejection: nothing is
 * left unhandled. The panel's own `React.lazy` load still reports a real
 * failure where the panel is drawn.
 *
 * The panel's module is mocked to fail on every load, so both loads reject.
 * A file of its own: the failing mock is file-wide, and every other menu file
 * draws the real panel.
 */

// Pays the source's first dynamic loads at collection, never inside a clocked case.
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as React from 'react';

/** How many times the panel's module was asked for; each ask fails. */
const panelLoads = vi.hoisted(() => ({ count: 0 }));
vi.mock('../DesignModeAreaMenu.js', () => {
  panelLoads.count += 1;
  throw new Error('the design-mode panel failed to load');
});

let designing = false;
vi.mock('../designMode.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useDesignModeActive: () => designing,
}));

let apps: Array<Record<string, unknown>> = [];
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string }) => o?.defaultValue ?? key,
  }),
  useObjectLabel: () => ({
    appLabel: ({ name, label }: { name: string; label?: string }) => label ?? name,
  }),
}));

import { SidebarAppMenu } from '../SidebarAppMenu';

/** Rejections no handler took while the case ran. */
let unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
  unhandled.push(reason);
};

/**
 * Yields a few macrotasks: Node reports a rejection nobody handled only once
 * the microtasks after it have run, so an absence is read after these.
 */
async function yieldToRejectionTracking() {
  for (let i = 0; i < 5; i += 1) {
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask per turn so Node's rejection tracking runs; nothing here waits for a state
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }
}

/** Catches what the lazy panel throws, as the shell's error boundary would. */
class Boundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // Vitest wraps a failing mock factory's throw; the load's own error is its cause.
    const cause = error.cause instanceof Error ? error.cause : error;
    return <p data-testid="boundary">{cause.message}</p>;
  }
}

beforeEach(() => {
  panelLoads.count = 0;
  unhandled = [];
  process.on('unhandledRejection', onUnhandled);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  process.off('unhandledRejection', onUnhandled);
  designing = false;
  apps = [];
});

describe('the design-mode panel preload answers its own failure (objectstack#46493)', () => {
  it('the mode starting asks for the panel, and a failed load leaves no unhandled rejection', async () => {
    designing = true;
    render(
      <MemoryRouter>
        <SidebarAppMenu activeAppName="crm" onAppChange={() => {}} />
      </MemoryRouter>,
    );
    await vi.waitFor(() => expect(panelLoads.count).toBeGreaterThan(0));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing happens: no rejection is reported once the failed load has been judged
    await yieldToRejectionTracking();
    expect(unhandled).toEqual([]);
  });

  it('out of the mode nothing is asked for', async () => {
    render(
      <MemoryRouter>
        <SidebarAppMenu activeAppName="crm" onAppChange={() => {}} />
      </MemoryRouter>,
    );
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing happens: out of the mode no load is asked for
    await yieldToRejectionTracking();
    expect(panelLoads.count).toBe(0);
    expect(unhandled).toEqual([]);
  });

  it('the panel drawn in the mode still reports the failed load where it is drawn', async () => {
    designing = true;
    apps = [{ name: 'crm', label: 'CRM', active: true }];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <MemoryRouter>
        <Boundary>
          <SidebarAppMenu
            activeAppName="crm"
            onAppChange={() => {}}
            designAreas={{ areas: [], actions: {} as never, activeAreaId: null, onPick: () => {} }}
          />
        </Boundary>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByTestId('boundary')).toHaveTextContent('the design-mode panel failed to load'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing happens: the preload beside the drawn panel leaves no rejection unhandled
    await yieldToRejectionTracking();
    expect(unhandled).toEqual([]);
  });
});
