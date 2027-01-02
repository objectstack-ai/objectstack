// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The key the local adapter signs its upload and download links with.
 *
 * A link is an HMAC token redeemed by whichever replica the load balancer
 * picks, so every replica must hold the same key. The platform already has one
 * secret every replica must share — the auth secret (`OS_AUTH_SECRET`), which
 * sign-in needs for the same reason — so the key is derived from it. In order:
 *
 *  1. an explicit `local.signingSecret` from the host;
 *  2. the key derived from the auth secret;
 *  3. a random key, good for this process alone.
 *
 * `StorageServicePlugin` resolves the key ONCE and hands it to every adapter
 * it builds, so a storage settings change leaves the links already handed out
 * valid, whichever of the three it is.
 *
 * ⛔ The development fallback of the auth secret is never used: it is a
 * published constant, and a key anyone can compute signs nothing.
 *
 * ⛔ Nor is the auth secret of a cloud-managed process: one process there runs
 * the kernels of many environments on one `OS_AUTH_SECRET`, so a derived key
 * would let one environment's links open in another. Each keeps its own.
 */

import { createHmac, randomUUID } from 'node:crypto';
import { isCloudManaged, resolveAuthSecret } from '@objectstack/core';

/**
 * What the auth secret is keyed over, so the signing key is a value of its own
 * and never the raw secret. Versioned: a change here invalidates every link
 * handed out before it, and during a rolling change makes replicas disagree.
 */
const LOCAL_SIGNING_KEY_LABEL = 'objectstack:storage:local-signed-links:v1';

/** The signing key, and whether every replica of this deployment arrives at the same one. */
export interface LocalSigningKey {
  readonly secret: string;
  /** False for the random key only. */
  readonly shared: boolean;
}

/** Derive the signing key from a secret the replicas share. Deterministic. */
export function deriveLocalSigningSecret(sharedSecret: string): string {
  return createHmac('sha256', sharedSecret).update(LOCAL_SIGNING_KEY_LABEL).digest('hex');
}

/** Resolve the key in the order above. A blank value at any step reads as unset. */
export function resolveLocalSigningKey(explicit: string | undefined): LocalSigningKey {
  if (explicit?.trim()) return { secret: explicit, shared: true };
  const authSecret = isCloudManaged() ? undefined : resolveAuthSecret({ isDev: false });
  if (authSecret?.trim()) return { secret: deriveLocalSigningSecret(authSecret), shared: true };
  return { secret: randomUUID(), shared: false };
}
