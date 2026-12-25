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
 * It states a fact and a step for one purpose, never an order: a package that
 * only serves other packages' apps is complete without an app, and nothing the
 * door reads tells it from an app that is half built.
 *
 * ## When it says nothing
 *
 *  - The package holds an `app` item, published or as a draft, whatever that
 *    app's navigation names (the app may still be growing).
 *  - Some app's served navigation names the drafted item. The app list carries
 *    what other packages contribute (`navigationContributions`, ADR-0029 D7),
 *    so a contributed entry counts.
 *  - The item opens from no menu of its own ({@link opensFromMenu}).
 *  - The package is a customization pair (`<base>.custom`, ADR-0146 D3): the
 *    menu of what it holds is its base's.
 *  - The apps could not be read, or the caller may not read apps: an unread
 *    list is not an empty one.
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
const NAV_TARGET_KEYS: Readonly<Record<string, string>> = Object.freeze({
    object: 'objectName',
    page: 'pageName',
    dashboard: 'dashboardName',
    report: 'reportName',
});

/** How many items one package's sentence names. */
const NAMED_ITEMS_CAP = 3;

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Whether a person opens this item from a menu entry of its own. Not an object
 * shown on its parent's record page (it has a `master_detail` field) or one
 * the API does not serve (`enable.apiEnabled: false`), the exemptions of the
 * lint rule `object-unreachable-from-navigation`; and not a record page bound
 * to an object, which a record opens.
 */
export function opensFromMenu(type: string, item: unknown): boolean {
    if (!Object.hasOwn(NAV_TARGET_KEYS, type) || !isRecord(item)) return false;
    if (type === 'object') {
        const fields = isRecord(item.fields) || Array.isArray(item.fields) ? Object.values(item.fields) : [];
        if (fields.some((field) => isRecord(field) && field.type === 'master_detail')) return false;
        return !(isRecord(item.enable) && item.enable.apiEnabled === false);
    }
    // A page that states no `type` is a record page (`PageSchema`'s default).
    if (type === 'page') return !((item.type ?? 'record') === 'record' && typeof item.object === 'string');
    return true;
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
            const key = typeof entry.type === 'string' && Object.hasOwn(NAV_TARGET_KEYS, entry.type) ? NAV_TARGET_KEYS[entry.type] : undefined;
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
 * The advisory over the `apps` one list read served (drafts in place of their
 * published versions), or `undefined` when there is nothing to say: one
 * sentence for each package that holds no app and none of whose `candidates`
 * an app's navigation names.
 */
export function menuAdvisoryOf(candidates: readonly MenuCandidate[], apps: readonly unknown[]): string | undefined {
    const holders = new Set(packagesHoldingAnApp(apps));
    const named = namedByNavigation(apps);
    const byPackage = new Map<string, MenuCandidate[]>();
    for (const candidate of candidates) {
        if (holders.has(candidate.packageId) || !mayOweAnApp(candidate.packageId)) continue;
        byPackage.set(candidate.packageId, [...(byPackage.get(candidate.packageId) ?? []), candidate]);
    }
    const sentences = [...byPackage]
        // One entry in another package's app is that package's menu.
        .filter(([, items]) => !items.some((item) => named.has(`${item.type} ${item.name}`)))
        .map(([packageId, items]) => sentenceOf(packageId, items.map((item) => item.name)));
    return sentences.length > 0 ? sentences.join(' ') : undefined;
}

function sentenceOf(packageId: string, names: readonly string[]): string {
    const shown = names.slice(0, NAMED_ITEMS_CAP).map((name) => `\`${name}\``).join(', ');
    const more = names.length > NAMED_ITEMS_CAP ? ` and ${names.length - NAMED_ITEMS_CAP} more` : '';
    return `Nothing opens ${shown}${more} from a menu yet, because package \`${packageId}\` holds no \`app\` item: if people `
        + 'are to open this package from the menu, save an `app` item in it whose `navigation` names its objects, pages and '
        + 'dashboards before you end your turn; a package that only serves other packages\' apps needs none.';
}
