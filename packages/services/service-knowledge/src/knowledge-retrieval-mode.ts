// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A source's retrieval mode (ADR-0161, the dated note of 2026-11-30 under K8;
 * ruling 7270218011 on #38692, phase 1a): which mode a search of the source
 * runs, where that came from, and the refusal of a mode its adapter does not
 * run.
 *
 * ## The effective mode
 *
 * The source's declaration (`source.retrieval.mode`), else the adapter's
 * reported default (`capabilities.retrieval.default`). An adapter that
 * reports no modes is never told one: a source on it that declares none is
 * searched as before, and one that declares a mode is refused.
 *
 * ## The four refusal points
 *
 * A source that declares a mode its adapter does not list is refused, never
 * searched another way:
 *
 * 1. at an author's save (Studio, REST, an MCP draft): `400
 *    VALIDATION_ERROR`, listing the modes the adapter runs
 *    (`admitAuthoredSource`);
 * 2. at registration in code, only when its adapter already resolves — a
 *    store registers in its own `start()`, after a source registered at
 *    `init()`, so "not registered yet" is no verdict (AGENTS.md, startup
 *    registry reads) (`registerSource`). A published item (a package
 *    install, the stack's `knowledgeSources`) meets no save and is not
 *    refused by the loader: it is registered and indexed, and 3 and 4 hold
 *    it (`registerMetadataSource`);
 * 3. once after boot, at `error`, naming the source and the modes
 *    (`reportUnsupportedRetrieval`, beside `reportUnmountedAdapters`);
 * 4. on every search: the source is listed in `refused` with
 *    {@link RETRIEVAL_UNSUPPORTED_CODE}, as a source whose adapter is not
 *    mounted is (`planSearches`).
 *
 * Such a source still builds and syncs its index: the mode is read by search
 * alone, so changing it rebuilds nothing.
 */

import type { KnowledgeRetrievalMode, KnowledgeSource } from '@objectstack/spec/ai';
import type { IKnowledgeAdapter } from '@objectstack/spec/contracts';

/**
 * The code of a search refused because the source declares a mode its
 * adapter does not run: the code a source whose adapter is not mounted is
 * refused with, since in both the deployment cannot serve the source as
 * written (`503`).
 */
export const RETRIEVAL_UNSUPPORTED_CODE = 'SERVICE_UNAVAILABLE';

/** Where a search's effective mode came from. */
export type RetrievalModeOrigin = 'source' | 'adapter';

/** {@link resolveRetrievalMode}'s answer. */
export type RetrievalResolution =
  /** Searched in `mode`, from `from`; absent `mode`: the adapter reports no modes and none is declared. */
  | { refused: false; mode?: KnowledgeRetrievalMode; from?: RetrievalModeOrigin }
  /** The source declares `declared`, which the adapter does not list (`modes`; absent: it reports none). */
  | { refused: true; declared: KnowledgeRetrievalMode; modes?: readonly KnowledgeRetrievalMode[] };

/**
 * A source's retrieval as the operator reads it (the `index_status` entry's
 * `retrieval`): never in a search's answer to the caller.
 */
export interface KnowledgeRetrievalReading {
  /** The mode the source declares; absent: it declares none. */
  declared?: KnowledgeRetrievalMode;
  /** The mode its searches run; absent when refused, or when the adapter reports no modes and none is declared. */
  mode?: KnowledgeRetrievalMode;
  /** Where {@link mode} came from. */
  from?: RetrievalModeOrigin;
  /** The modes its adapter runs; absent: the adapter reports none (Studio shows "驱动未声明"). */
  modes?: readonly KnowledgeRetrievalMode[];
  /** Its adapter's default mode; absent with {@link modes}. */
  default?: KnowledgeRetrievalMode;
  /** Every search of it is refused with {@link RETRIEVAL_UNSUPPORTED_CODE}: it declares a mode its adapter does not run. */
  refused?: true;
}

/** {@link KnowledgeRetrievalReading} of `source` on `adapter`. */
export function readRetrieval(source: Pick<KnowledgeSource, 'source'>, adapter: IKnowledgeAdapter): KnowledgeRetrievalReading {
  const report = adapter.capabilities?.retrieval;
  const declared = declaredRetrievalMode(source);
  const resolved = resolveRetrievalMode(source, adapter);
  return {
    ...(declared === undefined ? {} : { declared }),
    ...(resolved.refused ? { refused: true as const } : {}),
    ...(!resolved.refused && resolved.mode !== undefined ? { mode: resolved.mode, from: resolved.from } : {}),
    ...(report === undefined ? {} : { modes: [...report.modes], default: report.default }),
  };
}

/** The mode `source` declares, if any (`retrieval: {}` declares none). */
export function declaredRetrievalMode(source: Pick<KnowledgeSource, 'source'>): KnowledgeRetrievalMode | undefined {
  return source.source?.retrieval?.mode;
}

/** The effective mode of a search of `source` on `adapter`, or the refusal (see the module header). */
export function resolveRetrievalMode(source: Pick<KnowledgeSource, 'source'>, adapter: IKnowledgeAdapter): RetrievalResolution {
  const report = adapter.capabilities?.retrieval;
  const declared = declaredRetrievalMode(source);
  if (declared === undefined) {
    return report === undefined ? { refused: false } : { refused: false, mode: report.default, from: 'adapter' };
  }
  if (report === undefined || !report.modes.includes(declared)) {
    return { refused: true, declared, ...(report === undefined ? {} : { modes: report.modes }) };
  }
  return { refused: false, mode: declared, from: 'source' };
}

/** The modes an adapter runs, as a sentence part: `'vector', 'keyword' and 'hybrid' (default 'hybrid')`, or that it reports none. */
export function adapterModesText(adapterId: string, modes: readonly KnowledgeRetrievalMode[] | undefined, byDefault?: KnowledgeRetrievalMode): string {
  if (modes === undefined || modes.length === 0) return `the store '${adapterId}' reports no retrieval modes, so a source on it may only leave \`retrieval.mode\` out`;
  const listed = modes.map((m) => `'${m}'`);
  const joined = listed.length === 1 ? listed[0] : `${listed.slice(0, -1).join(', ')} and ${listed[listed.length - 1]}`;
  return `the store '${adapterId}' runs ${joined}${byDefault === undefined ? '' : ` (default '${byDefault}')`}`;
}

/**
 * Why a source declaring `declared` is refused on `adapterId`, and what to
 * write: the rule, then the remedies. One text for every point; each point
 * puts its own subject before it and its own consequence after it.
 */
export function retrievalRefusalText(
  adapterId: string,
  declared: KnowledgeRetrievalMode,
  adapter: IKnowledgeAdapter,
): string {
  const report = adapter.capabilities?.retrieval;
  const remedies = report === undefined || report.modes.length === 0
    ? 'Remove `retrieval.mode`, or bind the source to a store that runs it'
    : `Write one of ${report.modes.map((m) => `'${m}'`).join(', ')} as \`retrieval.mode\`, or remove it for the store's default, or bind the source to a store that runs '${declared}'`;
  return (
    `its \`retrieval.mode\` is '${declared}', and ${adapterModesText(adapterId, report?.modes, report?.default)}; ` +
    `a source is never searched in a mode other than the one it declares. ${remedies}.`
  );
}
