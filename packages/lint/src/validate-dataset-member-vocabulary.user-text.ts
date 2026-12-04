// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-dataset-member-vocabulary.ts`'s
 * advisory, in every platform locale (`PLATFORM_LOCALE_TAGS`,
 * `@objectstack/spec/system`). The finding mechanism and the locale ladder are
 * `finding-user-text.ts`'s; this file is the rule's own half of it, kept beside
 * the rule so its wording and its translations change together.
 *
 * Who reads it: the person who saved a dataset in Studio, in their own
 * language, once the save door composes `RuntimeAuthoringIssueSchema.userMessage`
 * from it. So the sentence names the member, says what is lost (the AI cannot
 * match a question to it) and where the fix sits: the member card's Advanced
 * section, whose Synonyms and Description inputs it names in the console's own
 * words (the dataset inspector's `advanced`, `dimensionN` and `measureN`
 * strings, and the dataset form's `synonyms` and `description` labels). The
 * developer-facing detail stays in the finding's `message`, `hint` and
 * `os explain` entry.
 *
 * `dataset-member-no-vocabulary` reaches the publish door on `dataset` writes.
 * The entry reads the `userTextParams` its finding carries, set at the push
 * site in `validateDatasetMemberVocabulary`:
 *
 * | rule id | params |
 * |---|---|
 * | `dataset-member-no-vocabulary` | `dataset`, `member` (each by stored label, else API name), `kind` (`dimension` · `measure`) |
 *
 * `kind` picks the noun the member card is titled with, so the sentence has
 * one arm per value. `validate-dataset-member-vocabulary.test.ts` renders the
 * entry from the rule's real findings in every platform locale.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { DATASET_MEMBER_NO_VOCABULARY } from './validate-dataset-member-vocabulary.js';

/** `kind` of a finding on a measure; every other finding is on a dimension. */
const MEASURE = 'measure';

export const DATASET_MEMBER_VOCABULARY_USER_TEXT: UserTextCatalog = Object.freeze({
  [DATASET_MEMBER_NO_VOCABULARY]: {
    en: (p) => {
      const noun = p.kind === MEASURE ? 'measure' : 'dimension';
      return (
        `The ${noun} "${p.member}" of dataset "${p.dataset}" has no synonyms and no description, so the AI cannot ` +
        `match people's questions to it. Open the ${noun}'s Advanced section and fill in Synonyms and Description.`
      );
    },
    'zh-Hans': (p) => {
      const noun = p.kind === MEASURE ? '度量' : '维度';
      return (
        `数据集“${p.dataset}”的${noun}“${p.member}”既没有同义词也没有描述，AI 无法把用户的提问对应到它。` +
        `请展开该${noun}的“高级”部分，填写“同义词”和“描述”。`
      );
    },
    'zh-Hant': (p) => {
      const noun = p.kind === MEASURE ? '度量' : '維度';
      return (
        `資料集「${p.dataset}」的${noun}「${p.member}」既沒有同義詞也沒有描述，AI 無法將使用者的提問對應到它。` +
        `請展開該${noun}的「高階」區段，填寫「同義詞」和「描述」。`
      );
    },
    es: (p) => {
      const noun = p.kind === MEASURE ? 'medida' : 'dimensión';
      return (
        `La ${noun} "${p.member}" del conjunto de datos "${p.dataset}" no tiene sinónimos ni descripción, así que la ` +
        `IA no puede relacionar las preguntas con ella. Abra la sección "Avanzado" de la ${noun} y complete ` +
        `"Sinónimos" y "Descripción".`
      );
    },
    ar: (p) => {
      const noun = p.kind === MEASURE ? 'المقياس' : 'البُعد';
      return (
        `${noun} "${p.member}" في مجموعة البيانات "${p.dataset}" ليس له مرادفات ولا وصف، لذا لا يستطيع الذكاء ` +
        `الاصطناعي ربط أسئلة المستخدمين به. افتح قسم "متقدم" لهذا ${noun} ` +
        `واملأ "المرادفات" و"الوصف".`
      );
    },
    fr: (p) => {
      const noun = p.kind === MEASURE ? 'mesure' : 'dimension';
      return (
        `La ${noun} « ${p.member} » du jeu de données « ${p.dataset} » n’a ni synonymes ni description : l’IA ne ` +
        `peut pas y rattacher les questions des utilisateurs. Ouvrez la section « Avancé » de la ${noun} et ` +
        `renseignez « Synonymes » et « Description ».`
      );
    },
    'pt-BR': (p) => {
      const noun = p.kind === MEASURE ? 'medida' : 'dimensão';
      return (
        `A ${noun} "${p.member}" do conjunto de dados "${p.dataset}" não tem sinônimos nem descrição, então a IA não ` +
        `consegue associar as perguntas a ela. Abra a seção "Avançado" da ${noun} e preencha "Sinônimos" e "Descrição".`
      );
    },
    ru: (p) => {
      const noun = p.kind === MEASURE ? 'показателя' : 'измерения';
      return (
        `У ${noun} «${p.member}» набора данных «${p.dataset}» нет ни синонимов, ни описания, поэтому ИИ не может ` +
        `сопоставить с ним вопросы пользователей. Откройте раздел «Дополнительно» этого ${noun} и заполните ` +
        `«Синонимы» и «Описание».`
      );
    },
    de: (p) => {
      const noun = p.kind === MEASURE ? 'Kennzahl' : 'Dimension';
      return (
        `Die ${noun} „${p.member}“ des Datensatzes „${p.dataset}“ hat weder Synonyme noch eine Beschreibung, daher ` +
        `kann die KI ihr keine Fragen zuordnen. Öffnen Sie den Bereich „Erweitert“ der ${noun} und füllen Sie ` +
        `„Synonyme“ und „Beschreibung“ aus.`
      );
    },
    ja: (p) => {
      const noun = p.kind === MEASURE ? 'メジャー' : 'ディメンション';
      return (
        `データセット「${p.dataset}」の${noun}「${p.member}」には同義語も説明もないため、AI はユーザーの質問を` +
        `これに結び付けられません。この${noun}の「詳細」を開き、「同義語」と「説明」を入力してください。`
      );
    },
    ko: (p) => {
      const noun = p.kind === MEASURE ? '측정값' : '차원';
      return (
        `데이터 세트 "${p.dataset}"의 ${noun} "${p.member}"에 동의어와 설명이 모두 없어 AI가 사용자의 질문을 ` +
        `이 항목과 연결할 수 없습니다. 이 ${noun}의 "고급" 섹션을 열고 "동의어"와 "설명"을 입력하세요.`
      );
    },
  },
});
