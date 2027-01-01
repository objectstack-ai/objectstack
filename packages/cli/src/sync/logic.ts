// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2, D6] The functions in a syncable package's `logic/` folder that
 * its hooks, its actions and the script steps of its flows name in `handler`.
 *
 * Such a definition has two forms. Its file says `handler: checkDays` with
 * `capabilities` beside it; the environment stores the `body` that `os build`
 * would make of it (`utils/bundle-handlers.ts`), under a first line that says
 * where it was written. A push compares and sends the stored form. A pull
 * writes the file form: every setting comes back, and the script does not,
 * because no text made by a bundler can be put back into the functions it came
 * from.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledScriptHeader, type BundledScriptOrigin } from '@objectstack/spec/data';
import { bodyChecksum } from '../utils/body-maps.js';
import { SYNCED_PACKAGE_LAYOUT, bundleHandlers, type BundledHandler, type LogicExport } from '../utils/bundle-handlers.js';
import type { StoredItem } from './documents.js';
import { scriptSteps } from './flow-steps.js';
import type { Document } from './package-source.js';
import type { SyncedType } from './synced-types.js';

type Value = Record<string, unknown>;
type Path = Array<string | number>;

/** The types whose definition may name a function: a hook and an action in `handler`, a flow in the `config.handler` of a script step. */
export const HANDLER_TYPES = ['hook', 'action', 'flow'] as const satisfies readonly SyncedType[];
type HandlerType = (typeof HANDLER_TYPES)[number];

export const takesHandler = (type: SyncedType): type is HandlerType => (HANDLER_TYPES as readonly SyncedType[]).includes(type);

/** The value `handler` has where a file is read: the function's file and name, `logic/rules.ts#checkDays`. */
export const handlerValue = ({ file, name }: BundledScriptOrigin): string => `${file}#${name}`;

/** A place of a definition that holds a script or names its function. */
interface ScriptPlace {
  /** `hook/check_days`, or `flow/count_days/compute` for a step. */
  key: string;
  /** Where the holder is in the definition. */
  path: Path;
  holder: Value;
  /** The step, in a flow. */
  step?: string;
}

function placesOf({ type, name, value }: Document): ScriptPlace[] {
  if (type === 'flow') return scriptSteps(value).map(({ id, path, config }) => ({ key: `flow/${name}/${id}`, path: [...path, 'config'], holder: config, step: id }));
  return takesHandler(type) ? [{ key: `${type}/${name}`, path: [], holder: value }] : [];
}

/** A place that names a function, and the function. */
export interface NamedFunction extends ScriptPlace {
  from: BundledScriptOrigin;
}

/** The functions a document names. A script that is text is none. */
export function functionsOf(doc: Document | undefined): NamedFunction[] {
  return (doc ? placesOf(doc) : []).flatMap((place) => {
    const { handler } = place.holder;
    if (typeof handler !== 'string') return [];
    const at = handler.lastIndexOf('#');
    return [{ ...place, from: { file: handler.slice(0, at), name: handler.slice(at + 1) } }];
  });
}

const sourceIn = ({ body }: Value): string | undefined => {
  const script = body as { language?: unknown; source?: unknown } | undefined;
  return script?.language === 'js' && typeof script.source === 'string' ? script.source : undefined;
};

/** The place `key` of a stored item: undefined when the item has none, and `source` is undefined when the place holds no script. */
export function storedScript(item: Pick<StoredItem, 'type' | 'name' | 'body'> | undefined, key: string): { source: string | undefined } | undefined {
  const place = item && placesOf({ type: item.type, name: item.name, value: item.body }).find((place) => place.key === key);
  return place && { source: sourceIn(place.holder) };
}

function withHolder(value: unknown, [step, ...rest]: Path, holder: Value): unknown {
  if (step === undefined) return holder;
  if (Array.isArray(value)) return value.map((el, i) => (i === step ? withHolder(el, rest, holder) : el));
  return { ...(value as Value), [step]: withHolder((value as Value)[step], rest, holder) };
}

/** The stored form of a definition: each function it names as the script that `sourceOf` has for its place. */
export function storedForm<D extends Document>(doc: D, sourceOf: (key: string) => string): D {
  const value = functionsOf(doc).reduce<unknown>((value, { key, path, holder }) => {
    const { handler: _handler, capabilities, memoryMb, timeoutMs, ...rest } = holder;
    const limit = timeoutMs === undefined ? {} : { timeoutMs };
    const body = { language: 'js', source: sourceOf(key), capabilities, ...limit, ...(memoryMb === undefined ? {} : { memoryMb }) };
    return withHolder(value, path, { ...rest, ...(doc.type === 'hook' ? limit : {}), body });
  }, doc.value);
  return { ...doc, value: value as Value };
}

/** A stored definition in the form of the file that `written` is read from: a script whose place names a function there is left out. */
export function fileForm(stored: Document, written: Document): Value {
  const now = new Map(placesOf(stored).map((place) => [place.key, place]));
  return functionsOf(written).reduce<unknown>((value, { key, from }) => {
    const place = now.get(key);
    // A step that is gone, or that runs something else now, is a change of the flow.
    if (!place || (stored.type === 'flow' && sourceIn(place.holder) === undefined)) return value;
    const { body, ...rest } = place.holder;
    const { capabilities = [], memoryMb, timeoutMs } = (body ?? {}) as Value;
    return withHolder(value, place.path, {
      ...rest,
      handler: handlerValue(from),
      capabilities,
      ...(memoryMb === undefined ? {} : { memoryMb }),
      ...(stored.type === 'hook' || timeoutMs === undefined ? {} : { timeoutMs }),
    });
  }, stored.value) as Value;
}

export interface MadeScript {
  source: string;
  /** Its source map, whose `sources` are relative to the package's folder. */
  map: string;
  bundled: BundledHandler;
}

export interface MadeScripts {
  /** By the place that names the function: `hook/check_days`, `flow/count_days/compute`. */
  scripts: Map<string, MadeScript>;
  /** Why a script could not be made, complete on its own, by the same key. */
  refusals: Array<{ key: string; message: string }>;
  /** What is said about one that could. */
  remarks: string[];
}

/** Bundle each function that a document names. Reads `packageDir/logic/` and runs nothing of it. */
export async function makeScripts(packageDir: string, docs: ReadonlyMap<string, Document>): Promise<MadeScripts> {
  const made: MadeScripts = { scripts: new Map(), refusals: [], remarks: [] };
  // The bundler looks a function up by its identity. Nothing is loaded here, so each stands for one.
  const exports = new Map<unknown, LogicExport>();
  const wanted: Record<'hooks' | 'actions' | 'flowSteps', Value[]> = { hooks: [], actions: [], flowSteps: [] };
  const origins = new Map<string, BundledScriptOrigin>();
  for (const [doc, { key, holder, step, from }] of [...docs.values()].flatMap((doc) => functionsOf(doc).map((named) => [doc, named] as const))) {
    const second = ['body', ...(step === undefined ? [] : ['function'])].find((other) => holder[other] !== undefined);
    const wrong = second ? `It holds a \`${second}\` and a \`handler\`: keep one of them.`
      : !Array.isArray(holder.capabilities) ? `Add \`capabilities\` beside \`handler\`, for example \`capabilities: ['${step === undefined ? 'api.read' : 'log'}']\`, or \`capabilities: []\` when the script uses nothing.`
        : !existsSync(join(packageDir, from.file)) ? `It names \`${from.name}\` in \`${from.file}\`, and there is no such file.` : undefined;
    if (wrong) {
      made.refusals.push({ key, message: wrong });
      continue;
    }
    const handler = (): void => undefined;
    exports.set(handler, { file: join(packageDir, from.file), name: from.name });
    origins.set(key, from);
    if (step === undefined) wanted[doc.type === 'hook' ? 'hooks' : 'actions'].push({ ...holder, handler });
    else wanted.flowSteps.push({ ...holder, name: `${doc.name}/${step}`, handler });
  }
  if (exports.size === 0) return made;

  const keyOf = ({ slot, name }: { slot: string; name: string }): string => `${slot}/${JSON.parse(name) as string}`;
  const { bundling } = await bundleHandlers(wanted, join(packageDir, 'index.ts'), exports, SYNCED_PACKAGE_LAYOUT);
  for (const bundled of bundling.bundled) {
    const key = keyOf(bundled);
    const text = sourceIn(bundled.definition as Value)!;
    const map = JSON.parse(bundled.map) as { mappings: string };
    made.scripts.set(key, {
      source: `${bundledScriptHeader(origins.get(key)!)}\n${text}`,
      map: JSON.stringify({ ...map, mappings: `;${map.mappings}` }),
      bundled,
    });
  }
  for (const refusal of bundling.refusals) made.refusals.push({ key: keyOf(refusal), message: refusal.message });
  made.remarks.push(...bundling.warnings.map(({ message }) => message));
  return made;
}

/** The folder of the source maps of what this machine pushed. `os locate` reads it. */
export const pushedMapsFolder = (projectRoot: string): string => join(projectRoot, '.objectstack', 'sync', 'body-maps');

export function writePushedMaps(projectRoot: string, id: string, { scripts }: MadeScripts): void {
  if (scripts.size === 0) return;
  const folder = pushedMapsFolder(projectRoot);
  mkdirSync(folder, { recursive: true });
  for (const { source, map } of scripts.values()) {
    const { sources, ...rest } = JSON.parse(map) as { sources: string[] };
    writeFileSync(join(folder, `${bodyChecksum(source)}.json`), JSON.stringify({ ...rest, sources: sources.map((file) => (file.startsWith('logic/') ? `packages/${id}/${file}` : file)) }));
  }
}
