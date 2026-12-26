// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0130 D4 + D5 — reading a release artifact's package list, and ordering it.
 *
 * A release artifact MAY carry N package manifests (ADR-0130 D1: everything
 * inside one artifact is delivered atomically by one publisher, and that joint
 * delivery IS the co-ownership declaration). This module is the ONE place that
 * turns an artifact — either shape — into the ordered list of manifests the
 * load path registers.
 *
 * ## Why this lives in `@objectstack/core` and not next to one of its readers
 *
 * There are TWO readers of `packages[]`, not one, and they sit in packages that
 * cannot import each other: `ObjectQLPlugin` (`@objectstack/objectql`, which
 * calls `registerApp` per package) and `MetadataPlugin`
 * (`@objectstack/metadata`, whose artifact door registers each package body's
 * collections stamped with that body's id). `@objectstack/objectql` depends on
 * `@objectstack/metadata`, so the metadata door physically cannot import this
 * module from where it started life.
 *
 * The alternative — a second read of `packages[]` inside the metadata door —
 * would have split more than the sort: this function is also the GATE (it
 * parses each entry against `ArtifactPackageSchema` and refuses a duplicate
 * package id), so two readers would have disagreed about which artifacts are
 * loadable, not just about what order to load them in. `@objectstack/core`
 * already owns `resolvePluginOrder` and is already a dependency of both
 * readers, so hosting it here adds NO package edge to the graph. ⛔ Do not
 * re-home this next to either reader; the next reader will have the same
 * problem.
 *
 * ## Both shapes are read (D4), and the fallback is the compatibility mechanism
 *
 * - `packages` present → iterate it.
 * - `packages` absent  → treat `manifest` (singular) as a **single-element list**.
 *
 * A `packages` that is present but is not an array takes neither branch. It is
 * refused here as `INVALID_ARTIFACT_PACKAGES`. `null` is one of those values:
 * the key is declared `.optional()`, which admits `undefined` and not `null`,
 * so ABSENT means `undefined` and nothing else. The rule is stated once,
 * beside `AssembledPackageBodySchema` (`@objectstack/spec`, `stack.zod.ts`).
 *
 * The second branch is not a convenience: it is the term ADR-0130's whole
 * compatibility claim rests on (D7 — an existing single-`manifest` artifact must
 * register bit-identically through this path). That is why this function returns
 * the caller's ORIGINAL object in that branch rather than a copy or a
 * re-validated clone: the bytes `registerApp` receives must not move.
 *
 * ## The entry shape is NOT re-derived here (ADR-0116's lesson)
 *
 * `ArtifactPackageSchema` (`@objectstack/spec`, `stack.zod.ts`) is the sole
 * declaration of what one entry looks like — a wrapper object carrying the
 * package under `manifest:`, the structural position D4 reserves so a future
 * `{ ref, integrity }` external segment is an additive key rather than a
 * reshape, with the body half declared as the ASSEMBLED package body. This
 * module imports and applies that schema instead of duck-typing either half: a
 * second declaration of one shape is exactly the drift ADR-0116 exists about.
 *
 * ### The gate is a FULL parse now — what changed, and why it could not be
 *
 * This seam used to apply `ArtifactPackageEntrySchema` to the WRAPPER only,
 * filtering the verdict down to issues at the entry root or on `manifest`
 * itself. That was a deliberate, narrow accommodation of a real surface defect
 * rather than a choice: `ArtifactPackageEntrySchema.manifest` is
 * `ManifestSchema`, whose `objects` key is `z.array(z.string())` — GLOB
 * PATTERNS (`manifest.zod.ts`) — while what reaches this path is an ASSEMBLED
 * payload whose `objects` are object DEFINITIONS. Measured against that
 * schema, `safeParse` of a real entry failed with
 * `manifest.objects.0: expected string, received object`, so a full parse
 * would have refused exactly the artifacts this path exists to register.
 *
 * The maintainer settled that surface on 2026-09-02 (road **B**): the
 * assembled/registered form has its own declaration,
 * `AssembledPackageBodySchema`, and `ArtifactPackageSchema` is the entry that
 * carries it. Both stages are now describable, so this seam parses the WHOLE
 * entry — a package body whose collections are the wrong shape (globs where
 * definitions belong, a permission-capability list where permission sets
 * belong) is refused HERE, at the seam that would otherwise register it and
 * silently own nothing. ⛔ Road C — widening `ManifestSchema.objects` to accept
 * both spellings — was rejected by name: a union that accepts both stages makes
 * neither stage checkable.
 *
 * ⛔ The body handed to `registerApp` is still the caller's original
 * `entry.manifest`, never `verdict.data.manifest`. The parse is a GATE, and the
 * reason is unchanged by road B: `ManifestSchema` carries defaults
 * (`defaultDatasource: 'default'`, `scope: 'project'`), so registering a parsed
 * clone would put different bytes into the registry than the singular-`manifest`
 * branch does for the same authored package. D7 pins that those two branches do
 * not disagree.
 *
 * ⛔ The other half of that reason — "and Zod strips undeclared keys" — is GONE,
 * not merely reworded. `ManifestSchema` is `strictObject` since commit 4d0d9445a and
 * `AssembledPackageBodySchema` inherits the closed posture through `.extend()`,
 * so an undeclared key on an entry is REFUSED by this very parse, by name, and
 * never reaches a clone to be dropped from. Defaults are what still move bytes;
 * the drop that used to is now a loud rejection.
 *
 * ## Ordering reuses the ONE sorter (D5)
 *
 * Packages inside an artifact MUST register in dependency-topological order: a
 * package using `defineObjectExtension` to extend another package's object
 * registers after the package it extends. `resolvePluginOrder`
 * (`@objectstack/core`, `plugin-order.ts`) is the platform's single topological
 * sorter and ADR-0116 already established that ordering is a **declared**
 * contract resolved from `dependencies` — the failure mode that record exists
 * for being precisely "correctness rode on which array slot each caller put it
 * in". Sorting intra-artifact packages with a second, parallel implementation
 * would re-create that failure inside the artifact after ADR-0116 removed it
 * between packages. ⛔ Do not add a second sort here, in any form.
 *
 * ### Why declared dependencies enter as `optionalDependencies`
 *
 * `manifest.dependencies` is documented in `ManifestSchema` as a "Map of package
 * IDs to version requirements", and its own example is `@steedos/plugin-auth` —
 * an EXTERNAL package, resolved by the installer, definitionally not inside this
 * artifact. The artifact is not the resolution scope for those: the sort's node
 * set is the artifact's own package set, so a declared id that names a package
 * in this artifact is a real edge and one that does not is simply not an edge
 * here. That is `resolvePluginOrder`'s `optionalDependencies` semantics
 * verbatim — "hoisted ahead when composed, silently skipped when absent" — so
 * the classification is expressed by choosing the sorter's existing bucket
 * rather than by filtering the list first and re-implementing the same rule.
 *
 * Reading every declared id as a HARD edge instead would refuse, at load time,
 * every artifact whose manifest declares a dependency on any package outside it
 * — which is every real artifact, and which D7 forbids outright. The same
 * reading already exists one layer up and is written down there: the metadata
 * protocol's package-scope closure keeps an unresolvable declared dependency in
 * the closure and simply stops walking (`protocol.ts`,
 * `resolveWritePackageScope`) rather than treating it as a fault.
 *
 * Cycles keep the sorter's verdict untouched: two packages in one artifact
 * that depend on each other are refused, because an optional dependency is a
 * real edge whenever both sides are composed. ⛔ Neither that verdict nor the
 * missing-dependency semantics are re-adjudicated here. What this module adds
 * is the envelope: the sorter throws its typed `PluginOrderCycleError`, and
 * the refusal leaves here as `CYCLIC_ARTIFACT_PACKAGES` (`status: 422`) with
 * `details.cycle`, like every other refusal of this resolver — the cycle path
 * is read off the sorter's own error, never off a second walk of the graph.
 */

import { PluginOrderCycleError, resolvePluginOrder, type OrderablePlugin } from './plugin-order.js';
import { ArtifactPackageSchema, type ArtifactPackageSource } from '@objectstack/spec';
import { parseWithPosture, type AtRestFinding, type ParsePosture } from '@objectstack/spec/automation';

/**
 * Refusals raised by {@link resolveArtifactPackageOrder}, as ADR-0112 envelopes
 * (`code` + `status`) — the shape this repository's rejection tests assert
 * against, never a bare throw.
 */
export type ArtifactPackageError = Error & { code: string; status: number; details?: Record<string, unknown> };

/**
 * How many Zod issues one refusal quotes before it starts counting instead.
 *
 * A single wrong-shaped collection raises one issue per element, so an
 * uncapped message can run to hundreds of lines for one mistake. The cap is on
 * the QUOTED issues only — the count that follows names the remainder, so the
 * message never trails off the way a bare `slice` would.
 */
const MAX_REPORTED_ENTRY_ISSUES = 5;

function refuse(code: string, message: string, details?: Record<string, unknown>): ArtifactPackageError {
  const err = new Error(message) as ArtifactPackageError;
  err.code = code;
  err.status = 422;
  if (details !== undefined) err.details = details;
  return err;
}

/** The part of one entry-parse issue the advice below is chosen from. */
interface EntryIssue {
  code: string;
  path: readonly PropertyKey[];
}

/** Said to an entry that is not the wrapper `ArtifactPackageSchema` declares. */
const WRAPPER_SHAPE_ADVICE =
  'Each entry is a WRAPPER object carrying its package under `manifest:` — '
  + 'wrap an inlined body as `{ manifest: { … } }`. The key position is reserved '
  + 'so a future external-segment form is an additive key rather than a reshape.';

/** Said to an entry whose body carries authoring-time glob patterns. */
const ASSEMBLED_BODY_ADVICE =
  'The body under `manifest:` is the ASSEMBLED package body '
  + '(`AssembledPackageBodySchema`): its `objects` / `datasources` are '
  + 'DEFINITIONS, not the authoring manifest\'s glob patterns — a compiled '
  + 'artifact has no files left to glob.';

/**
 * An issue with the entry's WRAPPER: the entry itself is not an object or
 * carries keys beside `manifest` / `source` (an inlined body lands here), or
 * its `manifest` is missing or not an object. An issue INSIDE the body —
 * `manifest.<key>`, or an undeclared key reported at `manifest` — is not.
 */
function isWrapperShapeIssue(issue: EntryIssue): boolean {
  if (issue.path.length === 0) return true;
  return issue.path.length === 1 && issue.path[0] === 'manifest' && issue.code === 'invalid_type';
}

/**
 * An issue on `manifest.objects` / `manifest.datasources` (the collection or
 * one element of it) where the entry holds a STRING: an authoring manifest's
 * glob pattern carried into an artifact whose body must hold definitions.
 */
function isGlobPatternIssue(entry: unknown, issue: EntryIssue): boolean {
  const [head, collection, element, ...rest] = issue.path;
  if (head !== 'manifest' || (collection !== 'objects' && collection !== 'datasources')) return false;
  if (rest.length > 0 || (element !== undefined && typeof element !== 'number')) return false;
  let value: unknown = entry;
  for (const key of issue.path) {
    if (value === null || typeof value !== 'object') return false;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return typeof value === 'string';
}

/** Closes a sentence with a period unless it already ends on terminal punctuation. */
function endSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * The id one artifact package is keyed by.
 *
 * `||`, not `??`, on purpose: `ObjectQL.registerApp` keys the installed package
 * on `manifest.id || manifest.name`, so an empty-string `id` falls back to
 * `name` there. Every seam that has to name a package — this module's ordering
 * map, and the install gate's co-ownership set (ADR-0130 D1) — reads the id
 * through THIS function, so none of them can order or admit a package under a
 * key the registry never stores it by.
 *
 * @returns The package id, or `undefined` when the manifest carries neither a
 *   usable `id` nor a usable `name`.
 */
export function artifactPackageId(manifest: unknown): string | undefined {
  const id = (manifest as { id?: unknown; name?: unknown } | null | undefined)?.id
    || (manifest as { name?: unknown } | null | undefined)?.name;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * The package ids a manifest declares in `manifest.dependencies` — the record
 * `{ [packageId]: versionRange }` (`ManifestSchema.dependencies`) — in
 * declaration order.
 *
 * Read by the seams that act on the declaration without judging its ranges:
 * the install gate's dependency-declared co-owners (ADR-0141 D5) and the
 * hydrate order (D5). Anything that is not a plain record — absent, `null`, an
 * array (the marketplace `PackageDependencySchema` shape) — declares nothing
 * here; judging a malformed declaration is the install check's job (D2), not
 * this reader's.
 */
export function declaredDependencyIds(manifest: unknown): string[] {
  const declared = (manifest as { dependencies?: unknown } | null | undefined)?.dependencies;
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) return [];
  return Object.keys(declared);
}

/**
 * One package to register, as {@link resolveArtifactPackageEntries} answers it:
 * the body, and the origin its artifact entry stated for it.
 */
export interface ArtifactPackageRegistration {
  /** The caller's ORIGINAL manifest body — never a parsed clone. */
  manifest: unknown;
  /**
   * The entry's own `source` (`ArtifactPackageSchema`), as written; absent
   * when the entry states none, and always absent on the single-`manifest`
   * branch, which has no entry to state one. ⛔ Never defaulted here: the
   * registering door owns the default, so an absent value stays absent.
   */
  source?: ArtifactPackageSource;
  /**
   * [#39282] The at-rest-tolerated rules this entry was loaded past
   * (`AT_REST_TOLERATED_RULES`, `@objectstack/spec/automation`), one per hit,
   * each path relative to the entry (`manifest.flows.2.edges.12`). Present
   * only under the `at-rest` posture and only when a rule hit — absent, never
   * an empty array. The body is still registered: these are what its owner
   * must rewrite before the next publish, which refuses them. A host reads
   * them to report the package (the cloud control plane's install status);
   * `describeAtRestFinding` words one.
   */
  findings?: readonly AtRestFinding[];
}

/**
 * [#39282] How an artifact is read — REQUIRED on every call, so each door
 * states it rather than inheriting one.
 *
 * - `strict` — the publish posture: every rule refuses, as a save or a publish
 *   does. Validation doors (`os validate`, a CLI reading the stack it is
 *   building, a publish route checking what it is about to store) read this.
 * - `at-rest` — the load posture: the artifact was already published (an
 *   installed package, a stored version, a built artifact a host boots), so an
 *   entry is loaded past the rules of `AT_REST_TOLERATED_RULES` with
 *   {@link ArtifactPackageRegistration.findings}, never dropped for them. Every
 *   other refusal stands: a structural error still refuses the entry. Maintainer
 *   ruling on #39282 (2026-12-03): a host pin move never drops an installed app.
 */
export interface ArtifactPackageReadOptions {
  readonly posture: ParsePosture;
}

/**
 * [#45931] The `at-rest` verdicts of the entries this process has loaded, by
 * entry object.
 *
 * One boot reads the same in-memory `packages[]` many times: the `manifest`
 * service, the metadata door, and `AppPlugin` once per collection it collects.
 * Each read used to repeat the whole parse, about 3 s of processor time for a
 * boot of a 4.7 MB artifact, for a verdict that had already been given.
 *
 * - Only `at-rest`. A `strict` door judges what an author may still be
 *   changing, so it parses on every call and never reads this map.
 * - Only a verdict that PASSED. A refused entry is parsed again on every read,
 *   so repairing the object in place is seen.
 * - The verdict stands for the entry and the body it was given for: an entry
 *   whose `manifest` or `source` was replaced since is parsed again. A body
 *   changed in place after it was loaded is not judged again.
 *
 * Weak, so a released artifact takes its verdicts with it.
 */
const atRestVerdicts = new WeakMap<object, { manifest: unknown; source: unknown; verdict: EntryPass }>();

/** What the resolver reads off an entry that passed its parse. */
interface EntryPass {
  source?: ArtifactPackageSource;
  findings: readonly AtRestFinding[];
}

/** The entry parse, answered from {@link atRestVerdicts} where that map may answer. */
function judgeEntry(
  entry: unknown,
  posture: ParsePosture,
): ({ success: true } & EntryPass) | { success: false; error: { issues: readonly (EntryIssue & { message: string })[] } } {
  const key = posture === 'at-rest' && typeof entry === 'object' && entry !== null
    ? entry as { manifest?: unknown; source?: unknown }
    : undefined;
  const known = key && atRestVerdicts.get(key);
  if (known && known.manifest === key.manifest && known.source === key.source) {
    return { success: true, ...known.verdict };
  }

  const parsed = parseWithPosture(ArtifactPackageSchema, entry, posture);
  if (!parsed.success) return { success: false, error: parsed.error };
  // The parsed clone is not kept: the resolver reads these two facts and
  // nothing else off it.
  const verdict: EntryPass = {
    ...(parsed.data.source !== undefined ? { source: parsed.data.source } : {}),
    findings: parsed.findings,
  };
  if (key) atRestVerdicts.set(key, { manifest: key.manifest, source: key.source, verdict });
  return { success: true, ...verdict };
}

/** The ordering-relevant projection of one artifact package. */
interface ArtifactPackageNode extends OrderablePlugin, ArtifactPackageRegistration {}

/**
 * Resolve an artifact into the manifests to register, in dependency-topological
 * order (ADR-0130 D4 + D5).
 *
 * The bodies alone, for readers that register no package row (the metadata
 * door). A door that records a row reads {@link resolveArtifactPackageEntries},
 * which carries each entry's stated `source` beside its body.
 *
 * @param artifact - A release artifact (`{ packages: [...] }`), or a bare
 *   manifest / single-`manifest` artifact — both shapes are read.
 * @param options - The read posture ({@link ArtifactPackageReadOptions}), required.
 * @returns The manifest bodies to register, in the order to register them.
 * @throws As {@link resolveArtifactPackageEntries}.
 */
export function resolveArtifactPackageOrder(artifact: unknown, options: ArtifactPackageReadOptions): unknown[] {
  return resolveArtifactPackageEntries(artifact, options).map((entry) => entry.manifest);
}

/**
 * Resolve an artifact into the packages to register, in dependency-topological
 * order (ADR-0130 D4 + D5), each with the `source` its entry states.
 *
 * One merged artifact may carry packages of different origins, so the origin is
 * read per entry, off the entry the gate below has already parsed. The same
 * gate and the same order as {@link resolveArtifactPackageOrder} — that
 * function IS this one, projected to the bodies.
 *
 * @param artifact - A release artifact (`{ packages: [...] }`), or a bare
 *   manifest / single-`manifest` artifact — both shapes are read.
 * @param options - The read posture ({@link ArtifactPackageReadOptions}),
 *   required: `at-rest` on a load path, `strict` at a validation or publish door.
 * @returns The packages to register, in the order to register them, each
 *   carrying the findings an `at-rest` read loaded it past.
 * @throws An ADR-0112 envelope (`code` + `status: 422`):
 *   `INVALID_ARTIFACT_PACKAGES` for a `packages` that is present but is not an
 *   array (`null` included), `INVALID_ARTIFACT_PACKAGE_ENTRY` for a malformed entry, and
 *   `DUPLICATE_ARTIFACT_PACKAGE` for a duplicate package id, and
 *   `CYCLIC_ARTIFACT_PACKAGES` for packages that depend on each other in a
 *   cycle, with `details.cycle` naming the package ids along it (each depends
 *   on the next, the first repeated last).
 */
export function resolveArtifactPackageEntries(
  artifact: unknown,
  options: ArtifactPackageReadOptions,
): ArtifactPackageRegistration[] {
  const declared = (artifact as { packages?: unknown } | null | undefined)?.packages;

  // D4, second branch: no `packages` key → the artifact carries one package and
  // the caller's own object IS that package's manifest body. Returned by
  // reference, unvalidated and unrewritten — this is the path every artifact
  // built to date takes, and D7 pins that it did not move.
  //
  // ⛔ `undefined` ONLY. `null` is present, not absent: the schema's
  // `.optional()` refuses it, so reading it as absent here would answer for an
  // artifact the declaration calls malformed (#19926). It falls to the refusal
  // below with every other non-array value.
  if (declared === undefined) return [{ manifest: artifact }];

  // Present but not an array: malformed, never absent. The rule is stated
  // once, beside `AssembledPackageBodySchema`.
  if (!Array.isArray(declared)) {
    throw refuse(
      'INVALID_ARTIFACT_PACKAGES',
      'A release artifact\'s `packages` must be an array of package entries '
      + '(ADR-0130 D4, `ArtifactPackageEntrySchema`), but this artifact carries '
      // `typeof null` is `'object'`, which would name a `{}` the author never
      // wrote; `null` is named as itself.
      + `\`packages\` of type ${declared === null ? 'null' : typeof declared}. Omit the key entirely for a `
      + 'single-package artifact — `manifest` is retained, not replaced.',
    );
  }

  const nodes = new Map<string, ArtifactPackageNode>();

  declared.forEach((entry: unknown, index: number) => {
    // The entry contract, read off its ONE declaration rather than duck-typed,
    // and parsed WHOLE (#14242 B — see the module header for what this replaced
    // and why the narrow version was not a choice). Two classes of mistake are
    // caught by the same call: the WRAPPER one the schema's `history` text
    // exists for — a body inlined straight onto the array element instead of
    // wrapped as `{ manifest: { … } }` — and a malformed BODY, most sharply a
    // manifest still carrying authoring-time glob patterns where the assembled
    // stage carries definitions.
    //
    // [#39282] Under the caller's posture: `at-rest` loads an entry already
    // published past the rules of `AT_REST_TOLERATED_RULES` and carries each
    // hit as a finding on its registration, instead of refusing the entry —
    // and with it, all or nothing, the whole artifact. Anything else refuses
    // exactly as the strict parse does. [#45931] An `at-rest` verdict that
    // passed is given once per entry object, see `atRestVerdicts`.
    const verdict = judgeEntry(entry, options.posture);
    if (!verdict.success) {
      // Capped: a body whose whole `objects` array is the wrong shape raises one
      // issue per element, and a refusal nobody can read is a refusal nobody
      // acts on. The count says how many were withheld rather than trailing off.
      const issues = verdict.error.issues;
      const shown = issues.slice(0, MAX_REPORTED_ENTRY_ISSUES);
      // The shape advice is said only to an entry whose SHAPE is wrong. An
      // entry wrapped correctly whose content is refused — a page the page
      // parse refuses, an invalid id, an undeclared body key — ends on that
      // refusal: advice about the wrapper or about glob patterns would point
      // its author away from the one thing to fix. Judged over EVERY issue,
      // withheld ones included, because the advice is about the entry.
      const advice = [
        issues.some(isWrapperShapeIssue) ? WRAPPER_SHAPE_ADVICE : '',
        issues.some((i) => isGlobPatternIssue(entry, i)) ? ASSEMBLED_BODY_ADVICE : '',
      ].filter(Boolean);
      throw refuse(
        'INVALID_ARTIFACT_PACKAGE_ENTRY',
        [
          endSentence(
            `Release artifact \`packages[${index}]\` is not a package entry (ADR-0130 D4): `
            + shown.map((i) => `${i.path.join('.') || '<entry>'}: ${i.message}`).join('; ')
            + (issues.length > shown.length ? ` (+${issues.length - shown.length} more)` : ''),
          ),
          ...advice,
        ].join(' '),
      );
    }

    // ⛔ The ORIGINAL body, never `verdict.data.manifest` — see the module
    // header: the schema is a GATE here even now that it parses the whole
    // entry, because a parsed clone carries defaults and drops undeclared keys
    // the singular-`manifest` branch keeps.
    const manifest = (entry as { manifest?: unknown }).manifest;
    const id = artifactPackageId(manifest);

    if (id === undefined) {
      throw refuse(
        'INVALID_ARTIFACT_PACKAGE_ENTRY',
        `Release artifact \`packages[${index}]\` carries a manifest with no usable `
        + 'package id: `registerApp` keys the installed package on `id || name`, so '
        + 'an entry without either cannot be ordered against its siblings or '
        + 'addressed after install.',
      );
    }

    if (nodes.has(id)) {
      // Deduplicating silently is the failure this refusal exists to prevent:
      // one of the two bodies would simply never register, and nothing
      // downstream could tell that it had been dropped.
      throw refuse(
        'DUPLICATE_ARTIFACT_PACKAGE',
        `Release artifact declares package "${id}" more than once (\`packages[${index}]\` `
        + 'repeats an earlier entry). One artifact carries each package once — an '
        + 'artifact is one atomic delivery (ADR-0130 D1/D6), not a list with '
        + 'last-writer-wins.',
      );
    }

    nodes.set(id, {
      // `name` is what `resolvePluginOrder` puts in its diagnostics; the MAP KEY
      // is what its edges resolve against. Both are the package id, so an error
      // it raises names the same string the artifact author wrote.
      name: id,
      optionalDependencies: Object.keys(
        (manifest as { dependencies?: Record<string, unknown> }).dependencies ?? {},
      ),
      manifest,
      // Read off the PARSED entry: the gate above admitted only a declared
      // origin, so this is never an unchecked value. Absent stays absent.
      ...(verdict.source !== undefined ? { source: verdict.source } : {}),
      ...(verdict.findings.length > 0 ? { findings: verdict.findings } : {}),
    });
  });

  let ordered: ArtifactPackageNode[];
  try {
    ordered = resolvePluginOrder(nodes);
  } catch (err) {
    // The sorter's verdict, answered in this resolver's envelope (ADR-0112):
    // a bare Error here reached the install door as an opaque 500. The path
    // is the sorter's own reading; nothing else it throws is relabelled.
    if (!(err instanceof PluginOrderCycleError)) throw err;
    const cycle = [...err.cycle];
    throw refuse(
      'CYCLIC_ARTIFACT_PACKAGES',
      `Release artifact packages depend on each other in a cycle: ${cycle.map((id) => `"${id}"`).join(' -> ')} `
      + '(Circular dependency detected). Packages inside one artifact register in dependency order (ADR-0130 D5), '
      + 'and a cycle has none: remove one `manifest.dependencies` entry along the cycle, or merge the packages '
      + 'that need each other into one.',
      { cycle },
    );
  }
  return ordered.map(({ manifest, source, findings }) => ({
    manifest,
    ...(source !== undefined ? { source } : {}),
    ...(findings !== undefined ? { findings } : {}),
  }));
}
