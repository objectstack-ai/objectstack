// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A tool output as the JSON value it carries — the one reading every grader of a recorded tool call shares
 * (`refusalOf` and the run grader's readings, the dataset grader, the runner's `observe`).
 *
 * Three readings, in order, the first that parses wins:
 *   1. the whole text;
 *   2. the text from its first `{` to the end (a prefix before the body);
 *   3. the balanced object that starts at its first `{` (a note after the body). The agent CLI appends a note
 *      after the door's JSON when the agent called a tool without loading its schema first ("This tool's input
 *      schema was not in your prompt when you called it…"); the body before it is the door's answer, read as
 *      when the note is absent.
 *
 * A non-string output is its own value; `undefined` when no reading parses.
 */
export function outputJson(output: unknown): unknown {
  if (typeof output !== 'string') return output;
  const start = output.indexOf('{');
  for (const text of [output, output.slice(Math.max(0, start)), leadingObject(output, start)]) {
    if (text === undefined) continue;
    try {
      return JSON.parse(text);
    } catch {
      // the next reading
    }
  }
  return undefined;
}

/**
 * The text of the balanced `{…}` that opens at `start`, scanned by brace depth outside JSON strings (a brace or a
 * quote inside a string, or an escaped quote, does not count); `undefined` when there is no `{` or it never closes.
 */
function leadingObject(text: string, start: number): string | undefined {
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return undefined;
}
