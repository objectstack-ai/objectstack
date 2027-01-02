// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who acts when the directory door writes (ADR-0166 D8 rule 9): a service name
 * with no user, `svc:directory-sync:PROVIDER`, the form a SCIM connection's
 * writes carry (`svc:scim:CONNECTION`, `scim-connection-service.ts`). Inside the
 * scope every write through the auth store's adapter names it
 * (`auth-actor-attribution.ts`), and so does the audit row of a binding the door
 * creates (`auth-session-audit.ts`).
 *
 * An act a platform administrator decided runs without this scope, as that
 * administrator's: a hold they start or end, and an answer they give.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

const PREFIX = 'svc:directory-sync:';

const scope = new AsyncLocalStorage<string>();

/** The service principal of the directory sync of one provider. */
export function directorySyncPrincipal(providerId: string): string {
  return `${PREFIX}${providerId}`;
}

/** Run `fn` as the directory sync of `providerId`. */
export function runAsDirectorySync<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
  return scope.run(directorySyncPrincipal(providerId), fn);
}

/** The directory sync acting now, or `undefined`. */
export function actingDirectorySync(): string | undefined {
  return scope.getStore();
}
