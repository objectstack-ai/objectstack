// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Types for the replayable **migration chain** (ADR-0087 D3).
 *
 * Where the conversion layer (D2) breaks *invisibly* — accepting the old shape
 * at load for one major — the migration chain is the L2 rung: *break
 * executably*. For every retirement family's semantic changes (one D3 entry
 * per family, even when a lossless D2 conversion also exists for it) and for
 * the graduated conversions retired from the load path, the spec ships a
 * **permanent, ordered chain of per-major steps**, back to the
 * chain's support floor (`MIGRATION_SUPPORT_FLOOR`, `registry.ts`). A consumer
 * at or above the floor runs `objectstack migrate meta --from N` and replays
 * every remaining step in one command, however many majors that spans — it
 * never needed to be present, warned, or reading anything while those majors
 * shipped; from the floor forward this is the database-migration model applied
 * to metadata source files, and **timeliness is never load-bearing**. Below
 * the floor the command refuses (`MigrationFloorError`) rather than
 * half-migrating — reaching the floor is the one prerequisite this model does
 * not remove.
 *
 * Two feeders compose each major's step (ADR-0087 D3):
 *  - **graduated conversions** — the D2 entries with `toMajor === N`, retired
 *    from the load path in N+1 and preserved here as that major's *mechanical*
 *    transforms (reusing the very same declarative transform + fixture pair);
 *  - **semantic changes** — one entry per retirement family, even when a
 *    lossless D2 conversion also exists for it (D2 carries the mechanical
 *    data repair only): a structured TODO (surface, reason, acceptance
 *    criteria) so the consumer agent knows exactly what judgment is
 *    delegated to it, rather than silence.
 */

import type { StackDefinitionKey } from '../stack.zod.js';

/**
 * A top-level stack key a {@link SemanticRelevance} question may name: any key
 * `ObjectStackDefinitionSchema` declares, except the five the evaluation reads
 * as CARRIERS of other definitions rather than as a family of its own —
 * `manifest` (always present), `packages` (whose bodies are searched for the
 * named keys), and `plugins` / `devPlugins` / `tiers` (whose entries, or the
 * platform plugins a tier preset loads, can contribute metadata no reader of
 * the stack can see, so their presence makes every answer unknown).
 */
export type SemanticRelevanceKey = Exclude<
  StackDefinitionKey,
  'manifest' | 'packages' | 'plugins' | 'devPlugins' | 'tiers'
>;

/**
 * "Does the stack declare anything under one of these top-level keys?" — the
 * one relevance question protocol 18 ships.
 *
 * Answered over the stack as loaded, map form included: a key whose value is a
 * non-empty array or map is PRESENT, an absent key or an empty array or map is
 * ABSENT, and any other value (a function, a promise, a scalar) is UNKNOWN. The
 * same key inside each `packages[].manifest` body counts too, since an
 * assembled multi-package stack carries its collections there and not at the
 * top level, and so does the same key in the stack's own `manifest`, which
 * declares collections of its own (`manifest.data`, seed datasets).
 */
export interface StackDeclaresRelevance {
  /** The discriminant: a question about which top-level keys the stack declares. */
  readonly kind: 'stack-declares';
  /**
   * Every top-level key under which the entry's surface can be authored in a
   * source written against the step's PREVIOUS major. The surface is absent
   * only when every one of them is: list a second key wherever the governed
   * shape can also be written (a report a page component carries inline, a
   * predicate a sharing rule carries as well as a permission set).
   */
  readonly keys: readonly [SemanticRelevanceKey, ...SemanticRelevanceKey[]];
}

/**
 * A structured, stack-derived relevance question for a {@link SemanticMigration}
 * — the one exit ADR-0087 D3 ("never silence") leaves a notice: an entry
 * leaves `os migrate meta`'s default list only when this question, evaluated
 * over the stack being migrated, PROVES the entry's surface absent. ⛔ Never
 * free text, and never a match against the prose of `surface`.
 *
 * A closed union of named questions rather than a callback: a callback could do
 * arbitrary work and could not be enumerated, reviewed or pinned. A new kind of
 * question is a new member here, evaluated in `chain.ts`.
 *
 * The answer is three-valued, and only one value takes an entry off a
 * printer's default list. `absent` (the stack provably carries no such
 * surface) names the entry in {@link MigrationChainResult.absentTodos} — it
 * stays in `todos` too; `present` and `unknown` (a value the question cannot
 * read, a stack that is not a plain object, or a `plugins` / `devPlugins` /
 * `tiers` entry that can contribute metadata the stack does not show) do not.
 *
 * The proof is about the definitions the stack declares, and two sources of
 * metadata are outside it: what a deployment stores at run time (Studio, the
 * metadata API), and what the app's `onEnable` hook registers through the
 * engine it is handed at start. Neither is read, and `os migrate meta` names
 * both in the line that scopes its count. `onEnable` is no carrier: it is
 * described for action handlers and drivers, and registering metadata there is
 * off-label.
 */
export type SemanticRelevance = StackDeclaresRelevance;

/**
 * One retirement family's D3 entry — owed even when a lossless D2 conversion
 * carries the data repair — surfaced as a structured TODO the consumer agent
 * must resolve by hand (ADR-0087 D3: "never silence").
 */
export interface SemanticMigration {
  /** Stable, kebab-case id. */
  id: string;
  /** Dotted surface the change governs, e.g. `object.titleFormat`. */
  surface: string;
  /** The canonical replacement the author should move to. */
  replacement: string;
  /**
   * Why the consumer still owes a judgment here, even when D2 already
   * repaired the data (the one load-bearing prose field).
   */
  reason: string;
  /** How the consumer proves the hand-migration correct (their own verify loop). */
  acceptanceCriteria: string;
  /**
   * Ids of the D2 conversions whose APPLIED edits this entry judges: the
   * mechanical rewrites the chain replay makes, for which this entry states the
   * judgment the consumer still owes (keep the written value, delete it, or
   * narrow the source instead). Each id names a conversion that this entry's
   * step or an earlier one replays (`MigrationStep.conversionIds`), and
   * `migrations.test.ts` refuses one that does not.
   *
   * The join key is the same name on both sides: an id here is the
   * `conversionId` of every {@link MigrationApplication} that conversion
   * produces, and the chain copies this field onto the entry's
   * {@link MigrationTodo} like every other field. So a printer of a chain
   * result can show the entry beside each applied edit it judges, for review.
   * The link moves nothing out of the chain result: the entry is reported as a
   * TODO of its hop whether or not any edit it names was applied.
   *
   * Omit it when the entry judges no mechanical edit. Add an id only after
   * reading the entry and confirming that it judges that conversion's output;
   * ⛔ never derive one from the entry's prose naming the id, since prose also
   * names incidental analogues.
   */
  conversionIds?: readonly string[];
  /**
   * The structured question that can prove this entry irrelevant to a stack:
   * when the chain evaluates it as `absent` over the stack it migrates, the
   * entry — still reported in `todos` — is also named in
   * {@link MigrationChainResult.absentTodos}, and `os migrate meta` counts it
   * rather than listing it (`--all` lists it). See {@link SemanticRelevance}
   * for the evaluation.
   *
   * When to give it (the rule from protocol 19 on): whenever the entry's
   * surface is metadata authored under top-level stack keys, naming EVERY key
   * it can be written under, nested sites included (an action an object
   * carries inline is under `objects`; a field an extension adds is under
   * `objectExtensions`). A key too many only keeps the notice listed; a key
   * missing proves it absent wrongly. A surface that a stored copy of the same
   * metadata also meets (a refusal at the metadata save door, a change of
   * meaning on a stored row) still takes a question: the proof covers the stack
   * this run loads, never what a deployment stores, and the printer says so.
   *
   * Omit it — the entry is then always listed — when no question over the
   * stack can judge it: the surface is host code (an import, an exported
   * helper, a service interface, a source registered in code), a deployment's
   * own state or doors (installed packages, rows written at run time), or
   * something every stack carries; or the entry's own check runs over the rows
   * a deployment stores. Protocols 17 and 18 used a narrower rule (a surface
   * that lives ONLY under the named keys, with no runtime door), and their
   * entries keep it.
   *
   * Two cases keep an entry listed by construction: an unreadable stack
   * answers `unknown`, and an entry whose `conversionIds` names a conversion
   * that applied an edit in the same run is listed whatever the question
   * answers, since the edit is itself a proof the surface is there. Every entry
   * carrying this field is enumerated by `semantic-relevance.test.ts`, each
   * one from protocol 19 on with no field sits on the reviewed table of
   * `semantic-relevance-coverage-38929.test.ts`, and the sites the keys rely on
   * are pinned there by behaviour, so adding or changing one is a reviewed
   * edit.
   */
  relevantWhen?: SemanticRelevance;
}

/**
 * One major's step in the chain: the mechanical transforms (graduated D2
 * conversions, referenced by id) plus any semantic TODOs, with a single prose
 * `rationale`.
 */
export interface MigrationStep {
  /** The protocol major this step migrates *into* (N; migrates N−1 sources to N). */
  toMajor: number;
  /** One-paragraph human rationale — the one place prose is load-bearing (D3). */
  rationale: string;
  /**
   * Ids of the D2 conversions that graduated into this step. Their declarative
   * transforms are replayed against the consumer's source (not just at load).
   */
  conversionIds: readonly string[];
  /**
   * One entry per retirement family authored for this major, as structured
   * TODOs — owed even when a lossless D2 conversion also exists for it.
   */
  semantic: readonly SemanticMigration[];
}

/** A single mechanical rewrite the chain applied to a source, for the review diff. */
export interface MigrationApplication {
  /** The major whose step produced this rewrite. */
  toMajor: number;
  /** The graduated conversion id that performed it. */
  conversionId: string;
  surface: string;
  from: string;
  to: string;
  /** Where in the stack it applied, e.g. `flows[0].nodes[2].type`. */
  path: string;
}

/** A semantic TODO emitted for a hop, carrying the major it belongs to. */
export interface MigrationTodo extends SemanticMigration {
  toMajor: number;
}

/** The result of replaying one hop (one major) — enables `--step` per-hop verify. */
export interface MigrationHopResult {
  toMajor: number;
  rationale: string;
  stack: Record<string, unknown>;
  applied: MigrationApplication[];
  /** Every semantic TODO of this hop, whatever the stack holds. */
  todos: MigrationTodo[];
  /**
   * The subset of this hop's `todos` — the same objects, in the same order —
   * whose surface the stack provably lacks (see
   * {@link MigrationChainResult.absentTodos}).
   */
  absentTodos: MigrationTodo[];
}

/**
 * A from-version that names a minor, `N.m` (or `N.m.p`): the release the
 * source was last migrated to, or the app is on. (`os migrate meta --from`
 * takes a bare major only, until the CLI half of this change lands.)
 *
 * A bare major (`--from N`, a plain `number` to the chain) means the line's
 * latest minor: step N is not replayed at all and the chain starts at N+1. A
 * from-version also replays step N, filtered to what an app on `N.m.p` could
 * still owe (`composeMigrationChain`): the semantic entries first shipped after
 * it (`SEMANTIC_FIRST_SHIPPED` in `registry.ts`, read off the published
 * tarballs), and the retired conversions whose `retiredAfter` is at or above it
 * (the release it was on still accepted their old shape). `patch` absent reads
 * as `0`, so `N.m` replays everything first shipped after `N.m.0`.
 */
export interface MigrationFromVersion {
  /** The protocol major — the same number a bare `--from N` names. */
  readonly major: number;
  /** The minor release of that major. */
  readonly minor: number;
  /** The patch release; absent reads as `0`. */
  readonly patch?: number;
}

/**
 * How much of the from-major's step a from-version replays: the semantic
 * entries and the conversions a bare `--from N` leaves out. With `{ major: N,
 * minor: 0 }` it is what a bare `--from N` may have missed — the count a
 * bare-major hint can name.
 */
export interface MinorReplayCount {
  /** Semantic entries of step N first shipped after the from-version. */
  readonly semantic: number;
  /**
   * Conversions of step N kept by the same rule the chain filters by: those
   * whose `retiredAfter` is at or above the from-version, and also those with
   * no `retiredAfter` (still live on the load path) or that this build does not
   * know — replaying a rewrite with nothing to rewrite emits nothing.
   */
  readonly conversions: number;
}

/** The full result of composing + applying a chain from `fromMajor` to `toMajor`. */
export interface MigrationChainResult {
  fromMajor: number;
  /**
   * The from-version, normalised (`patch` filled in), when the chain was given
   * one rather than a bare major. Absent for a bare major, whose result is
   * unchanged by the minor-aware chain.
   */
  fromVersion?: Required<MigrationFromVersion>;
  toMajor: number;
  /** The migrated stack (mechanical transforms applied; semantic TODOs left for the agent). */
  stack: Record<string, unknown>;
  /** Every mechanical rewrite across all hops, in application order. */
  applied: MigrationApplication[];
  /**
   * Every semantic TODO across all hops — the judgment delegated to the
   * consumer: every entry of every hop crossed, in chain order, whatever the
   * stack holds. {@link absentTodos} never removes anything from it.
   */
  todos: MigrationTodo[];
  /**
   * The subset of {@link todos} — the same objects, in the same order — whose
   * {@link SemanticMigration.relevantWhen} question PROVED their surface absent
   * from the stack: absent from the stack the chain was handed and from every
   * hop's checkpoint after it. A printer may leave these off its default list
   * only because they are named here (ADR-0087 D3, "never silence"): it counts
   * them, and lists them on request. Empty when no entry carries a question
   * the stack answers `absent`.
   */
  absentTodos: MigrationTodo[];
  /**
   * Why a relevance question stayed open: the entries of {@link todos} whose
   * {@link SemanticMigration.relevantWhen} question answered `unknown` over
   * the stack and its checkpoints, and what the evaluation could not read.
   * Each such entry stays listed (it is never in {@link absentTodos}); this
   * field only says why, so a printer can tell the author why a notice it
   * could not prove irrelevant is still on the list.
   *
   * `unread` names each thing the evaluation could not read, as a stack path:
   * `plugins`, `devPlugins` or `tiers` while one lists an entry (a plugin, or
   * the platform plugins a tier preset loads, can register metadata at boot
   * that the stack does not show), a key whose value is not a list or a map
   * (`agents`, `manifest.data`), a manifest or a package body that cannot be
   * read (`manifest`, `packages`, `packages[1]`, `packages[1].manifest.agents`),
   * `(stack)` when the stack itself is not a plain object or a read of it
   * threw, or a question of a kind this build cannot answer.
   *
   * Absent when no question answered `unknown`. An entry that judges a
   * conversion which applied an edit in this run is listed for that reason and
   * is not named here.
   */
  unanswered?: {
    /** The entries, a subset of {@link todos}: the same objects, in chain order. */
    todos: MigrationTodo[];
    /** What could not be read, each named once, in the order first met. */
    unread: string[];
  };
  /** Per-hop checkpoints, in order (for `--step` bisection). */
  hops: MigrationHopResult[];
}
