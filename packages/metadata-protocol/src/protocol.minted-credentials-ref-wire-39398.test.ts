// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39398, ADR-0070 D1, ruling record 7408558495 (A2), premise 2] No wire
 * states `mintedCredentialsRef`.
 *
 * The own-reference judge (`protocol-datasource-credentials-ref.ts`) lets a
 * datasource body's `external.credentialsRef` through when it equals the
 * reference the caller states as `mintedCredentialsRef` and no other stored
 * datasource row holds it. The pass is sound only while that statement comes
 * from server code that has just sealed the secret: the datasource admin door
 * (`@objectstack/service-datasource`). A door that copied a client's value
 * into the request would let a client name a reference it never sealed.
 *
 * What is pinned, by reading the sources that build a save request:
 *  - (a) the three wire doors of the metadata save (the REST `/meta` route,
 *    the runtime dispatcher's `/meta` branch, the MCP draft door) never name
 *    the member: each builds its request field by field, and none of those
 *    fields is it;
 *  - (b) the spec's published request shape does not declare it, so the REST
 *    route, typed against that shape, cannot carry it without a compile
 *    error;
 *  - (c) the non-test sources that name it are the request type, the judge,
 *    the save that hands it to the judge, and the admin door's own write
 *    path; a new producer is a red here, and its reviewer decides whether it
 *    seals what it states.
 *
 * The body is no channel for it either: an `item` that carries the member is
 * pinned refused on the real save, beside the minted pass, in
 * `protocol.datasource-credentials-ref-own-reference.test.ts`.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MEMBER = 'mintedCredentialsRef';
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGES = join(HERE, '..', '..');
const read = (path: string) => readFileSync(join(PACKAGES, path), 'utf8');

/** The doors that build a metadata save request from a client's call. */
const WIRE_DOORS = [
    'rest/src/meta-item-write-routes.ts',
    'runtime/src/domains/meta.ts',
    'runtime/src/domains/mcp-authoring.ts',
] as const;

/** The non-test sources allowed to name the member, relative to `packages/`. */
const NAMERS = [
    'metadata-protocol/src/protocol-datasource-credentials-ref.ts',
    'metadata-protocol/src/protocol-door-requests.ts',
    'metadata-protocol/src/protocol-save.ts',
    'services/service-datasource/src/datasource-admin-service.ts',
    'services/service-datasource/src/datasource-record-save.ts',
].sort();

/** Every `.ts` / `.tsx` source under `dir`, tests, fixtures, builds and dependencies left out. */
function sources(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) {
            if (entry === '__tests__' || entry === 'test' || entry === 'tests') continue;
            sources(path, out);
        } else if (/\.tsx?$/.test(entry) && !/\.(test|spec|fixture|pin\.test)\.tsx?$/.test(entry) && !entry.endsWith('.d.ts')) {
            out.push(path);
        }
    }
    return out;
}

describe('[#39398, ruling record 7408558495 (A2)] no wire states `mintedCredentialsRef`', () => {
    it.each(WIRE_DOORS)('(a) %s builds its save request without the member', (door) => {
        const text = read(door);
        expect(text, `${door} calls the metadata save`).toMatch(/\.saveMetaItem\(/);
        expect(text.includes(MEMBER), `${door} names ${MEMBER}`).toBe(false);
    });

    it('(b) the spec\'s published save request does not declare it', () => {
        const spec = read('spec/src/api/protocol.zod.ts');
        expect(spec).toMatch(/SaveMetaItemRequestSchema/);
        expect(spec.includes(MEMBER)).toBe(false);
    });

    it('(c) the sources that name it are the request type, the judge, the save, and the admin door\'s write path', () => {
        const namers = sources(PACKAGES)
            .filter((path) => readFileSync(path, 'utf8').includes(MEMBER))
            .map((path) => relative(PACKAGES, path).split(sep).join('/'))
            .sort();
        expect(namers).toEqual(NAMERS);
    });
});
