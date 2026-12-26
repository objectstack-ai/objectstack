// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0130 D4 / option B — the ONE place `@objectstack/cli` resolves a
 * package-owned collection off a stack, whatever shape that stack arrived in.
 *
 * ## The failure this module exists to remove
 *
 * A multi-package artifact today serializes every definition TWICE: flattened
 * to the top level, and again inside `packages[i].manifest`. Option B (ruled on
 * #14512 comment 5528589044, maintainer 2026-09-03) removes the flattened copy,
 * so `packages[]` carries each definition exactly once. The ruled order is
 * READERS FIRST, emitter last: every reader learns to resolve `packages[]`
 * while the artifact stays additive.
 *
 * This package holds FOUR independent config-load boundaries (#14512 comment
 * 5523741937) — `os serve`/`os dev`'s `bundleRequire` (B2), `os build`'s
 * `loadConfig` (B3), `os migrate`'s own second `loadConfig` (B4), and the
 * artifact `dev.ts` re-opens for its recompile diff. Each of them then drives
 * reads that were, until this module, INLINE EXPRESSIONS inside oclif command
 * bodies. Two of those are the sharpest silent failures in the whole program:
 *
 * ```ts
 * if (config.objects && !hasObjectQL) { … }   // serve.ts — ObjectQL engine
 * if (!hasDriver && config.objects)  { … }    // serve.ts — storage driver
 * ```
 *
 * With the flattened top level gone, `config.objects` is `undefined`, both
 * gates are simply false, and the app boots **with no query engine and no
 * storage driver, having thrown nothing**. `createStandaloneStack`
 * (`standalone-stack.ts`) OMITS the `objects` key entirely when the array is
 * absent — not `[]` — and `mergeBootConfig` is a plain spread, so nothing
 * between the artifact and the gate can notice.
 *
 * ## Why a module, and not six one-line fixes
 *
 * Two reasons, and the second is the load-bearing one.
 *
 * 1. One resolution rule, declared once. Six inline reads are six chances to
 *    write a seventh spelling of it.
 * 2. **A pin can only attach to a callable.** The acceptance probe
 *    (`test/option-b-reader-acceptance.pin.test.ts`, #15004) measures readers
 *    by CALLING them; an expression inside a 6,000-line command body is
 *    reachable only by running the command, which is why those four reads sat
 *    outside the probe's 24-row ledger while every runtime and plugin-security
 *    reader sat inside it (#15006 comment 5530257178). The exports below are
 *    that seam. ⛔ Note what the probe may NOT do instead: assert
 *    `config.objects` is non-empty on an option-B config. A row shaped like the
 *    read it watches stays red after that read is fixed, and a gate that cannot
 *    go green gets deleted. The rows call THESE functions.
 *
 * ## The resolution rule, and why it is strictly additive
 *
 * Every predicate here answers with the CALLER'S ORIGINAL EXPRESSION FIRST and
 * only then consults `packages[]`:
 *
 * ```ts
 * if (stack.objects) return true;                       // byte-identical to the old gate
 * return packageCollection(stack, 'objects').length > 0; // the option-B leg, new
 * ```
 *
 * That ordering is not stylistic. `config.objects` is truthy for an EMPTY array
 * too, so a stack that declares `objects: []` registers an engine and a driver
 * today. Re-expressing the gate as `resolveStackCollection(...).length > 0`
 * would have quietly stopped doing that — reintroducing "boots with no query
 * engine" in a different case, which is the exact defect this module removes.
 * The old truthiness is therefore PRESERVED rather than endorsed, and no config
 * that boots today can take a different branch because of this module.
 *
 * Package ORDER comes from `resolveArtifactPackageOrder` (`@objectstack/core`,
 * #14643) — the same dependency-topological order the manifest service
 * registers in — never re-derived here. Its ADR-0112 refusals for a malformed
 * `packages` are deliberately NOT swallowed: they are reachable only once the
 * caller's own expression has already come back falsy, i.e. only on the shape
 * that boots silently broken today, and a named 422 is strictly better than
 * that silence.
 */

import { collectFromPackageBodies, resolveStackCollection, stackPackageBodies } from '@objectstack/core';
import {
  AssembledPackageBodySchema, ObjectStackDefinitionSchema, deriveViewContainerObject, isAggregatedViewContainer,
} from '@objectstack/spec';

type Bag = Record<string, unknown>;

const asBag = (value: unknown): Bag | undefined =>
  value && typeof value === 'object' ? (value as Bag) : undefined;

/**
 * [#22301] The rule itself — `declaredPackageEntries`, the package bodies, the
 * one-key fold, `resolveStackCollection` and `stackDeclaredCapabilities` — moved
 * to `@objectstack/core` (`stack-collections.ts` there carries their documents),
 * because `@objectstack/verify`'s `bootStack` reads `requires` by it too and
 * cannot import this package. Re-exported so every reader in this package keeps
 * its import; ⛔ never a second copy here.
 */
export { declaredPackageEntries, resolveStackCollection, stackDeclaredCapabilities } from '@objectstack/core';

/** `collectFromPackageBodies` for a caller that has a stack and asks about one key. */
function packageCollection(stack: unknown, key: string): unknown[] {
  return collectFromPackageBodies(stackPackageBodies(stack), key);
}

/**
 * Does this stack declare any objects?
 *
 * The predicate behind BOTH `os serve` auto-registration gates. See the module
 * header for why the caller's original truthiness is preserved verbatim as the
 * first clause.
 */
function declaresObjects(stack: unknown): boolean {
  if (asBag(stack)?.objects) return true;
  return packageCollection(stack, 'objects').length > 0;
}

/** Does `plugins[]` already carry an ObjectQL engine? (`serve.ts` step 1.) */
function hasObjectQLPlugin(plugins: readonly unknown[]): boolean {
  return plugins.some((p) => {
    const plugin = asBag(p);
    const name = plugin?.name;
    const ctor = (plugin?.constructor as { name?: string } | undefined)?.name;
    return (typeof name === 'string' && name.includes('objectql'))
      || (typeof ctor === 'string' && ctor.includes('ObjectQL'));
  });
}

/**
 * Does `plugins[]` already hold `@objectstack/metadata`'s `MetadataPlugin`?
 * (`serve.ts`: the dev artifact door and the host-config door both ask.)
 *
 * The plugin's `name` (`com.objectstack.metadata`) is the identity; the class
 * name is only a fallback. ⚠️ A class-name-only check misses the real plugin:
 * the published `@objectstack/metadata` bundle emits
 * `var MetadataPlugin = class _MetadataPlugin { … }`, so on an installed CLI
 * `constructor.name` is `_MetadataPlugin`. Source-run tests never see that
 * rename. Measured on the published 18.3.0 CLI (#29936): the dev door's
 * class-name-only gate missed the standalone stack's own `MetadataPlugin`,
 * composed a second one, and every `os dev` boot of an `os init -t app`
 * scaffold warned "Plugin superseded: 'com.objectstack.metadata'".
 */
export function hasMetadataPlugin(plugins: readonly unknown[]): boolean {
  return plugins.some((p) => {
    const plugin = asBag(p);
    const ctor = (plugin?.constructor as { name?: string } | undefined)?.name;
    return plugin?.name === 'com.objectstack.metadata' || ctor === 'MetadataPlugin';
  });
}

/** What every `createODataDriverPlugin` instance is named, before its datasource's name. */
const ODATA_DRIVER_PLUGIN_NAME = 'com.objectstack.driver-odata.';

function isODataDriverPlugin(plugin: unknown): boolean {
  const name = asBag(plugin)?.name;
  return typeof name === 'string' && name.startsWith(ODATA_DRIVER_PLUGIN_NAME);
}

/**
 * The names of the drivers `createODataDriverPlugin` mounts (the `<name>` of
 * each `driver.<name>` service). An OData service takes no DDL, so none of them
 * can hold the platform's own tables: `serve.ts`'s no-storage guard does not
 * take them for storage.
 */
export function odataDriverNames(plugins: readonly unknown[]): ReadonlySet<string> {
  return new Set(plugins.filter(isODataDriverPlugin)
    .map((plugin) => (asBag(plugin)?.name as string).slice(ODATA_DRIVER_PLUGIN_NAME.length)));
}

/**
 * Does `plugins[]` already provide the DEFAULT store? (`serve.ts` step 2.)
 *
 * A `DefaultDatasourcePlugin` counts (#3826): the standalone stack DECLARES its
 * `default` datasource and connects it at boot through the datasource
 * connection service, so building a storage driver beside it would construct a
 * duplicate pool the engine then discards as already-registered.
 *
 * So does every plugin named like a driver, except the OData plugin: beside no
 * other store it used to count, so the boot built no database, the engine made
 * the service its default driver, and the platform's own tables were looked up
 * in it.
 *
 * ⛔ A datasource declared `schemaMode: 'external'` on a plugin's driver is not a
 * reason to leave that plugin out. A stack may keep the platform's tables in
 * its one custom driver and also read existing tables through it: such a stack
 * boots, and a second database beside that driver would become the default and
 * leave its users and records behind. Nothing a driver states about itself
 * tells the two apart.
 */
function hasDefaultStorePlugin(plugins: readonly unknown[]): boolean {
  return plugins.some((p) => {
    if (isODataDriverPlugin(p)) return false;
    const plugin = asBag(p);
    const name = plugin?.name;
    const ctor = (plugin?.constructor as { name?: string } | undefined)?.name;
    return (typeof name === 'string' && (name.includes('driver') || name === 'com.objectstack.runtime.default-datasource'))
      || (typeof ctor === 'string' && (ctor.includes('Driver') || ctor === 'DefaultDatasourcePlugin'));
  });
}

/**
 * [#22371] `os serve`'s `plugins`: the stack's own, and under `--dev` its
 * `devPlugins` after them — the list `serve` registers, and the one its auth
 * gate reads. `os migrate security-catalog-overlays --dev` composes the same
 * list, so the merge is declared once, here. Keyed on the FLAG, as on `serve`:
 * `NODE_ENV=development` alone merges nothing.
 *
 * With nothing to merge, the answer is the stack's own array itself.
 */
export function stackBootPlugins(stack: unknown, dev: boolean | undefined): unknown[] {
  const bag = asBag(stack);
  const plugins = (bag?.plugins || []) as unknown[];
  return dev && bag?.devPlugins ? [...plugins, ...(bag.devPlugins as unknown[])] : plugins;
}

/**
 * `os serve` step 1 — should this boot auto-register the ObjectQL engine?
 *
 * ⚠️ The answer is the WHOLE gate, not just the collection read: a probe that
 * measured `config.objects` would report a number while the boot still ended up
 * with no engine. What silently fails is the DECISION, so the decision is what
 * this seam publishes.
 */
export function shouldAutoRegisterObjectQL(stack: unknown, plugins: readonly unknown[]): boolean {
  return declaresObjects(stack) && !hasObjectQLPlugin(plugins);
}

/** `os serve` step 2 — should this boot auto-register a storage driver? */
export function shouldAutoRegisterStorageDriver(stack: unknown, plugins: readonly unknown[]): boolean {
  return declaresObjects(stack) && !hasDefaultStorePlugin(plugins);
}

/**
 * Does this config carry app metadata that needs an `AppPlugin` wrap?
 *
 * `serve.ts` step 3 and `schema-migration-plugins.ts`' own second `loadConfig`
 * (B4) ran two copies of this expression; the comment on the second one already
 * said "`serve` step 3, same predicate", so the two are folded here rather than
 * left to drift.
 *
 * ⚠️ Measured, on the acceptance probe's option-B fixture: this predicate does
 * NOT lose today. `manifest` is an artifact-ENVELOPE key, so it survives the
 * flattening removal and keeps the gate true. It is folded in anyway because it
 * is the master gate for every collection `AppPlugin` then reads — if it ever
 * went false the whole B2 family would go silent at once — and because the
 * probe cannot watch an expression that is not callable.
 */
export function stackDeclaresMetadata(stack: unknown): boolean {
  const bag = asBag(stack);
  if (bag?.objects || bag?.manifest || bag?.apps || bag?.flows || bag?.apis) return true;
  const bodies = stackPackageBodies(stack);
  return ['objects', 'apps', 'flows', 'apis']
    .some((key) => collectFromPackageBodies(bodies, key).length > 0);
}

/**
 * Does this bundle carry translations, so `os serve` auto-registers the i18n
 * service plugin?
 *
 * Reads the top-level config AND any nested `AppPlugin` bundle — a host or
 * aggregator config may define no translations of its own and instead compose
 * several `new AppPlugin(...)` entries, each carrying its own. Keyed on that
 * SHAPE, never on a named app.
 *
 * ⚠️ Measured: this one DOES lose. `translations` is package-owned, `i18n` is an
 * envelope key that a translations-only stack never sets, so an option-B
 * artifact reaches the gate with neither and the REST i18n routes silently do
 * not exist.
 */
export function bundleDeclaresTranslations(bundle: unknown): boolean {
  const bag = asBag(bundle);
  if (!bag) return false;
  if (Array.isArray(bag.translations) && bag.translations.length > 0) return true;
  if (bag.i18n) return true;
  const manifest = asBag(bag.manifest);
  if (manifest && ((Array.isArray(manifest.translations) && manifest.translations.length > 0) || manifest.i18n)) {
    return true;
  }
  const bodies = stackPackageBodies(bundle);
  if (collectFromPackageBodies(bodies, 'translations').length > 0) return true;
  return bodies.some((body) => !!body.i18n);
}

/**
 * The object-name inventory of a compiled artifact, as `os dev` diffs it across
 * recompiles.
 *
 * @param raw - The artifact exactly as `JSON.parse(readFileSync(...))` returns
 *   it. The envelope unwrap stays here, in the seam, because `dev.ts` opens the
 *   artifact with its OWN `readFileSync` + `JSON.parse` rather than going
 *   through `loadArtifactBundle` — that copy is itself one of the enumerated
 *   boundaries (#14512 comment 5523741937) and is not folded by this card.
 *
 * Non-fatal at the call site: losing this inventory does not break a boot, it
 * makes `os dev` stop telling the author that a new `*.object.ts` appeared —
 * the exact silence the 15.1 third-party eval flagged, where "recompiled" read
 * as all-green while the new object's table and seed sync were invisible.
 */
export function artifactObjectNames(raw: unknown): string[] {
  const bag = asBag(raw);
  const meta = asBag(bag?.metadata) ?? asBag(asBag(bag?.data)?.metadata) ?? bag;
  return resolveStackCollection(meta, 'objects')
    .map((o) => asBag(o)?.name)
    .filter((n): n is string => typeof n === 'string');
}

/**
 * Every top-level key that is a PACKAGE-OWNED collection, derived from the two
 * schemas rather than transcribed.
 *
 * `ObjectStackDefinitionSchema` ∩ `AssembledPackageBodySchema` is precisely
 * "the collections a package owns" — the complement is the seven artifact
 * envelope keys (`manifest`, `packages`, `api`, `server`, `i18n`,
 * `runtimeModule`, `onEnable`) that an option-B artifact still carries at its
 * top level. `packages/spec/src/assembled-package-body.test.ts` classifies the
 * same two sets the same way.
 *
 * ⛔ Not hand-listed, in either direction. A transcription would fail SILENTLY
 * and in the worst direction — a metadata family added to the stack schema next
 * month would sit outside the fold, so `os build` would judge an option-B stack
 * that is missing exactly that family and report zero findings about it.
 * (#14877 is to publish this key set as an export; when it lands, this function
 * should read it instead of deriving it, and nothing else here changes.)
 *
 * Computed on first use, never at module load: both schemas are lazy proxies
 * and touching `.shape` forces the whole graph, which the CLI pays for on every
 * invocation if it happens at import time.
 *
 * Exported for two readers besides the fold. The enumeration pin
 * (`test/normalized-call-sites.test.ts`) takes its key set from here, so a
 * package-owned key the schema gains is enumerated the day it is declared.
 * And `os migrate meta --write` traces a package body back to the
 * `composeStacks` input that authored it (`authored-source-codemod.ts`):
 * composition copies exactly these keys from an input stack onto its
 * manifest's fields.
 */
let cachedCollectionKeys: readonly string[] | undefined;
export function packageOwnedCollectionKeys(): readonly string[] {
  if (cachedCollectionKeys) return cachedCollectionKeys;
  const bodyKeys = new Set(shapeKeys(AssembledPackageBodySchema, 'AssembledPackageBodySchema'));
  cachedCollectionKeys = shapeKeys(ObjectStackDefinitionSchema, 'ObjectStackDefinitionSchema')
    .filter((key) => bodyKeys.has(key));
  return cachedCollectionKeys;
}

/**
 * The declared keys of a Zod object schema.
 *
 * Loud rather than empty when the shape cannot be read: an empty key set here
 * would make {@link authoringRuleUnionStack} a no-op that still returns a
 * plausible stack, i.e. `os build` would go back to judging an empty option-B
 * stack and reporting a clean bill of health for it.
 */
function shapeKeys(schema: unknown, name: string): string[] {
  const shape = (schema as { shape?: unknown } | undefined)?.shape;
  if (!shape || typeof shape !== 'object') {
    throw new Error(
      `${name} exposes no \`shape\`, so the package-owned collection key set cannot be derived. `
      + 'This is a @objectstack/spec contract change, not a caller mistake — `os build` refuses '
      + 'rather than silently judging a multi-package stack as if it declared nothing.',
    );
  }
  return Object.keys(shape as Bag);
}

/**
 * The stack `os build`'s UNION author-time rule run judges (`compile.ts` step
 * 3b), with every collection the top level no longer carries folded back in
 * from `packages[]`.
 *
 * ## Why the union run needs this and the per-package run does not
 *
 * `compile.ts` runs the rule table twice: once over the union (step 3b) and
 * once per package (step 3b-ii, which already reads `packages[]` and is
 * therefore already option-B correct). The two answer different questions —
 * the per-package run is STRICTER, and the union run is the only one that can
 * see a finding which spans packages. Under option B the union run's input is
 * an empty stack, so every cross-package rule reports nothing and `os build`
 * publishes green. That is the weakest-gate failure #4409 was filed for,
 * arriving a second time through a different door.
 *
 * ⛔ This changes what the rules JUDGE, never what the command EMITS. The
 * artifact is written from `lowering.lowered` / `result.data`; the folded stack
 * is a rule INPUT and reaches no writer. The card that introduced it
 * (#15006) is explicit that the artifact stays additive through the reader
 * half of the program.
 *
 * A stack whose top level still carries its collections — every stack the
 * platform emits today — is returned UNCHANGED, by identity: the fold only ever
 * fills keys that are absent. A container then states the binding it left to its
 * `listViews` ({@link stateViewContainerObjects}).
 */
export function authoringRuleUnionStack<T extends Bag>(stack: T): T {
  const bodies = stackPackageBodies(stack);
  if (bodies.length === 0) return stateViewContainerObjects(stack);

  let folded: Bag | undefined;
  for (const key of packageOwnedCollectionKeys()) {
    if (stack[key] !== undefined && stack[key] !== null) continue;
    const items = collectFromPackageBodies(bodies, key);
    if (items.length > 0) {
      folded ??= { ...stack };
      folded[key] = items;
      continue;
    }
    // `functions` is the one package-owned collection carried as a RECORD
    // rather than an array — merged in package order, so a later package's
    // entry wins the same way a concatenated array's later element does.
    const records = bodies
      .map((body) => body[key])
      .filter((value): value is Bag => !!value && typeof value === 'object' && !Array.isArray(value));
    if (records.length > 0) {
      folded ??= { ...stack };
      folded[key] = Object.assign({}, ...records) as Bag;
    }
  }
  const out = stateViewContainerObjects((folded ?? stack) as Bag);
  notePackageLoadOrder(out, bodies);
  return out as T;
}

/**
 * The stack with each view container that binds ONLY through its `listViews`
 * carrying the object they read as its own `object`
 * (`deriveViewContainerObject`, the boot's own derivation): in the stack's own
 * `views`, and in the `views` of every entry of `packages[]`.
 *
 * The rules read a container's object from the keys an author may write it in,
 * and `listViews` is not one of them. With it stated, the rules judge the
 * container as they judge one that writes `object`: `view-ref-nav-view-missing`
 * knows the object's list views and refuses a menu entry's `viewName` that
 * names none of them, and `object-reference-unknown` refuses a name no object
 * carries. ⛔ So it is stated whether or not `objects` declares it: a container
 * bound to a misspelt name registers without a word at boot and serves its
 * views to no object. That rule's own ladder admits a platform object.
 *
 * `packages[]` is what a rule resolves a name against and never judges, so
 * there a stated container only makes its lists known: to a package that opens a
 * list a sibling, or the top level, gives the object, and to the run over the
 * whole stack where a `views` of the top level's own keeps the bodies' out.
 *
 * ONE object stays one object: whatever `stack` holds in two places is stated
 * once and put back in both. The run over one package hands its body twice, as
 * `manifest` and as an entry of `packages[]` (`packageBodyAsStack`), and rules
 * know that run by the two being the same object. The statement carries that
 * itself, so no caller has to state its parts in one order or another.
 *
 * Every other container is passed as written, and a stack with none of these is
 * returned by identity.
 *
 * Exported for the per-package run (`runPerPackageAuthoringRules`), which hands
 * the rules one package body at a time and never passes through the fold.
 */
export function stateViewContainerObjects<T extends Bag>(stack: T): T {
  // The stated form of each object met, by the object as it was handed in.
  const forms = new Map<unknown, unknown>();
  const once = (value: unknown, state: (value: unknown) => unknown): unknown => {
    if (!forms.has(value)) forms.set(value, state(value));
    return forms.get(value);
  };
  const views = (list: unknown) => mapKeeping(list, (entry) => once(entry, statedContainer));
  const body = (holder: unknown) => withKey(holder, 'views', once(asBag(holder)?.views, views));
  const manifest = (holder: unknown) => withKey(holder, 'manifest', once(asBag(holder)?.manifest, body));
  // The stack's own `views` is read by name, where `normalized-call-sites.test.ts` can see and classify it.
  const own = withKey(stack, 'views', once(stack.views, views));
  return withKey(manifest(own), 'packages', mapKeeping(stack.packages, manifest)) as T;
}

/** `list` with `each` applied to its items: the list itself when it is no array, or when no item changed. */
function mapKeeping(list: unknown, each: (item: unknown) => unknown): unknown {
  if (!Array.isArray(list)) return list;
  const next = list.map((item: unknown) => each(item));
  return next.some((item, i) => item !== list[i]) ? next : list;
}

/** `holder` with `key` holding `value`: the holder itself when it holds that value already. */
function withKey(holder: unknown, key: string, value: unknown): unknown {
  return asBag(holder)?.[key] === value ? holder : { ...(holder as Bag), [key]: value };
}

/** One entry of a `views` collection, stating the object it reads only in its `listViews`; any other as written. */
function statedContainer(entry: unknown): unknown {
  if (!isAggregatedViewContainer(entry)) return entry;
  if (deriveViewContainerObject({ ...(entry as Bag), listViews: undefined }) !== undefined) return entry;
  const object = deriveViewContainerObject(entry);
  return object ? { ...(entry as Bag), object } : entry;
}

/**
 * [#42086] The key the union stack carries its package bodies' load order
 * under: their ids in dependency-topological order (`stackPackageBodies`, the
 * resolver's order), read by `@objectstack/lint`'s `seed-record-key-repeated`
 * union run so "which package's value stays" is the load's answer, not the
 * position in `packages[]`. A symbol key, so no other rule, no serialisation
 * (`JSON`, `Object.keys`) and no identity check sees it; enumerable, so the
 * shallow clones the doors take of the union stack (`lowerCallables`) carry it.
 */
export const PACKAGE_LOAD_ORDER = Symbol.for('objectstack.stack.package-load-order');

function notePackageLoadOrder(stack: Bag, bodies: readonly Bag[]): void {
  const ids = bodies
    .map((body) => (typeof body.id === 'string' && body.id !== ''
      ? body.id
      : asBag(body.manifest) && typeof (body.manifest as Bag).id === 'string' ? (body.manifest as Bag).id as string : undefined))
    .filter((id): id is string => id !== undefined && id !== '');
  if (ids.length < 2) return;
  try {
    Object.defineProperty(stack, PACKAGE_LOAD_ORDER, { value: ids, enumerable: true, configurable: true, writable: true });
  } catch {
    // A frozen stack: the rule falls back to `packages[]` order.
  }
}
