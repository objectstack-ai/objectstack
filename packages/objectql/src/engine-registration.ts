// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29986 codemod] The
 * "Package, app, plugin, driver and datasource registration" section of
 * `ObjectQL`: the bodies of `registerApp`, `registerPackageBody`,
 * `registerMetadataCollections`, `registerDriver`,
 * `supplyFileColumnsMovedResolver`, `unregisterDriver`,
 * `registerDatasourceDef`, `applyExternalDriverFloor`, `listDatasourceDefs`,
 * `markDatasourceUnavailable`, `clearDatasourceUnavailable`,
 * `getDefaultDriverName`, `listUnavailableDatasources`, `assertWriteAllowed`
 * moved out of `engine.ts` whole (split by #30012 and #30716).
 * `isExternalWriteForbidden` (#30370) was written here, beside the gate whose
 * verdict it answers.
 *
 * A MOVE, not a redesign. {@link RegistrationFacet} is a stateless facet of `ObjectQL`
 * (ruling 6624345766): each static method of it is the body of the `ObjectQL`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `ObjectQL`.
 *
 * The bodies reach the class through {@link RegistrationHost}: exactly the
 * `ObjectQL` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `registrationHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a
 * subclass override or an instance spy is still the one reached; fields and
 * accessors go as GETTERS, read when the body reads them, as they were on the
 * class, and a field a body assigns goes with a SETTER that assigns it on the
 * engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { ServiceObject } from '@objectstack/spec/data';
import type { InstalledPackageSource } from '@objectstack/spec/kernel';
import type { IDataDriver } from '@objectstack/core';
import type { DatasourceUnavailableInfo, DatasourceUnavailableKind } from './driver-connect-errors.js';
import { ExternalWriteForbiddenError, pluralToSingular } from '@objectstack/spec/shared';
import type { ArtifactInstallScope } from './registry.js';
import { StorageFacet } from './registry-storage.js';
import { ASSEMBLED_VIEW_ITEMS_KEY, AssembledViewArtifactSchema, isAggregatedViewContainer } from '@objectstack/spec';
import { createExternalDriverFloor, isExternalDriverFloor, needsExternalDriverFloor, unwrapExternalDriverFloor } from './external-driver-floor.js';
import {
  METADATA_ARRAY_KEYS, assembledViewItemRefusal, noteRegistrationStamp, packageBodyCollectionRefusal,
  packageBodyObjectAndAppOwnerStampRefusal, packageBodySeedDataRefusal, packageBodySettingsRefusal, registerAppNotingStamp,
  registersManifestAsApp, resolveMetadataItemName, stampObjectPackage, stampPackage,
} from './engine-top-level.js';
import type { DatasourceDef } from './engine-top-level.js';
import { expandPackagedViewContainer, packageBodyDeclaresObject } from '@objectstack/metadata/view-container';
import { warnSameObjectViewContainers } from './view-container-same-object.js';
import { unboundViewContainer } from './view-container-unbound.js';
import { reportInvalidNavContributions } from './nav-contribution-spec-report.js';
import type { ObjectQL } from './engine.js';

/**
 * The `ObjectQL` members the bodies of {@link RegistrationFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface RegistrationHost {
  readonly _registry: ObjectQL['_registry'];
  applyExternalDriverFloor: ObjectQL['applyExternalDriverFloor'];
  convertPackageBodyForward: ObjectQL['convertPackageBodyForward'];
  readonly datasourceDefs: ObjectQL['datasourceDefs'];
  defaultDriver: ObjectQL['defaultDriver'];
  readonly drivers: ObjectQL['drivers'];
  haveFileColumnsMoved: ObjectQL['haveFileColumnsMoved'];
  invalidateSummaryIndex: ObjectQL['invalidateSummaryIndex'];
  readonly logger: ObjectQL['logger'];
  readonly manifests: ObjectQL['manifests'];
  registerDatasourceDef: ObjectQL['registerDatasourceDef'];
  registerMetadataCollections: ObjectQL['registerMetadataCollections'];
  registerPackageBody: ObjectQL['registerPackageBody'];
  registerPlugin: ObjectQL['registerPlugin'];
  resolveNavObjectNames: ObjectQL['resolveNavObjectNames'];
  supplyFileColumnsMovedResolver: ObjectQL['supplyFileColumnsMovedResolver'];
  supplyTenantKeyCertifiedResolver: ObjectQL['supplyTenantKeyCertifiedResolver'];
  readonly unavailableDatasources: ObjectQL['unavailableDatasources'];
}

/**
 * [#35228 ruling A, runtime arm A1] The one error line a package body owes when
 * it carries two or more `objectExtensions` entries for one target: one line
 * per (package, target), naming the target, the package and every entry's
 * index. The registry keeps one extension of a target per package (the extend
 * splice replaces the package's previous contribution, which a reload relies
 * on), so only the last entry's fields register. The ruling keeps that outcome
 * for a body built before authoring refused it — the line reports the loss and
 * the fix, and the body is neither refused nor merged.
 *
 * Quiet when every entry for the target is EQUAL BY VALUE: then the last one
 * registers exactly what each of the others declared, so nothing is lost and
 * there is nothing to merge. That is the shape authoring accepts on purpose —
 * one built sub-stack passed to a composition twice carries one entry object
 * twice, and a build's serialisation turns the two references into two equal
 * entries, so identity cannot tell them apart here and value is compared.
 */
function logSameTargetObjectExtensions(
  logger: ObjectQL['logger'],
  packageId: string,
  extensions: readonly unknown[],
): void {
  const indicesByTarget = new Map<string, number[]>();
  for (const [i, ext] of extensions.entries()) {
    const target = ext !== null && typeof ext === 'object' ? (ext as { extend?: unknown }).extend : undefined;
    if (typeof target !== 'string' || !target) continue;
    indicesByTarget.set(target, [...(indicesByTarget.get(target) ?? []), i]);
  }
  for (const [target, indices] of indicesByTarget) {
    if (indices.length < 2) continue;
    const first = extensions[indices[0]!];
    if (indices.every((i) => equalByValue(extensions[i], first))) continue;
    const positions = indices.map((i) => `objectExtensions[${i}]`);
    const named = `${positions.slice(0, -1).join(', ')} and ${positions[positions.length - 1]}`;
    logger.error(
      `Package '${packageId}' declares ${indices.length} objectExtensions entries for object '${target}' ` +
        `(${named}): one extension of an object registers per package, so only the last entry's fields ` +
        `(${positions[positions.length - 1]}) are served and the fields of the others are missing, while the ` +
        `package keeps loading. Merge them into a single objectExtensions entry for '${target}' and rebuild the package.`,
      undefined,
      { package: packageId, target, entries: indices },
    );
  }
}

/**
 * The partial object definition an `objectExtensions` entry registers as an
 * `extend` contribution to its target, and the priority it registers at — the
 * ONE reading of an entry, taken by a package body's entries
 * ({@link RegistrationFacet.registerApp} step 2b) and by a multi-package
 * stack's RESIDUAL entries (`ObjectQLPlugin`, ADR-0130 D4) alike.
 *
 * ⛔ Never a second literal at either caller: a key added here reaches both, so
 * a residual extension registers exactly what the same entry registers from a
 * package body (pinned by `manifest-service-residual-object-extension.test.ts`,
 * which compares the object both registrations serve).
 */
export function objectExtensionContribution(ext: any): {
  definition: {
    name: string; fields: unknown; fieldPatches: unknown; label: unknown; pluralLabel: unknown;
    description: unknown; validations: unknown; indexes: unknown; place: unknown;
    fieldGroups: unknown; relatedLists: unknown; actionLayout: unknown; sharingModel: unknown;
    owningCompany: unknown; basedOn?: unknown;
  };
  priority: number;
} {
  return {
    definition: {
      name: ext.extend, // Use the target FQN as name
      fields: ext.fields,
      // [ADR-0146 D10, second rule] The per-field display patches,
      // the slot as `ObjectExtensionSchema.fieldPatches` declares
      // it — applied by the registry's `mergeObjectDefinitions`,
      // whose fold every object read shares.
      fieldPatches: ext.fieldPatches,
      label: ext.label,
      pluralLabel: ext.pluralLabel,
      description: ext.description,
      validations: ext.validations,
      indexes: ext.indexes,
      // [#35901] Where its own fields, groups and child lists go —
      // applied by the registry fold after every contributor's
      // fields are merged (`applyExtensionPlacements`).
      place: ext.place,
      // [ADR-0117] Its lookups for the list a new record's company is read
      // from, applied by the same fold (`foldInheritFrom`).
      owningCompany: ext.owningCompany,
      // [ADR-0146 D10] The whole arrangement the paired `.custom`
      // package declares — applied by the registry fold, last
      // (`applyCustomArrangement`), which skips any other
      // package's and names it.
      fieldGroups: ext.fieldGroups,
      relatedLists: ext.relatedLists,
      // [objectstack#36366] …and the arrangement of its actions, the
      // same rule's third key, applied there arm by arm.
      actionLayout: ext.actionLayout,
      // [ADR-0168 D3.1] …and the object's default visibility as the
      // customer sets it, applied by the same fold, by role
      // (`applyCustomSharingModel`): only the object's pair's value is
      // served, never as a scalar of the priority merge.
      sharingModel: ext.sharingModel,
      // [ADR-0168 D3, #42587] The app's version the extension was written
      // on (`ObjectExtensionSchema.basedOn`), kept on the contribution so
      // `getObjectExtensionsOf` returns it to the access upgrade notice, its
      // one consumer. The registry fold copies its keys by name, so it never
      // reaches the served object.
      basedOn: ext.basedOn,
    },
    priority: ext.priority ?? 200,
  };
}

/** Structural equality of two JSON-shaped values: same primitives, same arrays in order, same keys with equal values. */
export function equalByValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((value, i) => equalByValue(value, other[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left).filter((key) => left[key] !== undefined);
  const otherKeys = Object.keys(right).filter((key) => right[key] !== undefined);
  return keys.length === otherKeys.length && keys.every((key) => equalByValue(left[key], right[key]));
}

/** The bodies of the "Package, app, plugin, driver and datasource registration" section of `ObjectQL`: a stateless facet, called by the class's stubs. */
export class RegistrationFacet {
  /** The body of `ObjectQL#registerApp`; the method's docblock there is its contract. */
  static registerApp(this: Pick<RegistrationHost, '_registry' | 'applyExternalDriverFloor' | 'convertPackageBodyForward' | 'datasourceDefs' | 'invalidateSummaryIndex' | 'logger' | 'manifests' | 'registerDatasourceDef' | 'registerPackageBody'>, registeredBody: any, scope?: ArtifactInstallScope, source: Exclude<InstalledPackageSource, 'authored'> = 'code'): void {
      // The CONVERTED body, for everything below — the package record, the
      // live manifest, every item it registers (see {@link convertPackageBodyForward}).
      // [#23972] Refused before anything registers — see the docblock: an
      // untyped caller handing this door `'authored'` (or any other value)
      // would record a row whose origin contradicts the read-only verdict
      // this door's `manifests` entry produces.
      if (source !== 'code' && source !== 'marketplace') {
          throw new TypeError(
              `[ObjectQL] registerApp: source must be 'code' or 'marketplace'; received ${JSON.stringify(source)}. `
              + `An authored package is installed through the protocol's installPackage, not registered here.`,
          );
      }
      const manifest = this.convertPackageBodyForward(registeredBody);
      const id = manifest.id || manifest.name;
      const namespace = manifest.namespace as string | undefined;
      // Stamped beside `id` on every item below ({@link stampPackage}), so an
      // item served from this path tells an upgrade's new item from its old one.
      const version = manifest.version as string | undefined;
      // [#28697] The owner-stamp refusal for the objects and apps below, which
      // file through verbs of their own (steps 2-4), asked before anything of
      // this body registers. See {@link packageBodyObjectAndAppOwnerStampRefusal}.
      {
          const refusal = packageBodyObjectAndAppOwnerStampRefusal(manifest, id, {
              apps: true,
              selfAsApp: registersManifestAsApp(manifest),
          });
          if (refusal) throw refusal;
          // …and each nested plugin's objects and plugin-as-app (step 7, which
          // registers them under this package after everything above), so a
          // nested plugin's stamp is refused before this body registers too.
          // `registerPlugin` asks the same of the plugin it is handed.
          if (Array.isArray(manifest.plugins)) {
              for (const plugin of manifest.plugins) {
                  if (!plugin || typeof plugin !== 'object') continue;
                  const nested = packageBodyObjectAndAppOwnerStampRefusal(plugin, id, {
                      apps: false,
                      selfAsApp: Boolean(plugin.name && plugin.navigation),
                  });
                  if (nested) throw nested;
              }
          }
          // [#28697] …and every refusal the collection seam (steps 5 and 7)
          // and the seed step (step 6) can judge from the body alone, so a
          // body refused there leaves nothing of itself behind either, and a
          // refused re-register of an installed id leaves that install as it
          // was. See {@link packageBodyCollectionRefusal}.
          const collections = packageBodyCollectionRefusal(manifest, id, 'manifest');
          if (collections) throw collections;
          const seed = packageBodySeedDataRefusal(manifest, id);
          if (seed) throw seed;
          const settings = packageBodySettingsRefusal(manifest, id);
          if (settings) throw settings;
          if (Array.isArray(manifest.plugins)) {
              for (const plugin of manifest.plugins) {
                  if (!plugin || typeof plugin !== 'object') continue;
                  const nested = packageBodyCollectionRefusal(plugin, id, 'nested plugin');
                  if (nested) throw nested;
              }
          }
      }
      this.invalidateSummaryIndex(); // new objects may add/change summary fields
      // [#31564] Inside a run another caller opened — the `manifest` service
      // registers every package of one artifact in one run — a refusal of a
      // LATER package puts this one back too. Its writes outside the registry
      // are recorded for that run below, before each first write; the summary
      // index, dropped above, is dropped again once the registry is put back.
      // Outside such a run nothing is recorded (see
      // {@link SchemaRegistry.recordRestoreOnRefusal}).
      this._registry.recordRestoreOnRefusal('summaryIndex', () => () => this.invalidateSummaryIndex());
      this.logger.debug('Registering package manifest', { id, namespace });

      // [#28697] What remains can only be refused part-way, by the registry's
      // own verbs (an object another package owns, a field with no `type`, a
      // picklist value already added, …). Refused, the registry puts back
      // exactly the entries this registration wrote: a first install leaves no
      // package record, object, app, item or namespace of itself, and a
      // re-register of an installed id (an upgrade) leaves the installed
      // version serving whole. Whatever sat there before — a tenant's object
      // or overlay this package layers over (ADR-0029 D9 §6.1), another
      // package's extension of its objects — reads as it did. Never through
      // uninstall, which refuses an extended object and drops a tenant's
      // overlay with its owner (D9.7). See {@link SchemaRegistry.restoringOnRefusal}.
      //
      // [ADR-0150 D3, #31700; epic seat ruling R2-A, 6812862622] Once the boot
      // has sealed the picklist vocabulary, a body registered here on its own —
      // not inside an arrival the `manifest` service or a reload already judged
      // as a whole — meets the registry's one picklist re-judge first, before
      // anything of it registers ({@link SchemaRegistry.admitPicklistArrival}).
      //
      // [ADR-0144 D2 and D6, amended] A body registered on its own is a whole
      // run: once the cold boot has sealed the registry, the run ends by asking
      // the record-currency follow door of every object layer it registered —
      // its `objects`, its `objectExtensions` (step 2b, after them) and its
      // nested plugins' objects (step 7) — and a refusal puts the body back
      // like any other. Inside a run another caller opened (an artifact, a
      // reload) this run is part of that one and the question waits for its
      // end. ⛔ Never asked per body there: a later member or the residual can
      // still complete the pair.
      //
      // [#33050] A re-registration of an installed id REPLACES what the body
      // ships: once the body has registered, the items its previous body
      // registered and this one does not — and the bare-name and security
      // catalog claims it no longer declares — are withdrawn inside the same
      // run, so a refusal puts them back. See {@link SchemaRegistry.replacingPackageBody}.
      this._registry.admitPicklistArrival([manifest], () =>
          this._registry.restoringOnRefusal(() => this._registry.replacingPackageBody(id, manifest,
              () => this.registerPackageBody(manifest, id, namespace, version, source, scope))));

      // [#28697] Written only once nothing above threw, so a refused body
      // leaves none of them. Nothing above reads any of them.

      // Store manifest for defaultDatasource lookup
      if (id) {
        this._registry.recordRestoreOnRefusal(`manifest\u0000${id}`, () => {
          const had = this.manifests.has(id);
          const held = this.manifests.get(id);
          return () => {
            if (had) this.manifests.set(id, held);
            else this.manifests.delete(id);
          };
        });
        this.manifests.set(id, manifest);
      }

      // Index datasource definitions (ADR-0015) so the write gate can read
      // schemaMode + external.allowWrites. Manifests may carry `datasources`
      // as an array or a name-keyed map.
      if (manifest.datasources) {
        const dsList = Array.isArray(manifest.datasources)
          ? manifest.datasources
          : Object.entries(manifest.datasources).map(([name, def]) => ({ name, ...(def as any) }));
        for (const ds of dsList) {
          if (!ds?.name) continue;
          const name: string = ds.name;
          // Put back with the definition: the driver floor it decides
          // (`applyExternalDriverFloor`, which `registerDatasourceDef` runs).
          this._registry.recordRestoreOnRefusal(`datasourceDef\u0000${name}`, () => {
            const held = this.datasourceDefs.get(name);
            return () => {
              if (held) this.datasourceDefs.set(name, held);
              else this.datasourceDefs.delete(name);
              this.applyExternalDriverFloor(name);
            };
          });
          this.registerDatasourceDef(ds);
        }
      }

      // Register navigation contributions (ADR-0029 D7) — nav items this
      // package injects into apps owned by other packages (e.g. a capability
      // plugin adding its menu into the `setup` app). Merged into the target
      // app's navigation on read by group id + priority, so registration order
      // does not matter.
      // [#30581] A body with an id REPLACES its package's contributions, so a
      // re-registration of the same body (an artifact reload re-registers every
      // package of the artifact) folds each entry once, not once more per
      // registration; a body that now declares none clears an earlier one's.
      const navigationContributions: any[] = Array.isArray((manifest as any).navigationContributions)
          ? (manifest as any).navigationContributions
          : [];
      if (id) {
          this._registry.setPackageNavContributions(id, navigationContributions);
      } else {
          for (const contribution of navigationContributions) {
              this._registry.registerAppNavContribution(contribution, id);
          }
      }
      reportInvalidNavContributions(navigationContributions, id);
      if (navigationContributions.length > 0) {
          this.logger.debug('Registered navigation contributions', {
              from: id,
              count: navigationContributions.length,
          });
      }

      // Register contributed kinds (owned by no package, so written last).
      if (manifest.contributes?.kinds) {
          this.logger.debug('Registering kinds from manifest', { id, kindCount: manifest.contributes.kinds.length });
          for (const kind of manifest.contributes.kinds) {
            this._registry.registerKind(kind);
            // [commit 10485009a] Name the kind by its declared `id`. `contributes.kinds`
            // items are `{ id, description? }` (`manifest.zod.ts`; `globs` was
            // retired unread, #11169) and
            // `registerKind` keys the item on `id` (`registerItem('kind', kind, 'id')`),
            // so `id` is BOTH the only identifying field the schema declares and the
            // exact key the item is stored under — a reader of this line can look the
            // item straight back up. The previous `kind.name || kind.type` reached for
            // two fields NEITHER shape declares, so every conforming manifest logged
            // `kind: undefined`. Do not re-add those as a fallback: reading undeclared
            // aliases here is the consumer-side tolerance Prime Directive #12 rejects.
            this.logger.debug('Registered Kind', { kind: kind.id, from: id });
          }
      }

      // [#40387, ruling 7520215027 (A)] Announced last, once the body's run has
      // ended without a refusal: state derived from which packages hold a name
      // is brought current at the install, on every install door at once. See
      // `StorageFacet.announcePackageInstalled` (`SchemaRegistry#onPackageInstalled`).
      if (id) StorageFacet.announcePackageInstalled.call(this._registry, id);
  }

  /**
   * [#28697] The part of {@link registerApp} a registry verb can refuse
   * part-way: the package record, its objects, extensions, apps, collections,
   * seed data and nested plugins, in that order. Every body-only refusal was
   * judged before this runs; what is written after it is in `registerApp`.
   */
  static registerPackageBody(this: Pick<RegistrationHost, '_registry' | 'logger' | 'registerMetadataCollections' | 'registerPlugin' | 'resolveNavObjectNames'>, manifest: any, id: string, namespace: string | undefined, version: string | undefined, source: Exclude<InstalledPackageSource, 'authored'>, scope: ArtifactInstallScope | undefined): void {
      // 1. Register the Package (manifest + lifecycle state).
      // [ADR-0130 D1/D3] `scope` is the artifact's own package list, passed by
      // the load path that read the artifact. It is what lets the install gate
      // tell a CO-OWNER (another package from this same artifact) from a
      // stranger — the question D1 corrected the gate to ask. Absent for every
      // single-package caller, where the gate behaves exactly as before (D7).
      this._registry.installPackage(manifest, source, undefined, scope);
      this.logger.debug('Installed Package', { id: manifest.id, name: manifest.name, namespace });

      // 2. Register owned objects
      if (manifest.objects) {
          if (Array.isArray(manifest.objects)) {
             this.logger.debug('Registering objects from manifest (Array)', { id, objectCount: manifest.objects.length });
             for (const objDef of manifest.objects) {
                const fqn = this._registry.registerObject(stampObjectPackage(objDef, id, version), id, namespace, 'own');
                this.logger.debug('Registered Object', { fqn, from: id });
             }
          } else {
             this.logger.debug('Registering objects from manifest (Map)', { id, objectCount: Object.keys(manifest.objects).length });
             // `manifest` is `any` (a raw authored manifest), so the map branch
             // widens its values to `unknown`. State the contract once, on the
             // entries, rather than casting the argument at the call: the map
             // values ARE authored `ServiceObject`s — the INPUT shape, which is
             // what `registerObject` takes since ADR-0122 phase 2 (commit 53068c130).
             for (const [name, objDef] of Object.entries(manifest.objects) as [string, ServiceObject][]) {
                // Ensure name in definition matches key
                objDef.name = name;
                const fqn = this._registry.registerObject(stampObjectPackage(objDef, id, version), id, namespace, 'own');
                this.logger.debug('Registered Object', { fqn, from: id });
             }
          }
      }

      // 2b. Register object extensions (fields added to objects owned by other packages)
      if (Array.isArray(manifest.objectExtensions) && manifest.objectExtensions.length > 0) {
          this.logger.debug('Registering object extensions', { id, count: manifest.objectExtensions.length });
          // [#35228 ruling A, runtime arm A1] One extension of a target per
          // package: each entry below REPLACES the package's earlier
          // contribution to its target (the registry's extend splice, which a
          // reload depends on), so a body carrying two entries for one target
          // registers only the last one's fields. Authoring refuses two
          // DIFFERENT entries for one target in one package now (`stack.zod.ts`,
          // the #22934 identity check at every door); a body built before that
          // still loads, as the ruling keeps it, and says what it lost — at
          // `error`, because the boot looks healthy while the earlier entries'
          // fields are absent. Once per (package, target), and not for entries
          // equal by value (one sub-stack composed twice, which authoring
          // accepts): those lose nothing. Neither refused nor merged: the
          // outcome is unchanged.
          logSameTargetObjectExtensions(this.logger, id, manifest.objectExtensions);
          for (const ext of manifest.objectExtensions) {
              // The partial object definition for the extension — the one
              // reading of an entry, shared with the residual's
              // ({@link objectExtensionContribution}).
              const { definition: extDef, priority } = objectExtensionContribution(ext);
              // Register as extension (namespace is undefined since we're targeting by FQN)
              this._registry.registerObject(stampPackage(extDef as any, id, version), id, undefined, 'extend', priority);
              this.logger.debug('Registered Object Extension', { target: extDef.name, priority, from: id });
          }
      }

      // 3. Register apps (UI navigation definitions) as their own metadata type
      //    Resolve short objectName references in navigation to FQN so the
      //    Console UI can match them against the object registry.
      if (Array.isArray(manifest.apps) && manifest.apps.length > 0) {
          this.logger.debug('Registering apps from manifest', { id, count: manifest.apps.length });
          for (const app of manifest.apps) {
              const appName = app.name || app.id;
              if (appName) {
                  const resolved = namespace ? this.resolveNavObjectNames(app, namespace) : app;
                  registerAppNotingStamp(this._registry, resolved, id, version);
                  this.logger.debug('Registered App', { app: appName, from: id });
              }
          }
      }

      // 4. If manifest itself looks like an App (has navigation), also register as app
      //    This handles the case where the manifest IS the app definition (legacy/simple packages)
      if (registersManifestAsApp(manifest)) {
          const resolved = namespace ? this.resolveNavObjectNames(manifest, namespace) : manifest;
          registerAppNotingStamp(this._registry, resolved, id, version);
          this.logger.debug('Registered manifest-as-app', { app: manifest.name, from: id });
      }

      // (Navigation contributions, ADR-0029 D7, register in `registerApp`
      // once this body has registered whole.)

      // 5. Register all other metadata types generically — the SAME seam the
      //    nested-plugin path uses (`registerMetadataCollections`), so the two
      //    entry points cannot answer differently for one collection (#7163).
      this.registerMetadataCollections(manifest, id, 'manifest', version);

      // 6. Register seed data as metadata (keyed by target object name)
      const seedData = (manifest as any).data;
      if (Array.isArray(seedData) && seedData.length > 0) {
          this.logger.debug('Registering seed data datasets', { id, count: seedData.length });
          for (const dataset of seedData) {
              if (dataset.object) {
                  // [#28534] The collection loop's owner-stamp refusal for the
                  // one collection filed outside it was judged before anything
                  // registered ({@link packageBodySeedDataRefusal}).
                  const stampBefore = (dataset as { _packageId?: unknown })._packageId;
                  this._registry.registerItem('data', stampPackage(dataset, id, version), 'object' as any, id);
                  noteRegistrationStamp(dataset, stampBefore);
              }
          }
      }

      // (Contributed kinds register in `registerApp` once this body has
      // registered whole: they belong to no package, so no restore of a
      // refused body could take them back.)

      // 7. Recursively register nested plugins
      if (Array.isArray(manifest.plugins) && manifest.plugins.length > 0) {
          this.logger.debug('Processing nested plugins', { id, count: manifest.plugins.length });
          for (const plugin of manifest.plugins) {
              if (plugin && typeof plugin === 'object') {
                  const pluginName = plugin.name || plugin.id || 'unnamed-plugin';
                  this.logger.debug('Registering nested plugin', { pluginName, parentId: id });
                  this.registerPlugin(plugin, id, namespace, version, manifest);
              }
          }
      }
  }

  /**
   * Register one source's stack collections into the registry — the SINGLE
   * body both registration seams run.
   *
   * ## Why this is one method and not two loops (#7163)
   *
   * It used to be two, and #7049 only got halfway: that card hoisted the
   * ENUMERATION (`METADATA_ARRAY_KEYS`) out of the two seams after they had
   * drifted four collections apart, and measured the loop bodies against each
   * other on the way past — recording that they still differed in a per-key
   * `debug` line, the manifest seam's aggregated-view expansion, and its
   * warn-on-nameless-item. Sharing the list made "which collections does a
   * seam see?" unanswerable-differently; it left "what does a seam DO with a
   * collection both see?" still answered in two places.
   *
   * `views` is where that cost was measurable. "Object has-many View"
   * (ADR-0017 §2, §3.2) makes the loader **dual-read**: an aggregated
   * `defineView` container is registered under the bare `<object>` key for
   * back-compatible reads AND expanded into independent `ViewItem`s under
   * `<object>.<viewKey>`. Only the expanded items carry `viewKind`, and
   * `getViewsByObject()` (`metadata-manager.ts`) filters on exactly that — so
   * a container that is registered but never expanded is invisible to it, and
   * to `GET /meta/view?object=` and the view switcher above it. The manifest
   * seam expanded; the nested-plugin seam did not, so one container registered
   * `['account', 'account.all_accounts', 'account.form']` through the manifest
   * and `['account']` through a nested plugin. No refusal, no diagnostic: a
   * package shipping its views through `manifest.plugins[]` simply had no
   * views, as far as every reader of the expanded layer was concerned.
   *
   * Both differences had the same structure — a loop body copied, then
   * improved on one side only — so the body is shared rather than reconciled,
   * for the reason #7049 gave for the list: a divergence that cannot be
   * written down cannot be re-introduced by the next hand patch. What legally
   * varies between the seams is passed in: which object is read, which package
   * id is stamped (both resolve to the SAME owning package — a nested plugin
   * contributes under its parent's ownership), and the label the `debug` line
   * names the source with.
   *
   * @param source   The manifest or nested-plugin config to read collections from.
   * @param ownerId  The owning package id — stamped as ADR-0010 provenance.
   * @param sourceLabel Human-readable source name for the `debug` line.
   * @param packageBody The whole package body, when `source` is a nested plugin of it.
   */
  static registerMetadataCollections(this: Pick<RegistrationHost, '_registry' | 'logger'>, source: any, ownerId: string, sourceLabel: string, ownerVersion?: string, packageBody: unknown = source) {
      // `ownerVersion` is the owning package's version, stamped like `ownerId`.
      // The package's own object is one its whole body declares, read from the
      // body and not from what has registered so far: the answer is the same in
      // whatever order the packages, or the plugins of one, load.
      const ownsObject = (object: string): boolean => packageBodyDeclaresObject(packageBody, object);
      for (const key of METADATA_ARRAY_KEYS) {
          const items = (source as any)?.[key];
          if (!Array.isArray(items) || items.length === 0) continue;
          this.logger.debug(`Registering ${key} from ${sourceLabel}`, { id: ownerId, count: items.length });
          // A `picklistExtensions` entry is not an item: it has no name, only
          // the list it adds to, and the registry merges it there — additive
          // only, a repeated value refused loudly (`registerPicklistExtension`).
          if (key === 'picklistExtensions') {
              for (const extension of items) this._registry.registerPicklistExtension(extension, ownerId);
              continue;
          }
          // Two containers of one object: the later one takes the earlier one's
          // slots below. Said once per object; the registration is unchanged.
          if (key === 'views') warnSameObjectViewContainers(this.logger, ownerId, items.entries(), ownsObject);
          for (const [index, item] of items.entries()) {
              const itemName = resolveMetadataItemName(key, item);
              if (!itemName) {
                  // A view container that binds to no object loses every view
                  // it holds: say which one and what to write.
                  const unbound = key === 'views' ? unboundViewContainer(item) : undefined;
                  this.logger.warn(
                      unbound
                          ? `Skipping view container ${key}[${index}]: ${unbound.message}. ${unbound.hint}`
                          : `Skipping ${pluralToSingular(key)} without a derivable name`,
                      { id: ownerId, path: `${key}[${index}]` },
                  );
                  continue;
              }
              // [#28697] Every refusal this seam used to raise here — the
              // divergent view container, the permission set's owner, an
              // item's own `_packageId`, a `views:` entry that is not a
              // container — is judged from the body alone, so it is asked
              // before anything of the package registers, with the reasons it
              // exists: {@link packageBodyCollectionRefusal}. Both callers ask
              // it first (`registerApp`, for the body and each nested plugin).
              const toRegister = item.name === itemName ? item : { ...item, name: itemName };
              const stampBefore = (toRegister as { _packageId?: unknown })._packageId;
              this._registry.registerItem(pluralToSingular(key), stampPackage(toRegister, ownerId, ownerVersion), 'name' as any, ownerId);
              noteRegistrationStamp(toRegister, stampBefore);
              // "Object has-many View" (ADR-0017): a `defineView` document
              // aggregates an object's views. Register the container under the
              // bare <object> key (above, back-compat) AND expand it into
              // independent ViewItems registered under <object>.<key>, so
              // `getViewsByObject()` / `GET /meta/view?object=` surface the
              // per-view `package` layer the switcher + Studio consume.
              if (key === 'views' && isAggregatedViewContainer(toRegister)) {
                  for (const vi of expandPackagedViewContainer(itemName, toRegister, ownsObject(itemName))) {
                      for (const w of vi._diagnostics?.warnings ?? []) {
                          this.logger.warn(`View expansion warning for '${vi.name}': ${w.message}`, { from: ownerId });
                      }
                      this._registry.registerItem('view', stampPackage(vi, ownerId, ownerVersion), 'name' as any, ownerId);
                  }
              }
          }
      }

      // [#5320] The `viewItems:` channel — the declared entry for the
      // NON-container view artifacts a runtime-ASSEMBLED manifest carries
      // (tenant-authored standalone ViewItems, flattened overlays, expanded
      // items a travelling container cannot re-derive). Written by the manifest
      // assemblers (`partitionAssembledViewArtifacts` — package export, the
      // artifact factories); refused at the authoring door (`defineStack` types
      // the key `never`), so only machine-assembled manifests legitimately
      // reach here carrying it. Strictly schema'd: each entry is judged by
      // `AssembledViewArtifactSchema` and the PARSED body is what registers, so
      // an undeclared bag neither passes nor rides through — declared =
      // enforced, in both directions.
      const assembledItems = (source as any)?.[ASSEMBLED_VIEW_ITEMS_KEY];
      if (Array.isArray(assembledItems) && assembledItems.length > 0) {
          this.logger.debug(`Registering ${ASSEMBLED_VIEW_ITEMS_KEY} from ${sourceLabel}`, { id: ownerId, count: assembledItems.length });
          for (const item of assembledItems) {
              // [#28697] The entry's parse refusal and its owner stamp were
              // judged before anything registered ({@link packageBodyCollectionRefusal});
              // the parse is repeated for the body it registers.
              const parsed = AssembledViewArtifactSchema.safeParse(item);
              if (!parsed.success) throw assembledViewItemRefusal(item, parsed.error, sourceLabel, ownerId);
              const body = parsed.data as Record<string, unknown>;
              const itemName = resolveMetadataItemName('views', body);
              if (!itemName) {
                  this.logger.warn('Skipping viewItems entry without a derivable name', { id: ownerId });
                  continue;
              }
              // No {@link noteRegistrationStamp} follows the `registerItem` below, on
              // purpose: what it stamps is `parsed.data`, the parse's own new
              // object, never the caller's entry, so this site leaves no in-place
              // stamp on anything a later registration could be handed
              // (`collection-item-owner-stamp.test.ts` pins the caller's entry
              // unstamped).
              const toRegister = body.name === itemName ? body : { ...body, name: itemName };
              this._registry.registerItem('view', stampPackage(toRegister, ownerId, ownerVersion), 'name' as any, ownerId);
          }
      }
  }

  /** The body of `ObjectQL#registerDriver`; the method's docblock there is its contract. */
  static registerDriver(this: Pick<RegistrationHost, 'applyExternalDriverFloor' | 'defaultDriver' | 'drivers' | 'logger' | 'supplyFileColumnsMovedResolver' | 'supplyTenantKeyCertifiedResolver'>, driver: IDataDriver, isDefault: boolean = false): void {
    const existing = this.drivers.get(driver.name);
    if (existing) {
      // [#27277] The entry may be the floored instance of this very driver.
      if (unwrapExternalDriverFloor(existing) !== unwrapExternalDriverFloor(driver)) {
        this.logger.warn(
          'Driver name collision — KEEPING the already-registered driver and DISCARDING the one just supplied. ' +
            'Two different driver instances claim one name, so whatever configuration the discarded instance carried ' +
            '(connection string, pool, capabilities) is NOT in force, while queries routed to this name keep working ' +
            'against the one that was kept. Fix the caller: give the second datasource a name of its own.',
          {
            driverName: driver.name,
            keptVersion: existing.version,
            discardedVersion: driver.version,
          },
        );
      } else if (isDefault && this.defaultDriver !== driver.name) {
        this.logger.warn(
          'Driver re-registered as DEFAULT but another driver already holds that role — the request is IGNORED and ' +
            'the existing default stands. Unregister the current default first if the switch was intended.',
          { driverName: driver.name, currentDefault: this.defaultDriver },
        );
      } else {
        // The by-design round trip documented above — expected on every boot,
        // so it must not reach the boot-diagnostics warning list.
        this.logger.debug('Driver already registered — re-registering the same instance is a no-op', {
          driverName: driver.name,
        });
      }
      return;
    }

    this.drivers.set(driver.name, driver);
    this.supplyFileColumnsMovedResolver(driver);
    this.supplyTenantKeyCertifiedResolver(driver);
    this.applyExternalDriverFloor(driver.name);
    this.logger.info('Registered driver', {
      driverName: driver.name,
      version: driver.version
    });

    if (isDefault || this.drivers.size === 1) {
      this.defaultDriver = driver.name;
      this.logger.info('Set default driver', { driverName: driver.name });
    }
  }

  /**
   * Hand a freshly-registered driver the ADR-0104 media arm — the kernel→driver
   * supply seam (#15989, sequencing step 2 of ADR-0104's 2026-09-05 addendum).
   *
   * ## Why here, and why a closure rather than a value
   *
   * `registerDriver` is the one funnel every driver this engine will ever
   * route to passes through, and it is early: the resolver is installed before
   * `init()` connects and long before schema sync calls `initObjects`, which
   * is where a SQL driver asks the closure exactly once and freezes the
   * answer. A VALUE could not be supplied here at all — the fact lives in a
   * `sys_migration` row this very driver has not connected to yet — so what is
   * handed over is the question, not the answer.
   *
   * ## Duck-typed, and silent when the driver has no such seam
   *
   * A driver with no media arm (memory, mongodb, a third-party one) exposes no
   * `setFileColumnsMovedResolver` and is left alone. That is not a degradation
   * to report: a driver that never asks the question keeps whatever encoding
   * it always had.
   *
   * ## ⛔ A host declaration WINS — this only ever fills an empty slot
   *
   * If the host passed `fileColumnsMoved` to the driver's own config, the
   * driver refuses this resolver and says so on its own terms. The asymmetry
   * is deliberate and the safety argument runs one way only: a host that
   * declared `true` while the ledger says otherwise is a host that knows
   * something about its own storage that the ledger does not yet record, and
   * the engine silently overruling it to `false` would have the driver write
   * JSON into columns that have already been retyped. The reverse — the engine
   * overruling a declared `false` to `true` — writes bare ids into a JSON
   * column, which is the failure direction the whole mechanism exists to
   * prevent. Neither is acceptable, so the more specific authority wins and
   * the engine never contradicts an explicit composition.
   */
  static supplyFileColumnsMovedResolver(this: Pick<RegistrationHost, 'haveFileColumnsMoved' | 'logger'>, driver: IDataDriver): void {
    const sink = driver as unknown as {
      setFileColumnsMovedResolver?: (resolve: () => Promise<boolean>) => void;
    };
    if (typeof sink.setFileColumnsMovedResolver !== 'function') return;
    try {
      sink.setFileColumnsMovedResolver(() => this.haveFileColumnsMoved());
    } catch (e: any) {
      // Installing the question must never break a driver registration. A
      // driver that did not take the resolver keeps its own default, which is
      // the JSON arm — the same place every other way of not knowing lands.
      this.logger.debug('Driver declined the ADR-0104 media-arm resolver', {
        driverName: driver.name,
        error: e?.message ?? String(e),
      });
    }
  }

  /** The body of `ObjectQL#unregisterDriver`; the method's docblock there is its contract. */
  static unregisterDriver(this: Pick<RegistrationHost, 'datasourceDefs' | 'defaultDriver' | 'drivers' | 'logger'>, name: string): boolean {
    const removed = this.drivers.delete(name);
    // Cleared regardless of `removed`: a datasource that never connected has a
    // def and no driver, so keying this off the driver entry would strand
    // exactly the rows a failed datasource leaves behind.
    this.datasourceDefs.delete(name);
    if (this.defaultDriver === name) {
      this.defaultDriver = null;
      this.logger.info(
        'Evicted the DEFAULT driver — this engine has no default until one is registered',
        { driverName: name },
      );
    }
    if (removed) this.logger.info('Unregistered driver', { driverName: name });
    return removed;
  }

  /** The body of `ObjectQL#registerDatasourceDef`; the method's docblock there is its contract. */
  static registerDatasourceDef(this: Pick<RegistrationHost, 'applyExternalDriverFloor' | 'datasourceDefs'>, def: DatasourceDef): void {
    if (!def?.name) return;
    // [#27277] A def that names no driver keeps the id stored before it: a
    // caller registering only the write-gate facts after a connect must not
    // take the floor back off, so an absent key never reads as "not a plugin
    // driver". It is a keep, not a source: `unregisterDriver` drops the stored
    // def, so a connect that follows an eviction has nothing to keep — the
    // datasource-connection service names `driver` on every registration
    // ([#27666], `EngineDatasourceDef.driver`).
    const driver = def.driver ?? this.datasourceDefs.get(def.name)?.driver;
    this.datasourceDefs.set(def.name, { driver, schemaMode: def.schemaMode, external: def.external });
    this.applyExternalDriverFloor(def.name);
  }

  /**
   * [#27277] Put the registered driver of datasource `name` behind the engine's
   * correctness floor when its definition calls for one, or take it back out
   * when a later definition no longer does (`external-driver-floor.ts`).
   *
   * Called from both doors — {@link registerDriver} and
   * {@link registerDatasourceDef} — because either can come first. The floored
   * driver REPLACES the entry in `drivers`, once, so every reader of the map
   * (`getDriver`, `getDriverByName`, the default-driver and transaction-scope
   * identity checks) holds one instance.
   */
  static applyExternalDriverFloor(this: Pick<RegistrationHost, '_registry' | 'datasourceDefs' | 'drivers' | 'logger'>, name: string): void {
    const current = this.drivers.get(name);
    if (!current) return;
    const floored = isExternalDriverFloor(current);
    if (needsExternalDriverFloor(this.datasourceDefs.get(name))) {
      if (floored) return;
      this.drivers.set(name, createExternalDriverFloor(current, {
        datasource: name,
        fieldsOf: (object) => this._registry.getObject(object)?.fields,
        // [#29762] Read from the def held NOW, on every read: a redefinition
        // that keeps the floor returns above without re-wrapping the driver.
        rowCap: () => this.datasourceDefs.get(name)?.external?.rowCap,
        logger: this.logger,
      }));
      this.logger.info('Datasource served by a plugin driver: the engine applies each query in memory', {
        datasource: name,
      });
    } else if (floored) {
      this.drivers.set(name, unwrapExternalDriverFloor(current));
    }
  }

  /** The body of `ObjectQL#listDatasourceDefs`; the method's docblock there is its contract. */
  static listDatasourceDefs(this: Pick<RegistrationHost, 'datasourceDefs'>): DatasourceDef[] {
    return Array.from(this.datasourceDefs, ([name, def]) => ({
      name,
      ...(def.driver !== undefined ? { driver: def.driver } : {}),
      ...(def.schemaMode !== undefined ? { schemaMode: def.schemaMode } : {}),
      ...(def.external ? { external: { ...def.external } } : {}),
    }));
  }

  /** The body of `ObjectQL#markDatasourceUnavailable`; the method's docblock there is its contract. */
  static markDatasourceUnavailable(this: Pick<RegistrationHost, 'unavailableDatasources'>, info: { name: string; kind: DatasourceUnavailableKind; publicDetail?: string }): void {
    if (!info?.name) return;
    this.unavailableDatasources.set(info.name, {
      kind: info.kind,
      ...(info.publicDetail ? { publicDetail: info.publicDetail } : {}),
    });
  }

  /** The body of `ObjectQL#clearDatasourceUnavailable`; the method's docblock there is its contract. */
  static clearDatasourceUnavailable(this: Pick<RegistrationHost, 'unavailableDatasources'>, name: string): void {
    this.unavailableDatasources.delete(name);
  }

  /** The body of `ObjectQL#getDefaultDriverName`; the method's docblock there is its contract. */
  static getDefaultDriverName(this: Pick<RegistrationHost, 'defaultDriver'>): string | undefined {
    return this.defaultDriver ?? undefined;
  }

  /** The body of `ObjectQL#listUnavailableDatasources`; the method's docblock there is its contract. */
  static listUnavailableDatasources(this: Pick<RegistrationHost, 'unavailableDatasources'>): Array<{ name: string } & DatasourceUnavailableInfo> {
    return Array.from(this.unavailableDatasources, ([name, info]) => ({ name, ...info }));
  }

  /**
   * Write gate — Gate 3 of ADR-0015 §5.3.
   *
   * Blocks insert/update/delete against a federated datasource
   * (`schemaMode !== 'managed'`) unless BOTH the datasource opts in
   * (`external.allowWrites`) AND the object opts in (`external.writable`).
   * Managed datasources (the common case, including the absence of any
   * definition) are unaffected.
   */
  static assertWriteAllowed(this: Pick<RegistrationHost, '_registry' | 'datasourceDefs'>, objectName: string, operation: 'insert' | 'update' | 'delete'): void {
    const closed = externalWriteGateClosure(this, objectName);
    if (closed) {
      throw new ExternalWriteForbiddenError(
        `Write '${operation}' blocked on object '${objectName}': datasource '${closed.dsName}' is external ` +
          `(schemaMode=${closed.schemaMode}). Requires datasource.external.allowWrites=true (got ${closed.dsAllows}) ` +
          `AND object.external.writable=true (got ${closed.objAllows}).`,
      );
    }
  }

  /** The body of `ObjectQL#isExternalWriteForbidden`; the method's docblock there is its contract. */
  static isExternalWriteForbidden(this: Pick<RegistrationHost, '_registry' | 'datasourceDefs'>, objectName: string): boolean {
    return externalWriteGateClosure(this, objectName) !== null;
  }
}

/**
 * [#30370] Gate 3 of ADR-0015 §5.3, judged ONCE: why the external write gate
 * is closed on `objectName`, or `null` when it is open. Both
 * {@link RegistrationFacet.assertWriteAllowed} (the refusal) and
 * {@link RegistrationFacet.isExternalWriteForbidden} (the verdict the
 * effective-permission map reads) ask this one function, so the map can never
 * offer a write the gate refuses, nor hide one it admits.
 *
 * Closed exactly when the object sits on a recorded, federated datasource
 * (`schemaMode !== 'managed'`) and NOT both the datasource opts in
 * (`external.allowWrites`) and the object opts in (`external.writable`).
 * Managed datasources (the common case, including the absence of any
 * definition) are open.
 */
function externalWriteGateClosure(
  host: Pick<RegistrationHost, '_registry' | 'datasourceDefs'>,
  objectName: string,
): { dsName: string; schemaMode: string; dsAllows: boolean; objAllows: boolean } | null {
  const object = host._registry.getObject(objectName) as any;
  const dsName = object?.datasource;
  if (!dsName || dsName === 'default') return null;

  const ds = host.datasourceDefs.get(dsName);
  // No recorded definition, or an explicitly managed one ⇒ allow.
  if (!ds || !ds.schemaMode || ds.schemaMode === 'managed') return null;

  const dsAllows = ds.external?.allowWrites ?? false;
  const objAllows = object?.external?.writable ?? false;
  if (dsAllows && objAllows) return null;
  return { dsName, schemaMode: ds.schemaMode, dsAllows, objAllows };
}
