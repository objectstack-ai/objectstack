// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #22057 — every `registerItem(` call in `protocol.ts` carries a recorded
 * disposition, so the closing card's classification cannot go stale when a
 * registration is added, removed or re-scoped.
 *
 * `SchemaRegistry.registerItem(type, item, keyField)` with no package id
 * writes the registry's bare slot for the name, and `SchemaRegistry.getItem`
 * answers that slot ahead of every package's own entry, whichever package the
 * read names. The question each row below answers is the card's: can this
 * registration put a body bound to one package under a bare name that
 * another package ships? Where it can for a VIEW, the registration first asks
 * `anotherPackageShips` and skips the name (#21980's shape for an expansion),
 * and the reads answer the body from its stored row. The behaviour is pinned
 * in `protocol.org-scoped-write-refused.test.ts`, block (j).
 *
 * ⛔ View only. For every other type a row bound to one package, of a name two
 * packages ship, holds the bare entry with its own body and envelope, as
 * #4624 rules (`objectql`'s `protocol-boot-hydration-scoped.test.ts`,
 * ADR-0048); block (j)'s control (e) pins that here.
 *
 * The population is the card's enumeration command,
 * `git grep -n "registerItem(" -- packages/metadata-protocol/src/protocol.ts`:
 * its matches are the calls below, mentions inside comments, and one
 * `unregisterItem(`. Each call is keyed by the class member it sits in and its
 * argument text, which survive line moves and fail on any change of scope. A
 * new call, a removed one or a re-scoped one turns this red until its row is
 * recorded here with its disposition (and the card's table in the PR that
 * adds it).
 *
 * [#29985] …and every `protocol-*.ts` module of the split, by the same rule:
 * the codemod split moved member bodies out of `protocol.ts` (ruling E's host
 * split), and a body that moves takes its calls with it. A site in a moved
 * body is keyed by its module and the function it sits in, and reads the
 * class as `host.` where `protocol.ts` reads it as `this.`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { recordLentEnvelope } from './protocol-lent-envelope-heal.js';
import type { LentEnvelopeRow } from './protocol-lent-envelope-heal.js';

const SOURCE = readFileSync(fileURLToPath(new URL('./protocol.ts', import.meta.url)), 'utf8');
const CALLEE = 'registerItem(';

/** A class member's header in `protocol.ts`: four spaces, optional modifiers, its name, its parameter list. */
const MEMBER_HEADER = /^ {4}(?:(?:private|public|protected|static|async|override|readonly)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\(/;
/** [#29985] A module function's header in a split module: optional `export` and `async`, `function`, its name, its parameter list. */
// [#29985 facade] ...or, in a codemod module, a facet's static method at the class's depth.
const FUNCTION_HEADER = /^(?:(?:export )?(?:async )?function | {4}static (?:async )?)([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\(/;
/** A line of a comment: a block comment's body or opener, or a line comment. */
const COMMENT_LINE = /^\s*(?:\*|\/\*|\/\/)/;

/** One scanned file: `protocol.ts` (no `file`) or a split module, with the header shape its members carry. */
interface Scanned { readonly file?: string; readonly text: string; readonly lines: readonly string[]; readonly header: RegExp }
/**
 * [#29985] `protocol.ts`, then every module of the split: `protocol-*.ts`
 * beside it, tests excluded (the census's own module pattern, `HOST_SPLIT.module`
 * in `scripts/check-durability-degradation-log-level.mjs`).
 */
const SCANNED: readonly Scanned[] = [
    { text: SOURCE, lines: SOURCE.split('\n'), header: MEMBER_HEADER },
    ...readdirSync(fileURLToPath(new URL('.', import.meta.url)))
        .filter((file) => /^protocol-[a-z0-9-]+\.ts$/.test(file))
        .sort()
        .map((file) => {
            const text = readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), 'utf8');
            return { file, text, lines: text.split('\n'), header: FUNCTION_HEADER };
        }),
];

interface Site { readonly file?: string; readonly member: string; readonly args: string }
interface Located extends Site { readonly line: number; readonly headerLine: number; readonly scanned: Scanned }

/** The member a source offset sits in: the nearest member header above it. */
function memberAt(scanned: Scanned, offset: number): { name: string; line: number } {
    for (let line = scanned.text.slice(0, offset).split('\n').length - 1; line >= 0; line--) {
        const header = scanned.header.exec(scanned.lines[line]);
        if (header) return { name: header[1], line };
    }
    return { name: '(no member)', line: -1 };
}

/** Every `registerItem(` call on a code line, in every scanned file: not `unregisterItem(`, not inside a comment. */
function callsOf(): Located[] {
    const calls: Located[] = [];
    for (const scanned of SCANNED) {
        const { text, lines } = scanned;
        for (let at = text.indexOf(CALLEE); at !== -1; at = text.indexOf(CALLEE, at + 1)) {
            if (/[A-Za-z_$]/.test(text[at - 1] ?? '')) continue;
            const line = text.slice(0, at).split('\n').length - 1;
            if (COMMENT_LINE.test(lines[line])) continue;
            let end = at + CALLEE.length;
            for (let depth = 1; depth > 0 && end < text.length; end++) {
                if (text[end] === '(') depth++;
                else if (text[end] === ')') depth--;
            }
            const args = text.slice(at + CALLEE.length, end - 1).replace(/\s+/g, ' ').trim().replace(/,$/, '');
            const member = memberAt(scanned, at);
            calls.push({ ...(scanned.file ? { file: scanned.file } : {}), member: member.name, args, line, headerLine: member.line, scanned });
        }
    }
    return calls;
}

type Disposition = 'no' | 'yes, view only: skips a name another package ships'
    // [#37500] The uninstall heal: a view, or a dashboard / report / email-template row bound to the package
    // that left, whose borrowed envelope the hydrator then declines (#29600).
    | 'yes, view and the #29600 types bound to the package that left: skips a name another package ships';

/**
 * The recorded disposition of every call. `path`: the callers that reach it
 * and the kernels it registers on. `why`: why it cannot put a body bound to
 * one package under a name another package ships, or how it skips that name.
 */
const SITES: ReadonlyArray<Site & {
    readonly disposition: Disposition;
    readonly path: string;
    readonly why: string;
    /** For a `yes`: the source text that keeps the skip to `view`. */
    readonly viewOnlyBy?: string;
}> = [
    {
        file: 'protocol-registry-hydration.ts', member: 'applyObjectRegistryMutation', args: 'request.type, request.item, \'name\'', disposition: 'no',
        path: 'applyRegistryWriteThrough for `object` (a save, a publish, a rollback, a revert, a replica\'s mutation), on every kernel',
        why: 'an object: the entry lands in the generic map, which no read serves an object from (getItem, listItems and '
            + 'getArtifactItem read the object contributors for `object`); an object has one code owner (ADR-0029 D3), '
            + 'and a row bound to another package is refused (D9.9, OBJECT_OVERLAY_PACKAGE_MISMATCH)',
    },
    {
        // [#23233] The body carries the row's package binding (`withRowBinding`); the disposition is unchanged.
        // [#28412] The body is built one line above (`registered`) so a flow row's `package_id` column is
        // recorded on it (`bindStoredRow`) before it registers; the body and the disposition are unchanged.
        // [#33127] A row bound to a package, of a type the registry reads by package, registers in that
        // package's own overlay slot (`storedRowPackage`), never under the bare name: the fifth argument.
        file: 'protocol-registry-hydration.ts', member: 'hydrateOverlayIntoRegistry',
        args: 'type, registered, \'name\' as any, undefined, overlaySlot ? { storedRowPackage: rowPackage } : undefined',
        disposition: 'yes, view only: skips a name another package ships',
        // [#23298] The write-through runs wherever the registry takes the kernel's stored rows.
        path: 'the list\'s hydration on an unscoped kernel; the write-through on an unscoped kernel and on an environment kernel that hydrated its own store; the boot\'s loadMetaFromDb on every kernel',
        why: 'a stored row: a view row bound to a package is not registered where another package ships its name, and the '
            + 'reads answer it from its row; a row bound to a package, of a type the registry reads by package, lands in '
            + 'that package\'s own overlay slot, never the bare name (#33127); a package-less row, and every other type, '
            + 'register as before (#4624)',
        viewOnlyBy: 'const bound = canonicalType === \'view\' ? boundPackageOf(options.packageId) : undefined;',
    },
    {
        file: 'protocol-registry-hydration.ts', member: 'healSoleHolderEnvelopes', args: 'record.type, registered, \'name\'', disposition: 'no',
        path: '[#32820] the registry\'s enable notice (onPackageEnabled) and [#38754] its install notice (onPackageInstalled), for an entry the read-side hydrator built under a sole holder\'s envelope that the slot still holds',
        why: 'the same package-less row the hydrator registered, built again for the holders served now: its body binds to no '
            + 'package (withRowBinding with none), and it wears the one served holder\'s envelope or, with two, none',
    },
    {
        file: 'protocol-registry-hydration.ts', member: 'healSoleHolderEnvelopes', args: 'record.type, sitting, \'name\'', disposition: 'no',
        path: '[#38754] the put-back the heal records for a registration run (recordRestoreOnRefusal), run only when a later member of an artifact run is refused after an install announcement built the entry again',
        why: 'the same package-less row entry the hydrator (or an earlier heal) registered, put back as it was, only while the '
            + 'slot no longer holds it; it binds to no package and wears the envelope it wore before the refused install',
    },
    {
        file: 'protocol-awaited-override-base.ts', member: 'layUnderArrivedBases',
        args: '\'action\', mergeArtifactProtection(\'action\', registered, artifact), \'name\', undefined, { storedRowPackage: rowPackage }',
        disposition: 'no',
        path: '[ADR-0146 D2/D9] the registry\'s install notice (onPackageInstalled), for a declared override of an action the hydrator registered before the package it customizes was installed',
        why: 'the same stored row the hydrator registered, built again under its base\'s envelope as the hydrator lays it with the '
            + 'base already there: it lands in the row\'s own package\'s overlay slot (the fifth argument), never under the bare '
            + 'name, and only while that slot still holds it',
    },
    {
        file: 'protocol-leftover-doc-heal.ts', member: 'healLeftoverDocRows', args: 'type, entry, \'name\'', disposition: 'no',
        path: '[#40387, #40496] the put-back the heal records for a registration run (recordRestoreOnRefusal), run only when a later member of an artifact run is refused after an announcement (install, enable, disable or uninstall) took the entry down',
        why: 'the same package-less doc row entry (or [#40496] one of a sealed sibling type: app, page, dataset, book, mapping) the '
            + 'hydrator registered in the bare slot, put back as it was, only while the slot no longer holds it; none is a view, and '
            + 'the entry binds to no package',
    },
    {
        file: 'protocol-lent-envelope-heal.ts', member: 'healLentEnvelopes',
        args: 'row.type, stateTenantAuthorship(withRowBinding(row.data, row.options.packageId)), \'name\'',
        disposition: 'yes, view and the #29600 types bound to the package that left: skips a name another package ships',
        path: '[#37500] the registry\'s uninstall notice (onPackageUninstalled), for a bare-slot entry the hydrator built under the uninstalled package\'s envelope that the slot still holds, just before the row is handed back to hydrateOverlayIntoRegistry',
        why: 'the same stored row the hydrator registered, stated with its own binding (withRowBinding) and no envelope: a view '
            + 'row bound to a package is not registered where another package ships its name, as the hydrator skips it; '
            + '[#29600, L1-a 7635151645 R1] nor a dashboard, report or email-template row bound to the package that left, '
            + 'whose borrowed envelope the hydrator declines (the #4624 two-holder case cannot arise: one holder left)',
        viewOnlyBy: 'const bound = row.canonicalType === \'view\' ? boundPackageOf(row.options.packageId) : undefined;',
    },
    {
        file: 'protocol-lent-envelope-heal.ts', member: 'layHandedBackExpansions', args: 'row.type, stateTenantAuthorship(item), \'name\'',
        disposition: 'yes, view only: skips a name another package ships',
        path: '[#41033] the uninstall heal (healLentEnvelopes, from the registry\'s onPackageUninstalled), for a handed-back view container row, just before the row is handed back to hydrateOverlayIntoRegistry, whose reconcile registers the same names again; '
            + '[#42032] on the declined arm too (a container row bound to the package that left, under a container name another package ships, the hydrator\'s recordDeclinedViewRow record included)',
        why: 'an expansion of the stored container, as the reconcile expands it, stated tenant-authored, only where the bare '
            + 'entry still wears the uninstalled package\'s envelope; a name another installed package ships is skipped, as '
            + 'the reconcile skips it (the uninstalled package asked as the name\'s own, so the entry it lent is no other '
            + 'package\'s artifact); a name whose slot another lent-envelope record still holds (a view item stored '
            + 'under the list\'s own name) is skipped too, left to that record\'s own hand-back (contract review 7845757790, S2); '
            + 'a record the heal left to another package\'s artifact holds no entry of its own row and does not count '
            + '(contract review 7848699482, S3); the host is the hydrator\'s, whose signature names expandRuntimeViewContainer '
            + '(contract review 7845757790, N1)',
        viewOnlyBy: 'if (row.canonicalType !== \'view\') return;',
    },
    {
        file: 'protocol-lent-envelope-heal.ts', member: 'layHandedBackExpansions',
        args: 'row.type, stateTenantAuthorship(withRowBinding(stripDerivedProvenance(sitting), row.options.packageId)), \'name\'',
        disposition: 'yes, view only: skips a name another package ships',
        path: '[#42032, contract review 7866670986 M1] the same pre-lay, for each name the handed-back view container row expanded to when its record was made (while the uninstalled package was installed) that its expansion no longer yields',
        why: 'the entry the row\'s old expansion registered, with no envelope (stripDerivedProvenance), the row\'s own binding '
            + '(withRowBinding) and tenant-authored, under the same three guards as the row above (the guards are one '
            + 'closure), so the reconcile\'s walk can retire it; the row never registers there again, as a restart '
            + 'registers nothing there',
        viewOnlyBy: 'if (row.canonicalType !== \'view\') return;',
    },
    {
        file: 'protocol-lent-envelope-heal.ts', member: 'layWithheldExpansions', args: 'row.type, item, \'name\'',
        disposition: 'yes, view only: skips a name another package ships',
        path: '[#42191] the uninstall heal (healLentEnvelopes, from the registry\'s onPackageUninstalled), for a view container row on record that this uninstall does not hand back',
        why: 'an expansion of the stored container, as the reconcile expands it (the host\'s expandRuntimeViewContainer, asked tenant-authored), '
            + 'only on a name nothing answers, which the reconcile had left to the package that has now gone; a name another installed '
            + 'package ships is skipped, as the reconcile skips it',
        viewOnlyBy: 'if (row.canonicalType !== \'view\' || row.expanded === undefined) continue;',
    },
    {
        // [#23198] Moved from hydrateExpandedViewItems into the one reconcile, which that hydration calls.
        // [#30147] The reconcile's body moved to its facet module by the codemod's members pass; the disposition is unchanged.
        file: 'protocol-registry-hydration.ts', member: 'reconcileViewExpansions', args: 'type, item, \'name\' as any',
        disposition: 'yes, view only: skips a name another package ships',
        path: 'hydrateExpandedViewItems (from hydrateOverlayIntoRegistry), for each expansion of a stored view container',
        why: 'an expansion: not registered where another package ships its name (#21980), and the by-name read answers it '
            + 'from its stored container row',
        viewOnlyBy: 'if (canonicalMetaType(type) !== \'view\') return;',
    },
    {
        file: 'protocol-registry-hydration.ts', member: 'restoreArtifactRegistryView', args: 'type, baseline.data, \'name\'',
        disposition: 'yes, view only: skips a name another package ships',
        path: 'the delete\'s heal, tier 2 (deleteMetaItem, revertCommit\'s removal, a replica\'s removal), on an unscoped kernel',
        why: 'the metadata service\'s baseline: a view baseline bound to a package is not re-registered where another '
            + 'package ships the name; tier 1 finds no bare entry to drop for a row the hydration skipped',
        viewOnlyBy: 'const bound = canonicalMetaType(type) === \'view\'',
    },
    {
        // [#41797, ADR-0168 D3.3] A customer's adjustment of an app's permission set.
        file: 'protocol-permission-extension-item.ts', member: 'registerStoredPermissionExtension',
        args: 'PERMISSION_EXTENSION_TYPE, item, \'name\', packageId', disposition: 'no',
        path: 'the write-through and the boot hydration of a `permission_extension` row (hydrateOverlayIntoRegistry, '
            + 'applyRegistryWriteThrough) and the delete\'s resync (resyncStoredPermissionExtensions), on every kernel that '
            + 'hydrates its store',
        why: 'a `permission_extension` row is registered under its own type, in the slot of the `.custom` pair it is bound to '
            + '(the fourth argument), never under a bare name: a row bound to no package is not registered at all, and '
            + 'the doors refuse to write one bound to anything but the app\'s pair',
    },
    {
        // [#41797] …and the put-back of the other packages' registrations of the same set.
        file: 'protocol-permission-extension-item.ts', member: 'withdrawRegistered',
        args: 'PERMISSION_EXTENSION_TYPE, { ...it }, \'name\', ownerOf(it)', disposition: 'no',
        path: 'registerStoredPermissionExtension (replacing the pair\'s prior registration) and resyncStoredPermissionExtensions',
        why: 'an entry the registry already held under its type, put back as it was, in the slot of the package it is '
            + 'stamped with (`_packageId`): it never moves to a bare name or to another package\'s slot',
    },
    {
        // [#41796, ADR-0168 D3.2] A customer's adjustment of an app's position.
        file: 'protocol-position-extension-item.ts', member: 'registerStoredPositionExtension',
        args: 'POSITION_EXTENSION_TYPE, item, \'name\', packageId', disposition: 'no',
        path: 'the write-through and the boot hydration of a `position_extension` row (hydrateOverlayIntoRegistry, '
            + 'applyRegistryWriteThrough) and the delete\'s resync (resyncStoredPositionExtensions), on every kernel that '
            + 'hydrates its store',
        why: 'a `position_extension` row is registered under its own type, in the slot of the `.custom` pair it is bound to '
            + '(the fourth argument), never under a bare name: a row bound to no package is not registered at all, and '
            + 'the doors refuse to write one bound to anything but the app\'s pair',
    },
    {
        // [#41796] …and the put-back of the other packages' registrations of the same position, after the
        // registry's by-name unregister took every holder of the name.
        file: 'protocol-position-extension-item.ts', member: 'withdrawRegistered',
        args: 'POSITION_EXTENSION_TYPE, { ...it }, \'name\', ownerOf(it)', disposition: 'no',
        path: 'registerStoredPositionExtension (replacing the pair\'s prior registration) and resyncStoredPositionExtensions',
        why: 'an entry the registry already held under its type, put back as it was, in the slot of the package it is '
            + 'stamped with (`_packageId`): it never moves to a bare name or to another package\'s slot',
    },
];

const keyOf = (site: Site) => `${site.file ? `${site.file} ` : ''}${site.member}: ${CALLEE}${site.args})`;

describe('[#22057] every registerItem( in protocol.ts has a recorded disposition', () => {
    const found = callsOf();

    it('the calls in the source are exactly the recorded ones', () => {
        const recorded = SITES.map(keyOf).sort();
        const inSource = found.map(keyOf).sort();
        expect(
            inSource.filter((key) => !recorded.includes(key)),
            'a registration with no recorded disposition: classify it (can it put a body bound to one package under a '
            + 'bare name that another package ships?) and record it in SITES',
        ).toEqual([]);
        expect(recorded.filter((key) => !inSource.includes(key)), 'a recorded registration that is no longer in the source').toEqual([]);
        expect(inSource, 'each call once').toEqual(recorded);
    });

    it('the population is the card\'s enumeration command: the calls, plus mentions in comments and unregisterItem(', () => {
        // Non-vacuity: a scan that found nothing, or lost the members, cannot pass the test above by accident.
        expect(found).toHaveLength(SITES.length);
        expect(found.filter((site) => site.member === '(no member)')).toEqual([]);
        const callLines = new Set(found.map((site) => `${site.file ?? ''}:${site.line}`));
        const others = SCANNED.flatMap((scanned) => scanned.lines.map((text, line) => ({ text, line, file: scanned.file ?? '' })))
            .filter(({ text, line, file }) => text.includes(CALLEE) && !callLines.has(`${file}:${line}`));
        expect(
            others.filter(({ text }) => !COMMENT_LINE.test(text) && !text.includes(`un${CALLEE}`)).map(({ text }) => text.trim()),
            'a line the command prints that is neither a recorded call, a comment, nor unregisterItem(',
        ).toEqual([]);
        // Every other spelling of the method on a code line is the hydrator's capability probe.
        const spelled = SCANNED.flatMap((scanned) => scanned.lines).filter((text) => !COMMENT_LINE.test(text) && /(?<![A-Za-z_$])registerItem\b/.test(text))
            .filter((text) => !text.includes(CALLEE));
        // [#41796] …and the `position_extension` module's: its registry type's member, and the probes of its two registrations;
        // [#41797] the `permission_extension` module's three, first in file order.
        expect(spelled.map((text) => text.trim())).toEqual([
            'registerItem?(type: string, item: unknown, keyField?: string, packageId?: string): void;',
            'if (typeof registry?.registerItem !== \'function\') return false;',
            '|| typeof registry.registerItem !== \'function\') return;',
            'registerItem?(type: string, item: unknown, keyField?: string, packageId?: string): void;',
            'if (typeof registry?.registerItem !== \'function\') return false;',
            '|| typeof registry.registerItem !== \'function\') return;',
            'if (!registry || typeof registry.registerItem !== \'function\') return false;',
        ]);
    });

    it('each registration that skips a name another package ships asks anotherPackageShips before it registers', () => {
        for (const site of SITES.filter((s) => s.disposition !== 'no')) {
            const call = found.find((f) => keyOf(f) === keyOf(site));
            expect(call, keyOf(site)).toBeDefined();
            const body = call!.scanned.lines.slice(call!.headerLine, call!.line).join('\n');
            // [#29985] A moved body reads the class as `host.` (ruling E's rewrite set).
            expect(body, `${site.member}: the question asked ahead of its registration`).toMatch(/\b(?:this|host)\.anotherPackageShips\(/);
        }
    });

    // [#37500] The uninstall heal's skip also covers the #29600 types bound to the package that left
    // (its census row's `why`); its view arm is the text pinned here.
    it('each skip is kept to view (the uninstall heal adds the #29600 decline), so every other type registers as #4624 rules', () => {
        for (const site of SITES.filter((s) => s.disposition !== 'no')) {
            expect(site.viewOnlyBy, `${site.member}: the text that keeps it to view`).toBeDefined();
            expect(SCANNED.reduce((n, scanned) => n + scanned.text.split(site.viewOnlyBy!).length - 1, 0), `${site.member}: ${site.viewOnlyBy}`).toBe(1);
        }
    });

    it('the question is the one predicate, over every package that can ship the name', () => {
        // [#29985 facade] The class keeps the signature and a one-line delegation;
        // the body is its facet's static method, reading the class as `host`.
        expect(SOURCE).toMatch(
            /\n {4}private anotherPackageShips\(type: string, name: string, own: unknown, shipping\?: ShippingPackages\): boolean \{\n[^\n]*\n {8}return ProtocolRegistryHydrationFacet\.anotherPackageShips\(protocolHost\(this\), type, name, own, shipping\);\n {4}\}\n/,
        );
        const hydration = readFileSync(fileURLToPath(new URL('./protocol-registry-hydration.ts', import.meta.url)), 'utf8');
        expect(hydration).toMatch(
            /\n {4}static anotherPackageShips\(host: Pick<ProtocolHost, 'shippedArtifactsOf'>, type: string, name: string, own: unknown, shipping\?: ShippingPackages\): boolean \{\n {8}return host\.shippedArtifactsOf\(type, name, shipping\)\n/,
        );
    });
});

/**
 * [#41033, zone ruling on 7840130497 (A)] `layHandedBackExpansions` above
 * reads `expandRuntimeViewContainer` off the host the hydrator handed
 * `recordLentEnvelope`. [#42032, contract review 7845757790 N1] The member is
 * required there, and the hydrator's own signature names it, so a host
 * without it no longer compiles and the warning it was loud with is gone.
 * That the protocol's own host carries it is pinned through the real protocol
 * in `objectql`'s `package-uninstall-lent-envelope-heal.test.ts`.
 */
describe('[#41033] the uninstall heal, a handed-back view container and the host\'s expandRuntimeViewContainer', () => {
    const LEFT = 'com.acme.alpha';
    const container = { name: 'account', object: 'account', list: { type: 'grid', columns: ['name'] } };

    function uninstallWith(expand: LentEnvelopeRow['host']['expandRuntimeViewContainer']) {
        const listeners: Array<(packageId: string) => void> = [];
        const registered = { ...container, _packageId: LEFT, _provenance: 'package' };
        const entries = new Map<string, unknown>([['account', registered]]);
        const registry = {
            getItem: (_type: string, name: string) => entries.get(name),
            registerItem: vi.fn((_type: string, item: { name: string }) => { entries.set(item.name, item); }),
            onPackageUninstalled: (listener: (packageId: string) => void) => { listeners.push(listener); return () => {}; },
        };
        const host = {
            anotherPackageShips: () => false,
            hydrateOverlayIntoRegistry: vi.fn(async () => true),
            expandRuntimeViewContainer: expand,
        } as unknown as LentEnvelopeRow['host'];
        recordLentEnvelope(registry, 'view', 'account', undefined, {
            host, type: 'view', canonicalType: 'view', name: 'account', member: undefined, data: container,
            options: { packageId: null, organizationId: null }, lender: LEFT, registered,
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect(listeners, 'the record subscribed the heal to the uninstall notice').toHaveLength(1);
            listeners[0]!(LEFT);
            return { warned: warn.mock.calls.map((call) => String(call[0])), host };
        } finally {
            warn.mockRestore();
        }
    }

    it('the host is asked for the expansion, tenant-authored, nothing is warned, and the row is handed back', () => {
        const expand = vi.fn(() => []);
        const { warned, host } = uninstallWith(expand as never);
        expect(warned).toEqual([]);
        expect(expand).toHaveBeenCalledWith('view', expect.objectContaining({ name: 'account' }), expect.objectContaining({ tenantAuthored: true }));
        expect(host.hydrateOverlayIntoRegistry).toHaveBeenCalledTimes(1);
    });

    it('a host without it is refused by type', () => {
        type Host = LentEnvelopeRow['host'];
        // @ts-expect-error [#42032, N1] the member is required: no host the hydrator hands the heal lacks it.
        const lacking: Host = { anotherPackageShips: () => false, hydrateOverlayIntoRegistry: async () => true };
        expect(lacking).toBeDefined();
    });
});
