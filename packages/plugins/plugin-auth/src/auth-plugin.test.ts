// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AuthPlugin } from './auth-plugin';
import type { AuthPluginOptions } from './auth-plugin';
import { AuthManager } from './auth-manager';
import { invitationAcceptPath } from './invitation-link-action';
import { PHONE_SMS_NOTIFICATION_TOPICS } from './phone-sms-notification-topics';
import { MessagingService } from '@objectstack/service-messaging';
import { ObjectKernel } from '@objectstack/core';
// Paid at collection: the source under test reaches it by dynamic import (`sso-discovery-egress.ts`).
import '@objectstack/core/egress';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';
import { SettingsService, brandingSettingsManifest } from '@objectstack/service-settings';

/**
 * [ADR-0131 D3/D5] The `single` first-user promotion's grant, owned by the
 * Default Organization the boot invariant creates before any user: its owner is
 * read off `tables` as the Default Organization stands (`slug = 'default'`, else
 * the only one) the first time one exists, and kept from then on — so the
 * fixture holds the owner `start()` gives it rather than an organization-less
 * row no reader anchors on, and a Default Organization deleted later leaves the
 * grant naming the organization that is gone, as a stored row would.
 */
function promotionGrant(tables: Record<string, any[]>, userId: string): Record<string, unknown> {
  let owner: string | undefined;
  return {
    id: 'ups1',
    user_id: userId,
    permission_set_id: 'ps_admin',
    permission_set: 'admin_full_access',
    get organization_id() {
      const orgs = tables.sys_organization ?? [];
      owner ??= (orgs.find((o) => o.slug === 'default') ?? (orgs.length === 1 ? orgs[0] : undefined))?.id;
      return owner;
    },
  };
}

describe('AuthPlugin', () => {
  let mockContext: PluginContext;
  let authPlugin: AuthPlugin;

  /** Shared hook capture utilities for tests that need kernel:ready simulation */
  const createHookCapture = () => {
    const handlers = new Map<string, Array<(...args: any[]) => Promise<void>>>();
    const hookFn = vi.fn((name: string, handler: (...args: any[]) => Promise<void>) => {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name)!.push(handler);
    });
    const trigger = async (name: string) => {
      for (const h of handlers.get(name) || []) await h();
    };
    return { handlers, hookFn, trigger };
  };

  beforeEach(() => {
    mockContext = {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'data') return undefined;
        return undefined;
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn(),
      trigger: vi.fn(),
      logger: {
        info: vi.fn(),
        error: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
      },
      getKernel: vi.fn(),
    };
  });

  describe('Plugin Metadata', () => {
    it('should have correct plugin metadata', () => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret',
      });

      expect(authPlugin.name).toBe('com.objectstack.auth');
      expect(authPlugin.type).toBe('standard');
      expect(authPlugin.version).toBe('1.0.0');
      expect(authPlugin.dependencies).toEqual(['com.objectstack.engine.objectql']);
    });
  });

  describe('Initialization', () => {
    it('should throw error if secret is not provided', async () => {
      authPlugin = new AuthPlugin({});

      await expect(authPlugin.init(mockContext)).rejects.toThrow(
        'AuthPlugin: secret is required'
      );
    });

    it('should initialize successfully with required config', async () => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
      });

      await authPlugin.init(mockContext);

      expect(mockContext.logger.info).toHaveBeenCalledWith('Initializing Auth Plugin...');
      expect(mockContext.registerService).toHaveBeenCalledWith('auth', expect.anything());
      expect(mockContext.logger.info).toHaveBeenCalledWith('Auth Plugin initialized successfully');
    });

    it('should configure OAuth providers', async () => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        providers: [
          {
            id: 'google',
            clientId: 'google-client-id',
            clientSecret: 'google-client-secret',
            scope: ['email', 'profile'],
          },
        ],
      });

      await authPlugin.init(mockContext);

      expect(mockContext.registerService).toHaveBeenCalled();
    });

    it('should enable Google from env when not explicitly configured', async () => {
      const prevClientId = process.env.GOOGLE_CLIENT_ID;
      const prevClientSecret = process.env.GOOGLE_CLIENT_SECRET;
      process.env.GOOGLE_CLIENT_ID = 'google-env-client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'google-env-client-secret';
      try {
        authPlugin = new AuthPlugin({
          secret: 'test-secret-at-least-32-chars-long',
          baseUrl: 'http://localhost:3000',
        });

        await authPlugin.init(mockContext);

        const manager = (mockContext.registerService as any).mock.calls.find(
          ([name]: [string]) => name === 'auth',
        )?.[1] as AuthManager;
        const publicConfig = manager.getPublicConfig();
        expect(publicConfig.socialProviders).toEqual([
          { id: 'google', name: 'Google', enabled: true, type: 'social' },
        ]);
      } finally {
        if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
        else process.env.GOOGLE_CLIENT_ID = prevClientId;
        if (prevClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
        else process.env.GOOGLE_CLIENT_SECRET = prevClientSecret;
      }
    });

    it('should expose auth:configure for provider extension packages', async () => {
      const prevClientId = process.env.GOOGLE_CLIENT_ID;
      const prevClientSecret = process.env.GOOGLE_CLIENT_SECRET;
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      try {
        mockContext.trigger = vi.fn(async (name: string, draft: any) => {
          if (name !== 'auth:configure') return;
          draft.socialProviders = {
            ...(draft.socialProviders ?? {}),
            github: { clientId: 'github-client-id', clientSecret: 'github-client-secret' },
          };
        });
        authPlugin = new AuthPlugin({
          secret: 'test-secret-at-least-32-chars-long',
          baseUrl: 'http://localhost:3000',
        });

        await authPlugin.init(mockContext);

        expect(mockContext.trigger).toHaveBeenCalledWith(
          'auth:configure',
          expect.objectContaining({ secret: 'test-secret-at-least-32-chars-long' }),
          mockContext,
        );
        const manager = (mockContext.registerService as any).mock.calls.find(
          ([name]: [string]) => name === 'auth',
        )?.[1] as AuthManager;
        const publicConfig = manager.getPublicConfig();
        expect(publicConfig.socialProviders).toEqual([
          { id: 'github', name: 'GitHub', enabled: true, type: 'social' },
        ]);
      } finally {
        if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
        else process.env.GOOGLE_CLIENT_ID = prevClientId;
        if (prevClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
        else process.env.GOOGLE_CLIENT_SECRET = prevClientSecret;
      }
    });

    it('should configure plugins', async () => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        plugins: {
          organization: true,
          twoFactor: true,
          passkeys: true,
          magicLink: true,
        },
      });

      await authPlugin.init(mockContext);

      expect(mockContext.registerService).toHaveBeenCalled();
    });
  });

  describe('Start Phase', () => {
    let hookCapture: ReturnType<typeof createHookCapture>;

    beforeEach(async () => {
      hookCapture = createHookCapture();
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
      });
      // Capture hook registrations so we can trigger them in tests
      mockContext.hook = hookCapture.hookFn;
      await authPlugin.init(mockContext);
    });

    it('should register a kernel:ready hook for route registration', async () => {
      await authPlugin.start(mockContext);

      expect(mockContext.hook).toHaveBeenCalledWith('kernel:ready', expect.any(Function));
    });

    it('[#39641] describes the two auth SMS topics to the messaging service on kernel:ready', async () => {
      const messaging = new MessagingService({ logger: mockContext.logger as any });
      mockContext.getService = vi.fn((name: string) => {
        if (name === 'messaging') return messaging;
        throw new Error(`Service not found: ${name}`);
      }) as unknown as PluginContext['getService'];
      await authPlugin.start(mockContext);
      expect(messaging.notificationTopics.ids()).toEqual([]);

      await hookCapture.trigger('kernel:ready');

      expect(messaging.notificationTopics.ids()).toEqual(['auth.phone_invite', 'auth.phone_otp']);
      expect(messaging.notificationTopics.get('auth.phone_otp')?.label.fallback).toBe(PHONE_SMS_NOTIFICATION_TOPICS[0]!.label.fallback);
    });

    it('should register routes with HTTP server on kernel:ready', async () => {
      const mockRawApp = {
        all: vi.fn(),
        get: vi.fn(),
        post: vi.fn(),
      };

      const mockHttpServer = {
        post: vi.fn(),
        get: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        patch: vi.fn(),
        use: vi.fn(),
        getRawApp: vi.fn(() => mockRawApp),
      };

      mockContext.getService = vi.fn((name: string) => {
        if (name === 'http-server') return mockHttpServer;
        throw new Error(`Service not found: ${name}`);
      });

      await authPlugin.start(mockContext);

      // Routes should NOT be registered yet (deferred to kernel:ready)
      expect(mockRawApp.all).not.toHaveBeenCalled();

      // Simulate kernel:ready
      await hookCapture.trigger('kernel:ready');

      expect(mockContext.getService).toHaveBeenCalledWith('http-server');
      expect(mockHttpServer.getRawApp).toHaveBeenCalled();
      expect(mockRawApp.all).toHaveBeenCalledWith('/api/v1/auth/*', expect.any(Function));
      expect(mockContext.logger.info).toHaveBeenCalledWith(
        expect.stringContaining('Auth routes registered')
      );
    });

    it('should log via ctx.logger when better-auth returns a 500 response', async () => {
      const mockRawApp = {
        all: vi.fn(),
        get: vi.fn(),
        post: vi.fn(),
      };

      const mockHttpServer = {
        post: vi.fn(),
        get: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        patch: vi.fn(),
        use: vi.fn(),
        getRawApp: vi.fn(() => mockRawApp),
      };

      mockContext.getService = vi.fn((name: string) => {
        if (name === 'http-server') return mockHttpServer;
        throw new Error(`Service not found: ${name}`);
      });

      await authPlugin.start(mockContext);
      await hookCapture.trigger('kernel:ready');

      // Extract the registered route handler
      const routeHandler = mockRawApp.all.mock.calls[0][1];

      // Create a mock Hono context with a request that will trigger a 500 response
      const errorResponse = new Response(
        JSON.stringify({ error: 'Database connection failed' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );

      // Mock the authManager's vendor entry (what the catch-all forwards to) to
      // return a 500 response. We access the private authManager through the
      // registered service
      const registeredAuthManager = (mockContext.registerService as any).mock.calls[0][1];
      vi.spyOn(registeredAuthManager, 'handleVendorRequest').mockResolvedValue(errorResponse);

      const mockHonoCtx = {
        req: {
          raw: new Request('http://localhost:3000/api/v1/auth/sign-up/email', {
            method: 'POST',
            body: JSON.stringify({ email: 'a@b.com', password: 'pass' }),
            headers: { 'Content-Type': 'application/json' },
          }),
        },
      };

      const result = await routeHandler(mockHonoCtx);

      expect(result.status).toBe(500);
      expect(mockContext.logger.error).toHaveBeenCalledWith(
        '[AuthPlugin] better-auth returned server error',
        expect.any(Error)
      );
    });

    it('should skip route registration when disabled', async () => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        registerRoutes: false,
      });

      await authPlugin.init(mockContext);
      await authPlugin.start(mockContext);

      // Should not register HTTP routes — http-server should never be looked
      // up. The plugin still registers a kernel:ready hook unconditionally
      // for contributing Setup App i18n translations into the i18n service,
      // so we assert by side-effect (http-server lookup) rather than by
      // checking whether ctx.hook was called.
      const httpServerLookups = (mockContext.getService as ReturnType<typeof vi.fn>).mock.calls
        .filter((args: unknown[]) => args[0] === 'http-server');
      // Trigger any registered hooks; route registration should still skip.
      await hookCapture.trigger('kernel:ready');
      const httpServerLookupsAfter = (mockContext.getService as ReturnType<typeof vi.fn>).mock.calls
        .filter((args: unknown[]) => args[0] === 'http-server');
      expect(httpServerLookups.length).toBe(httpServerLookupsAfter.length);
    });

    it('should gracefully skip routes when http-server is not available', async () => {
      mockContext.getService = vi.fn(() => null);

      await authPlugin.start(mockContext);
      await hookCapture.trigger('kernel:ready');

      expect(mockContext.getService).toHaveBeenCalledWith('http-server');
      expect(mockContext.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('No HTTP server available')
      );
      // Should NOT throw — auth service is still registered from init()
    });

    it('should gracefully handle http-server getService throwing', async () => {
      mockContext.getService = vi.fn(() => {
        throw new Error('Service not found: http-server');
      });

      await authPlugin.start(mockContext);
      await hookCapture.trigger('kernel:ready');

      expect(mockContext.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('No HTTP server available')
      );
      // Auth service should still be registered from init()
      expect(mockContext.registerService).toHaveBeenCalledWith('auth', expect.anything());
      // Should NOT throw
    });

    it('should auto-detect baseUrl from http-server port when the host-defaulted port differs', async () => {
      // The host filled `baseUrl` from its own loopback fallback (port 3000)
      // and marked it so; a CONFIGURED base URL is kept as written (#31904).
      const localHookCapture = createHookCapture();
      const localPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        baseUrlDefaulted: true,
      });
      mockContext.hook = localHookCapture.hookFn;
      (mockContext.registerService as any).mockClear();
      await localPlugin.init(mockContext);

      const mockRawApp = { all: vi.fn(), get: vi.fn(), post: vi.fn() };
      const mockHttpServer = {
        post: vi.fn(), get: vi.fn(), put: vi.fn(), delete: vi.fn(),
        patch: vi.fn(), use: vi.fn(),
        getRawApp: vi.fn(() => mockRawApp),
        getPort: vi.fn(() => 3002),
      };

      mockContext.getService = vi.fn((name: string) => {
        if (name === 'http-server') return mockHttpServer;
        throw new Error(`Service not found: ${name}`);
      });

      // Host-defaulted base URL on port 3000, but server will be on 3002
      const registeredAuthManager = (mockContext.registerService as any).mock.calls[0][1];
      const baseUrlPatchSpy = vi.spyOn(registeredAuthManager, 'applyConfigPatch');

      await localPlugin.start(mockContext);
      await localHookCapture.trigger('kernel:ready');
      await localHookCapture.trigger('kernel:listening');

      expect(baseUrlPatchSpy).toHaveBeenCalledWith({ baseUrl: 'http://localhost:3002' });
      expect(mockContext.logger.info).toHaveBeenCalledWith(
        expect.stringContaining('Auth baseUrl auto-updated to http://localhost:3002'),
      );
    });

    it('should NOT update baseUrl when port matches configured value', async () => {
      const localHookCapture = createHookCapture();
      const localPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
      });
      mockContext.hook = localHookCapture.hookFn;
      (mockContext.registerService as any).mockClear();
      await localPlugin.init(mockContext);

      const mockRawApp = { all: vi.fn(), get: vi.fn(), post: vi.fn() };
      const mockHttpServer = {
        post: vi.fn(), get: vi.fn(), put: vi.fn(), delete: vi.fn(),
        patch: vi.fn(), use: vi.fn(),
        getRawApp: vi.fn(() => mockRawApp),
        getPort: vi.fn(() => 3000),
      };

      mockContext.getService = vi.fn((name: string) => {
        if (name === 'http-server') return mockHttpServer;
        throw new Error(`Service not found: ${name}`);
      });

      const registeredAuthManager = (mockContext.registerService as any).mock.calls[0][1];
      const baseUrlPatchSpy = vi.spyOn(registeredAuthManager, 'applyConfigPatch');

      await localPlugin.start(mockContext);
      await localHookCapture.trigger('kernel:ready');
      await localHookCapture.trigger('kernel:listening');

      expect(baseUrlPatchSpy).not.toHaveBeenCalled();
    });

    it('should auto-detect baseUrl when no baseUrl configured (uses default fallback)', async () => {
      const localHookCapture = createHookCapture();
      // No baseUrl — defaults to http://localhost:3000 internally
      const localPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
      });
      mockContext.hook = localHookCapture.hookFn;
      (mockContext.registerService as any).mockClear();
      await localPlugin.init(mockContext);

      const mockRawApp = { all: vi.fn(), get: vi.fn(), post: vi.fn() };
      const mockHttpServer = {
        post: vi.fn(), get: vi.fn(), put: vi.fn(), delete: vi.fn(),
        patch: vi.fn(), use: vi.fn(),
        getRawApp: vi.fn(() => mockRawApp),
        getPort: vi.fn(() => 3002),
      };

      mockContext.getService = vi.fn((name: string) => {
        if (name === 'http-server') return mockHttpServer;
        throw new Error(`Service not found: ${name}`);
      });

      const registeredAuthManager = (mockContext.registerService as any).mock.calls[0][1];
      const baseUrlPatchSpy = vi.spyOn(registeredAuthManager, 'applyConfigPatch');

      await localPlugin.start(mockContext);
      await localHookCapture.trigger('kernel:ready');
      await localHookCapture.trigger('kernel:listening');

      expect(baseUrlPatchSpy).toHaveBeenCalledWith({ baseUrl: 'http://localhost:3002' });
    });

    it('should throw error if auth not initialized', async () => {
      const uninitializedPlugin = new AuthPlugin({
        secret: 'test-secret',
      });

      await expect(uninitializedPlugin.start(mockContext)).rejects.toThrow(
        'Auth manager not initialized'
      );
    });
  });

  describe('Brand name binding (branding.workspace_name)', () => {
    let hookCapture: ReturnType<typeof createHookCapture>;
    let setAppNameSpy: ReturnType<typeof vi.spyOn>;

    // `listManifests` lists `branding`, as the settings service does where no
    // organization wall stands — the binding is gated on that listing (#24766).
    const makeSettings = (
      resolved: { value: unknown; source: string } | Error,
      opts: { brandingListed?: boolean } = {},
    ) => ({
      get: vi.fn(async (_namespace?: string, _key?: string, _ctx?: unknown) => {
        if (resolved instanceof Error) throw resolved;
        return resolved;
      }),
      subscribe: vi.fn(),
      listManifests: vi.fn(() => [
        { namespace: 'localization' },
        ...(opts.brandingListed === false ? [] : [{ namespace: 'branding' }]),
      ]),
    });

    const bootWithSettings = async (settings: unknown) => {
      hookCapture = createHookCapture();
      mockContext.hook = hookCapture.hookFn;
      mockContext.getService = vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'settings') return settings;
        // 'data', 'email', 'http-server' → absent in this harness
        return undefined;
      });
      setAppNameSpy = vi.spyOn(AuthManager.prototype, 'setAppName');
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        appName: 'Configured Default',
      });
      await authPlugin.init(mockContext);
      await authPlugin.start(mockContext);
      await hookCapture.trigger('kernel:ready');
    };

    afterEach(() => {
      setAppNameSpy?.mockRestore();
    });

    it('overrides appName when the setting is explicitly set', async () => {
      const settings = makeSettings({ value: 'Acme Corp', source: 'global' });
      await bootWithSettings(settings);

      expect(settings.get).toHaveBeenCalledWith('branding', 'workspace_name', {});
      expect(setAppNameSpy).toHaveBeenCalledWith('Acme Corp');
      expect(settings.subscribe).toHaveBeenCalledWith('branding', expect.any(Function));
    });

    it('clears the override when the setting falls through to its manifest default', async () => {
      const settings = makeSettings({ value: 'ObjectStack', source: 'default' });
      await bootWithSettings(settings);

      // source === 'default' means the operator never customised it, so the
      // configured appName (e.g. OS_APP_NAME) must keep precedence.
      expect(setAppNameSpy).toHaveBeenCalledWith(undefined);
    });

    it('does not throw when reading the setting fails', async () => {
      const settings = makeSettings(new Error('boom'));
      await expect(bootWithSettings(settings)).resolves.toBeUndefined();
      expect(mockContext.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('failed to apply branding.workspace_name'),
      );
    });

    // #24766 — under a walled tenancy posture service-settings does not offer
    // the `branding` namespace. The binding then stays unbound: no read, no
    // subscription, and no `warn` on a boot that is working as designed.
    // The double's `get` would THROW for `branding` (as the real service does
    // for an unregistered namespace), so a binding that skipped the listing
    // check would log the warn this pins away.
    it('a walled boot (branding not listed) neither reads it nor warns about it', async () => {
      const settings = makeSettings({ value: undefined, source: 'default' }, { brandingListed: false });
      settings.get.mockImplementation(async (namespace?: string) => {
        if (namespace === 'branding') throw new Error("Unknown settings namespace: 'branding'");
        return { value: undefined, source: 'default' };
      });
      await bootWithSettings(settings);

      expect(settings.get).not.toHaveBeenCalledWith('branding', 'workspace_name', expect.anything());
      expect(settings.subscribe).not.toHaveBeenCalledWith('branding', expect.any(Function));
      const warns = (mockContext.logger.warn as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
      expect(warns.filter((w) => w.includes('branding'))).toEqual([]);
      expect(setAppNameSpy).not.toHaveBeenCalled();
    });

    // The same two postures through the REAL settings service: withheld under a
    // wall (the manifest never registered, so a read would throw
    // UnknownNamespaceError), offered and saved under `single`.
    it('real SettingsService: no branding registered → unbound and silent; registered and saved → applied', async () => {
      const walled = new SettingsService({ env: {} });
      await bootWithSettings(walled);
      const warns = (mockContext.logger.warn as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
      expect(warns.filter((w) => w.includes('branding'))).toEqual([]);
      expect(setAppNameSpy).not.toHaveBeenCalled();
      setAppNameSpy.mockRestore();

      const single = new SettingsService({ env: {} });
      single.registerManifest(brandingSettingsManifest);
      await single.set('branding', 'workspace_name', 'Acme Single');
      await bootWithSettings(single);
      expect(setAppNameSpy).toHaveBeenCalledWith('Acme Single');
    });
  });

  /**
   * #14319 — auth email must speak the workspace's language.
   *
   * The reported symptom was a Chinese workspace receiving an English
   * verification subject. Two halves make that up, and they live apart:
   *
   *  - the TEMPLATE half — a `zh-CN` row exists for each auth template and
   *    reads naturally — is `plugin-email/src/auth-templates-locales.test.ts`;
   *  - the SEND half — every auth send names the bound locale — is
   *    `auth-email-locale.test.ts`, which drives all five callbacks.
   *
   * This block owns the third and previously missing one: which value the
   * plugin binds. Before #14319 it was `II18nService.getDefaultLocale()`
   * alone — the app artifact's BUILD-TIME `i18n.defaultLocale`, `en` unless
   * the app declares otherwise — while auth SMS (#2815) and audit activity
   * summaries (framework#3039) read the workspace's RUNTIME language,
   * `localization.locale` (ADR-0053). A workspace switched to Chinese in
   * Setup therefore got Chinese SMS and English mail from the same plugin,
   * on the same `kernel:ready` pass, a dozen lines apart.
   */
  describe('Auth email locale binding (localization.locale) — #14319', () => {
    let hookCapture: ReturnType<typeof createHookCapture>;
    let setEmailLocaleSpy: ReturnType<typeof vi.spyOn>;
    let setSmsLocaleSpy: ReturnType<typeof vi.spyOn>;
    let setEmailServiceSpy: ReturnType<typeof vi.spyOn>;
    let rawApp: { all: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; use: ReturnType<typeof vi.fn> };
    let httpServer: { getRawApp: ReturnType<typeof vi.fn>; use: ReturnType<typeof vi.fn> };

    type Resolved = { value: unknown; source: string };

    /**
     * A settings double answering per `(namespace, key)`. `branding` resolves
     * to its manifest default so the sibling brand binding is inert here, and
     * `subscribe` records handlers so the live-rebind leg can fire one.
     */
    const makeSettings = (locale: Resolved | Error) => {
      const handlers: Array<() => void> = [];
      let current = locale;
      return {
        handlers,
        set(next: Resolved) {
          current = next;
        },
        get: vi.fn(async (namespace: string, key: string) => {
          if (namespace === 'branding') return { value: 'ObjectStack', source: 'default' };
          if (namespace === 'localization' && key === 'locale') {
            if (current instanceof Error) throw current;
            return current;
          }
          return undefined;
        }),
        subscribe: vi.fn((_namespace: string | undefined, handler: () => void) => {
          handlers.push(handler);
          return () => {};
        }),
      };
    };

    /**
     * `i18n` is passed as `null` to mean "no such service" — `getService`
     * THROWS for an unregistered service, which is the shape the plugin
     * probes for, not a falsy return.
     *
     * `registerRoutes` is threaded through on purpose (#14724). It answers a
     * TRANSPORT-MOUNTING question — "does this plugin mount its own
     * `/api/v1/auth/*` routes" — and must not decide any of the SERVICE
     * COMPOSITION this block is about. A routes-less embedding (every cloud
     * tenant environment kernel is one) has the same mail transport, brand
     * and locale needs as a routing one; before #14724 all of it hung off the
     * routing flag, so a `registerRoutes: false` kernel did not even READ the
     * `localization` namespace.
     */
    const boot = async (opts: {
      settings?: unknown;
      i18nDefault?: string | null;
      registerRoutes?: boolean;
      email?: unknown;
    }) => {
      hookCapture = createHookCapture();
      mockContext.hook = hookCapture.hookFn;
      rawApp = { all: vi.fn(), get: vi.fn(), post: vi.fn(), use: vi.fn() };
      httpServer = { getRawApp: vi.fn(() => rawApp), use: vi.fn() };
      // `: any` on the RETURN, not a cast on the assignment: `getService` is
      // generic (`<T>(name: string) => T`), so an inferred union return is a
      // TS2322 — the exact debt `check:test-typecheck` ledgers for the older
      // doubles in this file. That ledger only ratchets down, so this one
      // states its shape instead of adding to it.
      mockContext.getService = vi.fn((name: string): any => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'http-server') return httpServer;
        if (name === 'email') {
          if (opts.email === undefined) throw new Error('Service not found: email');
          return opts.email;
        }
        if (name === 'settings') {
          if (opts.settings === undefined) throw new Error('Service not found: settings');
          return opts.settings;
        }
        if (name === 'i18n') {
          if (opts.i18nDefault === undefined) throw new Error('Service not found: i18n');
          return { getDefaultLocale: () => opts.i18nDefault };
        }
        return undefined;
      });
      setEmailLocaleSpy = vi.spyOn(AuthManager.prototype, 'setDefaultEmailLocale');
      setSmsLocaleSpy = vi.spyOn(AuthManager.prototype, 'setDefaultSmsLocale');
      setEmailServiceSpy = vi.spyOn(AuthManager.prototype, 'setEmailService');
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        ...(opts.registerRoutes === undefined ? {} : { registerRoutes: opts.registerRoutes }),
      });
      await authPlugin.init(mockContext);
      await authPlugin.start(mockContext);
      await hookCapture.trigger('kernel:ready');
    };

    afterEach(() => {
      setEmailLocaleSpy?.mockRestore();
      setSmsLocaleSpy?.mockRestore();
      setEmailServiceSpy?.mockRestore();
    });

    // #14724 — run the whole block against BOTH values of the routing flag.
    // Covering only the default is how the split defect survived: a test that
    // exercises one branch of a flag cannot see the other.
    describe.each([
      ['registerRoutes: true (default)', true],
      ['registerRoutes: false (routes-less embedding)', false],
    ] as const)('%s', (_label, registerRoutes) => {
      it('a zh-CN workspace binds zh-CN on the EMAIL channel, not just on SMS', async () => {
        const settings = makeSettings({ value: 'zh-CN', source: 'tenant' });
        await boot({ settings, i18nDefault: 'en', registerRoutes });

        expect(settings.get).toHaveBeenCalledWith('localization', 'locale', {});
        // The regression, stated as the two channels agreeing. Before #14319 the
        // SMS assertion passed and the email one read 'en'.
        expect(setSmsLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
      });

      it.each(['ja-JP', 'es-ES'])('and the same for a %s workspace', async (locale) => {
        await boot({
          settings: makeSettings({ value: locale, source: 'global' }),
          i18nDefault: 'en',
          registerRoutes,
        });
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith(locale);
      });

      it('a workspace that never chose a language keeps the app build-time default', async () => {
        // `get` answers the manifest default ('en-US') for an untouched
        // workspace, so taking `value` unconditionally would demote every
        // deployment that declared `i18n.defaultLocale` — the #8195 behaviour
        // this change must not regress.
        await boot({
          settings: makeSettings({ value: 'en-US', source: 'default' }),
          i18nDefault: 'zh-CN',
          registerRoutes,
        });
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
      });

      it('names NO locale when neither producer speaks — the documented en-US fallback', async () => {
        // The issue's second acceptance criterion: absent language ⇒ English.
        // Spelled as an ABSENT locale rather than 'en-US', because that is what
        // `EmailService`'s ladder contract ("no locale means the DOCUMENTED
        // default") is written against.
        await boot({
          settings: makeSettings({ value: 'en-US', source: 'default' }),
          registerRoutes,
        });
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith(undefined);
      });

      it('binds the build-time default when there is no settings service at all', async () => {
        await boot({ i18nDefault: 'ja-JP', registerRoutes });
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith('ja-JP');
      });

      it('re-binds live when the workspace switches language', async () => {
        const settings = makeSettings({ value: 'en-US', source: 'default' });
        await boot({ settings, i18nDefault: 'en', registerRoutes });
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith('en');

        expect(settings.subscribe).toHaveBeenCalledWith('localization', expect.any(Function));
        settings.set({ value: 'zh-CN', source: 'tenant' });
        for (const handler of settings.handlers) handler();
        // The subscribe handler is fire-and-forget (`void`); flush its promise.
        await new Promise((resolve) => setImmediate(resolve));

        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
        expect(setSmsLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
      });

      it('leaves the build-time default standing when the settings read fails', async () => {
        const settings = makeSettings(new Error('boom'));
        await expect(
          boot({ settings, i18nDefault: 'zh-CN', registerRoutes }),
        ).resolves.toBeUndefined();
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
        expect(mockContext.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('failed to apply localization.locale'),
        );
      });

      // ── #14724 acceptance criterion 1 ──────────────────────────────────
      // The service composition is complete at the end of `kernel:ready`
      // whichever way the routing flag is set. Measured before the split with
      // `registerRoutes: false`: settingsRead [], emailLocaleCalls [],
      // smsLocaleCalls [], emailServiceCalls [] — the namespace was not even
      // read.
      it('ends kernel:ready with the transport wired and BOTH locales bound', async () => {
        const settings = makeSettings({ value: 'zh-CN', source: 'tenant' });
        const email = { send: vi.fn() };
        await boot({ settings, email, i18nDefault: 'en', registerRoutes });

        expect(mockContext.getService).toHaveBeenCalledWith('email');
        // Wired wrapped (the tenant default currency on `sendTemplate`, see
        // mail-tenant-currency.ts): every other call reaches the transport.
        expect(setEmailServiceSpy).toHaveBeenCalledTimes(1);
        const wired = setEmailServiceSpy.mock.calls[0]![0] as { send: (input: unknown) => unknown };
        wired.send({ to: 'a@x.com' });
        expect(email.send).toHaveBeenCalledWith({ to: 'a@x.com' });
        expect(settings.get).toHaveBeenCalledWith('localization', 'locale', {});
        expect(setEmailLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
        expect(setSmsLocaleSpy).toHaveBeenLastCalledWith('zh-CN');
      });

      // ── #14724 acceptance criterion 2 — the regression guard ───────────
      // Route registration itself stays gated. This is the half that must
      // NOT move: `registerRoutes: false` mounts no auth routes, and it is
      // pinned here rather than left to prose.
      it(`${registerRoutes ? 'mounts' : 'mounts NO'} auth routes`, async () => {
        await boot({
          settings: makeSettings({ value: 'zh-CN', source: 'tenant' }),
          email: { send: vi.fn() },
          i18nDefault: 'en',
          registerRoutes,
        });

        const httpServerLookups = (mockContext.getService as ReturnType<typeof vi.fn>).mock.calls
          .filter((args: unknown[]) => args[0] === 'http-server');

        if (registerRoutes) {
          expect(httpServerLookups.length).toBeGreaterThan(0);
          expect(httpServer.getRawApp).toHaveBeenCalled();
          expect(rawApp.all).toHaveBeenCalledWith('/api/v1/auth/*', expect.any(Function));
        } else {
          // The `http-server` service is present in this harness, so a zero
          // lookup count is a statement about the gate and not about the
          // service being absent.
          expect(httpServerLookups.length).toBe(0);
          expect(httpServer.getRawApp).not.toHaveBeenCalled();
          expect(rawApp.all).not.toHaveBeenCalled();
        }
      });
    });
  });

  describe('Auth settings binding (auth namespace)', () => {
    let hookCapture: ReturnType<typeof createHookCapture>;
    const previousGoogleClientId = process.env.GOOGLE_CLIENT_ID;
    const previousGoogleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const previousGoogleEnabled = process.env.OS_AUTH_GOOGLE_ENABLED;
    const previousSignupEnabled = process.env.OS_AUTH_SIGNUP_ENABLED;

    const restoreGoogleEnv = () => {
      if (previousGoogleClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = previousGoogleClientId;
      if (previousGoogleClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = previousGoogleClientSecret;
      if (previousGoogleEnabled === undefined) delete process.env.OS_AUTH_GOOGLE_ENABLED;
      else process.env.OS_AUTH_GOOGLE_ENABLED = previousGoogleEnabled;
      if (previousSignupEnabled === undefined) delete process.env.OS_AUTH_SIGNUP_ENABLED;
      else process.env.OS_AUTH_SIGNUP_ENABLED = previousSignupEnabled;
    };

    const clearAuthSettingsEnv = () => {
      delete process.env.OS_AUTH_GOOGLE_ENABLED;
      delete process.env.OS_AUTH_SIGNUP_ENABLED;
    };

    const makeSettings = (values: Record<string, { value: unknown; source: string }>) => ({
      getNamespace: vi.fn(async (namespace: string) => {
        if (namespace !== 'auth') return { values: {} };
        return { values };
      }),
      subscribe: vi.fn(),
    });

    const bootWithAuthSettings = async (
      values: Record<string, { value: unknown; source: string }>,
      options: ConstructorParameters<typeof AuthPlugin>[0] = {},
      preserveAuthSettingsEnv = false,
    ) => {
      if (!preserveAuthSettingsEnv) clearAuthSettingsEnv();
      hookCapture = createHookCapture();
      const settings = makeSettings(values);
      mockContext.hook = hookCapture.hookFn;
      mockContext.getService = vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'settings') return settings;
        return undefined;
      });
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        ...options,
      });

      await authPlugin.init(mockContext);
      const manager = (mockContext.registerService as any).mock.calls.find(
        ([name]: [string]) => name === 'auth',
      )?.[1] as AuthManager;
      await authPlugin.start(mockContext);
      await hookCapture.trigger('kernel:ready');
      return { manager, settings };
    };

    afterEach(() => {
      restoreGoogleEnv();
    });

    it('applies email/password login, registration, and verification settings', async () => {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;

      const { manager } = await bootWithAuthSettings({
        email_password_enabled: { value: false, source: 'global' },
        signup_enabled: { value: false, source: 'global' },
        require_email_verification: { value: true, source: 'global' },
      });

      expect(manager.getPublicConfig().emailPassword).toEqual({
        enabled: false,
        disableSignUp: true,
        requireEmailVerification: true,
        // The served password length range: better-auth's defaults here.
        minPasswordLength: 8,
        maxPasswordLength: 128,
      });
    });

    // The password length settings reach the public config the console forms
    // read: a deployment that raises the minimum to 12 serves 12, so the
    // sign-up and reset forms state and enforce 12 (public-password-length.ts).
    it('serves the auth.password_min_length / password_max_length settings as the public password length range', async () => {
      const { manager } = await bootWithAuthSettings({
        password_min_length: { value: 12, source: 'global' },
        password_max_length: { value: 64, source: 'global' },
      });

      expect(manager.getPublicConfig().emailPassword).toMatchObject({
        minPasswordLength: 12,
        maxPasswordLength: 64,
      });
    });

    it('accepts numeric boolean values saved by the Setup settings form', async () => {
      const { manager } = await bootWithAuthSettings({
        signup_enabled: { value: 0, source: 'global' },
        require_email_verification: { value: 1, source: 'global' },
      });

      expect(manager.getPublicConfig().emailPassword.disableSignUp).toBe(true);
      expect(manager.getPublicConfig().emailPassword.requireEmailVerification).toBe(true);
    });

    it('applies password-policy bounds and session lifetime (days → seconds)', async () => {
      const { manager } = await bootWithAuthSettings({
        password_min_length: { value: 12, source: 'global' },
        password_max_length: { value: 200, source: 'global' },
        session_expiry_days: { value: 30, source: 'global' },
        session_refresh_days: { value: 3, source: 'global' },
      });
      const cfg = (manager as any).config;
      expect(cfg.emailAndPassword.minPasswordLength).toBe(12);
      expect(cfg.emailAndPassword.maxPasswordLength).toBe(200);
      expect(cfg.session.expiresIn).toBe(30 * 86_400);
      expect(cfg.session.updateAge).toBe(3 * 86_400);
    });

    it('ignores unset (default-source) and malformed password/session values', async () => {
      const { manager } = await bootWithAuthSettings({
        password_min_length: { value: 8, source: 'default' }, // not explicit → ignored
        session_expiry_days: { value: 'abc', source: 'global' }, // malformed → ignored
        session_refresh_days: { value: 0, source: 'global' }, // non-positive → ignored
      });
      const cfg = (manager as any).config;
      expect(cfg.emailAndPassword?.minPasswordLength).toBeUndefined();
      expect(cfg.session?.expiresIn).toBeUndefined();
      expect(cfg.session?.updateAge).toBeUndefined();
    });

    it('binds password_reject_breached into plugins.passwordRejectBreached (ADR-0069 D1)', async () => {
      const { manager } = await bootWithAuthSettings({
        password_reject_breached: { value: true, source: 'global' },
      });
      expect((manager as any).config.plugins?.passwordRejectBreached).toBe(true);
    });

    it('does not set passwordRejectBreached when the setting is default-source (off by default)', async () => {
      const { manager } = await bootWithAuthSettings({
        password_reject_breached: { value: false, source: 'default' }, // not explicit → no patch
      });
      expect((manager as any).config.plugins?.passwordRejectBreached).toBeUndefined();
    });

    it('binds password complexity settings (ADR-0069 D1)', async () => {
      const { manager } = await bootWithAuthSettings({
        password_require_complexity: { value: true, source: 'global' },
        password_min_classes: { value: 4, source: 'global' },
      });
      const cfg = (manager as any).config;
      expect(cfg.passwordRequireComplexity).toBe(true);
      expect(cfg.passwordMinClasses).toBe(4);
    });

    it('clamps password_min_classes into [1,4]', async () => {
      const { manager } = await bootWithAuthSettings({
        password_require_complexity: { value: true, source: 'global' },
        password_min_classes: { value: 9, source: 'global' },
      });
      expect((manager as any).config.passwordMinClasses).toBe(4);
    });

    it('does not set complexity flags when default-source', async () => {
      const { manager } = await bootWithAuthSettings({
        password_require_complexity: { value: false, source: 'default' },
      });
      expect((manager as any).config.passwordRequireComplexity).toBeUndefined();
    });

    it('binds password_history_count (ADR-0069 D1)', async () => {
      const { manager } = await bootWithAuthSettings({ password_history_count: { value: 5, source: 'global' } });
      expect((manager as any).config.passwordHistoryCount).toBe(5);
    });

    it('clamps password_history_count to a max of 24', async () => {
      const { manager } = await bootWithAuthSettings({ password_history_count: { value: 99, source: 'global' } });
      expect((manager as any).config.passwordHistoryCount).toBe(24);
    });

    it('applies an explicit password_history_count of 0 (feature off)', async () => {
      const { manager } = await bootWithAuthSettings({ password_history_count: { value: 0, source: 'global' } });
      expect((manager as any).config.passwordHistoryCount).toBe(0);
    });

    it('binds password_expiry_days (ADR-0069 D1)', async () => {
      const { manager } = await bootWithAuthSettings({ password_expiry_days: { value: 90, source: 'global' } });
      expect((manager as any).config.passwordExpiryDays).toBe(90);
      expect((manager as any).isAuthGateActive()).toBe(true);
    });

    it('binds mfa_required and force-enables the twoFactor plugin (ADR-0069 D3)', async () => {
      const { manager } = await bootWithAuthSettings({ mfa_required: { value: 'everyone', source: 'global' } });
      const cfg = (manager as any).config;
      expect(cfg.mfaRequirement).toBe('everyone');
      expect(cfg.plugins?.twoFactor).toBe(true);
      expect((manager as any).isAuthGateActive()).toBe(true);
    });

    it('binds mfa_grace_period_days', async () => {
      const { manager } = await bootWithAuthSettings({ mfa_grace_period_days: { value: 14, source: 'global' } });
      expect((manager as any).config.mfaGracePeriodDays).toBe(14);
    });

    it('binds allowed_ip_ranges into a parsed list (ADR-0069 D5)', async () => {
      const { manager } = await bootWithAuthSettings({
        allowed_ip_ranges: { value: '203.0.113.0/24, 10.0.0.5\n192.168.1.1', source: 'global' },
      });
      expect((manager as any).config.allowedIpRanges).toEqual(['203.0.113.0/24', '10.0.0.5', '192.168.1.1']);
    });

    it('binds session-control settings (ADR-0069 D4)', async () => {
      const { manager } = await bootWithAuthSettings({
        session_idle_timeout_minutes: { value: 15, source: 'global' },
        session_absolute_max_hours: { value: 12, source: 'global' },
        max_concurrent_sessions_per_user: { value: 3, source: 'global' },
      });
      const cfg = (manager as any).config;
      expect(cfg.sessionIdleTimeoutMinutes).toBe(15);
      expect(cfg.sessionAbsoluteMaxHours).toBe(12);
      expect(cfg.maxConcurrentSessions).toBe(3);
    });

    it('clamps mfa_grace_period_days to a max of 90', async () => {
      const { manager } = await bootWithAuthSettings({ mfa_grace_period_days: { value: 999, source: 'global' } });
      expect((manager as any).config.mfaGracePeriodDays).toBe(90);
    });

    // [#23367, ruling A] The API-key lifecycle policy is auth configuration:
    // the settings keys reach the one policy both readers ask.
    describe('[#23367] API-key lifecycle policy', () => {
      it('answers the ruling\'s defaults when nothing is set, with no landing yet', async () => {
        const { manager } = await bootWithAuthSettings({});
        expect(manager.resolveApiKeyLifecyclePolicy()).toEqual({
          defaultExpiryDays: 90,
          maxExpiryDays: 365,
          inactivityDays: 90,
        });
      });

      it('binds each api_key_* setting, so a changed setting changes the policy', async () => {
        const { manager } = await bootWithAuthSettings({
          api_key_default_expiry_days: { value: 30, source: 'global' },
          api_key_max_expiry_days: { value: 180, source: 'global' },
          api_key_inactivity_days: { value: 0, source: 'global' },
          api_key_policy_started_at: { value: '2026-10-14T00:00:00Z', source: 'global' },
        });
        expect(manager.resolveApiKeyLifecyclePolicy()).toEqual({
          defaultExpiryDays: 30,
          maxExpiryDays: 180,
          inactivityDays: 0,
          startedAt: '2026-10-14T00:00:00.000Z',
        });
      });

      it('never lets the default outlive the ceiling', async () => {
        const { manager } = await bootWithAuthSettings({
          api_key_default_expiry_days: { value: 400, source: 'global' },
          api_key_max_expiry_days: { value: 365, source: 'global' },
        });
        expect(manager.resolveApiKeyLifecyclePolicy().defaultExpiryDays).toBe(365);
      });

      it('records the landing once, on kernel:bootstrapped, and never over a stored one', async () => {
        const writes: Array<[string, string, unknown]> = [];
        const boot = async (stored: { value?: unknown; source: string }) => {
          hookCapture = createHookCapture();
          const settings = {
            getNamespace: vi.fn(async () => ({ values: { api_key_policy_started_at: stored } })),
            get: vi.fn(async () => stored),
            set: vi.fn(async (ns: string, key: string, value: unknown) => { writes.push([ns, key, value]); }),
            subscribe: vi.fn(),
          };
          mockContext.hook = hookCapture.hookFn;
          mockContext.getService = vi.fn((name: string) => {
            if (name === 'manifest') return { register: vi.fn() };
            if (name === 'settings') return settings;
            return undefined;
          }) as unknown as typeof mockContext.getService;
          authPlugin = new AuthPlugin({ secret: 'test-secret-at-least-32-chars-long', baseUrl: 'http://localhost:3000' });
          await authPlugin.init(mockContext);
          await authPlugin.start(mockContext);
          await hookCapture.trigger('kernel:ready');
          await hookCapture.trigger('kernel:bootstrapped');
        };

        await boot({ source: 'default' });
        expect(writes).toHaveLength(1);
        expect(writes[0]![0]).toBe('auth');
        expect(writes[0]![1]).toBe('api_key_policy_started_at');
        expect(Number.isNaN(Date.parse(String(writes[0]![2])))).toBe(false);

        writes.length = 0;
        await boot({ value: '2026-10-14T00:00:00.000Z', source: 'global' });
        expect(writes).toEqual([]);
      });
    });

    it('binds account-lockout settings (ADR-0069 D2)', async () => {
      const { manager } = await bootWithAuthSettings({
        lockout_threshold: { value: 5, source: 'global' },
        lockout_duration_minutes: { value: 30, source: 'global' },
      });
      const cfg = (manager as any).config;
      expect(cfg.lockoutThreshold).toBe(5);
      expect(cfg.lockoutDurationMinutes).toBe(30);
    });

    it('allows an explicit lockout_threshold of 0 to disable lockout', async () => {
      const { manager } = await bootWithAuthSettings({
        lockout_threshold: { value: 0, source: 'global' },
      });
      // 0 is a meaningful (feature-off) value, so it must still be applied —
      // unlike the positive-int session fields where 0 is rejected as malformed.
      expect((manager as any).config.lockoutThreshold).toBe(0);
    });

    it('binds auth rate-limit tuning into a native rateLimit with customRules (ADR-0069 D2)', async () => {
      const { manager } = await bootWithAuthSettings({
        rate_limit_max: { value: 5, source: 'global' },
        rate_limit_window_seconds: { value: 30, source: 'global' },
      });
      const rl = (manager as any).config.rateLimit;
      expect(rl).toMatchObject({ enabled: true, max: 5, window: 30 });
      expect(rl.customRules['/sign-in/email']).toEqual({ window: 30, max: 5 });
      expect(rl.customRules['/reset-password']).toEqual({ window: 30, max: 5 });
    });

    it('does not set lockout/rateLimit when those settings are default-source', async () => {
      const { manager } = await bootWithAuthSettings({
        lockout_threshold: { value: 0, source: 'default' },
        rate_limit_max: { value: 10, source: 'default' },
      });
      const cfg = (manager as any).config;
      expect(cfg.lockoutThreshold).toBeUndefined();
      expect(cfg.rateLimit).toBeUndefined();
    });

    it('enables Google from env credentials when google_enabled is explicit true', async () => {
      process.env.GOOGLE_CLIENT_ID = 'google-env-client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'google-env-client-secret';
      delete process.env.OS_AUTH_GOOGLE_ENABLED;

      const { manager } = await bootWithAuthSettings({
        google_enabled: { value: true, source: 'global' },
      });

      expect(manager.getPublicConfig().socialProviders).toEqual([
        { id: 'google', name: 'Google', enabled: true, type: 'social' },
      ]);
      expect((manager as any).config.socialProviders.google.clientId).toBe(
        'google-env-client-id',
      );
    });

    it('enables Google from settings-managed credentials', async () => {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      delete process.env.OS_AUTH_GOOGLE_ENABLED;

      const { manager } = await bootWithAuthSettings({
        google_enabled: { value: true, source: 'global' },
        google_client_id: { value: 'google-settings-client-id', source: 'global' },
        google_client_secret: { value: 'google-settings-client-secret', source: 'global' },
      });

      expect(manager.getPublicConfig().socialProviders).toEqual([
        { id: 'google', name: 'Google', enabled: true, type: 'social' },
      ]);
      expect((manager as any).config.socialProviders.google.clientId).toBe(
        'google-settings-client-id',
      );
    });

    it('keeps deployment Google credentials ahead of settings-managed credentials', async () => {
      process.env.GOOGLE_CLIENT_ID = 'google-env-client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'google-env-client-secret';
      delete process.env.OS_AUTH_GOOGLE_ENABLED;

      const { manager } = await bootWithAuthSettings({
        google_enabled: { value: true, source: 'global' },
        google_client_id: { value: 'google-settings-client-id', source: 'global' },
        google_client_secret: { value: 'google-settings-client-secret', source: 'global' },
      });

      expect(manager.getPublicConfig().socialProviders).toEqual([
        { id: 'google', name: 'Google', enabled: true, type: 'social' },
      ]);
      expect((manager as any).config.socialProviders.google.clientId).toBe(
        'google-env-client-id',
      );
    });

    it('disables env-backed Google when google_enabled is explicit false', async () => {
      process.env.GOOGLE_CLIENT_ID = 'google-env-client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'google-env-client-secret';
      delete process.env.OS_AUTH_GOOGLE_ENABLED;

      const { manager } = await bootWithAuthSettings({
        google_enabled: { value: false, source: 'global' },
      });

      expect(manager.getPublicConfig().socialProviders).toEqual([]);
    });

    it('does not let manifest defaults override configured auth options', async () => {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;

      const { manager } = await bootWithAuthSettings({
        email_password_enabled: { value: true, source: 'default' },
        signup_enabled: { value: true, source: 'default' },
        require_email_verification: { value: false, source: 'default' },
        google_enabled: { value: true, source: 'default' },
      }, {
        emailAndPassword: {
          enabled: true,
          disableSignUp: true,
          requireEmailVerification: true,
        },
        plugins: {
          admin: false,
          twoFactor: false,
        },
        socialProviders: {
          github: { clientId: 'github-client-id', clientSecret: 'github-client-secret' },
        },
      });

      expect(manager.getPublicConfig().emailPassword).toEqual({
        enabled: true,
        disableSignUp: true,
        requireEmailVerification: true,
        // The served password length range: better-auth's defaults here.
        minPasswordLength: 8,
        maxPasswordLength: 128,
      });
      expect(manager.getPublicConfig().features.twoFactor).toBe(false);
      expect(manager.getPublicConfig().socialProviders).toEqual([
        { id: 'github', name: 'GitHub', enabled: true, type: 'social' },
      ]);
    });

    it('lets OS_AUTH_* env overrides win over stored auth settings', async () => {
      process.env.OS_AUTH_SIGNUP_ENABLED = 'false';
      process.env.OS_AUTH_GOOGLE_ENABLED = 'false';
      process.env.GOOGLE_CLIENT_ID = 'google-env-client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'google-env-client-secret';

      const { manager } = await bootWithAuthSettings({
        signup_enabled: { value: true, source: 'global' },
        google_enabled: { value: true, source: 'global' },
      }, {}, true);

      const publicConfig = manager.getPublicConfig();
      expect(publicConfig.emailPassword.disableSignUp).toBe(true);
      expect(publicConfig.socialProviders).toEqual([]);
    });

    it('subscribes to auth settings changes and reapplies them', async () => {
      clearAuthSettingsEnv();
      let values: Record<string, { value: unknown; source: string }> = {
        signup_enabled: { value: true, source: 'global' },
      };
      const settings = {
        getNamespace: vi.fn(async () => ({ values })),
        subscribe: vi.fn(),
      };
      hookCapture = createHookCapture();
      mockContext.hook = hookCapture.hookFn;
      mockContext.getService = vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'settings') return settings;
        return undefined;
      });
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
      });
      await authPlugin.init(mockContext);
      const manager = (mockContext.registerService as any).mock.calls.find(
        ([name]: [string]) => name === 'auth',
      )?.[1] as AuthManager;
      await authPlugin.start(mockContext);
      await hookCapture.trigger('kernel:ready');

      expect(manager.getPublicConfig().emailPassword.disableSignUp).toBe(false);

      values = { signup_enabled: { value: false, source: 'global' } };
      const handler = settings.subscribe.mock.calls.find(
        ([namespace]: [string]) => namespace === 'auth',
      )?.[1] as () => void;
      handler();
      await Promise.resolve();

      expect(manager.getPublicConfig().emailPassword.disableSignUp).toBe(true);
    });
  });

  describe('Destroy Phase', () => {
    it('should cleanup resources', async () => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
      });

      await authPlugin.init(mockContext);
      await authPlugin.destroy();

      // Should not throw
      expect(true).toBe(true);
    });
  });

  describe('Configuration Options', () => {
    it('should use custom base path', async () => {
      const { hookFn, trigger } = createHookCapture();
      mockContext.hook = hookFn;

      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        basePath: '/custom/auth',
      });

      await authPlugin.init(mockContext);

      const mockRawApp = {
        all: vi.fn(),
        get: vi.fn(),
        post: vi.fn(),
      };

      const mockHttpServer = {
        post: vi.fn(),
        get: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        patch: vi.fn(),
        use: vi.fn(),
        getRawApp: vi.fn(() => mockRawApp),
      };

      mockContext.getService = vi.fn(() => mockHttpServer);

      await authPlugin.start(mockContext);

      // Trigger kernel:ready to actually register routes
      await trigger('kernel:ready');

      expect(mockRawApp.all).toHaveBeenCalledWith(
        '/custom/auth/*',
        expect.any(Function)
      );
    });

    // [#16384] Before this card, the DEFAULT base path was independently
    // written at the constructor (line ~326) AND re-derived here in
    // `registerAuthRoutes` (`this.options.basePath || '/api/v1/auth'`) — two
    // literals that happened to agree, with nothing wiring them together. This
    // is the sibling of "should use custom base path" above: that test never
    // exercised the DEFAULT reaching the mount at all. Asserted against the
    // external contract literal, not the `DEFAULT_AUTH_BASE_PATH` binding the
    // implementation now shares — a typo in that constant must still fail
    // this test.
    it('should mount the default base path when none is configured', async () => {
      const { hookFn, trigger } = createHookCapture();
      mockContext.hook = hookFn;

      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
      });

      await authPlugin.init(mockContext);

      const mockRawApp = {
        all: vi.fn(),
        get: vi.fn(),
        post: vi.fn(),
      };

      const mockHttpServer = {
        post: vi.fn(),
        get: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        patch: vi.fn(),
        use: vi.fn(),
        getRawApp: vi.fn(() => mockRawApp),
      };

      // Cast, not the bare assignment the sibling test above uses: the bare
      // form is TS2322 against `getService`'s generic signature — an
      // ALREADY-tracked debt (`test-typecheck-debt.json`, 11 instances) this
      // new test must not grow to 12.
      mockContext.getService = vi.fn(() => mockHttpServer) as unknown as typeof mockContext.getService;

      await authPlugin.start(mockContext);
      await trigger('kernel:ready');

      expect(mockRawApp.all).toHaveBeenCalledWith(
        '/api/v1/auth/*',
        expect.any(Function)
      );
    });

    it('should configure session options', async () => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        session: {
          expiresIn: 60 * 60 * 24 * 30, // 30 days
          updateAge: 60 * 60 * 24, // 1 day
        },
      });

      await authPlugin.init(mockContext);

      expect(mockContext.registerService).toHaveBeenCalled();
    });
  });

  // cloud ADR-0081 D1 — single-org default-organization bootstrap.
  describe('Single-org default-org bootstrap', () => {
    const OLD_ENV = process.env.OS_MULTI_ORG_ENABLED;
    let hookCapture: ReturnType<typeof createHookCapture>;
    let middlewares: any[];
    let ql: any;

    const makeQl = () => {
      const tables: Record<string, any[]> = {
        sys_permission_set: [{ id: 'ps_admin', name: 'admin_full_access' }],
        sys_user_permission_set: [],
        sys_member: [],
        sys_organization: [],
      };
      tables.sys_user_permission_set.push(promotionGrant(tables, 'u1'));
      const matches = (row: any, where: any) =>
        Object.entries(where ?? {}).every(([k, v]) => {
          if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
          return v === null ? row[k] == null : row[k] === v;
        });
      return {
        tables,
        registerMiddleware: (mw: any) => middlewares.push(mw),
        find: vi.fn(async (object: string, q: any) =>
          (tables[object] ?? []).filter((r) => matches(r, q?.where)).slice(0, q?.limit ?? 100),
        ),
        insert: vi.fn(async (object: string, data: any) => {
          (tables[object] ??= []).push(data);
          return data;
        }),
        update: vi.fn(async (object: string, data: any, options?: any) => {
          // Pinned to ObjectQL.update's dispatch predicate: the promotion is a
          // by-id update, and a looser fake would pass one the engine refuses.
          assertEngineUpdateDispatch(data, options);
          const row = (tables[object] ?? []).find((r) => r.id === data.id);
          if (row) Object.assign(row, data);
          return row ?? null;
        }),
      };
    };

    beforeEach(() => {
      delete process.env.OS_MULTI_ORG_ENABLED;
      hookCapture = createHookCapture();
      middlewares = [];
      ql = makeQl();
      // [ADR-0131 D3/D4] The set the fixture's rows name is a catalog definition.
      bindCatalogFromTables(ql, ql.tables);
      mockContext.hook = hookCapture.hookFn;
      mockContext.getService = vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'objectql') return ql;
        return undefined;
      });
    });

    afterEach(() => {
      if (OLD_ENV === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
      else process.env.OS_MULTI_ORG_ENABLED = OLD_ENV;
    });

    const boot = async (options: any = {}) => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        ...options,
      });
      await authPlugin.init(mockContext);
      await authPlugin.start(mockContext);
    };

    it('single-org: creates the default org + owner membership on kernel:ready', async () => {
      await boot();
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_organization[0]).toMatchObject({ slug: 'default' });
      expect(ql.tables.sys_member[0]).toMatchObject({ user_id: 'u1', role: 'owner' });
    });

    it('single-org: re-runs after a sys_user_permission_set insert (first-signup promotion)', async () => {
      await boot();
      expect(middlewares.length).toBeGreaterThan(0);
      const runAll = async (opCtx: any) => {
        for (const mw of middlewares) await mw(opCtx, async () => {});
      };
      await runAll({ object: 'sys_user_permission_set', operation: 'insert' });
      expect(ql.tables.sys_member).toHaveLength(1);
      // Unrelated inserts do not re-trigger (membership already exists, but
      // verify no new insert attempt is even made).
      ql.insert.mockClear();
      await runAll({ object: 'task', operation: 'insert' });
      expect(ql.insert).not.toHaveBeenCalled();
    });

    // [#11973 / #11663 L3] The trigger set widened to commit c0714eb5d's `sys_user`
    // arms: a config-anchored administrator comes into standing through a
    // `sys_user` insert (operator-provisioned, arrives verified) or a
    // verifying/email update — with no grant insert ever firing post-L4.
    it('single-org: re-runs after a sys_user insert and after an email_verified update (#11973)', async () => {
      await boot();
      const runAll = async (opCtx: any) => {
        for (const mw of middlewares) await mw(opCtx, async () => {});
      };
      await runAll({ object: 'sys_user', operation: 'insert' });
      expect(ql.tables.sys_member).toHaveLength(1);
      // The verifying update fires the bootstrap too (idempotent second pass).
      await runAll({ object: 'sys_user', operation: 'update', data: { email_verified: true } });
      expect(ql.tables.sys_member).toHaveLength(1);
      // A sys_user update touching NEITHER standing column costs no run at
      // all — asserted on `find`, which any fired pass must call first.
      ql.find.mockClear();
      await runAll({ object: 'sys_user', operation: 'update', data: { name: 'renamed' } });
      expect(ql.find).not.toHaveBeenCalled();
    });

    it('single-org: idempotent — second kernel:ready pass is a no-op', async () => {
      await boot();
      await hookCapture.trigger('kernel:ready');
      const orgCount = ql.tables.sys_organization.length;
      const memberCount = ql.tables.sys_member.length;
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_organization).toHaveLength(orgCount);
      expect(ql.tables.sys_member).toHaveLength(memberCount);
    });

    it('multi-org: bootstrap is NOT wired (the organizations package owns it)', async () => {
      process.env.OS_MULTI_ORG_ENABLED = 'true';
      // The organizations runtime is present, so the wall is IN FORCE — the
      // realistic walled shape. (Without it the request is degraded, which
      // behaves as `single` and gets the Default Organization: see below.)
      const getService = mockContext.getService;
      mockContext.getService = vi.fn((name: string) => (name === 'org-scoping' ? {} : getService(name)));
      // [#11184] A walled posture now declares its platform owner or refuses
      // to boot; this fixture's subject is the default-org wiring, so declare
      // one (the boot-refusal itself is pinned in
      // auth-plugin-walled-owner-boot-refusal.test.ts).
      const oldOwner = process.env.OS_PLATFORM_OWNER_EMAIL;
      process.env.OS_PLATFORM_OWNER_EMAIL = 'operator@corp.example';
      try {
        await boot();
        await hookCapture.trigger('kernel:ready');
        expect(ql.tables.sys_organization).toHaveLength(0);
        expect(ql.tables.sys_member).toHaveLength(0);
      } finally {
        if (oldOwner === undefined) delete process.env.OS_PLATFORM_OWNER_EMAIL;
        else process.env.OS_PLATFORM_OWNER_EMAIL = oldOwner;
      }
    });

    // ── [ADR-0131 D3] the Default Organization is a BOOT INVARIANT under `single` ──

    it('[ADR-0131 D3] single: the Default Organization exists after start(), before kernel:ready, with no admin yet', async () => {
      // A fresh deployment: nobody has signed up, so there is no platform admin
      // for the owner bind to find — the organization must not wait for one.
      ql.tables.sys_user_permission_set = [];
      await boot();
      // Before `kernel:ready` — i.e. before `AppPlugin.start()`'s seed (ordered
      // after this plugin) and before `kernel:listening`.
      expect(ql.tables.sys_organization).toHaveLength(1);
      expect(ql.tables.sys_organization[0]).toMatchObject({ slug: 'default', name: 'Default Organization' });
      // Nobody is bound: there is nobody to bind.
      expect(ql.tables.sys_member).toHaveLength(0);
    });

    it('[ADR-0131 D3] autoDefaultOrganization: false turns off only the OWNER BIND, not the organization', async () => {
      await boot({ autoDefaultOrganization: false });
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_organization).toHaveLength(1);
      expect(ql.tables.sys_member).toHaveLength(0);
    });

    it('[ADR-0131 D3] an existing Default Organization is reused, never duplicated', async () => {
      ql.tables.sys_organization = [{ id: 'org_existing', slug: 'default' }];
      await boot();
      expect(ql.tables.sys_organization).toEqual([{ id: 'org_existing', slug: 'default' }]);
    });

    it('[ADR-0131 D3] several organizations and none is the default: nothing is created', async () => {
      ql.tables.sys_organization = [{ id: 'org_a', slug: 'a' }, { id: 'org_b', slug: 'b' }];
      await boot();
      expect(ql.tables.sys_organization.map((o: any) => o.id)).toEqual(['org_a', 'org_b']);
    });

    it('[ADR-0131 D3] a failed Default Organization insert FAILS start() — a boot error, never warn-only', async () => {
      ql.insert.mockImplementation(async (object: string) => {
        throw new Error(`driver refused the insert into ${object}`);
      });
      await expect(boot()).rejects.toThrow(/BOOT REFUSED: the Default Organization could not be created/);
      expect(ql.tables.sys_organization).toHaveLength(0);
    });

    it('[ADR-0131 D3] an unreadable store FAILS start() rather than minting a second organization', async () => {
      // An unreadable store is not an empty one: reading it as empty would
      // create an organization beside the one it could not see.
      ql.find.mockImplementation(async () => { throw new Error('connection reset'); });
      await expect(boot()).rejects.toThrow(/connection reset/);
      expect(ql.insert).not.toHaveBeenCalled();
    });

    it('[ADR-0131 D3] a walled posture in force gets no Default Organization from this plugin', async () => {
      process.env.OS_MULTI_ORG_ENABLED = 'true';
      const oldOwner = process.env.OS_PLATFORM_OWNER_EMAIL;
      process.env.OS_PLATFORM_OWNER_EMAIL = 'operator@corp.example';
      const getService = mockContext.getService;
      mockContext.getService = vi.fn((name: string) => (name === 'org-scoping' ? {} : getService(name)));
      try {
        await boot();
        expect(ql.tables.sys_organization).toHaveLength(0);
      } finally {
        if (oldOwner === undefined) delete process.env.OS_PLATFORM_OWNER_EMAIL;
        else process.env.OS_PLATFORM_OWNER_EMAIL = oldOwner;
      }
    });

    // ── [ADR-0131 D3 / ADR-0093 D7] the first admin is the OWNER ──

    it('[ADR-0131 D3] the first admin, bound as `member` by the reconciler, is promoted to owner', async () => {
      // The organization exists before the first sign-up now, so the
      // reconciler binds the new user as `member` before this bootstrap learns
      // they are the platform admin (u1 holds the first-user grant).
      await boot();
      const orgId = ql.tables.sys_organization[0].id;
      ql.tables.sys_member.push({ id: 'mem_reconciled', organization_id: orgId, user_id: 'u1', role: 'member' });
      await hookCapture.trigger('kernel:ready');
      // Promoted in place — one row, now `owner` — not a second membership.
      expect(ql.tables.sys_member).toEqual([
        { id: 'mem_reconciled', organization_id: orgId, user_id: 'u1', role: 'owner' },
      ]);
    });

    it('[ADR-0131 D3] no promotion when the Default Organization already has an owner', async () => {
      await boot();
      const orgId = ql.tables.sys_organization[0].id;
      ql.tables.sys_member.push(
        { id: 'mem_owner', organization_id: orgId, user_id: 'someone_else', role: 'owner' },
        { id: 'mem_reconciled', organization_id: orgId, user_id: 'u1', role: 'member' },
      );
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_member.find((m: any) => m.id === 'mem_reconciled').role).toBe('member');
    });

    it('[ADR-0131 D3] no promotion of a membership in another organization', async () => {
      await boot();
      ql.tables.sys_organization.push({ id: 'org_other', slug: 'other' });
      ql.tables.sys_member.push({ id: 'mem_elsewhere', organization_id: 'org_other', user_id: 'u1', role: 'member' });
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_member).toEqual([
        { id: 'mem_elsewhere', organization_id: 'org_other', user_id: 'u1', role: 'member' },
      ]);
    });
  });

  // #2996 — the ADR-0093 D6 membership backfill re-runs on `app:seeded` so
  // users inserted by an over-budget background seed (which finishes AFTER
  // `kernel:ready` and bypasses the `user.create.after` reconciler) still get
  // bound to the default org without waiting for the next restart.
  describe('Membership backfill re-run on app:seeded (#2996)', () => {
    const OLD_MULTI = process.env.OS_MULTI_ORG_ENABLED;
    const OLD_SKIP = process.env.OS_SKIP_MEMBERSHIP_BACKFILL;
    let hookCapture: ReturnType<typeof createHookCapture>;
    let ql: any;
    // The membership decisions' rows in the deployment ledger; other one-time boot steps record their own.
    const membershipRows = () => ql.tables.sys_migration.filter((r: any) => String(r.id).startsWith('adr-0093-'));

    const makeQl = () => {
      const tables: Record<string, any[]> = {
        sys_permission_set: [{ id: 'ps_admin', name: 'admin_full_access' }],
        sys_user_permission_set: [],
        // The platform admin already exists; the default-org bootstrap binds it
        // as `owner` on kernel:ready. A member-less seeded user is added later.
        sys_user: [{ id: 'admin' }],
        sys_member: [],
        sys_organization: [],
        // The deployment ledger the one-time pass records itself in.
        sys_migration: [],
      };
      tables.sys_user_permission_set.push(promotionGrant(tables, 'admin'));
      const matches = (row: any, where: any) =>
        Object.entries(where ?? {}).every(([k, v]) => {
          if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
          return v === null ? row[k] == null : row[k] === v;
        });
      return {
        tables,
        registerMiddleware: vi.fn(),
        getObject: vi.fn((name: string) => (name in tables ? { name } : undefined)),
        find: vi.fn(async (object: string, q: any) =>
          (tables[object] ?? []).filter((r) => matches(r, q?.where)).slice(0, q?.limit ?? 100),
        ),
        findOne: vi.fn(async (object: string, q: any) => {
          assertEngineFindOnePredicate(object, q);
          return (tables[object] ?? []).find((r) => matches(r, q?.where)) ?? null;
        }),
        insert: vi.fn(async (object: string, data: any) => {
          (tables[object] ??= []).push(data);
          return data;
        }),
      };
    };

    beforeEach(() => {
      delete process.env.OS_MULTI_ORG_ENABLED;
      delete process.env.OS_SKIP_MEMBERSHIP_BACKFILL;
      hookCapture = createHookCapture();
      ql = makeQl();
      // [ADR-0131 D3/D4] The set the fixture's rows name is a catalog definition.
      bindCatalogFromTables(ql, ql.tables);
      mockContext.hook = hookCapture.hookFn;
      mockContext.getService = vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'objectql') return ql;
        return undefined;
      });
    });

    afterEach(() => {
      if (OLD_MULTI === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
      else process.env.OS_MULTI_ORG_ENABLED = OLD_MULTI;
      if (OLD_SKIP === undefined) delete process.env.OS_SKIP_MEMBERSHIP_BACKFILL;
      else process.env.OS_SKIP_MEMBERSHIP_BACKFILL = OLD_SKIP;
    });

    const boot = async (options: any = {}) => {
      authPlugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        ...options,
      });
      await authPlugin.init(mockContext);
      await authPlugin.start(mockContext);
    };

    it('registers its app:seeded hook from the arming kernel:ready handler, never from start()', async () => {
      // #22257 — the handler cannot run before the settings engine binds
      // because it does not exist before this plugin's kernel:ready handler.
      await boot();
      expect(hookCapture.handlers.get('app:seeded') ?? []).toHaveLength(0);
      await hookCapture.trigger('kernel:ready');
      expect(hookCapture.handlers.get('app:seeded') ?? []).toHaveLength(1);
    });

    it('app:seeded runs the one-time pass when kernel:ready had no target organization yet', async () => {
      // No default organization at kernel:ready ⇒ the pass has no target,
      // decides nothing and records nothing. [ADR-0131 D3] `start()` now
      // creates that organization on every `single` boot, so the state is
      // reached the way it still can be: the organization is gone by
      // kernel:ready (deleted), and reappears before the seed settles.
      ql.tables.sys_user_permission_set = [];
      await boot();
      expect(ql.tables.sys_organization).toHaveLength(1);
      ql.tables.sys_organization.length = 0;
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_organization).toHaveLength(0);
      expect(membershipRows()).toHaveLength(0);

      // A background seed inserts a member-less user, and the organization
      // appears before the seed settles.
      ql.tables.sys_user.push({ id: 'seeded_u2' });
      ql.tables.sys_organization.push({ id: 'org_default', slug: 'default' });

      await hookCapture.trigger('app:seeded');

      const seededMember = ql.tables.sys_member.find((m: any) => m.user_id === 'seeded_u2');
      expect(seededMember).toMatchObject({ user_id: 'seeded_u2', role: 'member' });
      expect(membershipRows().map((r: any) => r.id)).toEqual(['adr-0093-membership-backfill']);
    });

    it('a restart after memberships are removed re-binds nobody — the admin included', async () => {
      await boot();
      await hookCapture.trigger('kernel:ready');
      ql.tables.sys_user.push({ id: 'member_u4' });
      ql.tables.sys_member.push({ id: 'm_u4', organization_id: 'x', user_id: 'member_u4', role: 'member' });
      expect(membershipRows().map((r: any) => r.id).sort()).toEqual([
        'adr-0093-default-org-owner-bind',
        'adr-0093-membership-backfill',
      ]);

      // Both memberships are removed, then the process restarts.
      ql.tables.sys_member.length = 0;
      hookCapture = createHookCapture();
      mockContext.hook = hookCapture.hookFn;
      await boot();
      await hookCapture.trigger('kernel:ready');
      await hookCapture.trigger('app:seeded');

      expect(ql.tables.sys_member).toHaveLength(0);
      expect(membershipRows()).toHaveLength(2);
    });

    const fireBootstrapWrite = async (opCtx: any) => {
      for (const [mw] of ql.registerMiddleware.mock.calls) {
        await mw(opCtx, async () => {});
      }
    };

    it('the default-org-created trigger runs the one-time pass', async () => {
      // No organization at kernel:ready: the pass has no target and records
      // nothing. [ADR-0131 D3] `start()` creates the organization on every
      // `single` boot, so the case is the one that remains: it was deleted
      // before kernel:ready, and the bootstrap RE-creates it.
      ql.tables.sys_user_permission_set = [];
      ql.tables.sys_user.push({ id: 'early_u5' });
      await boot();
      expect(ql.tables.sys_organization).toHaveLength(1);
      ql.tables.sys_organization.length = 0;
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_organization).toHaveLength(0);
      expect(membershipRows()).toHaveLength(0);

      // The declared owner's verified account lands: the bootstrap creates the
      // organization, and that moment runs the pass — no restart, no
      // app:seeded. [ADR-0131 D5] The config anchor is the population that
      // needs no organization first; a grant anchors only once the Default
      // Organization owns it.
      const oldOwner = process.env.OS_PLATFORM_OWNER_EMAIL;
      process.env.OS_PLATFORM_OWNER_EMAIL = 'operator@corp.example';
      try {
        Object.assign(ql.tables.sys_user.find((u: any) => u.id === 'admin'), {
          email: 'operator@corp.example',
          email_verified: true,
        });
        await fireBootstrapWrite({ object: 'sys_user', operation: 'update', data: { email_verified: true } });
        await vi.waitFor(() => {
          expect(ql.tables.sys_member.find((m: any) => m.user_id === 'early_u5')).toMatchObject({ role: 'member' });
        });
        expect(membershipRows().map((r: any) => r.id).sort()).toEqual([
          'adr-0093-default-org-owner-bind',
          'adr-0093-membership-backfill',
        ]);
      } finally {
        if (oldOwner === undefined) delete process.env.OS_PLATFORM_OWNER_EMAIL;
        else process.env.OS_PLATFORM_OWNER_EMAIL = oldOwner;
      }
    });

    it('unreadable ledger + an existing default organization + an unbound admin: the admin is NOT bound', async () => {
      ql.tables.sys_organization.push({ id: 'org_existing', slug: 'default' });
      const realFindOne = ql.findOne.getMockImplementation();
      ql.findOne.mockImplementation(async (object: string, q: any) => {
        if (object === 'sys_migration') throw new Error('ledger read failed');
        return realFindOne(object, q);
      });
      await boot();
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_member.find((m: any) => m.user_id === 'admin')).toBeUndefined();
      expect(ql.tables.sys_migration).toHaveLength(0);
    });

    it('fresh install, ledger UNREADABLE: the org is created, nobody is bound, and the next readable trigger decides', async () => {
      const realFindOne = ql.findOne.getMockImplementation();
      let ledgerDown = true;
      ql.findOne.mockImplementation(async (object: string, q: any) => {
        if (object === 'sys_migration' && ledgerDown) throw new Error('ledger read failed');
        return realFindOne(object, q);
      });
      await boot();
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_organization).toHaveLength(1);
      expect(ql.tables.sys_member).toHaveLength(0);
      expect(ql.tables.sys_migration).toHaveLength(0);

      // The ledger answers again: the bind is decided now, once, and recorded.
      ledgerDown = false;
      await fireBootstrapWrite({ object: 'sys_user', operation: 'update', data: { email_verified: true } });
      expect(ql.tables.sys_member).toEqual([expect.objectContaining({ user_id: 'admin', role: 'owner' })]);
      expect(ql.tables.sys_migration.map((r: any) => r.id)).toContain('adr-0093-default-org-owner-bind');
    });

    it('fresh install, NO ledger on the kernel: the org is created and its owner bound on that call', async () => {
      ql.getObject.mockImplementation((name: string) => (name === 'sys_migration' ? undefined : { name }));
      await boot();
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_organization).toHaveLength(1);
      expect(ql.tables.sys_member).toEqual([expect.objectContaining({ user_id: 'admin', role: 'owner' })]);

      // Removed, then a later trigger in a new process: the org exists, so
      // the no-ledger rule binds nobody.
      ql.tables.sys_member.length = 0;
      hookCapture = createHookCapture();
      mockContext.hook = hookCapture.hookFn;
      await boot();
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_member).toHaveLength(0);
    });

    it('a failed ledger write is latched in-process: a second trigger re-binds nobody', async () => {
      const realInsert = ql.insert.getMockImplementation();
      ql.insert.mockImplementation(async (object: string, data: any) => {
        if (object === 'sys_migration') throw new Error('ledger read-only');
        return realInsert(object, data);
      });
      await boot();
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_member.map((m: any) => m.user_id)).toEqual(['admin']);
      expect(ql.tables.sys_migration).toHaveLength(0);
      expect(mockContext.logger.error).toHaveBeenCalled();

      // Memberships are removed, a member-less user appears, and every
      // trigger fires again in the same process.
      ql.tables.sys_member.length = 0;
      ql.tables.sys_user.push({ id: 'later_u6' });
      await fireBootstrapWrite({ object: 'sys_user', operation: 'insert' });
      await hookCapture.trigger('app:seeded');
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_member).toHaveLength(0);
    });

    it('recorded owner bind + a deleted default organization: the organization is recreated, nobody is bound', async () => {
      await boot();
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_migration.map((r: any) => r.id)).toContain('adr-0093-default-org-owner-bind');
      ql.tables.sys_organization.length = 0;
      ql.tables.sys_member.length = 0;
      // [ADR-0131 D5] The grant still names the organization that is gone, so
      // it anchors nobody now; the declared, verified owner is who the
      // bootstrap recreates the organization for.
      const oldOwner = process.env.OS_PLATFORM_OWNER_EMAIL;
      process.env.OS_PLATFORM_OWNER_EMAIL = 'operator@corp.example';
      try {
        Object.assign(ql.tables.sys_user.find((u: any) => u.id === 'admin'), {
          email: 'operator@corp.example',
          email_verified: true,
        });
        await fireBootstrapWrite({ object: 'sys_user', operation: 'insert' });
        expect(ql.tables.sys_organization).toHaveLength(1);
        expect(ql.tables.sys_member).toHaveLength(0);
      } finally {
        if (oldOwner === undefined) delete process.env.OS_PLATFORM_OWNER_EMAIL;
        else process.env.OS_PLATFORM_OWNER_EMAIL = oldOwner;
      }
    });

    it('once the pass is recorded, a later trigger binds nobody', async () => {
      await boot();
      // Boot: default org created, admin bound as owner, the one-time pass
      // runs and records itself.
      await hookCapture.trigger('kernel:ready');
      expect(ql.tables.sys_member.map((m: any) => m.user_id)).toEqual(['admin']);
      expect(ql.tables.sys_migration.map((r: any) => r.id)).toContain('adr-0093-membership-backfill');

      // A member-less user now exists — the shape a membership removal leaves.
      ql.tables.sys_user.push({ id: 'removed_u3' });

      await hookCapture.trigger('app:seeded');
      await hookCapture.trigger('kernel:ready');

      expect(ql.tables.sys_member.find((m: any) => m.user_id === 'removed_u3')).toBeUndefined();
      expect(ql.tables.sys_migration.map((r: any) => r.id)).toContain('adr-0093-membership-backfill');
    });

    it('OS_SKIP_MEMBERSHIP_BACKFILL=1 disables the app:seeded re-run', async () => {
      process.env.OS_SKIP_MEMBERSHIP_BACKFILL = '1';
      await boot();
      // No app:seeded hook is registered when the backfill is opted out.
      expect(mockContext.hook).not.toHaveBeenCalledWith('app:seeded', expect.any(Function));

      await hookCapture.trigger('kernel:ready');
      ql.tables.sys_user.push({ id: 'seeded_u2' });
      await hookCapture.trigger('app:seeded');

      expect(ql.tables.sys_member.find((m: any) => m.user_id === 'seeded_u2')).toBeUndefined();
    });
  });

  // ── #4772 — the kernel `cache` service is resolved at COUNTING time ─────────
  //
  // AuthPlugin.init() runs before CacheServicePlugin registers `cache` (21ms
  // earlier in a showcase cold start). The eager probe that used to live in
  // init() therefore concluded "no cache" in deployments that had one, printed
  // a warning telling the operator to provision Redis, and — the part that was
  // not just noise — froze that conclusion, so the rate-limit counters never
  // reached the shared store even after it came up.
  describe('rate-limit counter store (ADR-0069 D2 / #4772)', () => {
    const makeCache = () => {
      const store = new Map<string, unknown>();
      return {
        store,
        get: vi.fn(async (k: string) => (store.has(k) ? store.get(k) : undefined)),
        set: vi.fn(async (k: string, v: unknown, _ttl?: number) => { store.set(k, v); }),
        delete: vi.fn(async (k: string) => store.delete(k)),
        has: vi.fn(async (k: string) => store.has(k)),
        clear: vi.fn(async () => store.clear()),
        stats: vi.fn(async () => ({ hits: 0, misses: 0, keys: store.size })),
      };
    };

    /**
     * Boot the plugin against a context whose `cache` resolution is under test
     * control — through the accessor a plugin context really carries: the
     * kernel `getKernel()` hands out, whose `getServiceAsync` answers value and
     * factory registrations alike. (A `getServiceAsync` stubbed on the context
     * itself is a member no kernel provides; this suite used to stub exactly
     * that, and passed while production never reached the cache.)
     */
    const bootWith = async (resolveCache: () => Promise<unknown>) => {
      const ctx = {
        ...mockContext,
        getKernel: vi.fn(() => ({
          getServiceAsync: vi.fn(async (name: string) => {
            if (name === 'cache') return await resolveCache();
            return undefined;
          }),
        })),
      } as unknown as PluginContext;
      const plugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
      });
      await plugin.init(ctx);
      const manager = (ctx.registerService as any).mock.calls.find(
        ([name]: [string]) => name === 'auth',
      )?.[1] as AuthManager;
      return { ctx, manager, storage: (manager as any).config.rateLimitStorage };
    };

    it('does not warn during init when the cache has not registered yet', async () => {
      // Exactly the showcase cold start: `cache` is not in the registry when
      // plugin-auth initializes.
      const { ctx } = await bootWith(async () => undefined);
      const warned = (ctx.logger.warn as any).mock.calls.map((c: any[]) => String(c[0]));
      expect(warned.some((m: string) => m.includes('no cache service registered'))).toBe(false);
      expect(warned.some((m: string) => m.includes('rate-limit'))).toBe(false);
    });

    it('counts in the cache registered AFTER init — the counters really are shared', async () => {
      const cache = makeCache();
      let registered = false;
      const { ctx, storage } = await bootWith(async () => (registered ? cache : undefined));
      expect(storage).toBeDefined();

      // CacheServicePlugin comes up 21ms later.
      registered = true;

      const decision = await storage.consume('ip:203.0.113.7', { window: 60, max: 3 });
      expect(decision).toEqual({ allowed: true, retryAfter: null });
      expect(cache.store.size).toBe(1);
      const info = (ctx.logger.info as any).mock.calls.map((c: any[]) => String(c[0]));
      expect(info.some((m: string) => m.includes('rate-limit counters bound to the kernel cache service'))).toBe(true);
    });

    it('warns at counting time — and only then — when there is genuinely no cache service', async () => {
      const { ctx, storage } = await bootWith(async () => undefined);
      const rateLimitWarnings = () =>
        (ctx.logger.warn as any).mock.calls
          .map((c: any[]) => String(c[0]))
          .filter((m: string) => m.includes('rate-limit counters'));
      expect(rateLimitWarnings()).toEqual([]);

      await storage.consume('ip:198.51.100.9', { window: 60, max: 3 });
      expect(rateLimitWarnings()).toHaveLength(1);

      const warned = (ctx.logger.warn as any).mock.calls.map((c: any[]) => String(c[0]));
      expect(warned.some((m: string) => m.includes('no `cache` service registered at all'))).toBe(true);
    });

    it('leaves the counters to better-auth when the host supplies its own secondaryStorage', async () => {
      const ctx = {
        ...mockContext,
        getKernel: vi.fn(() => ({ getServiceAsync: vi.fn(async () => undefined) })),
      } as unknown as PluginContext;
      const plugin = new AuthPlugin({
        secret: 'test-secret-at-least-32-chars-long',
        baseUrl: 'http://localhost:3000',
        secondaryStorage: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
      } as any);
      await plugin.init(ctx);
      const manager = (ctx.registerService as any).mock.calls.find(
        ([name]: [string]) => name === 'auth',
      )?.[1] as AuthManager;
      expect((manager as any).config.rateLimitStorage).toBeUndefined();
      expect((manager as any).config.secondaryStorage).toBeDefined();
    });

    it('never binds the kernel cache as better-auth secondaryStorage (sessions stay in sys_session)', async () => {
      // ADR-0069 D4's session controls revoke by writing the `sys_session` row;
      // better-auth answers `findSession` from a secondaryStorage snapshot
      // without reading the database, so a cache-backed session store would
      // silently disable them. The cache reaches the COUNTERS only.
      //
      // #4785 settled this as a DECISION, not a workaround: the session of
      // record is always `sys_session`. This assertion is the wiring half of
      // that decision; `session-of-record.test.ts` is the other half — it
      // drives the real better-auth pipeline to prove each of the three D4
      // controls actually ends a live session, and pins the counter-factual
      // (with a `secondaryStorage` bound, `sys_session` stays EMPTY and the
      // idle timeout never fires). Read the two together before changing
      // either: this line alone says what we do, not why it matters.
      const cache = makeCache();
      const { manager } = await bootWith(async () => cache);
      expect((manager as any).config.secondaryStorage).toBeUndefined();
    });

    // ── #4790 — the SECOND counter with the same hole: ObjectStack's own
    // per-number OTP send budget (#2780). It shared state only through a
    // host-supplied `secondaryStorage`, which the standard `serve` composition
    // never supplies, so the declared per-number cap was cap×N across N nodes —
    // in paid SMS. Same cure, same resolution path, deliberately NOT
    // `secondaryStorage` (#4785).
    describe('per-number OTP send budget (#2780 / #4790)', () => {
      const PHONE = '+8613800000000';
      const deliverableSms = { async send() { return { id: 'x', status: 'sent' }; }, isConfigured: () => true };

      it('counts the budget in a cache registered AFTER auth init', async () => {
        const cache = makeCache();
        let registered = false;
        const { ctx, manager } = await bootWith(async () => (registered ? cache : undefined));
        expect((manager as any).config.sharedCounterStore).toBeTypeOf('function');

        // CacheServicePlugin comes up 21ms later.
        registered = true;
        manager.setSmsService(deliverableSms as any);

        await manager.assertPhoneOtpSendAllowed(PHONE);
        // The send landed in the SHARED store — this is the assertion the
        // pre-#4790 wiring could not satisfy in any standard composition.
        expect([...cache.store.keys()]).toEqual([`phone-otp-sends:${PHONE}`]);
        await expect(manager.assertPhoneOtpSendAllowed(PHONE))
          .rejects.toThrow(/Too many verification codes/);

        // Bound → an info line and NO warning: the operator must be able to
        // tell "shared" from "degraded" without reading the code.
        const info = (ctx.logger.info as any).mock.calls.map((c: any[]) => String(c[0]));
        expect(info.some((m: string) => m.includes('per-number OTP send budget bound to the kernel cache service'))).toBe(true);
        expect((ctx.logger.warn as any).mock.calls
          .map((c: any[]) => String(c[0]))
          .filter((m: string) => m.includes('per-number OTP send budget'))).toEqual([]);
      });

      it('warns loudly at counting time when there is no cache — degraded, never disabled', async () => {
        const { ctx, manager } = await bootWith(async () => undefined);
        manager.setSmsService(deliverableSms as any);
        const otpWarnings = () =>
          (ctx.logger.warn as any).mock.calls
            .map((c: any[]) => String(c[0]))
            .filter((m: string) => m.includes('per-number OTP send budget'));

        // Nothing is said at boot — a deployment that never sends an OTP is not
        // warned about a store it never needs.
        expect(otpWarnings()).toEqual([]);

        await manager.assertPhoneOtpSendAllowed(PHONE);
        // Still enforced, in-process.
        await expect(manager.assertPhoneOtpSendAllowed(PHONE))
          .rejects.toThrow(/Too many verification codes/);

        expect(otpWarnings()).toHaveLength(1);
        expect(otpWarnings()[0]).toContain('PAID SMS');
        expect(otpWarnings()[0]).toContain('no `cache` service registered at all');
        // Degraded → a warning and NO "bound" info line; the mirror image of
        // the cache-present case above.
        expect((ctx.logger.info as any).mock.calls
          .map((c: any[]) => String(c[0]))
          .filter((m: string) => m.includes('per-number OTP send budget'))).toEqual([]);
      });
    });
  });
});

/**
 * A configured base URL is the deployment's public origin and is kept as
 * written. Only a base URL nobody configured (no `baseUrl` option, or one the
 * host filled from its own loopback fallback and marked `baseUrlDefaulted`)
 * has its port corrected to the one the HTTP server bound, on `kernel:listening`.
 * Behind a proxy (`OS_AUTH_URL=http://localhost`, app on :3000) a corrected
 * origin would send invite links and auth mail to the unpublished port.
 */
describe('AuthPlugin base URL port correction honours a configured origin', () => {
  const SECRET = 'test-secret-at-least-32-chars-long';

  /** Boots the plugin through `kernel:listening` against a server bound to `boundPort`. */
  async function bootAgainstPort(options: AuthPluginOptions, boundPort: number) {
    const handlers = new Map<string, Array<() => Promise<void>>>();
    const registered = new Map<string, any>();
    const httpServer = {
      post: vi.fn(), get: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
      getRawApp: vi.fn(() => ({ all: vi.fn(), get: vi.fn(), post: vi.fn() })),
      getPort: vi.fn(() => boundPort),
    };
    const ctx: any = {
      registerService: vi.fn((name: string, svc: unknown) => registered.set(name, svc)),
      getService: vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'data') return undefined;
        if (name === 'http-server') return httpServer;
        if (registered.has(name)) return registered.get(name);
        throw new Error(`Service not found: ${name}`);
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn((name: string, handler: () => Promise<void>) => {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name)!.push(handler);
      }),
      trigger: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      getKernel: vi.fn(),
    };
    const plugin = new AuthPlugin({ secret: SECRET, ...options });
    await plugin.init(ctx);
    const authManager = registered.get('auth') as AuthManager;
    const baseUrlPatch = vi.spyOn(authManager, 'applyConfigPatch');
    await plugin.start(ctx);
    for (const h of handlers.get('kernel:ready') ?? []) await h();
    // The correction is registered FROM `kernel:ready`, so it is read after.
    for (const h of handlers.get('kernel:listening') ?? []) await h();
    return { authManager, baseUrlPatch };
  }

  it('keeps a configured http://localhost as written: the invite link carries no bound port', async () => {
    const { authManager, baseUrlPatch } = await bootAgainstPort({ baseUrl: 'http://localhost' }, 3000);

    expect(baseUrlPatch).not.toHaveBeenCalled();
    expect(authManager.getConsoleUrl(invitationAcceptPath('inv_1')))
      .toBe(`http://localhost/_console${invitationAcceptPath('inv_1')}`);
    expect(authManager.getConsoleUrl('/login')).toBe('http://localhost/_console/login');
  });

  it('keeps a configured http://localhost:4000 on a server bound to 3000', async () => {
    const { authManager, baseUrlPatch } = await bootAgainstPort({ baseUrl: 'http://localhost:4000' }, 3000);

    expect(baseUrlPatch).not.toHaveBeenCalled();
    expect(authManager.getConsoleUrl('/login')).toBe('http://localhost:4000/_console/login');
  });

  it('CONTROL: a host-defaulted base URL is still corrected to the bound port', async () => {
    const { authManager, baseUrlPatch } = await bootAgainstPort(
      { baseUrl: 'http://localhost:0', baseUrlDefaulted: true },
      41303,
    );

    expect(baseUrlPatch).toHaveBeenCalledWith({ baseUrl: 'http://localhost:41303' });
    expect(authManager.getConsoleUrl('/login')).toBe('http://localhost:41303/_console/login');
  });

  it('CONTROL: no base URL at all is still corrected to the bound port', async () => {
    const { authManager, baseUrlPatch } = await bootAgainstPort({}, 3002);

    expect(baseUrlPatch).toHaveBeenCalledWith({ baseUrl: 'http://localhost:3002' });
    expect(authManager.getConsoleUrl('/login')).toBe('http://localhost:3002/_console/login');
  });
});

/**
 * The port correction above, on a REAL boot: a real kernel, the real
 * `HonoServerPlugin` on `port: 0`, and the real `AuthPlugin`.
 *
 * The transport opens its socket on `kernel:listening`, which fires after every
 * `kernel:ready` handler. Read on `kernel:ready`, `getPort()` answers the port
 * that was REQUESTED (`0` here), never the one that was bound, so an
 * unconfigured auth origin stayed `http://localhost:0` (or the
 * `http://localhost:3000` default) while the server listened elsewhere. The
 * mock-server cases above cannot see that: their `getPort()` answers the bound
 * port from the start.
 */
describe('AuthPlugin corrects an unconfigured base URL to the port the transport bound (real boot)', () => {
  const SECRET = 'test-secret-at-least-32-chars-long';
  let kernel: ObjectKernel | undefined;

  afterEach(async () => {
    try {
      await kernel?.shutdown();
    } catch {
      /* a refused boot leaves the kernel stopped */
    }
    kernel = undefined;
  });

  /** Publishes an in-memory SQLite driver the way a datasource plugin does. */
  function sqliteDriverPlugin(): Plugin {
    return {
      name: 'test.driver.sqlite',
      type: 'standard',
      version: '1.0.0',
      async init(ctx: PluginContext) {
        ctx.registerService(
          'driver.default',
          new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
        );
      },
    };
  }

  /**
   * Builds the better-auth instance from a `kernel:ready` hook registered after
   * the auth plugin's own, as the development admin seed's sign-up does on
   * `os dev`: the instance then exists before the server listens.
   */
  function buildsAuthOnReady(): Plugin {
    return {
      name: 'test.builds-auth-on-ready',
      type: 'standard',
      version: '1.0.0',
      dependencies: ['com.objectstack.auth'],
      async init() {},
      async start(ctx: PluginContext) {
        ctx.hook('kernel:ready', async () => {
          await ctx.getService<AuthManager>('auth').getAuthInstance();
        });
      },
    };
  }

  async function bootOnPortZero(
    options: AuthPluginOptions,
    opts: { authBeforeServer?: boolean; buildAuthOnReady?: boolean } = {},
  ) {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    const server = new HonoServerPlugin({ port: 0 });
    const auth = new AuthPlugin({ secret: SECRET, ...options });
    if (opts.authBeforeServer) {
      await kernel.use(auth);
      await kernel.use(server);
    } else {
      await kernel.use(server);
      await kernel.use(auth);
    }
    if (opts.buildAuthOnReady) await kernel.use(buildsAuthOnReady());
    await kernel.bootstrap();

    const boundPort = kernel.getService<{ getPort(): number }>('http-server').getPort();
    // The window is real: the kernel assigned a port, so `0` was never it.
    expect(boundPort).toBeGreaterThan(0);
    return { boundPort, authManager: kernel.getService<AuthManager>('auth') };
  }

  it('no base URL at all: the auth origin ends on the bound port', async () => {
    const { boundPort, authManager } = await bootOnPortZero({});

    expect(authManager.getConsoleUrl('/login')).toBe(`http://localhost:${boundPort}/_console/login`);
  }, 30_000);

  it('the `os dev -p 0` shape (host-defaulted http://localhost:0), auth used before the server: the bound port', async () => {
    const { boundPort, authManager } = await bootOnPortZero(
      { baseUrl: 'http://localhost:0', baseUrlDefaulted: true },
      { authBeforeServer: true },
    );

    expect(authManager.getConsoleUrl('/login')).toBe(`http://localhost:${boundPort}/_console/login`);
  }, 30_000);

  it('a better-auth instance built on kernel:ready (the dev admin seed) is rebuilt on the bound origin', async () => {
    const { boundPort, authManager } = await bootOnPortZero(
      { baseUrl: 'http://localhost:0', baseUrlDefaulted: true },
      { buildAuthOnReady: true },
    );

    const instance = (await authManager.getAuthInstance()) as unknown as { options: { baseURL?: string } };
    expect(instance.options.baseURL).toBe(`http://localhost:${boundPort}`);
    expect(authManager.getConsoleUrl('/login')).toBe(`http://localhost:${boundPort}/_console/login`);
  }, 30_000);

  it('CONTROL: a configured http://localhost is kept as written on the same boot', async () => {
    const { authManager } = await bootOnPortZero({ baseUrl: 'http://localhost' }, { buildAuthOnReady: true });

    const instance = (await authManager.getAuthInstance()) as unknown as { options: { baseURL?: string } };
    expect(instance.options.baseURL).toBe('http://localhost');
    expect(authManager.getConsoleUrl('/login')).toBe('http://localhost/_console/login');
  }, 30_000);
});
