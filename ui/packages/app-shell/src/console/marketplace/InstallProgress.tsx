/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41380 — what the package page shows while an install runs and,
 * for an install into another environment, until that environment serves it.
 *
 * install-local and the control plane's install each answer once, when they
 * are done or refused. install-local also reports the phase a running install
 * has reached, under a progress id the page sends with it (objectstack#40908);
 * the control plane's install reports none (a cloud card would have to add
 * phases). So the page says:
 *
 * - {@link InstallElapsedHint} — while the install request is open, the time
 *   it has been open, and after {@link INSTALL_SLOW_HINT_AFTER_MS} a sentence
 *   that it can take a while and the page updates on its own; for a local
 *   install, the phase it has reached as well ({@link useInstallLocalProgress});
 * - {@link ServedInstallNote} with {@link useServedInstallation} — after the
 *   control plane's console installs into ANOTHER environment, "installed,
 *   taking effect" until that environment reports `served` live or failed
 *   (`waitForServedInstallation.ts`). An install into THIS environment waits on
 *   its own app list instead (`waitForServedApp.ts`), and install-local answers
 *   once the running kernel has loaded the package.
 */

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { waitForServedInstallation, type ServedInstallReading } from './waitForServedInstallation.js';
import { getInstallLocalProgress, type InstallLocalProgress } from './installLocalProgress.js';

/** How long the request stays open before the page says that installs can take a while. */
export const INSTALL_SLOW_HINT_AFTER_MS = 10_000;

/** `m:ss`, the elapsed time in a form every pack reads the same way. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * The time since `startedAt`, re-read once a second while it is set. `null`
 * stops the clock.
 */
export function useElapsedMs(startedAt: number | null, now: () => number = Date.now): number {
  const [elapsed, setElapsed] = useState(() => (startedAt === null ? 0 : now() - startedAt));
  useEffect(() => {
    if (startedAt === null) {
      setElapsed(0);
      return;
    }
    setElapsed(now() - startedAt);
    const id = setInterval(() => setElapsed(now() - startedAt), 1000);
    return () => clearInterval(id);
  }, [startedAt, now]);
  return elapsed;
}

/** How often a running local install's phase is read. */
const INSTALL_PROGRESS_POLL_MS = 1000;

/**
 * The phase of the local install running under `progressId`, read at once and
 * then about once a second while `progressId` is set (objectstack#40908). One
 * read at a time; `null` stops the reads and drops the reading, and so does unmount. A read
 * that answers nothing (a 404 from a runtime that predates the route, a failed
 * request) keeps the last reading, so the line never flickers, and before any
 * reading there is none: the page shows the elapsed time alone, as before.
 */
export function useInstallLocalProgress(
  progressId: string | null,
  read: (progressId: string, signal?: AbortSignal) => Promise<InstallLocalProgress | null> = getInstallLocalProgress,
  intervalMs: number = INSTALL_PROGRESS_POLL_MS,
): InstallLocalProgress | null {
  // Held beside the id it was read under, so a dropped or new id reads no
  // reading at once, with no reset to schedule.
  const [held, setHeld] = useState<{ id: string; reading: InstallLocalProgress } | null>(null);
  useEffect(() => {
    if (progressId === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const reading = await read(progressId, controller.signal);
      if (controller.signal.aborted) return;
      if (reading) {
        setHeld((previous) => (
          previous && previous.id === progressId && previous.reading.phase === reading.phase
            && previous.reading.step === reading.step && previous.reading.total === reading.total
            ? previous
            : { id: progressId, reading }
        ));
      }
      timer = setTimeout(tick, intervalMs);
    };
    void tick();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [progressId, read, intervalMs]);
  return held !== null && held.id === progressId ? held.reading : null;
}

/**
 * The open install request's elapsed time, and for a local install the phase
 * it has reached. The ticking time is not a live region (a screen reader would
 * read it every second); the phase line is, and is announced when the phase
 * changes; so is the slow-install sentence, announced once, when it appears.
 */
export function InstallElapsedHint({
  startedAt,
  progress,
  className,
}: {
  startedAt: number | null;
  progress?: InstallLocalProgress | null;
  className?: string;
}) {
  const { t } = useObjectTranslation();
  const elapsed = useElapsedMs(startedAt);
  if (startedAt === null) return null;
  return (
    <div data-testid="install-elapsed" className={`space-y-1 text-xs text-muted-foreground ${className ?? ''}`}>
      <p role="status" data-testid="install-phase">
        {progress
          ? t('marketplace.install.progressStep', {
            step: progress.step,
            total: progress.total,
            phase: t(`marketplace.install.progressPhase.${progress.phase}`),
          })
          : null}
      </p>
      <p>{t('marketplace.install.progressElapsed', { time: formatElapsed(elapsed) })}</p>
      <p role="status" data-testid="install-elapsed-slow">
        {elapsed >= INSTALL_SLOW_HINT_AFTER_MS ? t('marketplace.install.progressSlow') : null}
      </p>
    </div>
  );
}

/** The after-answer state of an install into another environment. */
export type ServedInstallState =
  | { phase: 'waiting'; read: () => Promise<ServedInstallReading>; updatedTo: string | null }
  | { phase: 'live'; read: () => Promise<ServedInstallReading>; updatedTo: string | null }
  | { phase: 'failed'; read: () => Promise<ServedInstallReading>; updatedTo: string | null; error: string | null }
  | { phase: 'timeout'; read: () => Promise<ServedInstallReading>; updatedTo: string | null };

/**
 * Starts and holds the wait for `served`. `start` resolves to `false` when the
 * first answer carries no readable `served` (nothing is shown then: the caller
 * says what the install answer said, as before). `reset` drops the state and
 * stops the wait in flight; so do a new `start` and unmount. A wait that was
 * stopped never writes its result back.
 */
export function useServedInstallation() {
  const [state, setState] = useState<ServedInstallState | null>(null);
  const current = useRef<AbortController | null>(null);
  const stop = () => {
    current.current?.abort();
    current.current = null;
  };
  useEffect(() => stop, []);
  const reset = () => {
    stop();
    setState(null);
  };
  const start = async (read: () => Promise<ServedInstallReading>, updatedTo: string | null): Promise<boolean> => {
    stop();
    const controller = new AbortController();
    current.current = controller;
    setState({ phase: 'waiting', read, updatedTo });
    const wait = await waitForServedInstallation({ read, signal: controller.signal });
    if (controller.signal.aborted) return true;
    current.current = null;
    if (wait.state === 'unreadable') {
      setState(null);
      return false;
    }
    setState(
      wait.state === 'live'
        ? { phase: 'live', read, updatedTo }
        : wait.state === 'failed'
          ? { phase: 'failed', read, updatedTo, error: wait.error }
          : { phase: 'timeout', read, updatedTo },
    );
    return true;
  };
  return { state, start, reset };
}

export function ServedInstallNote({
  state,
  onCheckAgain,
}: {
  state: ServedInstallState | null;
  onCheckAgain: () => void;
}) {
  const { t } = useObjectTranslation();
  if (!state) return null;
  const tone = state.phase === 'live'
    ? 'border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400'
    : state.phase === 'failed'
      ? 'border-destructive/30 bg-destructive/5 text-destructive'
      : state.phase === 'timeout'
        ? 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400'
        : 'border-border bg-muted/40 text-foreground';
  const sentence = state.phase === 'waiting'
    ? t('marketplace.install.servedPending')
    : state.phase === 'live'
      ? t('marketplace.install.servedLive')
      : state.phase === 'failed'
        ? t('marketplace.install.servedFailed')
        : t('marketplace.install.servedTimeout');
  return (
    <div role="status" data-testid="install-served-status" data-phase={state.phase} className={`flex items-start gap-2 rounded-md border p-3 text-sm ${tone}`}>
      {state.phase === 'waiting'
        ? <Loader2 className="h-4 w-4 mt-0.5 shrink-0 animate-spin" aria-hidden="true" />
        : state.phase === 'live'
          ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          : <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />}
      <div className="flex-1 space-y-2">
        {state.updatedTo ? <div>{t('marketplace.update.success', { version: state.updatedTo })}</div> : null}
        <div>{sentence}</div>
        {state.phase === 'failed' && state.error ? (
          <div className="whitespace-pre-wrap break-words font-mono text-xs" data-testid="install-served-error">{state.error}</div>
        ) : null}
        {state.phase === 'timeout' ? (
          <Button size="sm" variant="outline" onClick={onCheckAgain}>
            {t('marketplace.install.checkAgain')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
