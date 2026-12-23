// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One path segment, decoded for a door whose `catch` answers through
 * `deps.errorFromThrown`.
 *
 * `decodeURIComponent` throws a bare `URIError` on a segment that is not valid
 * percent-encoding (`%zz`, `%E0%A4%A`), which that exit answers as
 * `500 INTERNAL_ERROR`. The request is what is wrong, so the throw declares
 * `400 VALIDATION_ERROR` and names the segment, in the words of the automation
 * connector doors (`./domains/automation.ts`). `what` is the segment's name as the
 * caller knows it, such as `package id`; the text sent is not repeated.
 *
 * It decides nothing about order: a door calls it where it decoded before,
 * after the authority checks it already asks.
 */
export function decodePathSegment(segment: string, what: string): string {
    try {
        return decodeURIComponent(segment);
    } catch {
        throw Object.assign(
            new Error(`The ${what} in the path is not a valid URL-encoded segment.`),
            { status: 400, code: 'VALIDATION_ERROR' },
        );
    }
}
