// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PluginContext } from '@objectstack/core';
import type { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import type { DatasourceConnectionService } from '../datasource-connection-service.js';

/** Settles when every connect `start()` left under way has its verdict. */
export async function outsideConnected(plugin: DatasourceAdminServicePlugin): Promise<void> {
  const { connection } = plugin as unknown as { connection: DatasourceConnectionService };
  const { pending } = (connection as unknown as { background: { pending: Map<string, unknown> } }).background;
  await Promise.all([...pending.keys()].map((name) => connection.pendingConnect(name)));
}

/** `start()`, and then what it does not wait for: for a case about the pools a boot restores. */
export async function startAndConnect(plugin: DatasourceAdminServicePlugin, ctx: PluginContext): Promise<void> {
  await plugin.start(ctx);
  await outsideConnected(plugin);
}
