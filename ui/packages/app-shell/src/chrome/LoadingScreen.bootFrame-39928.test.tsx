/**
 * objectstack#39928 — the cold-start frame React draws: the product's mark,
 * no text in sight, and a progress bar that is absent for the frame's first
 * 300 ms on screen and moves only on real boot steps.
 *
 * jsdom draws nothing, so what is pinned here is the tree that decides the
 * pixels: which mark, which bar state, which fill. The pixels themselves, and
 * the static frame in `apps/console/index.html` drawing the same ones, are
 * measured in a real browser (the pull request's frame ledger).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';

// Heavy barrel at module scope, not mid-assertion (AGENTS.md, the test-discipline section).
import '@object-ui/components';

const authState = vi.hoisted(() => ({
  current: { user: null as null | { id: string }, isLoading: false, isMembershipResolved: true },
}));

vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return { ...actual, useAuth: () => authState.current };
});
import {
  LoadingScreen,
  BOOT_PROGRESS_SLOT,
  BOOT_PROGRESS_REVEAL_MS,
  BOOT_STEP,
  bootProgressSlot,
  markBootProgress,
} from './LoadingScreen.js';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../runtime-config.js';

function freshSlot() {
  delete (globalThis as unknown as Record<symbol, unknown>)[BOOT_PROGRESS_SLOT];
}

let clock = 0;
/** `performance.now()` reads `ms`, and moves only when the test moves it. */
function pageAgeIs(ms: number) {
  clock = ms;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
}

function bar(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-boot-progress]');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetRuntimeConfigForTesting();
  freshSlot();
  authState.current = { user: null, isLoading: false, isMembershipResolved: true };
});

describe('LoadingScreen cold-start frame (objectstack#39928)', () => {
  it('draws the ObjectOS mark when no deployment logo is configured, and no database glyph', () => {
    const { container } = render(<LoadingScreen />);
    expect(container.querySelector('[data-boot-mark="objectos"]')).not.toBeNull();
    expect(container.querySelector('[data-boot-mark="branding"]')).toBeNull();
    // lucide's database icon renders with this class; the frame has none.
    expect(container.querySelector('.lucide-database')).toBeNull();
  });

  it("draws the deployment's configured logo instead of the ObjectOS mark", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ branding: { logoUrl: '/acme.svg' } }) })));
    await initRuntimeConfig();

    const { container } = render(<LoadingScreen />);
    const img = container.querySelector<HTMLImageElement>('img[data-boot-mark="branding"]');
    expect(img?.getAttribute('src')).toBe('/acme.svg');
    expect(container.querySelector('[data-boot-mark="objectos"]')).toBeNull();
  });

  it('shows no text: the product name and the line exist only for a screen reader', () => {
    const { container } = render(<LoadingScreen />);
    const visible = [...container.querySelectorAll<HTMLElement>('*')].filter(
      (el) => el.children.length === 0 && (el.textContent ?? '').trim() !== '' && !el.closest('.sr-only'),
    );
    expect(visible.map((el) => el.textContent)).toEqual([]);
  });

  it('keeps the bar out of sight until the frame has been up 300 ms, then shows it', () => {
    vi.useFakeTimers();
    pageAgeIs(100);
    const { container } = render(<LoadingScreen />);
    expect(bar(container)?.className).toContain('opacity-0');

    act(() => {
      vi.advanceTimersByTime(BOOT_PROGRESS_REVEAL_MS - 1);
    });
    expect(bar(container)?.className, 'shown before the frame was up 300 ms').toContain('opacity-0');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(bar(container)?.className).toContain('opacity-100');
  });

  it("keeps the pre-React frame's clock: up 350 ms already, the bar is drawn on the first commit", () => {
    const staticFrame = document.createElement('div');
    staticFrame.id = 'boot-splash';
    document.body.appendChild(staticFrame);
    try {
      bootProgressSlot().shownAt = 50;
      pageAgeIs(400);
      const { container } = render(<LoadingScreen />);
      expect(bar(container)?.className).toContain('opacity-100');
    } finally {
      staticFrame.remove();
    }
  });

  it('keeps the clock when the screen is re-mounted under a new parent in the same commit', () => {
    vi.useFakeTimers();
    pageAgeIs(1_000);
    const { container, rerender } = render(<section><LoadingScreen key="a" /></section>);
    act(() => {
      clock += BOOT_PROGRESS_REVEAL_MS;
      vi.advanceTimersByTime(BOOT_PROGRESS_REVEAL_MS);
    });
    expect(bar(container)?.className).toContain('opacity-100');

    // A new parent element: React mounts a new screen and unmounts the old one in one commit.
    rerender(<article><LoadingScreen key="b" /></article>);
    expect(container.querySelector('article')).not.toBeNull();
    expect(bar(container)?.className, 'the re-mounted bar started a new clock').toContain('opacity-100');
  });

  it('control: a screen drawn later in the session starts its own clock, whatever the page age', () => {
    bootProgressSlot().shownAt = 50;
    pageAgeIs(5_000);
    const { container } = render(<LoadingScreen />);
    expect(bar(container)?.className).toContain('opacity-0');
  });

  it('moves the bar only on boot steps, never on time, and never backwards', () => {
    vi.useFakeTimers();
    pageAgeIs(1_000);
    const { container } = render(<LoadingScreen />);
    const fill = () => bar(container)?.firstElementChild?.className ?? '';
    expect(bar(container)?.dataset.bootProgress).toBe('0');
    expect(fill()).toContain('w-[12%]');

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(fill(), 'the bar moved with no boot step').toContain('w-[12%]');

    act(() => markBootProgress(BOOT_STEP.organizations));
    expect(fill()).toContain('w-[72%]');

    act(() => markBootProgress(BOOT_STEP.session));
    expect(bar(container)?.dataset.bootProgress, 'a late step moved the bar back').toBe(String(BOOT_STEP.organizations));

    act(() => markBootProgress(BOOT_STEP.done));
    expect(fill()).toContain('w-full');
  });

  it("continues from the step the pre-React frame's slot already holds", () => {
    // index.html's script creates the slot first; React must read it, not start over.
    bootProgressSlot().mark(BOOT_STEP.session);
    const { container } = render(<LoadingScreen />);
    expect(bar(container)?.dataset.bootProgress).toBe(String(BOOT_STEP.session));
  });

  it('marks the session and organization steps when the auth state says they landed', () => {
    authState.current = { user: { id: 'u1' }, isLoading: false, isMembershipResolved: false };
    const { rerender } = render(<LoadingScreen />);
    expect(bootProgressSlot().step).toBe(BOOT_STEP.session);

    authState.current = { user: { id: 'u1' }, isLoading: false, isMembershipResolved: true };
    rerender(<LoadingScreen />);
    expect(bootProgressSlot().step).toBe(BOOT_STEP.organizations);
  });

  it('control: no signed-in user marks no step', () => {
    render(<LoadingScreen />);
    expect(bootProgressSlot().step).toBe(0);
  });

  it('draws no bar in the error and message states', () => {
    const errored = render(<LoadingScreen error="boom" />);
    expect(bar(errored.container)).toBeNull();
    errored.unmount();
    const messaged = render(<LoadingScreen message="Working" />);
    expect(bar(messaged.container)).toBeNull();
  });
});
