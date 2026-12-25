// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A package whose published definitions live in the project's own source files
 * instead of `sys_metadata`: the contract between the metadata doors here and
 * the host that owns the files.
 *
 * The host sets one {@link PackageSourceFiles} on the engine
 * (`engine.packageSourceFiles`). The only host that does is the server `os dev`
 * starts with its `--studio-files` switch on, so every read below answers "no
 * such package" anywhere else and each door behaves as it did.
 *
 * What a held package changes:
 *
 *  - it is a writable base ({@link isWritablePackage}) although the engine
 *    booted it from code, and its items are not sealed as a managed package's
 *    (`isArtifactBacked`): the files are the record, and Studio may edit them;
 *  - a draft of its item is stored as any draft is;
 *  - a publish hands the judged bodies to {@link PackageSourceFiles.publish}
 *    and writes no active row. `SysMetadataRepository` refuses an active write
 *    into it as the backstop.
 *
 * This module imports nothing from the protocol, so the CLI can implement the
 * contract without reaching the doors.
 */

/** One item of a held package, by its canonical (singular) type. */
export interface PackageSourceItemRef {
    readonly type: string;
    readonly name: string;
}

/** One item a publish writes. */
export interface PackageSourceItem extends PackageSourceItemRef {
    /** The body to serve once the publish lands: the draft, as the gates judged it. */
    readonly body: unknown;
    /**
     * The body served before this publish, `undefined` for an item nothing
     * serves yet. The host compares the two, so what the platform added when
     * it loaded the file (defaults, system fields) is never written into it.
     */
    readonly served: unknown;
    /**
     * True when the body is a saved draft: the publish refuses once the file
     * is not the one the draft was opened over. False for a body saved live.
     */
    readonly fromDraft: boolean;
}

/** One publish of a held package: every item it writes and every item it removes, as one unit. */
export interface PackageSourceChange {
    readonly packageId: string;
    readonly items: readonly PackageSourceItem[];
    readonly removed: readonly PackageSourceItemRef[];
}

/** The files of the packages a project keeps, as its host answers for them. */
export interface PackageSourceFiles {
    /** Are the published definitions of `packageId` this project's files? */
    holds(packageId: string): boolean;
    /** Do the files of `packageId` define this item? */
    hasItem(packageId: string, item: PackageSourceItemRef): boolean;
    /** Where the files of `packageId` are, as the project names it (`packages/ID`). For messages. */
    directoryOf(packageId: string): string;
    /**
     * A draft of the item was saved. `first` is true when none was pending
     * before it: the draft was opened over the file as it is now, and a
     * publish refuses once the file is another one.
     */
    draftSaved(packageId: string, item: PackageSourceItemRef, first: boolean): Promise<void>;
    /**
     * Create the package: write its files and serve it. Throws
     * {@link PackageSourceRefusal} and leaves nothing behind when it cannot.
     */
    create(manifest: Record<string, unknown>): Promise<void>;
    /**
     * Write the change to the files and serve it. Resolves once the running
     * server answers with the new definitions; throws
     * {@link PackageSourceRefusal} with every file as it was.
     */
    publish(change: PackageSourceChange): Promise<void>;
}

/** The types a held package's files can define. Every other type is refused at publish, by name. */
export const PACKAGE_SOURCE_TYPES: readonly string[] = ['object', 'view', 'app'];

/** Why the host refused, one per remedy. */
export type PackageSourceRefusalReason =
    /** The item's type has no file form yet. */
    | 'unsupported-type'
    /** The file is not the one the draft was opened over. */
    | 'file-changed'
    /** The file holds more than plain values, so rewriting it would lose something. */
    | 'file-holds-code'
    /** The body carries something the file form cannot say. */
    | 'not-writable-as-file'
    /** The build refused the package as it would be. */
    | 'build-refused';

const REFUSAL_ANSWER: Readonly<Record<PackageSourceRefusalReason, { code: string; status: number }>> = {
    'unsupported-type': { code: 'NOT_CREATABLE', status: 422 },
    'file-changed': { code: 'METADATA_CONFLICT', status: 409 },
    'file-holds-code': { code: 'ITEM_LOCKED', status: 409 },
    'not-writable-as-file': { code: 'INVALID_METADATA', status: 422 },
    'build-refused': { code: 'INVALID_METADATA', status: 422 },
};

/** A refusal of {@link PackageSourceFiles.create} or {@link PackageSourceFiles.publish}. Nothing was written. */
export class PackageSourceRefusal extends Error {
    readonly code: string;
    readonly status: number;

    constructor(
        readonly reason: PackageSourceRefusalReason,
        message: string,
        /** The item the refusal is about, when it is about one. */
        readonly item?: PackageSourceItemRef,
    ) {
        super(message);
        this.name = 'PackageSourceRefusal';
        const answer = REFUSAL_ANSWER[reason];
        this.code = answer.code;
        this.status = answer.status;
    }
}

/** Does this host write a newly created package into the project's files? */
export function createsPackagesAsFiles(engine: unknown): boolean {
    return (engine as { packageSourceFiles?: PackageSourceFiles } | null | undefined)?.packageSourceFiles !== undefined;
}

/**
 * The files `engine` keeps `packageId` in, or `undefined` when its published
 * definitions are not files: the one question every door asks.
 */
export function packageSourceFilesOf(engine: unknown, packageId: string | null | undefined): PackageSourceFiles | undefined {
    if (typeof packageId !== 'string' || packageId === '') return undefined;
    const files = (engine as { packageSourceFiles?: PackageSourceFiles } | null | undefined)?.packageSourceFiles;
    return files?.holds(packageId) ? files : undefined;
}

/** Is `artifact` (a registry item) one a held package's files define? */
export function isPackageSourceItem(engine: unknown, artifact: unknown): boolean {
    const owner = (artifact as { _packageId?: unknown } | null | undefined)?._packageId;
    return typeof owner === 'string' && packageSourceFilesOf(engine, owner) !== undefined;
}

/**
 * The answer of a package act this mode has no file form for (delete,
 * edit, move items in, revert): the files are the record, so an act that only
 * changed the running server would be undone by the next start.
 */
export function packageSourceActRefusal(files: PackageSourceFiles, packageId: string, action: string): { message: string; status: number; code: string } {
    const directory = files.directoryOf(packageId);
    return {
        message: `Cannot ${action} package '${packageId}' here: its definitions are the files in ${directory}, and this act `
            + `would not change them. Change the files in ${directory} instead; the running server picks the change up.`,
        status: 422,
        code: 'WRITABLE_PACKAGE_REQUIRED',
    };
}
