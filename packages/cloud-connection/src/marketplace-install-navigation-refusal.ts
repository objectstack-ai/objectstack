// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46064] Step 1c-navigation of `POST /api/v1/marketplace/install-local`
 * (`MarketplaceInstallLocalPlugin.handleInstall`): every navigation entry the
 * install would register is judged by the schema the save door parses an app
 * with (`AppSchema`, asked through `computeMetadataDiagnostics`, which lists
 * the findings as that door does), and refused with that door's code, status
 * and finding. The registration only reports such an app
 * (`[metadata_spec_invalid]`) and serves it. By ruling 8279155733 that stays
 * so for a package that is installed already: this step is the install's
 * alone, never a start's, a rehydrate's or an enable's.
 *
 * NAVIGATION ONLY: the schema is asked about the app's `navigation` and `areas`
 * under a name and a label of this step's own, so an app with any other fault
 * installs as before, and no such fault hides a rule over the whole menu.
 *
 * WHICH menus is the registration's answer (`registerPackageBody` and
 * `registerPlugin`, `@objectstack/objectql`): the `apps` of each package body,
 * a body or a nested `plugins[]` entry that is itself an app (a `name` and a
 * `navigation`), the top-level apps of a multi-package artifact no body
 * declares (`unclaimedTopLevel`), and each body's `navigationContributions`,
 * whose items are the same entries. A plugin's own `apps` and contributions
 * are registered by nothing, so they are not judged.
 *
 * The caller hands in the body CONVERTED forward (ADR-0087 D2), the one that
 * registers. Pure: it reads what it is handed and writes nothing.
 */

import { artifactPackageId } from '@objectstack/core';
import { unclaimedTopLevel } from '@objectstack/metadata';
import { computeMetadataDiagnostics, type MetadataDiagnostics } from '@objectstack/metadata-protocol';
import { NavigationContributionSchema } from '@objectstack/spec/ui';

type Rec = Record<string, any>;
type Finding = NonNullable<MetadataDiagnostics['errors']>[number];

const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const arrayOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** One menu the save door's schema refuses. */
export interface NavigationInstallRefusal {
    /** The app that holds the menu; for a contribution, the app it is contributed to. */
    readonly app: string;
    /** The `id` of the first refused entry, when it has one. */
    readonly entry?: string;
    /** Where the first finding sits in the posted artifact, e.g. `apps[0].navigation.1.type`. */
    readonly path: string;
    /** `app/NAME failed spec validation: FINDINGS`, as the save door words it. */
    readonly message: string;
    /** Every finding, as the save door lists them, each `path` from the app's (or the contribution's) root. */
    readonly issues: readonly Finding[];
    /** The package the menu belongs to, on a multi-package artifact only. */
    readonly packageId?: string;
}

/** What the save door's app schema finds in a menu. */
function menuFindings(menu: { navigation?: unknown; areas?: unknown }): readonly Finding[] {
    return computeMetadataDiagnostics('app', { name: 'app', label: 'App', ...menu })?.errors ?? [];
}

/**
 * The same for a contribution's `items`. Asked only when the contribution's
 * own schema refuses an item: the app schema's rules over a whole menu are not
 * a contribution's to keep.
 */
function contributionFindings(contribution: Rec): readonly Finding[] {
    const parsed = NavigationContributionSchema.safeParse(contribution);
    if (parsed.success || !parsed.error.issues.some((i) => i.path[0] === 'items')) return [];
    return menuFindings({ navigation: contribution.items }).map((f) => ({ ...f, path: f.path.replace(/^navigation/, 'items') }));
}

/** The `id` of the innermost entry on the way to a finding. */
function entryIdAt(root: unknown, path: string): string | undefined {
    let at: any = root;
    let id: string | undefined;
    for (const step of path.split('.')) {
        at = at?.[step];
        if (/^\d+$/.test(step) && isRec(at)) id = typeof at.id === 'string' ? at.id : undefined;
    }
    return id;
}

/** A body flat, its manifest fields beside its collections, the collections winning, as the install reads one. */
function flat(body: Rec): Rec {
    if (!isRec(body.manifest)) return body;
    const { manifest: meta, ...sections } = body;
    return { ...meta, ...sections };
}

/**
 * Every menu of `artifact`, the CONVERTED artifact, that the save door's
 * schema refuses, in the order the registration reads them. Contributions are
 * left out with `contributions: false`: an unmanaged copy refuses a package
 * that carries any, in words of its own.
 */
export function navigationInstallRefusals(artifact: Rec, options: { contributions: boolean }): NavigationInstallRefusal[] {
    const refusals: NavigationInstallRefusal[] = [];

    const refuse = (issues: readonly Finding[], root: Rec, app: string, subject: string, at: string, packageId: string | undefined): void => {
        const first = issues[0];
        if (first === undefined) return;
        const entry = entryIdAt(root, first.path);
        refusals.push({
            ...(packageId !== undefined ? { packageId } : {}),
            app,
            ...(entry !== undefined ? { entry } : {}),
            path: `${at}${at === '' || at.endsWith('.') ? '' : '.'}${first.path}`,
            message: `${subject} failed spec validation: ${issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ')}`
                + (issues.length > 3 ? ` (+${issues.length - 3} more)` : ''),
            issues,
        });
    };
    const judgeApp = (app: unknown, at: string, packageId: string | undefined): void => {
        if (!isRec(app)) return;
        // `name`, else `id`: the name the registration takes. Without either it registers nothing.
        const name = app.name || app.id;
        if (!name) return;
        refuse(menuFindings({ navigation: app.navigation, areas: app.areas }), app, String(name), `app/${String(name)}`, at, packageId);
    };
    const judgeBody = (body: Rec, prefixOf: (key: string) => string, packageId: string | undefined): void => {
        arrayOf(body.apps).forEach((app, i) => judgeApp(app, `${prefixOf('apps')}apps[${i}]`, packageId));
        if (body.name && body.navigation && !body.apps?.length) judgeApp(body, prefixOf('navigation'), packageId);
        arrayOf(body.plugins).forEach((plugin, i) => {
            if (isRec(plugin) && plugin.name && plugin.navigation) judgeApp(plugin, `${prefixOf('plugins')}plugins[${i}]`, packageId);
        });
        if (!options.contributions) return;
        arrayOf(body.navigationContributions).forEach((contribution, i) => {
            if (!isRec(contribution) || !contribution.app) return; // registers nothing
            const app = String(contribution.app);
            refuse(
                contributionFindings(contribution), contribution, app, `navigation contribution to app/${app}`,
                `${prefixOf('navigationContributions')}navigationContributions[${i}]`, packageId,
            );
        });
    };

    if (!Array.isArray(artifact.packages)) {
        judgeBody(flat(artifact), (key) => (artifact[key] === undefined && isRec(artifact.manifest) ? 'manifest.' : ''), undefined);
        return refusals;
    }
    artifact.packages.forEach((entry: unknown, n: number) => {
        if (!isRec(entry) || !isRec(entry.manifest)) return;
        const body = flat(entry.manifest);
        judgeBody(body, () => `packages[${n}].manifest.`, artifactPackageId(body));
    });
    // An artifact the residual rule cannot read is refused by the registration.
    let residual: ReturnType<typeof unclaimedTopLevel>;
    try { residual = unclaimedTopLevel(artifact); } catch { residual = undefined; }
    for (const { type, index, item } of residual?.items ?? []) {
        if (type === 'app') judgeApp(item, `apps[${index}]`, typeof residual!.ownerId === 'string' ? residual!.ownerId : undefined);
    }
    return refusals;
}

/** The `error` of the door's answer, status 422: the first refusal named, the others counted, or `undefined` for none. */
export function navigationInstallRefusalError(manifestId: string, refusals: readonly NavigationInstallRefusal[]) {
    const [first] = refusals;
    if (first === undefined) return undefined;
    const more = refusals.length - 1;
    return {
        code: 'INVALID_METADATA',
        message: `Package '${manifestId}' cannot be installed: ${first.message}${/[.!?]$/.test(first.message) ? '' : '.'}`
            + `${more > 0 ? ` (${more} more in \`details.refusals\`.)` : ''} Nothing was installed or written.`,
        details: {
            failedItem: { type: 'app', name: first.app },
            path: first.path,
            ...(first.packageId !== undefined ? { packageId: first.packageId } : {}),
            refusals,
        },
    };
}
