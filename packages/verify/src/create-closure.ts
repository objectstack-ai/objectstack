// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether an object's own metadata closes a create through the data API (#45083).
 *
 * A ledger that only the app's posting writes, or an object the API does not
 * serve, refuses the sample record by design. Such a refusal is what the app
 * declares, so it is no failure of the app.
 *
 * Two answers are asked for, never one. The object must DECLARE the closure,
 * and the create must be REFUSED with the answer that declaration gives:
 *
 *  - a refusal on an object that declares none is a failure, whatever its status;
 *  - another refusal, or a fault, on an object that declares one is a failure too;
 *  - an ADMITTED create on an object that declares one is a failure: the
 *    declaration does not hold.
 *
 * The declaration is judged by the functions the doors themselves ask: the
 * spec's {@link apiExposureDenialReason} for `enable`, and
 * {@link resolveCrudAffordances} over plugin-security's
 * {@link ENGINE_OWNED_BUCKETS} for `managedBy`. ⛔ Never re-spelled here.
 */

import { apiExposureDenialReason, resolveCrudAffordances } from '@objectstack/spec/data';
import { ENGINE_OWNED_BUCKETS } from '@objectstack/plugin-security';

export interface CreateClosure {
  /** What closes the create, in the author's words: the key and its value. */
  declaration: string;
  /** The answer the closed door gives: its status and its error code. */
  refusal: string;
}

/** The declaration of `objectDef` that closes a create, or undefined when a create is open. */
export function createClosureOf(objectDef: any): CreateClosure | undefined {
  // The API's own switch first: the door asks it before the write guard.
  const exposure = apiExposureDenialReason(objectDef?.enable, 'create');
  if (exposure === 'api-disabled') {
    return { declaration: '`enable.apiEnabled: false`', refusal: '404 OBJECT_API_DISABLED' };
  }
  if (exposure === 'method-not-allowed') {
    return { declaration: '`enable.apiMethods` without `create`', refusal: '405 OBJECT_API_METHOD_NOT_ALLOWED' };
  }
  const bucket = objectDef?.managedBy;
  if (ENGINE_OWNED_BUCKETS.has(bucket) && !resolveCrudAffordances(objectDef).create) {
    return { declaration: `\`managedBy: '${bucket}'\``, refusal: '403 PERMISSION_DENIED' };
  }
  return undefined;
}

/** The sentence a report gives for an object `closure` closes. */
export function closureReason(closure: CreateClosure): string {
  return `the object closes creates through the data API (${closure.declaration})`;
}

/** Whether a refused create (`status`, and the answer's body as `text`) is the one `closure` declares. */
export function isClosureAnswer(closure: CreateClosure, status: number, text: string): boolean {
  return `${status} ${answerField(text, 'code')}` === closure.refusal;
}

/** A top-level string of a JSON answer, or undefined. */
export function answerField(text: string, key: string): string | undefined {
  try {
    const value = (JSON.parse(text) as Record<string, unknown> | null)?.[key];
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}
