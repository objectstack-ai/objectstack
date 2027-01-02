// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-dataset-synonym-translations.ts`'s
 * advisory, in every platform locale (`PLATFORM_LOCALE_TAGS`,
 * `@objectstack/spec/system`). The mechanism and the locale ladder are
 * `finding-user-text.ts`'s.
 *
 * Who reads it: the person who saved a dataset in Studio. It names the synonym,
 * the two members and the languages, and says what readers there will see.
 *
 * Params: `synonym`, `holder` (the member that lists it), `member` (the one
 * whose translated label it is), each member by its stored label, else its API
 * name, and `languages`, the language tags joined by commas.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { DATASET_SYNONYM_HIDES_TRANSLATED_LABEL } from './validate-dataset-synonym-translations.js';

export const DATASET_SYNONYM_TRANSLATIONS_USER_TEXT: UserTextCatalog = Object.freeze({
  [DATASET_SYNONYM_HIDES_TRANSLATED_LABEL]: {
    en: (p) =>
      `The synonym "${p.synonym}" of "${p.holder}" is also the translated name of "${p.member}" (${p.languages}). ` +
      `Readers in that language will not see this translation. Remove the synonym, or translate "${p.member}" with another word.`,
    'zh-Hans': (p) =>
      `“${p.holder}”的同义词“${p.synonym}”与“${p.member}”的翻译名称相同（${p.languages}），使用该语言的人将看不到这个翻译。` +
      `请删除这个同义词，或为“${p.member}”换一个译名。`,
    'zh-Hant': (p) =>
      `「${p.holder}」的同義詞「${p.synonym}」與「${p.member}」的翻譯名稱相同（${p.languages}），使用該語言的人將看不到這個翻譯。` +
      `請刪除這個同義詞，或為「${p.member}」換一個譯名。`,
    es: (p) =>
      `El sinónimo "${p.synonym}" de "${p.holder}" es también el nombre traducido de "${p.member}" (${p.languages}). ` +
      `Quienes usan ese idioma no verán esta traducción. Quite el sinónimo o traduzca "${p.member}" con otra palabra.`,
    ar: (p) =>
      `المرادف "${p.synonym}" الخاص بـ "${p.holder}" هو أيضًا الاسم المترجم لـ "${p.member}" (${p.languages}). ` +
      `لن يرى مستخدمو هذه اللغة هذه الترجمة. احذف المرادف أو ترجم "${p.member}" بكلمة أخرى.`,
    fr: (p) =>
      `Le synonyme « ${p.synonym} » de « ${p.holder} » est aussi le nom traduit de « ${p.member} » (${p.languages}). ` +
      `Les personnes qui utilisent cette langue ne verront pas cette traduction. Supprimez le synonyme ou traduisez ` +
      `« ${p.member} » par un autre mot.`,
    'pt-BR': (p) =>
      `O sinônimo "${p.synonym}" de "${p.holder}" também é o nome traduzido de "${p.member}" (${p.languages}). ` +
      `Quem usa esse idioma não verá esta tradução. Remova o sinônimo ou traduza "${p.member}" com outra palavra.`,
    ru: (p) =>
      `Синоним «${p.synonym}» у «${p.holder}» совпадает с переведённым названием «${p.member}» (${p.languages}). ` +
      `Пользователи этого языка не увидят этот перевод. Удалите синоним или переведите «${p.member}» другим словом.`,
    de: (p) =>
      `Das Synonym „${p.synonym}“ von „${p.holder}“ ist auch der übersetzte Name von „${p.member}“ (${p.languages}). ` +
      `Wer diese Sprache verwendet, sieht diese Übersetzung nicht. Entfernen Sie das Synonym oder übersetzen Sie ` +
      `„${p.member}“ mit einem anderen Wort.`,
    ja: (p) =>
      `「${p.holder}」の同義語「${p.synonym}」は、「${p.member}」の翻訳名と同じです（${p.languages}）。` +
      `この言語のユーザーにはその翻訳が表示されません。同義語を削除するか、「${p.member}」を別の言葉で翻訳してください。`,
    ko: (p) =>
      `"${p.holder}"의 동의어 "${p.synonym}"이(가) "${p.member}"의 번역된 이름과 같습니다(${p.languages}). ` +
      `이 언어를 사용하는 사람에게는 이 번역이 표시되지 않습니다. 동의어를 삭제하거나 "${p.member}"을(를) 다른 단어로 번역하세요.`,
  },
});
