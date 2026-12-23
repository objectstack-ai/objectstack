// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The grader the cases already declare, applied mechanically: an answer
 * passes when every `must_contain` token appears in it, every
 * `must_contain_any` group has at least one of its tokens in it, no
 * `must_not_contain` token does, and no `must_not_contain_in_code` token
 * appears inside its fenced code. A token is matched as a literal,
 * case-sensitive substring of the answer text — the tokens are code
 * spellings (`$icontains`, `engine.find('account'`), where case is meaning.
 * No model judges an answer, and nothing is normalised.
 *
 * The any-of form is for a case whose correct answers do not share one
 * literal: each group lists the spellings a correct answer may use for one
 * thing, and the groups are all required, so `[[a, b], [c]]` reads
 * "(`a` or `b`) and `c`".
 *
 * The in-code form is for a spelling a wrong answer writes in its code and a
 * right one names in its prose, to say it is refused. {@link fencedCode} says
 * what counts as code.
 */

export interface GradeAssertions {
  mustContain: readonly string[];
  mustNotContain: readonly string[];
  /** `must_contain_any` groups; absent ⇒ none. */
  mustContainAny?: ReadonlyArray<readonly string[]>;
  /** `must_not_contain_in_code` tokens; absent ⇒ none. */
  mustNotContainInCode?: readonly string[];
}

export interface GradeResult {
  pass: boolean;
  /** `must_contain` tokens the answer lacks, in the case's order. */
  missing: string[];
  /** `must_not_contain` tokens the answer carries, in the case's order. */
  forbidden: string[];
  /**
   * `must_contain_any` groups with none of their tokens in the answer, each
   * group whole and in the case's order. Present only when a group is unmet.
   */
  unmetAny?: string[][];
  /**
   * `must_not_contain_in_code` tokens the answer's fenced code carries, in the
   * case's order. Present only when there is one.
   */
  forbiddenInCode?: string[];
}

/** A line that opens a fence, after any indent, `>` or list marker (`- `, `1. `); its group is the fence. */
const FENCE_OPEN = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(?:(`{3,})[^`]*$|(~{3,}))/;
/** A line that holds a fence and nothing else, after any indent or `>`. */
const FENCE_LINE = /^[\s>]*(`{3,}|~{3,})\s*$/;

/**
 * The answer's code: the lines inside each fenced block, one string per block.
 *
 * A block opens at a line that starts with three or more backticks or tildes,
 * with or without a language, and closes at the next line holding only the same
 * character, at least as many times. One left open runs to the end of the
 * answer. The fence lines are not code. A block's lines are kept as written.
 *
 * An inline code span is not code: it is where a right answer names what to
 * avoid ("an aggregate takes no `orderBy: [...]`"), so counting it would refuse
 * what this form exists to accept. Nor is an indented block, which reads the
 * same as text nested in a list. Pure.
 */
export function fencedCode(answer: string): string[] {
  const blocks: string[] = [];
  let fence: string | undefined;
  let body: string[] = [];
  for (const line of answer.split('\n')) {
    if (fence === undefined) {
      const open = FENCE_OPEN.exec(line);
      fence = open?.[1] ?? open?.[2];
      continue;
    }
    const close = FENCE_LINE.exec(line)?.[1];
    if (close !== undefined && close[0] === fence[0] && close.length >= fence.length) {
      blocks.push(body.join('\n'));
      fence = undefined;
      body = [];
    } else body.push(line);
  }
  if (fence !== undefined) blocks.push(body.join('\n'));
  return blocks;
}

export type Grader = (answer: string, assertions: GradeAssertions) => GradeResult;

export const gradeAnswer: Grader = (answer, { mustContain, mustNotContain, mustContainAny = [], mustNotContainInCode = [] }) => {
  const missing = mustContain.filter((t) => !answer.includes(t));
  const forbidden = mustNotContain.filter((t) => answer.includes(t));
  const unmetAny = mustContainAny.filter((group) => !group.some((t) => answer.includes(t))).map((group) => [...group]);
  const code = mustNotContainInCode.length ? fencedCode(answer) : [];
  const forbiddenInCode = mustNotContainInCode.filter((t) => code.some((block) => block.includes(t)));
  return {
    pass: missing.length === 0 && forbidden.length === 0 && unmetAny.length === 0 && forbiddenInCode.length === 0,
    missing,
    forbidden,
    ...(unmetAny.length ? { unmetAny } : {}),
    ...(forbiddenInCode.length ? { forbiddenInCode } : {}),
  };
};
