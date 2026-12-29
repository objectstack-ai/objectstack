// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171] The first line of a script that `os push` made from a function in
 * a syncable package's `logic/` folder. The script is stored as text, so this
 * line is what tells a person who opens it, and Studio, where it is written.
 * It is text like the rest: whoever may write a script may write this line, so
 * it is a pointer for a person and never evidence of where a script came from.
 */

/** The function a bundled script was made from. */
export interface BundledScriptOrigin {
  /** The file, relative to the package's folder: `logic/rules.ts`. */
  file: string;
  /** The name the file exports the function under. */
  name: string;
}

const HEADER = /^\/\/ Made by `os push` from (\S+) in (logic\/.+?)\. Edit it there: /;

/** The line, without a line end: one comment line, whatever the names hold. */
export function bundledScriptHeader({ file, name }: BundledScriptOrigin): string {
  return `// Made by \`os push\` from ${name} in ${file}. Edit it there: a change made here does not go back to that file.`.replace(/[\r\n\u2028\u2029]+/g, ' ');
}

/** The function that a script's first line names, or undefined when it has no such line. */
export function bundledScriptOrigin(source: unknown): BundledScriptOrigin | undefined {
  const [, name, file] = (typeof source === 'string' && HEADER.exec(source)) || [];
  return name !== undefined && file !== undefined ? { file, name } : undefined;
}
