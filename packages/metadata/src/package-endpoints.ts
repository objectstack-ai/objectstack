// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The endpoints the package registry holds: the endpoint matcher's second,
 * read-only source.
 *
 * The metadata service holds the endpoints the server booted with (the artifact
 * door and the config door write them there). A package installed on the running
 * server, and a module of a multi-package config boot, reach the package
 * registry only. This module reads those, so `./endpoint-matcher.ts` can keep
 * ONE index over both.
 *
 * ## What is read
 *
 * A package's own RECORD (`getAllPackages()`), never the registry's item store:
 * the record's manifest is the body the package shipped, so a stored row can
 * never arrive here. Only the two origins a body is registered under count,
 * `code` and `marketplace`; an `authored` package ships no body. An item the
 * metadata service already holds for the same `(package, name)` is not read a
 * second time. An item of a disabled package is not read at all.
 *
 * ## Booted or installed
 *
 * By the record's `source`, which the door that registered the package states
 * and nothing derives: `code` is the server's own, `marketplace` was installed
 * on it. A marketplace package a deployment carries in its boot artifact is held
 * by the metadata service too, and is judged there, as before.
 *
 * ## The judge
 *
 * A package that arrives here was not parsed as part of this server's stack, so
 * its endpoints are judged by the functions the stack parse calls
 * (`validateApiEndpointDeclarations` with the package's own namespace, and
 * `validateAnonymousElevatedFlows`). One that fails is left out and named; the
 * rest of the package is served.
<<<<<<< HEAD
 *
 * An endpoint that needs no sign-in (`authRequired: false`) is judged by the
 * same functions and served like the others. Whoever installs the app is told:
 * the install door asks this index which of them it serves
 * (`marketplace-install-local-open-addresses.ts`, `@objectstack/cloud-connection`).
=======
>>>>>>> refs/tmp/main415b
 */

import {
  ApiEndpointSchema,
  validateAnonymousElevatedFlows,
  validateApiEndpointDeclarations,
  type ApiEndpoint,
  type ElevatedFlowCandidate,
} from '@objectstack/spec/api';
import type { Logger } from '@objectstack/spec/contracts';
import { peelStoredEnvelope, storedItemName } from './stored-envelope.js';

/** The slice of the package registry the endpoint index reads. Structural, so this package needs no engine. */
export interface EndpointPackageRegistry {
  /** Moves with every change to what the registry answers; compared, never interpreted. */
  readonly revision: number;
  getAllPackages(): ReadonlyArray<{ manifest?: { id?: string; namespace?: string }; source?: string }>;
  isPackageDisabled(packageId?: string): boolean;
}

/** One declaration that may own a route. */
export interface EndpointClaim {
  endpoint: ApiEndpoint;
  /** The package that ships it, when it carries one. */
  packageId?: string;
  /** Installed on the running server, rather than part of what it booted with. */
  installed: boolean;
}

/** The `(package, name)` slot of an item, for telling one item held twice from two items. */
export function endpointSlot(packageId: string | undefined, name: string | undefined): string {
  return `${packageId ?? ''}\u0000${name ?? ''}`;
}

/** The package registry of an `objectql` service, or `undefined` when it offers none this module can read. */
export function endpointPackageRegistryOf(engine: unknown): EndpointPackageRegistry | undefined {
  const registry = (engine as { registry?: Partial<EndpointPackageRegistry> } | null | undefined)?.registry;
  return typeof registry?.revision === 'number'
    && typeof registry.getAllPackages === 'function'
    && typeof registry.isPackageDisabled === 'function'
    ? (registry as EndpointPackageRegistry)
    : undefined;
}

type EndpointPackageRegistryReader = () => EndpointPackageRegistry | undefined;
const readers = new WeakMap<object, EndpointPackageRegistryReader>();

/**
 * Hand a metadata manager the reader of its kernel's package registry, so its
 * `matchEndpoint` matches the endpoints of an installed package too. `read` is
 * asked on every match and answers `undefined` where the kernel has none; a
 * manager nobody handed one matches its own items alone. A function of this
 * internal module, not a method, because only `MetadataPlugin` calls it and a
 * method would be part of the published class.
 */
export function handOverEndpointPackageRegistry(manager: object, read: EndpointPackageRegistryReader): void {
  readers.set(manager, read);
}

/** What the reader handed to `manager` answers now. */
export function endpointPackageRegistryFor(manager: object): EndpointPackageRegistry | undefined {
  return readers.get(manager)?.();
}

/**
<<<<<<< HEAD
=======
 * THE one place that keeps an installed app's no-sign-in endpoint closed.
 *
 * Whether installing an app may open an address to callers without a sign-in is
 * an open product question. Until it is answered such an endpoint is not served.
 * A server's own endpoint is not asked. The answer changes this line.
 */
function heldClosed(claim: EndpointClaim): boolean {
  return claim.installed && claim.endpoint.authRequired === false;
}

const HELD_CLOSED_REASON =
  'it needs no sign-in (`authRequired: false`), and this release does not open such an address for an app '
  + 'installed on a running server. Nothing is wrong with the app or with this server, and there is no setting '
  + 'to change: the platform has not decided yet how an administrator is asked first. The address opens when '
  + 'the app is part of what the server boots with.';

/**
>>>>>>> refs/tmp/main415b
 * The endpoints of every enabled package the registry records, judged, without
 * the ones whose slot is in `held` (the metadata service has them).
 */
export function readPackageEndpoints(
  registry: EndpointPackageRegistry,
  held: ReadonlySet<string>,
  logger: Pick<Logger, 'error'>,
): EndpointClaim[] {
  const records = registry.getAllPackages().filter((r) => r.source === 'code' || r.source === 'marketplace');
  const collection = (record: (typeof records)[number], key: 'apis' | 'flows'): unknown[] => {
    const items = (record.manifest as Record<string, unknown> | undefined)?.[key];
    return Array.isArray(items) ? items : [];
  };
  // An endpoint may name another package's flow, so the pair is judged over every package's.
  const flows = records.flatMap((record) => collection(record, 'flows')) as ElevatedFlowCandidate[];

  const claims: EndpointClaim[] = [];
  for (const record of records) {
    const packageId = record.manifest?.id;
    const installed = record.source !== 'code';
    if (registry.isPackageDisabled(packageId)) continue;

    const leaveOut = (name: string, reason: string): void => logger.error(
      `[EndpointMatcher] endpoint '${name}' of package '${packageId}' is EXCLUDED from endpoint matching and its `
        + `route answers 404; the rest of the package is served. Reason: ${reason}`,
      undefined,
      { packageId, name, reason },
    );

    const endpoints: ApiEndpoint[] = [];
    for (const item of collection(record, 'apis')) {
      const peeled = peelStoredEnvelope(item);
      const name = storedItemName(peeled);
      // A package-less item under a name the server's own package ships is that package's (ADR-0150 D4).
      if (held.has(endpointSlot(packageId, name)) || (!installed && held.has(endpointSlot(undefined, name)))) continue;
      const parsed = ApiEndpointSchema.safeParse(peeled.body);
      if (parsed.success) endpoints.push(parsed.data);
      else {
        leaveOut(name ?? '<unnamed>', parsed.error.issues
          .map((issue) => `${issue.message} (at ${issue.path.join('.') || '<root>'})`).join('; '));
      }
    }

    const failures = new Map<number, string>();
    for (const issue of [
      ...validateApiEndpointDeclarations(endpoints, { namespace: record.manifest?.namespace }),
      ...validateAnonymousElevatedFlows(endpoints, flows),
    ]) {
      // An issue without an index is the package's (it declares no usable namespace), so it is every endpoint's.
      const at = typeof issue.path[1] === 'number' ? [issue.path[1]] : endpoints.map((_, index) => index);
      for (const index of at) if (!failures.has(index)) failures.set(index, issue.message);
    }

    endpoints.forEach((endpoint, index) => {
<<<<<<< HEAD
      const reason = failures.get(index);
      if (reason === undefined) claims.push({ endpoint, packageId, installed });
=======
      const claim: EndpointClaim = { endpoint, packageId, installed };
      const reason = failures.get(index) ?? (heldClosed(claim) ? HELD_CLOSED_REASON : undefined);
      if (reason === undefined) claims.push(claim);
>>>>>>> refs/tmp/main415b
      else leaveOut(endpoint.name, reason);
    });
  }
  return claims;
}
