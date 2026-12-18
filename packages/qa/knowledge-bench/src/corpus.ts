// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The benchmark's fixed corpus (`corpus/corpus.json`): Chinese and English
 * articles, and questions that each name the articles that answer them.
 *
 * Pure: reading and checking the corpus touches no service, no embedder and
 * no network. A corpus that does not hold together (a duplicate id, a question
 * naming an article that is not there, a language with no question) is
 * refused, never scored.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The languages the corpus covers. */
export const CORPUS_LANGUAGES = ['en', 'zh'] as const;
export type CorpusLanguage = (typeof CORPUS_LANGUAGES)[number];

/** How a question relates to its article's wording. */
export const QUESTION_KINDS = ['lexical', 'paraphrase'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export interface BenchArticle {
  id: string;
  lang: CorpusLanguage;
  title: string;
  body: string;
}

export interface BenchQuestion {
  id: string;
  lang: CorpusLanguage;
  kind: QuestionKind;
  question: string;
  /** The articles that answer the question; a hit on any one of them counts. */
  expected: string[];
}

export interface BenchCorpus {
  id: string;
  version: number;
  description?: string;
  articles: BenchArticle[];
  questions: BenchQuestion[];
}

/** Where the corpus file lives, beside this package's `src/`. */
export const CORPUS_PATH = fileURLToPath(new URL('../corpus/corpus.json', import.meta.url));

/** Parse and check a corpus; throws naming every problem found. */
export function parseCorpus(raw: unknown): BenchCorpus {
  const problems: string[] = [];
  const c = raw as Partial<BenchCorpus> | null;
  if (c === null || typeof c !== 'object') throw new Error('knowledge-bench corpus: not an object');
  if (typeof c.id !== 'string' || c.id === '') problems.push('`id` is not a non-empty string');
  if (!Number.isInteger(c.version) || (c.version as number) < 1) problems.push('`version` is not a positive integer');
  const articles = Array.isArray(c.articles) ? c.articles : [];
  const questions = Array.isArray(c.questions) ? c.questions : [];
  if (articles.length === 0) problems.push('`articles` is empty');
  if (questions.length === 0) problems.push('`questions` is empty');

  const articleIds = new Set<string>();
  for (const a of articles) {
    if (typeof a?.id !== 'string' || a.id === '') {
      problems.push('an article has no id');
      continue;
    }
    if (articleIds.has(a.id)) problems.push(`article '${a.id}' appears twice`);
    articleIds.add(a.id);
    if (!(CORPUS_LANGUAGES as readonly string[]).includes(a.lang)) problems.push(`article '${a.id}' has language '${String(a.lang)}'`);
    if (typeof a.title !== 'string' || a.title.trim() === '') problems.push(`article '${a.id}' has no title`);
    if (typeof a.body !== 'string' || a.body.trim() === '') problems.push(`article '${a.id}' has no body`);
  }

  const questionIds = new Set<string>();
  for (const q of questions) {
    if (typeof q?.id !== 'string' || q.id === '') {
      problems.push('a question has no id');
      continue;
    }
    if (questionIds.has(q.id)) problems.push(`question '${q.id}' appears twice`);
    questionIds.add(q.id);
    if (!(CORPUS_LANGUAGES as readonly string[]).includes(q.lang)) problems.push(`question '${q.id}' has language '${String(q.lang)}'`);
    if (!(QUESTION_KINDS as readonly string[]).includes(q.kind)) problems.push(`question '${q.id}' has kind '${String(q.kind)}'`);
    if (typeof q.question !== 'string' || q.question.trim() === '') problems.push(`question '${q.id}' has no text`);
    if (!Array.isArray(q.expected) || q.expected.length === 0) {
      problems.push(`question '${q.id}' names no expected article`);
      continue;
    }
    for (const e of q.expected) {
      if (!articleIds.has(e)) problems.push(`question '${q.id}' expects article '${String(e)}', which is not in the corpus`);
    }
  }

  for (const lang of CORPUS_LANGUAGES) {
    if (!questions.some((q) => q?.lang === lang)) problems.push(`no question is in '${lang}'`);
  }

  if (problems.length > 0) throw new Error(`knowledge-bench corpus refused: ${problems.join('; ')}`);
  return c as BenchCorpus;
}

/** Read and check the corpus file (the fixed one by default). */
export function loadCorpus(path: string = CORPUS_PATH): BenchCorpus {
  return parseCorpus(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * The corpus's content hash: sha256 over its articles and questions as
 * stored. Two readings are comparable only when their hashes are equal.
 */
export function corpusHash(corpus: BenchCorpus): string {
  const content = JSON.stringify({ id: corpus.id, version: corpus.version, articles: corpus.articles, questions: corpus.questions });
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}
