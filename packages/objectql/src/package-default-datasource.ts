// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a package's `defaultDatasource` means while nothing serves it.
 *
 *  - **Its connect failed, the host's policy refused it, or it is switched off
 *    in Setup** (the connection layer marks all three): the package's
 *    objects are refused, as an object bound by name or by a mapping rule is.
 *    The default database would take their rows, and the app shows none of them
 *    once its own database is back.
 *  - **Its connect is under way**: refused too (`connecting-datasources.ts`).
 *  - **No datasource has the name, or nothing connects the one that has it**:
 *    the default database keeps the objects, as it always has, because a refusal
 *    would stop apps that run on it today. It is said once
 *    ({@link UnservedPackageDefaults}).
 *
 * The platform's own packages all name `cloud`, a datasource of one kind of
 * host. Where its connect failed, the policy refused it or it is switched off they stay on the
 * default database: refusing them would take sign-in and Setup away, and with
 * them the page that repairs the datasource. While its connect is under way, an
 * edit that replaces it included, they are refused like any other. `index.ts` re-exports nothing from this module.
 */

import { isDatasourceConnecting } from './connecting-datasources.js';
import { staysForItsRecords } from './package-datasource-placement.js';

/** Is this one of the platform's own packages? An author's package with this scope is refused at install and publish. */
function isPlatformManifest(manifest: unknown): boolean {
  return (manifest as { scope?: unknown } | null | undefined)?.scope === 'system';
}

/**
 * Does `datasource`, the default of the package of `manifest` and without a
 * driver, still route the package's objects, so that `getDriver` refuses them?
 */
export function packageDefaultRefuses(
  engine: { listUnavailableDatasources(): Array<{ name: string }> },
  datasource: string,
  manifest: unknown,
): boolean {
  return isDatasourceConnecting(engine, datasource)
    || (!isPlatformManifest(manifest) && engine.listUnavailableDatasources().some(({ name }) => name === datasource));
}

/** What {@link UnservedPackageDefaults} reads of the engine. */
export interface PackageDefaultEngine {
  readonly registry: {
    getAllPackages(): Array<{ manifest?: unknown }>;
    getAllObjects(): Array<{ name: string }>;
    getObjectOwner(name: string): { packageId?: string } | undefined;
  };
  resolveEffectiveDatasource(object: string): string | undefined;
  getDefaultDriverName(): string | undefined;
  listDatasourceDefs(): Array<{ name: string }>;
}

/** How many object names one line spells out before it counts the rest. */
const OBJECTS_NAMED = 5;

/** Says, once per package and name, that a package's default datasource serves nothing. */
export class UnservedPackageDefaults {
  private readonly said = new Set<string>();

  /**
   * `isDatasource`: does the metadata service hold a datasource of this name?
   * Asked once every package of the boot is registered and every connect has
   * begun, and again after a reload.
   */
  async announce(
    engine: PackageDefaultEngine,
    isDatasource: (name: string) => Promise<boolean>,
    warn: (message: string) => void,
  ): Promise<void> {
    if (engine.getDefaultDriverName() === undefined) return;
    const declared = new Set(engine.listDatasourceDefs().map((def) => def.name));
    for (const { manifest } of engine.registry.getAllPackages()) {
      const { id, defaultDatasource: name } = (manifest ?? {}) as { id?: string; defaultDatasource?: unknown };
      if (!id || typeof name !== 'string' || name === '' || name === 'default' || isPlatformManifest(manifest)) continue;
      const key = `${id}\u0000${name}`;
      if (this.said.has(key)) continue;
      // The engine says where each object goes; one placed by name or by a rule is not this package default's.
      const kept = engine.registry.getAllObjects()
        .map((object) => object.name)
        .filter((object) => engine.registry.getObjectOwner(object)?.packageId === id
          && engine.resolveEffectiveDatasource(object) === undefined);
      if (kept.length === 0 || staysForItsRecords(engine.registry, id)) continue;
      this.said.add(key);
      const exists = declared.has(name) || await isDatasource(name);
      const rest = kept.length - OBJECTS_NAMED;
      warn(
        `Package '${id}' names '${name}' as its default datasource, and ` +
          (exists ? 'nothing connects that datasource' : 'no datasource has that name') +
          `. Its objects are kept in the default database: ${kept.slice(0, OBJECTS_NAMED).join(', ')}` +
          `${rest > 0 ? `, and ${rest} more` : ''}. ` +
          (exists
            ? `Set \`autoConnect: true\` on '${name}', or`
            : `Correct \`defaultDatasource\` in the package's manifest or create '${name}', or`) +
          ' leave `defaultDatasource` out to keep them where they are. Once the package has a database of its own, ' +
          'the records written to the default database until then are not moved to it.',
      );
    }
  }
}
