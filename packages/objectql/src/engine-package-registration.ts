// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25522 cut 17] The package registration bodies of `ObjectQL` that a
 * registration door shares: `convertPackageBodyForward` (ADR-0087 D2's forward
 * conversion of a package body that declares its protocol range),
 * `registerPlugin` (a nested plugin's objects, plugin-as-app and stack
 * collections, registered under the parent package) and
 * `resolveNavObjectNames` (the navigation `objectName` resolution both
 * registration seams run), moved out of `engine.ts`.
 *
 * A MOVE, not a redesign. Each exported function below is the body of the
 * `ObjectQL` method of the same name as it stood, re-indented one level and
 * otherwise unedited. Each method's docblock stays on the method in
 * `engine.ts`, which is still the contract.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts`, applied as
 * `engine-driver-options.ts` applies it. The class keeps each method with
 * name, modifiers, signature, docblock and position; its body becomes one
 * literal of exactly the {@link PackageRegistrationHost} members it reads,
 * plus a `.call`. The fields read (`registrationConversionWarned`, `logger`,
 * `_registry`) go as GETTERS, so each read happens when the body makes it, as
 * it did; no body assigns a field. The methods called
 * (`resolveNavObjectNames`, `registerMetadataCollections`) go as late-bound
 * closures over the instance, so a double or spy set on the engine is still
 * the one a call reaches. `registerApp`, `registerMetadataCollections` and
 * `registerDriver` stay in the class: the first and last are public with an
 * inferred return type, and `registerMetadataCollections` is named by path
 * as a producer in `packages/spec/liveness/`.
 *
 * ## Module helpers
 *
 * Two helpers are read by `registerPlugin` AND by bodies that stay:
 * `stampObjectPackage` (`registerApp`) and `stampPackage` (`registerApp`,
 * `registerMetadataCollections`, `stampObjectPackage`). One home each: they
 * stay declared in `engine.ts`, exported in place, and are imported here,
 * never copied. Nothing re-exports them from the package entry, so the
 * published surface does not move. [#28697] Two more follow the same rule:
 * `packageBodyObjectAndAppOwnerStampRefusal` and `registerAppNotingStamp`
 * (`registerApp` and `registerPlugin`); the plugin-as-app now reaches
 * `stampPackage` through `registerAppNotingStamp`, so this module no longer
 * imports `stampPackage` itself.
 *
 * That import is a run-time module cycle (`engine.ts` imports this module,
 * this module imports `engine.ts`). Nothing here runs at module evaluation,
 * only declarations, and `engine.ts` imports this module after every module
 * this one imports, so the engine's evaluation order is what it was. The
 * published build bundles both files into one, where the cycle does not
 * exist.
 *
 * [#30053 codemod] A PRIVATE method's docblock has since moved here,
 * onto its function (`--hand-docs`, split by #30341),
 * and the class keeps none for it; a public or protected method's docblock
 * stays on the class, the contract, and its function keeps the placeholder.
 */

import type { ServiceObject } from '@objectstack/spec/data';
import { applyArtifactForwardConversions, resolveDeclaredRange } from '@objectstack/metadata-core';
import { computeFQN } from './registry.js';
import {
  packageBodyObjectAndAppOwnerStampRefusal,
  registerAppNotingStamp,
  stampObjectPackage,
} from './engine.js';
import type { ObjectQL } from './engine.js';

/**
 * The `ObjectQL` members the functions below read — every one of them, and no
 * other; each function's `this` is the `Pick` of the members IT reads. Each is
 * typed AS the class member (an indexed access on the class), so a change to a
 * member's type on the class is a change here too, and naming a member the
 * class does not have is a compile error. See the module header for which
 * members are getters, and which one also has a setter.
 */
export interface PackageRegistrationHost {
  readonly registrationConversionWarned: ObjectQL['registrationConversionWarned'];
  readonly logger: ObjectQL['logger'];
  readonly _registry: ObjectQL['_registry'];
  resolveNavObjectNames: ObjectQL['resolveNavObjectNames'];
  registerMetadataCollections: ObjectQL['registerMetadataCollections'];
}

/** What {@link convertPackageBodyForward} and its helpers read off the engine. */
type ConversionHost = Pick<PackageRegistrationHost, 'registrationConversionWarned' | 'logger'>;

/** The body of `ObjectQL#convertPackageBodyForward`; the method's docblock there is its contract. */
export function convertPackageBodyForward(this: ConversionHost, body: any): any {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
    if (resolveDeclaredRange(body) === null) {
        return Array.isArray(body.packages) ? convertEachPackageForward(this, body) : body;
    }
    const result = applyArtifactForwardConversions(body);
    warnConvertedForward(this, body, result);
    warnUnprovenTotals(this, result);
    return result.definition;
}

/**
 * An app of several packages whose wrapper declares no range: each
 * `packages[i].manifest` that declares one converts under ITS OWN window. The
 * marketplace serves this shape: the wrapper carries `id`, `name`, `version`
 * and `packages`, and every package states its `engines`.
 *
 * ⛔ Never the wrapper as a whole: with no range on it, the policy function
 * reads an artifact of unknown age and replays the full chain over every
 * package, one authored after a retirement included.
 *
 * A package that declares no range is not converted, whatever its siblings
 * declare: it gets the answer the same body gets when it registers on its own.
 *
 * The policy function is handed the package in its place in the list, under
 * its own range: the walk is the one a whole artifact gets (an entry that
 * reads a package's manifest half reaches it from the definition root), and
 * each notice is located from the wrapper. Copy-on-write, per package and for
 * the wrapper.
 *
 * The other packages stand beside it with their object half, as stored, for an
 * entry that has to see the whole app: the ones that move a child's layout keys
 * do it only where a package of the app defines the parent, and a page's detail
 * entry gets the column to sum from the child's object. They are read,
 * never written: of each call only the one package whose range opened the
 * window is kept, and only its notices.
 *
 * A value such an entry takes off this package and puts on another lands when
 * that other package converts it in its own call. Where it does not, since its
 * range is past the retirement, the value is left behind, and the log names it
 * ({@link warnLeftBehind}).
 */
function convertEachPackageForward(host: ConversionHost, wrapper: any): any {
    const packages: unknown[] = wrapper.packages;
    const beside = packages.map((entry: any) => {
        const manifest = entry?.manifest;
        if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return undefined;
        const { id, name, dependencies, objects, objectExtensions } = manifest;
        return { manifest: { id, name, dependencies, objects, objectExtensions } };
    });
    const results = packages.map((entry: any, i) => {
        const manifest = entry?.manifest;
        if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return undefined;
        if (!declaresReadableRange(manifest)) return undefined;
        const result = applyArtifactForwardConversions({
            engines: manifest.engines,
            engine: manifest.engine,
            packages: beside.map((other, j) => (j === i ? entry : other)),
        });
        warnConvertedForward(host, manifest, { ...result, notices: result.notices.filter((n) => packageOf(n.path) === i) });
        warnUnprovenTotals(host, { ...result, unprovenTotals: result.unprovenTotals.filter((u) => packageOf(u.path) === i) });
        return result;
    });
    warnLeftBehind(host, packages, results);
    const next = packages.map((entry, i) => results[i]?.definition.packages[i] ?? entry);
    return next.some((entry, i) => entry !== packages[i]) ? { ...wrapper, packages: next } : wrapper;
}

type ConversionResult = ReturnType<typeof applyArtifactForwardConversions>;
type ConversionNotice = ConversionResult['notices'][number];

/** What stands at a path of a notice (`packages[0].manifest.pages[1].name`), read from the definition root. */
const valueAt = (root: unknown, path: string): unknown => path.split(/[.[\]]+/).reduce((at, step) => at?.[step], root as any);

/** The index of the package a notice's path, or the site its `from` names, stands in. */
const packageOf = (path: string): number => Number(/^packages\[(\d+)\]\./.exec(path)?.[1] ?? -1);

/**
 * One `warn` per value a conversion took off one package for another that is
 * not rewritten: the value, and what to write where. `from` of such a notice
 * is `<the site it left>: <value>`, located from the wrapper.
 */
function warnLeftBehind(host: ConversionHost, packages: readonly any[], results: readonly (ConversionResult | undefined)[]): void {
    const siteOf = (n: ConversionNotice): string => n.from.slice(0, n.from.indexOf(': '));
    const idOf = (i: number): string => String(packages[i].manifest.id || packages[i].manifest.name || '(unnamed)');
    results.forEach((result, i) => {
        for (const n of result?.notices ?? []) {
            const home = packageOf(n.path);
            const site = siteOf(n);
            if (home === -1 || home === i || packageOf(site) !== i) continue;
            const landed = results[home]?.notices.some((other) =>
                other.conversionId === n.conversionId && packageOf(other.path) === home && siteOf(other) === site);
            const key = `${idOf(i)}|${n.conversionId}|${site}`;
            if (landed || host.registrationConversionWarned.has(key)) continue;
            host.registrationConversionWarned.add(key);
            const value = valueAt({ packages }, site);
            host.logger.warn(
                `[ObjectQL] package '${idOf(i)}' states ${JSON.stringify(value)} at ${site}, which ADR-0087 conversion `
                + `'${n.conversionId}' moves to package '${idOf(home)}'. That package declares a protocol range past the `
                + `retirement, or none, so it is not rewritten and the value does not apply. To keep it, write in `
                + `'${idOf(home)}': ${n.to}.`,
            );
        }
    });
}

/**
 * One `warn` per page entry that names a total and whose amount column the app does not prove. The form saves that
 * total empty unless the parent's field group that places the lines names a column, which is not resolved here: the
 * line says so before the remedy, so that a working `totalField` is kept. No door refuses the entry, so this line is
 * the only notice. An app of several packages is converted here
 * as a whole and then package by package (`registerApp`), so a site is keyed by its place in its own package.
 */
function warnUnprovenTotals(host: ConversionHost, { definition, unprovenTotals }: Pick<ConversionResult, 'definition' | 'unprovenTotals'>): void {
    for (const { conversionId, path, reason } of unprovenTotals) {
        const [, root = '', site = '', page = ''] = /^(packages\[\d+\]\.manifest\.)?((pages\[\d+\]).*)$/.exec(path) ?? [];
        const body = (root === '' ? definition : valueAt(definition, root.slice(0, -1))) as { id?: unknown; name?: unknown };
        const id = String(body.id || body.name || '(unnamed)');
        const key = `${id}|${conversionId}|${site}`;
        if (host.registrationConversionWarned.has(key)) continue;
        host.registrationConversionWarned.add(key);
        host.logger.warn(
            `[ObjectQL] package '${id}': the form on page '${String(valueAt(body, `${page}.name`))}' names no column to sum `
            + `into '${String(valueAt(body, site))}' (at ${path}), so it saves no total there unless the parent's field group `
            + 'that places the lines names one (`amountField`). If that group names one, change nothing. If it names none, '
            + `name the column here: ADR-0087 conversion '${conversionId}' left the entry as written. ${reason}`,
        );
    }
}

/**
 * Whether a package inside a wrapper declares a range. A range member that is
 * not a string is left to the strict entry parse, which refuses it by name;
 * `resolveDeclaredRange` would throw on it.
 */
function declaresReadableRange(manifest: any): boolean {
    const declared = [manifest.engines?.protocol, manifest.engines?.platform, manifest.engine?.objectstack];
    if (declared.some((range) => range !== undefined && range !== null && typeof range !== 'string')) return false;
    return resolveDeclaredRange(manifest) !== null;
}

/**
 * One `warn` per (package, conversion) for what `result` converted in `body`; nothing when it converted nothing.
 * It quotes the first notice only, so a title that a sister package's own layout keeps out gets a line of its own.
 */
function warnConvertedForward(
  host: ConversionHost,
  body: any,
  result: ReturnType<typeof applyArtifactForwardConversions>,
): void {
    if (result.notices.length === 0) return;

    const id = String(body.id || body.name || '(unnamed)');
    const byConversion = new Map<string, { count: number; firstPath: string; message: string }>();
    for (const n of result.notices) {
        const existing = byConversion.get(n.conversionId);
        if (existing) existing.count += 1;
        else byConversion.set(n.conversionId, { count: 1, firstPath: n.path, message: n.message });
    }
    const retiredAfter = new Map(result.replayedRetirements.map((r) => [r.conversionId, r.retiredAfter]));
    for (const [conversionId, agg] of byConversion) {
        const key = `${id}|${conversionId}`;
        if (host.registrationConversionWarned.has(key)) continue;
        host.registrationConversionWarned.add(key);
        const pastFloor = retiredAfter.get(conversionId);
        host.logger.warn(
            `[ObjectQL] package '${id}' registered with declared protocol floor ${result.authoredFloor ?? '(unreadable)'} `
            + `on @objectstack/spec ${result.runtimeSpecVersion ?? '(unknown)'} (${result.verdict}) — ADR-0087 conversion `
            + `'${conversionId}'${pastFloor !== undefined ? ` (a retirement this runtime enforces past the body's floor; the shape was last accepted by @objectstack/spec ${pastFloor})` : ''} `
            + `converted ${agg.count} site(s) forward (first at ${agg.firstPath}). ${agg.message} `
            + `The installed body itself is unchanged, so it converts again at every registration until the package `
            + `is rebuilt ('os build') and re-published with tooling from a release that ships this retirement.`,
        );
    }
    for (const n of result.notices) {
        const key = `${id}|${n.conversionId}|${n.path}`;
        if (!n.to.includes('; to keep this title, write ') || host.registrationConversionWarned.has(key)) continue;
        host.registrationConversionWarned.add(key);
        host.logger.warn(
            `[ObjectQL] package '${id}' states ${n.from} at ${n.path}, and the value does not apply after ADR-0087 `
            + `conversion '${n.conversionId}': ${n.to}.`,
        );
    }
}

/**
 * Deep-clone an app definition, resolving objectName references in navigation
 * items via the registry. Object names are canonical identifiers — no FQN
 * expansion is applied.
 */
export function resolveNavObjectNames(
  app: any,
  namespace: string,
): any {
    if (!app.navigation) return app;

    const resolveItems = (items: any[]): any[] =>
        items.map((item: any) => {
            const resolved = { ...item };
            if (resolved.objectName && !resolved.objectName.includes('__')) {
                resolved.objectName = computeFQN(namespace, resolved.objectName);
            }
            if (Array.isArray(resolved.children)) {
                resolved.children = resolveItems(resolved.children);
            }
            return resolved;
        });

    return { ...app, navigation: resolveItems(app.navigation) };
}

/**
 * Register a nested plugin's metadata (objects, actions, views, etc.)
 *
 * Unlike registerApp(), this does NOT call SchemaRegistry.installPackage()
 * because plugins are not formal manifests — they are lightweight config
 * bundles with objects, actions, triggers, and navigation.
 *
 * @param plugin - The plugin config object
 * @param parentId - The parent package ID (for ownership tracking)
 * @param parentNamespace - The parent package's namespace (for FQN resolution)
 * @param packageBody - The parent package's body, read for the objects the
 *   package declares. This plugin alone when the caller has none.
 */
export function registerPlugin(
  this: Pick<PackageRegistrationHost, 'logger' | '_registry' | 'resolveNavObjectNames' | 'registerMetadataCollections'>,
  plugin: any,
  parentId: string,
  parentNamespace?: string,
  parentVersion?: string,
  packageBody: unknown = plugin,
) {
    // `parentVersion` is the owning package's version, stamped like `parentId`.
    const pluginName = plugin.name || plugin.id || 'unnamed';
    const pluginNamespace = plugin.namespace || parentNamespace;

    // Use parentId as the owning package for namespace consistency.
    // The parent package already claimed the namespace — nested plugins
    // contribute objects UNDER the parent's ownership.
    const ownerId = parentId;

    // [#28697] The owner-stamp refusal for the objects and the plugin-as-app
    // below, before anything of the plugin registers and outside the two
    // `try` blocks, which log a registry failure and go on: a body stamp is
    // refused as the collection seam refuses it, not logged past.
    {
        const refusal = packageBodyObjectAndAppOwnerStampRefusal(plugin, ownerId, {
            apps: false,
            selfAsApp: Boolean(plugin.name && plugin.navigation),
        });
        if (refusal) throw refusal;
    }

    // Register objects (supports both Array and Map formats)
    if (plugin.objects) {
        try {
            if (Array.isArray(plugin.objects)) {
                this.logger.debug('Registering plugin objects (Array)', { pluginName, count: plugin.objects.length });
                for (const objDef of plugin.objects) {
                    const fqn = this._registry.registerObject(stampObjectPackage(objDef, ownerId, parentVersion), ownerId, pluginNamespace, 'own');
                    this.logger.debug('Registered Object', { fqn, from: pluginName });
                }
            } else {
                // Same contract statement as the manifest map branch above —
                // authored `ServiceObject`s (INPUT shape, ADR-0122 phase 2).
                const entries = Object.entries(plugin.objects) as [string, ServiceObject][];
                this.logger.debug('Registering plugin objects (Map)', { pluginName, count: entries.length });
                for (const [name, objDef] of entries) {
                    objDef.name = name;
                    const fqn = this._registry.registerObject(stampObjectPackage(objDef, ownerId, parentVersion), ownerId, pluginNamespace, 'own');
                    this.logger.debug('Registered Object', { fqn, from: pluginName });
                }
            }
        } catch (err: any) {
            this.logger.warn('Failed to register plugin objects', { pluginName, error: err.message });
        }
    }

    // Register plugin as app if it has navigation (for sidebar display)
    if (plugin.name && plugin.navigation) {
        try {
            const resolved = pluginNamespace ? this.resolveNavObjectNames(plugin, pluginNamespace) : plugin;
            registerAppNotingStamp(this._registry, resolved, ownerId, parentVersion);
            this.logger.debug('Registered plugin-as-app', { app: plugin.name, from: pluginName });
        } catch (err: any) {
            this.logger.warn('Failed to register plugin as app', { pluginName, error: err.message });
        }
    }

    // Register metadata arrays (actions, views, triggers, etc.) through the
    // SAME seam the manifest path uses — same stamping seam, one level down: a
    // nested plugin's declarations must carry the parent package's ADR-0010
    // provenance too, or the declared-≠-enforced hole reopens for packages
    // that ship a collection from a nested plugin (`capabilities` #5870;
    // `jobs` / `emailTemplates` / `tools` / `skills` #7049, which is why the
    // list is no longer copied here to be patched one name at a time; the
    // aggregated-view expansion, #7163, for why the loop BODY is no longer
    // copied here either).
    this.registerMetadataCollections(plugin, ownerId, 'nested plugin', parentVersion, packageBody);
}
