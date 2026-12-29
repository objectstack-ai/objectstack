// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46713] The object definitions a caller states to `ObjectQL.judgeFilter`
 * (`EngineFilterJudgementOptions.objects`), completed as registration would
 * complete them.
 *
 * A caller states what an object will be once a write that has not landed yet
 * lands, with the fields every extension will add to it
 * (`SchemaRegistry.resolveObjectWithLayers` answers those). The admission doors
 * read a field map, and the one execution will read has been through
 * registration, so what registration writes into it is written here too, by the
 * same two functions `SchemaRegistry.registerObject` calls: the self-reference
 * of a `tree` field and the injected system columns. Without them `owner_id`,
 * `created_at` or `organization_id` in a row rule would read as an undeclared
 * field.
 */

import { materializeTreeSelfReferences, type ServiceObject } from '@objectstack/spec/data';
import { applySystemFields, type SchemaRegistry } from './registry.js';

/**
 * A by-name reader of `definitions`, each completed on first use, or
 * `undefined` when none is stated. A name stated twice answers the later one,
 * as a second registration of it would.
 */
export function statedDefinitionLookup(
  definitions: readonly ServiceObject[] | undefined,
  registry: SchemaRegistry,
): ((name: string) => ServiceObject | undefined) | undefined {
  if (definitions === undefined || definitions.length === 0) return undefined;
  const stated = new Map<string, ServiceObject>();
  for (const definition of definitions) {
    const name: unknown = (definition as { name?: unknown } | null | undefined)?.name;
    if (typeof name === 'string' && name !== '') stated.set(name, definition);
  }
  const completed = new Map<string, ServiceObject>();
  return (name) => {
    const known = completed.get(name);
    if (known !== undefined) return known;
    const definition = stated.get(name);
    if (definition === undefined) return undefined;
    const registered = asRegistered(definition, registry);
    completed.set(name, registered);
    return registered;
  };
}

/** `definition` with what `registerObject` writes into a base layer's field map. */
function asRegistered(definition: ServiceObject, registry: SchemaRegistry): ServiceObject {
  const fields = materializeTreeSelfReferences(definition.name, definition.fields);
  return applySystemFields(fields === definition.fields ? definition : { ...definition, fields }, {
    // Decides only whether the organization column is indexed, never whether it
    // exists, and the judge reads no index.
    multiTenant: false,
    // The one deployment input that decides a column: an object this deployment
    // declares platform-global gets no `organization_id`.
    platformGlobalObjects: registry['deploymentPlatformGlobalObjects'],
  });
}
