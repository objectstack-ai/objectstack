// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time lint for VIEW REFERENCES — closes the gap where a form action can
 * point at the wrong view and only fail at runtime (a blank/broken form, or a
 * silent no-op submit). This shifts objectui's runtime `viewKind` guard left to
 * the build, where the author — very often an AI generating templates —
 * discovers the mistake on `os compile` instead of when an end user clicks.
 *
 * Severity follows the broken/fragile split, tuned so upgrading does NOT break
 * existing apps that merely have a colliding key — only a high-confidence,
 * genuinely-broken reference fails the build:
 *
 *   view-ref-form-target-kind — ERROR (fails the build)
 *     A `type:'form'` action whose `target` resolves to an existing LIST view
 *     opens a blank form (and a submit can silently no-op) at runtime. This is
 *     the concrete #2554 breakage and is high-confidence, so it fails the build.
 *
 *   view-key-collision (#2554) — WARNING
 *     A container's views share one `<object>.<key>` namespace during expansion,
 *     and the default `list` implicitly claims `<object>.default`. A colliding
 *     key is renamed (`<object>.<key>` → `<object>.<key>_2`) so the registry key
 *     stays unique. The rename alone is only *fragile* — it breaks something only
 *     if that name is referenced — so it warns rather than failing the build.
 *
 *   view-ref-form-target-missing — WARNING
 *     A `type:'form'` target that resolves to no form is probably a typo, but it
 *     may also be a form another package ships, so it warns rather than risk a
 *     false-positive build failure.
 *
 *   A target equal to the `name` of an authored `forms:` item (ADR-0159)
 *   resolves, and neither rule above fires on it: the console's form page
 *   reads `/meta/form/<target>` by that exact name, and the by-name `form`
 *   read (ADR-0159 D5) answers it from the item, whatever views share the
 *   name. The items are read through `stackForms`, the one walk every
 *   `form` rule shares; a target that is neither still warns. From protocol 19
 *   a `forms:` item is the ONLY form a target can open: a view holds lists
 *   only, so a form a container still carries (the parse refuses it) satisfies
 *   no target here.
 *
 *   view-ref-nav-view-missing — ERROR (fails the build), or WARNING where the
 *   object's owner is a package this lint cannot read
 *     An app navigation entry whose `viewName` resolves to no list view on its
 *     own object. See the section below — this is the SECOND door into the same
 *     `listViews` namespace the two rules above guard, and the more travelled one.
 *
 * Deliberately conservative to keep false positives near zero: only `type:'form'`
 * targets are checked (the one type that unambiguously names a form),
 * interpolated targets (`${…}`) are skipped as non-static, and non-qualified
 * targets (no `.`) are treated as opaque handler/modal refs rather than view
 * references.
 *
 * ## The navigation door (`view-ref-nav-view-missing`)
 *
 * A form action target is one way to name a view; an app's navigation is the
 * other, and it is the one an end user travels every day. `ObjectNavItemSchema`
 * documents `viewName` as *"Default list view to open. When omitted, the console
 * opens the object's default list view, else its first declared list view"* —
 * and an unresolvable name does not fail, it **falls back** to that same view.
 * Measured end to end:
 * mutating a real app's `viewName` to a name nothing declares leaves
 * `os validate --json` reporting `valid: true`, and `os build` green.
 *
 * What the author gets instead is a nav entry that keeps its authored label and
 * icon and opens a different view — a "Schedule" entry that opens the plain
 * grid. The runtime does notice: objectui's `ObjectView` calls the shared
 * `resolveViewId` matcher and, on a miss, `console.warn`s and falls back to
 * `defaultViewId || views[0]`. A browser-console warning is not an author-time
 * signal, which is why the check belongs here. The decay mode is worse than the
 * typo mode: renaming a list view silently degrades every nav entry pointing at
 * it, with every gate green and the diff reading correctly in review.
 *
 * **Resolution mirrors the runtime matcher exactly** (`resolveViewId` in
 * objectui's `@object-ui/core`), all three directions: exact id, short name
 * retried as `<object>.<name>`, and qualified name retried with the
 * `<object>.` prefix stripped. Reimplementing a *stricter* match here would red
 * names that work at runtime; a looser one would bless names that do not. The
 * `'all'` of the schema's doc line is not magic in that matcher either — it
 * resolves only when the object actually declares it — so this rule does not
 * special-case it.
 *
 * ERROR rather than the sibling's WARNING, because the false-positive vector
 * that made `view-ref-form-target-missing` advisory is closed by construction
 * here: the rule fires only when it has already collected a NON-EMPTY list-view
 * namespace for that object out of this stack. If no part of the artifact gives
 * the object a list view this lint could expand, the entry is skipped rather
 * than guessed at. What remains outside its knowledge is a runtime-SAVED view
 * (`savedViews` in `ObjectView`), which no author-time pass over declared
 * metadata can see — the same boundary every rule in this suite has.
 *
 * ## An object another package owns
 *
 * A stack may give list views to an object it does not define, and an entry on
 * such an object has to carry `requiresObject`. The object's owner may ship
 * lists of its own, so the verdict depends on whether those are known:
 *
 *   - an object the artifact declares, or one of this repository's platform
 *     objects (`platformObjectListViews`): the owner's lists are known and
 *     resolve, so a miss is an ERROR like any other;
 *   - any other package's object, the cloud runtime's included: a miss is a
 *     WARNING that says the owner may declare the name.
 *
 * `requiresObject` is therefore no exemption here. It says where the object
 * comes from, never that the view name is right.
 *
 * ## What a name may resolve against: the whole artifact
 *
 * A stack with `packages[]` (ADR-0130 D4) serves the views and forms of every
 * package, whichever package names them, so both doors read those of each body
 * beside the stack's own. The CLI's per-package run is why: it hands this rule
 * one package, and a menu entry on a list a sibling package gives the same
 * object was refused with that package's own lists as the only right ones.
 * ⛔ Context only. A collision, a form target and a navigation entry are judged
 * where the stack in hand declares them, and a sibling's are judged in its own
 * run. ⛔ Nor is it asked whether the package may use the sibling: this rule
 * answers "does the artifact hold this name", as `validate-object-references`
 * does for the object beside it, and reads no `dependencies`.
 */

import { expandViewContainerWithDiagnostics, isAggregatedViewContainer } from '@objectstack/spec';
import { packagesOf, recordsOf, suggestName } from './object-graph.js';
import { platformObjectListViews } from './platform-object-list-views.js';
import { stackForms } from './validate-form-items.js';

export interface ViewRefFinding {
  where: string;
  message: string;
  hint: string;
  rule: string;
  severity: 'error' | 'warning';
}

type AnyRec = Record<string, any>;

export const VIEW_KEY_COLLISION = 'view-key-collision';
export const VIEW_REF_FORM_TARGET_MISSING = 'view-ref-form-target-missing';
export const VIEW_REF_FORM_TARGET_KIND = 'view-ref-form-target-kind';
export const VIEW_REF_NAV_VIEW_MISSING = 'view-ref-nav-view-missing';

/**
 * An interpolated name resolves at render time — the same conservative
 * exemption `validate-nav-target-refs` and `validate-object-references` use to
 * keep false positives near zero (ADR-0072 D1).
 */
const isInterpolated = (s: string): boolean => s.includes('${') || s.includes('{');

/**
 * Resolve a requested view name against an object's actual view ids, in all
 * three directions objectui's `resolveViewId` accepts. Kept deliberately in
 * lock-step with that matcher (`@object-ui/core`, objectstack#2217): a name
 * this returns false for is a name the runtime falls back on.
 */
function resolvesViewId(requested: string, ids: ReadonlySet<string>, object: string): boolean {
  if (ids.has(requested)) return true;
  const prefix = `${object}.`;
  if (!requested.includes('.') && ids.has(prefix + requested)) return true;
  if (requested.startsWith(prefix) && ids.has(requested.slice(prefix.length))) return true;
  return false;
}

/** The short, author-facing spelling of an expanded view id (`task.mine` → `mine`). */
const shortViewName = (id: string, object: string): string =>
  id.startsWith(`${object}.`) ? id.slice(object.length + 1) : id;

/**
 * [#22161] An object's list views for a one-line verdict: sorted, at most
 * three, then `(and N more)` — the `fix:` line's `Did you mean` names the
 * nearest one wherever it sorts.
 */
function viewRoster(names: readonly string[]): string {
  const sorted = [...names].sort();
  const shown = sorted.slice(0, 3).join(', ');
  return sorted.length > 3 ? `${shown} (and ${sorted.length - 3} more)` : shown;
}

/** Pull the view-container slots out of an object definition (ADR-0017 nested
 *  "Object has-many View"). Absent slots stay undefined — the expander ignores
 *  them. */
function containerFromObject(obj: AnyRec): AnyRec {
  return { list: obj.list, form: obj.form, listViews: obj.listViews, formViews: obj.formViews };
}

/** Derive the object a top-level `defineView` container binds to. A container
 *  has no top-level `name`/`object`, so — exactly like the runtime loader's
 *  `resolveMetadataItemName('views', …)` — fall back to its inner default
 *  `list`/`form` data source. Kept in lock-step with that resolver so the lint's
 *  expansion keys match the ones the engine actually registers. */
function viewContainerObjectName(item: AnyRec): string | undefined {
  if (typeof item.name === 'string' && item.name) return item.name;
  if (typeof item.id === 'string' && item.id) return item.id;
  if (typeof item.object === 'string' && item.object) return item.object;
  if (typeof item.list?.data?.object === 'string') return item.list.data.object;
  if (typeof item.form?.data?.object === 'string') return item.form.data.object;
  return undefined;
}

export function lintViewRefs(stack: AnyRec): ViewRefFinding[] {
  const findings: ViewRefFinding[] = [];

  // Expanded view name -> the kind(s) registered under it. A Set (not a scalar)
  // so the target check stays correct even if a list and a form ever share a
  // name — a form target is satisfied iff `form` is among the kinds.
  const viewKinds = new Map<string, Set<'list' | 'form'>>();
  const indexKind = (name: string, kind: 'list' | 'form') => {
    let s = viewKinds.get(name);
    if (!s) viewKinds.set(name, (s = new Set()));
    s.add(kind);
  };

  // Per-object view ids, split by kind — what a navigation `viewName` resolves
  // against. Kept beside `viewKinds` (which is keyed by expanded name alone)
  // because navigation names a view WITHIN one object's namespace, so the
  // owning object is part of the question.
  const listViewIds = new Map<string, Set<string>>();
  const formViewIds = new Map<string, Set<string>>();
  const indexForObject = (object: string, name: string, kind: 'list' | 'form') => {
    const m = kind === 'list' ? listViewIds : formViewIds;
    let s = m.get(object);
    if (!s) m.set(object, (s = new Set()));
    s.add(name);
  };

  /** The object an already-expanded, independent ViewItem binds to. */
  const independentViewObject = (v: AnyRec): string | undefined => {
    for (const c of [v.object, v.objectName, v.data?.object, v.list?.data?.object]) {
      if (typeof c === 'string' && c) return c;
    }
    return undefined;
  };

  type Collision = ReturnType<typeof expandViewContainerWithDiagnostics>['collisions'][number];

  /** Index every list view one body declares; answers its containers' collisions. */
  const indexListViews = (body: AnyRec): Array<{ object: string; collisions: readonly Collision[] }> => {
    // 1) Gather every aggregated container: top-level `views` + object-nested.
    const containers: Array<{ object: string; container: AnyRec }> = [];
    for (const v of recordsOf(body.views)) {
      if (v.viewKind) {
        // Already an independent, expanded ViewItem — index it directly. [ADR-0159
        // D7] A `viewKind: 'form'` item is a retired shape the parse refuses; it
        // is no view a navigation entry can open and no form a target can.
        if (v.viewKind !== 'form' && typeof v.name === 'string') {
          indexKind(v.name, 'list');
          const owner = independentViewObject(v);
          if (owner) indexForObject(owner, v.name, 'list');
        }
        continue;
      }
      if (!isAggregatedViewContainer(v)) continue;
      const object = viewContainerObjectName(v);
      if (object) containers.push({ object, container: v });
    }
    for (const obj of recordsOf(body.objects)) {
      const object = typeof obj.name === 'string' ? obj.name : undefined;
      if (!object) continue;
      if (obj.list || obj.form || obj.listViews || obj.formViews) {
        containers.push({ object, container: containerFromObject(obj) });
      }
    }

    // 2) Expand each container and index the names it produces.
    return containers.map(({ object, container }) => {
      const { items, collisions } = expandViewContainerWithDiagnostics(object, container);
      for (const it of items) {
        // [ADR-0159 D7] The expander still reads a form out of a container that
        // carries one (a retired slot the parse refuses). It is served as no
        // form from protocol 19, so it is indexed as neither kind.
        if (it.viewKind !== 'list') continue;
        indexKind(it.name, 'list');
        // Index under the item's OWN object (`it.object`), not the container's —
        // they are the same here, but the expander is the authority on which
        // object a produced item belongs to.
        indexForObject(it.object ?? object, it.name, 'list');
      }
      return { object, collisions };
    });
  };

  // [ADR-0159 D1/D5] The names the authored `form` items are served under —
  // the exact name a form target must equal for the console's form page.
  const formItemNames = new Set<string>();
  const indexForms = (body: AnyRec) => {
    for (const form of stackForms(body)) {
      if (form.definedIn !== 'form') continue;
      formItemNames.add(form.name);
      // The same item under its own object: what tells a navigation entry that
      // the name it carries is a form's, not a list view's.
      indexKind(form.name, 'form');
      if (form.object) indexForObject(form.object, form.name, 'form');
    }
  };

  // The stack in hand: its collisions are judged.
  for (const { object, collisions } of indexListViews(stack)) {
    for (const col of collisions) {
      // [ADR-0159 D7] Only a list view's rename moves a reference: the form the
      // expander reads out of a retired container slot is served as no form
      // from protocol 19, so nothing resolves through the name it lost.
      if (col.viewKind !== 'list') continue;
      findings.push({
        where: `object '${object}' · view key '${col.key}'`,
        // [#22161] One verdict; the shared namespace and which references
        // resolve through it are `os explain` text.
        message:
          `View key collision: the ${col.viewKind} view '${col.requested}' was renamed to ` +
          `'${col.renamedTo}', so every reference to '${col.requested}' resolves to the OTHER view`,
        hint:
          `Give the ${col.viewKind} view a unique key — the default list implicitly claims '<object>.default'. ` +
          `Renaming key '${col.key}' fixes both this collision and any reference that targets it.`,
        rule: VIEW_KEY_COLLISION,
        severity: 'warning',
      });
    }
  }
  indexForms(stack);

  // [#45158] The objects a list another part of the artifact gives may be judged
  // on: those the stack in hand gives a list itself, and those whose owner's
  // lists are known, because the artifact or the platform declares the object.
  // Another package may give any other object lists this run cannot see.
  const ownListObjects = new Set(listViewIds.keys());
  const artifactObjects = new Set<string>();
  for (const body of [stack, ...packagesOf(stack).map((entry) => entry.manifest)]) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    for (const obj of recordsOf((body as AnyRec).objects)) if (typeof obj.name === 'string') artifactObjects.add(obj.name);
  }

  // Every package body of its artifact: names to resolve against, nothing to
  // judge (module header), so a body's collisions are dropped here.
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    indexListViews(body as AnyRec);
    indexForms(body as AnyRec);
  }

  // 3) Validate every `type:'form'` action target against the expanded view set.
  //    An action often appears BOTH top-level and nested under its object, so
  //    dedupe by (name, target): a shared action is reported once, not twice.
  const seenFormTargets = new Set<string>();
  const checkAction = (action: AnyRec, ownerObject?: string) => {
    if (!action || action.type !== 'form') return;
    const target = action.target;
    if (typeof target !== 'string' || !target) return;
    if (target.includes('${')) return; // dynamic interpolation — not statically resolvable
    if (!target.includes('.')) return; // non-qualified — treated as an opaque ref, not a view
    if (formItemNames.has(target)) return; // an authored `form` item: the by-name form read answers it

    const actionName = typeof action.name === 'string' ? action.name : '(unnamed)';
    const dedupeKey = `${actionName}\u0000${target}`;
    if (seenFormTargets.has(dedupeKey)) return;
    seenFormTargets.add(dedupeKey);
    const where = ownerObject ? `action '${actionName}' on object '${ownerObject}'` : `action '${actionName}'`;

    const kinds = viewKinds.get(target);
    if (!kinds) {
      findings.push({
        where,
        message:
          `Form action target '${target}' does not resolve to any form. A type:'form' action must point at ` +
          `an existing \`forms:\` item; at runtime this opens a blank/broken form.`,
        hint:
          `Check for a typo. Expected the exact name of a \`forms:\` item ('<object>.<key>'); a view holds ` +
          `lists only, so a form is never named through one.`,
        rule: VIEW_REF_FORM_TARGET_MISSING,
        severity: 'warning',
      });
      return;
    }
    if (!kinds.has('form')) {
      const actual = [...kinds].join('/');
      findings.push({
        where,
        message:
          `Form action target '${target}' resolves to a ${actual} view, not a form. Opening a ${actual} ` +
          `view through a form action renders an empty form (and a submit can silently no-op) at runtime.`,
        hint:
          `Point target at a form: the exact name of a \`forms:\` item ('<object>.<key>').`,
        rule: VIEW_REF_FORM_TARGET_KIND,
        severity: 'error',
      });
    }
  };

  // Object-nested first so the retained (deduped) finding keeps object context.
  for (const obj of recordsOf(stack.objects)) {
    const object = typeof obj.name === 'string' ? obj.name : undefined;
    for (const action of recordsOf(obj.actions)) checkAction(action, object);
  }
  for (const action of recordsOf(stack.actions)) checkAction(action);

  // 4) Validate every app-navigation `viewName` against its object's list views.
  //    The second door into the same `listViews` namespace as (3) — see the
  //    header. An entry is reported only when this stack, or a package of its
  //    artifact, actually declares list views for the object it names.
  const seenNavRefs = new Set<string>();
  const checkNavItem = (nav: AnyRec, appName: string) => {
    const objectName = typeof nav.objectName === 'string' ? nav.objectName : undefined;
    const viewName = typeof nav.viewName === 'string' ? nav.viewName : undefined;
    if (!objectName || !viewName) return;
    if (isInterpolated(viewName)) return; // resolved at render time — not static

    // `recordId` navigates straight to a record; the schema documents
    // `viewName` as IGNORED in that combination (and `app.test.ts` pins the
    // legacy pairing as tolerated), so the reference is not live.
    if (typeof nav.recordId === 'string' && nav.recordId) return;

    // Nothing collected for this object: it may live in another package, or
    // carry a container shape this lint could not expand. Indistinguishable
    // from a typo, so say nothing rather than guess.
    const declaredIds = listViewIds.get(objectName);
    if (!declaredIds || declaredIds.size === 0) return;

    // Whose lists the object has beside those: the module header, "An object
    // another package owns".
    const inArtifact = artifactObjects.has(objectName);
    const platformViews = platformObjectListViews(objectName);
    const ownerKnown = inArtifact || platformViews !== undefined;
    if (!ownerKnown && !ownListObjects.has(objectName)) return;

    const ids = new Set([...declaredIds, ...(platformViews ?? []).map((key) => `${objectName}.${key}`)]);
    if (resolvesViewId(viewName, ids, objectName)) return;

    // `requiresObject` is the author's word that another package provides the
    // object. Without it the entry claims the object for this stack.
    const ownerMayDeclare = !ownerKnown && !!nav.requiresObject;

    const navId =
      (typeof nav.id === 'string' && nav.id) || (typeof nav.label === 'string' && nav.label) || '(unnamed)';
    // JSON, not a delimiter-joined string: injective without needing a
    // separator byte that cannot appear in the parts.
    const dedupeKey = JSON.stringify([appName, navId, objectName, viewName]);
    if (seenNavRefs.has(dedupeKey)) return;
    seenNavRefs.add(dedupeKey);

    const available = [...ids].map((id) => shortViewName(id, objectName));
    const formIds = formViewIds.get(objectName);
    const isFormView = !!formIds && resolvesViewId(viewName, formIds, objectName);

    findings.push({
      where: `app '${appName}' · nav '${navId}'`,
      // [#22161] One verdict; how the name is matched and why the fallback is
      // silent are `os explain` text. The list views stay: they are the fix.
      message:
        `Navigation entry opens view '${viewName}' on object '${objectName}', which ` +
        (ownerMayDeclare ? 'this stack does not declare' : 'has no such list view') +
        (isFormView ? ` (the name resolves to a FORM)` : '') +
        (ownerMayDeclare
          ? `; unless the object's own package does, the default view opens`
          : `, so it opens the default view`) +
        `. List views: ${viewRoster(available)}`,
      hint:
        `Correct the name, declare '${viewName}' in ` +
        (inArtifact ? `the object's \`listViews\`` : `this stack's \`views\` for the object`) +
        `, or drop \`viewName\` to open the default view.` +
        (ownerMayDeclare ? ` Nothing to change when the package that owns '${objectName}' declares it.` : '') +
        (isFormView
          ? ` A form is reachable from a type:'form' action target, not from navigation.`
          : '') +
        suggestName(viewName, available),
      rule: VIEW_REF_NAV_VIEW_MISSING,
      severity: ownerMayDeclare ? 'warning' : 'error',
    });
  };

  const walkNav = (items: unknown, appName: string) => {
    if (!Array.isArray(items)) return;
    for (const raw of items) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const nav = raw as AnyRec;
      checkNavItem(nav, appName);
      // NOT gated on `type === 'group'`: an `object` nav item carries
      // `children` too, and a targeted child nested under one would be skipped
      // — the same reason `stack.zod.ts` and `validate-nav-target-refs` recurse
      // unconditionally.
      if (Array.isArray(nav.children)) walkNav(nav.children, appName);
    }
  };

  for (const [ai, app] of recordsOf(stack.apps).entries()) {
    const appName = typeof app.name === 'string' && app.name ? app.name : `#${ai}`;
    walkNav(app.navigation, appName);
    // `areas[]` is the other nav container; it was once skipped wholesale in
    // `stack.zod.ts`, so an areas-based app got no nav validation at all.
    for (const area of recordsOf(app.areas)) {
      walkNav(area.items, appName);
      walkNav(area.navigation, appName);
    }
  }

  return findings;
}
