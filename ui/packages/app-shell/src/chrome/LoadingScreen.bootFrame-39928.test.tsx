/**
 * objectstack#39928 — the cold-start frame React draws: the product's mark,
 * no text in sight for its first 5 s, and a progress bar that is absent for the
 * frame's first 300 ms on screen and moves only on real boot steps. A boot
 * still at step 0 after 5 s draws the waking line (objectstack#42717).
 *
 * jsdom draws nothing, so what is pinned here is the tree that decides the
 * pixels: which mark, which bar state, which fill. The pixels themselves, and
 * the static frame in `apps/console/index.html` drawing the same ones, are
 * measured in a real browser (the pull request's frame ledger).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';

// Heavy barrel at module scope, not mid-assertion (AGENTS.md, the test-discipline section).
import '@object-ui/components';
import { en } from '@object-ui/i18n';

const authState = vi.hoisted(() => ({
  current: { user: null as null | { id: string }, isLoading: false, isMembershipResolved: true } as Record<string, unknown>,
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
  BOOT_WAKING_LINE_MS,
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

/** What the frame's waking line says, `''` while it says nothing. */
function wakingText(container: HTMLElement) {
  return container.querySelector('[data-boot-waking]')?.textContent ?? '';
}

/** Page time and the timers together. */
function pass(ms: number) {
  act(() => {
    clock += ms;
    vi.advanceTimersByTime(ms);
  });
}

function withStaticFrame(run: () => void) {
  const staticFrame = document.createElement('div');
  staticFrame.id = 'boot-splash';
  document.body.appendChild(staticFrame);
  try {
    run();
  } finally {
    staticFrame.remove();
  }
}

describe('the waking line (objectstack#42717)', () => {
  const LINE = en.console.wakingEnvironment;

  it('appears once a boot is still at step 0 after 5 s, announced, and out of the layout', () => {
    vi.useFakeTimers();
    pageAgeIs(1_000);
    const { container } = render(<LoadingScreen />);
    pass(BOOT_WAKING_LINE_MS - 1);
    expect(wakingText(container)).toBe('');
    pass(1);
    expect(wakingText(container)).toBe(LINE);
    const line = container.querySelector('[data-boot-waking]')!;
    expect(line.getAttribute('role')).toBe('status');
    expect(line.className).toContain('opacity-100');
    expect(line.parentElement?.className, 'the line would push the mark up').toBe('h-0');
  });

  it('never appears on a boot that moved within 5 s, however long the later steps take', () => {
    vi.useFakeTimers();
    pageAgeIs(1_000);
    const { container } = render(<LoadingScreen />);
    pass(4_000);
    act(() => markBootProgress(BOOT_STEP.session));
    pass(60_000);
    expect(wakingText(container)).toBe('');
  });

  it('stays when a step lands after it', () => {
    vi.useFakeTimers();
    pageAgeIs(1_000);
    const { container } = render(<LoadingScreen />);
    pass(BOOT_WAKING_LINE_MS);
    act(() => markBootProgress(BOOT_STEP.session));
    act(() => markBootProgress(BOOT_STEP.organizations));
    expect(wakingText(container)).toBe(LINE);
  });

  it("counts from the pre-React frame's first paint: mounted at 3 s, the line comes 2 s later", () => {
    withStaticFrame(() => {
      vi.useFakeTimers();
      bootProgressSlot().shownAt = 1_000;
      pageAgeIs(4_000);
      const { container } = render(<LoadingScreen />);
      pass(1_999);
      expect(wakingText(container)).toBe('');
      pass(1);
      expect(wakingText(container)).toBe(LINE);
    });
  });

  it('is drawn on the first commit when the pre-React frame shows it, even if a step has landed since', () => {
    withStaticFrame(() => {
      const slot = bootProgressSlot();
      slot.shownAt = 50;
      slot.waking = true;
      slot.mark(BOOT_STEP.session);
      pageAgeIs(8_000);
      expect(wakingText(render(<LoadingScreen />).container)).toBe(LINE);
    });
  });

  it('survives a re-mount under a new parent, and a screen drawn later starts without it', () => {
    vi.useFakeTimers();
    pageAgeIs(1_000);
    const { container, rerender } = render(<section><LoadingScreen key="a" /></section>);
    pass(BOOT_WAKING_LINE_MS);
    act(() => markBootProgress(BOOT_STEP.session));
    rerender(<article><LoadingScreen key="b" /></article>);
    expect(wakingText(container)).toBe(LINE);

    rerender(<main>destination</main>);
    pass(1_000);
    rerender(<LoadingScreen />);
    expect(wakingText(container)).toBe('');
  });

  it('gives way to the error block', () => {
    vi.useFakeTimers();
    pageAgeIs(1_000);
    const { container, rerender } = render(<LoadingScreen />);
    pass(BOOT_WAKING_LINE_MS);
    rerender(<LoadingScreen error="boom" />);
    expect(container.textContent).not.toContain(LINE);
  });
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

  it('shows no text on its first frame: the product name and the line exist only for a screen reader', () => {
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

describe('a session read nobody answered (objectstack#48244)', () => {
  const unanswered = (sessionReadFailure: unknown) => {
    const retrySessionRead = vi.fn();
    authState.current = { user: null, isLoading: true, isMembershipResolved: true, sessionReadFailure, retrySessionRead };
    const { container, rerender } = render(<LoadingScreen />);
    return { container, rerender, retrySessionRead };
  };

  it('offline: names the missing network and nothing about the server, with Retry', () => {
    const { container, retrySessionRead } = unanswered({ kind: 'offline' });
    expect(screen.getByText(en.console.error.offline)).toBeTruthy();
    expect(screen.getByText(en.console.error.offlineHint)).toBeTruthy();
    expect(screen.queryByText(en.console.error.connectionFailed)).toBeNull();
    expect(screen.queryByText(en.console.error.checkServer)).toBeNull();
    expect(bar(container)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en.console.actions.retry }));
    expect(retrySessionRead).toHaveBeenCalledTimes(1);
  });

  it('asks again by itself when the browser is back online, and only while it shows the notice', () => {
    const { rerender, retrySessionRead } = unanswered({ kind: 'offline' });
    window.dispatchEvent(new Event('online'));
    expect(retrySessionRead).toHaveBeenCalledTimes(1);
    authState.current = { ...authState.current, sessionReadFailure: null };
    rerender(<LoadingScreen />);
    window.dispatchEvent(new Event('online'));
    expect(retrySessionRead).toHaveBeenCalledTimes(1);
  });

  it('online and silent for the whole wait: the server cannot be reached, with the wait as it was', () => {
    unanswered({ kind: 'notAnswering', seconds: 55 });
    expect(screen.getByText(en.console.error.connectionFailed)).toBeTruthy();
    expect(screen.getByText(/Waited 55 seconds/)).toBeTruthy();
    expect(screen.queryByText(en.console.error.offline)).toBeNull();
  });
});
