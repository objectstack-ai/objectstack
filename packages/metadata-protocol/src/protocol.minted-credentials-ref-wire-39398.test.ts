// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39398, ADR-0070 D1, ruling record 7408558495 (A2), premise 2] The wire's
 * save request has no `mintedCredentialsRef`.
 *
 * The own-reference judge (`protocol-datasource-credentials-ref.ts`) lets a
 * datasource body's `external.credentialsRef` through when it equals the
 * reference the caller states as `mintedCredentialsRef` and no other stored
 * datasource row holds it. The pass is sound only while that statement comes
 * from server code that has just sealed the secret: the datasource admin door
 * (`@objectstack/service-datasource`). The member is declared on this
 * package's own request type (`protocol-door-requests.ts`) and nowhere on the
 * published one, `SaveMetaItemRequestSchema` in `@objectstack/spec/api`, which
 * is the shape the REST `/meta` route builds its request against, field by
 * field, so an undeclared member there is a compile error.
 *
 * What is pinned:
 *  - (a) the published request type refuses the member: a request literal
 *    naming it does not compile (the `@ts-expect-error` below fails the
 *    package's typecheck the day the member is published);
 *  - (b) the published schema drops it: a parsed request carries no
 *    `mintedCredentialsRef`, whatever the client sent;
 *  - (c) the body is no channel for it either: an `item` that carries the
 *    member is refused on the real save, beside the minted pass, in
 *    `protocol.datasource-credentials-ref-own-reference.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { SaveMetaItemRequestSchema, type SaveMetaItemRequest as PublishedSaveMetaItemRequest } from '@objectstack/spec/api';

const MEMBER = 'mintedCredentialsRef';

describe('[#39398, ruling record 7408558495 (A2)] the published save request has no `mintedCredentialsRef`', () => {
    it('(a) the published request type refuses a literal naming it', () => {
        const request: PublishedSaveMetaItemRequest = {
            type: 'datasource',
            name: 'warehouse',
            item: {},
            // @ts-expect-error -- the published save request declares no minted reference (ruling record 7408558495).
            mintedCredentialsRef: 'sys_secret:from_the_wire',
        };
        expect(request.type).toBe('datasource');
    });

    it('(b) the published schema drops it from a parsed request', () => {
        const parsed = SaveMetaItemRequestSchema.parse({
            type: 'datasource', name: 'warehouse', item: {}, [MEMBER]: 'sys_secret:from_the_wire',
        }) as Record<string, unknown>;
        expect(MEMBER in parsed).toBe(false);
        expect(Object.keys(SaveMetaItemRequestSchema.shape)).not.toContain(MEMBER);
    });
});
