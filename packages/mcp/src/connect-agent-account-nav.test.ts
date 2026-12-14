// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #16746 — the Connect-an-Agent page must be reachable by the principal the
// page's own promise is about.
//
// `POST /api/v1/keys` mints a `sys_api_key` bound to the CALLER and the page
// says the key "acts as you". Reached only through Setup it could not keep that
// promise: `SETUP_APP` declares `requiredPermissions: ['setup.access']`, so
// every non-admin following the shipped two-step guide — and the runtime's own
// error text (`plugin.ts`, `README.md`: "mint a key in Setup → Connect an
// Agent") — stopped at step 1 while the endpoint behind the button accepted
// them all along. Maintainer ruling 2026-09-08, option A: open the key card to
// every signed-in user; backend, authorization and the published promise do
// not move.
//
// ---------------------------------------------------------------------------
// What this file pins, and what it deliberately does NOT claim
// ---------------------------------------------------------------------------
// ⚠️ The acceptance criterion is a WIRE fact about two apps — a permissionless
// principal sees `nav_connect_agent` in the `account` app's nav while
// `GET /api/v1/meta/apps/setup` keeps answering 403 PERMISSION_DENIED — and
// that fact cannot be measured from this package: `@objectstack/mcp` declares
// no dependency on `@objectstack/platform-objects` (`SETUP_APP` /
// `ACCOUNT_APP`). ⛔ So this file does not reimplement either app — nor the
// fold or the filter: the #39058 case at the foot of this file reads the real
// `SchemaRegistry` fold and the real `RestServer` filter over a fixture shell,
// and a second copy of the fold is exactly the divergence
// `cli/src/utils/nav-contribution-groups.ts` refuses to write.
//
// What it pins instead is the half this package OWNS, stated as the two
// properties the wire fact rests on:
//
//   1. the contribution is aimed at the ungated app and group, and carries
//      nothing the server-side nav filter could strip for a permissionless
//      caller (`requiredPermissions` / `requiresService`);
//   2. this bundle cannot widen Setup — the accident that would make a
//      "the entry is visible" assertion pass for the wrong reason.
//
// The second is the load-bearing one. Ungating Setup was measured on the real
// composition and refused: the app-level `setup.access` gate fires BEFORE the
// group gate (so dropping `group_integrations`' gate alone changes nothing),
// and dropping both serves 14+ unrelated Setup surfaces to every signed-in
// user. Nothing in this bundle may reintroduce that, so the walk below asserts
// the bundle declares no permission key anywhere and no `apps` collection that
// could redeclare `SETUP_APP` without its gate.

import { describe, it, expect, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { RestServer } from '@objectstack/rest';
import { NavigationContributionSchema } from '@objectstack/spec/ui';

import { CONNECT_AGENT_UI_BUNDLE } from './connect-ui.js';

type AnyRec = Record<string, unknown>;

const contributions = CONNECT_AGENT_UI_BUNDLE.navigationContributions as AnyRec[];
const byApp = (app: string): AnyRec[] => contributions.filter((c) => c.app === app);
const itemsOf = (c: AnyRec): AnyRec[] => (c.items ?? []) as AnyRec[];

/** Every key present anywhere in a value, depth-first — objects and arrays. */
function everyKey(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) everyKey(entry, out);
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      out.push(key);
      everyKey(child, out);
    }
  }
  return out;
}

describe('#16746 — Connect an Agent reaches the per-user Account app', () => {
  it('contributes into the `account` app, into the AI Assistant group of its own', () => {
    const account = byApp('account');
    expect(account).toHaveLength(1);
    // `ACCOUNT_APP` declares no `requiredPermissions` (deliberately: every
    // authenticated user must reach their own security surface, RLS scopes the
    // rows), and declares `grp_account_ai_assistant` as an expanded, empty slot
    // for this entry (#30895) — never the collapsed Developer group a member
    // has to open to find it. Both are read by NAME here.
    expect(account[0]).toMatchObject({ app: 'account', group: 'grp_account_ai_assistant' });
  });

  it('aims one `page` item at `connect_agent`, the page this same bundle registers', () => {
    const items = itemsOf(byApp('account')[0]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'nav_connect_agent',
      type: 'page',
      pageName: 'connect_agent',
    });
    // The destination must be a page this bundle actually ships, or the entry
    // is a 404-when-clicked shown to every signed-in user — the precise defect
    // that ruled out gating an `account.app.ts` entry on `requiresService:
    // 'mcp'` (the service registers unconditionally in `init()`; this bundle
    // registers behind `isMcpServerEnabled()`).
    const pageNames = (CONNECT_AGENT_UI_BUNDLE.pages ?? []).map((p) => p.name);
    expect(pageNames).toContain(items[0].pageName);
  });

  it('carries nothing the per-user caller could be filtered on', () => {
    // THE criterion, stated at the layer this package owns. The server-side
    // nav filter strips an item for a caller missing its `requiredPermissions`
    // and for an absent `requiresService` capability. An entry carrying either
    // would be invisible to exactly the principal this card is about — a
    // permissionless one — while every assertion above still passed.
    const item = itemsOf(byApp('account')[0])[0];
    expect(item).not.toHaveProperty('requiredPermissions');
    expect(item).not.toHaveProperty('requiresService');
    expect(item).not.toHaveProperty('visible');
  });

  it('puts the Setup entry last in Apps & AI, carrying the gate group_overview gave it (#39058)', () => {
    const setup = byApp('setup');
    expect(setup).toHaveLength(1);
    // `group_overview` retired with no successor (#39053); Apps & AI carries
    // no gate, so the entry carries `manage_platform_settings`, the gate the
    // retired group (and the Integrations group before it) gave it: who sees
    // the entry is unchanged. 400 orders it after AI Model Service (300).
    expect(setup[0]).toMatchObject({ app: 'setup', group: 'group_apps_ai', priority: 400 });
    expect(itemsOf(setup[0])).toEqual([
      {
        id: 'nav_connect_agent',
        type: 'page',
        pageName: 'connect_agent',
        label: 'Connect an AI Assistant',
        icon: 'bot',
        requiredPermissions: ['manage_platform_settings'],
      },
    ]);
  });

  it('names the page and both entries Connect an AI Assistant (#30895)', () => {
    // "Agent" already names what Studio builds; this page connects the AI
    // assistant a person uses. One name for the page and its doors.
    expect(CONNECT_AGENT_UI_BUNDLE.pages.map((p) => p.label)).toEqual(['Connect an AI Assistant']);
    // The console draws the page's label in its page header; the page carries
    // no `page:header` that would repeat it (#39047).
    const header = (CONNECT_AGENT_UI_BUNDLE.pages[0].regions ?? [])
      .flatMap((r) => (r.components ?? []) as AnyRec[])
      .find((c) => c.type === 'page:header');
    expect(header).toBeUndefined();
    expect(contributions.flatMap((c) => itemsOf(c).map((i) => i.label)))
      .toEqual(['Connect an AI Assistant', 'Connect an AI Assistant']);
  });

  it('⛔ cannot widen Setup — one narrowing permission key, on the Setup entry, and no app redeclaration', () => {
    // The risk the green has to prove, not merely pass. A test asserting only
    // "the account entry exists" would go green just as happily on a diff that
    // reached the card by ungating Setup instead — measured to serve 14+
    // unrelated Setup surfaces (Users, Organization, Branding, Feature Flags,
    // …) to every signed-in user. This bundle is the one file that changed, so
    // it is where that accident would have to be written.
    //
    // A `requiredPermissions` on an ITEM only narrows who is served that item.
    // The bundle carries exactly one, on the Setup entry (#39058: the gate its
    // retired group gave it), and none anywhere else.
    const keys = everyKey(JSON.parse(JSON.stringify(CONNECT_AGENT_UI_BUNDLE)));
    expect(keys.filter((k) => k === 'requiredPermissions')).toHaveLength(1);
    expect(itemsOf(byApp('setup')[0])[0].requiredPermissions).toEqual(['manage_platform_settings']);
    // An `apps: [...]` collection here could redeclare `SETUP_APP` — last
    // registration wins — and drop its `setup.access` gate without touching
    // `platform-objects` at all.
    expect(CONNECT_AGENT_UI_BUNDLE).not.toHaveProperty('apps');
    // Every contribution aims at a named group. A contribution with no `group`
    // appends at the app's TOP level.
    for (const c of contributions) expect(typeof c.group).toBe('string');
  });

  it('shares the item id across the two apps, and the fold says that is scoped per app', () => {
    // Answered from the fold rather than from taste, because a wrong answer
    // here is a silent one. `SchemaRegistry` keys contributions by TARGET APP
    // (`appNavContributions: Map<string, …>`) and `applyNavContributions(app)`
    // consults only `get(app.name)`, so a nav item id is unique within ONE
    // app's navigation tree; nothing indexes it across apps (no id-keyed
    // registry, no de-duplication by id), and the translation bundles are
    // keyed `apps.<app>.navigation.<id>`, which makes one shared id two
    // distinct keys. One destination therefore keeps one identity.
    const targets = contributions.map((c) => c.app);
    expect(new Set(targets).size).toBe(targets.length);
    expect(contributions.flatMap((c) => itemsOf(c).map((i) => i.id))).toEqual([
      'nav_connect_agent',
      'nav_connect_agent',
    ]);
    // ⛔ …and they are two literals, not one shared const. The fold
    // `structuredClone`s the APP but pushes `...c.items` BY REFERENCE, so one
    // shared object would sit in two apps' navigation trees at once and any
    // in-place consumer edit would leak from one app into the other.
    expect(itemsOf(byApp('setup')[0])[0]).not.toBe(itemsOf(byApp('account')[0])[0]);
  });

  it('both contributions parse against the real spec contract', () => {
    // The shared id is not merely unenforced — it is accepted by the schema
    // that governs the surface, checked against the spec rather than asserted
    // about it.
    for (const c of contributions) {
      const parsed = NavigationContributionSchema.safeParse(c);
      expect(parsed.error?.issues ?? []).toEqual([]);
      expect(parsed.success).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// #39058 — the Setup entry's gate, over the wire
// ---------------------------------------------------------------------------
// `group_overview` retired with no successor (#39053) and the entry moved into
// Apps & AI, which carries no group gate: its other entries gate themselves.
// So the entry carries the gate the retired group gave it, and that gate is
// what keeps the page off the sidebar of a `setup.access` holder who lacks
// `manage_platform_settings` (the organization administrator's default set).
//
// Read through the real fold (`SchemaRegistry.applyNavContributions`) and the
// real per-request filter behind `GET /api/v1/meta/:type/:name` (`RestServer`),
// over a Setup shell that states the two facts the gate rests on: the app
// declares `setup.access`, and `group_apps_ai` declares no gate. The composed
// pin over the real `SETUP_APP` is `packages/cli/test/connect-agent-both-halves-wire.pin.test.ts`.

type Rec = Record<string, any>;

const SETUP_SHELL: Rec = {
  name: 'setup',
  label: 'Setup',
  requiredPermissions: ['setup.access'],
  navigation: [{ id: 'group_apps_ai', type: 'group', label: 'Apps & AI', children: [] }],
};

/** An ungated entry in the same group: the lit control that the read reached the group. */
const CONTROL_CONTRIBUTION: Rec = {
  app: 'setup',
  group: 'group_apps_ai',
  priority: 100,
  items: [{ id: 'nav_control_entry', type: 'url', label: 'Control', url: '/apps/setup/control', icon: 'box' }],
};

function servedSetupFor(perms: string[]) {
  const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
  (registry as Rec).logLevel = 'silent';
  registry.registerApp(structuredClone(SETUP_SHELL) as any, '@objectstack/platform-objects');
  registry.registerAppNavContribution(structuredClone(CONTROL_CONTRIBUTION) as any, '@objectstack/platform-objects');
  for (const c of byApp('setup')) registry.registerAppNavContribution(structuredClone(c) as any, '@objectstack/mcp');
  const protocol: Rec = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]),
    getMetaItems: vi.fn(async () => registry.getAllApps()),
    getMetaItem: vi.fn(async ({ name }: Rec) => {
      const item = registry.getApp(String(name));
      return item ? { type: 'app', name, item } : undefined;
    }),
    findData: vi.fn().mockResolvedValue([]),
  };
  const server = {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
    listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
  const rest: Rec = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
  rest.resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: perms });
  rest.registerRoutes();
  return async () => {
    const route = rest.getRoutes().find((r: Rec) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name');
    if (!route) throw new Error('meta/:type/:name route not registered');
    const res: Rec = { statusCode: 200 };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: unknown) => { res.body = b; return res; });
    res.header = vi.fn(); res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    await route.handler({ method: 'GET', params: { type: 'apps', name: 'setup' }, query: {}, body: {}, headers: {} }, res);
    return res;
  };
}

const appsAiIds = (body: Rec | undefined): string[] =>
  ((body?.item?.navigation ?? []) as Rec[]).find((n) => n?.id === 'group_apps_ai')?.children?.map((c: Rec) => String(c?.id)) ?? [];

describe('#39058 — Connect an AI Assistant keeps its Setup audience in Apps & AI', () => {
  it('a setup.access holder without manage_platform_settings is not served the entry; the control is', async () => {
    const res = await servedSetupFor(['setup.access'])();
    expect(res.statusCode).toBe(200);
    const ids = appsAiIds(res.body);
    // Lit control: the caller reached Apps & AI and its ungated entry.
    expect(ids).toEqual(['nav_control_entry']);
    expect(JSON.stringify(res.body)).not.toContain('nav_connect_agent');
  });

  it('a holder of manage_platform_settings is served it, last in Apps & AI', async () => {
    const res = await servedSetupFor(['setup.access', 'manage_platform_settings'])();
    expect(res.statusCode).toBe(200);
    expect(appsAiIds(res.body)).toEqual(['nav_control_entry', 'nav_connect_agent']);
  });
});
