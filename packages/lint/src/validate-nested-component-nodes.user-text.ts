// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-nested-component-nodes.ts`, in every
 * platform locale (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The
 * finding mechanism and the locale ladder are `finding-user-text.ts`'s; this
 * file is the rule's own half of it, kept beside the rule so its wording and
 * its translations change together.
 *
 * Who reads it: the person who saved a page in Studio. It names the page, the
 * block and the setting, says that the setting may do nothing, and what to do.
 *
 * | rule id | params |
 * |---|---|
 * | `component-node-invalid` | `page` (the page's stored label, else its API name), `block` (the block's title, label or id, or empty), `type` (as written, or empty), `setting` (as written, e.g. `clasName`, `style.padding`), `problem` (`key`: blocks have no such setting; `prop`: it belongs in the block's properties; `value`: blocks do not take this value), `suggestion` (the known setting, or empty) |
 *
 * `finding-user-text.nested-component-nodes.test.ts` renders the entry from the
 * rule's real finding in every platform locale.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { COMPONENT_NODE_INVALID } from './validate-nested-component-nodes.js';

export const NESTED_COMPONENT_NODES_USER_TEXT: UserTextCatalog = Object.freeze({
  [COMPONENT_NODE_INVALID]: {
    en: (p) => {
      const block = p.block ? `The block "${p.block}"` : p.type ? `A block of type "${p.type}"` : 'A block';
      if (p.problem === 'prop') {
        return `${block} on the page "${p.page}" has the setting "${p.setting}" outside its properties, so it may do nothing on ` +
          'the page. Move it into the properties of the block.';
      }
      return p.problem === 'value'
        ? `${block} on the page "${p.page}" has a value in "${p.setting}" that blocks do not take, so the setting ` +
          'may do nothing on the page. Correct the value or delete the setting.'
        : `${block} on the page "${p.page}" has the setting "${p.setting}", which is not a setting of a block, so ` +
          `it may do nothing on the page. ${p.suggestion ? `Did you mean "${p.suggestion}"? If not, delete` : 'Delete'} ` +
          'it, or, if your own custom block uses it, move it into the properties of the block.';
    },
    'zh-Hans': (p) => {
      const block = p.block ? `区块“${p.block}”` : p.type ? `一个类型为“${p.type}”的区块` : '一个区块';
      if (p.problem === 'prop') {
        return `页面“${p.page}”上的${block}，把设置“${p.setting}”写在了属性外面，在页面上可能不起作用。请把它移到区块的属性里。`;
      }
      return p.problem === 'value'
        ? `页面“${p.page}”上的${block}，设置“${p.setting}”的值不是区块能用的值，在页面上可能不起作用。请改正这个值，或删除这个设置。`
        : `页面“${p.page}”上的${block}写了设置“${p.setting}”，区块没有这个设置，在页面上可能不起作用。` +
          `${p.suggestion ? `你是不是想写“${p.suggestion}”？如果不是，请删除它` : '请删除它'}；` +
          '如果是你们自己的自定义区块要用它，请把它移到区块的属性里。';
    },
    'zh-Hant': (p) => {
      const block = p.block ? `區塊「${p.block}」` : p.type ? `一個類型為「${p.type}」的區塊` : '一個區塊';
      if (p.problem === 'prop') {
        return `頁面「${p.page}」上的${block}，把設定「${p.setting}」寫在了屬性外面，在頁面上可能不起作用。請把它移到區塊的屬性裡。`;
      }
      return p.problem === 'value'
        ? `頁面「${p.page}」上的${block}，設定「${p.setting}」的值不是區塊能用的值，在頁面上可能不起作用。請改正這個值，或刪除這個設定。`
        : `頁面「${p.page}」上的${block}寫了設定「${p.setting}」，區塊沒有這個設定，在頁面上可能不起作用。` +
          `${p.suggestion ? `你是不是想寫「${p.suggestion}」？如果不是，請刪除它` : '請刪除它'}；` +
          '如果是你們自己的自訂區塊要用它，請把它移到區塊的屬性裡。';
    },
    es: (p) => {
      const block = p.block ? `El bloque "${p.block}"` : p.type ? `Un bloque de tipo "${p.type}"` : 'Un bloque';
      if (p.problem === 'prop') {
        return `${block} de la página "${p.page}" tiene el ajuste "${p.setting}" fuera de sus propiedades, así que es posible que ` +
          'no haga nada en la página. Muévalo a las propiedades del bloque.';
      }
      return p.problem === 'value'
        ? `${block} de la página "${p.page}" tiene en "${p.setting}" un valor que los bloques no admiten, así que ` +
          'es posible que el ajuste no haga nada en la página. Corrija el valor o elimine el ajuste.'
        : `${block} de la página "${p.page}" tiene el ajuste "${p.setting}", que no es un ajuste de los bloques, ` +
          `así que es posible que no haga nada en la página. ${p.suggestion ? `¿Quería decir "${p.suggestion}"? Si no, elimínelo` : 'Elimínelo'} ` +
          'o, si lo usa un bloque personalizado suyo, muévalo a las propiedades del bloque.';
    },
    ar: (p) => {
      const block = p.block ? `الكتلة "${p.block}"` : p.type ? `كتلة من النوع "${p.type}"` : 'إحدى الكتل';
      if (p.problem === 'prop') {
        return `في الصفحة "${p.page}"، تحتوي ${block} على الإعداد "${p.setting}" خارج خصائصها، لذلك قد لا يكون له أي أثر في الصفحة. ` +
          'انقله إلى خصائص الكتلة.';
      }
      return p.problem === 'value'
        ? `في الصفحة "${p.page}"، تحتوي ${block} على قيمة في "${p.setting}" لا تقبلها الكتل، لذلك قد لا يكون لهذا الإعداد ` +
          'أي أثر في الصفحة. صحّح القيمة أو احذف الإعداد.'
        : `في الصفحة "${p.page}"، تحتوي ${block} على الإعداد "${p.setting}"، وهو ليس من إعدادات الكتل، لذلك قد لا يكون له ` +
          `أي أثر في الصفحة. ${p.suggestion ? `هل تقصد "${p.suggestion}"؟ إذا لم يكن كذلك، فاحذفه` : 'احذفه'}، ` +
          'أو انقله إلى خصائص الكتلة إذا كانت كتلة مخصصة خاصة بك تستخدمه.';
    },
    fr: (p) => {
      const block = p.block ? `Le bloc « ${p.block} »` : p.type ? `Un bloc de type « ${p.type} »` : 'Un bloc';
      if (p.problem === 'prop') {
        return `${block} de la page « ${p.page} » a le réglage « ${p.setting} » en dehors de ses propriétés : il peut donc rester ` +
          'sans effet sur la page. Déplacez-le dans les propriétés du bloc.';
      }
      return p.problem === 'value'
        ? `${block} de la page « ${p.page} » a dans « ${p.setting} » une valeur que les blocs n’acceptent pas : le ` +
          'réglage peut donc rester sans effet sur la page. Corrigez la valeur ou supprimez le réglage.'
        : `${block} de la page « ${p.page} » a le réglage « ${p.setting} », qui n’existe pas pour les blocs : il ` +
          `peut donc rester sans effet sur la page. ${p.suggestion ? `Vouliez-vous dire « ${p.suggestion} » ? Sinon, supprimez-le` : 'Supprimez-le'} ` +
          'ou, si votre propre bloc personnalisé l’utilise, déplacez-le dans les propriétés du bloc.';
    },
    'pt-BR': (p) => {
      const block = p.block ? `O bloco "${p.block}"` : p.type ? `Um bloco do tipo "${p.type}"` : 'Um bloco';
      if (p.problem === 'prop') {
        return `${block} da página "${p.page}" tem a configuração "${p.setting}" fora das propriedades, então ela pode não ter ` +
          'efeito na página. Mova-a para as propriedades do bloco.';
      }
      return p.problem === 'value'
        ? `${block} da página "${p.page}" tem em "${p.setting}" um valor que os blocos não aceitam, então a ` +
          'configuração pode não ter efeito na página. Corrija o valor ou exclua a configuração.'
        : `${block} da página "${p.page}" tem a configuração "${p.setting}", que não existe nos blocos, então ela ` +
          `pode não ter efeito na página. ${p.suggestion ? `Você quis dizer "${p.suggestion}"? Se não, exclua-a` : 'Exclua-a'} ` +
          'ou, se um bloco personalizado seu a usa, mova-a para as propriedades do bloco.';
    },
    ru: (p) => {
      const block = p.block ? `У блока «${p.block}»` : p.type ? `У блока типа «${p.type}»` : 'У одного из блоков';
      if (p.problem === 'prop') {
        return `${block} на странице «${p.page}» настройка «${p.setting}» указана вне свойств, поэтому она может не действовать ` +
          'на странице. Перенесите её в свойства блока.';
      }
      return p.problem === 'value'
        ? `${block} на странице «${p.page}» в настройке «${p.setting}» указано значение, которое блоки не ` +
          'принимают, поэтому настройка может не действовать на странице. Исправьте значение или удалите настройку.'
        : `${block} на странице «${p.page}» указана настройка «${p.setting}», которой у блоков нет, поэтому она ` +
          `может не действовать на странице. ${p.suggestion ? `Возможно, вы имели в виду «${p.suggestion}»? Если нет, удалите её` : 'Удалите её'} ` +
          'или, если её использует ваш собственный блок, перенесите её в свойства блока.';
    },
    de: (p) => {
      const block = p.block ? `Der Block „${p.block}“` : p.type ? `Ein Block vom Typ „${p.type}“` : 'Ein Block';
      if (p.problem === 'prop') {
        return `${block} auf der Seite „${p.page}“ hat die Einstellung „${p.setting}“ außerhalb seiner Eigenschaften. Sie bewirkt ` +
          'auf der Seite daher möglicherweise nichts. Verschieben Sie sie in die Eigenschaften des Blocks.';
      }
      return p.problem === 'value'
        ? `${block} auf der Seite „${p.page}“ hat in „${p.setting}“ einen Wert, den Blöcke nicht annehmen. Die ` +
          'Einstellung bewirkt auf der Seite daher möglicherweise nichts. Korrigieren Sie den Wert oder löschen Sie die Einstellung.'
        : `${block} auf der Seite „${p.page}“ hat die Einstellung „${p.setting}“, die es bei Blöcken nicht gibt. Sie ` +
          `bewirkt auf der Seite daher möglicherweise nichts. ${p.suggestion ? `Meinten Sie „${p.suggestion}“? Wenn nicht, löschen` : 'Löschen'} ` +
          'Sie sie oder verschieben Sie sie in die Eigenschaften des Blocks, wenn Ihr eigener benutzerdefinierter Block sie verwendet.';
    },
    ja: (p) => {
      const block = p.block ? `ブロック「${p.block}」` : p.type ? `種類が「${p.type}」のブロック` : 'ブロックの 1 つ';
      if (p.problem === 'prop') {
        return `ページ「${p.page}」の${block}では、設定「${p.setting}」がプロパティの外にあるため、ページ上で効果がない可能性があります。` +
          'ブロックのプロパティに移してください。';
      }
      return p.problem === 'value'
        ? `ページ「${p.page}」の${block}では、設定「${p.setting}」の値がブロックで使える値ではないため、ページ上で効果がない` +
          '可能性があります。値を修正するか、設定を削除してください。'
        : `ページ「${p.page}」の${block}に設定「${p.setting}」がありますが、ブロックにこの設定はないため、ページ上で効果がない` +
          `可能性があります。${p.suggestion ? `「${p.suggestion}」のことですか？違う場合は削除してください。` : '削除してください。'}` +
          '独自のカスタムブロックで使っている場合は、ブロックのプロパティに移してください。';
    },
    ko: (p) => {
      const block = p.block ? `블록 "${p.block}"` : p.type ? `유형이 "${p.type}"인 블록` : '한 블록';
      if (p.problem === 'prop') {
        return `페이지 "${p.page}"의 ${block}에서 설정 "${p.setting}"이(가) 속성 밖에 있어 페이지에서 효과가 없을 수 있습니다. ` +
          '블록의 속성으로 옮기세요.';
      }
      return p.problem === 'value'
        ? `페이지 "${p.page}"의 ${block}에서 설정 "${p.setting}"의 값은 블록이 받는 값이 아니어서 페이지에서 효과가 없을 수 ` +
          '있습니다. 값을 고치거나 설정을 삭제하세요.'
        : `페이지 "${p.page}"의 ${block}에 설정 "${p.setting}"이(가) 있는데, 블록에는 이 설정이 없어 페이지에서 효과가 없을 수 ` +
          `있습니다. ${p.suggestion ? `"${p.suggestion}"을(를) 의도하셨나요? 아니라면 삭제하세요.` : '삭제하세요.'} ` +
          '직접 만든 사용자 지정 블록이 사용하는 설정이면 블록의 속성으로 옮기세요.';
    },
  },
});
