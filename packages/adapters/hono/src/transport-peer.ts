// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Context } from 'hono';

/**
 * How the host's runtime reports the connecting peer's address for a request:
 * the value a client cannot choose, which the auth service's client-address
 * rule judges by (`IHttpRequest.remoteAddress` on the self-hosted server).
 *
 * Synchronous. Return the address, or `undefined` / `null` when the runtime
 * reports none for this request. Hono ships one per runtime as `getConnInfo`;
 * the package README maps each runtime to its helper.
 */
export type TransportPeerAddressReader = (c: Context) => string | null | undefined;

/**
 * The host's reader, as `createHonoApp` calls it, or `undefined` when the host
 * supplied none (the adapter then reads the Node socket, as before).
 *
 * The rule: a host on a runtime without a Node socket supplies the transport
 * peer, in code, when it creates the app; stack metadata never names it. What
 * the host supplies is the ONLY source read on every request, so no other
 * value stands in for a peer the runtime did not report.
 *
 * Every answer is guarded the way the default read is: a reader that throws,
 * or answers anything but a non-empty string, yields `undefined`, which the
 * client-address rule reads as "no peer" and never as a value to fabricate.
 *
 * A value that is not a function is refused here, when the app is created, so
 * a misconfigured host never serves with a reader it did not mean.
 */
export function hostTransportPeerReader(
  supplied: unknown,
): ((c: Context) => string | undefined) | undefined {
  if (supplied === undefined) return undefined;
  if (typeof supplied !== 'function') {
    throw new TypeError(
      '@objectstack/hono: createHonoApp option `transportPeerAddress` must be a function ' +
        '(c) => string | undefined that returns the connecting peer\'s address; ' +
        `received ${supplied === null ? 'null' : typeof supplied}. ` +
        'Omit it on Node to read the socket, or pass your runtime\'s getConnInfo-based reader (see the package README).',
    );
  }
  const reader = supplied as TransportPeerAddressReader;
  return (c) => {
    try {
      const address = reader(c);
      return typeof address === 'string' && address.length > 0 ? address : undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * The request a door hands the dispatcher, carrying the peer the app's one
 * reader reported for it.
 *
 * The rule: every door that hands a request to the auth service passes the
 * same peer the `${prefix}/auth/*` mount passes to `handleRequest`. The
 * dispatcher reads a request's peer from `IHttpRequest.remoteAddress` on the
 * request it is given (its `/auth` domain and its identity step both read it
 * there), and a Fetch `Request` carries none of its own, so the peer is set on
 * that request here: own, non-enumerable, read-only.
 *
 * With no peer reported the request carries none — an address already on it,
 * from anywhere but this reader, is removed — so the dispatcher reads "no
 * peer", never a value made up or left behind by something else.
 */
export function carryTransportPeer(request: Request, peer: string | undefined): Request {
  if (peer === undefined) {
    if (Object.prototype.hasOwnProperty.call(request, 'remoteAddress')) {
      Reflect.deleteProperty(request, 'remoteAddress');
    }
    return request;
  }
  Object.defineProperty(request, 'remoteAddress', {
    value: peer,
    enumerable: false,
    writable: false,
    configurable: true,
  });
  return request;
}
