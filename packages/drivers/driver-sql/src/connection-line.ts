// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45653] The line for a connection, served by the arrival of the request.
 *
 * Every statement outside a transaction asks the pool for a connection of its
 * own, and the pool serves its waiting turns in the order they asked. So a
 * request that makes ten reads one after another went to the end of the line ten
 * times, behind every request that came after it. With 110 people at work a
 * button waited 16 s that way, nine tenths of it here.
 *
 * Now a request that is under way goes before one that came later: a waiting
 * turn stands in the line by the time its request arrived. Every request waits
 * once, near its start.
 *
 * ## The bound: {@link PLACE_KEPT_MS} of connection time
 *
 * A request that runs for minutes would go first for all of them. Measured
 * beside two imports, the other calls then took 18.7 s and not 7.4 s. So a
 * request keeps its place until the connections it was lent add up to the bound,
 * and from then on each of its turns counts from the moment it asks. The time is
 * what is counted, not the turns: an import of 5,000 rows takes 31 turns, no
 * more than a long button, and holds a connection for two minutes.
 *
 * ## Work without a request
 *
 * A job, the outbox, the start of the server, and what a request leaves behind
 * after its answer count each turn from the moment they ask. Nobody starves: the
 * place of a waiting turn never moves back, and only a request that arrived
 * before that moment can still go ahead of it.
 *
 * ## What stays the pool's
 *
 * Opening, checking, timing out, cancelling and closing. Only the place of a
 * waiting turn in the pool's own list changes, so a turn that times out or is
 * cancelled leaves the list as before, and the pool's counts stay right. That
 * list, tarn's `pendingAcquires`, is a protected member: a pool without it (a
 * native pool the host hands to knex) keeps its own order, and
 * `connection-line.test.ts` fails if an upgrade of tarn takes it away. A pool of
 * one connection keeps its order too.
 */

import { currentInboundRequest, type InboundRequest } from '@objectstack/core';

/**
 * How long a request may have held connections, in all, and still keep the place
 * of its arrival. A button of the measured load held them for 0.7 s in the
 * median and 2.3 s at most.
 */
export const PLACE_KEPT_MS = 5_000;

/** A turn as tarn makes it: `promise` answers the connection. */
interface Turn {
  readonly promise: Promise<unknown>;
}

/** The members of a tarn pool this reads. */
interface Pool {
  readonly max: number;
  readonly pendingAcquires: Turn[];
  acquire(): Turn;
  release(connection: unknown): boolean;
}

const isTarnPool = (pool: unknown): pool is Pool =>
  Array.isArray((pool as Partial<Pool> | undefined)?.pendingAcquires);

/** Pools served by arrival already: a host may hand one pool to two drivers. */
const served = new WeakSet<object>();

/** Serve `pool`'s waiting turns by the arrival of the request that asked. */
export function serveByArrival(pool: unknown): void {
  if (!isTarnPool(pool) || pool.max <= 1 || served.has(pool)) return;
  served.add(pool);

  const places = new WeakMap<Turn, number>();
  /** The connection time each request has had from this pool, in ms. */
  const had = new WeakMap<InboundRequest, number>();
  const lent = new WeakMap<object, { to: InboundRequest; at: number }>();
  const acquire = pool.acquire.bind(pool);
  const release = pool.release.bind(pool);

  pool.acquire = () => {
    const request = currentInboundRequest();
    const turn = acquire();
    places.set(turn, request && (had.get(request) ?? 0) < PLACE_KEPT_MS ? request.arrivedAt : performance.now());
    takePlace(pool.pendingAcquires, turn, places);
    if (request) {
      turn.promise.then(
        (connection) => lent.set(connection as object, { to: request, at: performance.now() }),
        () => {}, // the caller has the rejection
      );
    }
    return turn;
  };

  pool.release = (connection) => {
    const loan = lent.get(connection as object);
    if (loan) {
      lent.delete(connection as object);
      had.set(loan.to, (had.get(loan.to) ?? 0) + performance.now() - loan.at);
    }
    return release(connection);
  };
}

/** Move `turn`, which has just joined the end of `line` if it has to wait, before the turns of later places. */
function takePlace(line: Turn[], turn: Turn, places: WeakMap<Turn, number>): void {
  const end = line.length - 1;
  if (line[end] !== turn) return;
  const place = places.get(turn)!;
  let at = end;
  while (at > 0 && (places.get(line[at - 1]!) ?? 0) > place) at--;
  if (at === end) return;
  line.pop();
  line.splice(at, 0, turn);
}
