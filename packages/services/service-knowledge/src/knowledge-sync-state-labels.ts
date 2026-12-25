// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The label each sync-state row this node has written names its source by
 * (objectstack#45396): what tells `KnowledgeService.recordSources` that a row
 * is up to date.
 *
 * One {@link KnowledgeSyncStateLabels} per service, kept beside it, not on it
 * ({@link syncStateLabelsOf}: `KnowledgeService` is a facade that does not
 * grow).
 */

import { chainAfter } from './knowledge-service-top-level.js';
import type { KnowledgeServiceHost } from './knowledge-service-host.js';

/** The labels one service has written, and the order it writes them in, by index key. */
export class KnowledgeSyncStateLabels {
  private readonly written = new Map<string, string>();
  private readonly tails = new Map<string, Promise<void>>();

  /** The label this node last wrote on the row of `key`; `undefined` when it wrote none. */
  writtenFor(key: string): string | undefined {
    return this.written.get(key);
  }

  /** The row of `key` names its source by `label` now. */
  wrote(key: string, label: string): void {
    this.written.set(key, label);
  }

  /** Forget the row of `key`: its source was removed. */
  forget(key: string): void {
    this.written.delete(key);
  }

  /**
   * Run a write that names the row of `key` after every earlier one has
   * settled. A write that reads its source's label inside `write` then never
   * puts an older label back, however late the database answers.
   */
  inTurn(key: string, write: () => Promise<void>): Promise<void> {
    return chainAfter(this.tails, key, write);
  }
}

/** Each service's labels, by the one host its facets are handed as `this` (`knowledge-service-host.ts`). */
const labels = new WeakMap<object, KnowledgeSyncStateLabels>();

/** The labels of the service whose host is `host`: made on first use, kept for the service's life. */
export function syncStateLabelsOf(host: Partial<KnowledgeServiceHost>): KnowledgeSyncStateLabels {
  let kept = labels.get(host);
  if (kept === undefined) {
    kept = new KnowledgeSyncStateLabels();
    labels.set(host, kept);
  }
  return kept;
}
