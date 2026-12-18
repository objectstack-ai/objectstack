// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2, ADR-0131 D6] `isArtifactBacked` — and through it
 * `isSealedManagedItem` — over a registry holder that is a stored row's
 * registration (`_storedRow: true`, stamped by `registerStoredPositionExtension`).
 *
 * The end-to-end pin (save → save → delete of a pair's `position_extension`
 * row over the real `SchemaRegistry`, `object_extension` as the control) is
 * `packages/objectql/src/protocol-position-extension-pair-row-seal.test.ts`.
 * This file pins the predicate's arms a real engine reaches only with two
 * packages holding one name: a stored row registered first does not hide a
 * shipped artifact registered beside it.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { ProtocolWriteGatesFacet } from './protocol-write-gates.js';

const PAIR = 'com.example.crm.custom';
const OTHER = 'com.example.other.custom';

const storedRow = { name: 'crm_sales_rep', extend: 'crm_sales_rep', _storedRow: true, _packageId: PAIR };
const shipped = { name: 'crm_sales_rep', extend: 'crm_sales_rep', _packageId: OTHER };

/** A host whose artifact lookup answers `first` and whose every-shipper read answers `all`. */
function host(first: unknown, all: unknown[]) {
    return {
        lookupArtifactItem: () => first,
        shippedArtifactsOf: () => all,
        isNestedArtifactField: () => false,
        isDeclaredCodeDatasource: () => false,
        registryAllowsOverlay: () => false,
    } as never;
}

const judge = (h: never) => ({
    artifactBacked: ProtocolWriteGatesFacet.isArtifactBacked(h, 'position_extension', 'crm_sales_rep'),
    sealed: ProtocolWriteGatesFacet.isSealedManagedItem(
        { isArtifactBacked: (t: string, n: string) => ProtocolWriteGatesFacet.isArtifactBacked(h, t, n), registryAllowsOverlay: () => false } as never,
        'position_extension', 'crm_sales_rep',
    ),
});

describe('isArtifactBacked — a stored row\'s registration ships nothing', () => {
    it('the pair\'s stored row alone is not artifact-backed, so it is not sealed', () => {
        expect(judge(host(storedRow, [storedRow]))).toEqual({ artifactBacked: false, sealed: false });
    });

    it('an unmarked holder (a code pair\'s shipped entry) stays artifact-backed and sealed', () => {
        expect(judge(host(shipped, [shipped]))).toEqual({ artifactBacked: true, sealed: true });
    });

    it('a stored row registered first does not hide another package\'s shipped artifact', () => {
        expect(judge(host(storedRow, [storedRow, shipped]))).toEqual({ artifactBacked: true, sealed: true });
    });

    it('a mark other than `true` is no mark', () => {
        const spoofed = { ...shipped, _storedRow: 'true' };
        expect(judge(host(spoofed, [spoofed]))).toEqual({ artifactBacked: true, sealed: true });
    });

    it('no holder: not artifact-backed, as before', () => {
        expect(judge(host(undefined, []))).toEqual({ artifactBacked: false, sealed: false });
    });
});
