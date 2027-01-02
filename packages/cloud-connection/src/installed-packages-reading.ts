// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44895] The packages installed on this deployment, registered for a boot
 * that only READS them: `os migrate record-depth` composes the deployment for
 * its declarations and starts no plugin, so the install-local door's
 * `kernel:ready` rehydrate never runs there, and the permission sets an
 * installed app brings were missing from the list without a word.
 *
 * The rules are the rehydrate's own, handed in by the door
 * (`MarketplaceInstallLocalPlugin.registerInstalledPackagesForReading`): which
 * ledger, in which order, and what makes an entry load. What this reading
 * leaves out is everything else the rehydrate does — no table is synced, no
 * handler bound, no seed merged, no route mounted, and no file written: the
 * ledger an earlier release kept in the working directory is read where it is
 * ({@link LocalManifestSource.listWithoutAdopting}).
 *
 * An entry the served boot would not load is an ANSWER here, not a log line:
 * the caller's list is incomplete without it and has to say so.
 */

import type { InstalledManifestEntry, SkippedManifestEntry } from './local-manifest-source.js';

/** One installed package this reading could not register, and why. */
export interface InstalledPackageNotRead {
    /** The ledger file that records the install. */
    file: string;
    /** The package's id and version, or `null` when the file could not say. */
    id: string | null;
    version: string | null;
    /**
     *  - `unreadable_file`: the ledger file could not be read as an install record;
     *  - `incompatible_protocol`: the package's declared range excludes this release (ADR-0087 D1);
     *  - `not_registered`: the engine did not take the package's metadata.
     */
    reason: 'unreadable_file' | 'incompatible_protocol' | 'not_registered';
    /** The refusal in the words of whoever refused it. */
    message: string;
}

/** What a reading of the install ledger registered, and what it could not. */
export interface InstalledPackagesReading {
    /** The directory the install records were read from. */
    ledger: string;
    /**
     * [#48201] Where the records came from, as an operator is told it, when
     * {@link ledger} is a temporary copy that is gone when the process exits:
     * the shared database holds them, and this server's own files say otherwise
     * or are not there. Absent when `ledger` is the deployment's own directory.
     */
    readFrom?: string;
    /** The packages whose metadata this boot now holds. */
    read: Array<{ id: string; version: string }>;
    /** The installed packages it does not hold. */
    notRead: InstalledPackageNotRead[];
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message || cause.name : String(cause));

/** Whether a parsed ledger file is an install record at all: `list()` parses, it does not judge the shape. */
function isInstallRecord(entry: unknown): entry is InstalledManifestEntry {
    const record = entry as { manifestId?: unknown; manifest?: unknown } | null;
    return typeof record === 'object' && record !== null && typeof record.manifestId === 'string'
        && typeof record.manifest === 'object' && record.manifest !== null;
}

export async function readInstalledPackages(input: {
    listing: { dir: string; entries: InstalledManifestEntry[]; skipped: SkippedManifestEntry[]; files: string[] };
    /** The rehydrate's order (ADR-0141 D5). */
    order: (entries: InstalledManifestEntry[]) => InstalledManifestEntry[];
    /** Judge and register one entry; the message when its protocol range excludes this release, a throw when it was refused. */
    load: (entry: InstalledManifestEntry) => Promise<{ incompatible?: string }>;
}): Promise<InstalledPackagesReading> {
    const { dir, entries, skipped, files } = input.listing;
    const fileOf = new Map<InstalledManifestEntry, string>(entries.map((entry, i) => [entry, files[i]!]));
    const read: InstalledPackagesReading['read'] = [];
    const notRead: InstalledPackageNotRead[] = skipped.map(({ file, cause }) =>
        ({ file, id: null, version: null, reason: 'unreadable_file', message: messageOf(cause) }));
    for (let i = 0; i < entries.length; i += 1) {
        if (!isInstallRecord(entries[i])) {
            notRead.push({ file: files[i]!, id: null, version: null, reason: 'unreadable_file', message: 'the file holds no install record' });
        }
    }
    for (const entry of input.order(entries.filter(isInstallRecord))) {
        const named = { file: fileOf.get(entry)!, id: entry.manifestId, version: entry.version };
        try {
            const { incompatible } = await input.load(entry);
            if (incompatible === undefined) read.push({ id: entry.manifestId, version: entry.version });
            else notRead.push({ ...named, reason: 'incompatible_protocol', message: incompatible });
        } catch (cause) {
            notRead.push({ ...named, reason: 'not_registered', message: messageOf(cause) });
        }
    }
    return { ledger: dir, read, notRead };
}
