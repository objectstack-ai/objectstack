// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The draft door's `menuAdvisory`: what a save and `list_drafts` say when a
 * drafted object, page, dashboard or report is in no menu, because its package
 * holds no `app` item and no other app's `navigation` names it.
 *
 * An assistant that builds an app saves its parts one by one and may stop part
 * way. A person who publishes at that moment finds nothing new in the menu, so
 * the reply says so while the assistant still works. It is the form of the
 * save's `specVersionAdvisory`: a top-level sentence, present only when there
 * is something to say, outside `verdict`. It refuses nothing and leaves
 * `verdict.publishable` alone.
 *
 * It states a fact and a step for one case, never an order: the step is for what
 * was newly built and is meant for a menu. It offers an entry in the app that
 * already opens the package's other items before it offers a new `app`. A
 * package that only serves other packages' apps is complete without one.
 *
 * ## When it says nothing
 *
 *  - The package holds an `app` item, published or as a draft, whatever that
 *    app's navigation names (the app may still be growing).
 *  - Some app's served navigation opens the package: it names the drafted item,
 *    or an object of the package's namespace. The app list carries what other
 *    packages contribute (`navigationContributions`, ADR-0029 D7), so a
 *    contributed entry counts.
 *  - The package is switched off. The app list leaves out every item of such a
 *    package, its own app included, so for it the list is an unread one.
 *  - The package declares `type: 'module'`, a reusable code library.
 *  - The item opens from no menu of its own ({@link opensFromMenu}).
 *  - The package is a customization pair (`<base>.custom`, ADR-0146 D3): the
 *    menu of what it holds is its base's.
 *  - In `list_drafts`, the draft edits a published item ({@link editsPublished}).
 *  - The apps or the packages could not be read, the caller may not read apps,
 *    or the package is not in the list: an unread list is not an empty one.
 *
 * ## What it cannot tell, and says anyway
 *
 *  - A save of an item that already has a published version. The save's receipt
 *    and its verdict do not say so, and it would take one more read; the
 *    sentence itself says that such an edit needs no step.
 *  - A package whose items another app opens through its pages, dashboards or
 *    reports alone. An entry names its target and not the target's package, and
 *    only an object's name carries its package's namespace (ADR-0129 D2).
 *  - An entry of type `url`, `component` or `action` that leads to the item: it
 *    does not name the item it opens.
 *  - A library that declares another `type` than `module`.
 *
 * It is decided on every app the read answers, before any per-caller gate: an
 * app this caller may not see makes the sentence false, so it silences it, and
 * no app is ever named. What the sentence names is the caller's own save, or a
 * draft whose body the item gate admitted them to.
 */

import { isCustomizationPackage } from '@objectstack/spec/kernel';

/** One drafted item a person could open from a menu, and the package it is drafted in. */
export interface MenuCandidate {
    packageId: string;
    type: string;
    name: string;
}

/** The navigation entry key that names each item type a menu entry opens (`NavigationItemSchema`). */
const NAV_TARGET_KEYS: ReadonlyMap<string, string> = new Map([
    ['object', 'objectName'],
    ['page', 'pageName'],
    ['dashboard', 'dashboardName'],
    ['report', 'reportName'],
]);

/** How many items one package's sentence names. */
const NAMED_ITEMS_CAP = 3;

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Whether a person opens this item from a menu entry of its own. Not an object
 * shown on its parent's record page (it has a `master_detail` field) or one
 * the API does not serve (`enable.apiEnabled: false`), two of the four
 * exemptions of the lint rule `object-unreachable-from-navigation`; and not a
 * record page bound to an object, which a record opens. The rule's other two
 * turn on other items, which a save does not read, so they are not taken: an
 * object a parent names in `relatedLists` is asked about, and so is one that
 * only a page another app opens presents.
 */
export function opensFromMenu(type: string, item: unknown): boolean {
    if (!NAV_TARGET_KEYS.has(type) || !isRecord(item)) return false;
    if (type === 'object') {
        const fields = isRecord(item.fields) || Array.isArray(item.fields) ? Object.values(item.fields) : [];
        if (fields.some((field) => isRecord(field) && field.type === 'master_detail')) return false;
        return !(isRecord(item.enable) && item.enable.apiEnabled === false);
    }
    // A page that states no `type` is a record page (`PageSchema`'s default).
    if (type === 'page') return !((item.type ?? 'record') === 'record' && typeof item.object === 'string');
    return true;
}

/**
 * Whether a strict draft read says the draft edits an item that has a published
 * version: its `draftChanges` holds no entry for the whole body (`path: []`,
 * which the write that creates the draft of an unpublished item records). A
 * read that answers none has recorded nothing, which says neither.
 */
export function editsPublished(draftChanges: unknown): boolean {
    return Array.isArray(draftChanges) && draftChanges.length > 0
        && !draftChanges.some((change) => isRecord(change) && Array.isArray(change.path) && change.path.length === 0);
}

/** Whether the door asks about this package at all: a customization pair's menu is its base's. */
export function mayOweAnApp(packageId: string): boolean {
    return !isCustomizationPackage(packageId);
}

/** The packages that hold one of the `apps` a list read served. */
export function packagesHoldingAnApp(apps: readonly unknown[]): string[] {
    return apps.flatMap((app) => (isRecord(app) && typeof app._packageId === 'string' ? [app._packageId] : []));
}

/** Every item some app's navigation names, at any depth, as `type name`. */
function namedByNavigation(apps: readonly unknown[]): Set<string> {
    const named = new Set<string>();
    const walk = (entries: unknown): void => {
        if (!Array.isArray(entries)) return;
        for (const entry of entries) {
            if (!isRecord(entry)) continue;
            const key = typeof entry.type === 'string' ? NAV_TARGET_KEYS.get(entry.type) : undefined;
            if (key !== undefined && typeof entry[key] === 'string') named.add(`${entry.type as string} ${entry[key] as string}`);
            walk(entry.children);
        }
    };
    for (const app of apps) {
        if (!isRecord(app)) continue;
        walk(app.navigation);
        if (Array.isArray(app.areas)) for (const area of app.areas) if (isRecord(area)) walk(area.navigation);
    }
    return named;
}

/**
 * The `candidates` still to be asked about after the `apps` one list read
 * served (drafts in place of their published versions): those of a package that
 * holds no app and none of whose candidates an app's navigation names.
 */
export function withoutMenu(candidates: readonly MenuCandidate[], apps: readonly unknown[]): MenuCandidate[] {
    const settled = new Set(packagesHoldingAnApp(apps));
    const named = namedByNavigation(apps);
    // One entry in another package's app is that package's menu.
    for (const { packageId, type, name } of candidates) if (named.has(`${type} ${name}`)) settled.add(packageId);
    return candidates.filter(({ packageId }) => !settled.has(packageId) && mayOweAnApp(packageId));
}

/** What the installed-package list says of each package that is switched on and is no declared code library. */
function askablePackages(packages: readonly unknown[]): Map<string, { namespace?: string }> {
    const askable = new Map<string, { namespace?: string }>();
    for (const entry of packages) {
        if (!isRecord(entry) || !isRecord(entry.manifest) || typeof entry.manifest.id !== 'string') continue;
        if (entry.enabled === false || entry.manifest.type === 'module') continue;
        const { id, namespace } = entry.manifest;
        askable.set(id, typeof namespace === 'string' && namespace !== '' ? { namespace } : {});
    }
    return askable;
}

/** The namespaces whose objects some app's navigation opens, each object under the longest namespace it carries. */
function openedNamespaces(apps: readonly unknown[], packages: readonly unknown[]): Set<string> {
    const namespaces = packages
        .flatMap((entry) => (isRecord(entry) && isRecord(entry.manifest) && typeof entry.manifest.namespace === 'string' ? [entry.manifest.namespace] : []))
        .filter((namespace) => namespace !== '')
        .sort((a, b) => b.length - a.length);
    const opened = new Set<string>();
    for (const target of namedByNavigation(apps)) {
        if (!target.startsWith('object ')) continue;
        const owner = namespaces.find((namespace) => target.startsWith(`object ${namespace}_`));
        if (owner !== undefined) opened.add(owner);
    }
    return opened;
}

/**
 * The advisory over the candidates {@link withoutMenu} kept, or `undefined` when
 * there is nothing to say: one sentence for each package that the `packages`
 * list shows switched on and no code library, and none of whose objects an app
 * of `apps` opens.
 */
export function menuAdvisoryOf(candidates: readonly MenuCandidate[], apps: readonly unknown[], packages: readonly unknown[]): string | undefined {
    const askable = askablePackages(packages);
    const opened = openedNamespaces(apps, packages);
    const byPackage = new Map<string, string[]>();
    for (const { packageId, name } of candidates) {
        const asked = askable.get(packageId);
        if (!asked || (asked.namespace !== undefined && opened.has(asked.namespace))) continue;
        byPackage.set(packageId, [...(byPackage.get(packageId) ?? []), name]);
    }
    const sentences = [...byPackage].map(([packageId, names]) => sentenceOf(packageId, names));
    return sentences.length > 0 ? sentences.join(' ') : undefined;
}

function sentenceOf(packageId: string, names: readonly string[]): string {
    const shown = names.slice(0, NAMED_ITEMS_CAP).map((name) => `\`${name}\``).join(', ');
    const more = names.length > NAMED_ITEMS_CAP ? ` and ${names.length - NAMED_ITEMS_CAP} more` : '';
    return `Nothing opens ${shown}${more} from a menu yet, and package \`${packageId}\` holds no \`app\` item. For what you built `
        + 'new here and people are to open from the menu, before you end your turn: if an app already opens this package\'s '
        + 'other items, add an entry to its `navigation`; if none does, save an `app` item in this package whose `navigation` '
        + 'names its objects, pages and dashboards. An edit of a published item needs neither, nor does a package that only '
        + 'serves other packages\' apps.';
}
