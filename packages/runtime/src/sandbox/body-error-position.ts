// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where in its own text a hook, action or job body failed, for the server log.
 *
 * The engine's stack never leaves the runner. A body can write any text into
 * `e.stack`, and a function's name can hold data, so only line and column
 * numbers are read out of it, and only those inside the body's own text.
 *
 * They are kept beside the error, never on it: a caller is answered from an
 * error's message and fields, a stored run keeps its message, and a serialiser
 * walks its properties. None of them can carry what is not there. The one
 * reader is the log line `body-runner.ts` writes when a body throws.
 */

import { faultCauseChain } from '@objectstack/types';

import { bodyChecksum, sourcePlaces } from './body-source-map.js';
import type { ScriptOrigin } from './script-runner.js';

/** The file name a body is evaluated under, so its frames are told from the runner's own scripts. */
export const BODY_FILENAME = 'body.js';

/** How many frames a position keeps: the failing line and the calls that led to it. */
const MAX_FRAMES = 5;

const MAX_SOURCE_LINE = 160;

/** A place in a body's text, from 1, its column in UTF-16 units, as an editor and a source map count. */
interface Frame {
  line: number;
  column: number;
}

/** The body it belongs to, and where it failed, innermost call first. */
export interface BodyErrorPosition {
  kind: ScriptOrigin['kind'];
  name: string;
  frames: Frame[];
}

/** A body's text inside the script it runs as. Lines and columns are the engine's: from 1, in characters. */
export interface BodyPlacement {
  lines: string[];
  firstLine: number;
  firstColumn: number;
}

/** Find `source` in `script`, which holds the function expression `expressionOf` built around it. */
export function placeBody(script: string, expressionOf: (source: string) => string, source: string): BodyPlacement {
  const opening = expressionOf('\0').indexOf('\0');
  const before = script.slice(0, script.indexOf(expressionOf(source)) + opening).split('\n');
  return { lines: source.split('\n'), firstLine: before.length, firstColumn: [...before[before.length - 1]].length + 1 };
}

const FRAME = new RegExp(`(?:\\(|at )${BODY_FILENAME.replace('.', '\\.')}:(\\d+):(\\d+)\\)?$`);

/**
 * The frames of an engine stack that lie inside the body, in the body's own
 * lines and columns. The engine counts a column in characters. It is turned
 * into UTF-16 units here, where the text is at hand: `os locate` reads the
 * place out of a log and has the source map alone.
 */
export function framesInBody(stack: unknown, { lines, firstLine, firstColumn }: BodyPlacement): Frame[] {
  const frames: Frame[] = [];
  for (const text of typeof stack === 'string' ? stack.split('\n') : []) {
    const match = FRAME.exec(text);
    if (!match) continue;
    const line = Number(match[1]) - firstLine + 1;
    const column = Number(match[2]) - (line === 1 ? firstColumn - 1 : 0);
    // The wrapper closes and calls the body after its last line.
    const characters = [...(lines[line - 1] ?? '')];
    if (column < 1 || column > characters.length) continue;
    frames.push({ line, column: characters.slice(0, column - 1).join('').length + 1 });
    if (frames.length === MAX_FRAMES) break;
  }
  return frames;
}

/** Where the compiler stopped. A body that ends too early stops it in the wrapper, which reads as the body's end. */
export function compileFrame(stack: unknown, placement: BodyPlacement): Frame[] {
  const { lines, firstLine } = placement;
  const inside = framesInBody(stack, placement);
  if (inside.length > 0) return inside.slice(0, 1);
  const last = lines.length;
  const stoppedAt = Number(FRAME.exec(String(stack).split('\n')[0])?.[1]) - firstLine + 1;
  return stoppedAt >= last ? [{ line: last, column: lines[last - 1].length + 1 }] : [];
}

const positions = new WeakMap<object, BodyErrorPosition>();

export function rememberBodyErrorPosition(err: unknown, position: BodyErrorPosition | undefined): void {
  if (typeof err === 'object' && err !== null && position && position.frames.length > 0) positions.set(err, position);
}

export function bodyErrorPositionOf(err: unknown): BodyErrorPosition | undefined {
  return typeof err === 'object' && err !== null ? positions.get(err) : undefined;
}

const withCallers = ([failed, ...callers]: string[]): string =>
  `${failed}${callers.length > 0 ? ` (called from ${callers.join('; ')})` : ''}`;

/**
 * What the log line of a failed body says about the place: `at`, and the start
 * of the text's `checksum`, by which `os locate` finds the source map of a
 * bundled body. In development also the text of that line, because the build
 * lifts a handler out of its file and the body's line 3 is not the file's, and
 * for a bundled body the file and line themselves, in `source`.
 *
 * Empty for an error with no position of THIS body: an engine error an outer
 * body let through still holds the place in the inner one.
 */
export function bodyErrorPositionFields(
  err: unknown,
  origin: { kind: ScriptOrigin['kind']; name: string },
  source: string,
): { at?: string; source?: string; sourceLine?: string; checksum?: string } {
  const position = bodyErrorPositionOf(err);
  if (!position || position.kind !== origin.kind || position.name !== origin.name) return {};
  const { frames } = position;
  const at = `${origin.kind} '${origin.name}' ${withCallers(frames.map(({ line, column }) => `line ${line}, column ${column}`))}`;
  const checksum = bodyChecksum(source).slice(0, 12);
  if (process.env.NODE_ENV !== 'development') return { at, checksum };
  const written = sourcePlaces(source, frames);
  const text = source.split('\n')[frames[0].line - 1]?.trim();
  // A cause's text is what the fault log prints, credentials withheld: the same rule for this text.
  const [shown] = text ? faultCauseChain({ cause: text }) : [];
  return {
    at,
    ...(written.length > 0 ? { source: withCallers(written) } : {}),
    ...(shown ? { sourceLine: shown.message.slice(0, MAX_SOURCE_LINE) } : {}),
    checksum,
  };
}
