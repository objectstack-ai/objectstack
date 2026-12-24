// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared view-container traversal (issue #6381) — the one descent from a
 * `views[]` entry down to the records that can actually carry `sections`.
 *
 * This walk had grown THREE independent implementations in this package, and
 * the same rung was measured missing twice in two consecutive issues. Both
 * times the traversal read only the container's own keys and therefore reported
 * clean on real app metadata, whose form sections sat one level down in the
 * container, where a walker that reads `views[0].sections` finds nothing.
 *
 *   - `validate-visibility-predicates.ts` — hole found by #6128, fixed by #6248.
 *   - `validate-form-layout.ts` — same hole, same rule family, found by #6251,
 *     fixed by copying #6248's walker verbatim one PR later.
 *   - `validate-translatable-sections.ts` — a third, independently written
 *     ladder (`collectViewSites`) that happened to agree on every rung that can
 *     hold a section.
 *
 * Copying the fixed walker was the cheapest move each time. The copy COUNT is
 * the argument for this file: with three, the next author fixes one of three,
 * and the two survivors keep the old verdict. `page-walk.ts` says the same
 * thing about page components (#3583) and is the model followed here.
 *
 * ## The ladder, rung by rung, and what the schema says about each
 *
 * From protocol 19 a form is its own metadata item and a `view` holds lists
 * only (ADR-0159 D7, D9: "the walker reads form items"). So the records that
 * can carry `sections` sit in two collections, and this file walks both:
 *
 *  - **A `forms[]` item** (`FormSchema`, `defineForm`): `name`, `object` and
 *    the form body at the top level, `sections` and `groups` (the legacy
 *    alias) included. {@link formItemSites} yields one site per item.
 *  - **A `views[]` entry**, in one of two shapes. A view CONTAINER
 *    (`ViewSchema`, a `strictObject` whose slots are `list` and `listViews`)
 *    carries no section of its own. A bare FORM VIEW (`FormViewSchema`), whose
 *    `sections` and `groups` sit at the top, is the `defineMetadataForm` shape
 *    the `*.metadata-form.ts` metadata-editing forms use.
 *    {@link viewContainerSites} yields the entry and its `listViews.<key>`.
 *
 * | collection | rung | `kind` | why it is walked |
 * | --- | --- | --- | --- |
 * | `forms[]` | the item itself | `form` | a `form` item, the one place an app authors a form |
 * | `views[]` | the entry itself | `self` | the bare `FormViewSchema` shape |
 * | `views[]` | `listViews.<key>` | `listView` | `objects[].listViews` / container list views — see below |
 *
 * ### The container's `form` and `formViews.<key>` — retired rungs
 *
 * Through protocol 18 a container also held a default `form` and named
 * `formViews.<key>`, and this ladder walked both. Protocol 19 tombstones the
 * two keys: the parse refuses each at its own key with a prescription naming
 * `forms:`, and the major's conversion moves each form to a `forms[]` item. A
 * rung keyed on either could only fire for a stack the schema already refuses
 * by name, so both are gone and the forms they held are walked where they
 * live now.
 *
 * ### `listViews.<key>` — kept, and why it is not deleted as dead
 *
 * A list view carries no sections. `ObjectListViewSchema`
 * (`view.zod.ts:1864-1865`) is `ListViewSchema.omit({ userFilters })` re-extended
 * with a narrowed `userFilters`, and `ListViewSchema` (`view.zod.ts:1067`) is a
 * `strictObject` that declares no `sections` and no `groups` — the only
 * declaration of either key in the file is on `FormViewSchema` (`:1649-1650`).
 * So on a schema-VALID stack `listViews.<key>.sections` can only read
 * `undefined`, and `list` is the same schema for the same reason.
 *
 * That proof is why the two form-layout/visibility rules filter this rung out
 * (see {@link formViewSites}) rather than paying for a descent that cannot
 * produce a finding. It is NOT a licence to drop the rung from the walker:
 *
 *  - `validate-translatable-sections.ts` declares `objects[].listViews` as part
 *    of its section face in its own module docblock, and reaches it by handing
 *    this walker a synthesised `{ object, listViews }` container. Removing the
 *    rung would silently narrow a documented surface.
 *  - `os lint` runs authoring rules over the NORMALIZED stack, not a parsed one
 *    (`runAuthoringRules`), so a raw, non-`defineStack` config's off-spec
 *    `listViews.x.sections` is still present in memory when the rule runs.
 *
 * Both facts point the same way: yield the rung, tag it, and let each consumer
 * decide. The union is the safe shape here — an intersection would have deleted
 * a step someone established on purpose, which is the "next person edits only
 * one copy" failure this file exists to prevent, inverted.
 *
 * ### `objects[].views` — deliberately NOT a rung
 *
 * `packages/spec/src/data/object.zod.ts:1873` tombstones the key by name
 * ("`views` is not an ObjectSchema field"), so a branch keyed on it could only
 * ever fire for stacks the schema already rejects by name — the phantom check
 * #4984 / #5017 removed from two neighbouring rules.
 *
 * ## What this walker does NOT decide
 *
 * **Which bucket to read.** A site is handed back as a RECORD, not as its
 * `sections` array: `validate-visibility-predicates` and `validate-form-layout`
 * read both `sections` and `groups` (the legacy alias, `view.zod.ts:1650`),
 * while `validate-translatable-sections` reads `sections` only. Yielding the
 * record keeps that a consumer's choice instead of freezing one rule's answer
 * into the shared walk.
 *
 * **How a site's binding is COMPOSED.** The BASE ladder — which keys on ONE
 * record name an object — is shared, and lives here as {@link viewObjectName}
 * (#6662). What each consumer wraps around it is its own and stays its own:
 * `validate-form-layout` falls back to the container,
 * `validate-translatable-sections` falls back to the container and then to the
 * default `list`'s binding, `validate-translation-references` falls back to the
 * record, and `validate-visibility-predicates` needs no binding at all. A
 * `forms[]` item needs no fallback: it carries its own `object`. Folding
 * those fallbacks into one walk would change verdicts, which a refactor may not
 * do; sharing the rung they all start from cannot.
 */

import { collectionEntries } from './collection-entries.js';
import { subjectCollection } from './subject-reads.js';

type AnyRec = Record<string, unknown>;

/** Which rung a site sits on: a `forms[]` item, a `views[]` entry, or one of its `listViews`. */
export type ViewSiteKind = 'self' | 'form' | 'listView';

/** One record on the ladder, with everything a rule needs to locate it. */
export interface ViewSite {
  /** The record itself — a `forms[]` item, a `views[]` entry, or one of its `listViews`. */
  view: AnyRec;
  /**
   * Config path of that record — `forms[0]`, `views[0]`,
   * `views[0].listViews.all`. Consumers append the bucket they read
   * (`.sections`, `.groups[2].fields[1]`, …); findings are consumed as edit
   * targets (`os lint --json`, Studio's finding renderer), so the path has to
   * be one an author can actually look up.
   */
  path: string;
  /**
   * The sub-container segment for a human-readable `where`, WITHOUT the
   * record's own name — `''` for a `forms[]` item and for a `views[]` entry
   * itself, else `listViews.all`. A runtime container carries neither `name`
   * nor `object` in the emitted artifact, so without it every finding under
   * one view reads `view "views[0]"` and the author cannot tell one of its
   * list views from another.
   */
  surface: string;
  /** Which rung this is — see {@link ViewSiteKind}. */
  kind: ViewSiteKind;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * The object ONE record — a `views[]` entry, or one of its sub-containers —
 * binds to, across the shapes it is authored in: `objectName` → `object` →
 * `data.object`.
 *
 * This is the BASE rung only. It had three byte-identical copies under two
 * names (#6662): `boundObject` in `validate-form-layout.ts`, `viewObjectName`
 * in `validate-translatable-sections.ts` and in
 * `validate-translation-references.ts`. The majority spelling wins here, and it
 * is also the CLI i18n extractor's (`packages/lint/src/i18n-walk.ts`)
 * and the spec resolver's (`packages/spec/src/system/i18n-resolver.ts`), so
 * every walker in the repo now agrees on which object a record belongs to by
 * reading the same four lines. Disagreeing here would mean warning about the
 * wrong object — a container retargeted at another object keys its headings
 * there.
 *
 * What is NOT folded in is the per-rule FALLBACK composition (see the module
 * docblock): on the canonical container shape the binding lives INSIDE the
 * sub-container (`form.data.object` / `list.data.object`) while the container
 * itself carries `object`, so each rule resolves the site first and then falls
 * back its own way. A record-level lookup alone resolves to nothing on the
 * shape real apps ship.
 *
 * `name` is deliberately NOT a rung. A stack-level container's `name` may be
 * the object name (`view.zod.ts` says so for object-scoped containers), but a
 * form view's `name` is its own — `contract_form`, not `contract` — and reading
 * it here would bind the wrong object and report every field on the form as
 * unknown.
 */
export function viewObjectName(view: AnyRec): string | undefined {
  return (
    strName(view.objectName) ??
    strName(view.object) ??
    (isRec(view.data) ? strName(view.data.object) : undefined)
  );
}

/**
 * EVERY site one `views[]` entry can carry sections on, in ladder order: the
 * entry itself, then its `listViews.*`. A form is not among them: it is a
 * `forms[]` item ({@link formItemSites}).
 *
 * `basePath` is the caller's path prefix for the entry (e.g. `views[3]`).
 *
 * Order is part of the contract, not an accident: findings are emitted in walk
 * order, so a consumer's output order is this array's order.
 */
export function viewContainerSites(view: AnyRec, basePath: string): ViewSite[] {
  // Defensive, and unreachable from the three in-repo callers — all of them
  // arrive through a `collectionEntries` helper that yields records only. Same
  // guard `page-walk.ts` opens with.
  if (!isRec(view)) return [];

  const sites: ViewSite[] = [{ view, path: basePath, surface: '', kind: 'self' }];

  const container = view.listViews;
  if (isRec(container)) {
    for (const [subKey, sub] of Object.entries(container)) {
      if (!isRec(sub)) continue;
      sites.push({
        view: sub,
        path: `${basePath}.listViews.${subKey}`,
        surface: `listViews.${subKey}`,
        kind: 'listView',
      });
    }
  }

  return sites;
}

/**
 * [ADR-0159 D9] One site per `forms[]` item, in collection order: the form
 * itself, whose `sections` / `groups` sit at its top level beside `name` and
 * `object`. `forms` is read as an array or as a name-keyed map, the two
 * shapes a stack collection is authored in (`collectionEntries`), so the path
 * is one an author can look up (`forms[2]`, `forms.contact_signup`).
 */
export function formItemSites(stack: AnyRec): ViewSite[] {
  if (!isRec(stack)) return [];
  return collectionEntries(subjectCollection(stack, 'forms'), 'forms').map(({ rec, path }) => ({
    view: rec,
    path,
    surface: '',
    kind: 'form' as const,
  }));
}

/** The name a `forms[]` item is served under, or its path when it carries none. */
export function formItemName(site: ViewSite): string {
  return strName(site.view.name) ?? site.path;
}

/**
 * The FORM-carrying subset of {@link viewContainerSites}: the entry itself,
 * when it is a bare form view. The forms an app authors are `forms[]` items;
 * a rule that judges form sections reads those through {@link formItemSites}
 * and this subset beside them.
 *
 * `list` / `listViews.<key>` are `ObjectListViewSchema` and declare no
 * `sections` (proof in the module docblock), so a rule that judges form
 * sections gains nothing by descending them. This is the shape
 * `validate-visibility-predicates` and `validate-form-layout` consume; it is a
 * FILTER over the one ladder rather than a second ladder, so a rung that breaks
 * here breaks for every consumer at once.
 */
export function formViewSites(view: AnyRec, basePath: string): ViewSite[] {
  return viewContainerSites(view, basePath).filter((site) => site.kind !== 'listView');
}
