// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A dev stack that mounts AuthPlugin does not boot without SecurityPlugin.
//
// Once AuthPlugin has mounted, callers can authenticate; the plugin that
// enforces what they may read and write is then required, not optional. A
// SecurityPlugin that cannot be imported, constructed or initialized refuses
// `DevPlugin.init()` with an error naming the plugin and its own words. The
// optional path survives only where auth is not mounted (the data API is
// refused there anyway), which the control case pins.
//
// `@objectstack/plugin-auth` and `@objectstack/plugin-security` are replaced
// by classes whose behaviour each case picks; every other optional dependency
// is genuinely absent, as in `dev-plugin.test.ts` (#3060).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DevPlugin } from './dev-plugin';

const security = vi.hoisted(() => ({
  mode: 'healthy' as 'healthy' | 'construct-throws' | 'absent' | 'init-throws' | 'start-throws',
  inits: 0,
  constructed: 0,
}));

vi.mock('@objectstack/plugin-auth', () => ({
  AuthPlugin: class {
    name = 'com.objectstack.auth';
    constructor(_options: unknown) {}
    async init() {}
    async start() {}
  },
}));
vi.mock('@objectstack/plugin-security', () => ({
  SecurityPlugin: class {
    name = 'com.objectstack.security';
    constructor() {
      security.constructed += 1;
      if (security.mode === 'construct-throws') {
        throw Object.assign(new Error('SECURITY_BASELINE_REFUSED: the baseline names an agent ceiling set'), {
          code: 'SECURITY_BASELINE_REFUSED',
        });
      }
      // The resolver's own shape for an install that is not there: the catch
      // sees it exactly as it sees a failed `import()`.
      if (security.mode === 'absent') {
        throw Object.assign(new Error("Cannot find package '@objectstack/plugin-security'"), {
          code: 'ERR_MODULE_NOT_FOUND',
        });
      }
    }
    async init() {
      security.inits += 1;
      if (security.mode === 'init-throws') throw new Error('SECURITY_INIT_FAILED: permission catalog unreadable');
    }
    async start() {
      if (security.mode === 'start-throws') throw new Error('SECURITY_START_FAILED: enforcement hooks could not be bound');
    }
  },
}));
vi.mock('@objectstack/objectql', () => { throw Object.assign(new Error("Cannot find package '@objectstack/objectql'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/runtime', () => { throw Object.assign(new Error("Cannot find package '@objectstack/runtime'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/driver-memory', () => { throw Object.assign(new Error("Cannot find package '@objectstack/driver-memory'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/service-i18n', () => { throw Object.assign(new Error("Cannot find package '@objectstack/service-i18n'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/service-storage', () => { throw Object.assign(new Error("Cannot find package '@objectstack/service-storage'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/service-realtime', () => { throw Object.assign(new Error("Cannot find package '@objectstack/service-realtime'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/plugin-sharing', () => { throw Object.assign(new Error("Cannot find package '@objectstack/plugin-sharing'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/plugin-hono-server', () => { throw Object.assign(new Error("Cannot find package '@objectstack/plugin-hono-server'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/rest', () => { throw Object.assign(new Error("Cannot find package '@objectstack/rest'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/setup', () => { throw Object.assign(new Error("Cannot find package '@objectstack/setup'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/account', () => { throw Object.assign(new Error("Cannot find package '@objectstack/account'"), { code: 'ERR_MODULE_NOT_FOUND' }); });
vi.mock('@objectstack/workbench', () => { throw Object.assign(new Error("Cannot find package '@objectstack/workbench'"), { code: 'ERR_MODULE_NOT_FOUND' }); });

function mockCtx(): any {
  const services = new Map<string, unknown>();
  return {
    logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
    getService: vi.fn().mockImplementation((name: string) => {
      if (services.has(name)) return services.get(name);
      throw new Error('not found');
    }),
    getServices: vi.fn().mockReturnValue(new Map()),
    registerService: vi.fn().mockImplementation((name: string, svc: unknown) => services.set(name, svc)),
    hook: vi.fn(),
    trigger: vi.fn(),
    getKernel: vi.fn(),
  };
}

const REFUSAL = 'SecurityPlugin (@objectstack/plugin-security)';

const infoLines = (ctx: any): string[] => ctx.logger.info.mock.calls.map((c: unknown[]) => String(c[0]));

describe('DevPlugin — with AuthPlugin mounted, SecurityPlugin is required', () => {
  beforeEach(() => {
    security.mode = 'healthy';
    security.inits = 0;
    security.constructed = 0;
  });

  // `start()` writes the seed-admin toggle into the environment; keep it local.
  const OLD_SEED_ADMIN = process.env.OS_SEED_ADMIN;
  afterEach(() => {
    if (OLD_SEED_ADMIN === undefined) delete process.env.OS_SEED_ADMIN;
    else process.env.OS_SEED_ADMIN = OLD_SEED_ADMIN;
  });

  it('refuses init when SecurityPlugin refuses to be constructed, naming the plugin and its error', async () => {
    security.mode = 'construct-throws';
    const init = new DevPlugin({ seedAdminUser: false }).init(mockCtx());
    await expect(init).rejects.toThrow(REFUSAL);
    await expect(init).rejects.toThrow('could not be imported or constructed');
    await expect(init).rejects.toThrow('code: SECURITY_BASELINE_REFUSED');
    await expect(init).rejects.toThrow('the baseline names an agent ceiling set');
  });

  it('refuses init when SecurityPlugin is not installed — absent is a broken install once auth mounts', async () => {
    security.mode = 'absent';
    const init = new DevPlugin({ seedAdminUser: false }).init(mockCtx());
    await expect(init).rejects.toThrow(REFUSAL);
    await expect(init).rejects.toThrow("Cannot find package '@objectstack/plugin-security'");
  });

  it('refuses init when SecurityPlugin fails to initialize, instead of logging and booting on', async () => {
    security.mode = 'init-throws';
    const ctx = mockCtx();
    const init = new DevPlugin({ seedAdminUser: false }).init(ctx);
    await expect(init).rejects.toThrow(`${REFUSAL} failed to initialize`);
    await expect(init).rejects.toThrow('SECURITY_INIT_FAILED');
    expect(ctx.logger.error).not.toHaveBeenCalledWith(expect.stringContaining('Failed to init child plugin com.objectstack.security'));
  });

  it('refuses start when SecurityPlugin fails to start, instead of logging and booting on', async () => {
    security.mode = 'start-throws';
    const ctx = mockCtx();
    const plugin = new DevPlugin({ seedAdminUser: false });
    await plugin.init(ctx);
    const start = plugin.start(ctx);
    await expect(start).rejects.toThrow(`${REFUSAL} failed to start`);
    await expect(start).rejects.toThrow('SECURITY_START_FAILED');
    expect(ctx.logger.error).not.toHaveBeenCalledWith(expect.stringContaining('Failed to start child plugin com.objectstack.security'));
  });

  it('control: a healthy SecurityPlugin boots, constructed and initialized', async () => {
    const ctx = mockCtx();
    await expect(new DevPlugin({ seedAdminUser: false }).init(ctx)).resolves.toBeUndefined();
    expect(infoLines(ctx).some((l) => l.includes('✔ Security plugin enabled'))).toBe(true);
    expect(security.inits).toBe(1);
  });

  it('control: with auth not mounted, a SecurityPlugin failure keeps the optional path', async () => {
    security.mode = 'construct-throws';
    const ctx = mockCtx();
    await expect(
      new DevPlugin({ seedAdminUser: false, services: { auth: false } }).init(ctx),
    ).resolves.toBeUndefined();
    const errors: string[] = ctx.logger.error.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(errors.some((l) => l.includes('@objectstack/plugin-security IS installed but failed'))).toBe(true);
  });

  it('control: with auth not mounted, a SecurityPlugin start failure stays best-effort', async () => {
    security.mode = 'start-throws';
    const ctx = mockCtx();
    const plugin = new DevPlugin({ seedAdminUser: false, services: { auth: false } });
    await plugin.init(ctx);
    await expect(plugin.start(ctx)).resolves.toBeUndefined();
    expect(ctx.logger.error).toHaveBeenCalledWith(expect.stringContaining('Failed to start child plugin com.objectstack.security'));
  });

  it('control: services.security false with auth mounted composes no security plugin and boots unchanged', async () => {
    security.mode = 'construct-throws';
    const ctx = mockCtx();
    const plugin = new DevPlugin({ seedAdminUser: false, services: { security: false } });
    await expect(plugin.init(ctx)).resolves.toBeUndefined();
    await expect(plugin.start(ctx)).resolves.toBeUndefined();
    expect(security.constructed).toBe(0);
    expect(infoLines(ctx).some((l) => l.includes('✔ Auth plugin enabled'))).toBe(true);
  });
});
