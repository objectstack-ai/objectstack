// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] A real server that carries an extension of the sign-in library's
 * tables, and people who sign up on it: a real kernel, the real auth plugin, a
 * real SQLite file. Used by `extension-sign-up-refusal.dogfood.test.ts` (what
 * the extension does to a sign-up when nothing stops it) and
 * `extension-sign-up-boot.dogfood.test.ts` (what the boot does about it).
 */

import { afterAll, beforeAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, resetCloudManagedForTesting } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import * as identity from '@objectstack/platform-objects/identity';
import { AuthPlugin, type AuthManager } from '@objectstack/plugin-auth';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';

export const APP = 'com.acme.people';
export const AUTH_PLUGIN_ID = 'com.objectstack.plugin-auth';
export const SYSTEM = { context: { isSystem: true } } as const;
const BASE = 'http://localhost:3000';
const PASSWORD = 'S3cure!Passw0rd-42788';
const ENV = [
  'OS_CLOUD_MANAGED', 'OS_AUTH_SSO_ONLY', 'OS_PLATFORM_OWNER_EMAIL', 'OS_TENANCY_POSTURE',
  'OS_MULTI_ORG_ENABLED', 'OS_SEED_ADMIN', 'OS_SCIM_ENABLED', 'OS_SSO_ENABLED',
];

export interface Extension {
  extend: string;
  fields?: Record<string, unknown>;
  [key: string]: unknown;
}

export const identityObject = (name: string): any =>
  Object.values(identity).find((o: any) => o?.name === name && o?.managedBy);

let dir = '';
let files = 0;

/** A database file of its own; hand it to two boots for a restart. */
export const databaseFile = (): string => join(dir, `${files++}.db`);

/** Install the environment and the scratch folder for one test file. */
export function useSignUpServers(): void {
  const saved: Record<string, string | undefined> = {};
  beforeAll(() => {
    for (const key of ENV) { saved[key] = process.env[key]; delete process.env[key]; }
    process.env.OS_PLATFORM_OWNER_EMAIL = 'owner@example.com';
    resetCloudManagedForTesting();
    dir = mkdtempSync(join(tmpdir(), 'os-extension-sign-up-'));
  });
  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
}

export interface ServerOptions {
  file?: string;
  /** Each package's extensions, registered as a package at boot. */
  packages?: Record<string, readonly Extension[]>;
  /** The `hooks` each package declares. */
  hooks?: readonly unknown[];
  /**
   * Serve the extensions as their packages wrote them: the server without the
   * boot's judge. They are registered again, and their columns and indexes
   * created, once the boot is done.
   */
  asWritten?: boolean;
  /** Runs in the app's `start()`, where an app registers hooks in code. */
  onStart?: (ql: ObjectQL) => void;
  /** Registers these packages at `kernel:ready`, as the marketplace ledger does. */
  late?: Record<string, readonly Extension[]>;
}

export interface SignUpServer {
  ql: ObjectQL;
  driver: SqlDriver;
  /** What the boot logged, by level. */
  errors: string[];
  warnings: string[];
  /** A route of the sign-in library, from the client address `from`. */
  auth(path: string, body: unknown, headers?: Record<string, string>, from?: string): Promise<Response>;
  /** A route the platform mounts itself, such as `admin/import-users`. */
  route(path: string, body: unknown, headers?: Record<string, string>): Promise<Response>;
  signUp(who: string): Promise<number>;
  signIn(who: string, from?: string): Promise<Response>;
  /** Registers these packages on the running server, as an install or a reload does. */
  install(packages: Record<string, readonly Extension[]>): Promise<void>;
  stop(): Promise<void>;
}

export async function startServer(options: ServerOptions = {}): Promise<SignUpServer> {
  const driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: options.file ?? databaseFile() }, useNullAsDefault: true,
  });
  // The auth plugin mounts its own routes on the HTTP server's raw app. Nothing listens here: `route` calls the handler.
  type Handler = (c: { req: { raw: Request; path: string }; json(body: unknown, status?: number): Response }) => Promise<Response>;
  const posts = new Map<string, Handler>();
  const mount = (): void => {};
  const rawApp = { get: mount, all: mount, use: mount, post: (path: string, handler: Handler) => { posts.set(path, handler); } };
  const httpServer = { get: mount, post: mount, put: mount, patch: mount, delete: mount, use: mount, getRawApp: () => rawApp };
  const errors: string[] = [];
  const warnings: string[] = [];
  const register = (ctx: { getService(name: string): any }, packages: Record<string, readonly Extension[]> = {}): void => {
    for (const [id, objectExtensions] of Object.entries(packages)) {
      ctx.getService('manifest').register({
        id, namespace: id.split('.').at(-1), version: '1.0.0', type: 'plugin', name: id, objectExtensions, hooks: options.hooks,
      });
    }
  };
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use({
    name: 'test.host', type: 'standard', version: '1.0.0',
    async init(ctx: any) {
      ctx.logger.error = (message: string) => { errors.push(message); };
      ctx.logger.warn = (message: string) => { warnings.push(message); };
      ctx.registerService('driver.default', driver);
      ctx.registerService('http-server', httpServer);
    },
  } as never);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AuthPlugin({
    secret: 'test-secret-at-least-32-chars-long-42788', baseUrl: BASE, plugins: { admin: true, organization: true },
  } as never));
  await kernel.use(new SecurityPlugin());
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.use({
    name: 'test.people', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: any) { register(ctx, options.packages); },
    async start(ctx: any) {
      options.onStart?.(ctx.getService('objectql'));
      ctx.hook('kernel:ready', async () => {
        if (!options.late) return;
        register(ctx, options.late);
        await ctx.getService('objectql').syncSchemas();
      });
    },
  } as never);
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const manager = kernel.getService<AuthManager>('auth');
  if (options.asWritten) {
    for (const [id, extensions] of Object.entries(options.packages ?? {})) {
      for (const { extend, ...body } of extensions) {
        ql.registry.registerObject({ ...body, name: extend } as never, id, undefined, 'extend');
        await ql.syncObjectSchema(extend);
      }
    }
  }
  const request = (path: string, body: unknown, headers: Record<string, string> = {}): Request =>
    new Request(`${BASE}/api/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, ...headers },
      body: JSON.stringify(body),
    });
  const auth: SignUpServer['auth'] = (path, body, headers, from) =>
    manager.handleRequest(request(path, body, headers), from === undefined ? undefined : { remoteAddress: from });
  return {
    ql, driver, errors, warnings, auth,
    async route(path, body, headers) {
      const raw = request(path, body, headers);
      const { pathname } = new URL(raw.url);
      return posts.get(pathname)!({ req: { raw, path: pathname }, json: (answer, status) => Response.json(answer, { status }) });
    },
    async signUp(who) {
      const email = `${who}@example.com`;
      // Past the first account, only an invited person may sign up.
      const invitationId = `inv_${who}`;
      await ql.insert('sys_invitation', {
        id: invitationId, email, status: 'pending', organization_id: 'org_invites', role: 'member', inviter_id: 'usr_invites',
        expires_at: new Date(Date.now() + 3_600_000),
      }, SYSTEM);
      return (await auth('sign-up/email', { email, password: PASSWORD, name: who, invitationId })).status;
    },
    signIn: (who, from) => auth('sign-in/email', { email: `${who}@example.com`, password: PASSWORD }, {}, from),
    async install(packages) {
      register(kernel, packages);
      await ql.syncSchemas();
    },
    async stop() {
      await kernel.shutdown();
      await driver.getKnex().destroy();
    },
  };
}

export const cel = (source: string) => ({ dialect: 'cel', source });
export const user = (field: Record<string, unknown>, rest: Partial<Extension> = {}): Extension[] =>
  [{ extend: 'sys_user', fields: { acme_code: { type: 'text', label: 'Code', ...field } }, ...rest }];
export const index = (fields: string[], unique = 'global') => ({ indexes: [{ name: 'acme_ix', fields, unique }] });
