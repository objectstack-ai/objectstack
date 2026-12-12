// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The comments `os migrate meta --write` dropped, named by the block they sat
 * in.
 *
 * The chain converts parsed values, and parsed values carry no comments. The
 * writer (`authored-source-codemod.ts`) splices text at node positions, so a
 * comment outside an edited site survives; one INSIDE a site it removes or
 * rewrites does not: a removed member takes its lines with it, a rewritten
 * value is spelled anew, and a moved item (the protocol-19 form move takes a
 * form out of a view block and writes it into `forms:`) is spelled anew at its
 * destination from the converted value. Carrying each comment to the right
 * place in a body spelled anew is a guess; naming what was dropped is not. So
 * after a write the command compares the comments of each written file before
 * and after, and lists every one the write took away under the written site it
 * sat in, for the author to copy back where it still applies.
 *
 * A comment is matched by its exact text, in order: an edit never reorders or
 * adds a comment, so the comments of the written file are a subsequence of
 * the file's comments before the write, and what the subsequence skips is what
 * was dropped. A dropped comment is put under the written site of its file
 * whose line is the nearest at or above it: every removed or rewritten span
 * starts on its site's line.
 */

import chalk from 'chalk';
import type TS from 'typescript';
import type { AuthoredSourceWritePlan } from './authored-source-codemod.js';

/** One comment a write dropped. */
export interface DroppedComment {
  /** 1-based line of the comment in the file as it was before the write. */
  line: number;
  /** The comment as written, delimiters included. */
  text: string;
}

/** The comments a write dropped from inside one written site. */
export interface DroppedCommentBlock {
  /** Project-relative path of the file. */
  file: string;
  /** The written site the comments sat in (absent when the file has none at or above them). */
  conversionId?: string;
  path?: string;
  /** 1-based line of the site in the file as it was before the write. */
  line?: number;
  comments: DroppedComment[];
}

/** Every comment of a TypeScript source, in order, by its position and text. */
function commentsOf(ts: typeof TS, fileName: string, text: string): Array<{ pos: number; text: string }> {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const seen = new Set<number>();
  const out: Array<{ pos: number; text: string }> = [];
  const add = (ranges: readonly TS.CommentRange[] | undefined) => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      out.push({ pos: range.pos, text: text.slice(range.pos, range.end) });
    }
  };
  // Every comment is trivia around some leaf token, the end-of-file token
  // included: leading trivia, or trailing trivia on the line the token ends
  // (`key: value, // note`), which the leading read of the next token skips.
  const visit = (node: TS.Node) => {
    const children = node.getChildren(sf);
    if (children.length === 0) {
      add(ts.getLeadingCommentRanges(text, node.pos));
      add(ts.getTrailingCommentRanges(text, node.end));
      return;
    }
    for (const child of children) visit(child);
  };
  visit(sf);
  return out.sort((a, b) => a.pos - b.pos);
}

/** 1-based line of an offset. */
function lineAt(text: string, pos: number): number {
  let line = 1;
  for (let i = 0; i < pos; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * The comments each rewritten file of `plan` lost, grouped by the written site
 * they sat in, in file then line order. Empty when nothing was dropped.
 */
export async function droppedComments(plan: AuthoredSourceWritePlan): Promise<DroppedCommentBlock[]> {
  if (plan.rewrites.length === 0) return [];
  const { default: ts } = await import('typescript');
  const blocks: DroppedCommentBlock[] = [];
  for (const rewrite of plan.rewrites) {
    const before = commentsOf(ts, rewrite.path, rewrite.before);
    const after = commentsOf(ts, rewrite.path, rewrite.after);
    const dropped: DroppedComment[] = [];
    let j = 0;
    for (const c of before) {
      if (j < after.length && after[j]!.text === c.text) {
        j++;
        continue;
      }
      dropped.push({ line: lineAt(rewrite.before, c.pos), text: c.text });
    }
    if (dropped.length === 0) continue;
    const sites = plan.written.filter((w) => w.file === rewrite.file).sort((a, b) => a.line - b.line);
    const byBlock = new Map<string, DroppedCommentBlock>();
    for (const comment of dropped) {
      const site = [...sites].reverse().find((w) => w.line <= comment.line);
      const key = site ? `${site.line}:${site.application.path}` : '';
      let block = byBlock.get(key);
      if (!block) {
        block = site
          ? { file: rewrite.file, conversionId: site.application.conversionId, path: site.application.path, line: site.line, comments: [] }
          : { file: rewrite.file, comments: [] };
        byBlock.set(key, block);
      }
      block.comments.push(comment);
    }
    blocks.push(...[...byBlock.values()].sort((a, b) => (a.line ?? 0) - (b.line ?? 0)));
  }
  return blocks;
}

/** The human face: each block whose comments the write dropped, and the comments. */
export function printDroppedComments(blocks: readonly DroppedCommentBlock[]): void {
  if (blocks.length === 0) return;
  const count = blocks.reduce((n, b) => n + b.comments.length, 0);
  console.log(chalk.bold(chalk.yellow(
    `  ${count} comment(s) dropped from ${blocks.length} block(s) — the write removed or re-spelled the code they `
    + 'sat in, and a moved item is written from its converted value, which carries no comment. Copy back any that '
    + 'still apply:',
  )));
  for (const block of blocks) {
    const site = block.path !== undefined
      ? `${block.path} ${chalk.dim(`(${block.conversionId})`)} → ${chalk.dim(`${block.file}:${block.line}`)}`
      : block.file;
    console.log(`    ${chalk.yellow('•')} ${site}`);
    for (const c of block.comments) {
      const [first, ...rest] = c.text.split('\n');
      console.log(chalk.dim(`        :${c.line} ${first}${rest.length > 0 ? ' …' : ''}`));
    }
  }
  console.log('');
}
