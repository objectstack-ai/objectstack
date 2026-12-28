// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** One block of code that is in more than one place. The shape is `os lint`'s issue. */
export interface RepeatedCode {
  severity: 'suggestion';
  rule: 'repeated-code';
  message: string;
  /** The first place, `FILE:LINE`, relative to the config's directory. */
  path: string;
  fix: string;
  /** Every place, spelled as `path` is. */
  places: string[];
}

/** Fewer equal lines than this are no finding: short code looks alike without being a copy. */
const MIN_LINES = 5;
/** How many places the sentence names; `places` has them all. */
const NAMED_PLACES = 3;

interface Line {
  /** What the line holds without comments and layout. */
  text: string;
  place: string;
}

/**
 * The lines of `file` that are inside a function body, in order. A comment, an
 * import and a line of brackets only are left out; so is everything outside a
 * function: two views or two flows that look alike are no copied code.
 */
function codeLines(file: string, name: string): Line[] {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const lines = new Map<number, string>();
  const visit = (node: ts.Node, inFunction: boolean): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(source);
    if (children.length > 0) {
      const body = ts.isFunctionLike(node) ? (node as ts.FunctionLikeDeclaration).body : undefined;
      for (const child of children) visit(child, inFunction || child === body);
      return;
    }
    if (!inFunction) return;
    const first = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
    node.getText(source).split('\n').forEach((text, i) => {
      lines.set(first + i, `${lines.get(first + i) ?? ''} ${text.trim()}`);
    });
  };
  visit(source, false);
  return [...lines]
    .filter(([, text]) => /\w/.test(text))
    .sort(([a], [b]) => a - b)
    .map(([line, text]) => ({ text, place: `${name}:${line + 1}` }));
}

/**
 * The blocks of five lines or more that are equal in two places or more of the
 * app's own TypeScript, the largest first. No line is in two findings: the
 * block with the most places is taken first and grown while all its places
 * stay equal, so a function pasted into 54 files is one finding.
 *
 * It reads the files that the config loads, so a test is not among them. A body
 * written as text is a string here, and is not compared.
 *
 * @param configPath absolute path of the config that was loaded
 * @param loadedFiles `LoadedConfig.loadedFiles` from the same load
 */
export function findRepeatedCode(configPath: string, loadedFiles: readonly string[]): RepeatedCode[] {
  const root = path.dirname(configPath);
  const lines: (Line | undefined)[] = [];
  for (const file of [...loadedFiles].sort()) {
    const name = path.relative(root, file).split(path.sep).join('/');
    if (!name.startsWith('src/') || !/\.tsx?$/.test(name) || name.endsWith('.d.ts')) continue;
    // The gap keeps a block from running on into the next file.
    lines.push(...codeLines(file, name), undefined);
  }

  const windows = new Map<string, number[]>();
  for (let start = 0; start + MIN_LINES <= lines.length; start++) {
    const window = lines.slice(start, start + MIN_LINES);
    if (window.includes(undefined)) continue;
    const key = window.map((line) => line!.text).join('\n');
    windows.set(key, [...(windows.get(key) ?? []), start]);
  }

  const taken = new Set<number>();
  const blocks: { length: number; starts: number[] }[] = [];
  for (const candidates of [...windows.values()].sort((a, b) => b.length - a.length)) {
    const starts: number[] = [];
    for (const start of candidates) {
      const free = Array.from({ length: MIN_LINES }, (_, i) => start + i).every((at) => !taken.has(at));
      if (free && start >= (starts.at(-1) ?? -MIN_LINES) + MIN_LINES) starts.push(start);
    }
    if (starts.length < 2) continue;
    // Offsets from each start; a place must also stay clear of the one before it.
    let [from, to] = [0, MIN_LINES];
    const equalAt = (offset: number): boolean => {
      const text = lines[starts[0] + offset]?.text;
      return text !== undefined && starts.every((start) => lines[start + offset]?.text === text && !taken.has(start + offset));
    };
    const apart = (length: number): boolean => starts.every((start, i) => i === 0 || start - starts[i - 1] >= length);
    while (apart(to - from + 1) && equalAt(to)) to++;
    while (apart(to - from + 1) && equalAt(from - 1)) from--;
    for (const start of starts) for (let at = start + from; at < start + to; at++) taken.add(at);
    blocks.push({ length: to - from, starts: starts.map((start) => start + from) });
  }

  return blocks
    .sort((a, b) => b.length * b.starts.length - a.length * a.starts.length)
    .map(({ length, starts }) => {
      const places = starts.map((start) => lines[start]!.place);
      const more = places.length - NAMED_PLACES;
      return {
        severity: 'suggestion',
        rule: 'repeated-code',
        message:
          `the same ${length} lines of code are in ${places.length} places: ` +
          `${places.slice(0, NAMED_PLACES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
        path: places[0],
        fix: 'write them once as a function in src/logic/ and import it in each place; what the `handler` of a hook, an action or a job names there is bundled with its imports',
        places,
      };
    });
}
