// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 21] The boot report of `ObjectStackProtocolImplementation`
 * that says out loud which stored ENVIRONMENT `sys_metadata` rows no read
 * serves because they overlay sealed managed content
 * (`reportSealedOverlayRows`, ADR-0131 D6): per type, a capped sample of
 * names and the two remedies. Moved out of `protocol.ts` whole.
 *
 * A MOVE, not a redesign. The function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same grouping by type,
 * the same sample cap, and the same warning text.
 *
 * ## How the moved body reaches the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning). The class keeps the method — the
 * published `dist/*.d.ts` lists its name, docblock and declared signature.
 * The body reads no member of the class, so there is no host: the method's
 * stub calls the plain function directly, as `namesWithOwnStoredRow`'s does
 * in `protocol-stored-overlay-reads.ts`. Its one caller keeps calling the
 * class method.
 *
 * The body reads none of `protocol.ts`'s module-level declarations. Nothing
 * re-exports this module, so the published surface does not move.
 *
 * ## A row beside one enabled holder names that holder's pair
 *
 * The delete the remedy used to prescribe is refused for most sealed types
 * while a code package ships the name (`403 NOT_OVERRIDABLE`, sealed against
 * removal; the step-18 entry `package-less-row-exact-address-by-type-class`
 * declares it), so "delete the stored row" was advice no door takes. For a
 * row of a type with a declared-override channel (ADR-0146) beside exactly
 * one enabled read-only holder, {@link sealedOverlayRowOf} resolves the
 * holder and its paired customization package (`pairOf`, ADR-0146 D3), and
 * the line says where the change belongs: a declared override in that pair.
 * The row stays at rest and served by no read, and the line prescribes no
 * delete for it.
 *
 * ## A row the delete door refuses is told so, not told to delete
 *
 * Whether the package-less delete of any other row is refused depends on the
 * kernel, as the step-18 entry `package-less-row-exact-address-by-type-class`
 * declares. On an environment kernel it answers `403 NOT_OVERRIDABLE` (sealed
 * against removal) for every sealed type whose overlay does not merge at
 * read: `hook`, `job`, `queue`, `sharing_rule`, `assignment_rule`, `agent`,
 * `api` and the rest of the sealed types with no override channel, and a
 * `flow`, `action`, `doc` or `mapping` row with no single pair to name. On a
 * host-config kernel `flow`, `action`, `doc`, `mapping` and `hook` answer 403
 * too, but the types that allow no runtime creation (`job`, `queue`,
 * `sharing_rule`, `assignment_rule`, `agent`, `api`) take the delete and the
 * row is removed. {@link sealedOverlayRowOf} asks the predicates
 * `deleteMetaItem` itself decides by on the kernel it runs on
 * (`refusesPackagelessRemoval`, `./protocol-packageless-removal-verdict.ts`).
 * A row it refuses is told it stays at rest, served by no read, with no
 * delete prescribed. A row the delete removes (a merge-at-read type: `page`,
 * `app`, `dataset`, `book`, `skill`; on a host-config kernel also the types
 * above that allow no runtime creation) keeps the remedy it had, word for
 * word.
 *
 * ## A row beside a package's stored row of the name is not told to delete
 *
 * [#48176] Where a package holds a stored row of the same name, such as the
 * customization in a `.custom` package, "delete the stored row" can be read
 * as, or reach, that row. A package-less row beside one
 * ({@link packagesStoringRowBeside}) is told it needs no delete, and the line
 * names the package whose row is to be left alone.
 */

import { pairOf } from '@objectstack/metadata-core';
import { isOverridableMetadataType } from '@objectstack/spec/kernel';
import { pluralToSingular } from '@objectstack/spec/shared';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { isWritablePackage } from './package-writability.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import { canonicalMetaType } from './protocol-meta-type-schema.js';
import { boundPackageOf } from './protocol-package-bindings.js';
import { refusesPackagelessRemoval } from './protocol-packageless-removal-verdict.js';
import type { ProtocolHost } from './protocol-host.js';

/**
 * One row the census names. `holder` and `pair` are set together, only for a
 * row {@link sealedOverlayRowOf} found beside one enabled read-only holder of
 * an overridable type whose pair resolves; `basedOn` is that holder's
 * manifest version when it declares one.
 */
export interface SealedOverlayRow {
    type: string;
    name: string;
    holder?: string;
    pair?: string;
    basedOn?: string;
    /** Set when `deleteMetaItem` refuses the package-less delete of the row on this kernel ({@link refusesPackagelessRemoval}). */
    removalRefused?: true;
    /** The packages that hold a stored row of the same name beside this package-less one, sorted ({@link packagesStoringRowBeside}). */
    beside?: readonly string[];
}

/** The columns of a stored row {@link packagesStoringRowBeside} reads. */
type StoredRowAddress = Readonly<Record<'type' | 'name' | 'package_id', unknown>>;

/**
 * The packages the other rows of `record`'s name are bound to, sorted, where
 * `record` is bound to none; empty for a row bound to a package, which every
 * door addresses by that package.
 */
export function packagesStoringRowBeside(records: readonly StoredRowAddress[], record: StoredRowAddress): string[] {
    if (boundPackageOf(record.package_id) !== undefined) return [];
    const type = pluralToSingular(String(record.type));
    const beside = records
        .filter((other) => other.name === record.name && pluralToSingular(String(other.type)) === type)
        .flatMap((other) => boundPackageOf(other.package_id) ?? []);
    return [...new Set(beside)].sort();
}

/**
 * The census entry for the stored row `(type, name)`: its holder and that
 * holder's paired customization package when the name has exactly ONE
 * enabled holder (a disabled package holds no name, ADR-0150 D3), the holder
 * is a read-only code package (a writable one is edited in place and has no
 * pair, ADR-0146 D3), the type takes a declared override (ADR-0146 D2), and
 * `pairOf` answers a pair. Otherwise the bare `{ type, name }`, carrying
 * `removalRefused` when `deleteMetaItem` refuses the delete naming no package
 * on the kernel it runs on ({@link refusesPackagelessRemoval}).
 */
export function sealedOverlayRowOf(
    host: Pick<ProtocolHost, 'engine' | 'environmentId' | 'isArtifactBacked' | 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'originGatedRemovalRefusal' | 'packagedBaseRefusal' | 'registryAllowsOverlay' | 'shippedArtifactsOf'>,
    type: string,
    name: string,
): SealedOverlayRow {
    const bare: SealedOverlayRow = refusesPackagelessRemoval(host, canonicalMetaType(type), name)
        ? { type, name, removalRefused: true }
        : { type, name };
    if (!isOverridableMetadataType(canonicalMetaType(type))) return bare;
    const registry = (host.engine as {
        registry?: { isPackageDisabled?(id: string): boolean; getPackage?(id: string): { manifest?: { version?: unknown } } | undefined };
    } | undefined)?.registry;
    const enabled = [...shippingPackageIds(host.shippedArtifactsOf(type, name))]
        .filter((id) => registry?.isPackageDisabled?.(id) !== true);
    if (enabled.length !== 1) return bare;
    const holder = enabled[0]!;
    if (isWritablePackage(host.engine, holder)) return bare;
    const installed = installedManifestsOfEngine(host.engine);
    const pair = pairOf(holder, installed);
    if (!pair.ok) return bare;
    const version = registry?.getPackage?.(holder)?.manifest?.version;
    return { type, name, holder, pair: pair.value, ...(typeof version === 'string' && version !== '' ? { basedOn: version } : {}) };
}

/** The body of `ObjectStackProtocolImplementation#reportSealedOverlayRows`; the method's docblock there is its contract. */
export function reportSealedOverlayRows(rows: ReadonlyArray<SealedOverlayRow>): void {
    if (rows.length === 0) return;
    const SAMPLE_PER_TYPE = 5;
    const byType = new Map<string, string[]>();
    for (const { type, name } of rows) {
        const names = byType.get(type) ?? [];
        names.push(name);
        byType.set(type, names);
    }
    const detail = Array.from(byType.entries())
        .map(([type, names]) => {
            const shown = names.slice(0, SAMPLE_PER_TYPE);
            const more = names.length > shown.length ? `, +${names.length - shown.length} more` : '';
            return `${type}×${names.length} (${shown.join(', ')}${more})`;
        })
        .join('; ');
    const paired = rows.filter((row) => typeof row.holder === 'string' && typeof row.pair === 'string');
    const refused = rows.filter((row) => !paired.includes(row) && row.removalRefused === true);
    const beside = rows.filter((row) => !paired.includes(row) && !refused.includes(row) && (row.beside?.length ?? 0) > 0);
    // The package's own row of such a name, reported too, is the one the remedy says to leave.
    const besideName = (row: SealedOverlayRow) => beside.some((other) => other.type === row.type && other.name === row.name);
    const others = rows.filter((row) => !paired.includes(row) && !refused.includes(row) && !besideName(row)).length;
    const SAMPLE_PAIRED = 10;
    const pairedShown = paired.slice(0, SAMPLE_PAIRED).map((row) =>
        `${row.type} ${row.name} in ${row.pair} (overrides: { package: '${row.holder}'` +
        `${row.basedOn ? `, basedOn: '${row.basedOn}'` : ''} })`);
    const pairedMore = paired.length > pairedShown.length ? `; +${paired.length - pairedShown.length} more` : '';
    const pairedRemedy = paired.length === 0 ? '' :
        ` A row beside the one enabled package that ships its name is that package's customization: to keep ` +
        `the change, save it as a declared override in the package's paired customization package — ` +
        `${pairedShown.join('; ')}${pairedMore}. The stored row stays at rest, served by no read; no delete ` +
        `is needed for it.`;
    const refusedTypes = Array.from(new Set(refused.map((row) => row.type)));
    const refusedRemedy = refused.length === 0 ? '' :
        ` A row of type ${refusedTypes.join(' or ')} is sealed against removal as well: the delete naming no package ` +
        `answers 403 NOT_OVERRIDABLE while a package ships the name, and no metadata door removes it. Such a row ` +
        `stays at rest, served by no read; no delete is needed for it. To keep the change, re-express it as a new ` +
        `item under a new name (a linkage-free clone of the managed item), or ship it as a new version of the ` +
        `package that ships the name.`;
    const besideShown = beside.slice(0, SAMPLE_PAIRED).map((row) => `${row.type} ${row.name} beside the row of ${row.beside!.join(' and ')}`);
    const besideMore = beside.length > besideShown.length ? `; +${beside.length - besideShown.length} more` : '';
    const besideRemedy = beside.length === 0 ? '' :
        ` A row of no package whose name a package holds a stored row of as well needs no delete: ` +
        `${besideShown.join('; ')}${besideMore}. It stays at rest, served by no read. Leave the package's row where ` +
        `it is: it can be the customization in use. To keep the change of the old row, make it in the package's row.`;
    const othersRemedy = others === 0 ? '' :
        `${paired.length + refused.length + beside.length === 0 ? '' : ' For every other row:'} To keep ` +
        `the change, re-express it as a new item under a new ` +
        `name (a linkage-free clone of the managed item), then delete the stored row; otherwise delete the ` +
        `stored row.`;
    console.warn(
        `[Protocol] [metadata_sealed_overlay_unserved] ${rows.length} active environment sys_metadata row(s) ` +
        `overlay an item a managed package ships, on a type that is sealed against overlays (ADR-0131 D6): ` +
        `${detail}. No read serves them — the package's own definition is served. ` +
        `Each row is kept at rest, untouched (an object's table and its columns stay as they are).` +
        `${pairedRemedy}${refusedRemedy}${besideRemedy}${othersRemedy}`,
    );
}
