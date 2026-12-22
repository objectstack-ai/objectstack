// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #26188 — a HIERARCHY scope (`own_and_reports` / `unit` / `unit_and_below`) on
 * a runtime with no hierarchy resolver: refused on publish, a `warning` on a
 * draft save, nothing at all when a resolver is mounted.
 *
 * Harness: none. `evaluateRuntimeAuthoringGate` is pure — resolver presence
 * arrives as an argument. The rows through `saveMetaItem` / `publishMetaItem`
 * and a real service registry are in `protocol.runtime-authoring-gate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { findHierarchyScopeGrants } from '@objectstack/spec/security';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

import {
    evaluateRuntimeAuthoringGate,
    HIERARCHY_SCOPE_CAPABILITY_REQUIRED,
    type RuntimeAuthoringIssue,
} from './runtime-authoring-gate.js';
import { HIERARCHY_SCOPE_USER_TEXT } from './runtime-authoring-gate.user-text.js';

const managerSet = (grant: Record<string, unknown> = { allowRead: true, readScope: 'unit_and_below' }) => ({
    name: 'sales_manager',
    label: 'Sales Manager',
    objects: { opportunity: grant },
});

const judge = (over: Partial<Parameters<typeof evaluateRuntimeAuthoringGate>[0]> = {}) =>
    evaluateRuntimeAuthoringGate({
        type: 'permission',
        name: 'sales_manager',
        state: 'active',
        body: managerSet(),
        hierarchyResolverMounted: false,
        ...over,
    });

const hierarchyIssues = (issues: ReadonlyArray<RuntimeAuthoringIssue>) =>
    issues.filter((i) => i.rule === HIERARCHY_SCOPE_CAPABILITY_REQUIRED);

describe('#26188 — hierarchy scope without a resolver (pure gate)', () => {
    it('resolver absent, publish: refused in the gate\'s one 422 envelope, located at the grant', () => {
        const verdict = judge();
        const err = verdict.error as (Error & { code?: string; status?: number; issues?: any[]; rulesRun?: string[] }) | null;
        expect(err).toBeInstanceOf(Error);
        expect({ code: err!.code, status: err!.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(hierarchyIssues(err!.issues ?? [])).toEqual([
            expect.objectContaining({
                severity: 'error',
                rule: HIERARCHY_SCOPE_CAPABILITY_REQUIRED,
                path: 'permissions.sales_manager.objects.opportunity.readScope',
            }),
        ]);
        expect(err!.rulesRun).toContain(HIERARCHY_SCOPE_CAPABILITY_REQUIRED);
    });

    it('the message opens with the sentence `defineStack` refuses the same grant with, and names the enterprise capability', () => {
        const [issue] = hierarchyIssues((judge().error as any).issues);
        const [grant] = findHierarchyScopeGrants([managerSet()]);
        expect(issue.message.startsWith(`${grant!.finding}. `)).toBe(true);
        expect(issue.message).toContain('`hierarchy-security`');
    });

    it('resolver absent, draft: the save is let through with the same finding as a warning advisory', () => {
        const published = hierarchyIssues((judge().error as any).issues)[0];
        const verdict = judge({ state: 'draft' });
        expect(verdict.error).toBeNull();
        expect(verdict.advisories).toEqual([{ ...published, severity: 'warning' }]);
    });

    it('every hierarchy depth, on either axis, is judged; own and org are not', () => {
        for (const scope of ['own_and_reports', 'unit', 'unit_and_below'] as const) {
            for (const key of ['readScope', 'writeScope'] as const) {
                const issues = hierarchyIssues((judge({ body: managerSet({ allowRead: true, allowEdit: true, [key]: scope }) }).error as any)?.issues ?? []);
                expect(issues.map((i: any) => i.path), `${key}=${scope}`).toEqual([`permissions.sales_manager.objects.opportunity.${key}`]);
            }
        }
        for (const scope of ['own', 'org'] as const) {
            const verdict = judge({ body: managerSet({ allowRead: true, readScope: scope }) });
            expect(verdict.error, scope).toBeNull();
            expect(verdict.advisories, scope).toEqual([]);
        }
    });

    it('resolver mounted: nothing changes on either door', () => {
        expect(judge({ hierarchyResolverMounted: true }).error).toBeNull();
        expect(judge({ hierarchyResolverMounted: true }).advisories).toEqual([]);
        expect(judge({ state: 'draft', hierarchyResolverMounted: true }).advisories).toEqual([]);
    });

    it('presence unknown (a host with no service registry, as the CLI): nothing is judged', () => {
        expect(judge({ hierarchyResolverMounted: undefined }).error).toBeNull();
        expect(judge({ state: 'draft', hierarchyResolverMounted: undefined }).advisories).toEqual([]);
    });

    it('only a permission write is judged', () => {
        const verdict = judge({ type: 'object', state: 'draft' });
        expect(verdict.advisories).toEqual([]);
    });
});

describe('hierarchy scope without a resolver: the sentence the author reads', () => {
    const OBJECTS = [{ name: 'opportunity', label: 'Deal', fields: {} }];
    const refusalOf = (over: Parameters<typeof judge>[0] = {}) =>
        hierarchyIssues((judge(over).error as any).issues)[0]!;
    const setOf = (key: string, scope: string) => managerSet({ allowRead: true, allowEdit: true, [key]: scope });

    it('every platform locale has its own sentence', () => {
        expect(Object.keys(HIERARCHY_SCOPE_USER_TEXT).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
        const said = PLATFORM_LOCALE_TAGS.map((tag) => refusalOf({ objects: OBJECTS, userTextLocales: [tag] }).userMessage);
        expect(new Set(said).size).toBe(PLATFORM_LOCALE_TAGS.length);
    });

    it('in every locale, each scope on each axis reads differently, names both labels, and shows no metadata key', () => {
        for (const tag of PLATFORM_LOCALE_TAGS) {
            const said: string[] = [];
            for (const key of ['readScope', 'writeScope']) {
                for (const scope of ['own_and_reports', 'unit', 'unit_and_below']) {
                    const issue = refusalOf({ body: setOf(key, scope), objects: OBJECTS, userTextLocales: [tag] });
                    expect(RuntimeAuthoringIssueSchema.safeParse(issue).success).toBe(true);
                    const text = issue.userMessage!;
                    expect(text, tag).toContain('Sales Manager');
                    expect(text, tag).toContain('Deal');
                    expect(text, tag).not.toMatch(/undefined|Scope\b|own_and|unit|hierarchy|sales_manager|opportunity/);
                    said.push(text);
                }
            }
            expect(new Set(said).size, tag).toBe(6);
        }
    });

    it('a Chinese author reads the set, the object, the setting and the change to make, in Setup\'s words', () => {
        expect(refusalOf({ objects: OBJECTS, userTextLocales: ['zh-CN', 'en'] }).userMessage).toBe(
            '权限集“Sales Manager”中“Deal”的“记录范围（看）”设为“本部门及下级”，当前环境不支持这一档：'
            + '拥有该权限集的人实际只能触及自己的记录。请改为“本人”或“全组织”。',
        );
    });

    it('the workspace default answers for a locale outside the table, and English when no locale is stated', () => {
        const english = refusalOf({ objects: OBJECTS }).userMessage;
        expect(english).toBe(
            'In permission set "Sales Manager", "Record scope (view)" for "Deal" is set to "Department and below", which this '
            + 'environment does not support: people with this set would reach only their own records. Choose "Own" or '
            + '"Whole organization" instead.',
        );
        expect(refusalOf({ objects: OBJECTS, userTextLocales: ['xx', 'de'] }).userMessage)
            .toBe(refusalOf({ objects: OBJECTS, userTextLocales: ['de'] }).userMessage);
        expect(refusalOf({ objects: OBJECTS, userTextLocales: ['xx'] }).userMessage).toBe(english);
    });

    it('a thing with no usable label is named by its API name; a batch draft of the object supplies its label', () => {
        const unlabelled = refusalOf({
            body: { ...managerSet(), label: ' ' },
            objects: [{ name: 'opportunity', label: { en: 'Deal' } }],
        }).userMessage;
        expect(unlabelled).toContain('"sales_manager"');
        expect(unlabelled).toContain('"opportunity"');
        const pending = { objects: [{ name: 'opportunity', label: 'Bid', fields: {} }] };
        expect(refusalOf({ objects: OBJECTS, pending }).userMessage).toContain('"Bid"');
    });

    it('a draft\'s warning carries the sentence in the request\'s language too', () => {
        const [advisory] = judge({ state: 'draft', userTextLocales: ['zh-CN'] }).advisories;
        expect(advisory!.severity).toBe('warning');
        expect(advisory!.userMessage).toBe(HIERARCHY_SCOPE_USER_TEXT['zh-Hans']({
            permissionSet: 'Sales Manager', object: 'opportunity', key: 'readScope', scope: 'unit_and_below',
        }));
    });

    it('the language changes nothing but the sentence', () => {
        const { userMessage: zh, ...zhRest } = refusalOf({ userTextLocales: ['zh-CN'] });
        const { userMessage: en, ...enRest } = refusalOf();
        expect(zh).not.toBe(en);
        expect(zhRest).toEqual(enRest);
    });
});
