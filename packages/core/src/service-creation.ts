// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One run of a service factory, from the first caller that asks for the service
 * until the instance is there.
 *
 * Two callers that need the same service at the same moment are not a cycle; a
 * factory that, directly or through other factories, waits for the service it
 * is itself creating is one. A record of "names being created" cannot tell the
 * two apart, so a creation knows which creations wait for it:
 *
 *  - The async context says on whose behalf code runs. A request for a service
 *    made while a factory runs belongs to that factory's creation; one made
 *    outside every factory belongs to none and can close no cycle.
 *  - A creation refuses a caller that it is itself, however indirectly, being
 *    waited on by. That also covers a cycle closed by two independent callers
 *    (one creating `a`, which needs `b`; one creating `b`, which needs `a`),
 *    where each would otherwise wait for the other for ever.
 *
 * A factory that asks for a service from a callback which lost its async
 * context (a hand-written connection pool, typically) counts as an outside
 * caller.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The creation whose factory the current code runs in. At module scope, one per
 * process: a storage per loader would outlive its kernel on Node 22 (see
 * `releasable-async-storage.ts`), and a process that registers no service
 * factory never runs this one.
 */
const creations = new AsyncLocalStorage<ServiceCreation>();

/** The part of a service registration a creation reads. Compared by identity. */
interface Creatable {
  readonly name: string;
}

export class ServiceCreation {
  /** The creations whose factories wait for this one. */
  private readonly waiters = new Set<ServiceCreation>();
  private outcome: Promise<unknown> | undefined;
  private settled = false;

  constructor(
    private readonly registration: Creatable,
    private readonly scopeId?: string,
  ) {}

  /**
   * Wait for the instance. The first caller's `create` runs; every later caller
   * shares its outcome, a failure included.
   *
   * @throws when the caller is a factory this creation is waiting for
   */
  async instance(create: () => Promise<unknown>): Promise<unknown> {
    const asker = creations.getStore();
    // Work a factory left running after it settled waits on nobody's behalf.
    if (!asker || asker.settled) return await this.start(create);

    const chain = this.chainTo(asker);
    if (chain) {
      throw new Error(`Circular dependency detected: ${[...chain, this.registration.name].join(' -> ')}`);
    }

    this.waiters.add(asker);
    try {
      return await this.start(create);
    } finally {
      this.waiters.delete(asker);
    }
  }

  private start(create: () => Promise<unknown>): Promise<unknown> {
    return (this.outcome ??= creations.run(this, create).finally(() => { this.settled = true; }));
  }

  /**
   * The names from this service down to `asker`, when `asker` is being created
   * on this service's behalf. A transient service has a creation per request,
   * so services are compared by registration and scope, not by creation.
   */
  private chainTo(asker: ServiceCreation, seen = new Set<ServiceCreation>()): string[] | undefined {
    if (asker.settled || seen.has(asker)) return undefined;
    seen.add(asker);
    if (asker.registration === this.registration && asker.scopeId === this.scopeId) {
      return [asker.registration.name];
    }
    for (const waiter of asker.waiters) {
      const chain = this.chainTo(waiter, seen);
      if (chain) return [...chain, asker.registration.name];
    }
    return undefined;
  }
}
