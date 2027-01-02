// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0072 — reference resolvability] Object-name reference integrity for the
 * surfaces no other rule owns (issue #3583).
 *
 * A HotCRM audit (~18k lines of shipped metadata) found ~20 instances of ONE
 * bug class: metadata naming an object that does not exist. Every instance
 * passed `objectstack validate` and `objectstack lint` cleanly and failed
 * SILENTLY at runtime — `object: 'user'` where the platform object is
 * `sys_user`, navigation targeting `sys_approval_process` (which
 * `@objectstack/plugin-approvals` never registers; ADR-0019 removed it).
 *
 * `defineStack`'s `validateCrossReferences` already hard-fails on the object
 * references it knows about (hooks, view data, seeds, mappings, permission
 * grants, nav `objectName`, action targets). This rule covers the REST — the
 * reference sites that are plain `z.string()` in the schema and therefore ship
 * whatever the author typed:
 *
 *   - action params — `reference` (inline lookup/master_detail target) and
 *     `objectOverride` (the object owning a field-backed param). Both are the
 *     record picker's search target; a dead one degrades the dialog to a raw
 *     id text input.
 *   - dashboard `globalFilters[].optionsFrom.object` — the object a filter
 *     dropdown fetches its options from. Dead → an always-empty dropdown.
 *   - ADR-0021 `datasets[].object` (#14105) — the FROM of the semantic layer.
 *     Dead → every report and dashboard widget bound to that dataset queries an
 *     object that does not exist, and `validate`/`build` both exited 0 before
 *     this site existed. Its field-level siblings (`include`,
 *     `dimensions[].field`, `measures[].field`, filter keys) live in
 *     `validate-dataset-references.ts`, which skips a dataset whose base object
 *     lands here so one typo yields one finding.
 *   - navigation `requiresObject` / `requiresService` capability gates. This is
 *     the escape hatch `stack.zod.ts` honours to SKIP nav validation, so a typo
 *     here is doubly silent: the entry is hidden forever (the runtime never
 *     finds the object in its SchemaRegistry) AND the skip suppresses the
 *     cross-reference error that would have caught the nav target.
 *   - the nav `objectName` of an item that carries `requiresObject` — exempted
 *     from the `defineStack` throw for good reason (it may come from another
 *     package), but still worth an advisory when NO known package provides it.
 *   - a field's `reference` (#16611) — the target of `Field.lookup()` /
 *     `Field.masterDetail()` / `Field.user()`. `FieldSchema.reference` is
 *     `z.string()`; the schema holds it present and non-empty on the two
 *     relationship types and nothing asked whether it resolved, so the ONE
 *     reference every record form depends on shipped whatever the author
 *     typed. Dead → the record picker asks the REST layer for an object that
 *     is not registered (404 `OBJECT_NOT_FOUND`), `$expand` on the field
 *     fails, and the form renders a control that can never resolve a value.
 *   - [#46695] the object a lookup, a master-detail or a roll-up that an
 *     `object_extension` adds points at (`fields.X.reference`,
 *     `fields.X.summaryOperations.object`), at the publish door only: see
 *     {@link ObjectReferenceFieldWrite}. [#46731] There such a target, and one
 *     of the written object's own fields, must also be inside the package's
 *     closure (`field-target-outside-closure`).
 *   - a view container's own `object` (#20216) — `ViewSchema.object`, the
 *     binding a stack-level `views: [...]` entry uses to say which object its
 *     views belong to. `getViewsByObject()` indexes views by exactly this key,
 *     so a container bound to a name nothing registers is dead at runtime —
 *     none of its views is ever found — while authoring stayed green.
 *   - [#35143] the object a seed dataset, a flow CRUD / object-form screen
 *     node or a standalone action is bound to — `data[].object`,
 *     `config.objectName`, `actions[].objectName`. A miss is work that never
 *     happens: the seed loads nothing, the step fails every run, the action is
 *     carried by no page. An object the stack extends resolves at these three.
 *   - [#46181] the object a shown answer value opens a record of —
 *     `recordLink.object` on a `resultDialog` / `preflight` field and on a
 *     column of a `format: 'table'` one. A miss draws the plain text for
 *     every reader, and nothing says why. Resolved as the three above.
 *
 * ── Severity ladder (the point of the rule) ──────────────────────────────
 *
 * Prior rules answered "might this object come from another package?" with a
 * PREFIX GUESS (`name.startsWith('sys_')` → skip). That guess cannot tell
 * `sys_user` (real) from `sys_approval_process` (fictional), so every fictional
 * platform-prefixed reference shipped. This rule resolves against the curated
 * `PLATFORM_PROVIDED_OBJECT_NAMES` registry instead:
 *
 *   1. resolves in the stack's own objects, or in the objects an entry of this
 *      artifact's `packages[]` provides (ADR-0130 D4 — the release artifact IS
 *      the co-ownership boundary, so a name a sibling package in the SAME
 *      artifact ships is resolved, never guessed at)            → OK
 *   2. unresolved, NOT platform-prefixed              → ERROR
 *        (`user`, `total_revenue` — no cross-package story exists for an
 *         unprefixed name, since a stack's objects are namespace-prefixed;
 *         this is the pure typo class and the bulk of the HotCRM findings)
 *   3. unresolved, prefixed, IN the registry          → OK
 *   4. unresolved, prefixed, NOT in the registry      → WARNING
 *        (`sys_approval_process` — no package we know of registers it, but a
 *         third-party package still might, so advisory is the honest ceiling)
 *
 * Interpolated targets (`${…}`, `{…}`) are skipped — they resolve at render
 * time, the same conservative exemption `validate-dashboard-action-refs` uses
 * to keep false positives near zero (ADR-0072 D1: one dead finding and authors
 * stop trusting the linter).
 */

import {
  hasPlatformObjectPrefix,
  isPlatformProvidedObjectName,
  PLATFORM_PROVIDED_OBJECT_NAMES,
} from '@objectstack/spec/system';
import { referenceCarrierOf, referenceTargetOf } from '@objectstack/spec/data';
import { pluralToSingular } from '@objectstack/spec/shared';

import { closureDependencyRemedy, ownDraftObjectWords, packagesOf, recordsOf, suggestName } from './object-graph.js';
import { walkFlowNodes } from './flow-walk.js';
import { withoutTopLevelContext } from './top-level-context.js';
import type { UserTextParams } from './finding-user-text.js';

/**
 * [#35143] The flow node types whose `config.objectName` names the object the
 * step reads, writes or renders — the four CRUD executors (`crud-nodes.ts`,
 * `@objectstack/service-automation`) and an object-form `screen`. Each takes the
 * name as written and asks the engine for it at run time.
 */
const OBJECT_BOUND_FLOW_NODE_TYPES: ReadonlySet<string> = new Set([
  'get_record',
  'create_record',
  'update_record',
  'delete_record',
  'screen',
]);

/**
 * [#37838 N5] The key the runtime files an object-less action under
 * (`GLOBAL_ACTION_OBJECT_KEY`, `@objectstack/objectql`). Written out as an
 * action's `objectName` it is refused like any other name no object carries;
 * what the author means by it is said by leaving the key out, so the finding
 * says that instead of asking for an object.
 */
const OBJECT_LESS_ACTION_KEY = 'global';
const OBJECT_LESS_ACTION_REMEDY =
  'Remove `objectName`: an action that belongs to no object leaves it out, and "global" is not an object name';

/** Materialized once for the repeated edit-distance scans in `suggestName`. */
const PLATFORM_NAMES: readonly string[] = [...PLATFORM_PROVIDED_OBJECT_NAMES];

/**
 * The field types whose `reference` names ANOTHER object this rule resolves
 * (#16611). `RELATIONSHIP_FIELD_TYPES` (`object-graph.ts`) minus `tree`, on
 * purpose: a `tree` reference is optional and, when written, must name the
 * declaring object itself — `object.zod.ts` (`refuseForeignTreeReference`)
 * refuses every other target at parse time, so one that reaches this rule
 * always lands on rung ①, and judging it here would only echo the schema.
 * `user` is a member because `Field.user()` writes `reference: 'sys_user'`,
 * which is exactly a rung-③ resolution. A `reference` on any other type is
 * inert and is left to the schema.
 */
const RELATIONSHIP_TARGET_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'user']);

export const OBJECT_REFERENCE_UNKNOWN = 'object-reference-unknown';
export const OBJECT_REFERENCE_UNREGISTERED_PLATFORM = 'object-reference-unregistered-platform';
/** [#46731] A field of a written object or extension points at an object of a package its own does not declare. */
export const FIELD_TARGET_OUTSIDE_CLOSURE = 'field-target-outside-closure';

export type ObjectRefSeverity = 'error' | 'warning';

export interface ObjectRefFinding {
  /** `error` for an unresolvable own-stack name; `warning` for an unknown platform name. */
  severity: ObjectRefSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `action "mass_update" · param "owner"`. */
  where: string;
  /** Config path, e.g. `actions[2].params[0].reference`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * The names this finding's user sentence interpolates
   * (`validate-object-references.user-text.ts`): set on
   * `object-reference-unregistered-platform` at the one site the publish door
   * returns it from, a dataset's base object (a `dataset` write). The other
   * sites and the error carry none.
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

/**
 * [#46695, #46730] What the publish door states on the write of an item that
 * carries fields: an `object_extension`, or a package's own `object`. The door
 * sees every object the deployment holds, so it tells a wrong name from one of
 * another package's. A build cannot: it judges an object's fields on its own
 * ladder below, and an extension's not at all.
 *
 * Two questions, for every package alike: does the target EXIST, and [#46731]
 * is it inside the package's closure. The second is asked only where the
 * package can widen that closure by declaring a dependency
 * (`fieldTargetsOutsideClosure`, `runtime-gate.ts`).
 */
export interface ObjectReferenceFieldWrite {
  /**
   * Every object the deployment holds, read before a closure narrowed
   * `stack.objects`, the ones the same publish or install writes included.
   * Absent, `stack.objects` is that collection.
   */
  readonly deploymentObjectNames?: ReadonlySet<string>;
  /**
   * [#46731] The objects the written package may not point at, each with the
   * package that defines it. Absent, every object that exists is a target.
   */
  readonly undeclaredTargets?: ReadonlyMap<string, string>;
  /**
   * What is live today in the place of the written item: the package's
   * published extension of the same object, or the object as served. A field
   * it already points at the same object is not judged: its target left after
   * it was published (an app was uninstalled), or was never declared, and the
   * other fields are saved in the same item.
   */
  readonly live?: { readonly fields?: unknown };
}

/** The object a relationship or roll-up field names, with the key that names it. */
function writtenFieldTarget(field: AnyRec): { name: string; key: string; subject: string; effect: string } | undefined {
  if (field.type === 'summary') {
    const ops = field.summaryOperations;
    const name = ops && typeof ops === 'object' ? strName((ops as AnyRec).object) : undefined;
    return name === undefined
      ? undefined
      : { name, key: 'summaryOperations.object', subject: 'roll-up child object', effect: 'the roll-up would have no record to read' };
  }
  if (field.type !== 'lookup' && field.type !== 'master_detail') return undefined;
  const name = strName(referenceTargetOf(field));
  return name === undefined
    ? undefined
    : { name, key: 'reference', subject: `${field.type} target`, effect: 'the field would have no record to hold' };
}

/**
 * [#46695, #46730] The written fields whose target is no published object, and
 * [#46731] those whose target is an object of a package `packageId` does not
 * declare. No ladder: `deployment` holds a platform object too, so a name it
 * does not hold is no published object, whatever its prefix. It may still be a
 * saved draft, which the sentence must not deny. An empty collection means the
 * host supplied none, and nothing is judged.
 */
function refusedFieldTargets(
  fields: unknown,
  write: ObjectReferenceFieldWrite,
  deployment: ReadonlySet<string>,
  at: { readonly where: string; readonly path: string; readonly packageId: string | undefined },
): ObjectRefFinding[] {
  if (deployment.size === 0) return [];
  const livePoints = new Map(
    recordsOf(write.live?.fields).map((field) => [field.name, writtenFieldTarget(field)?.name]),
  );
  return recordsOf(fields).flatMap((field) => {
    const target = writtenFieldTarget(field);
    if (!target || livePoints.get(field.name) === target.name) return [];
    const fieldName = strName(field.name) ?? '?';
    const place = {
      severity: 'error' as const,
      where: `${at.where} · field "${fieldName}"`,
      path: `${at.path}.fields.${fieldName}.${target.key}`,
    };
    const definedBy = write.undeclaredTargets?.get(target.name);
    if (definedBy !== undefined) {
      return [{
        ...place,
        rule: FIELD_TARGET_OUTSIDE_CLOSURE,
        message:
          `${target.subject} "${target.name}" is an object of package "${definedBy}", which package ` +
          `"${at.packageId}" does not declare in its \`dependencies\`, so "${at.packageId}" may be installed where ` +
          `"${target.name}" does not exist.`,
        hint:
          `Add "${definedBy}" to the \`dependencies\` of "${at.packageId}"'s manifest, or point the field at an ` +
          'object of the package itself, of a package it declares, or of the platform.',
      }];
    }
    if (deployment.has(target.name)) return [];
    return [{
      ...place,
      rule: OBJECT_REFERENCE_UNKNOWN,
      message:
        `${target.subject} "${target.name}" is not a published object of this deployment (no installed package, ` +
        `platform object or published object has that name; a draft does not count), so ${target.effect}.` +
        suggestName(target.name, deployment),
      hint: `Point it at an object that exists, or publish the object "${target.name}" before this field or together with it`,
    }];
  });
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * The name a USER sentence shows for a dataset
 * (`validate-object-references.user-text.ts`): its stored `label` when that is
 * a non-blank string, else `fallback`, the API name. Only `userTextParams`
 * read it; `where`, `message` and `hint` keep the API names (ruling of record
 * on analysis 7397883558, option B).
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = doc && typeof doc === 'object' ? (doc as AnyRec).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/**
 * A target the author cannot have meant literally — `${…}` or `{…}` resolved at
 * render time.
 *
 * Scanned rather than matched with `/\{[^}]+\}/`: that pattern backtracks
 * quadratically on a long run of `{` with no closing brace (CodeQL
 * polynomial-ReDoS), and the question here is simply "is there a `{` with a
 * later `}` and something in between", which one pass answers.
 */
function isInterpolated(target: string): boolean {
  if (target.includes('${')) return true;
  const open = target.indexOf('{');
  // `+ 2` keeps the original "at least one character between the braces"
  // semantics, so a literal `{}` is not treated as a placeholder.
  return open !== -1 && target.indexOf('}', open + 2) !== -1;
}

/**
 * Every object name declared by an entry of `packages[]` — what THIS ARTIFACT
 * provides, beyond the collections the stack in hand carries at its top level.
 *
 * Read from the ADR-0130 D4 entry shape (`{ manifest: <assembled body> }`,
 * `ArtifactPackageSchema`), which is a wrapper by decision: the body lives under
 * `manifest` so a future `{ ref, integrity }` external segment is an additive
 * key. An entry with no readable body contributes nothing — a segment reference
 * carries no manifest content, and inventing a name for it would be the one
 * mistake this context must not make, since a name in here SILENCES the ladder.
 *
 * ⛔ Nothing else is read off the entry: not its id, not its dependencies. The
 * question this answers is only "does the artifact provide this object name",
 * which is exactly the co-ownership boundary ADR-0130 draws — ⛔ not "is the
 * referencing package allowed to depend on the providing one", which is
 * `resolvePluginOrder`'s question (ADR-0130 D5 / ADR-0116) and belongs where the
 * dependency graph lives, not in a name-resolution rule.
 */
function artifactProvidedObjectNames(stack: AnyRec): string[] {
  const names: string[] = [];
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    for (const obj of recordsOf((body as AnyRec).objects)) {
      const n = strName(obj.name);
      if (n) names.push(n);
    }
  }
  return names;
}

/**
 * Validate every object-name reference on the surfaces listed in the module
 * header. Returns findings (empty = clean).
 *
 * @param options.packageScope [#27827] The package closure the runtime publish
 *   gate narrowed `stack.objects` to (`AuthoringRuleContext.packageScope`),
 *   present only when one was in force — the fact the flow trigger and list
 *   view doors receive, handed over the same way. Stated, a rung-② miss is a
 *   name outside what the package declared it may reference (or nowhere at
 *   all: the closure is all the snapshot carries), so its fix line is the
 *   shared closure prescription — declare the dependency (ADR-0141 D1) —
 *   instead of the stack-relative one. It changes the HINT only: the ladder,
 *   the severity and the verdict sentence are the same with or without it.
 *   [#48266] Its `ownDraftObjects` also change the verdict sentence, for an
 *   object of the package that is still a draft: publish it.
 *   The CLI never sets it, so `os validate` / `os build` / `os lint` print
 *   today's hint. In practice the dataset base object is the site that reaches
 *   it: the gate dispatches this rule on `flow` and `dataset` writes, a flow
 *   body carries none of this rule's sites, and the differential cancels what
 *   the context collections already hold.
 * @param options.wholeCollection [#35143] `true` when `stack.objects` is the
 *   whole collection a runtime host serves (a gated write that names no
 *   package), as the list-view member reads it (#24668). It decides the
 *   relationship site's fix line (the one-artifact route is named on a build
 *   only) and the flow-node site's severity: with neither it nor a closure — the CLI — a
 *   flow node bound to a name this stack does not define is advised, not
 *   refused, because a dependency package may define it and a build cannot
 *   see that package (`flow-trigger-unknown-object`'s split, #24669).
 * @param options.extensionWrite [#46695] Set on an `object_extension` write:
 *   the fields of the written extension are judged too. See
 *   {@link ObjectReferenceFieldWrite}.
 * @param options.objectWrite [#46730] Set on an `object` write: ONLY the fields
 *   of the object named are judged, and no other site of this rule. The ladder
 *   below reads a stack narrowed to a closure, and an object may point outside
 *   it: a field it holds already stays, and `undeclaredTargets` says which
 *   others may not (#46731).
 */
export function validateObjectReferences(
  stack: AnyRec,
  options: {
    packageScope?: {
      readonly packageId: string;
      readonly dependencies: readonly string[];
      /** [#48266] The package's own draft objects: `RuntimePackageScope.ownDraftObjects`. */
      readonly ownDraftObjects?: readonly string[];
    };
    wholeCollection?: boolean;
    extensionWrite?: ObjectReferenceFieldWrite;
    objectWrite?: ObjectReferenceFieldWrite & { readonly name: string };
  } = {},
): ObjectRefFinding[] {
  const findings: ObjectRefFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;
  const closure = options.packageScope;

  const objects = recordsOf(stack.objects);
  const ownObjects = new Set<string>();
  for (const obj of objects) {
    const n = strName(obj.name);
    if (n) ownObjects.add(n);
  }

  // ── The written object's own fields → is the target there, and declared? (#46730, #46731) ──
  const objectWrite = options.objectWrite;
  if (objectWrite) {
    const oi = objects.findIndex((obj) => obj.name === objectWrite.name);
    const held = objectWrite.deploymentObjectNames ?? ownObjects;
    // The object may point at itself, also where it is new.
    const deployment = oi < 0 || held.size === 0 ? held : new Set([...held, objectWrite.name]);
    return oi < 0 ? [] : refusedFieldTargets(objects[oi]!.fields, objectWrite, deployment, {
      where: `object "${objectWrite.name}"`,
      path: `objects[${oi}]`,
      packageId: closure?.packageId,
    });
  }

  /**
   * Rung ① widened to the ARTIFACT — this stack's own objects PLUS every object
   * name the artifact's `packages[]` provide (#16611).
   *
   * `os build` runs this table twice: once over the union and once per PACKAGE
   * (`compile.ts` step 3b-ii), because the artifact registers per package. The
   * per-package leg used to hand each package's body over with nothing else, so
   * a reference from one package into an object a SIBLING package in the same
   * artifact ships resolved to nothing and landed on rung ② — an error. ADR-0130
   * makes the release artifact the co-ownership boundary, so that miss is the
   * RUN's blind spot, not the author's mistake, and the fix is to give the run
   * the context it was missing rather than to stop judging the site.
   *
   * ⛔ This is not a skip. Every name is still resolved; what changed is the set
   * it resolves against, so a reference no package in the artifact provides is
   * still rung ② and still errors — on the per-package leg exactly as on the
   * union one.
   */
  const resolvable = new Set(ownObjects);
  for (const n of artifactProvidedObjectNames(stack)) resolvable.add(n);

  /**
   * Resolve one reference through the ladder and record a finding if it fails.
   * `subject` describes the reference for the message ("record-picker target").
   * `remedy`, when a site has one sharper than the generic line (a view
   * container's namespace-prefixed spelling), is the whole `fix:` line.
   * `userTextOf`, at a site the publish door reaches, names the site's own
   * params for the advisory's user sentence; the resolved name joins them as
   * `object`.
   *
   * [#22161] What a miss costs at each site used to close every hint; it is
   * the ids' `os explain` entries now (one paragraph, every site), so a hint is
   * one remedy line.
   */
  const check = (
    target: string | undefined,
    where: string,
    path: string,
    subject: string,
    remedy = '',
    userTextOf?: UserTextParams,
    advisory = false,
  ) => {
    const name = strName(target);
    if (!name) return;
    if (isInterpolated(name)) return; // resolved at render time
    if (resolvable.has(name)) return; // ① own object, or one this artifact's packages[] provide
    if (isPlatformProvidedObjectName(name)) return; // ③ known platform object

    if (hasPlatformObjectPrefix(name)) {
      // ④ Platform-shaped, but no package we know of registers it.
      findings.push({
        severity: 'warning',
        rule: OBJECT_REFERENCE_UNREGISTERED_PLATFORM,
        where,
        path,
        ...(userTextOf ? { userTextParams: { ...userTextOf, object: name } } : {}),
        // [#22161] One verdict sentence; the resolution ladder, where the
        // registry comes from and why this rung only advises is
        // `os explain object-reference-unregistered-platform`.
        message:
          `${subject} "${name}" has a platform prefix, but no known package registers it and ` +
          `this stack does not define it, so it likely resolves to nothing.` +
          suggestName(name, PLATFORM_NAMES),
        hint:
          remedy ||
          'Check the spelling against the object the providing package registers ("sys_approval_request", ' +
            'not the removed "sys_approval_process"), or ignore this if a third-party package provides it',
      });
      return;
    }

    // ② Unprefixed and unresolved — a stack's own objects are namespace-
    // prefixed and present here, so there is no legitimate elsewhere.
    // [#35143] Except where the caller says this stack cannot know (a flow
    // node judged with no closure and no whole collection): a dependency
    // package may define the name, so the miss is advised with that hedge.
    if (advisory) {
      findings.push({
        severity: 'warning',
        rule: OBJECT_REFERENCE_UNKNOWN,
        where,
        path,
        message:
          `${subject} "${name}" is not defined by this stack. If no installed package defines it, ` +
          'the step fails the run every time it executes.' +
          suggestName(name, resolvable),
        hint:
          'Point it at an object this stack defines, or declare the package that defines it in the manifest\'s ' +
          '`dependencies`; ignore this if a declared dependency does',
      });
      return;
    }
    // [#48266] The package's own object, still a draft: publish it, and no
    // dependency is missing. The path's root collection is the item that binds
    // it (`datasets[0].object` is a dataset), which is what the author publishes.
    const draft = closure && ownDraftObjectWords(name, closure, pluralToSingular(path.slice(0, path.indexOf('['))));
    if (draft) {
      findings.push({
        severity: 'error',
        rule: OBJECT_REFERENCE_UNKNOWN,
        where,
        path,
        message: `${subject} is "${name}", ${draft.is}.`,
        hint: draft.hint,
      });
      return;
    }
    findings.push({
      severity: 'error',
      rule: OBJECT_REFERENCE_UNKNOWN,
      where,
      path,
      message:
        `${subject} "${name}" resolves to no object defined in this stack. ` +
        `The reference is inert at runtime — nothing reports the miss.` +
        suggestName(name, resolvable),
      // [#22161] One remedy line. The verdict's "Did you mean" names the
      // nearest object this stack or its artifact provides, so the whole list
      // is not echoed. [#27827] Under a stated closure the stack IS the
      // closure, so the generic line becomes the closure prescription the flow
      // and view doors print (ADR-0141 D1); a site's own sharper remedy still
      // wins.
      hint:
        remedy ||
        (closure
          ? closureDependencyRemedy(name, closure.packageId, 'point it at an object inside that closure')
          : 'Point it at one of this stack\'s objects, or at a platform object by its full name (the platform ' +
            'user object is "sys_user", not "user")'),
    });
  };

  // ── Object fields → relationship targets (#16611) ──
  // The reference site every record form depends on, and the last one on this
  // rule's list to be enrolled. Measured on 17.3.0: `os validate`, `os lint`
  // and `os build` all exited 0 on `Field.lookup('zzz_object_that_does_not_exist')`
  // — `defineStack`'s `validateCrossReferences` never read a field, and the
  // `relationship/missing-reference` lint asks only whether the key is
  // PRESENT. The same ladder as every other site here: an unprefixed miss is
  // the typo class and gates; a platform-shaped miss no package registers
  // advises.
  //
  // `objectExtensions[].fields` is deliberately NOT walked here, on a build. The
  // publish door, which sees every object the deployment holds, judges the
  // written extension below (#46695). An extension exists
  // to add fields to an object ANOTHER package owns, and the package it owns it
  // from is routinely one this artifact does NOT carry — a platform object, an
  // official plugin's, another product's. `resolvable` covers the packages in
  // THIS artifact and nothing beyond it, so judging an extension here would
  // refuse the legitimate cross-ARTIFACT case by the rule that exists to catch
  // the typo. That case's declared escape (resolution against declared manifest
  // dependencies) is its own card; ⛔ not an authored marker on the field.
  //
  // A relationship target is the one site here where another package's object
  // is a design, not a typo: a child object of an extension package points at
  // the object it extends. A build resolves that name only when the owning
  // package is in the same artifact (ADR-0130 D4), and reads no manifest
  // `dependencies` (ADR-0141 D1), so on a build the remedy names that route
  // beside the generic one, inside the one-line ceiling. Under a closure, or against the whole served
  // collection, the generic line and the closure prescription stay as they
  // are, and so does the platform-shaped rung's own hint.
  const relationshipRemedy =
    !closure && options.wholeCollection !== true
      ? 'Point it at an object of this stack or the platform ("sys_user", not "user"), or build the packages as ' +
        'one artifact: composeStacks(stacks, { manifest: \'preserve\' }); `dependencies` does not resolve it'
      : '';
  for (let oi = 0; oi < objects.length; oi++) {
    const obj = objects[oi];
    if (!obj || typeof obj !== 'object') continue;
    const objName = strName(obj.name) ?? `#${oi}`;
    const fields = recordsOf(obj.fields);
    for (let fi = 0; fi < fields.length; fi++) {
      const field = fields[fi];
      const type = strName(field.type);
      if (!type || !RELATIONSHIP_TARGET_FIELD_TYPES.has(type)) continue;
      const fieldName = strName(field.name) ?? `#${fi}`;
      // [#18550] Through the ONE arbiter. `strName` gave an unreadable carrier
      // the same answer as an absent one, and `check` returns early on
      // `undefined` — so the field that most needs a target reported NOTHING:
      // not `relationship/missing-reference` (the target is not missing), and
      // not this rule's unknown-object error either. Absence still answers
      // `undefined` and this rule still, deliberately, says nothing about it —
      // an absent target is `field/relationship-without-reference`'s subject,
      // not this rule's. An unreadable carrier still REFUSES:
      // `referenceTargetOf` reads it through `referenceCarrierOf` first.
      //
      // [#19289] The whole FIELD is passed through and the arbiter is
      // `referenceTargetOf`. `RELATIONSHIP_TARGET_FIELD_TYPES` admits `user`,
      // so this rule DOES ask the target question about a `user` field — and
      // answered it from the carrier, which for that type is not the target
      // (`IMPLICIT_REFERENCE_TARGETS`: a CONSTANT OF THE TYPE). The OUTPUT was
      // right for the wrong reason: a spec-complete `{ type: 'user' }` field
      // answered `undefined` and `check` returned early, so the two legal
      // spellings of one fully-specified field — with `reference: 'sys_user'`
      // and without — took different paths to the same silence. They now take
      // the same path: the target resolves to `sys_user`, which
      // `isPlatformProvidedObjectName` admits at rung ③. ⛔ No new finding is
      // produced for either spelling; what ends is the latent misread waiting
      // for the day absence stops returning early.
      const target = referenceTargetOf(field);
      check(
        target,
        `object "${objName}" · field "${fieldName}"`,
        `objects[${oi}].fields.${fieldName}.reference`,
        `${type} target`,
        hasPlatformObjectPrefix(strName(target) ?? '') ? '' : relationshipRemedy,
      );
    }
  }

  // ── The written extension's fields → is the target there, and declared? (#46695, #46731) ──
  const extensionWrite = options.extensionWrite;
  if (extensionWrite) {
    recordsOf(stack.objectExtensions).forEach((ext, ei) => {
      findings.push(...refusedFieldTargets(ext.fields, extensionWrite, extensionWrite.deploymentObjectNames ?? ownObjects, {
        where: `object "${strName(ext.extend) ?? '?'}" · objectExtensions[${ei}]`,
        path: `objectExtensions[${ei}]`,
        packageId: closure?.packageId,
      }));
    });
  }

  // ── View containers → the container's own `object` (#20216) ──
  // `ViewSchema.object` is `z.string()`, and nothing resolved it: `defineStack`'s
  // `validateCrossReferences` reads a container's `list.data` / `form.data`
  // bindings, never the container's own key. Yet that key is the one the
  // runtime indexes by — `getViewsByObject()` / `GET /meta/view?object=` match a
  // view's `object` against the object asked for — so a container bound to a
  // name no object carries is never found for ANY object. Measured at the
  // public door with this leg disabled: `os validate` printed "Validation
  // passed" and exited 0, saying nothing about the view, on
  // `object: 'order_line'` in a project whose object is
  // `my_app_order_line`. That is exactly the shape `os generate view` wrote in
  // every namespaced project until its template learned the prefix, and any
  // hand or AI author can still write it.
  //
  // The same ladder and the same `resolvable` set as the relationship leg above:
  // this stack's objects plus what its `packages[]` provide (rung ①), a known
  // platform object (rung ③), a platform-shaped miss advises (rung ④), and an
  // unprefixed miss is the typo class and gates (rung ②).
  //
  // The one thing this leg adds is the namespace prescription. The dominant
  // miss is not a typo but a MISSING PREFIX — ADR-0028 names every object
  // `${manifest.namespace}_${shortName}`, and the short name is what an author
  // naturally types — so when exactly that prefixed spelling is declared, the
  // hint says so by name rather than leaving the author to infer it from the
  // edit-distance suggestion.
  //
  // ⛔ A container with no `object` is not judged here: its binding then falls
  // back to `list.data.object` / `form.data.object` / its `name`
  // (`deriveViewContainerObject`), which is a different reference with its own
  // owner. ⛔ Nor is a runtime-authored container — that is the runtime's door,
  // and this member does not run on a `view` write (`REFERENCE_INTEGRITY_RULES`).
  const namespace = strName((stack.manifest as AnyRec | undefined)?.namespace);
  const views = recordsOf(stack.views);
  for (let vi = 0; vi < views.length; vi++) {
    const view = views[vi];
    const bound = strName(view.object);
    if (!bound) continue;
    const prefixed = namespace ? `${namespace}_${bound}` : undefined;
    const namespaceHint =
      prefixed && !bound.startsWith(`${namespace}_`) && resolvable.has(prefixed)
        ? `Object names carry the package namespace prefix (manifest.namespace "${namespace}"): ` +
          `write "${prefixed}", not "${bound}".`
        : '';
    check(
      bound,
      `view ${strName(view.name) ? `"${strName(view.name)}"` : `#${vi}`}`,
      `views[${vi}].object`,
      'view container object',
      namespaceHint,
    );
  }

  // ── Actions (global + object-embedded) → param object targets ──
  const checkActionParams = (action: AnyRec, actionPath: string, actionLabel: string) => {
    const params = recordsOf(action.params);
    for (let pi = 0; pi < params.length; pi++) {
      const param = params[pi];
      if (!param || typeof param !== 'object') continue;
      const paramLabel = strName(param.name) ?? strName(param.field) ?? `#${pi}`;
      const where = `${actionLabel} · param "${paramLabel}"`;
      // [#18550] Same arbiter, same split. The carrier here is
      // `ActionParamSchema.reference`, whose own docblock says the key name
      // "deliberately mirrors `FieldSchema.reference` so the same spelling"
      // carries the target object's name — one contract, so one reader.
      //
      // ⛔ [#19289] This site STAYS on the carrier, and the census judged it
      // rather than missing it. A param is NOT a field definition:
      // `ActionParamSchema.type` is OPTIONAL, because a field-backed param
      // inherits its type from the referenced field at runtime — "not visible
      // at parse time", as that schema's own refinement comment says. So the
      // target question is UNANSWERABLE from a param alone, and asking it
      // discards every carrier whose param declares no type.
      //
      // Measured, ⛔ not reasoned: swapping this one arbiter deleted a live
      // check. `reference-integrity-suite.test.ts` holds a corpus param
      // `{ name: 'owner', reference: 'user' }` — no `type`, and `user` is the
      // classic miss for `sys_user` — and `object-reference-unknown` vanished
      // from the suite's findings entirely. Nothing is owed here either way: a
      // `user` param that omits the carrier already produces NO finding,
      // because `check` returns early on absence.
      check(
        referenceCarrierOf({ reference: param.reference }, 'validate-object-references action param target'),
        where,
        `${actionPath}.params[${pi}].reference`,
        'record-picker target',
      );
      check(
        strName(param.objectOverride),
        where,
        `${actionPath}.params[${pi}].objectOverride`,
        'field-backed param object',
      );
    }
  };

  const globalActions = recordsOf(stack.actions);
  for (let ai = 0; ai < globalActions.length; ai++) {
    const action = globalActions[ai];
    if (!action || typeof action !== 'object') continue;
    checkActionParams(action, `actions[${ai}]`, `action "${strName(action.name) ?? `#${ai}`}"`);
  }

  for (let oi = 0; oi < objects.length; oi++) {
    const obj = objects[oi];
    if (!obj || typeof obj !== 'object') continue;
    const objName = strName(obj.name) ?? `#${oi}`;
    const objActions = recordsOf(obj.actions);
    for (let ai = 0; ai < objActions.length; ai++) {
      const action = objActions[ai];
      if (!action || typeof action !== 'object') continue;
      checkActionParams(
        action,
        `objects[${oi}].actions[${ai}]`,
        `object "${objName}" · action "${strName(action.name) ?? `#${ai}`}"`,
      );
    }
  }

  // ── Dashboard global filters → optionsFrom.object ──
  const dashboards = recordsOf(stack.dashboards);
  for (let di = 0; di < dashboards.length; di++) {
    const dash = dashboards[di];
    if (!dash || typeof dash !== 'object') continue;
    const dashName = strName(dash.name) ?? `#${di}`;
    const filters = recordsOf(dash.globalFilters);
    for (let fi = 0; fi < filters.length; fi++) {
      const filter = filters[fi];
      if (!filter || typeof filter !== 'object') continue;
      const optionsFrom = filter.optionsFrom as AnyRec | undefined;
      if (!optionsFrom || typeof optionsFrom !== 'object') continue;
      check(
        strName(optionsFrom.object),
        `dashboard "${dashName}" · filter "${strName(filter.name) ?? `#${fi}`}"`,
        `dashboards[${di}].globalFilters[${fi}].optionsFrom.object`,
        'filter options source',
      );
    }
  }

  // ── ADR-0021 datasets → the base object (#14105) ──
  // `DatasetSchema.object` is `z.string()`, so nothing resolved it: a dataset
  // over an object that does not exist passed `objectstack validate` at exit 0
  // and `build` wrote it into `dist/objectstack.json` (measured on 17.2.0). It
  // belongs on THIS rule rather than beside the dataset field checks
  // (`validate-dataset-references.ts`) because the reference is an object NAME,
  // and the severity ladder above is the whole reason: the platform's own
  // `system.datasets.ts` declares five datasets over `sys_*` objects, three of
  // which live in packages a stack compiling plugin-auth alone cannot see. All
  // five resolve through `PLATFORM_PROVIDED_OBJECT_NAMES` (rung ③); a local
  // "not in this stack ⇒ error" check would have reported every one of them.
  const datasets = recordsOf(stack.datasets);
  for (let dsi = 0; dsi < datasets.length; dsi++) {
    const ds = datasets[dsi];
    if (!ds || typeof ds !== 'object') continue;
    const dsName = strName(ds.name) ?? `#${dsi}`;
    check(
      strName(ds.object),
      `dataset "${dsName}"`,
      `datasets[${dsi}].object`,
      'dataset base object',
      '',
      // The object resolves to nothing installed, so it has no label: the
      // sentence shows its API name, the name it asks the reader to check.
      { dataset: userTextName(ds, dsName) },
    );
  }

  // ── [#35143] Seeds, flow nodes and actions → the object they are bound to ──
  // Three bindings that name the object a write lands on, so a miss is not a
  // degraded control but work that never happens:
  //
  //  - a seed dataset's `object`. `defineStack` refuses an unprefixed miss
  //    already, but answers a platform-prefixed name by its prefix alone
  //    (`isPlatformObjectName`), so `sys_nothing_here` built clean. The seed
  //    load looks the object up, finds none and loads no record of it. This
  //    site is the CLI's: at the runtime `seed` door the save door's own
  //    refusal (#34864) answers it, so the member does not run there.
  //  - a flow node's `config.objectName` — `get_record`, `create_record`,
  //    `update_record`, `delete_record`, and a `screen` that renders an
  //    object's form. Nothing resolved it at all: when no installed package
  //    defines the name either, the step reaches the engine with a name no
  //    object carries and fails the run every time it executes. Advised on
  //    the CLI, refused at the door (`flowNodeAdvisory` below). The
  //    START node's `objectName` is `flow-trigger-unknown-object`'s subject
  //    (`validate-flow-trigger-readiness.ts`) and is not read here.
  //  - a standalone action's `objectName`, the object `defineStack` folds it
  //    into and the runtime keys its dispatch by. `defineStack` refuses a miss
  //    on the CLI; at the runtime `action` publish door nothing did, and the
  //    action registered against no object, so no list or record page carries
  //    it and its object route answers 404.
  //
  // The same ladder as every site above, with one addition: an object this
  // stack EXTENDS (`objectExtensions[].extend`) resolves, because the stack's
  // own metadata says the object exists in another package — the exemption
  // `defineStack` already grants an action's `objectName` for the same reason.
  // An embedded action (`objects[].actions[]`) is bound by the object it is
  // written on and is not read.
  const extended = new Set<string>();
  for (const ext of recordsOf(stack.objectExtensions)) {
    const n = strName(ext.extend);
    if (n) extended.add(n);
  }
  // An empty object set with no closure in force is not a verdict, as at the
  // list-view member (#24668): no deployment serves zero objects, so a runtime
  // host that hands none over supplied no universe, and an app that declares
  // none binds objects its dependencies own. Under a stated closure an empty
  // set is still a verdict (#24563): every binding is then outside it.
  // [#45158] An object only the top level declares resolves a name; it does not
  // make a package that declares none one that owns every object it binds.
  const noUniverse = !closure && ownObjects.size === 0
    && artifactProvidedObjectNames(withoutTopLevelContext(stack)).length === 0;
  const checkBound = (
    target: string | undefined, where: string, path: string, subject: string, advisory = false, remedy = '',
  ) => {
    if (noUniverse) return;
    const name = strName(target);
    if (name && extended.has(name)) return;
    check(name, where, path, subject, remedy, undefined, advisory);
  };
  // [#35143] A flow node's miss is refused only where this stack is enough to
  // know: under a stated closure, or against the whole served collection. On
  // the CLI a dependency package the build cannot see may define the name,
  // so it is advised there — `flow-trigger-unknown-object`'s split (#24669).
  // The seed and action sites keep the error: `defineStack` refuses the same
  // misses on the CLI already.
  const flowNodeAdvisory = !closure && options.wholeCollection !== true;

  const seeds = Array.isArray(stack.data) ? (stack.data as unknown[]) : [];
  for (let si = 0; si < seeds.length; si++) {
    const seed = seeds[si];
    if (!seed || typeof seed !== 'object') continue;
    checkBound(strName((seed as AnyRec).object), `seed #${si}`, `data[${si}].object`, 'seed object');
  }

  const flows = recordsOf(stack.flows);
  for (let fi = 0; fi < flows.length; fi++) {
    const flow = flows[fi];
    const flowName = strName(flow.name) ?? `#${fi}`;
    for (const { node, path } of walkFlowNodes(flow, `flows[${fi}]`)) {
      if (typeof node.type !== 'string' || !OBJECT_BOUND_FLOW_NODE_TYPES.has(node.type)) continue;
      const config = node.config;
      if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
      checkBound(
        strName((config as AnyRec).objectName),
        `flow "${flowName}" · node "${strName(node.label) ?? strName(node.id) ?? '?'}"`,
        `${path}.config.objectName`,
        `${node.type} object`,
        flowNodeAdvisory,
      );
    }
  }

  for (let ai = 0; ai < globalActions.length; ai++) {
    const action = globalActions[ai];
    if (!action || typeof action !== 'object') continue;
    checkBound(
      strName(action.objectName),
      `action "${strName(action.name) ?? `#${ai}`}"`,
      `actions[${ai}].objectName`,
      'action object',
      false,
      action.objectName === OBJECT_LESS_ACTION_KEY ? OBJECT_LESS_ACTION_REMEDY : '',
    );
  }

  // ── Action answers → `recordLink.object` (#46181) ──
  // `resultDialog.fields` and `preflight.fields` are one row contract, a field
  // or a table column naming the record its text opens. The console draws a
  // link only for an object it serves the reader, so a name nothing defines
  // reads as "this person may not open it" and the text stays plain. Bound the
  // way the sites above are: a link into an object this stack extends is a
  // design, and no object universe is no verdict.
  const checkRecordLinks = (action: AnyRec, actionPath: string, actionLabel: string) => {
    for (const block of ['resultDialog', 'preflight'] as const) {
      const rows = recordsOf((action[block] as AnyRec | null | undefined)?.fields);
      const checkRow = (row: AnyRec, path: string, label: string) => checkBound(
        strName((row.recordLink as AnyRec | null | undefined)?.object),
        `${actionLabel} · ${block} ${label}`,
        `${path}.recordLink.object`,
        'record link object',
      );
      rows.forEach((row, ri) => {
        const rowPath = `${actionPath}.${block}.fields[${ri}]`;
        const label = `field "${strName(row.path) ?? `#${ri}`}"`;
        checkRow(row, rowPath, label);
        recordsOf(row.columns).forEach((column, ci) => {
          checkRow(column, `${rowPath}.columns[${ci}]`, `${label} · column "${strName(column.path) ?? `#${ci}`}"`);
        });
      });
    }
  };
  globalActions.forEach((action, ai) => {
    checkRecordLinks(action, `actions[${ai}]`, `action "${strName(action.name) ?? `#${ai}`}"`);
  });
  objects.forEach((obj, oi) => {
    recordsOf(obj.actions).forEach((action, ai) => {
      checkRecordLinks(
        action,
        `objects[${oi}].actions[${ai}]`,
        `object "${strName(obj.name) ?? `#${oi}`}" · action "${strName(action.name) ?? `#${ai}`}"`,
      );
    });
  });

  // ── App navigation → requiresObject gates (and gated objectName) ──
  const apps = recordsOf(stack.apps);
  for (let ai = 0; ai < apps.length; ai++) {
    const app = apps[ai];
    if (!app || typeof app !== 'object') continue;
    const appName = strName(app.name) ?? `#${ai}`;

    const walkNav = (items: unknown, basePath: string) => {
      const navItems = recordsOf(items);
      for (let ni = 0; ni < navItems.length; ni++) {
        const nav = navItems[ni];
        if (!nav || typeof nav !== 'object') continue;
        const navId = strName(nav.id) ?? `#${ni}`;
        const where = `app "${appName}" · nav "${navId}"`;
        const navPath = `${basePath}[${ni}]`;

        check(
          strName(nav.requiresObject),
          where,
          `${navPath}.requiresObject`,
          'capability gate object',
        );

        // A nav target exempted from the `defineStack` throw by `requiresObject`
        // still deserves an advisory when nothing known provides it.
        if (nav.requiresObject && strName(nav.objectName)) {
          check(
            strName(nav.objectName),
            where,
            `${navPath}.objectName`,
            'navigation target',
          );
        }

        if (Array.isArray(nav.children)) walkNav(nav.children, `${navPath}.children`);
      }
    };

    walkNav(app.navigation, `apps[${ai}].navigation`);
    const areas = recordsOf(app.areas);
    for (let ri = 0; ri < areas.length; ri++) {
      walkNav(areas[ri]?.navigation, `apps[${ai}].areas[${ri}].navigation`);
    }
  }

  return findings;
}
