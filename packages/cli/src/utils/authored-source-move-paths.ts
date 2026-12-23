// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` — the paths an applied entry spells in its `from`
 * and `to` text, read for the planner of `authored-source-codemod.ts`.
 *
 * A conversion that moves content to another place of the stack reports it at
 * one end and names the other only in that text. The planner ties both ends to
 * the entry, so they are written together or not at all: `moveDestination`
 * reads the end the content went to, {@link moveSource} the end it came from.
 */

import type { MigrationApplication } from '@objectstack/spec/migrations';
import type { Segment } from './authored-source-codemod.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function valueAt(node: unknown, seg: Segment): unknown {
  if (typeof seg === 'number') return Array.isArray(node) ? node[seg] : undefined;
  return isPlainObject(node) ? node[seg] : undefined;
}

/** One step of a path as an entry's text spells it; `{ name }` is the element of that name. */
export type PathStep = string | number | { name: string };

/** The longest path `text` starts with, and the offset it ends at; `null` when it is not an absolute path of two steps. */
export function readPathText(text: string): { steps: PathStep[]; end: number } | null {
  const steps: PathStep[] = [];
  const token = /\[(\d+)\]|\['([^']*)'\]|\["([^"]*)"\]|\[name=([^\]]+)\]|(^|\.)([A-Za-z_$][\w$-]*)/y;
  let at = 0;
  while (at < text.length) {
    token.lastIndex = at;
    const m = token.exec(text);
    if (!m) break;
    if (m[1] !== undefined) steps.push(Number(m[1]));
    else if (m[2] !== undefined || m[3] !== undefined) steps.push((m[2] ?? m[3])!);
    else if (m[4] !== undefined) steps.push({ name: m[4] });
    else steps.push(m[6]!);
    at = token.lastIndex;
  }
  return steps.length < 2 || typeof steps[0] !== 'string' ? null : { steps, end: at };
}

/** The concrete path `steps` lead to in `stack`, from the body the entry belongs to; `null` where they lead nowhere. */
export function resolvePathSteps(
  application: Pick<MigrationApplication, 'path'>,
  steps: readonly PathStep[],
  stack: unknown,
): Segment[] | null {
  const body = /^packages\[(\d+)\]\.manifest(?:\.|$)/.exec(application.path);
  const path: Segment[] = body ? ['packages', Number(body[1]), 'manifest'] : [];
  let node = path.reduce(valueAt, stack);
  for (const step of steps) {
    if (typeof step === 'object') {
      const index = Array.isArray(node) ? node.findIndex((el) => isPlainObject(el) && el.name === step.name) : -1;
      if (index < 0) return null;
      path.push(index);
    } else {
      path.push(step);
    }
    node = valueAt(node, path[path.length - 1]!);
    if (node === undefined) return null;
  }
  return path;
}

/**
 * Where an entry that MOVES content to another place of the stack took it from,
 * read from its `from` (the concrete path in the stack the chain started from),
 * or `null`. The mirror of `moveDestination`, for the entries reported at
 * their destination: `objects[0].relatedLists` with a `from` of
 * `objects[11].fields.account.relatedListTitle: "Invoices"`.
 *
 * No path rule ties the source's removal to such an entry, and a change no
 * entry explains is never written. So the destination used to be written while
 * the source stayed: the content stood in both places, the re-run converted
 * the source again under a path no written entry carries, and the command
 * restored every file (#42736).
 *
 * `from` names a source only when it is spelled `PATH: VALUE`, PATH an ABSOLUTE
 * path of at least two steps (the spelling `moveDestination` reads) that
 * leads to a value in the stack the chain started from which the chain changed
 * (`changed`, asked with that path). Anything else names none; as there, a wrong
 * reading can only join two edits into one unit.
 */
export function moveSource(
  application: Pick<MigrationApplication, 'path' | 'from'>,
  normalized: unknown,
  changed: (path: readonly Segment[]) => boolean,
): Segment[] | null {
  const read = readPathText(application.from);
  if (!read || !application.from.startsWith(': ', read.end)) return null;
  const path = resolvePathSteps(application, read.steps, normalized);
  return path !== null && changed(path) ? path : null;
}
