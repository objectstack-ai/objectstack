// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a one-shot command takes of the plugins `os plugin install` installed,
 * once `loadHostInstalledPlugins` (`./installed-plugins-boot.ts`) has verified
 * and imported them: `os serve`'s name rule for them, without a kernel to ask.
 * An installed plugin never replaces one the boot already holds under its name.
 */

import type { InstalledPluginRefusal, InstalledPluginsLoad } from '@objectstack/runtime';

/** A thrown value's message, or words for one that cannot be printed. */
function thrownMessage(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return 'a value that cannot be printed';
  }
}

/**
 * The installed plugins that keep their name beside `held`, and every refusal:
 * the loader's own, one whose name is taken by `held` (described by `holder`)
 * or by an installed plugin read before it (`plugin_name_taken`), and one whose
 * name cannot be read (`kernel_refused`).
 */
export function installedPluginsBeside(
  installed: InstalledPluginsLoad,
  held: readonly unknown[],
  holder: string,
): { loaded: object[]; refused: InstalledPluginRefusal[] } {
  const taken = new Map<string, string>();
  for (const plugin of held) {
    try {
      const name = (plugin as { name?: unknown } | null)?.name;
      if (typeof name === 'string') taken.set(name, holder);
    } catch {
      // a name that cannot be read takes none
    }
  }
  const refused: InstalledPluginRefusal[] = [...installed.refused];
  const loaded: object[] = [];
  for (const { record, plugin, declaredServices } of installed.loaded) {
    const refusal = (error: InstalledPluginRefusal['error'], message: string): void => {
      refused.push(declaredServices === undefined
        ? { id: record.id, version: record.version, error, message }
        : { id: record.id, version: record.version, error, message, declaredServices });
    };
    let name: string;
    try {
      name = String((plugin as { name?: unknown }).name ?? record.id);
    } catch (error) {
      refusal('kernel_refused', `its plugin name cannot be read: ${thrownMessage(error)}`);
      continue;
    }
    const holding = taken.get(name);
    if (holding !== undefined) {
      refusal('plugin_name_taken', `its plugin name '${name}' is ${holding}, and an installed plugin does not replace one.`);
      continue;
    }
    taken.set(name, 'an installed plugin read before it');
    loaded.push(plugin as object);
  }
  return { loaded, refused };
}

/** One refused installed plugin, as an operator reads it. */
export function describeRefusedInstalledPlugin({ id, version, error, message }: InstalledPluginRefusal): string {
  const who = id === '*' || id === '?' ? 'The plugins `os plugin install` installed could not be read' : `Installed plugin ${id}@${version} was refused`;
  return `${who} (${error}): ${message}`;
}
