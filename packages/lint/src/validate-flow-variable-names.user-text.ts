// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-flow-variable-names.ts`'s finding
 * (`flow-variable-name-unreadable`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The finding mechanism
 * and the locale ladder are `finding-user-text.ts`'s.
 *
 * Who reads it: the person who saved a flow in Studio, in their own language.
 * They meet it as an advisory each time they save a flow that was already in use
 * with such a name, and as a refusal when the name is new.
 *
 * Params, set at the push site: `flow` (its stored label, else its name), `node`
 * (the node's label, else its id; `''` for a declared variable), `name` as
 * written, and `example`, a name that can be read.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { FLOW_VARIABLE_NAME_UNREADABLE } from './validate-flow-variable-names.js';

export const FLOW_VARIABLE_NAMES_USER_TEXT: UserTextCatalog = Object.freeze({
  [FLOW_VARIABLE_NAME_UNREADABLE]: {
    en: (p) =>
      `${p.node ? `Node "${p.node}" in flow "${p.flow}"` : `Flow "${p.flow}"`} names a variable "${p.name}", which a text ` +
      `cannot read. Rename it with letters, digits and _ only, for example ${p.example}, and update everything that uses the old name.`,
    'zh-Hans': (p) =>
      `流程“${p.flow}”${p.node ? `的节点“${p.node}”` : ''}用了变量名“${p.name}”，文本里读不出它。` +
      `请改成只含英文字母、数字和下划线的名称，例如 ${p.example}，并同步修改用到旧名称的地方。`,
    'zh-Hant': (p) =>
      `流程「${p.flow}」${p.node ? `的節點「${p.node}」` : ''}用了變數名稱「${p.name}」，文字裡讀不出它。` +
      `請改成只含英文字母、數字和底線的名稱，例如 ${p.example}，並同步修改用到舊名稱的地方。`,
    es: (p) =>
      `${p.node ? `El nodo "${p.node}" del flujo "${p.flow}"` : `El flujo "${p.flow}"`} usa el nombre de variable "${p.name}", ` +
      `que un texto no puede leer. Cámbielo por uno con solo letras, dígitos y _, por ejemplo ${p.example}, y actualice todo lo que usa el nombre anterior.`,
    ar: (p) =>
      `${p.node ? `تستخدم العقدة "${p.node}" في التدفق "${p.flow}"` : `يستخدم التدفق "${p.flow}"`} اسم المتغير "${p.name}"، ` +
      `ولا يمكن لأي نص قراءته. أعد تسميته باستخدام الأحرف الإنجليزية والأرقام و _ فقط، مثل ${p.example}، وحدّث كل ما يستخدم الاسم القديم.`,
    fr: (p) =>
      `${p.node ? `Le nœud « ${p.node} » du flux « ${p.flow} »` : `Le flux « ${p.flow} »`} utilise le nom de variable « ${p.name} », ` +
      `qu’un texte ne peut pas lire. Renommez-la avec des lettres sans accent, des chiffres et _ uniquement, par exemple ${p.example}, ` +
      `et mettez à jour tout ce qui utilise l’ancien nom.`,
    'pt-BR': (p) =>
      `${p.node ? `O nó "${p.node}" do fluxo "${p.flow}"` : `O fluxo "${p.flow}"`} usa o nome de variável "${p.name}", ` +
      `que um texto não consegue ler. Renomeie-a usando apenas letras sem acento, dígitos e _, por exemplo ${p.example}, e atualize tudo o que usa o nome antigo.`,
    ru: (p) =>
      `${p.node ? `Узел «${p.node}» потока «${p.flow}»` : `Поток «${p.flow}»`} использует имя переменной «${p.name}», ` +
      `которое нельзя прочитать в тексте. Переименуйте её, используя только латинские буквы, цифры и _, например ${p.example}, ` +
      `и обновите всё, что использует старое имя.`,
    de: (p) =>
      `${p.node ? `Der Knoten „${p.node}“ im Flow „${p.flow}“` : `Der Flow „${p.flow}“`} verwendet den Variablennamen „${p.name}“, ` +
      `den ein Text nicht lesen kann. Benennen Sie die Variable nur mit Buchstaben ohne Umlaute, Ziffern und _, zum Beispiel ${p.example}, ` +
      `und passen Sie alles an, was den alten Namen verwendet.`,
    ja: (p) =>
      `フロー「${p.flow}」${p.node ? `のノード「${p.node}」` : ''}の変数名「${p.name}」は、テキストから読み取れません。` +
      `半角の英字、数字、_ だけの名前（例: ${p.example}）に変更し、古い名前を使っている箇所も更新してください。`,
    ko: (p) =>
      `플로우 "${p.flow}"${p.node ? `의 노드 "${p.node}"` : ''}에서 사용하는 변수 이름 "${p.name}"은(는) 텍스트에서 읽을 수 없습니다. ` +
      `영문자, 숫자, _만 사용한 이름(예: ${p.example})으로 바꾸고, 이전 이름을 사용하는 곳도 모두 수정하세요.`,
  },
});
