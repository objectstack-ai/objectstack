// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { METADATA_ACTIVATION_TABLE, currentInboundRequest, openTransactionOf, type InboundRequest } from '@objectstack/core';

/**
 * What the sharing gates may hold for one inbound request, and what ends it.
 *
 * - `membership` ([#46524], [#46525]): the rows that say which queues and which
 *   business units a person has. They are read from {@link MEMBERSHIP_READ_FROM}
 *   and nowhere else, and a write to ANY object of it ends all of them: a unit
 *   switched off or a position taken away ends a membership row's meaning too.
 * - `writeVerdict` ([#46525]): the rows `SharingService.writeVerdicts` judges, of
 *   whichever object is written. A write to that object ends them. So does a
 *   delete, a restore, or any operation but an insert and an update on ANY
 *   object: those reach rows of other objects. What an update carries to another
 *   object (a master's company to its details) is an update of that object, and
 *   is counted as one.
 *
 * ⛔ The two never serve each other: what ends one does not end the other.
 */
export type HeldReadsKind = 'membership' | 'writeVerdict';

/**
 * The objects a person's queues and units are read from, and those whose
 * deletion takes rows of them along. ⛔ A read of an object that is not named
 * here is never held, so a source added later costs a round trip, not a stale
 * answer.
 */
const MEMBERSHIP_READ_FROM: ReadonlySet<string> = new Set([
  'sys_queue', 'sys_queue_member', METADATA_ACTIVATION_TABLE,
  'sys_user_position', 'sys_position', 'sys_member', 'sys_team', 'sys_team_member',
  'sys_business_unit', 'sys_business_unit_member', 'sys_user', 'sys_organization',
]);

/** Every other operation counts as a write, one this list has never heard of included. */
const READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** The writes that store rows of the object they name and of no other. */
const OWN_OBJECT_WRITES: ReadonlySet<string> = new Set(['insert', 'update']);

/** The longest a row is served after its read opened: the bound of the request's grant rows (`request-grant-rows.ts`). */
const MAX_HELD_MS = 30_000;

/** The part of an engine whose reads are held. */
interface ReadingEngine {
  find(object: string, query?: any): Promise<any[]>;
}

/** The engine seams the hold needs, feature-detected: without them nothing is held. */
interface WatchedEngine {
  registerMiddleware?(fn: (ctx: { operation?: unknown; object?: unknown; context?: { transaction?: unknown } | null; options?: { transaction?: unknown } | null }, next: () => Promise<void>) => Promise<void>): void;
  runWhenOpenUnitSettles?(settled: (outcome: unknown) => void, transaction?: unknown): void;
  writeEpoch?: { subscribe?(listener: (epoch: number, reason: unknown) => void): unknown };
  getSchema?(object: string): { name?: unknown } | null | undefined;
}

interface HeldRows {
  readonly rows: readonly Record<string, unknown>[];
  /** {@link Watch.changes} of what ends the rows, when the read opened. */
  readonly changes: number;
  readonly openedAt: number;
}

/** The writes that concern one set of held rows. They are only ever added up, so an equal sum is no write since. */
class Watch {
  changes = 0;
  inFlight = 0;
  /** Nothing is served or held before this instant: a write whose end nobody can tell. */
  unsureUntil = 0;

  quiet(now: number): boolean {
    return this.inFlight === 0 && now >= this.unsureUntil;
  }
}

/**
 * [#46524] The rows one inbound request has read for a gate of this package.
 *
 * What is held is rows, never an answer: which queues or units the rows give,
 * the validity window of a position or of a unit membership, the switched-off
 * names and whether a caller may write a record are judged on every question. A
 * row is served to an identical read (object, filter with its person and
 * organization, COLUMNS, order, bound), of the same {@link HeldReadsKind}, and
 * only while a fresh one would agree:
 *
 * - **in the same inbound request** (`currentInboundRequest`). Outside one,
 *   every read is issued as before, and nothing outlives the request;
 * - **until a write** that can reach the rows ({@link HeldReadsKind}) starts on
 *   the engine, by this request or another. While one is in flight, or in a
 *   unit of work that has not ended, nothing is served and nothing is held,
 *   inside the unit or outside it. Where the end of the unit cannot be told (a
 *   transaction handle this engine did not open), the same holds for
 *   {@link MAX_HELD_MS} after its statement;
 * - **rows read inside a transaction, inside that one only**: its snapshot may
 *   be older than the request's;
 * - **until an epoch bump that is no write**: a peer's hint names no object;
 * - **for {@link MAX_HELD_MS}**, for a write no operation of this engine tells
 *   of. There are two: one another process commits, and a raw command
 *   (`engine.execute`), this request's own included. Such a write is seen by
 *   the next request, or by this one after that time.
 *
 * A read that fails is not held. The watch on writes is in place before the
 * first request: the plugin sets it while it starts ({@link watchHeldReads}).
 * ⛔ A question never sets it: over an engine without one nothing is held, and
 * neither is anything for a request that arrived before it.
 */
class HeldRequestReads {
  private static readonly watched = new WeakMap<object, HeldRequestReads>();

  /** Writes to {@link MEMBERSHIP_READ_FROM}. */
  private readonly membership = new Watch();
  /** Writes that can reach rows of any object. */
  private readonly anywhere = new Watch();
  /** Inserts and updates, by the object they name. */
  private readonly byObject = new Map<string, Watch>();
  /** Epoch bumps that are no write. */
  private bumps = 0;
  private readonly since = performance.now();
  /** By request, then by the engine or the open transaction the rows were read in, then by the read. */
  private readonly held = new WeakMap<InboundRequest, WeakMap<object, Map<string, HeldRows>>>();

  private constructor(private readonly engine: ReadingEngine & WatchedEngine) {}

  static over<E extends ReadingEngine>(engine: E, kind: HeldReadsKind): E {
    const held = this.watched.get(engine);
    const request = currentInboundRequest();
    if (!held || !request || request.arrivedAt < held.since) return engine;
    return new Proxy(engine, {
      get(target, property) {
        if (property === 'find') return (object: string, query?: unknown) => held.find(kind, request, object, query);
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  static watch(engine: ReadingEngine & WatchedEngine): void {
    if (this.watched.has(engine)) return;
    if (typeof engine.registerMiddleware !== 'function' || typeof engine.writeEpoch?.subscribe !== 'function') return;
    const reads = new HeldRequestReads(engine);
    // ⛔ For every object, never with `{ object }`: a registration keyed to an
    // object declares a gate on it (`hasObjectMiddleware`).
    engine.registerMiddleware(async (ctx, next) => {
      const operation = String(ctx?.operation);
      if (READ_OPERATIONS.has(operation)) return next();
      const object = String(ctx?.object);
      const touched = [OWN_OBJECT_WRITES.has(operation) ? reads.writesOf(object) : reads.anywhere];
      if (MEMBERSHIP_READ_FROM.has(object)) touched.push(reads.membership);
      for (const watch of touched) {
        watch.changes += 1;
        watch.inFlight += 1;
      }
      const settled = (outcome?: unknown) => {
        for (const watch of touched) {
          watch.inFlight -= 1;
          if (outcome === 'unknown') watch.unsureUntil = performance.now() + MAX_HELD_MS;
        }
      };
      try {
        await next();
      } finally {
        if (typeof engine.runWhenOpenUnitSettles === 'function') engine.runWhenOpenUnitSettles(settled, ctx.context?.transaction ?? ctx.options?.transaction);
        else settled();
      }
    });
    engine.writeEpoch.subscribe((_epoch, reason) => { if (reason !== 'write') reads.bumps += 1; });
    this.watched.set(engine, reads);
  }

  private writesOf(object: string): Watch {
    let watch = this.byObject.get(object);
    if (!watch) this.byObject.set(object, watch = new Watch());
    return watch;
  }

  /** What ends rows of `object` held as `kind`; `undefined` when they may not be held at all. */
  private endedBy(kind: HeldReadsKind, object: string): readonly Watch[] | undefined {
    if (kind === 'membership') return MEMBERSHIP_READ_FROM.has(object) ? [this.membership] : undefined;
    // Writes are counted by the object's own name, so a read by another spelling is not held.
    return this.engine.getSchema?.(object)?.name === object ? [this.writesOf(object), this.anywhere] : undefined;
  }

  private async find(kind: HeldReadsKind, request: InboundRequest, object: string, query: unknown): Promise<any[]> {
    const transaction = openTransactionOf(this.engine) ?? undefined;
    const holder = transaction ?? this.engine;
    const watches = this.endedBy(kind, object);
    // A handle that cannot be told from another names no transaction.
    const openedAt = performance.now();
    const mayHold = watches !== undefined && watches.every((watch) => watch.quiet(openedAt))
      && (typeof holder === 'object' || typeof holder === 'function');
    if (!mayHold) return this.engine.find(object, query);
    const key = JSON.stringify([kind, object, query]);
    const changes = watches.reduce((sum, watch) => sum + watch.changes, this.bumps);
    let perHolder = this.held.get(request);
    if (!perHolder) this.held.set(request, perHolder = new WeakMap());
    for (const from of new Set<object>([holder, this.engine])) {
      const found = perHolder.get(from)?.get(key);
      if (found && found.changes === changes && openedAt - found.openedAt < MAX_HELD_MS) return found.rows.map((row) => ({ ...row }));
    }
    const rows = await this.engine.find(object, query);
    if (Array.isArray(rows)) {
      let own = perHolder.get(holder);
      if (!own) perHolder.set(holder, own = new Map());
      own.set(key, { rows: rows.map((row) => ({ ...row })), changes, openedAt });
    }
    return rows;
  }
}

/**
 * Watch the writes of `engine`, so that {@link heldReads} may hold rows of it.
 * Called while the plugin starts, before the first request. Again on the same
 * engine, and on one without the seams, it does nothing.
 */
export function watchHeldReads(engine: ReadingEngine): void {
  HeldRequestReads.watch(engine as ReadingEngine & WatchedEngine);
}

/** `engine`, its `find` answered from what this inbound request holds as `kind`; `engine` itself where nothing may be held. */
export function heldReads<E extends ReadingEngine>(engine: E, kind: HeldReadsKind): E {
  return HeldRequestReads.over(engine, kind);
}
