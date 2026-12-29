// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The objects no webhook can subscribe to, and the write door that says so.
 *
 * One rule, two readers: the {@link AutoEnqueuer} never enqueues a delivery for
 * an event on one of these objects, whatever subscription is stored, and this
 * gate refuses a `sys_webhook` write that names one, while the author is still
 * there to pick another object. The delivery side is the enforcement (it also
 * covers a row stored before this gate, a declared webhook and a webhook with
 * no object); the gate keeps a new row from reading active in Setup while it
 * is never sent a record change.
 *
 * The two objects:
 *  - `sys_http_delivery`, where deliveries are written: a delivery never
 *    triggers another delivery;
 *  - `sys_webhook`, the subscriptions themselves: a change there refreshes the
 *    enqueuer's cache and is not delivered. It was skipped before this gate
 *    too, with nothing said at the save.
 *
 * `object_name` left empty is accepted: such a webhook receives the events of
 * every app object (`webhook-platform-objects.ts`).
 */

import { HttpDelivery } from '@objectstack/service-messaging';
import { WEBHOOK_OBJECT } from './webhook-secret.js';

/** The column a `sys_webhook` row names its object in. */
export const WEBHOOK_TARGET_FIELD = 'object_name';

/** The object every delivery is written to, read from its owner's schema. */
export const WEBHOOK_DELIVERY_OBJECT: string = HttpDelivery.name;

/** What a refused object holds: the reason, in the refusal's and the log line's words. */
const UNDELIVERED_OBJECTS: ReadonlyMap<string, string> = new Map([
  [WEBHOOK_DELIVERY_OBJECT, 'it holds the webhook deliveries themselves, and a delivery never triggers another delivery'],
  [WEBHOOK_OBJECT, 'it holds the webhooks themselves, and a change to a webhook is not delivered'],
]);

/** The objects whose events are never delivered, for a message that names them all. */
export const UNDELIVERED_OBJECT_NAMES: readonly string[] = [...UNDELIVERED_OBJECTS.keys()];

/** Why events on `objectName` are never delivered, or `undefined` for an object a webhook can subscribe to. */
export function undeliveredObjectReason(objectName: string | undefined): string | undefined {
  return objectName === undefined ? undefined : UNDELIVERED_OBJECTS.get(objectName);
}

/**
 * ADR-0112 envelope: the standard-catalog pair for "this payload is not
 * acceptable", the same one the other `sys_webhook` write gates carry. A
 * standard-catalog code needs no ledger entry.
 */
export const WEBHOOK_TARGET_REFUSAL_CODE = 'VALIDATION_ERROR';
export const WEBHOOK_TARGET_REFUSAL_STATUS = 400;

/** Refusal to store a webhook on an object whose events are never delivered. */
export class WebhookTargetError extends Error {
  readonly code = WEBHOOK_TARGET_REFUSAL_CODE;
  readonly status = WEBHOOK_TARGET_REFUSAL_STATUS;
  readonly object = WEBHOOK_OBJECT;
  readonly field = WEBHOOK_TARGET_FIELD;
  /** The refused value: the object the webhook named. */
  readonly target: string;

  constructor(target: string, reason: string) {
    super(
      `A webhook cannot send changes of '${target}': ${reason}. `
        + `Choose another object in ${WEBHOOK_TARGET_FIELD}, or leave it empty to receive the changes of every app `
        + 'object. To turn off a webhook already saved on this object, set only active to false, or delete it.',
    );
    this.name = 'WebhookTargetError';
    this.target = target;
  }
}

/**
 * The verdict, as a pure function of the write payload. Passes, or throws
 * {@link WebhookTargetError}. A payload that omits `object_name` leaves the
 * stored value as it is and passes, so a row saved before this gate can still
 * be switched off or edited in any other column.
 */
export function assertDeliverableWebhookTarget(data: Record<string, unknown> | null | undefined): void {
  if (!data || typeof data !== 'object') return;
  const value = data[WEBHOOK_TARGET_FIELD];
  if (value === null || value === undefined) return;
  // Read the way the enqueuer reads the stored column.
  const target = String(value);
  const reason = undeliveredObjectReason(target);
  if (reason) throw new WebhookTargetError(target, reason);
}

/** Minimal engine surface this binding needs, as the sibling gates declare it. */
interface MinimalEngine {
  registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
  unregisterHooksByPackage(packageId: string): number;
}

interface MinimalLogger {
  info?: (msg: string, meta?: Record<string, any>) => void;
}

export const WEBHOOK_TARGET_GATE_PACKAGE = 'plugin-webhooks:target-gate';

/** Same priority as the other write gates: refuse before anything spends work. */
const GATE_PRIORITY = 50;

/**
 * Bind the gate to `sys_webhook` insert and update: one engine hook covers the
 * data API, the Setup form, import, seeds and scripts alike.
 *
 * ⛔ Not exempt for `isSystem`: a seed and an import run as system, and this is
 * a verdict on the payload, not on who writes it. Registered in CODE, so an
 * import run with automations switched off cannot suppress it.
 */
export function bindWebhookTargetGate(engine: MinimalEngine, logger?: MinimalLogger): void {
  if (typeof engine?.registerHook !== 'function') return;

  const handler = (ctx: any) => {
    assertDeliverableWebhookTarget(ctx?.input?.data as Record<string, unknown> | undefined);
  };

  for (const event of ['beforeInsert', 'beforeUpdate'] as const) {
    engine.registerHook(event, handler, {
      object: WEBHOOK_OBJECT,
      packageId: WEBHOOK_TARGET_GATE_PACKAGE,
      priority: GATE_PRIORITY,
    });
  }

  logger?.info?.(`[webhook] target gate bound (refuses a webhook on ${UNDELIVERED_OBJECT_NAMES.join(' or ')})`);
}

/** Remove the gate, for the plugin's `destroy()`. */
export function unbindWebhookTargetGate(engine: MinimalEngine): void {
  if (typeof engine?.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(WEBHOOK_TARGET_GATE_PACKAGE);
  }
}
