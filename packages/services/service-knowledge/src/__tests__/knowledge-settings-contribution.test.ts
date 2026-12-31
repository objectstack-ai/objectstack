// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The knowledge settings live and die with the knowledge service (#33933).
 *
 * A kernel that mounts `KnowledgeServicePlugin` beside `SettingsServicePlugin`
 * offers the knowledge page, the `ai` embedder section, both test actions and
 * the Setup entry; the same kernel without it offers none of them. This kernel
 * stands in for an app that mounts the service (none in this repository does):
 * the knowledge plugin is `use`d BEFORE the settings plugin on purpose, so the
 * pins also prove that its `optionalDependencies` declaration orders the
 * settings plugin ahead rather than the `use` order doing it by luck.
 *
 * The Setup entry is judged on the merged Setup tree the console reads (the
 * stock contributions plus every bundle registered through the `manifest`
 * service, folded by the ObjectQL registry), and against the hub list: the
 * knowledge page has exactly one sidebar entry exactly when the hub lists it.
 */

import { createHash } from 'node:crypto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQL, checkNavContributionGroupRenames } from '@objectstack/objectql';
import { SETUP_APP, SETUP_NAV_CONTRIBUTIONS } from '@objectstack/platform-objects';
import { EMBEDDER_SERVICE, KNOWLEDGE_SERVICE } from '@objectstack/spec/contracts';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import type {
  IEmbedder,
  IHttpRequest,
  IHttpResponse,
  IHttpServer,
  IKnowledgeAdapter,
  RouteHandler,
} from '@objectstack/spec/contracts';
import {
  SettingsServicePlugin,
  registerSettingsRoutes,
  aiEmbedderSettingsSpecifiers,
  aiTestEmbedderActionHandler,
  type CryptoAdapter,
  type SettingsService,
} from '@objectstack/service-settings';
import { KnowledgeServicePlugin, type KnowledgeServicePluginOptions } from '../knowledge-service-plugin.js';
import type { KnowledgeService } from '../knowledge-service.js';

const EMBEDDER_KEYS = aiEmbedderSettingsSpecifiers.map((s) => s.key).filter((k): k is string => !!k);
const SETTINGS_PAGE = /^\/apps\/setup\/system\/settings\/([a-z_]+)$/;

interface NavItem { id?: string; type?: string; url?: string; children?: NavItem[] }

/** The `manifest` service ObjectQL provides, reduced to a recorder. */
class FakeManifestPlugin implements Plugin {
  name = 'test.fake.manifest';
  version = '1.0.0';
  type = 'standard' as const;
  providesServices = ['manifest'];
  constructor(private readonly registered: unknown[]) {}
  async init(ctx: PluginContext): Promise<void> {
    ctx.registerService('manifest', { register: (m: unknown) => { this.registered.push(m); } });
  }
}

async function boot(withKnowledge: boolean, options: KnowledgeServicePluginOptions = {}) {
  const registered: unknown[] = [];
  const kernel = new LiteKernel();
  kernel.use(new FakeManifestPlugin(registered));
  if (withKnowledge) kernel.use(new KnowledgeServicePlugin({ enableEventSync: false, ...options }));
  kernel.use(new SettingsServicePlugin({ env: {}, registerRoutes: false }));
  await kernel.bootstrap();
  const settings = kernel.getService<SettingsService>('settings');
  return { kernel, settings, registered };
}

/** The Apps & AI group of the merged Setup tree. */
function appsAiEntries(registered: unknown[]): NavItem[] {
  const engine = new ObjectQL();
  engine.registry.logLevel = 'silent';
  engine.registerApp({
    id: 'com.objectstack.test.setup-shell', namespace: 'sys', version: '0.0.0', type: 'plugin', scope: 'system',
    name: 'Setup shell (fixture)', apps: [SETUP_APP], navigationContributions: SETUP_NAV_CONTRIBUTIONS,
  } as any);
  for (const m of registered) engine.registerApp(m as any);
  const navigation = (engine.registry.getApp('setup') as { navigation?: NavItem[] } | undefined)?.navigation ?? [];
  // The knowledge entries name `group_apps_ai` directly (#39058).
  return navigation.find((item) => item.id === 'group_apps_ai')?.children ?? [];
}

const knowledgeEntries = (registered: unknown[]) =>
  appsAiEntries(registered).filter((i) => i.type === 'url' && SETTINGS_PAGE.exec(i.url ?? '')?.[1] === 'knowledge');

async function namespaceValues(settings: SettingsService, ns: string): Promise<Record<string, unknown>> {
  const payload = await settings.getNamespace(ns);
  return Object.fromEntries(Object.entries(payload.values).map(([k, v]) => [k, (v as { value?: unknown }).value]));
}

describe('#33933 — knowledge settings are contributed by the mounted knowledge service', async () => {
  const mounted = await boot(true);
  const bare = await boot(false);

  it('reads two real hubs: both serve the default slate', () => {
    for (const { settings } of [mounted, bare]) {
      expect(settings.listManifests().map((m) => m.namespace)).toEqual(expect.arrayContaining(['ai', 'storage', 'mail']));
    }
  });

  it('the knowledge page is offered with the service, and only with it', () => {
    expect(mounted.settings.listManifests().map((m) => m.namespace)).toContain('knowledge');
    expect(bare.settings.listManifests().map((m) => m.namespace)).not.toContain('knowledge');
  });

  it('the ai page carries the embedder section with the service, and only with it', () => {
    const keysOf = (s: SettingsService) =>
      (s.getManifest('ai').specifiers as Array<{ key?: string; id?: string }>).map((x) => x.key ?? x.id);
    expect(EMBEDDER_KEYS.length).toBeGreaterThanOrEqual(6);
    expect(keysOf(mounted.settings)).toEqual(expect.arrayContaining([...EMBEDDER_KEYS, 'embedder', 'test_embedder']));
    const bareKeys = keysOf(bare.settings);
    expect(bareKeys).toContain('provider');
    for (const key of [...EMBEDDER_KEYS, 'embedder', 'test_embedder']) expect(bareKeys, key).not.toContain(key);
  });

  it('the embedder test reaches its handler when the service is mounted; the Turso check is not the service\'s', async () => {
    // "Reached" is judged by the handler's own answer for the same inputs,
    // never by message text: the no-handler answer is a different result.
    // "Test connection" checks the Turso fields, and `@objectstack/knowledge-turso`
    // contributes it with them; without that store the page has no such action.
    const knowledgeIds = (mounted.settings.getManifest('knowledge').specifiers as Array<{ key?: string; id?: string }>)
      .map((x) => x.key ?? x.id);
    expect(knowledgeIds).toContain('chunk_target');
    expect(knowledgeIds).not.toContain('test');
    const unanswered = await mounted.settings.runAction('knowledge', 'never_declared', {});
    const turso = await mounted.settings.runAction('knowledge', 'test', {});
    expect({ ok: turso.ok, severity: turso.severity }).toEqual({ ok: unanswered.ok, severity: unanswered.severity });
    expect(turso.ok).toBe(false);
    const aiValues = await namespaceValues(mounted.settings, 'ai');
    const embedder = await mounted.settings.runAction('ai', 'test_embedder', {});
    expect(embedder).toEqual(
      await aiTestEmbedderActionHandler({ namespace: 'ai', actionId: 'test_embedder', values: aiValues, payload: {}, ctx: {} }),
    );
    expect(embedder.severity).toBe('warning');
  });

  it('the Setup sidebar opens the knowledge page exactly once with the service, and never without it', () => {
    const entries = knowledgeEntries(mounted.registered);
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('nav_settings_knowledge');
    expect(knowledgeEntries(bare.registered)).toHaveLength(0);
    // Non-vacuity: the bare tree is a real Setup tree with its AI Model
    // Service entry in Apps & AI (#39057).
    expect(appsAiEntries(bare.registered).some((i) => i.id === 'nav_settings_ai')).toBe(true);
  });
});

/**
 * A host that provides the embedder itself switches the embedder section off
 * (`embedderSettings: false`): the `ai` page then reads as on a kernel without
 * the knowledge service, and everything else the service contributes stays.
 */
describe('embedderSettings: false keeps the embedder section off the ai page', async () => {
  const off = await boot(true, { embedderSettings: false });
  const on = await boot(true, { embedderSettings: true });
  const mounted = await boot(true);
  const bare = await boot(false);
  const aiKeysOf = (s: SettingsService) =>
    (s.getManifest('ai').specifiers as Array<{ key?: string; id?: string }>).map((x) => x.key ?? x.id);

  it('no embedder key, group or button joins the ai page', () => {
    const keys = aiKeysOf(off.settings);
    expect(keys).toContain('provider');
    for (const key of [...EMBEDDER_KEYS, 'embedder', 'test_embedder']) expect(keys, key).not.toContain(key);
    expect(keys).toEqual(aiKeysOf(bare.settings));
  });

  it('ai/test_embedder has no handler: it answers what an undeclared action answers', async () => {
    // Judged against the bare kernel's answer for the same action, never by
    // message text; non-vacuity: the default mount answers differently.
    const offAnswer = await off.settings.runAction('ai', 'test_embedder', {});
    expect(offAnswer).toEqual(await bare.settings.runAction('ai', 'test_embedder', {}));
    expect(offAnswer.ok).toBe(false);
    expect(await mounted.settings.runAction('ai', 'test_embedder', {})).not.toEqual(offAnswer);
  });

  it('the knowledge page, its actions and its Setup entry are offered as before', async () => {
    expect(off.settings.listManifests().map((m) => m.namespace)).toContain('knowledge');
    expect(off.settings.getManifest('knowledge')).toEqual(mounted.settings.getManifest('knowledge'));
    // Test connection is not this service's: `@objectstack/knowledge-turso`
    // contributes it with the Turso fields, and pins it beside this option.
    // Here `knowledge/test` answers as on the default mount, which answers it
    // as an undeclared action (judged by that control, never by message text).
    const offTest = await off.settings.runAction('knowledge', 'test', {});
    expect(offTest).toEqual(await mounted.settings.runAction('knowledge', 'test', {}));
    const undeclared = await off.settings.runAction('knowledge', 'never_declared', {});
    expect({ ok: offTest.ok, severity: offTest.severity }).toEqual({ ok: undeclared.ok, severity: undeclared.severity });
    expect(knowledgeEntries(off.registered)).toHaveLength(1);
  });

  it('true is the default: the same ai page as when the option is omitted', () => {
    expect(aiKeysOf(on.settings)).toEqual(aiKeysOf(mounted.settings));
    expect(aiKeysOf(on.settings)).toEqual(expect.arrayContaining([...EMBEDDER_KEYS, 'test_embedder']));
  });
});

// #39058 (epic #39050 ruling D1) — both knowledge entries name Apps & AI
// directly, in the slot platform-objects leaves the AI entries of other
// packages (before AI Model Service), so the boot draws no
// `nav_contribution_group_renamed` warning for this service.
describe('#39058 — the knowledge entries name their new Setup group', async () => {
  const mounted = await boot(true);
  const setupContributions = () =>
    (mounted.registered as Array<{ id?: string; navigationContributions?: Array<Record<string, any>> }>)
      .flatMap((m) => (m.navigationContributions ?? []).map((c): Record<string, any> => ({ ...c, packageId: m.id })))
      .filter((c) => c.app === 'setup')
      // This boot mounts the settings service too, whose Branding entry is its own.
      .filter((c) => (c.items as NavItem[]).some((i) => /knowledge/.test(String(i.id))));

  it('each contribution names its current group and draws no retired-group-id diagnostic', () => {
    const contributions = setupContributions();
    expect(
      contributions
        .map((c) => [c.group, c.priority, c.items.map((i: NavItem) => i.id)])
        .sort((a, b) => (a[1] as number) - (b[1] as number)),
    ).toEqual([
      ['group_apps_ai', 250, ['nav_settings_knowledge']],
      // #47491: Knowledge Sync Status moved to the folded group, after Public Forms (500).
      ['group_integrations_dev', 511, ['nav_knowledge_sync_states']],
    ]);
    expect(checkNavContributionGroupRenames([SETUP_APP as any], contributions as any)).toEqual([]);
    // Non-vacuity: the retired id these entries used to spell is reported.
    expect(
      checkNavContributionGroupRenames([SETUP_APP as any], [{ ...contributions[0], group: 'group_configuration' }] as any)
        .map((d) => d.renamedTo),
    ).toEqual(['group_company']);
  });

  it('serves Knowledge after Installed Apps and before AI Model Service', () => {
    const ids = appsAiEntries(mounted.registered).map((i) => i.id);
    expect(ids.indexOf('nav_settings_knowledge')).toBeGreaterThan(ids.indexOf('nav_packages'));
    expect(ids.indexOf('nav_settings_knowledge')).toBeLessThan(ids.indexOf('nav_settings_ai'));
    expect(ids.indexOf('nav_packages')).toBeGreaterThanOrEqual(0);
  });
});

class MockHttp implements IHttpServer {
  routes = new Map<string, RouteHandler>();
  private add(method: string, path: string, handler: RouteHandler) {
    this.routes.set(`${method} ${path}`, handler);
  }
  get(path: string, h: RouteHandler) { this.add('GET', path, h); return this as any; }
  post(path: string, h: RouteHandler) { this.add('POST', path, h); return this as any; }
  put(path: string, h: RouteHandler) { this.add('PUT', path, h); return this as any; }
  delete(path: string, h: RouteHandler) { this.add('DELETE', path, h); return this as any; }
  patch(path: string, h: RouteHandler) { this.add('PATCH', path, h); return this as any; }
  use() { return this as any; }
  listen() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  getInstance() { return null; }
}

async function post(http: MockHttp, namespace: string, actionId: string, body: unknown) {
  const req = { params: { namespace, actionId }, query: {}, body, headers: {}, method: 'POST', path: '/' } as IHttpRequest;
  const state: { status: number; body?: any } = { status: 200 };
  const res = {
    json: (data: unknown) => { state.body = data; },
    send: () => {},
    status: (code: number) => { state.status = code; return res; },
    header: () => res,
  } as unknown as IHttpResponse;
  await http.routes.get('POST /api/settings/:namespace/:actionId')!(req, res);
  return state;
}

/**
 * The two buttons #24769 measured, at the HTTP door — moved here from
 * `@objectstack/service-settings`' `settings-default-action-handlers.pin.test.ts`
 * with #33933, because the composition that serves them is now the one that
 * mounts the knowledge service.
 */
describe('[#24769] the two buttons the knowledge service contributes, at the HTTP door', async () => {
  // A platform admin: both namespaces gate reads and writes (and so actions) on
  // `manage_platform_settings`.
  const admin = () => ({ enforced: true, permissions: ['manage_platform_settings'], userId: 'usr_admin' });
  const { settings } = await boot(true);
  const http = new MockHttp();
  registerSettingsRoutes(http, settings, { contextFromRequest: admin });

  it('POST /api/settings/ai/test_embedder is answered by the embedder check (200, not 400)', async () => {
    const answer = await post(http, 'ai', 'test_embedder', {
      values: { embedder_provider: 'openai', embedder_api_key: 'sk-test', embedder_model: 'text-embedding-3-small' },
    });
    expect(answer.status).toBe(200);
    expect(answer.body?.data?.ok).toBe(true);
    expect(answer.body?.data?.message).toContain('text-embedding-3-small');
  });

  it('POST /api/settings/knowledge/test answers as an undeclared action: the Turso check comes with its store', async () => {
    // `@objectstack/knowledge-turso` declares the action and registers its
    // handler where it contributes the Turso fields, and pins that case.
    const body = { values: { turso_url: 'file:./knowledge.db' } };
    const answer = await post(http, 'knowledge', 'test', body);
    const control = await post(http, 'knowledge', 'never_declared', body);
    expect(answer.status).toBe(400);
    expect(answer.body?.error?.code).toBe('SETTINGS_ACTION_FAILED');
    expect([control.status, control.body?.error?.code]).toEqual([answer.status, answer.body?.error?.code]);
    expect(JSON.stringify(answer.body)).not.toContain('file:./knowledge.db');
  });
});

/**
 * The rebuild entry is an administrator's (ADR-0161 K7, the operator's
 * rebuild). `rebuild` spends money (it sends a source's content to the
 * embedding provider) and `index_status` names every source, so both are
 * refused at the settings action door to any caller without
 * `manage_platform_settings`, before either handler runs. The gate is not in
 * this package: it is the `knowledge` manifest's `writePermission`
 * (`@objectstack/service-settings`), which `SettingsService.runAction` checks
 * before the handler lookup. These pins drive that real path, so relaxing the
 * manifest's permission turns them red.
 */
describe('the rebuild and index_status actions are administrator-only, at the HTTP door', async () => {
  // A distinctive source: its id and label must appear in no refusal.
  const SECRET_SOURCE: KnowledgeSource = {
    name: 'board_minutes_private',
    label: 'Board minutes (private)',
    adapter: 'memory',
    source: { kind: 'object', object: 'board_minute', content: ['body'] },
  } as KnowledgeSource;
  const kernel = new LiteKernel();
  kernel.use(new FakeManifestPlugin([]));
  kernel.use(new KnowledgeServicePlugin({ enableEventSync: false, buildAtBoot: false, sources: [SECRET_SOURCE] }));
  kernel.use(new SettingsServicePlugin({ env: {}, registerRoutes: false }));
  await kernel.bootstrap();
  const settings = kernel.getService<SettingsService>('settings');
  const knowledge = kernel.getService<KnowledgeService>('knowledge');

  const callers = {
    admin: () => ({ enforced: true, permissions: ['manage_platform_settings'], userId: 'usr_admin' }),
    // An organization member who may read Setup but holds no platform capability.
    member: () => ({ enforced: true, permissions: ['setup.read', 'setup.write'], userId: 'usr_member' }),
    // Signed in, no capability at all.
    bare: () => ({ enforced: true, permissions: [] as string[], userId: 'usr_bare' }),
    // Not signed in: refused before any manifest is read.
    anonymous: () => ({ enforced: true, permissions: [] as string[] }),
  };
  const door = (who: keyof typeof callers) => {
    const http = new MockHttp();
    registerSettingsRoutes(http, settings, { contextFromRequest: callers[who] });
    return http;
  };
  /** Every method the two handlers can call on the service, watched. */
  const watchService = () =>
    (['describeSources', 'describeSource', 'readIndexState', 'rebuildSource', 'buildRecord'] as const).map((m) => vi.spyOn(knowledge, m));
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ['member', 'rebuild', { source: SECRET_SOURCE.name }],
    ['member', 'rebuild', {}],
    ['member', 'index_status', {}],
    ['member', 'index_status', { source: SECRET_SOURCE.name }],
    ['bare', 'rebuild', { source: SECRET_SOURCE.name }],
    ['bare', 'index_status', {}],
    ['anonymous', 'rebuild', { source: SECRET_SOURCE.name }],
    ['anonymous', 'index_status', {}],
  ] as const)('a %s caller of %s %j is refused, names no source, and reaches no handler', async (who, action, body) => {
    const watched = watchService();
    const answer = await post(door(who), 'knowledge', action, body);

    if (who === 'anonymous') {
      expect(answer.status).toBe(401);
      expect(answer.body?.error?.code).toBe('UNAUTHENTICATED');
    } else {
      expect(answer.status).toBe(403);
      expect(answer.body?.error?.code).toBe('SETTINGS_FORBIDDEN');
    }
    // The refusal names the namespace, never a source the caller may not see.
    const text = JSON.stringify(answer.body);
    expect(text).not.toContain(SECRET_SOURCE.name);
    expect(text).not.toContain(SECRET_SOURCE.label);
    for (const spy of watched) expect(spy, spy.getMockName()).not.toHaveBeenCalled();
  });

  it('control: the same door lets an administrator through, and then the source is named', async () => {
    // Without this, "names no source" above could hold because no answer ever names one.
    const watched = watchService();
    const status = await post(door('admin'), 'knowledge', 'index_status', {});
    expect(status.status).toBe(200);
    expect(JSON.stringify(status.body)).toContain(SECRET_SOURCE.name);

    // `rebuild` without a source is answered by the handler itself, which lists the ids.
    const unnamed = await post(door('admin'), 'knowledge', 'rebuild', {});
    expect(unnamed.status).toBe(400);
    expect(unnamed.body?.error?.code).toBe('SETTINGS_ACTION_FAILED');
    expect(JSON.stringify(unnamed.body)).toContain(SECRET_SOURCE.name);
    expect(watched.some((spy) => spy.mock.calls.length > 0)).toBe(true);
  });

  it('in process, an enforced caller without the capability is refused by runAction itself', async () => {
    for (const action of ['rebuild', 'index_status']) {
      await expect(settings.runAction('knowledge', action, { source: SECRET_SOURCE.name }, callers.member()))
        .rejects.toMatchObject({ code: 'SETTINGS_FORBIDDEN', namespace: 'knowledge', required: 'manage_platform_settings' });
    }
  });
});

// ── The embedder the ai.embedder_* settings configure (#37094) ─────────────
//
// Booted the way a deployment boots: the settings are SAVED through the
// settings service (a `kernel:ready` write, before the knowledge plugin reads
// them at `kernel:bootstrapped`), the provider is reached through the global
// `fetch` (stubbed), and the adapter below resolves `EMBEDDER_SERVICE` where it
// embeds, as a vector adapter does. Nothing here hands the plugin an embedder.

const API_KEY = 'sk-embedder-secret-37094';

interface LoggedLine { level: string; line: string }

/**
 * The API key is a secret field, which the settings service stores only through
 * an adapter that declares confidentiality; this kernel has no data engine, so
 * the adapter (not a crypto provider) is the seam.
 */
class ConfidentialTestAdapter implements CryptoAdapter {
  readonly confidential = true;
  async encrypt(plaintext: string): Promise<string> {
    return 'kms:' + Buffer.from(plaintext, 'utf8').toString('base64');
  }
  async decrypt(ciphertext: string): Promise<string> {
    return Buffer.from(ciphertext.replace(/^kms:/, ''), 'base64').toString('utf8');
  }
  digest(plaintext: string): string {
    return createHash('sha256').update(plaintext).digest('hex');
  }
}

/** Records every line the kernel's shared logger is handed. */
class LogRecorder implements Plugin {
  name = 'test.log-recorder';
  version = '1.0.0';
  type = 'standard' as const;
  constructor(private readonly lines: LoggedLine[]) {}
  async init(ctx: PluginContext): Promise<void> {
    const logger = ctx.logger as unknown as Record<string, unknown>;
    for (const level of ['debug', 'info', 'warn', 'error']) {
      logger[level] = (msg: unknown) => {
        this.lines.push({ level, line: String(msg) });
      };
    }
  }
}

/** An adapter that embeds what it indexes and what it is asked. */
class EmbeddingAdapterPlugin implements Plugin {
  name = 'test.knowledge.embedding-adapter';
  version = '1.0.0';
  type = 'standard' as const;
  dependencies = ['com.objectstack.service.knowledge'];
  async init(ctx: PluginContext): Promise<void> {
    const embedder = () => ctx.getService<IEmbedder>(EMBEDDER_SERVICE);
    const adapter: IKnowledgeAdapter = {
      id: 'vec',
      async upsert(docs) {
        await embedder().embed(docs.map((d) => d.content));
      },
      async search(query) {
        await embedder().embed([query]);
        return [];
      },
      async delete() {},
    };
    ctx.getService<KnowledgeService>(KNOWLEDGE_SERVICE).registerAdapter('vec', adapter);
  }
}

/** Saves `ai` settings as an operator does, before the knowledge plugin reads them. */
class SavedAiSettings implements Plugin {
  name = 'test.saved-ai-settings';
  version = '1.0.0';
  type = 'standard' as const;
  dependencies = ['com.objectstack.service.settings', 'com.objectstack.service.knowledge'];
  constructor(private readonly values: Record<string, unknown>) {}
  async init(): Promise<void> {}
  async start(ctx: PluginContext): Promise<void> {
    ctx.hook('kernel:ready', async () => {
      await ctx.getService<SettingsService>('settings').setMany('ai', this.values);
    });
  }
}

/** A host's (or cloud `service-ai`'s) own embedder, registered at `phase`. */
class HostEmbedderPlugin implements Plugin {
  name = 'test.host-embedder';
  version = '1.0.0';
  type = 'standard' as const;
  constructor(private readonly embedder: IEmbedder, private readonly phase: 'init' | 'kernel:ready') {}
  async init(ctx: PluginContext): Promise<void> {
    if (this.phase === 'init') ctx.registerService(EMBEDDER_SERVICE, this.embedder);
  }
  async start(ctx: PluginContext): Promise<void> {
    if (this.phase === 'kernel:ready') {
      ctx.hook('kernel:ready', async () => {
        ctx.registerService(EMBEDDER_SERVICE, this.embedder);
      });
    }
  }
}

interface ProviderRequest { url: string; authorization: string | null; model: unknown; dimensions: unknown; inputs: string[] }

/** Stubs the provider's `POST /embeddings` on the global `fetch`; `status` other than 200 answers an error. */
function stubProvider(status = 200): ProviderRequest[] {
  const requests: ProviderRequest[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { model?: unknown; dimensions?: unknown; input: string[] };
    requests.push({
      url: String(url),
      authorization: new Headers(init?.headers).get('authorization'),
      model: body.model,
      dimensions: body.dimensions,
      inputs: body.input,
    });
    if (status !== 200) {
      return new Response(JSON.stringify({ error: { message: 'Incorrect API key provided.' } }), {
        status,
        statusText: 'Unauthorized',
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ data: body.input.map(() => ({ embedding: [0.6, 0.8] })) }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }));
  return requests;
}

async function bootEmbedder(opts: {
  saved?: Record<string, unknown>;
  host?: { embedder: IEmbedder; phase: 'init' | 'kernel:ready' };
  env?: Record<string, string>;
} = {}) {
  const lines: LoggedLine[] = [];
  const kernel = new LiteKernel();
  kernel.use(new LogRecorder(lines));
  if (opts.host) kernel.use(new HostEmbedderPlugin(opts.host.embedder, opts.host.phase));
  kernel.use(new KnowledgeServicePlugin({
    enableEventSync: false,
    sources: [{ name: 'docs', label: 'Docs', adapter: 'vec', source: { kind: 'object', object: 'doc', content: ['body'] } }],
  }));
  kernel.use(new SettingsServicePlugin({ env: opts.env ?? {}, registerRoutes: false, crypto: new ConfidentialTestAdapter() }));
  kernel.use(new EmbeddingAdapterPlugin());
  if (opts.saved) kernel.use(new SavedAiSettings(opts.saved));
  await kernel.bootstrap();
  const knowledge = kernel.getService<KnowledgeService>(KNOWLEDGE_SERVICE);
  const embedder = kernel.getService<IEmbedder>(EMBEDDER_SERVICE);
  return { kernel, lines, knowledge, embedder };
}

/**
 * One index write for the `docs` source, handed to its adapter as the
 * service's sync hands it: the adapter embeds the content, so what the
 * embedder answers — or refuses with — is what this call answers.
 */
const indexOne = (knowledge: KnowledgeService, content: string): Promise<void> =>
  knowledge.getAdapter('vec').upsert(
    [{ id: 'docs:d1', sourceId: 'docs', sourceRecordId: 'd1', content }],
    { source: knowledge.getSource('docs')!, reason: 'manual' },
  );

/** The system identity: the service searches a source for it without a data engine to re-check with. */
const SYSTEM = { positions: [], permissions: [], systemPermissions: [], isSystem: true };

const texts = (n: number) => Array.from({ length: n }, (_, i) => `chunk ${i}`);

describe('#37094 — the open edition registers EMBEDDER_SERVICE from the ai.embedder_* settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saved settings: an index write embeds through the configured provider', async () => {
    const requests = stubProvider();
    const { knowledge, embedder, lines } = await bootEmbedder({
      saved: { embedder_provider: 'openai', embedder_api_key: API_KEY, embedder_model: 'text-embedding-3-small' },
    });
    expect(embedder.id).toBe('openai');
    expect(requests).toHaveLength(0); // nothing is sent at boot

    await indexOne(knowledge, 'hello embedder');
    expect(requests).toEqual([{
      url: 'https://api.openai.com/v1/embeddings',
      authorization: `Bearer ${API_KEY}`,
      model: 'text-embedding-3-small',
      dimensions: undefined,
      inputs: ['hello embedder'],
    }]);
    // The key reaches the provider and nothing else.
    expect(lines.filter((l) => l.line.includes(API_KEY))).toEqual([]);
    expect(lines.some((l) => l.level === 'info' && l.line.includes(`registered '${EMBEDDER_SERVICE}' from the ai.embedder_* settings`))).toBe(true);
  });

  it('a custom endpoint takes the saved Base URL', async () => {
    const requests = stubProvider();
    const { embedder } = await bootEmbedder({
      saved: {
        embedder_provider: 'custom',
        embedder_api_key: API_KEY,
        embedder_model: 'my-gateway-model',
        embedder_base_url: 'https://gateway.example.com/v1/',
      },
    });
    await embedder.embed(['x']);
    expect(requests.map((r) => [r.url, r.model])).toEqual([['https://gateway.example.com/v1/embeddings', 'my-gateway-model']]);
  });

  for (const phase of ['init', 'kernel:ready'] as const) {
    it(`an embedder already registered at ${phase} is kept, not replaced, and the settings are not applied`, async () => {
      const requests = stubProvider();
      const own: IEmbedder = { id: 'host-own', dimensions: 3, embed: async (t) => t.map(() => [1, 0, 0]) };
      const { embedder, knowledge, lines } = await bootEmbedder({
        host: { embedder: own, phase },
        saved: { embedder_provider: 'openai', embedder_api_key: API_KEY },
      });
      expect(embedder).toBe(own);
      await indexOne(knowledge, 'hello');
      expect(requests).toHaveLength(0);
      const kept = lines.filter((l) => l.line.includes('already registered') && l.line.includes('host-own'));
      expect(kept).toHaveLength(1);
      expect(kept[0].level).toBe('info');
    });
  }

  it('an unsaved batch size leaves the model its own cap — the default 64 is not a saved value', async () => {
    const requests = stubProvider();
    // DashScope text-embedding-v3 documents at most 10 inputs per request.
    const { embedder } = await bootEmbedder({
      saved: { embedder_provider: 'dashscope', embedder_api_key: API_KEY, embedder_model: 'text-embedding-v3' },
    });
    await embedder.embed(texts(25));
    expect(requests.map((r) => r.inputs.length)).toEqual([10, 10, 5]);
    expect(requests[0].url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings');
  });

  it('a saved batch size is the batch cap', async () => {
    const requests = stubProvider();
    const { embedder } = await bootEmbedder({
      saved: {
        embedder_provider: 'openai',
        embedder_api_key: API_KEY,
        embedder_model: 'text-embedding-3-small',
        embedder_batch_size: 4,
      },
    });
    await embedder.embed(texts(9));
    expect(requests.map((r) => r.inputs.length)).toEqual([4, 4, 1]);
  });

  it('no settings: boot succeeds, and indexing and search answer an error naming the missing settings', async () => {
    const requests = stubProvider();
    const { knowledge, embedder, lines } = await bootEmbedder();
    const named = /No embedder is configured[\s\S]*ai\.embedder_provider[\s\S]*restart/;

    await expect(indexOne(knowledge, 'hello')).rejects.toThrow(named);
    // The adapter's search answers the error; the service's search refuses
    // the source (never no hits), and the only source refused refuses the
    // whole search. The embedder's refusal is coded (SERVICE_UNAVAILABLE), so
    // the search round logs its own text, remedy included, at `warn`.
    await expect(knowledge.getAdapter('vec').search('hello', { source: knowledge.getSource('docs')!, topK: 5 }))
      .rejects.toThrow(named);
    await expect(knowledge.search('hello', { sourceIds: ['docs'], executionContext: SYSTEM })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      refused: [expect.objectContaining({ sourceId: 'docs', code: 'SERVICE_UNAVAILABLE', status: 503 })],
    });
    expect(lines.some((l) => l.level === 'warn' && named.test(l.line))).toBe(true);
    // A vector column cannot be sized from it either.
    expect(() => embedder.dimensions).toThrow(named);
    expect(requests).toHaveLength(0);
    // Nothing asked for an embedder, so the boot line is info, not warn.
    expect(lines.some((l) => l.level === 'info' && l.line.includes('no embedder is configured'))).toBe(true);
    expect(lines.some((l) => l.level === 'warn' && l.line.includes('no embedder is configured'))).toBe(false);
  });

  it("a saved batch size over the model's documented cap is held to the cap", async () => {
    const requests = stubProvider();
    // DashScope text-embedding-v3 documents 10; the operator saved 64.
    const { embedder, lines } = await bootEmbedder({
      saved: {
        embedder_provider: 'dashscope',
        embedder_api_key: API_KEY,
        embedder_model: 'text-embedding-v3',
        embedder_batch_size: 64,
      },
    });
    await embedder.embed(texts(25));
    expect(requests.map((r) => r.inputs.length)).toEqual([10, 10, 5]);
    expect(lines.some((l) => l.line.includes('batch size=10') && l.line.includes('the saved 64'))).toBe(true);
  });

  it('a saved batch size for a model with no documented cap is kept as saved', async () => {
    const requests = stubProvider();
    const { embedder } = await bootEmbedder({
      saved: {
        embedder_provider: 'custom',
        embedder_api_key: API_KEY,
        embedder_model: 'my-gateway-model',
        embedder_base_url: 'https://gateway.example.com/v1',
        embedder_batch_size: 50,
      },
    });
    await embedder.embed(texts(60));
    expect(requests.map((r) => r.inputs.length)).toEqual([50, 10]);
  });

  it('a preset provider uses its preset endpoint even when a Base URL is saved', async () => {
    const requests = stubProvider();
    const { embedder, lines } = await bootEmbedder({
      saved: {
        embedder_provider: 'openai',
        embedder_api_key: API_KEY,
        embedder_model: 'text-embedding-3-small',
        embedder_base_url: 'https://gateway.example.com/v1',
      },
    });
    await embedder.embed(['x']);
    expect(requests.map((r) => r.url)).toEqual(['https://api.openai.com/v1/embeddings']);
    const boot = lines.filter((l) => l.line.includes(`registered '${EMBEDDER_SERVICE}' from the ai.embedder_* settings`));
    expect(boot).toHaveLength(1);
    expect(boot[0].line).toContain('endpoint=api.openai.com');
    expect(boot[0].line).not.toContain(API_KEY);
  });

  it('an OS_AI_EMBEDDER_* override of a number key arrives as text and is applied, not dropped', async () => {
    const requests = stubProvider();
    const { embedder } = await bootEmbedder({
      env: { OS_AI_EMBEDDER_DIMENSIONS: '256' },
      saved: { embedder_provider: 'openai', embedder_api_key: API_KEY, embedder_model: 'text-embedding-3-small' },
    });
    expect(embedder.dimensions).toBe(256);
    await embedder.embed(['x']);
    expect(requests.map((r) => r.dimensions)).toEqual([256]);
  });

  it('a number key saved as text that is not a positive integer is refused at warn, not dropped', async () => {
    const requests = stubProvider();
    const { embedder, lines } = await bootEmbedder({
      env: { OS_AI_EMBEDDER_DIMENSIONS: 'large' },
      saved: { embedder_provider: 'openai', embedder_api_key: API_KEY },
    });
    await expect(embedder.embed(['x'])).rejects.toThrow(/ai\.embedder_dimensions is saved as 'large', which is not a positive integer/);
    expect(lines.some((l) => l.level === 'warn' && l.line.includes('ai.embedder_dimensions'))).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('an unsaved batch size on a model with no documented cap is the embedder fallback, not the default 64', async () => {
    const requests = stubProvider();
    const { embedder } = await bootEmbedder({
      saved: {
        embedder_provider: 'custom',
        embedder_api_key: API_KEY,
        embedder_model: 'my-gateway-model',
        embedder_base_url: 'https://gateway.example.com/v1',
      },
    });
    await embedder.embed(texts(70));
    // The default 64 counted as saved would send 64, 6.
    expect(requests.map((r) => r.inputs.length)).toEqual([10, 10, 10, 10, 10, 10, 10]);
  });

  it('the API key is in no log line and no error: incomplete settings, and a provider that refuses the key', async () => {
    stubProvider();
    // Saved with its key, but `custom` without the Base URL it needs.
    const incomplete = await bootEmbedder({ saved: { embedder_provider: 'custom', embedder_api_key: API_KEY } });
    const refusal = await incomplete.embedder.embed(['x']).then(
      () => { throw new Error('expected a refusal'); },
      (err: unknown) => err as Error,
    );
    expect(refusal.message).toMatch(/custom embedder requires a Base URL/);
    expect(refusal.message).not.toContain(API_KEY);
    expect(incomplete.lines.filter((l) => l.line.includes(API_KEY))).toEqual([]);

    vi.unstubAllGlobals();
    const requests = stubProvider(401);
    const rejected = await bootEmbedder({
      saved: { embedder_provider: 'openai', embedder_api_key: API_KEY, embedder_model: 'text-embedding-3-small' },
    });
    await expect(indexOne(rejected.knowledge, 'hello'))
      .rejects.toThrow(/401/);
    const failure = await rejected.embedder.embed(['x']).then(
      () => { throw new Error('expected a provider error'); },
      (err: unknown) => err as Error,
    );
    expect(failure.message).not.toContain(API_KEY);
    const searched = await rejected.knowledge.search('hello', { sourceIds: ['docs'], executionContext: SYSTEM }).then(
      () => { throw new Error('expected a refusal'); },
      (err: unknown) => err as Error & { code?: string; status?: number },
    );
    expect(searched).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(searched.message).not.toContain(API_KEY);
    expect(requests.length).toBeGreaterThan(0);
    expect(rejected.lines.filter((l) => l.line.includes(API_KEY))).toEqual([]);
  });

  it("'none' saved: embeddings stay disabled, and the error says so", async () => {
    stubProvider();
    const { embedder } = await bootEmbedder({ saved: { embedder_provider: 'none' } });
    await expect(embedder.embed(['x'])).rejects.toThrow(/ai\.embedder_provider is saved as 'none'/);
  });

  it('incomplete saved settings: the settings page\'s own check names what is missing, at warn', async () => {
    const requests = stubProvider();
    const { embedder, lines } = await bootEmbedder({ saved: { embedder_provider: 'siliconflow' } });
    await expect(embedder.embed(['x'])).rejects.toThrow(/siliconflow embedder requires an API key/);
    expect(lines.some((l) => l.level === 'warn' && l.line.includes('requires an API key'))).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

/**
 * [ADR-0161 K8, the dated note on item 12] A knowledge service the runtime
 * composed (`runtimeComposed`, set by `resolveCapabilityArgument`) is enabled
 * by configuration: at `kernel:bootstrapped` it serves only with an embedder
 * and the deployment's store, and otherwise holds every source — listed, never
 * built, synced or searched, no tool definition, no store called — said once,
 * in one line. A plugin a host mounts itself is untouched.
 */
describe('[ADR-0161 K8, note on item 12] a runtime-composed knowledge service is enabled by configuration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Every call the deployment's store is handed, by member. */
  type StoreCalls = string[];

  /** The deployment's store (`id`), counting every call made to it. */
  class CountingStorePlugin implements Plugin {
    name = 'test.knowledge.counting-store';
    version = '1.0.0';
    type = 'standard' as const;
    dependencies = ['com.objectstack.service.knowledge'];
    constructor(private readonly storeId: string, private readonly calls: StoreCalls) {}
    async init(): Promise<void> {}
    async start(ctx: PluginContext): Promise<void> {
      const calls = this.calls;
      const embedder = () => ctx.getService<IEmbedder>(EMBEDDER_SERVICE);
      const adapter: IKnowledgeAdapter = {
        id: this.storeId,
        async upsert(docs) {
          calls.push('upsert');
          await embedder().embed(docs.map((d) => d.content));
        },
        async search(query) {
          calls.push('search');
          await embedder().embed([query]);
          return [];
        },
        async delete() {
          calls.push('delete');
        },
        async dropSource() {
          calls.push('dropSource');
        },
      };
      // Registered in start(), as a store plugin registers its adapter.
      ctx.getService<KnowledgeService>(KNOWLEDGE_SERVICE).registerAdapter(this.storeId, adapter);
    }
  }

  async function bootComposed(opts: {
    runtimeComposed?: { declared: boolean };
    /** The deployment's store id the runtime marks. @default 'vec' */
    deploymentAdapter?: string;
    /** Whether the deployment's store registers its adapter. @default true */
    storeMounted?: boolean;
    saved?: Record<string, unknown>;
    host?: { embedder: IEmbedder; phase: 'init' | 'kernel:ready' };
    sources?: KnowledgeSource[];
  } = {}) {
    const lines: LoggedLine[] = [];
    const calls: StoreCalls = [];
    const store = opts.deploymentAdapter ?? 'vec';
    const kernel = new LiteKernel();
    kernel.use(new LogRecorder(lines));
    if (opts.host) kernel.use(new HostEmbedderPlugin(opts.host.embedder, opts.host.phase));
    kernel.use(new KnowledgeServicePlugin({
      enableEventSync: false,
      deploymentAdapter: store,
      ...(opts.runtimeComposed ? { runtimeComposed: opts.runtimeComposed } : {}),
      // A shipped source names no adapter: it binds to the deployment's store.
      sources: opts.sources ?? [{ name: 'docs', label: 'Docs', source: { kind: 'object', object: 'doc', content: ['body'] } }],
    }));
    kernel.use(new SettingsServicePlugin({ env: {}, registerRoutes: false, crypto: new ConfidentialTestAdapter() }));
    if (opts.storeMounted !== false) kernel.use(new CountingStorePlugin(store, calls));
    if (opts.saved) kernel.use(new SavedAiSettings(opts.saved));
    await kernel.bootstrap();
    // The boot build runs in the background: let it settle before counting.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const knowledge = kernel.getService<KnowledgeService>(KNOWLEDGE_SERVICE);
    /** The one line of the held state, if any. */
    const heldLines = () => lines.filter((l) => l.line.includes('the knowledge service is not enabled'));
    return { kernel, lines, calls, knowledge, heldLines };
  }

  /** What the record sync's two triggers hand the service for one write and one delete. */
  async function writeAndDelete(knowledge: KnowledgeService): Promise<void> {
    await knowledge.handleRecordUpsert('doc', { id: 'd1', body: 'granite quarry' });
    await knowledge.handleRecordDelete('doc', 'd1');
    knowledge.enqueueRecordSync('doc', 'd1');
    await knowledge.reconcileSources();
    knowledge.requestReconcile('doc');
  }

  const hostEmbedder = (): IEmbedder => ({ id: 'host-own', dimensions: 2, embed: async (t) => t.map(() => [0.6, 0.8]) });

  it('a shipped source and no embedder: mounted, held, zero store calls across boot and a record write, one line at info', async () => {
    const requests = stubProvider();
    const { knowledge, calls, lines, heldLines } = await bootComposed({ runtimeComposed: { declared: false } });

    // Mounted: the service and the deployment's store are both there.
    expect(knowledge.listAdapters()).toEqual(['vec']);
    expect(knowledge.describeSources().map((d) => d.id)).toEqual(['docs']);
    expect(knowledge.heldReading()).toEqual({ embedder: expect.stringContaining('ai.embedder_provider') });

    await writeAndDelete(knowledge);
    expect(calls).toEqual([]);
    expect(requests).toHaveLength(0);

    // Exactly one line says the state, at info, naming the remedy and the held source.
    expect(heldLines()).toHaveLength(1);
    expect(heldLines()[0]).toMatchObject({ level: 'info' });
    expect(heldLines()[0].line).toContain('save an embedder provider');
    expect(heldLines()[0].line).toContain('docs');
    // Folded into it: the embedder's own line and the unplaceable-source error, and no reconcile line.
    expect(lines.filter((l) => l.line.includes('no embedder is configured (') && !l.line.includes('not enabled'))).toEqual([]);
    expect(lines.filter((l) => l.level === 'error')).toEqual([]);
    expect(lines.filter((l) => l.line.includes('reconcile'))).toEqual([]);
  });

  it('held: no tool definition, and a direct search is refused 503 naming the missing half, never answered empty', async () => {
    const { knowledge } = await bootComposed({ runtimeComposed: { declared: false } });
    expect(knowledge.knowledgeTools().definitions).toEqual([]);
    const refused = await knowledge.search('granite', { sourceIds: ['docs'], executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect((refused as Error).message).toMatch(/^\[knowledge\] the knowledge service is not enabled on this deployment: no embedder is configured/);
    expect((refused as Error).message).toContain('save an embedder provider');
    expect((refused as Error).message).not.toContain('knowledge store');
    const report = await knowledge.searchWithRefusals('granite', { executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(report).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    // An operator's rebuild calls no store either.
    await expect(knowledge.rebuildSource('docs', { trigger: 'operator' })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
  });

  it("requires: ['knowledge'] and no embedder: the one line is warn; the boot succeeds", async () => {
    const { knowledge, heldLines, calls } = await bootComposed({ runtimeComposed: { declared: true } });
    expect(knowledge.heldReading()).toBeDefined();
    expect(heldLines()).toHaveLength(1);
    expect(heldLines()[0]).toMatchObject({ level: 'warn' });
    expect(calls).toEqual([]);
  });

  it('a provider saved without its key: the one line is warn and names the reason', async () => {
    const requests = stubProvider();
    const { knowledge, heldLines } = await bootComposed({ runtimeComposed: { declared: false }, saved: { embedder_provider: 'siliconflow' } });
    expect(knowledge.heldReading()?.embedder).toContain('requires an API key');
    expect(heldLines()).toHaveLength(1);
    expect(heldLines()[0]).toMatchObject({ level: 'warn' });
    expect(heldLines()[0].line).toContain('requires an API key');
    expect(requests).toHaveLength(0);
  });

  it("the deployment's store not mounted, an embedder there: held, warn, naming the store and that the boot log says why", async () => {
    const { knowledge, heldLines } = await bootComposed({
      runtimeComposed: { declared: false },
      host: { embedder: hostEmbedder(), phase: 'init' },
      storeMounted: false,
      deploymentAdapter: 'turso',
    });
    expect(knowledge.heldReading()).toEqual({ store: 'turso' });
    expect(heldLines()).toHaveLength(1);
    expect(heldLines()[0]).toMatchObject({ level: 'warn' });
    expect(heldLines()[0].line).toContain("knowledge store 'turso' is not mounted");
    expect(heldLines()[0].line).not.toContain('save an embedder provider');
    const refused = await knowledge.search('x', { executionContext: SYSTEM }).catch((e: unknown) => e);
    expect((refused as Error).message).toContain("mount the deployment's knowledge store");
  });

  it('both halves missing: the refusal names both', async () => {
    const { knowledge } = await bootComposed({ runtimeComposed: { declared: false }, storeMounted: false, deploymentAdapter: 'turso' });
    expect(knowledge.heldReading()).toEqual({ embedder: expect.any(String), store: 'turso' });
    const refused = (await knowledge.search('x', { executionContext: SYSTEM }).catch((e: unknown) => e)) as Error;
    expect(refused.message).toContain('save an embedder provider');
    expect(refused.message).toContain("mount the deployment's knowledge store");
  });

  it('[point 2] a source on a store the application registered is held too: the state is the whole service\'s', async () => {
    const { knowledge, calls } = await bootComposed({
      runtimeComposed: { declared: false },
      // The application's own store, named by the source; the deployment's is another id, unmounted.
      deploymentAdapter: 'turso',
      storeMounted: false,
      sources: [{ name: 'docs', label: 'Docs', adapter: 'vec', source: { kind: 'object', object: 'doc', content: ['body'] } }],
    });
    // Not mounted by the runtime: register the application's store by hand, as app code does.
    const appCalls: string[] = [];
    knowledge.registerAdapter('vec', { id: 'vec', upsert: async () => { appCalls.push('upsert'); }, search: async () => { appCalls.push('search'); return []; }, delete: async () => { appCalls.push('delete'); } });
    await writeAndDelete(knowledge);
    expect(appCalls).toEqual([]);
    expect(calls).toEqual([]);
    expect(knowledge.knowledgeTools().definitions).toEqual([]);
  });

  it('control — an embedder registered by a plugin: enabled, the tool is handed out and a record write reaches the store', async () => {
    const { knowledge, calls, heldLines, lines } = await bootComposed({
      runtimeComposed: { declared: true },
      host: { embedder: hostEmbedder(), phase: 'kernel:ready' },
    });
    expect(knowledge.heldReading()).toBeUndefined();
    expect(heldLines()).toEqual([]);
    expect(knowledge.knowledgeTools().definitions.map((d) => d.name)).toEqual(['search_knowledge']);
    expect(lines.filter((l) => l.line.includes('already registered') && l.line.includes('host-own'))).toHaveLength(1);
    await knowledge.handleRecordUpsert('doc', { id: 'd1', body: 'granite quarry' });
    expect(calls).toContain('upsert');
  });

  it('control — an embedder built from the saved settings: enabled', async () => {
    stubProvider();
    const { knowledge, heldLines } = await bootComposed({
      runtimeComposed: { declared: false },
      saved: { embedder_provider: 'openai', embedder_api_key: API_KEY },
    });
    expect(knowledge.heldReading()).toBeUndefined();
    expect(heldLines()).toEqual([]);
    expect(knowledge.knowledgeTools().definitions.map((d) => d.name)).toEqual(['search_knowledge']);
  });

  /**
   * [◆ an author's save, point 4, build note 3] While held, an author's save of
   * a source is refused 503 at the service's own verdict, which every save door
   * answers, naming the half that is missing and the ruled remedy. The engine's
   * own write is admitted (a shipped source installs and is held); the package
   * duplicate is not refused for it.
   */
  describe("held: an author's save is refused, naming the half that is missing", () => {
    const AUTHOR = { userId: 'u_author', positions: [], permissions: [], systemPermissions: [], isSystem: false } as never;
    const ITEM = { name: 'notes', label: 'Notes', source: { kind: 'object', object: 'doc', content: ['body'] } };
    type Verdict = { admitted: boolean; status?: number; code?: string; message?: string };
    const admit = (knowledge: KnowledgeService, ctx: unknown = AUTHOR, door?: 'save' | 'duplicate') =>
      knowledge.admitAuthoredSource(ITEM, ctx as never, door ? { door } : undefined) as Promise<Verdict>;
    const HELD = 'the knowledge service is not enabled on this deployment';

    it('no embedder: 503 SERVICE_UNAVAILABLE with "save an embedder provider, restart, then save"; the engine\'s write is admitted', async () => {
      const { knowledge, calls } = await bootComposed({ runtimeComposed: { declared: false } });
      const verdict = await admit(knowledge);
      expect(verdict).toMatchObject({ admitted: false, status: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(verdict.message).toMatch(new RegExp(`^The knowledge source "notes" was not saved: ${HELD}: no embedder is configured \\(`));
      expect(verdict.message).toContain('To have it served, save an embedder provider, restart, then save the source. Nothing was written.');
      expect(verdict.message).not.toContain('knowledge store');
      // The engine's own write (a package install, a seed) is admitted, and nothing calls the store.
      expect(await admit(knowledge, SYSTEM)).toEqual({ admitted: true });
      // A save with no identity is refused for the held state first: it names the deployment, not the caller.
      // `null`, not `undefined`: `admit`'s default parameter would read `undefined` as the author's identity.
      expect(await admit(knowledge, null)).toMatchObject({ admitted: false, status: 503, code: 'SERVICE_UNAVAILABLE' });
      expect((await admit(knowledge, null)).message).toContain(HELD);
      expect(calls).toEqual([]);
    });

    it('the package duplicate is not refused for the held state: it goes on to the gates', async () => {
      const { knowledge } = await bootComposed({ runtimeComposed: { declared: false } });
      const verdict = await admit(knowledge, AUTHOR, 'duplicate');
      expect(verdict.message ?? '').not.toContain(HELD);
      // An explicit `save` door is the save's.
      expect((await admit(knowledge, AUTHOR, 'save')).message).toContain(HELD);
    });

    it('a provider saved without its key: the ruled words, with the cause beside them', async () => {
      stubProvider();
      const { knowledge } = await bootComposed({ runtimeComposed: { declared: false }, saved: { embedder_provider: 'siliconflow' } });
      const verdict = await admit(knowledge);
      expect(verdict).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(verdict.message).toContain('requires an API key');
      expect(verdict.message).toContain('save an embedder provider, restart, then save the source.');
    });

    it("the deployment's store not mounted: says so, that the boot's log names the reason, and to mount it", async () => {
      const { knowledge } = await bootComposed({
        runtimeComposed: { declared: false },
        host: { embedder: hostEmbedder(), phase: 'init' },
        storeMounted: false,
        deploymentAdapter: 'turso',
      });
      const verdict = await admit(knowledge);
      expect(verdict).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(verdict.message).toContain("the deployment's knowledge store 'turso' is not mounted, for the reason the boot's log names");
      expect(verdict.message).toContain("To have it served, mount the deployment's knowledge store, restart, then save the source.");
      expect(verdict.message).not.toContain('embedder');
    });

    it('both halves missing: both, in one remedy', async () => {
      const { knowledge } = await bootComposed({ runtimeComposed: { declared: false }, storeMounted: false, deploymentAdapter: 'turso' });
      const verdict = await admit(knowledge);
      expect(verdict.message).toContain('no embedder is configured (');
      expect(verdict.message).toContain("knowledge store 'turso' is not mounted");
      expect(verdict.message).toContain(
        "To have it served, save an embedder provider and mount the deployment's knowledge store, restart, then save the source.",
      );
    });

    it('controls — enabled, and a plugin a host mounts with no embedder: never refused for a held state', async () => {
      const enabled = await bootComposed({ runtimeComposed: { declared: true }, host: { embedder: hostEmbedder(), phase: 'kernel:ready' } });
      expect((await admit(enabled.knowledge)).message ?? '').not.toContain(HELD);
      const hostMounted = await bootComposed({});
      expect((await admit(hostMounted.knowledge)).message ?? '').not.toContain(HELD);
    });
  });

  it('a plugin a host mounts itself, no embedder: as before — not held, the tool handed out, the stand-in refuses at the store', async () => {
    const { knowledge, heldLines, lines, calls } = await bootComposed({});
    expect(knowledge.heldReading()).toBeUndefined();
    expect(heldLines()).toEqual([]);
    expect(knowledge.knowledgeTools().definitions.map((d) => d.name)).toEqual(['search_knowledge']);
    expect(lines.some((l) => l.level === 'info' && l.line.includes('no embedder is configured ('))).toBe(true);
    await expect(knowledge.search('granite', { sourceIds: ['docs'], executionContext: SYSTEM })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      refused: [expect.objectContaining({ sourceId: 'docs', code: 'SERVICE_UNAVAILABLE', status: 503 })],
    });
    expect(calls).toContain('search');
  });
});
