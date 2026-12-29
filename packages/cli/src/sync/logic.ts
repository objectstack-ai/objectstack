// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2, D6] The functions in a syncable package's `logic/` folder that
 * its hooks and actions name in `handler`.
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
import type { Document } from './package-source.js';
import type { SyncedType } from './synced-types.js';

type Value = Record<string, unknown>;

/** The types whose definition may name a function, and the slot its script runs in. */
export const HANDLER_TYPES = ['hook', 'action'] as const satisfies readonly SyncedType[];
type HandlerType = (typeof HANDLER_TYPES)[number];

export const takesHandler = (type: SyncedType): type is HandlerType => (HANDLER_TYPES as readonly SyncedType[]).includes(type);

/** The value `handler` has where a file is read: the function's file and name, `logic/rules.ts#checkDays`. */
export const handlerValue = ({ file, name }: BundledScriptOrigin): string => `${file}#${name}`;

/** The function a document names, or undefined when its script, if any, is text. */
export function handlerOf(doc: Pick<Document, 'type' | 'value'> | undefined): BundledScriptOrigin | undefined {
  const handler = doc && takesHandler(doc.type) ? doc.value.handler : undefined;
  if (typeof handler !== 'string') return undefined;
  const at = handler.lastIndexOf('#');
  return { file: handler.slice(0, at), name: handler.slice(at + 1) };
}

/** The script of a stored hook or action, or undefined when it has none. */
export function scriptOf(body: Value | undefined): string | undefined {
  const script = body?.body as { language?: unknown; source?: unknown } | undefined;
  return script?.language === 'js' && typeof script.source === 'string' ? script.source : undefined;
}

/** The stored form of a definition that names a function, given the script made of it. */
export function storedForm<D extends Pick<Document, 'type' | 'value'>>(doc: D, source: string): D {
  const { handler: _handler, capabilities, memoryMb, timeoutMs, ...rest } = doc.value;
  const limit = timeoutMs === undefined ? {} : { timeoutMs };
  const body = { language: 'js', source, capabilities, ...limit, ...(memoryMb === undefined ? {} : { memoryMb }) };
  return { ...doc, value: { ...rest, ...(doc.type === 'hook' ? limit : {}), body } };
}

/** The file form of a stored definition, for a file that names a function. */
export function fileForm(type: SyncedType, stored: Value, handler: BundledScriptOrigin): Value {
  const { body, ...rest } = stored;
  const { capabilities = [], memoryMb, timeoutMs } = (body ?? {}) as Value;
  return {
    ...rest,
    handler: handlerValue(handler),
    capabilities,
    ...(memoryMb === undefined ? {} : { memoryMb }),
    ...(type === 'hook' || timeoutMs === undefined ? {} : { timeoutMs }),
  };
}

export interface MadeScript {
  source: string;
  /** Its source map, whose `sources` are relative to the package's folder. */
  map: string;
  bundled: BundledHandler;
}

export interface MadeScripts {
  /** By document key. */
  scripts: Map<string, MadeScript>;
  /** Why a script could not be made, complete on its own, by document key. */
  refusals: Array<{ key: string; message: string }>;
  /** What is said about one that could. */
  remarks: string[];
}

/** Bundle the function of each document that names one. Reads `packageDir/logic/` and runs nothing of it. */
export async function makeScripts(packageDir: string, docs: ReadonlyMap<string, Document>): Promise<MadeScripts> {
  const made: MadeScripts = { scripts: new Map(), refusals: [], remarks: [] };
  // The bundler looks a function up by its identity. Nothing is loaded here, so each stands for one.
  const exports = new Map<unknown, LogicExport>();
  const wanted: Record<`${HandlerType}s`, Value[]> = { hooks: [], actions: [] };
  for (const doc of docs.values()) {
    const from = handlerOf(doc);
    if (!from) continue;
    const wrong = doc.value.body !== undefined ? 'It holds a `body` and a `handler`: keep one of them.'
      : !Array.isArray(doc.value.capabilities) ? "Add `capabilities` beside `handler`, for example `capabilities: ['api.read']`, or `capabilities: []` when the script uses nothing."
        : !existsSync(join(packageDir, from.file)) ? `It names \`${from.name}\` in \`${from.file}\`, and there is no such file.` : undefined;
    if (wrong) {
      made.refusals.push({ key: `${doc.type}/${doc.name}`, message: wrong });
      continue;
    }
    const handler = (): void => undefined;
    exports.set(handler, { file: join(packageDir, from.file), name: from.name });
    wanted[`${doc.type as HandlerType}s`].push({ ...doc.value, handler });
  }
  if (exports.size === 0) return made;

  const keyOf = ({ slot, name }: { slot: string; name: string }): string => `${slot}/${JSON.parse(name) as string}`;
  const { bundling } = await bundleHandlers(wanted, join(packageDir, 'index.ts'), exports, SYNCED_PACKAGE_LAYOUT);
  for (const bundled of bundling.bundled) {
    const key = keyOf(bundled);
    const text = scriptOf(bundled.definition as Value)!;
    const map = JSON.parse(bundled.map) as { mappings: string };
    made.scripts.set(key, {
      source: `${bundledScriptHeader(handlerOf(docs.get(key))!)}\n${text}`,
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
