// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Three Setup pages open from the toolbar of the list they belong to, not from
// the menu (#47925): All Members on Work Queues, Failing Jobs on Job Runs,
// Standard Unit Decimals on Units of Measure. Who may not open the page is not
// offered its button. The console draws no list action whose
// `requiredPermissions` the reader lacks; this file holds each button to what
// its page asks for.
//
// It lives here because the three objects, the settings page and the shipped
// permission sets belong to five packages, and `packages/cli` depends on all.

import { describe, expect, it } from 'vitest';
import { SysJobRun } from '@objectstack/platform-objects/audit';
import { SysUnit } from '@objectstack/platform-objects/system';
import { securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SysQueue } from '@objectstack/plugin-sharing';

type Action = { name: string; type?: string; target?: string; locations?: readonly string[]; requiredPermissions?: readonly string[] };

const button = (object: { actions?: readonly unknown[] }, name: string): Action => {
    const found = ((object.actions ?? []) as Action[]).find((a) => a.name === name);
    expect(found, `the list declares ${name}`).toBeDefined();
    expect(found).toMatchObject({ type: 'url', locations: ['list'] });
    return found!;
};

describe('Setup pages opened from a list (#47925): who may not open the page is not offered its button', () => {
    it('All Members asks for the capability the Queue Members menu entry asked for', () => {
        expect(button(SysQueue, 'open_all_members')).toMatchObject({
            target: '/apps/setup/sys_queue_member',
            requiredPermissions: ['manage_platform_settings'],
        });
    });

    it('Failing Jobs asks for the capability its settings page reads with', () => {
        // `failing-job-notice.test.ts` in service-job holds it to the manifest's own `readPermission`.
        expect(button(SysJobRun, 'open_failing_jobs')).toMatchObject({
            target: '/apps/setup/system/settings/failing_jobs',
            requiredPermissions: ['manage_platform_settings'],
        });
    });

    it('Standard Unit Decimals asks for nothing, because every shipped set that reads the units reads it too', () => {
        const open = button(SysUnit, 'open_standard_unit_decimals');
        expect(open.target).toBe('/apps/setup/sys_standard_unit_setting');
        expect(open.requiredPermissions).toBeUndefined();

        const reads = (set: (typeof securityDefaultPermissionSets)[number], object: string): boolean => {
            const objects = (set.objects ?? {}) as Record<string, { allowRead?: boolean } | undefined>;
            return (objects[object] ?? objects['*'])?.allowRead === true;
        };
        const readers = securityDefaultPermissionSets.filter((set) => reads(set, 'sys_unit'));
        // Control: the walk finds sets that read the units, and one that does not.
        expect(readers.map((s) => s.name)).toEqual(expect.arrayContaining(['organization_admin', 'member_default']));
        expect(readers.length).toBeLessThan(securityDefaultPermissionSets.length);
        expect(readers.filter((set) => !reads(set, 'sys_standard_unit_setting')).map((s) => s.name)).toEqual([]);
    });
});
