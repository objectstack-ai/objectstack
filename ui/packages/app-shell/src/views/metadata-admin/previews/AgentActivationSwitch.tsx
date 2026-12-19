// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 point 4, ADR-0126 §4] The on/off switch of a customer agent, on
 * the agent's own page in Studio — one switch for every customer agent, an
 * agent sealed in an installed package and an agent the customer authored
 * alike.
 *
 * ## Where the switch lives
 *
 * Not on the agent: a sealed packaged agent cannot be edited where it is
 * installed, and the `agent` type opens no overlay to carry it (ADR-0164 D2).
 * The switch is one row of the activation ledger, `sys_metadata_activation`,
 * written only by the activation door `POST /security/_activation/agent/:name`
 * (`catalog-activation.ts` reads and writes it). Off ⇒ the run routes refuse
 * every run of the agent, background runs included.
 *
 * ⛔ So the state shown is the LEDGER's, never the definition's own `active`
 * key (the preview's pill shows that one, the authoring half): an agent can
 * read `active: true` in its definition and still be switched off here.
 *
 * ## Who sees it
 *
 * The host mounts it only for a saved CUSTOMER agent and only for a session
 * holding `manage_metadata`, the capability the door asks for (ADR-0164 D3,
 * the run surface's gate). The platform's agents (`ask`, `build` and their
 * retired spellings) get none: the door refuses them
 * (`PLATFORM_AGENT_NOT_SWITCHABLE`). Whatever the host decides, the door
 * judges every write, and its refusal is shown as the server sent it.
 *
 * ## States, each said in words
 *
 * While the ledger is read the row says so; a read that fails says the state
 * is unknown, with the server's reason, and offers no switch (a missing row
 * reads as ON, so a guess would be wrong exactly when it matters). Switching
 * OFF asks first, saying what stops; switching on writes at once.
 */

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Switch,
  buttonVariants,
} from '@object-ui/components';
import { t as tr, tFormat } from '../i18n.js';
import { readAgentActivation, writeAgentActivation } from '../catalog-activation.js';

/**
 * The state chip's colours, two of the five status tones (`content/docs/ui/ui-spec.mdx`):
 * on reads as active (`success`); off needs an administrator's attention (`warning`),
 * since every run of the agent is refused until it is switched back on.
 */
const STATE_TONE = {
  on: 'border-success/30 bg-success-subtle text-success-subtle-foreground',
  off: 'border-warning/40 bg-warning-subtle text-warning-subtle-foreground',
} as const;

type LedgerState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; on: boolean };

export function AgentActivationSwitch({
  agentName,
  label,
  locale,
}: {
  /** The saved agent's name: the ledger row's and the door's address. */
  agentName: string;
  /** The agent's label, for the confirm; the name when it has none. */
  label?: string;
  locale?: string;
}): React.ReactElement {
  const [state, setState] = React.useState<LedgerState>({ status: 'loading' });
  const [busy, setBusy] = React.useState(false);
  const [switchError, setSwitchError] = React.useState<string | null>(null);
  const [confirmOff, setConfirmOff] = React.useState(false);
  const shownLabel = label || agentName;

  React.useEffect(() => {
    // One read per mount: the host keys this component by the agent's name.
    const controller = new AbortController();
    readAgentActivation(agentName, controller.signal)
      .then((on) => {
        if (!controller.signal.aborted) setState({ status: 'ready', on });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, [agentName]);

  const write = React.useCallback(
    async (enabled: boolean) => {
      setBusy(true);
      setSwitchError(null);
      try {
        const now = await writeAgentActivation(agentName, enabled);
        setState({ status: 'ready', on: now });
      } catch (err: unknown) {
        setSwitchError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [agentName],
  );

  let hint: string;
  if (state.status === 'loading') hint = tr('engine.agentActivation.reading', locale);
  else if (state.status === 'error') hint = tFormat('engine.agentActivation.unknown', locale, { message: state.message });
  else hint = tr(state.on ? 'engine.agentActivation.onHint' : 'engine.agentActivation.offHint', locale);

  return (
    <div
      className="rounded border p-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
      data-testid="agent-activation"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{tr('engine.agentActivation.title', locale)}</span>
          {state.status === 'ready' && (
            <span
              className={`rounded-full border px-2 py-0.5 text-xs ${state.on ? STATE_TONE.on : STATE_TONE.off}`}
              data-testid="agent-activation-state"
            >
              {tr(state.on ? 'engine.agentActivation.on' : 'engine.agentActivation.off', locale)}
            </span>
          )}
        </div>
        <div className="text-xs text-muted-foreground" data-testid="agent-activation-hint">
          {hint}
        </div>
      </div>
      {state.status === 'ready' && (
        <Switch
          checked={state.on}
          disabled={busy}
          onCheckedChange={(next: boolean) => {
            if (next) void write(true);
            else setConfirmOff(true);
          }}
          aria-label={tr(state.on ? 'engine.agentActivation.switchOff' : 'engine.agentActivation.switchOn', locale)}
          data-testid="agent-activation-switch"
        />
      )}
      {switchError && (
        <div className="basis-full text-xs text-danger-subtle-foreground" role="alert" data-testid="agent-activation-error">
          {tFormat('engine.agentActivation.failed', locale, { message: switchError })}
        </div>
      )}
      <AlertDialog open={confirmOff} onOpenChange={(open: boolean) => !open && setConfirmOff(false)}>
        <AlertDialogContent data-testid="agent-activation-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{tFormat('engine.agentActivation.confirmTitle', locale, { name: shownLabel })}</AlertDialogTitle>
            <AlertDialogDescription>{tr('engine.agentActivation.confirmBody', locale)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="agent-activation-cancel">{tr('engine.cancel', locale)}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              data-testid="agent-activation-confirm-off"
              onClick={() => {
                setConfirmOff(false);
                void write(false);
              }}
            >
              {tr('engine.agentActivation.confirmOff', locale)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
