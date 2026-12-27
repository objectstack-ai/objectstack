// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The per-package customization read the Studio landing draws on each
 * read-only base's card (ADR-0146 D3: one line per package, "n customized,
 * m switched off").
 *
 * The numbers are the server's: `GET /api/v1/packages/:id/customizations`
 * (ADR-0146 D8 item 4) answers, for one installed base, the items its paired
 * `<base>.custom` package overrides, the members that pair adds to the base's
 * objects and the base's items switched off in this deployment, each with its
 * count. This reader computes no count of its own: "customized" is the served
 * `counts.overrides` plus the served `counts.extensions`, the two kinds of
 * change the pair carries, and "switched off" is the served
 * `counts.switchedOff`.
 *
 * The answer is judged by the route's own declaration,
 * `GetPackageCustomizationsResponseSchema` (strict at every level): an answer
 * it refuses is a failed read, never a count read out of an off-contract body.
 * A failure carries the server's sentence by the rule every package reader in
 * this folder uses (`readEnvelopeFailureText`), else `HTTP <status>`.
 *
 * ⛔ A pair id is never sent: the route refuses one by its shape
 * (`400 VALIDATION_ERROR` naming its base), so this reader refuses it first,
 * without a request.
 */

import type { GetPackageCustomizationsResponseParsed } from '@objectstack/spec/api';
import { isCustomizationPackage } from '@objectstack/spec/browser-safe';
import { readEnvelopeFailureText } from '../../utils/apiErrorEnvelope.js';
import { consoleApiFetch } from '../metadata-admin/metadataClientFactory.js';

/**
 * The console's one authenticated fetch: the stored bearer token beside the
 * session cookie. The read waits there for a system that is still starting, as
 * every metadata read does (objectstack#44401).
 */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return consoleApiFetch()(input, init);
}

/** What the landing draws for one base: two served numbers, and which switched-off items are actions. */
export interface PackageCustomizationCounts {
  /** Served overrides plus served extensions of the base's pair. */
  customized: number;
  /** Served switched-off items of the base. */
  switchedOff: number;
  /**
   * objectstack#34724 — the names of the switched-off items that are
   * actions, in the served order: the landing's "switched off" link leads to
   * them, since an action's switch is on the action in Studio. Absent reads
   * as none.
   */
  switchedOffActions?: readonly string[];
}

/** The route of the read, for one base package id. */
export const packageCustomizationsUrl = (baseId: string) =>
  `/api/v1/packages/${encodeURIComponent(baseId)}/customizations`;

/** One installed base's customization read, as the route served it. */
export type PackageCustomizations = GetPackageCustomizationsResponseParsed;

/**
 * Read one installed base's customizations: the served overrides, extensions,
 * switched-off items and their counts (the All metadata area's marks and
 * counts, objectstack ADR-0146 D3).
 *
 * Rejects with the server's sentence on a failed read, and with a sentence of
 * its own on an answer the route's declaration refuses; resolves only with
 * the answer the server served, parsed by that declaration.
 */
export async function fetchPackageCustomizations(baseId: string): Promise<PackageCustomizations> {
  if (isCustomizationPackage(baseId)) {
    throw new Error(`Package '${baseId}' is a customization package: customizations are read for its base.`);
  }
  const res = await authFetch(packageCustomizationsUrl(baseId), {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    throw new Error(readEnvelopeFailureText(payload) ?? `HTTP ${res.status}`);
  }
  // The dispatcher envelope `{ success, data }`; the declaration is the `data`.
  // #40029: the answer's schema loads with the answer, never on the first load.
  const { GetPackageCustomizationsResponseSchema } = await import('../../specApiSchemas.js');
  const parsed = GetPackageCustomizationsResponseSchema.safeParse(payload?.data);
  if (!parsed.success) {
    throw new Error(`The customization read for '${baseId}' answered a body its declaration refuses.`);
  }
  return parsed.data;
}

/**
 * Read one installed base's customization counts.
 *
 * Rejects as {@link fetchPackageCustomizations} does; resolves only with
 * counts the server served.
 */
export async function fetchPackageCustomizationCounts(baseId: string): Promise<PackageCustomizationCounts> {
  return customizationCountsOf(await fetchPackageCustomizations(baseId));
}

/**
 * What a card draws, off one served answer: "customized" is the served
 * overrides plus the served extensions, "switched off" the served
 * switched-off count, and (objectstack#34724) the switched-off items that are
 * actions, by name, which the "switched off" link leads to. Pure, so a reader
 * that holds the whole answer (the landing, which also lists its rows,
 * objectstack#34714) draws the same numbers without a second request.
 */
export function customizationCountsOf({
  counts,
  switchedOff,
}: Pick<PackageCustomizations, 'counts' | 'switchedOff'>): PackageCustomizationCounts {
  return {
    customized: counts.overrides + counts.extensions,
    switchedOff: counts.switchedOff,
    switchedOffActions: switchedOff.filter((item) => item.type === 'action').map((item) => item.name),
  };
}
