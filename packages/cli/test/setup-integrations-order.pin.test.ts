// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The MERGED-ORDER pin for Setup → Integrations & Developer.
//
// ---------------------------------------------------------------------------
// What this pins
// ---------------------------------------------------------------------------
// `SETUP_APP` declares `group_integrations_dev` as an empty anchor (ADR-0029 D7),
// answering for the retired `group_integrations` through `renamedFrom` (#39053).
// The platform contributes its own entries (API Keys, OAuth Applications and Calendar
// Subscriptions at 100, Public Forms at 500, Data Retention and File Storage at 520,
// `setup-nav.contributions.ts`); every other entry is contributed at runtime by the package that owns
// the capability, and `SchemaRegistry.applyNavContributions` orders the
// contributions by their `priority`, lowest first. Since #39058 placed each
// contributor in the regrouped Setup, the capability entries read:
//
//   Datasources                  `@objectstack/service-datasource`
//   Cloud Connection             `@objectstack/cloud-connection`
//   Webhooks / HTTP Deliveries   `@objectstack/plugin-webhooks`
//   Connector Credentials        `@objectstack/service-automation`
//   Connector Connections        `@objectstack/service-automation` (same contribution)
//   Slack                        `@objectstack/service-messaging` (with connector-slack composed)
//   Search Terms                 `@objectstack/service-segmenter` (#47491)
//   Knowledge Sync Status        `@objectstack/service-knowledge` (#47491)
//
// The last two moved here from Apps & AI with the platform's Data Retention and
// File Storage: pages rarely opened, so they close the folded group, after
// Public Forms. The second test below holds that whole tail.
//
// Each contributor states the group's other priorities in its own header so
// that its number sorts where it means to — and nothing held those headers to
// the code. A later contributor could renumber one of the four and silently
// reorder the menu an administrator reads. This file is that hold.
//
// ⛔ The priorities are READ from the real contributions, never copied here as
// literals: a pin that restated `110` / `120` would pass beside a source that
// had moved, as long as nobody re-ran the arithmetic. What the file does state
// is the ORDER of the ids, which is the user-visible fact under protection.
//
// The group carries no gate (#47926), so a contribution into it is judged entry
// by entry. The last test holds every entry this repository puts in the group
// to a gate of its own; Calendar Subscriptions, every Setup reader's, is the
// one exception, by name.
//
// Each contributor holds a priority of its own, so every tier boundary is
// pinned as an order. Inside a tier (one contribution's items) the ids are
// compared as a set, as before #39058, when two contributors shared one
// priority and the fold's stable sort left them to registration order.
//
// The contributions are matched by the group they NAME, read as the served
// anchor or one of its `renamedFrom` ids off `SETUP_APP`: `service-automation`
// still names the retired `group_integrations` until its own one-line move
// (#39058, after PR #39144), and this pin orders its entries either way. Whether
// an id is retired is `checkNavContributionGroupRenames`' question, not this
// file's.
//
// ---------------------------------------------------------------------------
// Why it lives in `packages/cli/test/`
// ---------------------------------------------------------------------------
// The same reason as `connect-agent-both-halves-wire.pin.test.ts` beside it:
// this is a COMPOSED fact across eight packages and the registry fold, and
// `packages/cli` is the only workspace package that depends on all of them.
//
// Four of the eight register their contribution from inside `init()` through
// the `manifest` service rather than exporting it, so they are booted here on
// a context that serves exactly that service — the shape
// `packages/cli/scripts/check-app-nav-i18n.mjs` boots plugins with.
// `@objectstack/service-automation` registers its bundle at `kernel:ready`,
// which this context never fires, so its exported bundle is read directly, as
// that gate does too. `@objectstack/service-messaging` registers its Slack
// bundle at `kernel:ready` too, and only with connector-slack composed; it is
// read the same way.

import { describe, expect, it } from 'vitest';
import { CLOUD_CONNECTION_UI_BUNDLE } from '@objectstack/cloud-connection';
import { CONNECT_AGENT_UI_BUNDLE } from '@objectstack/mcp';
import { SchemaRegistry } from '@objectstack/objectql';
import { SETUP_APP, SETUP_NAV_CONTRIBUTIONS } from '@objectstack/platform-objects/apps';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { CONNECTOR_CREDENTIALS_UI_BUNDLE } from '@objectstack/service-automation';
import { DatasourceAdminServicePlugin } from '@objectstack/service-datasource';
import { KnowledgeServicePlugin } from '@objectstack/service-knowledge';
import { SLACK_SETUP_UI_BUNDLE } from '@objectstack/service-messaging';
import { SegmenterServicePlugin } from '@objectstack/service-segmenter';

type AnyRec = Record<string, any>;

// [#39053] The served anchor, and the ids it answers for through `renamedFrom`.
const SERVED_GROUP = 'group_integrations_dev';
const ANCHOR = (SETUP_APP.navigation ?? []).find((item: AnyRec) => item?.id === SERVED_GROUP) as AnyRec | undefined;
const GROUP_IDS: ReadonlySet<string> = new Set([SERVED_GROUP, ...((ANCHOR?.renamedFrom as string[] | undefined) ?? [])]);
const PLATFORM = '@objectstack/platform-objects';

/** A capability package's contribution into the served group (the platform's own edges excluded). */
const isCapabilityEntry = ({ packageId, contribution }: { packageId: string; contribution: AnyRec }): boolean =>
    packageId !== PLATFORM && GROUP_IDS.has(String(contribution.group));

/**
 * The group, in the order an administrator reads it. Each inner array is one
 * priority tier; ids inside a tier are compared as a set (see the header).
 */
const EXPECTED_TIERS: readonly (readonly string[])[] = [
    ['nav_datasources'],
    ['nav_cloud_connection'],
    ['nav_webhooks', 'nav_http_deliveries'],
    // One contribution carries both, in this order (ADR-0143 D5 added the second).
    ['nav_connector_credentials', 'nav_connector_connections'],
    ['nav_slack'],
    ['nav_search_terms'],
    ['nav_knowledge_sync_states'],
];

/**
 * The manifests a plugin registers from `init()`, captured off a context that
 * serves the `manifest` service and inert, complete stand-ins for the rest of
 * the interface (`packages/core/src/types.ts`), so a missing member cannot be
 * misread as a plugin that contributes nothing.
 */
async function manifestsRegisteredBy(plugin: { init(ctx: any): Promise<void> | void }): Promise<AnyRec[]> {
    const manifests: AnyRec[] = [];
    const ctx = {
        getService: (name: string) => (name === 'manifest' ? { register: (m: AnyRec) => manifests.push(m) } : undefined),
        registerService: () => {},
        registerServiceFactory: () => {},
        replaceService: () => {},
        getServiceScoped: async () => undefined,
        getServices: () => new Map(),
        hook: () => {},
        trigger: async () => {},
        logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
        getKernel: () => undefined,
    };
    await plugin.init(ctx);
    return manifests;
}

/** Every Setup contribution the composition carries, tagged with its package. */
async function setupContributions(): Promise<Array<{ packageId: string; contribution: AnyRec }>> {
    const sources: Array<[string, AnyRec[]]> = [
        ['@objectstack/plugin-webhooks', await manifestsRegisteredBy(new WebhookOutboxPlugin({ autoEnqueue: false }))],
        ['@objectstack/service-datasource', await manifestsRegisteredBy(new DatasourceAdminServicePlugin({}) as any)],
        // Still read although it does not contribute here: Connect an AI
        // Assistant sits in `group_apps_ai` (#39058), and the "nothing
        // contributes into the group that this pin does not order" check below
        // reds if it moves into this one.
        ['@objectstack/mcp', [CONNECT_AGENT_UI_BUNDLE as AnyRec]],
        ['@objectstack/service-automation', [CONNECTOR_CREDENTIALS_UI_BUNDLE as AnyRec]],
        ['@objectstack/service-messaging', [SLACK_SETUP_UI_BUNDLE as AnyRec]],
        ['@objectstack/cloud-connection', [CLOUD_CONNECTION_UI_BUNDLE as AnyRec]],
        ['@objectstack/service-segmenter', await manifestsRegisteredBy(new SegmenterServicePlugin())],
        ['@objectstack/service-knowledge', await manifestsRegisteredBy(new KnowledgeServicePlugin() as any)],
    ];
    const out: Array<{ packageId: string; contribution: AnyRec }> = SETUP_NAV_CONTRIBUTIONS.map((contribution) => ({
        packageId: PLATFORM,
        contribution: contribution as AnyRec,
    }));
    for (const [packageId, manifests] of sources) {
        for (const manifest of manifests) {
            for (const contribution of manifest?.navigationContributions ?? []) {
                if (contribution?.app === 'setup') out.push({ packageId, contribution });
            }
        }
    }
    return out;
}

/** The children of one nav group in the merged app, by id. */
function groupChildren(app: AnyRec | undefined, groupId: string): string[] {
    const group = (app?.navigation ?? []).find((item: AnyRec) => item?.id === groupId);
    return (group?.children ?? []).map((child: AnyRec) => String(child?.id));
}

describe('Setup → Integrations: the merged order follows each contributor\'s priority', () => {
    it('serves the capability contributors in priority order, read from the contributions themselves', async () => {
        const contributions = await setupContributions();

        // `structuredClone`: `registerApp` writes the `_lock` envelope onto
        // what it is handed (ADR-0010 §3.7); the module constant stays clean.
        const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
        (registry as AnyRec).logLevel = 'silent';
        registry.registerApp(structuredClone(SETUP_APP), PLATFORM);
        for (const { packageId, contribution } of contributions) {
            registry.registerAppNavContribution(contribution as any, packageId);
        }

        // The anchor is read, not assumed: a missing anchor would leave no alias
        // set, and a contributor still naming a retired id would drop out of both
        // checks below instead of being ordered by them.
        expect(ANCHOR, `SETUP_APP declares ${SERVED_GROUP}`).toBeDefined();

        const underGroup = new Set(
            contributions
                .filter(isCapabilityEntry)
                .flatMap(({ contribution }) => (contribution.items ?? []).map((item: AnyRec) => String(item.id))),
        );
        const merged = groupChildren(registry.getApp('setup'), SERVED_GROUP).filter((id) => underGroup.has(id));

        // ── The order an administrator reads ──────────────────────────────
        expect(merged).toHaveLength(EXPECTED_TIERS.flat().length);
        let offset = 0;
        for (const tier of EXPECTED_TIERS) {
            expect(new Set(merged.slice(offset, offset + tier.length))).toEqual(new Set(tier));
            offset += tier.length;
        }

        // ── The priorities behind it, read where they are declared ────────
        // Every id in the group, mapped to the priority of the contribution
        // that carries it — and to that contribution's package, so a red names
        // who moved.
        const declared = new Map<string, { priority: number; packageId: string }>();
        for (const entry of contributions) {
            if (!isCapabilityEntry(entry)) continue;
            const { packageId, contribution } = entry;
            for (const item of contribution.items ?? []) {
                declared.set(String(item.id), { priority: contribution.priority, packageId });
            }
        }
        // Nothing contributes into the group that this pin does not order.
        expect([...declared.keys()].sort()).toEqual([...EXPECTED_TIERS.flat()].sort());

        const tierPriority = EXPECTED_TIERS.map((tier) => {
            const priorities = new Set(tier.map((id) => declared.get(id)?.priority));
            expect(priorities.size, `${tier.join(', ')} share one priority`).toBe(1);
            const [priority] = priorities;
            expect(typeof priority, `${tier.join(', ')} declare a numeric priority`).toBe('number');
            return { tier, priority: priority as number };
        });
        for (let i = 1; i < tierPriority.length; i += 1) {
            const before = tierPriority[i - 1];
            const after = tierPriority[i];
            const owner = (id: string) => declared.get(id)?.packageId;
            expect(
                before.priority < after.priority,
                `${before.tier[0]} (${owner(before.tier[0])}, ${before.priority}) sorts before ` +
                    `${after.tier[0]} (${owner(after.tier[0])}, ${after.priority})`,
            ).toBe(true);
        }
    });

    it('closes with the rarely opened pages, after Public Forms (#47491)', async () => {
        const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
        (registry as AnyRec).logLevel = 'silent';
        registry.registerApp(structuredClone(SETUP_APP), PLATFORM);
        for (const { packageId, contribution } of await setupContributions()) {
            registry.registerAppNavContribution(contribution as any, packageId);
        }
        const app = registry.getApp('setup');
        expect(groupChildren(app, SERVED_GROUP).slice(-5)).toEqual([
            'nav_public_forms',
            'nav_search_terms',
            'nav_knowledge_sync_states',
            'nav_settings_lifecycle',
            'nav_settings_storage',
        ]);
        // The Knowledge settings page is set up once and stays where AI is set up.
        for (const id of ['nav_search_terms', 'nav_knowledge_sync_states']) {
            expect(groupChildren(app, 'group_apps_ai')).not.toContain(id);
        }
    });

    it('the group carries no gate, so every entry put in it carries its own, Calendar Subscriptions alone excepted (#47926)', async () => {
        expect(ANCHOR).toBeDefined();
        expect(ANCHOR?.requiredPermissions).toBeUndefined();
        const entries = (await setupContributions())
            .filter(({ contribution }) => GROUP_IDS.has(String(contribution.group)))
            .flatMap(({ packageId, contribution }) => (contribution.items ?? []).map((item: AnyRec) => ({ packageId, item })));
        // Control: the walk reads the platform's entries and the plugins'.
        const ids = entries.map(({ item }) => item.id);
        expect(ids).toEqual(expect.arrayContaining(['nav_api_keys', ...EXPECTED_TIERS.flat()]));
        // ⛔ Do not add an id here to get past a red: an entry with no gate is
        // shown to everyone who may open Setup.
        const ungated = entries.filter(({ item }) => !(item.requiredPermissions?.length > 0));
        expect(ungated.map(({ packageId, item }) => `${item.id} (${packageId})`)).toEqual([
            `nav_settings_calendar_feeds (${PLATFORM})`,
        ]);
    });
});
