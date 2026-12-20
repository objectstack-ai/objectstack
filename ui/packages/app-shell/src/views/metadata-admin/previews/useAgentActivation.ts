// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 point 4, ADR-0126 §4] The activation ledger's state for one
 * customer agent, read once per page: the agent page hands it to the on/off
 * switch (`AgentActivationSwitch`) and the persona pill reads the same value,
 * so the two can never disagree about whether the agent is on.
 */

import * as React from 'react';
import { readAgentActivation, writeAgentActivation } from '../catalog-activation.js';

export type LedgerState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; on: boolean };

/** The ledger's state for one agent and its write: one read, shared by the switch and the persona pill. */
export interface AgentActivation {
  state: LedgerState;
  busy: boolean;
  switchError: string | null;
  write: (enabled: boolean) => Promise<void>;
}

/**
 * Reads the agent's ledger row once per agent and holds the state the door
 * last reported. The page calls it once and hands it to the switch, so the
 * switch and the persona pill above it read one state and can never disagree.
 * `enabled: false` (no switch on this page) reads nothing.
 *
 * `packageId` is the package holding the agent (the served definition's
 * `_packageId`, ADR-0150 D4): the state read is that package's agent's and
 * the write addresses it by `?package=`, so a name two packages hold shows
 * and switches this package's agent alone. Left out, the agent is read and
 * written by its name, as before.
 */
export function useAgentActivation(agentName: string, enabled: boolean, packageId?: string): AgentActivation {
  // Each reading carries the agent it was read for: another agent reads as "reading" until its own answer lands.
  const agent = JSON.stringify([packageId ?? null, agentName]);
  const [stored, setStored] = React.useState<{ agent: string; state: LedgerState } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<{ agent: string; message: string } | null>(null);
  const state: LedgerState = stored && stored.agent === agent ? stored.state : { status: 'loading' };
  const switchError = failed && failed.agent === agent ? failed.message : null;

  React.useEffect(() => {
    if (!enabled) return;
    // One read per agent.
    const controller = new AbortController();
    readAgentActivation(agentName, controller.signal, packageId)
      .then((on) => {
        if (!controller.signal.aborted) setStored({ agent, state: { status: 'ready', on } });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setStored({ agent, state: { status: 'error', message: err instanceof Error ? err.message : String(err) } });
      });
    return () => controller.abort();
  }, [agent, agentName, packageId, enabled]);

  const write = React.useCallback(
    async (next: boolean) => {
      setBusy(true);
      setFailed(null);
      try {
        const now = await writeAgentActivation(agentName, next, packageId);
        setStored({ agent, state: { status: 'ready', on: now } });
      } catch (err: unknown) {
        setFailed({ agent, message: err instanceof Error ? err.message : String(err) });
      } finally {
        setBusy(false);
      }
    },
    [agent, agentName, packageId],
  );

  return { state, busy, switchError, write };
}
