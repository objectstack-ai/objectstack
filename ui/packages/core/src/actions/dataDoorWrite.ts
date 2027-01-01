/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ActionDef } from './ActionRunner.js';

/** The data door's path, in a named environment or not, and what follows it. */
const DATA_DOOR = /^\/api\/v1\/(?:environments\/[^/]+\/)?data\/([^?#]+)/;

/** A target's own address, at its head: a token the runner fills with one. */
const ADDRESS_TOKEN = /^\$\{ctx\.(?:apiBase|origin)\}(?=\/)/;

/**
 * Whether an `api` action creates, updates or clones ONE record through the
 * data door (objectstack#47745): `POST …/data/:object`,
 * `PATCH …/data/:object/:id` or `POST …/data/:object/:id/clone`. Those answers
 * declare the write's `warnings`, and the first two its `notice`. Every other
 * route, the door's own many-record routes included, answers a shape of its
 * own, so a `warnings` key there is not read as the write's.
 *
 * Read on the target as authored: a `${…}` or `{field}` value is encoded, so
 * it never adds a segment. `addresses` are this server's and this console's
 * own; a target at any other address is another server's.
 */
export function isDataDoorRecordWrite(action: ActionDef, addresses: readonly unknown[]): boolean {
  if (action.type !== 'api') return false;
  // The endpoint `ActionRunner.executeAPI` calls, and its method.
  const endpoint = action.api || action.endpoint || action.target;
  const url = typeof endpoint === 'string' ? endpoint : endpoint?.url;
  if (typeof url !== 'string') return false;
  const method = ((typeof endpoint === 'object' && endpoint.method) || action.method || 'POST').toUpperCase();

  const own = addresses
    .map((address) => (typeof address === 'string' ? address.replace(/\/+$/, '') : ''))
    .find((address) => address !== '' && url.startsWith(`${address}/`));
  const path = own !== undefined ? url.slice(own.length) : url.replace(ADDRESS_TOKEN, '');

  const segments = DATA_DOOR.exec(path)?.[1].split('/');
  if (!segments || segments.includes('')) return false;
  if (method === 'PATCH') return segments.length === 2;
  return method === 'POST'
    && (segments.length === 1 || (segments.length === 3 && segments[2] === 'clone'));
}
