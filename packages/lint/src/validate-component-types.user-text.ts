// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-component-types.ts`'s near-miss
 * warning, in every platform locale (`PLATFORM_LOCALE_TAGS`,
 * `@objectstack/spec/system`). The finding mechanism and the locale ladder are
 * `finding-user-text.ts`'s; this file is the rule's own half of it, kept beside
 * the rule so its wording and its translations change together.
 *
 * Who reads it: the person who saved a page in Studio, in their own language,
 * once the save door composes `RuntimeAuthoringIssueSchema.userMessage` from
 * it. So it names the block and the page, says what people who open the page
 * see, and offers the known block the name resembles. It says "type" as the page designer's
 * own field does.
 *
 * The rule's two refusals under the same id (a type undeclared inside a
 * reserved namespace, a retired type) carry no params: a refusal shows its
 * `message`, as before.
 *
 * | rule id | params |
 * |---|---|
 * | `component-type-unknown` (the near-miss warning) | `page` (the page's stored label, else its API name), `block` (the block's title, label or id, or empty when it has none), `type` (as written), `suggestion` (the known type) |
 *
 * `finding-user-text.component-types.test.ts` renders the entry from the
 * rule's real finding in every platform locale.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { COMPONENT_TYPE_UNKNOWN } from './validate-component-types.js';

export const COMPONENT_TYPES_USER_TEXT: UserTextCatalog = Object.freeze({
  [COMPONENT_TYPE_UNKNOWN]: {
    en: (p) =>
      `${p.block ? `The block "${p.block}"` : 'A block'} on the page "${p.page}" has the type "${p.type}", which is ` +
      `not a known block, so people who open the page do not see it. Did you mean "${p.suggestion}"? If so, ` +
      `change the block's type. If "${p.type}" is your own custom block, no change is needed.`,
    'zh-Hans': (p) =>
      `页面“${p.page}”上的${p.block ? `区块“${p.block}”` : '一个区块'}的类型是“${p.type}”，这不是已知的区块，` +
      `打开页面的人看不到它。你是不是想用“${p.suggestion}”？如果是，请修改这个区块的类型。` +
      `如果“${p.type}”是你们自己的自定义区块，则无需修改。`,
    'zh-Hant': (p) =>
      `頁面「${p.page}」上的${p.block ? `區塊「${p.block}」` : '一個區塊'}的類型是「${p.type}」，這不是已知的區塊，` +
      `開啟頁面的人看不到它。你是不是想用「${p.suggestion}」？如果是，請修改這個區塊的類型。` +
      `如果「${p.type}」是你們自己的自訂區塊，則無需修改。`,
    es: (p) =>
      `${p.block ? `El bloque "${p.block}"` : 'Un bloque'} de la página "${p.page}" tiene el tipo "${p.type}", que no ` +
      `es un bloque conocido, así que quien abre la página no lo ve. ¿Quería decir "${p.suggestion}"? Si es así, ` +
      `cambie el tipo del bloque. Si "${p.type}" es un bloque personalizado suyo, no hace falta cambiar nada.`,
    ar: (p) =>
      `${p.block ? `نوع الكتلة "${p.block}"` : 'نوع إحدى الكتل'} في الصفحة "${p.page}" هو "${p.type}"، وهو ليس نوع ` +
      `كتلة معروفًا، لذلك لا يراها من يفتح الصفحة. هل تقصد "${p.suggestion}"؟ إذا كان كذلك، فغيّر نوع الكتلة. ` +
      `إذا كان "${p.type}" كتلة مخصصة خاصة بك، فلا حاجة إلى أي تغيير.`,
    fr: (p) =>
      `${p.block ? `Le bloc « ${p.block} »` : 'Un bloc'} de la page « ${p.page} » a le type « ${p.type} », qui n’est pas ` +
      `un bloc connu : les personnes qui ouvrent la page ne le voient pas. Vouliez-vous dire « ${p.suggestion} » ? ` +
      `Si oui, modifiez le type du bloc. Si « ${p.type} » est votre propre bloc personnalisé, ` +
      `aucun changement n’est nécessaire.`,
    'pt-BR': (p) =>
      `${p.block ? `O bloco "${p.block}"` : 'Um bloco'} da página "${p.page}" tem o tipo "${p.type}", que não é um ` +
      `bloco conhecido, então quem abre a página não o vê. Você quis dizer "${p.suggestion}"? Se for o caso, ` +
      `altere o tipo do bloco. Se "${p.type}" for um bloco personalizado seu, nenhuma alteração é necessária.`,
    ru: (p) =>
      `${p.block ? `У блока «${p.block}»` : 'У одного из блоков'} на странице «${p.page}» указан тип «${p.type}». ` +
      `Такого блока нет среди известных, поэтому те, кто открывает страницу, его не видят. Возможно, вы имели в виду ` +
      `«${p.suggestion}»? Если да, измените тип блока. Если «${p.type}» — ваш собственный блок, ничего ` +
      `менять не нужно.`,
    de: (p) =>
      `${p.block ? `Der Block „${p.block}“` : 'Ein Block'} auf der Seite „${p.page}“ hat den Typ „${p.type}“. Das ist ` +
      `kein bekannter Block, daher sehen Personen, die die Seite öffnen, ihn nicht. Meinten Sie „${p.suggestion}“? ` +
      `Wenn ja, ändern Sie den Typ des Blocks. Wenn „${p.type}“ Ihr eigener benutzerdefinierter Block ist, ` +
      `ist keine Änderung nötig.`,
    ja: (p) =>
      `ページ「${p.page}」の${p.block ? `ブロック「${p.block}」` : 'ブロックの 1 つ'}の種類は「${p.type}」ですが、` +
      `これは既知のブロックではないため、ページを開いた人には表示されません。「${p.suggestion}」のことですか？` +
      `その場合は、ブロックの種類を変更してください。「${p.type}」が独自のカスタムブロックの場合、変更は不要です。`,
    ko: (p) =>
      `페이지 "${p.page}"의 ${p.block ? `블록 "${p.block}"` : '한 블록'}은(는) 유형이 "${p.type}"인데, 알려진 블록이 아니어서 ` +
      `페이지를 여는 사람에게 보이지 않습니다. "${p.suggestion}"을(를) 의도하셨나요? 그렇다면 블록의 유형을 ` +
      `변경하세요. "${p.type}"이(가) 직접 만든 사용자 지정 블록이면 변경할 필요가 없습니다.`,
  },
});
