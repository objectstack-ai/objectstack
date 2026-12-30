// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The plugin itself, started as the kernel starts it over a server a test already has: every
 * hook, guard and pass is the one the server binds.
 *
 * `.testkit.ts`, not `.test.ts`: it holds no assertions and is not collected as a suite.
 * Only tests import it, so it is never bundled into `dist`.
 */

import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { SysSharingRuleBackfill } from '../objects/index.js';
import { RULE_REBIND_TRIGGER_PACKAGE } from '../rule-hooks.js';
import { SharingServicePlugin } from '../sharing-plugin.js';
import type { Server } from './rule-pass.testkit.js';

export interface PluginStartOptions {
  /** What runs between `kernel:ready` and `kernel:bootstrapped`, given what fires an event meanwhile. */
  readonly seeds?: (trigger: (event: string) => Promise<void>) => Promise<unknown>;
  /** Run the plugin's `init` too, which makes the queue service; what it registers is left to the test. */
  readonly init?: boolean;
  /** The services the kernel answers besides the engine. */
  readonly services?: Readonly<Record<string, unknown>>;
}

/** The table of the declared rules' versions, which every deployment has. */
export async function keepRuleVersions(server: Pick<Server, 'ql'>): Promise<void> {
  server.ql.registerObject(SysSharingRuleBackfill as never);
  await server.ql.syncObjectSchema(SysSharingRuleBackfill.name);
}

export async function startPlugin(server: Pick<Server, 'ql'>, { seeds = async () => {}, init = false, services = {} }: PluginStartOptions = {}) {
  await keepRuleVersions(server);
  // The server's own, which would bind the hooks of its own rule service again after a write of a rule.
  server.ql.unregisterHooksByPackage(RULE_REBIND_TRIGGER_PACKAGE);
  const kernel = new ObjectKernel({ skipSystemValidation: true, gracefulShutdown: false } as never);
  const hooks: Record<string, Array<(payload?: unknown) => Promise<void> | void>> = {};
  const said: Array<{ level: 'warn' | 'error'; message: string }> = [];
  const says = (level: 'warn' | 'error') => (message: unknown) => { said.push({ level, message: String(message) }); };
  const plugin = new SharingServicePlugin({ registerShareLinkRoutes: false });
  const trigger = async (event: string): Promise<void> => {
    for (const handler of hooks[event] ?? []) await handler();
  };
  const context = {
    logger: { debug: () => {}, info: () => {}, warn: says('warn'), error: says('error') },
    hook: (event: string, handler: () => Promise<void> | void) => { (hooks[event] ??= []).push(handler); },
    getService: <T>(name: string): T => {
      if (name === 'objectql') return server.ql as unknown as T;
      if (name === 'manifest') return { register: () => {} } as T;
      return name in services ? services[name] as T : kernel.getService<T>(name);
    },
    registerService: () => {},
    getKernel: () => kernel,
  } as unknown as PluginContext;
  if (init) await plugin.init(context);
  await plugin.start(context);
  await trigger('kernel:ready');
  await seeds(trigger);
  await trigger('kernel:bootstrapped');
  return {
    plugin,
    trigger,
    said: (level?: 'warn' | 'error') => said.filter((line) => !level || line.level === level).map(({ message }) => message),
    /** The passes of the declared rules, which run after the start. */
    listening: async () => {
      await trigger('kernel:listening');
      await plugin.declaredRuleBackfillSettled();
    },
  };
}

export type StartedPlugin = Awaited<ReturnType<typeof startPlugin>>;
