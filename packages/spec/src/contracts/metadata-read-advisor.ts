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
 *    on two reads. The served by-name read (`getMetaItem`, the served face;
 *    over REST `GET /meta/:type/:name` and its draft read `?state=draft`,
 *    judged on the draft body), whoever calls it: the in-process readers of
 *    that face ask it too (the MCP `get_metadata_item` tool, a seed
 *    publish's object lookups, the publish-time build probes). And the
 *    layered read (`/meta/:type/:name/layers`), judged on `effective`. The
 *    list read and the execution face never ask it.
 *  - It is handed an isolated, frozen copy of the body: nothing it does
 *    changes what the read serves.
 *  - It is looked up in the services registry on every such read, never cached
 *    at boot, so an advisor registered after the protocol started is asked.
 *  - The read's user-text locales, where the read has them: the request's
 *    locale then the workspace default. Over REST and the runtime dispatcher
 *    the by-name read (active and draft alike) and the layered read hand
 *    them; an in-process reader that states none (a seed publish's lookups,
 *    the build probes) hands none, and the advisor answers that read in its
 *    own default language.
 *
 * **What the advisor owes the reads.**
 *
 *  - Warnings only. An advisory never changes `valid` or `errors`, and no
 *    save, publish or MCP draft-door verdict reads it: it is never a gate. A
 *    write door whose own reads ask it (a seed publish) answers exactly what
 *    it answers without an advisor.
 *  - A short answer. A throw (a `types` getter's included), a rejection, a
 *    malformed answer, or no answer within the read's bound (about 1.5 s)
 *    serves the read as it was; the read logs it once per type and does not
 *    ask that advisor about that type again for a cool-down (about 30 s), so
 *    a failing advisor costs at most one bound per type per cool-down.
 *  - Item-relative paths, as the read's other warnings carry them
 *    (`tools.2`, never `skills[0].tools.2`). An entry whose path and message a
 *    served warning already carries is not repeated.
 *
 * `code` is the advisory's rule id, so a consumer can key the warning by rule
 * rather than by sentence. The served warning carries it as
 * `_diagnostics.warnings[].code` (`MetadataValidationResultSchema`); an
 * advisory without one is served without one. It is a free string, as
 * `errors[].code` is: the rules are the host's, and no framework vocabulary
 * names them.
 *
 * An advisory whose path and message a served warning already carries is not
 * repeated, whatever its `code`: the first entry for a path and message is
 * served as it is (a protocol warning before any advisory, then the
 * advisories in the order the advisor answered), and a later entry's `code`
 * is not added to it or swapped in.
 */

/** The services-registry key an {@link IMetadataReadAdvisor} is registered under. */
export const METADATA_READ_ADVISOR_SERVICE = 'metadata-read-advisor';

/** One advisory: a warning on the item the read serves. */
export interface MetadataReadAdvisory {
  /** Item-relative path of the element the advisory names (`tools.2`). */
  path: string;
  /**
   * The sentence the author is shown, in the language of
   * {@link MetadataReadAdvisorInput.userTextLocales} when the read hands them,
   * else in the advisor's default language.
   */
  message: string;
  /**
   * The advisory's rule id (a free string the host names), served as the
   * warning's `code`. Omitted, the served warning carries none.
   */
  code?: string;
}

/** What a served read hands {@link IMetadataReadAdvisor.advise}. */
export interface MetadataReadAdvisorInput {
  /** The singular metadata type. */
  type: string;
  /** The item's name. */
  name: string;
  /** The body the read judges, its read decorations (`_diagnostics`, `_draft`, …) removed; an isolated, frozen copy. */
  body: Record<string, unknown>;
  /** The package the served item belongs to; `null` for an item bound to none. */
  packageId: string | null;
  /**
   * The read's user-text locales, most preferred first: the request's
   * locale, then the workspace default. Handed by the REST and dispatcher
   * by-name reads (active and draft) and layered reads; absent when the
   * reader states none (an in-process reader such as a seed publish).
   */
  userTextLocales?: readonly string[];
}

/** A host's advisor on the served metadata reads of the types it lists. */
export interface IMetadataReadAdvisor {
  /** The singular metadata types it advises on; the reads ask only for these. */
  readonly types: readonly string[];
  /** The advisories for one served item: an empty list when there are none. */
  advise(input: MetadataReadAdvisorInput): Promise<readonly MetadataReadAdvisory[]>;
}
