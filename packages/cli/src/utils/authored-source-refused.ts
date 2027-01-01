// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta`: which `define*` calls still refuse their definition once
 * the chain has migrated it.
 *
 * The authored-source load (`config.ts`) makes every helper tolerant, and the
 * command's verdict is the stack schema's. For most helpers the two agree: the
 * helper is that schema's parse and nothing more. `defineSeed` and
 * `defineStack` also hold rules the stack schema cannot see (a record key the
 * object has no field for, a dataset that depends on itself, two entries under
 * one name), so a stack can read as valid while the app still does not load.
 * The generated shim records a refused call of those two, and the real helper
 * is asked again about the migrated definition. What it still refuses is
 * counted by the text report and listed by `--json` as `helperRefusals`.
 *
 * `defineView` holds one such rule too (a container with no view in it). It is
 * not asked again: the form move of protocol 19 reads the objects beside a
 * view, so a view migrated alone is not the view the run migrated.
 */

import { dirname, relative, sep } from 'node:path';
import { formatZodError } from '@objectstack/spec';
import { isRawZodError } from './config-load-refusal.js';

type Stack = Record<string, unknown>;

/** One refused call, as the shim records it. */
interface RefusedCall {
  /** The `define*` helper that was called. */
  readonly helper: string;
  /** The call's stack trace, from the caller up. */
  readonly calledFrom?: string;
  /** A stack the chain can migrate that holds the definition. */
  readonly stack: Stack;
  /** The real helper over the migrated stack: it throws when it still refuses. */
  readonly again: (migrated: Stack) => unknown;
  /** Where the call is written; set once the config has loaded ({@link locateRefusedCalls}). */
  place?: () => Place | undefined;
}

/** An authored file (absolute) and a 1-based line in it. */
interface Place {
  readonly file: string;
  readonly line: number;
}

/** One definition its own helper still refuses after the chain: an entry of the `--json` field `helperRefusals`. */
export interface HelperRefusal {
  /** The `define*` helper that refuses it. */
  readonly helper: string;
  /**
   * The file that calls the helper, relative to the project. Absent, with
   * `line`, when the call cannot be traced to a file on disk.
   */
  readonly file?: string;
  /** 1-based line of the call, in the file as it was before a `--write`. */
  readonly line?: number;
  /** Why, in the helper's own words. */
  readonly reason: string;
}

/** The bundled config is a module graph of its own, so the record crosses on a global symbol, for one load. */
const RECORD = Symbol.for('objectstack:authored-source/refused-calls');
const slot = globalThis as { [RECORD]?: RefusedCall[] };

/** What the shim calls to record a {@link RefusedCall}. */
export const REFUSED_CALL_PRELUDE =
  `const __recordRefused = (refused) => globalThis[Symbol.for(${JSON.stringify(RECORD.description)})]?.push(refused);`;

/** Run one authored-source load, and return the refused calls it met beside its result. */
export async function withRefusedCalls<T>(load: () => Promise<T>): Promise<{ loaded: T; refused: readonly RefusedCall[] }> {
  const refused = (slot[RECORD] = []);
  try {
    return { loaded: await load(), refused };
  } finally {
    delete slot[RECORD];
  }
}

/** Give every call recorded by the running load the way back to its authored line; `locate` runs only for one that is reported. */
export function locateRefusedCalls(locate: (stack: string | undefined) => Place | undefined): void {
  for (const call of slot[RECORD] ?? []) call.place = () => locate(call.calledFrom);
}

/** The definitions of `refused` the real helper still refuses after `migrate`, the run's own chain. */
export function stillRefused(
  refused: readonly RefusedCall[],
  migrate: (stack: Stack) => Stack,
  configPath: string,
): HelperRefusal[] {
  return refused.flatMap(({ helper, stack, again, place }) => {
    const migrated = migrate(stack);
    try {
      again(migrated);
      return [];
    } catch (error) {
      const at = place?.();
      return [{
        helper,
        ...(at ? { file: projectPath(at.file, configPath), line: at.line } : {}),
        reason: reasonOf(helper, error),
      }];
    }
  });
}

/** `file` as the `write` outcome names one: relative to the config's directory, with `/`. */
function projectPath(file: string, configPath: string): string {
  return relative(dirname(configPath), file).split(sep).join('/');
}

function reasonOf(helper: string, error: unknown): string {
  if (isRawZodError(error)) {
    return formatZodError(error as unknown as Parameters<typeof formatZodError>[0], `${helper} validation failed`);
  }
  return error instanceof Error ? error.message : String(error);
}
