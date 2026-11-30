// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SegmenterFallbackReason } from '@objectstack/spec/contracts';

/** The part of a dictionary segmenter the service calls: a cut with the HMM off. */
export interface DictionarySegmenter {
  /** The segmenter's name, for `status()` and the boot log (e.g. `'jieba'`). */
  readonly name: string;
  /** Cut `text` into words, in order, every character kept. */
  cut(text: string): string[];
}

/** The outcome of one load: a segmenter, or why there is none. */
export type SegmenterLoad =
  | { ok: true; segmenter: DictionarySegmenter }
  | { ok: false; reason: SegmenterFallbackReason; error: string };

/** How the service loads its dictionary segmenter; tests hand in their own. */
export type SegmenterLoader = () => Promise<SegmenterLoad>;

/**
 * Which jieba cut the service uses for a Han span. `cut` gives each span once,
 * as its most likely words; `cutForSearch` adds the shorter words inside a
 * long one (住宿费 → 住宿, 宿费, 住宿费). Chosen by measured keyword-only hit@3
 * on the service's fixture (`fixture.test.ts`), which pins the choice.
 */
export type JiebaCutMode = 'cut' | 'cutForSearch';
export const JIEBA_CUT_MODE: JiebaCutMode = 'cut';

interface JiebaInstance {
  cut(sentence: string, hmm?: boolean): string[];
  cutForSearch(sentence: string, hmm?: boolean): string[];
}
interface JiebaModule {
  Jieba: { withDict(dict: Uint8Array): JiebaInstance };
}
interface JiebaDictModule {
  dict: Uint8Array;
}

/** The module ids the loader imports; their absence is `not_installed`. */
const JIEBA_MODULES = ['@node-rs/jieba', '@node-rs/jieba/dict.js'];

/**
 * Is `e` the module loader saying the package itself is not there, as opposed
 * to the package failing while it loads (the native binding of this platform
 * missing, a dictionary that does not parse)? Only a not-found error that
 * names one of the loader's own module ids is "not installed": the jieba
 * package reports a missing platform binary with an error of its own.
 */
export function isNotInstalled(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') return false;
  const message = e instanceof Error ? e.message : String(e);
  return JIEBA_MODULES.some((id) => message.includes(`'${id}'`) || message.includes(`"${id}"`));
}

/** Read a CommonJS module's export through `import()`, whichever way the host exposes it. */
function cjsExports<T>(mod: unknown): T {
  const m = mod as { default?: unknown };
  return (m.default && typeof m.default === 'object' ? m.default : mod) as T;
}

/**
 * Load `@node-rs/jieba` with its default dictionary, once: one read-only
 * instance for the process, with the HMM off (it guesses words a dictionary
 * does not hold, and invents some, such as 能付 and 黑后).
 */
export function jiebaLoader(mode: JiebaCutMode = JIEBA_CUT_MODE): SegmenterLoader {
  return async () => {
    try {
      const { Jieba } = cjsExports<JiebaModule>(await import('@node-rs/jieba'));
      const { dict } = cjsExports<JiebaDictModule>(await import('@node-rs/jieba/dict.js'));
      const jieba = Jieba.withDict(dict);
      const cut = mode === 'cut' ? (text: string) => jieba.cut(text, false) : (text: string) => jieba.cutForSearch(text, false);
      return { ok: true, segmenter: { name: 'jieba', cut } };
    } catch (e) {
      return {
        ok: false,
        reason: isNotInstalled(e) ? 'not_installed' : 'load_failed',
        error: e instanceof Error ? e.message : String(e),
      };
    }
  };
}
