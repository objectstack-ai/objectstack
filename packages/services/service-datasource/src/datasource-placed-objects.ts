// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which objects a datasource holds, for the guard of its removal.
 *
 * An object names its datasource itself, or a `datasourceMapping` rule or the
 * `defaultDatasource` of its package places it there. All three lose their rows
 * to another database, or to an error, when the datasource goes.
 *
 * ⛔ The engine says WHERE an object goes (`resolveEffectiveDatasource`); this
 * module holds no copy of its routing order. It only asks why, to leave out one
 * case: a log object of the platform, which moves to the datasource named
 * `telemetry` while that one serves. Nobody placed it there, so nobody could
 * take it away before a delete.
 */

/** What this module reads of the engine. Every member may be absent on a host-built one. */
export interface PlacementEngineLike {
  registry?: {
    getAllObjects?(): unknown[];
    getObjectOwner?(object: string): { packageId?: string } | undefined;
    getPackage?(id: string): { manifest?: { defaultDatasource?: unknown; scope?: unknown } } | undefined;
  };
  resolveEffectiveDatasource?(object: string): string | undefined;
  resolveMappedDatasource?(object: string): string | null;
}

/** The manifest of the package that owns `object`, as far as placement reads it. */
export function owningManifestOf(
  engine: PlacementEngineLike | undefined,
  object: string,
): { defaultDatasource?: unknown; scope?: unknown } | undefined {
  const owner = engine?.registry?.getObjectOwner?.(object)?.packageId;
  return owner === undefined ? undefined : engine?.registry?.getPackage?.(owner)?.manifest;
}

/** An object a datasource holds, with the package whose `defaultDatasource` alone puts it there. */
export interface PlacedObject {
  name: string;
  defaultOf?: string;
}

/** The objects that are on `datasource` because they, a rule or their package say so. */
export function objectsPlacedOn(engine: PlacementEngineLike | undefined, datasource: string): PlacedObject[] {
  const objects = (engine?.registry?.getAllObjects?.() ?? []) as Array<{ name?: unknown; datasource?: unknown }>;
  return objects.flatMap((object) => {
    const { name } = object;
    if (typeof name !== 'string' || engine?.resolveEffectiveDatasource?.(name) !== datasource) return [];
    if (object.datasource === datasource || engine.resolveMappedDatasource?.(name) === datasource) return [{ name }];
    return owningManifestOf(engine, name)?.defaultDatasource === datasource
      ? [{ name, defaultOf: engine.registry?.getObjectOwner?.(name)?.packageId }]
      : [];
  });
}
