// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which installation a plugin object came from: the id `os plugin install`
 * recorded, the one `os plugin disable | uninstall` take. It need not be the id
 * the plugin's own bundle declares, and nothing on the plugin says it, so the
 * boot-time loader notes it here and a refusal that sends the operator to one
 * of those commands reads it back. A plugin the host composed itself has none.
 */
const INSTALLED_IDS = new WeakMap<object, string>();

export function noteInstalledPluginId(plugin: object, id: string): void {
    INSTALLED_IDS.set(plugin, id);
}

export function installedPluginIdOf(plugin: object): string | undefined {
    return INSTALLED_IDS.get(plugin);
}
