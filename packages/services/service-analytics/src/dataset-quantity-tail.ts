// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { normalizeDatasetTerm } from '@objectstack/spec/ui';

/**
 * [#48225] What `nextStep`'s note says about an UNKNOWN word that carries 多少,
 * before the sentence that sends it to the object query tools.
 *
 * Such a word is often not the user's metric word but a cut of the question
 * around it, and the fallback then answers from the records what a declared
 * metric, or a question back, should have answered:
 *
 * - `last`: 多少 ends it (`开票了多少`), 多少钱 and 多少元 included: they ask for
 *   the same amount and name nothing. 多少钱款 and 多少元件 name a noun. The word is what stands before it, and
 *   the client sends that one, or follows the note it already got for it.
 * - `noun`: something follows 多少 (`欠多少货款`). A word between the verb and
 *   the noun may have been left out, which only the client, which read the
 *   question, can tell.
 *
 * The note offers no candidate of a shorter word itself: a phrase near nothing
 * keeps its labelled fallback (ADR-0149 D3, the note of 2026-12-03), which
 * follows as the case that is left. Nothing about the answer changes.
 */
interface QuantityTailCopy {
  readonly quoted: (term: string) => string;
  /** Joins several quoted words. */
  readonly and: string;
  readonly last: (terms: string) => string;
  readonly noun: (terms: string) => string;
  /** Opens the fallback when every unknown word is a `last` one. */
  readonly noReadingEither: (fallback: string) => string;
  /** Opens the fallback in any other mix. */
  readonly otherwise: (fallback: string) => string;
  /** After the fallback of a `noun` word. */
  readonly noOtherMeasure: string;
}

export const QUANTITY_TAIL: Readonly<Record<'en' | 'zh-Hans' | 'zh-Hant' | 'ja', QuantityTailCopy>> = {
  en: {
    quoted: (t) => `"${t}"`,
    and: ' and ',
    last: (ts) => `In ${ts} no noun follows 多少 (钱 and 元 do not count), so the word is what stands before 多少, without 了 or 是: 「开票了多少」 is 「开票」. If you already sent that word, follow the note it got. If not, call list_datasets once more with that word and follow its note.`,
    noun: (ts) => `Check ${ts} against the question: if a word between the verb and the noun was left out (「欠多少货款」 for 「还欠供应商多少货款？」), call list_datasets once more with the whole phrase.`,
    noReadingEither: (f) => `Only when that word has no reading either: ${f}`,
    otherwise: (f) => `Otherwise: ${f}`,
    noOtherMeasure: 'Do not take a measure from the list that the word does not equal.',
  },
  'zh-Hans': {
    quoted: (t) => `「${t}」`,
    and: '、',
    last: (ts) => `${ts}里的「多少」后面没有名词（「钱」「元」不算），要查的词是「多少」前面的部分，去掉「了」和「是」：「开票了多少」就是「开票」。如果这个词你已经传过，就按它得到的 note 处理；如果没有，就用这个词再调用一次 list_datasets，按返回的 note 处理。`,
    noun: (ts) => `对照用户的问题检查${ts}：如果动词和名词之间漏了词（例如把「还欠供应商多少货款？」传成了「欠多少货款」），就用完整的词组再调用一次 list_datasets。`,
    noReadingEither: (f) => `只有这个词也没有匹配和候选时：${f}`,
    otherwise: (f) => `否则：${f}`,
    noOtherMeasure: '不要从列表里挑一个与这个词不相等的指标。',
  },
  'zh-Hant': {
    quoted: (t) => `「${t}」`,
    and: '、',
    last: (ts) => `${ts}裡的「多少」後面沒有名詞（「錢」「元」不算），要查的詞是「多少」前面的部分，去掉「了」和「是」：「開票了多少」就是「開票」。如果這個詞你已經傳過，就按它得到的 note 處理；如果沒有，就用這個詞再呼叫一次 list_datasets，按回傳的 note 處理。`,
    noun: (ts) => `對照使用者的問題檢查${ts}：如果動詞和名詞之間漏了詞（例如把「還欠供應商多少貨款？」傳成了「欠多少貨款」），就用完整的詞組再呼叫一次 list_datasets。`,
    noReadingEither: (f) => `只有這個詞也沒有符合和候選時：${f}`,
    otherwise: (f) => `否則：${f}`,
    noOtherMeasure: '不要從清單裡挑一個與這個詞不相等的指標。',
  },
  ja: {
    quoted: (t) => `「${t}」`,
    and: '、',
    last: (ts) => `${ts}では「多少」の後に名詞がありません（「钱」「元」は数えません）。調べる語は「多少」の前の部分から「了」と「是」を除いたものです（「开票了多少」なら「开票」）。その語をすでに送っていれば、そのときの note に従ってください。まだなら、その語でもう一度だけ list_datasets を呼び出し、返された note に従ってください。`,
    noun: (ts) => `${ts}を質問と照らし合わせてください。動詞と名詞の間の語が抜けている場合（「还欠供应商多少货款？」を「欠多少货款」とした場合など）は、語句全体でもう一度だけ list_datasets を呼び出してください。`,
    noReadingEither: (f) => `その語にも一致や候補がない場合に限り：${f}`,
    otherwise: (f) => `それ以外の場合：${f}`,
    noOtherMeasure: 'その語と等しくない指標を一覧から選ばないでください。',
  },
};

/**
 * Where 多少 stands in `term`: `last` (one 钱 or 元 and a closing ？, ！ or 。 aside), `noun` when
 * something follows it, `undefined` without it or with no word before a `last`
 * one. The last 多少 decides.
 */
function quantityShape(term: string): 'last' | 'noun' | undefined {
  // The one normalization folds ？ and ！ to their ASCII forms.
  const text = normalizeDatasetTerm(term).replace(/[\s?!。]+$/u, '').replace(/多少\s*[钱錢元]$/u, '多少');
  const at = text.lastIndexOf('多少');
  if (at === -1) return undefined;
  if (at + 2 < text.length) return 'noun';
  return text.slice(0, at).replace(/[了是\s]+$/u, '') === '' ? undefined : 'last';
}

/**
 * The fallback sentence of a note with what comes before and after it for
 * `unknown`, the words it reports as having no match and no candidate. With no
 * 多少 in any of them it is `fallback` alone, unchanged.
 */
export function quantityFallback(copy: QuantityTailCopy, unknown: readonly string[], fallback: string): string[] {
  const shapes = unknown.map(quantityShape);
  const quoted = (shape: 'last' | 'noun') => unknown.filter((_, i) => shapes[i] === shape).map(copy.quoted).join(copy.and);
  const last = quoted('last');
  const noun = quoted('noun');
  if (last === '' && noun === '') return [fallback];
  const onlyLast = shapes.every((shape) => shape === 'last');
  return [
    ...(last === '' ? [] : [copy.last(last)]),
    ...(noun === '' ? [] : [copy.noun(noun)]),
    onlyLast ? copy.noReadingEither(fallback) : copy.otherwise(fallback),
    ...(noun === '' ? [] : [copy.noOtherMeasure]),
  ];
}
