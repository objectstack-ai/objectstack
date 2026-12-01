// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { PLATFORM_SEARCH_WORDS } from '@objectstack/platform-objects/system';

/**
 * The platform layer of words: what every deployment starts from, before any
 * entry a caller supplies. Both lists are for knowledge retrieval, compared
 * after NFKC normalisation.
 */

/**
 * Words kept whole, never cut: the terms of everyday policy text (leave,
 * expenses, procurement, confidentiality) that the segmenter's own dictionary
 * splits, or that a question names in a form it does not hold. They are added
 * to jieba's own dictionary (`PLATFORM_WORD_FREQUENCY`), so jieba weighs them
 * against the words around them: 一年有几天年假 keeps 年假, while 去年假期 still
 * cuts 去年 | 假期. On the sliding-window fallback they are windowed like any
 * other text.
 *
 * The list is `PLATFORM_SEARCH_WORDS` of `@objectstack/platform-objects`, read
 * from there: the 检索词条 object (`sys_search_term`) refuses a record that
 * would disable one of them, so the object and this service hold one list.
 */
export const PLATFORM_WORDS: readonly string[] = PLATFORM_SEARCH_WORDS;

/**
 * Words dropped from every answer: the function words and question words of
 * a colloquial question, which nearly every passage holds or none answers
 * with. A segmenter word equal to one is dropped, compared whole, so a stop
 * word never removes part of a word (还是 does not touch 归还 in 归还是否); a
 * word of one character is dropped before adjacent single characters are
 * joined. On the sliding-window fallback, the stop words of two characters or
 * more are also taken out of a Han run before the windows run.
 */
export const PLATFORM_STOP_WORDS: readonly string[] = Object.freeze([
  // One character
  '的', '了', '着', '过', '是', '在', '有', '和', '与', '及', '或', '而', '也', '都', '就', '还', '又',
  '把', '被', '给', '对', '从', '向', '到', '让', '我', '你', '您', '他', '她', '它', '这', '那', '哪',
  '吗', '呢', '吧', '啊', '呀', '嘛', '么', '啥', '谁', '几', '要', '会', '能', '得', '地', '个',
  // Pronouns and demonstratives
  '我们', '你们', '他们', '她们', '咱们', '自己', '这个', '那个', '这些', '那些', '这里', '那里', '这样', '那样',
  // Question words
  '什么', '怎么', '怎样', '怎么样', '怎么办', '如何', '为什么', '为何', '哪些', '哪个', '哪里', '多少', '多久',
  '几天', '几个', '是否', '能否', '可否', '是不是', '有没有', '请问', '一下',
  // Modal and linking words
  '可以', '需要', '应该', '应当', '能够', '必须', '如果', '因为', '所以', '但是', '而且', '或者', '还是',
  '已经', '一个', '一些', '的话', '时候',
]);
