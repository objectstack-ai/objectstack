// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43258 — a deleted live item is announced, whichever page deleted
 * it.
 *
 * Studio's surface stays mounted across a package's pages, so what it shows of
 * the package (the menu's counts, the customization marks, the package's app)
 * is read again only on the metadata-refresh pulse (`emitMetadataRefresh`).
 * Most deletes send it themselves; the generic item page's Delete and Reset
 * sent none, and the surface used to hide that by being built again. Sent here,
 * from the one client every console write goes through, no page can forget it.
 *
 * One pulse per delete: it waits until the caller has finished with the answer,
 * and is not sent when the caller announced the delete itself.
 *
 * A discarded draft is not a live delete. Its callers announce it, and one that
 * takes back the draft of a refused create changed nothing.
 */

import type { MetadataClient } from '@object-ui/data-objectstack';
import { emitMetadataRefresh, subscribeMetadataRefresh } from '../../assistant/assistantBus.js';

function announceUnlessAnnounced(): void {
  let announced = false;
  const stop = subscribeMetadataRefresh(() => {
    announced = true;
  });
  setTimeout(() => {
    stop();
    if (!announced) emitMetadataRefresh();
  }, 0);
}

/**
 * Make `client` announce every live delete that lands. The delete's answer or
 * error is passed through untouched. As with `installViewListDrop`, the client
 * must be one the caller built and never shares.
 */
export function installLiveDeletePulse(client: MetadataClient): MetadataClient {
  const reset = client.reset.bind(client) as (...args: Parameters<MetadataClient['reset']>) => Promise<unknown>;
  client.reset = (async (...args: Parameters<MetadataClient['reset']>) => {
    const answer = await reset(...args);
    if (args[2]?.state !== 'draft') announceUnlessAnnounced();
    return answer;
  }) as MetadataClient['reset'];
  return client;
}
