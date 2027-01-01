// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39282 — the metadata plugin's artifact door LOADS an artifact already built
 * and published, so its whole-artifact parse reads at rest: a flow carrying one
 * of the two durable-pause shapes (#38875 sequential, #38838 concurrent) loads
 * with a finding instead of throwing and dropping every package of the
 * artifact. This is the door `createStandaloneStack`, `os serve` and the verify
 * harness boot through (`artifactSource: { mode: 'local-file' }`).
 *
 * Driven end to end: the artifact is written to a file, the plugin is pointed
 * at it with `bootstrap: 'artifact-only'`, and `start()` reads, parses and
 * registers it. The fixture is HotCRM 7.0.1's `quote_generation`: one node,
 * two complementary CEL edges (or the same two unconditional) to two `screen`
 * nodes — in the revenue package at `packages[1]`, as a single-package
 * artifact's top-level `flows`, and inside the environment-artifact envelope.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectStackDefinitionSchema } from '@objectstack/spec';
import {
    APPROVER_ORGANIZATION_RULE_ID,
    BOOK_INCLUDE_QUESTION_MARK_RULE_ID,
    FLOW_CONCURRENT_PAUSE_RULE_ID,
    FLOW_SEQUENTIAL_PAUSE_RULE_ID,
} from '@objectstack/spec/automation';
import { MetadataPlugin } from './plugin.js';
// Pay the plugin's dynamic `@objectstack/metadata-fs` load during collection, never inside a case.
import '@objectstack/metadata-fs';

const screen = (id: string) => ({ id, type: 'screen', label: id, config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } });

function quoteGeneration(edges: 'complementary' | 'unconditional', extra: Record<string, unknown> = {}) {
    return {
        name: 'quote_generation',
        label: 'Generate Quote',
        type: 'screen',
        variables: [{ name: 'skippedCount', type: 'number', isInput: false, isOutput: false, defaultValue: 0 }],
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'notify_owner', type: 'notify', label: 'Notify owner', config: { title: 'Quote ready', recipients: 'owner_user' } },
            screen('result'),
            screen('result_partial'),
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'notify_owner' },
            { id: 'e6', source: 'notify_owner', target: 'result', ...(edges === 'complementary' ? { condition: 'skippedCount == 0' } : {}) },
            { id: 'e16', source: 'notify_owner', target: 'result_partial', ...(edges === 'complementary' ? { condition: '!(skippedCount == 0)' } : {}) },
        ],
        ...extra,
    };
}

const manifestOf = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: id.split('.').pop(), version: '7.0.1', type: 'app', engines: { protocol: '^19' }, ...extra,
});

/** Three packages, the flow in the revenue package at `packages[1]`. */
const packagesArtifact = (flow: unknown) => ({
    manifest: manifestOf('app.hotcrm'),
    packages: [
        { manifest: manifestOf('app.hotcrm.core') },
        { manifest: manifestOf('app.hotcrm.revenue', { flows: [flow] }) },
        { manifest: manifestOf('app.hotcrm.service', { dependencies: { 'app.hotcrm.revenue': '^7' } }) },
    ],
});

/** A single-package artifact: the flow in its top-level `flows`. */
const topLevelArtifact = (flow: unknown) => ({ manifest: manifestOf('app.hotcrm.revenue'), flows: [flow] });

/** The environment-artifact envelope a cloud-built artifact carries. */
const envelope = (metadata: unknown) => ({
    schemaVersion: '0.1', environmentId: 'env_test', commitId: 'c0ffee', checksum: 'a'.repeat(64), metadata,
});

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function ctxOf() {
    return {
        registerService: vi.fn(), registerServiceFactory: vi.fn(), getServiceScoped: vi.fn(), replaceService: vi.fn(),
        getService: vi.fn().mockReturnValue(null), getServices: vi.fn().mockReturnValue(new Map()),
        hook: vi.fn(), trigger: vi.fn(), getKernel: vi.fn(),
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    };
}

/** Boot the plugin on `artifact` through its local-file artifact door. */
async function boot(artifact: unknown) {
    const dir = mkdtempSync(join(tmpdir(), 'os-at-rest-39282-'));
    dirs.push(dir);
    const path = join(dir, 'objectstack.json');
    writeFileSync(path, JSON.stringify(artifact), 'utf8');
    const plugin = new MetadataPlugin({
        rootDir: dir, watch: false, config: { bootstrap: 'artifact-only' },
        artifactSource: { mode: 'local-file', path },
    }) as any;
    const ctx = ctxOf();
    await plugin.init(ctx);
    const started = plugin.start(ctx);
    const findings = (): string[] => ctx.logger.warn.mock.calls
        .map((c: unknown[]) => String(c[0]))
        .filter((l: string) => l.includes('[artifact_at_rest_finding]'));
    return { plugin, ctx, started, findings };
}

const RULES = [
    ['sequential (#38875)', 'complementary', FLOW_SEQUENTIAL_PAUSE_RULE_ID],
    ['concurrent (#38838)', 'unconditional', FLOW_CONCURRENT_PAUSE_RULE_ID],
] as const;

const SHAPES = [
    ['a three-package artifact, the flow at `packages[1]`', packagesArtifact, 'packages.1.manifest.flows.0.edges'],
    ['a single-package artifact, the flow in top-level `flows`', topLevelArtifact, 'flows.0.edges'],
    ['the environment-artifact envelope around the three packages', (f: unknown) => envelope(packagesArtifact(f)), 'metadata.packages.1.manifest.flows.0.edges'],
] as const;

describe.each(RULES)('the %s rule at the metadata artifact door', (_rule, edges, ruleId) => {
    it('premise: the strict whole-artifact parse refuses the same artifact', () => {
        expect(ObjectStackDefinitionSchema.safeParse(packagesArtifact(quoteGeneration(edges))).success).toBe(false);
        expect(ObjectStackDefinitionSchema.safeParse(topLevelArtifact(quoteGeneration(edges))).success).toBe(false);
    });

    it.each(SHAPES)('%s: loads, registers the flow, and warns once naming the rule, the node and the path', async (_shape, build, pathPrefix) => {
        const { plugin, started, findings } = await boot(build(quoteGeneration(edges)));
        await expect(started).resolves.toBeUndefined();
        expect(await plugin.manager.get('flow', 'quote_generation')).toBeTruthy();
        expect(findings()).toHaveLength(1);
        expect(findings()[0]).toContain(ruleId);
        expect(findings()[0]).toContain('`notify_owner`');
        expect(findings()[0]).toContain(pathPrefix);
    });

    it.each(SHAPES)('%s: a structural error beside the shape is still refused, and nothing loads', async (_shape, build) => {
        const { plugin, started } = await boot(build(quoteGeneration(edges, { bogus: 1 })));
        await expect(started).rejects.toThrow(/bogus/);
        expect(await plugin.manager.get('flow', 'quote_generation')).toBeFalsy();
    });
});

it('a clean artifact loads with no finding (the lit control)', async () => {
    const clean = { ...quoteGeneration('complementary'), edges: quoteGeneration('complementary').edges.slice(0, 2) };
    const { plugin, started, findings } = await boot(packagesArtifact(clean));
    await expect(started).resolves.toBeUndefined();
    expect(await plugin.manager.get('flow', 'quote_generation')).toBeTruthy();
    expect(findings()).toEqual([]);
});

describe('a book `include` pattern holding `?` at the metadata artifact door', () => {
    const book = (include: string) => ({
        name: 'ops_manual', label: 'Ops', audience: { permissionSet: 'ops' }, groups: [{ key: 'g', label: 'G', include }],
    });
    const artifact = (include: string) => ({
        manifest: manifestOf('app.docs'),
        packages: [
            { manifest: manifestOf('app.docs.core') },
            { manifest: manifestOf('app.docs.manual', { books: [book(include)] }) },
        ],
    });

    it('premise: the strict whole-artifact parse refuses the same artifact', () => {
        expect(ObjectStackDefinitionSchema.safeParse(artifact('guides?')).success).toBe(false);
    });

    it('loads, and warns once naming the rule and the path', async () => {
        const { started, findings } = await boot(artifact('guides?'));
        await expect(started).resolves.toBeUndefined();
        expect(findings()).toHaveLength(1);
        expect(findings()[0]).toContain(BOOK_INCLUDE_QUESTION_MARK_RULE_ID);
        expect(findings()[0]).toContain('packages.1.manifest.books.0.groups.0.include');
    });

    it('CONTROL: the same artifact with `guide*` loads with no finding', async () => {
        const { started, findings } = await boot(artifact('guide*'));
        await expect(started).resolves.toBeUndefined();
        expect(findings()).toEqual([]);
    });
});

it('a flow whose approver carries the retired `organization` loads, and warns once naming the rule and the path', async () => {
    const flow = {
        name: 'claim_approval', label: 'Claim approval', type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'position', value: 'cfo', organization: '$root' }] } },
            { id: 'done', type: 'end', label: 'Done' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'review' },
            { id: 'e2', source: 'review', target: 'done', label: 'approve' },
            { id: 'e3', source: 'review', target: 'done', label: 'reject' },
        ],
    };
    expect(ObjectStackDefinitionSchema.safeParse(packagesArtifact(flow)).success).toBe(false);
    const { plugin, started, findings } = await boot(packagesArtifact(flow));
    await expect(started).resolves.toBeUndefined();
    expect(await plugin.manager.get('flow', 'claim_approval')).toBeTruthy();
    expect(findings()).toHaveLength(1);
    expect(findings()[0]).toContain(APPROVER_ORGANIZATION_RULE_ID);
    expect(findings()[0]).toContain('packages.1.manifest.flows.0.nodes.1.config.approvers.0.organization');
});
