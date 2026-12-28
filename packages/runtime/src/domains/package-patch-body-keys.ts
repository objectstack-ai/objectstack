// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39576] `PATCH /api/v1/packages/:id`'s closed body-key set, and the
 * refusal of a key outside it.
 *
 * The door reads the `manifest` wrapper (when it is an object) and, flat or
 * inside it, `name`, `description`, `version`, `dependencies` and `syncable`
 * (`packages.ts`, the PATCH branch). Any other key was dropped without a word:
 * `{ name, picklistExtensions }` answered `200` with the name saved and the
 * extension gone, so an administrator or an agent believed it was stored. The
 * sentence mirrors the query-parameter refusal every closed door answers
 * (`unknownQueryParamRefusalMessage`, `@objectstack/rest`): the unread keys,
 * sorted, then the keys this door reads.
 *
 * A module of its own because `packages.ts` is over a thousand lines: the
 * door keeps only the call.
 */

/** The keys the door reads, flat or under {@link PACKAGE_PATCH_WRAPPER_KEY}. */
export const PACKAGE_PATCH_BODY_KEYS: readonly string[] = Object.freeze(['dependencies', 'description', 'name', 'syncable', 'version']);

/** The wrapper the door also accepts the keys under. */
export const PACKAGE_PATCH_WRAPPER_KEY = 'manifest';

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The located sentence for a PATCH body carrying a key the door does not
 * read, or `undefined` when it carries none (or is no object at all, which
 * the door's own "nothing to update" answers). A key inside the wrapper is
 * named `manifest.<key>`; beside an object wrapper, every other top-level key
 * is unread, the five included.
 */
export function packagePatchBodyKeyRefusal(body: unknown): string | undefined {
    if (!isRecord(body)) return undefined;
    const wrapper = body[PACKAGE_PATCH_WRAPPER_KEY];
    const wrapped = isRecord(wrapper);
    const permitted = new Set(PACKAGE_PATCH_BODY_KEYS);
    const unknown = wrapped
        ? [
            ...Object.keys(body).filter((key) => key !== PACKAGE_PATCH_WRAPPER_KEY),
            ...Object.keys(wrapper).filter((key) => !permitted.has(key)).map((key) => `${PACKAGE_PATCH_WRAPPER_KEY}.${key}`),
        ]
        : Object.keys(body).filter((key) => !permitted.has(key));
    if (unknown.length === 0) return undefined;
    unknown.sort();
    const subject = unknown.length === 1
        ? `The "${unknown[0]}" body key is not read by this endpoint.`
        : `The body keys ${unknown.map((key) => `"${key}"`).join(', ')} are not read by this endpoint.`;
    return `${subject} This endpoint will not silently ignore a key it does not read — a dropped key answers `
        + `as if it were saved. Supported keys: ${PACKAGE_PATCH_BODY_KEYS.join(', ')}, flat or all under `
        + `\`${PACKAGE_PATCH_WRAPPER_KEY}\`; a package's metadata is saved as items through /api/v1/meta, not here.`;
}

/** The keys the door reads as strings; `dependencies` is judged by `ManifestSchema`. */
export const PACKAGE_PATCH_STRING_KEYS: readonly string[] = Object.freeze(['description', 'name', 'version']);

const typeName = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** [ADR-0171 D6.6] The key the door reads as `true` or `false`. */
export const PACKAGE_PATCH_BOOLEAN_KEY = 'syncable';

/**
 * The located sentence for a PATCH body carrying a string key the door reads
 * with a value that is not a string, or `syncable` with one that is not
 * `true` or `false`; `undefined` when it carries neither.
 *
 * The door reads `name`, `description` and `version` only when they are
 * strings, so `{ name: 42, description: 'x' }` answered `200` with the
 * description saved and the rename gone: the same silent drop
 * {@link packagePatchBodyKeyRefusal} refuses for an unread key, on a key the
 * door does read. Asked after that refusal, so the body's keys are the door's
 * own; a key inside the wrapper is named `manifest.<key>`.
 */
export function packagePatchBodyTypeRefusal(body: unknown): string | undefined {
    if (!isRecord(body)) return undefined;
    const wrapper = body[PACKAGE_PATCH_WRAPPER_KEY];
    const wrapped = isRecord(wrapper);
    const src = wrapped ? wrapper : body;
    const located = (key: string) => `"${wrapped ? `${PACKAGE_PATCH_WRAPPER_KEY}.` : ''}${key}" (got ${typeName(src[key])})`;
    const wrong = PACKAGE_PATCH_STRING_KEYS
        .filter((key) => src[key] !== undefined && typeof src[key] !== 'string')
        .map(located);
    if (wrong.length === 0) {
        const flag = src[PACKAGE_PATCH_BOOLEAN_KEY];
        if (flag === undefined || typeof flag === 'boolean') return undefined;
        return `The ${located(PACKAGE_PATCH_BOOLEAN_KEY)} body key must be true or false. This endpoint will not `
            + `silently ignore a value it cannot read — a dropped value answers as if it were saved.`;
    }
    const subject = wrong.length === 1
        ? `The ${wrong[0]} body key must be a string.`
        : `The body keys ${wrong.join(', ')} must be strings.`;
    return `${subject} This endpoint will not silently ignore a value it cannot read — a dropped value answers `
        + `as if it were saved. \`${PACKAGE_PATCH_STRING_KEYS.join('`, `')}\` are strings; \`dependencies\` maps `
        + `package ids to version requirements.`;
}
