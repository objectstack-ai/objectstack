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

    it('CONTROL — a report with no finding, from a check that sends no adjustments, words nothing', () => {
        expect(describeAccessFindings(NONE)).toEqual([]);
    });
});
