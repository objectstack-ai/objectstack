// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reads Studio's permission-set pages draw from (objectstack#41283), made
 * once for the section and refreshed in place after a write (ui/AGENTS.md #8:
 * refresh data, never remount). Everything is the open package's alone: the
 * Access group shows only the current package (epic ruling, 2026-12-14).
 *
 *  - the package's sets: `GET /meta/permission?package=` (published), with
 *    the package's pending drafts (`GET /meta/_drafts`) laid over them, a
 *    set's draft read for the label of one that was never published. Studio
 *    shows the draft as the version on screen, the way every Studio page does;
 *  - the package's positions, the same way, for 用于本包岗位 and 使用情况;
 *  - capabilities: `GET /meta/capability`, the system functions the platform
 *    and the installed packages declare. A declaration bound to a package
 *    (`_packageId`) is excused by the everyone guard exactly as the server's
 *    `declared-capability-context.ts` excuses it.
 *
 * A failed set read is said with its reason (never an empty list); a failed
 * position or capability read leaves that part empty, and the pages say no
 * more than they read.
 *
 * Read again on the live-metadata pulse, so what is published past this tab
 * (`os push`) shows here, and on an open page through {@link useReadWithList}
 * (objectstack#48074).
 */

import * as React from 'react';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { useObjectTranslation } from '@object-ui/i18n';
import { useMetadataRefreshNonce } from '../useMetadataRefreshNonce.js';
import { stripReadDecorations } from '@objectstack/spec/browser-safe';
import { withDraftedTexts } from './studioAccessTexts.js';
import type { StudioAccessType } from './studioAccessWrites.js';

type Client = ReturnType<typeof useMetadataClient>;

/** One item of the package as the section shows it: its served body, the draft's when one is pending. */
export interface StudioAccessItem {
  name: string;
  body: Record<string, unknown>;
  /** A draft of it is pending at the package. */
  draft: boolean;
  /** It is published at the package (`false`: a draft that was never published). */
  published: boolean;
  /** A draft's name and description as readers will be served them, where its package stores translations (objectstack#47973). */
  text?: { label?: unknown; description?: unknown };
}

/** One capability as `GET /meta/capability` serves it. */
export interface StudioAccessCapability {
  name: string;
  label?: unknown;
  description?: unknown;
  _packageId?: unknown;
  [key: string]: unknown;
}

export interface StudioAccessSetsData {
  loading: boolean;
  /** The set read's failure, said as the server said it; `null` when it answered. */
  error: string | null;
  /** The position read's failure, the same way. */
  positionsError: string | null;
  sets: StudioAccessItem[];
  positions: StudioAccessItem[];
  capabilities: StudioAccessCapability[];
  /** The capability names a package declared (the everyone guard's excusal input). */
  declaredCapabilities: readonly string[];
  refresh: () => Promise<void>;
}

function sentenceOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err ?? '');
}

function nameOf(item: unknown): string {
  const raw = (item as { name?: unknown } | null)?.name;
  return typeof raw === 'string' ? raw : '';
}

function bodyOfDraft(answer: unknown): Record<string, unknown> | null {
  if (!answer || typeof answer !== 'object') return null;
  const inner = (answer as { item?: unknown }).item ?? answer;
  return inner && typeof inner === 'object' ? (stripReadDecorations(inner) as Record<string, unknown>) : null;
}

/**
 * A type's items at `packageId`: the published list with the package's drafts
 * laid over it. A draft whose body cannot be read keeps the published body (or,
 * for one never published, a body of its name alone), still marked a draft.
 * Exported for its pin.
 */
export async function readPackageItems(client: Client, type: string, packageId: string): Promise<StudioAccessItem[]> {
  const [listed, drafts] = await Promise.all([
    client.list<Record<string, unknown>>(type, { packageId }),
    client.listDrafts({ packageId, type }).catch(() => []),
  ]);
  const byName = new Map<string, StudioAccessItem>();
  for (const item of Array.isArray(listed) ? listed : []) {
    const name = nameOf(item);
    if (name) byName.set(name, { name, body: stripReadDecorations(item) as Record<string, unknown>, draft: false, published: true });
  }
  const draftNames = [...new Set((Array.isArray(drafts) ? drafts : []).map(nameOf).filter(Boolean))];
  const bodies = await Promise.all(
    draftNames.map((name) =>
      client.getDraft(type, name, { packageId }).then(bodyOfDraft, () => null),
    ),
  );
  draftNames.forEach((name, i) => {
    const prior = byName.get(name);
    const body = bodies[i] ?? prior?.body ?? { name };
    byName.set(name, { name, body, draft: true, published: !!prior });
  });
  return [...byName.values()];
}

/** The list's word on one item: whether it is a draft, whether it is published, and its text. */
export function useListedKey(listed: StudioAccessItem | null): string {
  return React.useMemo(
    () => (listed ? JSON.stringify([listed.draft, listed.published, listed.body]) : 'none'),
    [listed],
  );
}

/**
 * A page's own read of one listed item follows the list: when the list's word
 * on the item ({@link useListedKey}) is not the one the page last read at, `readAgain`
 * runs. ⛔ Not while the page holds an unsaved edit (objectstack#44285): what a
 * read lands replaces the edit, and the list moves on its own (a publish, or a
 * list that was never answered and is read again after the connection notice's
 * Retry). It runs once the edit is saved or discarded; a save made meanwhile
 * still carries the version the page read.
 *
 * Returns `noteRead`, what the page's read calls when it starts, and `behind`:
 * this render already knows the item is about to be read again. The page takes
 * no edit from that render on, because what the read lands would replace it
 * (objectstack#45925: a click made before the effect below had run was lost).
 */
export function useReadWithList(
  listedKey: string,
  dirty: boolean,
  readAgain: () => void,
): { noteRead: () => void; behind: boolean } {
  const listedKeyRef = React.useRef(listedKey);
  listedKeyRef.current = listedKey;
  const readAtRef = React.useRef(listedKey);
  React.useEffect(() => {
    if (!dirty && readAtRef.current !== listedKey) readAgain();
  }, [dirty, listedKey, readAgain]);
  const noteRead = React.useCallback(() => {
    readAtRef.current = listedKeyRef.current;
  }, []);
  return { noteRead, behind: !dirty && readAtRef.current !== listedKey };
}

export function useStudioAccessSets(packageId: string, refreshKey: unknown = 0): StudioAccessSetsData {
  const client = useMetadataClient();
  const [state, setState] = React.useState<Omit<StudioAccessSetsData, 'refresh' | 'declaredCapabilities'>>({
    loading: true,
    error: null,
    positionsError: null,
    sets: [],
    positions: [],
    capabilities: [],
  });
  const generation = React.useRef(0);
  const { language } = useObjectTranslation();
  const metadataRefresh = useMetadataRefreshNonce();

  const load = React.useCallback(async () => {
    const mine = ++generation.current;
    const read = async (type: StudioAccessType) => {
      const items = await readPackageItems(client, type, packageId);
      // A translation that cannot be read leaves each draft its stored name.
      return withDraftedTexts(client, type, packageId, language, items).catch(() => items);
    };
    const [sets, positions, capabilities] = await Promise.allSettled([
      read('permission'),
      read('position'),
      client.list<StudioAccessCapability>('capability'),
    ]);
    if (mine !== generation.current) return;
    setState({
      loading: false,
      error: sets.status === 'rejected' ? sentenceOf(sets.reason) : null,
      positionsError: positions.status === 'rejected' ? sentenceOf(positions.reason) : null,
      sets: sets.status === 'fulfilled' ? sets.value : [],
      positions: positions.status === 'fulfilled' ? positions.value : [],
      capabilities:
        capabilities.status === 'fulfilled' && Array.isArray(capabilities.value)
          ? capabilities.value.filter((cap) => cap && typeof cap.name === 'string')
          : [],
    });
  }, [client, packageId, language]);

  React.useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load, refreshKey, metadataRefresh]);

  const declaredCapabilities = React.useMemo(
    () =>
      state.capabilities
        .filter((cap) => typeof cap._packageId === 'string' && cap._packageId !== '')
        .map((cap) => cap.name),
    [state.capabilities],
  );

  return { ...state, declaredCapabilities, refresh: load };
}
