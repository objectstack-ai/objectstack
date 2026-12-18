// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * IMetadataReadAdvisor — a host's advisories on a served metadata read.
 *
 * `_diagnostics` is otherwise produced only inside
 * `@objectstack/metadata-protocol` (the schema verdict, the view and form lint
 * warnings, a draft's publish verdict). Some rules live in the host and in no
 * framework package: which of a skill's declared tools the host's tool rule
 * drops is one. A host that wants the author to see such a finding where the
 * editor already draws every served warning registers an advisor under
 * {@link METADATA_READ_ADVISOR_SERVICE}; the served reads fold its answer into
 * `_diagnostics.warnings`.
 *
 * Not a `CoreServiceName` member: a server with no host composes no occupant,
 * and the reads then serve exactly what they served before.
 *
 * **What the reads promise the advisor.**
 *
 *  - It is asked only for a type it lists in {@link IMetadataReadAdvisor.types},
 *    on the served by-name read (`GET /meta/:type/:name`), its draft read
 *    (`?state=draft`, judged on the draft body) and the layered read
 *    (`/meta/:type/:name/layers`, judged on `effective`). The list read, the
 *    execution face and every write door never ask it.
 *  - It is looked up in the services registry on every such read, never cached
 *    at boot, so an advisor registered after the protocol started is asked.
 *
 * **What the advisor owes the reads.**
 *
 *  - Warnings only. An advisory never changes `valid` or `errors`, and no
 *    save, publish or MCP draft-door verdict reads it: it is never a gate.
 *  - A short answer. A throw, a rejection, or no answer within the read's
 *    bound (about 1.5 s) serves the read as it was, and the read logs it once
 *    per type.
 *  - Item-relative paths, as the read's other warnings carry them
 *    (`tools.2`, never `skills[0].tools.2`). An entry whose path and message a
 *    served warning already carries is not repeated.
 *
 * `code` is the advisory's rule id. The served warning carries it once
 * `_diagnostics.warnings[]` admits a `code`; until then the read serves the
 * entry's `path` and `message` only.
 */

/** The services-registry key an {@link IMetadataReadAdvisor} is registered under. */
export const METADATA_READ_ADVISOR_SERVICE = 'metadata-read-advisor';

/** One advisory: a warning on the item the read serves. */
export interface MetadataReadAdvisory {
  /** Item-relative path of the element the advisory names (`tools.2`). */
  path: string;
  /** The sentence the author is shown, in the read's language when it has one. */
  message: string;
  /** The advisory's rule id. */
  code?: string;
}

/** What a served read hands {@link IMetadataReadAdvisor.advise}. */
export interface MetadataReadAdvisorInput {
  /** The singular metadata type. */
  type: string;
  /** The item's name. */
  name: string;
  /** The body the read judges, its read decorations (`_diagnostics`, `_draft`, …) removed. */
  body: Record<string, unknown>;
  /** The package the served item belongs to; `null` for an item bound to none. */
  packageId: string | null;
  /** The read's user-text locales, when the request carried them. */
  userTextLocales?: readonly (string | undefined)[];
}

/** A host's advisor on the served metadata reads of the types it lists. */
export interface IMetadataReadAdvisor {
  /** The singular metadata types it advises on; the reads ask only for these. */
  readonly types: readonly string[];
  /** The advisories for one served item: an empty list when there are none. */
  advise(input: MetadataReadAdvisorInput): Promise<readonly MetadataReadAdvisory[]>;
}
