// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42430] The in-process better-auth api with its `getSession` run as a
 * "who is calling" read (`session-read-cache.ts`'s cacheable scope).
 *
 * Only `getSession` changes, and only how its session read may be answered:
 * every other member is the vendor's own, read through to the api object, and
 * a `getSession` asking `query.disableCookieCache: true` runs in a FRESH
 * scope, so it reads the table even when called from inside a cacheable read.
 * One wrapper per api object, so a reader that keys anything by the api
 * object it was handed (`request-session-read.ts` does) sees one identity.
 */

import { asksFreshSessionRead, runCacheableSessionRead, runFreshSessionRead } from './session-read-cache.js';

const wrapped = new WeakMap<object, object>();

const wrappedGetSession = new WeakMap<object, (input: unknown) => unknown>();

export function cacheableSessionReadApi<A extends object>(api: A): A {
  const existing = wrapped.get(api);
  if (existing) return existing as A;
  const proxy = new Proxy(api, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (property !== 'getSession' || typeof value !== 'function') return value;
      let getSession = wrappedGetSession.get(value);
      if (!getSession) {
        const read = value as (input: unknown) => unknown;
        getSession = (input: unknown) =>
          asksFreshSessionRead(input)
            ? runFreshSessionRead(() => read.call(target, input))
            : runCacheableSessionRead(() => read.call(target, input));
        wrappedGetSession.set(value, getSession);
      }
      return getSession;
    },
  });
  wrapped.set(api, proxy);
  return proxy;
}
