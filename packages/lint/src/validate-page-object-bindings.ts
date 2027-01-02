// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44031] The object a page, or a block on it, names: does it resolve?
 *
 * A write into a package is judged against that package's closure: its own
 * objects, its declared dependencies' and the platform's (ruling #9612,
 * `RuntimePackageScope` in `runtime-gate.ts`). The other doors refuse a binding
 * outside it (a list view, #24563; a flow trigger, #24669; a form; a dataset).
 * A page had no such verdict: `validatePageFieldBindings` and
 * `validateSortableFields` skip an object the snapshot does not carry, so a
 * page of package A showing an object of an undeclared package B was stored
 * with none of the block's fields checked, and a wrong `sort` on it failed on
 * every open.
 *
 * ## What is judged
 *
 *  - each block's own object, at the key its renderer reads it from
 *    (`blockObjectBinding`, the one answer the field check also takes);
 *  - the other objects a block names: a line's `childObject`, an Add picker's
 *    `object`, a related list's `parentDataSource.object`, a reference rail's
 *    entries, a line panel's `parentObject`;
 *  - the page's own `object`, a list page's `interfaceConfig.source` and an app
 *    page's `record.object`.
 *
 * One finding per block and object, and one per object for the page's own keys,
 * at the first that names it: Studio writes a list page's object at both
 * `object` and `interfaceConfig.source`. A block that inherits its object from
 * the page or its container is not reported: the key that names it is; a block
 * that names the object itself keeps its own finding. The block's fields stay
 * unjudged while its object does not resolve.
 *
 * One exception at the save door, on a record page: a related list's own object
 * and a reference rail entry's object are not reported when no package of the
 * deployment holds the object. The Console leaves such a list out of a record
 * page, slotted or not (`pruneUnregisteredRecordPageObjects`, #26988), so an
 * app's record page may list an object of a module that is not installed. No
 * other name of that list (its Add picker's, its parent's) is reported then
 * either: the whole block is left out. An object that IS installed and not
 * declared is refused there too, and every other page draws the list and its
 * failed reads, so there it is refused like any block.
 *
 * Not judged: a component type outside the field check's two tables, rows
 * written into the page, a block that reads an API (`dataSource.provider:
 * 'api'`) and names no object, a name filled in at render time (`{…}`), and the
 * blocks inside a `kind: 'html'` / `'react'` page's `source`. A block that
 * reads an API and names an object too still queries it, so it is judged.
 *
 * ## The verdict, by what the caller can see
 *
 *  - **A stated closure** (`packageScope`): `page-object-outside-closure`,
 *    `error`, in the list view's words, and with its fix line: declare the
 *    dependency, or publish the object where it is a draft of the page's own
 *    package (`ownDraftObjects`, #47982). `deploymentObjectNames` tells an object nobody installed from
 *    one the package does not declare, for the exception above.
 *  - **The whole served collection** (`wholeCollection`, a save that names no
 *    package): `page-object-unknown`, `error`. An empty collection means the
 *    host supplied none, and nothing is judged (#24668).
 *  - **Neither** (`os validate` / `build` / `lint`): the stack, its
 *    `packages[]`, the objects it extends and the platform's known objects
 *    resolve. A stack that declares no object at all is not judged: it binds
 *      the ones its host holds. A miss is
 *      - `warning` where another package of the artifact holds it and this
 *        package does not declare that package: the page works where both are
 *        installed, and the save door may refuse its next save (not when the
 *        page's package reaches the holder through one not loaded here);
 *      - `info` where a package this command did not load could hold the object
 *        (a declared dependency outside the artifact, a plugin that is not the
 *        platform's), so `--strict` never fails a correct stack: the reading
 *        `picklist-reference-unverified` takes;
 *      - `warning` for a platform-prefixed name no known package registers, as
 *        `object-reference-unregistered-platform` grades it;
 *      - `error` otherwise: nothing installed or declared can hold it.
 */

import { packageDependencyClosure, type PackageClosureRegistry } from '@objectstack/metadata-core';
import { hasPlatformObjectPrefix, isPlatformProvidedObjectName } from '@objectstack/spec/system';
import { closureDependencyRemedy, ownDraftObjectWords, packagesOf, recordsOf, suggestName } from './object-graph.js';
import { walkPageComponents, type AnyRec } from './page-walk.js';
import { withoutTopLevelContext } from './top-level-context.js';
import {
  blockObjectBinding,
  COMPONENT_FIELD_SPECS,
  PAGE_BLOCK_FIELD_SLOTS,
  RELATED_LIST_TYPE,
  valuesAtSlot,
} from './validate-page-field-bindings.js';

/** A page or block bound to an object its package may not reference by declaration. */
export const PAGE_OBJECT_OUTSIDE_CLOSURE = 'page-object-outside-closure';
/** A page or block bound to an object that exists nowhere the judge can see. */
export const PAGE_OBJECT_UNKNOWN = 'page-object-unknown';

export interface PageObjectFinding {
  severity: 'error' | 'warning' | 'info';
  rule: typeof PAGE_OBJECT_OUTSIDE_CLOSURE | typeof PAGE_OBJECT_UNKNOWN;
  /** Human-readable location, e.g. `page "ops_board" · object-grid`. */
  where: string;
  /** The key that names the object, e.g. `pages[0].regions[0].components[1].properties.objectName`. */
  path: string;
  message: string;
  hint: string;
}

/** What the caller states about the snapshot, as `validateListViewFieldRefs` takes it. */
export interface PageObjectBindingOptions {
  packageScope?: {
    readonly packageId: string;
    readonly dependencies: readonly string[];
    /** [#47982] The package's own draft objects: `RuntimePackageScope.ownDraftObjects`. */
    readonly ownDraftObjects?: readonly string[];
  };
  wholeCollection?: boolean;
  /**
   * Beside `packageScope`: every object name the deployment holds, read before
   * the closure narrowed `stack.objects`
   * (`AuthoringRuleContext.deploymentObjectNames`). Absent, an object nobody
   * installed cannot be told from an undeclared one, and both are refused.
   */
  deploymentObjectNames?: ReadonlySet<string>;
}

/** One object name a page writes, and what writes it. */
interface NamedObject {
  object: string;
  path: string;
  where: string;
  /** What the message calls the thing that binds it. */
  subject: 'page' | 'block';
  /** On a record page: the Console leaves the part this name is on out when no package holds one of these objects. */
  leftOutWithout?: readonly string[];
}

type Verdict = Pick<PageObjectFinding, 'severity' | 'rule' | 'message' | 'hint'>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Is `page` one the Console's record view draws, the only view that leaves a
 * list on an absent object out? The reading of its `isRecordPageOf`: a record
 * page (the type a page has when it states none) bound to an object.
 */
function isRecordViewPage(page: AnyRec): boolean {
  return (page.type === undefined || page.type === 'record') && strName(page.object) !== undefined;
}

/** Every object name `page` writes: one per object for the page's own keys, one per block and object. */
function namedObjects(page: AnyRec, pagePath: string, pageName: string): NamedObject[] {
  const out: NamedObject[] = [];
  const namedByPage = new Set<string>();
  const ofPage = (value: unknown, key: string, part = '') => {
    const object = strName(value);
    if (!object || namedByPage.has(object)) return;
    namedByPage.add(object);
    out.push({ object, path: `${pagePath}.${key}`, where: `page "${pageName}"${part}`, subject: 'page' });
  };
  ofPage(page.object, 'object');
  if (isRec(page.interfaceConfig)) ofPage(page.interfaceConfig.source, 'interfaceConfig.source', ' · interfaceConfig');
  if (isRec(page.record)) ofPage(page.record.object, 'record.object', ' · record');

  const listsLeftOut = isRecordViewPage(page);
  for (const { component, path } of walkPageComponents(page, pagePath)) {
    const type = strName(component.type);
    if (!type) continue;
    const slots = PAGE_BLOCK_FIELD_SLOTS[type];
    if (!slots && !COMPONENT_FIELD_SPECS[type]) continue;
    const props = isRec(component.properties) ? component.properties : {};
    const dataSource = isRec(component.dataSource) ? component.dataSource : undefined;

    // The two names the Console's `relatedListObjects` reads: either one unregistered leaves the whole list out.
    const listObjects = listsLeftOut && type === RELATED_LIST_TYPE
      ? [props.objectName, dataSource?.object].flatMap((name) => strName(name) ?? [])
      : undefined;
    const named = new Map<string, Pick<NamedObject, 'path' | 'leftOutWithout'>>();
    const note = (value: unknown, path: string, leftOutWithout = listObjects) => {
      const object = strName(value);
      if (object && !named.has(object)) named.set(object, { path, leftOutWithout });
    };
    if (slots) {
      const own = blockObjectBinding(type, props, dataSource);
      if (own) note(own.object, `${path}${own.key}`);
      for (const { at, object } of slots.nested ?? []) {
        for (const entry of valuesAtSlot(props, at, `${path}.properties`)) {
          if (!isRec(entry.value)) continue;
          const name = strName(entry.value[object]);
          // A rail entry names one object, and the Console leaves out that entry alone.
          const alone = listsLeftOut && name !== undefined && type === 'record:reference_rail';
          note(name, `${entry.path}.${object}`, alone ? [name] : listObjects);
        }
      }
      if (type === 'record:line_items') note(props.parentObject, `${path}.properties.parentObject`);
    } else if (strName(dataSource?.object)) {
      // The order `walkPageComponents` binds these types in.
      note(dataSource?.object, `${path}.dataSource.object`);
    } else {
      note(props.object, `${path}.properties.object`);
    }
    for (const [object, at] of named) {
      out.push({ object, ...at, where: `page "${pageName}" · ${type}`, subject: 'block' });
    }
  }
  return out;
}

const uncheckedFields = (subject: NamedObject['subject']) => `so none of the ${subject}'s field references are checked.`;

/**
 * The save door's verdict: the snapshot's `objects` are the closure, or the
 * whole collection. `deployment` is every object name the deployment holds.
 */
function doorVerdict(
  objects: ReadonlySet<string>, scope: PageObjectBindingOptions['packageScope'], deployment: ReadonlySet<string> | undefined,
) {
  return ({ object, subject, leftOutWithout }: NamedObject): Verdict | undefined => {
    if (objects.has(object)) return undefined;
    if (deployment && leftOutWithout?.some((name) => !deployment.has(name))) return undefined;
    if (scope) {
      const draft = ownDraftObjectWords(object, scope, 'page');
      if (draft) {
        return {
          severity: 'error',
          rule: PAGE_OBJECT_OUTSIDE_CLOSURE,
          message: `binds object "${object}", ${draft.is}, ${uncheckedFields(subject)}`,
          hint: draft.hint,
        };
      }
      return {
        severity: 'error',
        rule: PAGE_OBJECT_OUTSIDE_CLOSURE,
        message:
          `binds object "${object}", which is outside package "${scope.packageId}"'s closure (its own objects, the ` +
          'objects of the packages its manifest declares in `dependencies`, and platform objects), ' +
          uncheckedFields(subject) + suggestName(object, objects),
        hint: closureDependencyRemedy(object, scope.packageId, `bind the ${subject} to an object inside that closure`),
      };
    }
    return {
      severity: 'error',
      rule: PAGE_OBJECT_UNKNOWN,
      message:
        `binds object "${object}", which is not a published object of this deployment (no installed package, platform ` +
        `object or published object has that name; a draft does not count), ${uncheckedFields(subject)}`,
      hint:
        `Bind the ${subject} to an object that exists, or publish the object "${object}" before the page or together with it.` +
        suggestName(object, objects),
    };
  };
}

/** The ids `manifestLike.dependencies` declares. */
function declaredDependencies(manifestLike: unknown): string[] {
  const declared = isRec(manifestLike) ? manifestLike.dependencies : undefined;
  return isRec(declared) ? Object.keys(declared) : [];
}

/** The configured plugins whose objects nothing here can list: every one that is not the platform's. */
function unlistedPlugins(plugins: unknown): string[] {
  if (!Array.isArray(plugins)) return [];
  return plugins.flatMap((plugin) => {
    const id = typeof plugin === 'string' ? plugin : isRec(plugin) ? strName(plugin.id) ?? strName(plugin.name) : undefined;
    return id !== undefined && /^(com\.objectstack\.|@objectstack\/)/.test(id) ? [] : [id ?? 'a configured plugin'];
  });
}

/**
 * The packages a command line stack carries, and the ones it only names.
 * `unseen` is every package that may provide what a page binds and that nothing
 * here can read: a declared dependency the stack does not carry, and a
 * configured plugin that is not the platform's. A name that resolves nowhere is
 * not judged while `unseen` is non-empty. Read for a page's objects below, and
 * for the datasets of a react page's charts (`validate-chart-bindings.ts`).
 */
export function readStackPackages(stack: AnyRec) {
  const bodies = packagesOf(stack).map((entry) => entry.manifest).filter(isRec);
  // The per-package pass hands the body itself as `manifest` (`packageBodyAsStack`).
  const own = bodies.find((body) => body === stack.manifest);
  const caller = strName(own?.id);

  const byId = new Map(bodies.flatMap((body) => (strName(body.id) ? [[body.id as string, { manifest: body }] as const] : [])));
  const registry: PackageClosureRegistry = {
    getPackage: (id) => byId.get(id),
    getAllPackages: () => [...byId.values()],
  };
  const reach = caller === undefined ? undefined : packageDependencyClosure(caller, registry)?.dependencies;

  const manifests = own ? [own] : [stack.manifest, ...bodies];
  const self = isRec(stack.manifest) ? stack.manifest.id : undefined;
  const unseen = [...new Set([
    ...manifests.flatMap(declaredDependencies),
    ...(reach ?? []),
  ])].filter((id) => id !== self && !byId.has(id));
  unseen.push(...unlistedPlugins(stack.plugins));
  return { bodies, own, caller, registry, reach, unseen };
}

/** The command line's verdict over a stack, and the pages it judges (see the module header). */
function commandLineJudge(stack: AnyRec) {
  const { bodies, own, caller, registry, reach, unseen } = readStackPackages(stack);

  const holders = new Map<string, string | undefined>();
  for (const body of bodies) {
    for (const obj of recordsOf(body.objects)) {
      const name = strName(obj.name);
      if (name && !holders.has(name)) holders.set(name, strName(body.id));
    }
  }
  const resolves = new Set<string>();
  for (const obj of recordsOf(stack.objects)) if (strName(obj.name)) resolves.add(obj.name as string);
  // [#45158] An object only the top level declares resolves a name and is no universe of its own.
  const universe = resolves.size + packagesOf(withoutTopLevelContext(stack))
    .reduce((count, { manifest }) => count + (isRec(manifest) ? recordsOf(manifest.objects).length : 0), 0);
  for (const ext of recordsOf(stack.objectExtensions)) if (strName(ext.extend)) resolves.add(ext.extend as string);

  // The run over a whole artifact leaves a page a package carries to that package's own run.
  const carried = new Set(own ? [] : bodies.flatMap((body) => recordsOf(body.pages).map((page) => page.name)));

  const verdict = ({ object, subject }: NamedObject): Verdict | undefined => {
    const holder = holders.get(object);
    if (resolves.has(object) || isPlatformProvidedObjectName(object)) return undefined;
    if (holders.has(object) && (holder === undefined || reach === undefined || reach.includes(holder))) return undefined;
    if (holder !== undefined && caller !== undefined) {
      const cyclic = packageDependencyClosure(holder, registry)?.dependencies.includes(caller) === true;
      return {
        severity: 'warning',
        rule: PAGE_OBJECT_OUTSIDE_CLOSURE,
        message:
          `binds object "${object}" of package "${holder}", which package "${caller}" does not declare in its ` +
          '`dependencies`, so the next save of this page into that package may be refused.',
        hint: cyclic
          ? `"${holder}" already depends on "${caller}", so move the page into "${holder}"`
          : `Add "${holder}" to the \`dependencies\` of "${caller}"'s manifest, or bind the ${subject} to an object inside its closure`,
      };
    }
    if (unseen.length > 0) {
      const sources = unseen.map((id) => `"${id}"`).join(', ');
      return {
        severity: 'info',
        rule: PAGE_OBJECT_UNKNOWN,
        message:
          `binds object "${object}", which this stack does not define. Not judged: it may come from ${sources}, which ` +
          `this command does not load.`,
        hint: `If one of them defines "${object}", nothing is wrong. Otherwise fix the name.${suggestName(object, resolves)}`,
      };
    }
    if (hasPlatformObjectPrefix(object)) {
      return {
        severity: 'warning',
        rule: PAGE_OBJECT_UNKNOWN,
        message: `binds object "${object}", which has a platform prefix, but no known package registers it and this stack does not define it.`,
        hint: 'Check the spelling against the object the providing package registers, or ignore this if a third-party package provides it',
      };
    }
    return {
      severity: 'error',
      rule: PAGE_OBJECT_UNKNOWN,
      message:
        `binds object "${object}", which this stack does not define and no package it declares provides, so the ` +
        `${subject} has no records to show.`,
      hint:
        `Bind the ${subject} to an object of this stack or the platform, or declare the package that defines "${object}" ` +
        `in the manifest's \`dependencies\`.${suggestName(object, [...resolves, ...holders.keys()])}`,
    };
  };
  return { verdict, universe, carried };
}

/** Every object a page or its blocks name, resolved. Returns findings (empty = clean). */
export function validatePageObjectBindings(stack: AnyRec, options?: PageObjectBindingOptions): PageObjectFinding[] {
  const findings: PageObjectFinding[] = [];
  if (!isRec(stack)) return findings;
  const scope = options?.packageScope;

  let verdict: (named: NamedObject) => Verdict | undefined;
  let carried: ReadonlySet<unknown> = new Set();
  if (scope || options?.wholeCollection === true) {
    const objects = new Set(recordsOf(stack.objects).flatMap((o) => strName(o.name) ?? []));
    // An empty closure is a verdict; an empty whole collection means the host supplied none.
    if (!scope && objects.size === 0) return findings;
    verdict = doorVerdict(objects, scope, scope ? options?.deploymentObjectNames : objects);
  } else {
    const judge = commandLineJudge(stack);
    // An app that declares no object binds the ones its host holds.
    if (judge.universe === 0) return findings;
    ({ verdict, carried } = judge);
  }

  const pages = recordsOf(stack.pages);
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    if (!isRec(page) || carried.has(page.name)) continue;
    for (const named of namedObjects(page, `pages[${pi}]`, strName(page.name) ?? `#${pi}`)) {
      if (named.object.includes('{')) continue; // filled in at render time
      const found = verdict(named);
      if (found) findings.push({ ...found, where: named.where, path: named.path });
    }
  }
  return findings;
}
