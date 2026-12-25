// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The retrieval modes a knowledge source's store runs, for the Studio form's
 * `source.retrieval.mode` picker (objectstack#38692 phase 1a).
 *
 * The knowledge service answers them on its `index_status` settings action
 * (`POST /api/settings/knowledge/index_status`): each mounted store's modes and
 * default (`details.adapters`), and the store a source that names none binds
 * to (`details.defaultAdapter`). The source on screen binds to the store its
 * `adapter` names, else that one. A store that reports no modes (memory) takes
 * only a source that leaves the mode out; the picker says so rather than
 * offering a mode its save would refuse.
 *
 * The action is gated on the settings namespace's write permission, so an
 * author who is not a platform administrator is refused the read: the picker
 * then offers the three modes and the save judges the choice, as before this
 * reader existed.
 */

import { bearerAuthHeaders } from '../../utils/authToken.js';
import { consoleApiFetch } from './metadataClientFactory.js';

/** The three modes the spec names (`KNOWLEDGE_RETRIEVAL_MODES`), in the form's order. */
export const RETRIEVAL_MODES = ['vector', 'keyword', 'hybrid'] as const;
export type RetrievalMode = (typeof RETRIEVAL_MODES)[number];

/** The store a source binds to, and the modes it reports. */
export interface KnowledgeStoreRetrieval {
  /** The store's adapter id; absent when the source names none and none is placed. */
  adapter?: string;
  /** Whether the service lists the store as mounted. */
  mounted: boolean;
  /** The modes it runs; absent: it reports none ("驱动未声明"). */
  modes?: RetrievalMode[];
  /** Its default mode; absent with `modes`. */
  default?: RetrievalMode;
}

interface IndexStatusDetails {
  adapters?: Array<{ id?: unknown; retrieval?: { modes?: unknown; default?: unknown } }>;
  defaultAdapter?: unknown;
}

const isMode = (m: unknown): m is RetrievalMode => typeof m === 'string' && (RETRIEVAL_MODES as readonly string[]).includes(m);

/**
 * The store `adapter` (else the deployment's) and its modes, read from an
 * `index_status` answer body (`{ success, data: { details } }`, or the bare
 * result). A body that is not that shape throws, so the caller reads a failed
 * load, never an empty one.
 */
export function storeRetrievalOf(body: unknown, adapter: string | undefined): KnowledgeStoreRetrieval {
  const result =
    body && typeof body === 'object' && (body as { success?: unknown }).success === true
      ? (body as { data?: unknown }).data
      : body;
  const details = (result as { details?: IndexStatusDetails } | null | undefined)?.details;
  if (!details || !Array.isArray(details.adapters)) {
    throw new Error('the knowledge service answered no list of stores');
  }
  const bound = adapter ?? (typeof details.defaultAdapter === 'string' ? details.defaultAdapter : undefined);
  if (bound === undefined) return { mounted: false };
  const row = details.adapters.find((a) => a?.id === bound);
  if (!row) return { adapter: bound, mounted: false };
  const report = row.retrieval;
  const modes = Array.isArray(report?.modes) ? report.modes.filter(isMode) : undefined;
  if (!modes || modes.length === 0 || !isMode(report?.default)) return { adapter: bound, mounted: true };
  return { adapter: bound, mounted: true, modes, default: report.default };
}

const serverUrl = (): string => (import.meta.env?.VITE_SERVER_URL || '').replace(/\/$/, '');

/**
 * Read the store `adapter` (else the deployment's) binds to, and its modes. The
 * door is a `POST` and may write: the first touch of a store creates its empty
 * tables. So it is not on the adapter's list of reads and is sent once, a
 * starting system included (objectstack#44574).
 */
export async function fetchStoreRetrieval(adapter: string | undefined): Promise<KnowledgeStoreRetrieval> {
  const res = await consoleApiFetch()(`${serverUrl()}/api/settings/knowledge/index_status`, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bearerAuthHeaders() },
    body: '{}',
  });
  if (!res.ok) throw new Error(`index_status answered ${res.status}`);
  return storeRetrievalOf(await res.json(), adapter);
}
