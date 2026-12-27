// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * screenWaitForInput — what Studio draws, and writes, for a screen's
 * "Stop for the user to confirm" switch (`screen.waitForInput`,
 * objectstack#43807).
 *
 * The key has three states and the box has two, and unset does not mean the
 * same thing on every screen: the runtime (`screenWantsPause` in
 * service-automation) stops an unset field-less screen only when it has a
 * title or text AND a person started the run. So the unset tick is not a
 * declared default here — no `defaultValue` on the table row, no `default`
 * in the served descriptor — but a reading of this node in this flow, made
 * with the same `resolveFlowTriggerKind` the Debug run uses:
 *
 *  - `own`        — a screen with fields, or an object form. The switch keeps
 *                   its pre-#43807 meaning: unset draws unticked, a tick
 *                   writes `true` ("show this even when the caller already
 *                   answered it", #15705), an untick writes `false`.
 *  - `stops`      — field-less, with a title or text, in a flow a person
 *                   starts: unset stops, so it draws ticked.
 *  - `unattended` — field-less, with a title or text, in a flow a record
 *                   change, schedule, sweep or webhook starts: unset passes
 *                   through, so it draws unticked.
 *  - `empty`      — field-less with neither: unset passes, drawn unticked.
 *
 * On the field-less readings a commit that lands on what unset already does
 * clears the key instead of writing it, so unticking and re-ticking returns the
 * node to unset and never stores an explicit `true` that would then park
 * unattended runs. `true` is written only where it changes what the screen
 * does, and the box then shows the change.
 */
import { resolveFlowTriggerKind } from '@objectstack/spec/automation';

export type ScreenStopReading = 'own' | 'stops' | 'unattended' | 'empty';

function hasText(v: unknown): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

/** Read a screen node in its flow. `flow` is the draft the inspector edits. */
export function readScreenStop(config: unknown, flow: unknown): ScreenStopReading {
  const cfg = (config && typeof config === 'object' ? config : {}) as Record<string, unknown>;
  if (Array.isArray(cfg.fields) && cfg.fields.length > 0) return 'own';
  if (typeof cfg.objectName === 'string' && cfg.objectName.trim() !== '') return 'own';
  if (!hasText(cfg.title) && !hasText(cfg.description)) return 'empty';
  return resolveFlowTriggerKind(flow) === undefined ? 'stops' : 'unattended';
}

/** What the box draws while the key is unset, in the table's 'true'/'false' spelling. */
export function screenStopUnsetDraw(reading: ScreenStopReading): 'true' | 'false' | undefined {
  if (reading === 'own') return undefined;
  return reading === 'stops' ? 'true' : 'false';
}

/** The value a tick or untick stores: `undefined` clears the key. */
export function screenStopCommit(reading: ScreenStopReading, ticked: unknown): unknown {
  if (reading === 'own' || typeof ticked !== 'boolean') return ticked;
  const unsetStops = reading === 'stops';
  return ticked === unsetStops ? undefined : ticked;
}
