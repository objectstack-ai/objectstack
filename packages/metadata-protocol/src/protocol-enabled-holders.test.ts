// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39654, ADR-0150 D5] `_env` beside one served holder names every holder
 * the read naming no package names. After a reboot the hydrator lays one of
 * two packages' stored rows into the bare slot of a name, so the registry
 * serves one holder while the read naming no package refuses naming both.
 * The admission's refusal carries the mark the `_env` doors read ("ask the
 * read naming no package") and the judgment restating that read's refusal.
 *
 * FROM (`main` c524352c, measured on a booted kernel through the runtime
 * dispatcher, both registration orders, both save orders): after a reboot
 * `_env` answered `409` naming only the package whose row was stored last,
 * while the bare read named both.
 */

import { describe, expect, it } from 'vitest';
// Paid at collection: the reach below loads it lazily inside a clocked case otherwise.
import '@objectstack/lint';
import { PackageScopedNameRefusedError, packageScopedRefusalMessage, type PackageScopedResolvableType } from '@objectstack/core';
import { admitEnvironmentQualifier } from './protocol-exact-qualifier.js';
import { ENVIRONMENT_READ_REFUSAL, type EnvironmentReadOutcome } from './protocol-enabled-holders.js';

const ALPHA = 'com.qa.row_alpha';
const GAMMA = 'com.qa.row_gamma';
const DISABLED = 'com.qa.row_beta';
const MARK = Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal');
const REQUEST = { type: 'dashboard', name: 'two_rows_dash' };

/** The registry after a reboot: one served holder of the name, a type read by package. */
function hostServing(holder: string, readsByPackage = true, shipsInCode = false) {
    return {
        engine: {
            registry: {
                readsByPackage: () => readsByPackage,
                resolveItem: () => undefined,
                packageScopedHoldersOf: () => [holder],
                getEnvironmentScopedItem: () => undefined,
                getPackageScopedItem: () => undefined,
                isPackageDisabled: (id: string) => id === DISABLED,
                getPackage: () => undefined,
                // A stored row, hydrated, is tenant-authored: no code artifact unless the holder ships one.
                getArtifactItem: () => (shipsInCode ? { name: REQUEST.name, _packageId: holder } : undefined),
            },
        },
    } as never;
}

/** The refusal the read naming no package throws, naming `holders` in the given order. */
function bareReadRefusal(holders: readonly string[]): PackageScopedNameRefusedError {
    const base = {
        status: 'refused' as const,
        reason: 'ambiguous-in-environment' as const,
        type: REQUEST.type as PackageScopedResolvableType,
        name: REQUEST.name,
        callerPackageId: null,
        candidates: holders.map((packageId) => ({ kind: 'package' as const, packageId })),
    };
    return new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
}

function admissionRefusal(host: never): PackageScopedNameRefusedError {
    try {
        admitEnvironmentQualifier(host, REQUEST);
    } catch (error) {
        return error as PackageScopedNameRefusedError;
    }
    throw new Error('admitEnvironmentQualifier admitted `_env`');
}

const namedBy = (error: unknown): string[] => ((error as PackageScopedNameRefusedError).refusal?.candidates ?? [])
    .map((candidate) => (candidate.kind === 'package' ? candidate.packageId : candidate.kind));

describe('[#39654] `_env` beside one served holder names every holder the read naming no package names', () => {
    it.each([ALPHA, GAMMA])('registry serving %s: the refusal names both row holders, sorted, as the bare read does', (served) => {
        const refusal = admissionRefusal(hostServing(served));
        expect([refusal.code, refusal.httpStatus, namedBy(refusal)]).toEqual(['RESOURCE_CONFLICT', 409, [served]]);
        expect((refusal as unknown as Record<symbol, unknown>)[MARK]).toBe(true);
        const judge = (refusal as unknown as Record<symbol, unknown>)[ENVIRONMENT_READ_REFUSAL] as
            (outcome: EnvironmentReadOutcome) => PackageScopedNameRefusedError | undefined;
        for (const order of [[GAMMA, ALPHA], [ALPHA, GAMMA]]) {
            const restated = judge({ error: bareReadRefusal(order) });
            expect([restated?.code, restated?.httpStatus, restated?.refusal.reason, namedBy(restated)])
                .toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier', [ALPHA, GAMMA]]);
            expect(restated?.message.split('\n')[0]).toContain(`"${ALPHA}"`);
            expect(restated?.message.split('\n')[0]).toContain(`"${GAMMA}"`);
        }
    });

    it('a disabled package the bare read names is not named', () => {
        const judge = (admissionRefusal(hostServing(ALPHA)) as unknown as Record<symbol, unknown>)[ENVIRONMENT_READ_REFUSAL] as
            (outcome: EnvironmentReadOutcome) => PackageScopedNameRefusedError | undefined;
        expect(namedBy(judge({ error: bareReadRefusal([DISABLED, GAMMA, ALPHA]) }))).toEqual([ALPHA, GAMMA]);
    });

    it('CONTROL: the read serving an item (the holder\'s, or one no package states) or failing with no refusal keeps the refusal naming the served holder; `_env` is not admitted', () => {
        const refusal = admissionRefusal(hostServing(ALPHA));
        const judge = (refusal as unknown as Record<symbol, unknown>)[ENVIRONMENT_READ_REFUSAL] as
            (outcome: EnvironmentReadOutcome) => PackageScopedNameRefusedError | undefined;
        expect(judge({ answer: { item: { name: REQUEST.name }, packageId: ALPHA } })).toBe(refusal);
        expect(judge({ answer: { item: { name: REQUEST.name } } })).toBe(refusal);
        expect(judge({ error: Object.assign(new Error('boom'), { code: 'INTERNAL_ERROR' }) })).toBe(refusal);
        expect(namedBy(refusal)).toEqual([ALPHA]);
    });

    it('CONTROL ([#32183]): a served holder shipping the name in code keeps the unmarked refusal naming it', () => {
        const refusal = admissionRefusal(hostServing(ALPHA, true, true));
        expect([refusal.code, refusal.httpStatus, namedBy(refusal), (refusal as unknown as Record<symbol, unknown>)[MARK]])
            .toEqual(['RESOURCE_CONFLICT', 409, [ALPHA], undefined]);
        expect((refusal as unknown as Record<symbol, unknown>)[ENVIRONMENT_READ_REFUSAL]).toBeUndefined();
    });

    it('CONTROL: a type the registry does not read by package keeps the unmarked refusal naming the served holder', () => {
        const refusal = admissionRefusal(hostServing(ALPHA, false));
        expect([refusal.code, namedBy(refusal), (refusal as unknown as Record<symbol, unknown>)[MARK]])
            .toEqual(['RESOURCE_CONFLICT', [ALPHA], undefined]);
    });
});
