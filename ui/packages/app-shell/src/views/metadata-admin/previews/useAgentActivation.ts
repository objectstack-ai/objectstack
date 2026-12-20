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
 * Reads the agent's ledger row once per name and holds the state the door last
 * reported. The page calls it once and hands it to the switch, so the switch
 * and the persona pill above it read one state and can never disagree.
 * `enabled: false` (no switch on this page) reads nothing.
 */
export function useAgentActivation(agentName: string, enabled: boolean): AgentActivation {
  // Each reading carries the name it was read for: a new name reads as "reading" until its own answer lands.
  const [stored, setStored] = React.useState<{ name: string; state: LedgerState } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<{ name: string; message: string } | null>(null);
  const state: LedgerState = stored && stored.name === agentName ? stored.state : { status: 'loading' };
  const switchError = failed && failed.name === agentName ? failed.message : null;

  React.useEffect(() => {
    if (!enabled) return;
    // One read per agent name.
    const controller = new AbortController();
    readAgentActivation(agentName, controller.signal)
      .then((on) => {
        if (!controller.signal.aborted) setStored({ name: agentName, state: { status: 'ready', on } });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setStored({ name: agentName, state: { status: 'error', message: err instanceof Error ? err.message : String(err) } });
      });
    return () => controller.abort();
  }, [agentName, enabled]);

  const write = React.useCallback(
    async (next: boolean) => {
      setBusy(true);
      setFailed(null);
      try {
        const now = await writeAgentActivation(agentName, next);
        setStored({ name: agentName, state: { status: 'ready', on: now } });
      } catch (err: unknown) {
        setFailed({ name: agentName, message: err instanceof Error ? err.message : String(err) });
      } finally {
        setBusy(false);
      }
    },
    [agentName],
  );

  return { state, busy, switchError, write };
}
