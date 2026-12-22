// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [objectstack#42663] The access findings' sentences, which a host's own install
 * door shares off the package entry. The install-local door's use of them
 * is pinned in `marketplace-install-local-access-upgrade.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { describeAccessFindings } from './access-upgrade-findings.js';

const NONE = { orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [] };

describe('describeAccessFindings', () => {
    it('words a switch-off the upgrade drops, and an adjustment with the sentence that asks for its acknowledgement', () => {
        const findings = describeAccessFindings({
            ...NONE,
            orphans: [{ type: 'permission', name: 'crm_viewer', packageId: 'com.acme.crm', switchedOff: true }],
            adjustments: [{
                class: 'in_force_wider_than_app', type: 'permission_extension', name: 'crm_rep',
                describe: 'Yours is wider.', acknowledgement: { required: true, describe: 'It needs acknowledging.' },
            }],
        });
        expect(findings.map((f) => [f.kind, f.describe])).toEqual([
            ['orphan', "permission 'crm_viewer' carries a switch-off in this system, and the upgrade no longer ships it, so the switch would cover nothing."],
            ['access-adjustment', 'Yours is wider. It needs acknowledging.'],
        ]);
    });

    it('[#42711] keeps the sentence the check worded for the reader\'s locale, in every family', () => {
        const describe = '（检查给出的句子）';
        const findings = describeAccessFindings({
            orphans: [{ type: 'permission', name: 'a', switchedOff: true, describe }],
            reEnablements: [{ type: 'permission', name: 'b', packageId: 'p', candidates: [{ name: 'c', positions: ['d'] }], describe }],
            collisions: [{ rule: 'e', rowId: 'r', organizationId: null, describe }],
            brokenReferences: [{ type: 'permission', name: 'f', missing: [{ kind: 'object', name: 'g' }], describe }],
            uncoveredDenies: [{ managedSet: 'h', customerSet: 'i', object: 'j', fields: [{ field: 'j.k', denies: 'read' }], describe }],
        });
        expect(findings.map((f) => f.kind)).toEqual(['re-enablement', 'orphan', 'collision', 'broken-reference', 'uncovered-deny']);
        expect(new Set(findings.map((f) => f.describe))).toEqual(new Set([describe]));
    });

    it('CONTROL — a report with no finding, from a check that sends no adjustments, words nothing', () => {
        expect(describeAccessFindings(NONE)).toEqual([]);
    });
});
