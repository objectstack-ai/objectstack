// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of `validate-flow-called-inputs.ts`'s findings, in
 * every platform locale (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`).
 * The finding mechanism and the locale ladder are `finding-user-text.ts`'s.
 *
 * Params, set at the push site: `flow`, `node` (the node's label), `input`,
 * `called` (the called flow). The flows are named by their stored labels,
 * falling back to the API name.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { FLOW_CALLED_INPUT_NOT_FOLLOWED, FLOW_CALLED_INPUT_OBJECT_MISSING } from './validate-flow-called-inputs.js';

export const FLOW_CALLED_INPUTS_USER_TEXT: UserTextCatalog = Object.freeze({
  [FLOW_CALLED_INPUT_OBJECT_MISSING]: {
    en: (p) =>
      `Node "${p.node}" in flow "${p.flow}" passes a record ID to input "${p.input}" of flow "${p.called}", which ` +
      `does not say which object the record belongs to. Set the object on that input, or ignore this if the value ` +
      `is not a record ID.`,
    'zh-Hans': (p) =>
      `流程“${p.flow}”的节点“${p.node}”把一个记录 ID 传给流程“${p.called}”的输入“${p.input}”，但该流程没有写明这条记录属于哪个对象。` +
      `请为该输入设置对象；如果这个值不是记录 ID，可以忽略。`,
    'zh-Hant': (p) =>
      `流程「${p.flow}」的節點「${p.node}」把一個記錄 ID 傳給流程「${p.called}」的輸入「${p.input}」，但該流程沒有寫明這筆記錄屬於哪個物件。` +
      `請為該輸入設定物件；如果這個值不是記錄 ID，可以忽略。`,
    es: (p) =>
      `El nodo "${p.node}" del flujo "${p.flow}" pasa un ID de registro a la entrada "${p.input}" del flujo ` +
      `"${p.called}", que no indica a qué objeto pertenece el registro. Indique el objeto en esa entrada, o ignore ` +
      `este aviso si el valor no es un ID de registro.`,
    ar: (p) =>
      `تمرّر العقدة "${p.node}" في التدفق "${p.flow}" معرّف سجل إلى المُدخل "${p.input}" في التدفق "${p.called}"، ` +
      `الذي لا يحدّد الكائن الذي ينتمي إليه السجل. حدّد الكائن في ذلك المُدخل، أو تجاهل هذا التنبيه إذا لم تكن ` +
      `القيمة معرّف سجل.`,
    fr: (p) =>
      `Le nœud « ${p.node} » du flux « ${p.flow} » transmet un ID d’enregistrement à l’entrée « ${p.input} » du ` +
      `flux « ${p.called} », qui n’indique pas à quel objet appartient l’enregistrement. Indiquez l’objet sur cette ` +
      `entrée, ou ignorez cet avis si la valeur n’est pas un ID d’enregistrement.`,
    'pt-BR': (p) =>
      `O nó "${p.node}" do fluxo "${p.flow}" passa um ID de registro para a entrada "${p.input}" do fluxo ` +
      `"${p.called}", que não informa a qual objeto o registro pertence. Defina o objeto nessa entrada ou ignore ` +
      `este aviso se o valor não for um ID de registro.`,
    ru: (p) =>
      `Узел «${p.node}» потока «${p.flow}» передаёт ID записи во входной параметр «${p.input}» потока ` +
      `«${p.called}», где не указано, какому объекту принадлежит запись. Укажите объект у этого параметра или ` +
      `пропустите предупреждение, если значение не является ID записи.`,
    de: (p) =>
      `Der Knoten „${p.node}“ im Flow „${p.flow}“ übergibt eine Datensatz-ID an die Eingabe „${p.input}“ des Flows ` +
      `„${p.called}“, der nicht angibt, zu welchem Objekt der Datensatz gehört. Legen Sie das Objekt an dieser ` +
      `Eingabe fest, oder ignorieren Sie den Hinweis, wenn der Wert keine Datensatz-ID ist.`,
    ja: (p) =>
      `フロー「${p.flow}」のノード「${p.node}」は、フロー「${p.called}」の入力「${p.input}」にレコード ID を渡していますが、` +
      `そのフローにはレコードがどのオブジェクトのものか書かれていません。この入力にオブジェクトを設定してください。値がレコード ID ` +
      `でない場合は無視してかまいません。`,
    ko: (p) =>
      `플로우 "${p.flow}"의 노드 "${p.node}"가 플로우 "${p.called}"의 입력 "${p.input}"에 레코드 ID를 전달하지만, 그 플로우에는 ` +
      `레코드가 어느 개체에 속하는지 적혀 있지 않습니다. 해당 입력에 개체를 지정하세요. 값이 레코드 ID가 아니라면 무시해도 됩니다.`,
  },
  [FLOW_CALLED_INPUT_NOT_FOLLOWED]: {
    en: (p) =>
      `Node "${p.node}" in flow "${p.flow}" will fail: flow "${p.called}" reads record IDs in its input "${p.input}" ` +
      `at more places than can be checked. In that flow, give each loop its own item variable and nest loops less deep.`,
    'zh-Hans': (p) =>
      `流程“${p.flow}”的节点“${p.node}”会失败：流程“${p.called}”在输入“${p.input}”里读取记录 ID 的位置太多，无法逐一检查。` +
      `请在该流程中为每个循环使用各自的条目变量，并减少循环的嵌套层数。`,
    'zh-Hant': (p) =>
      `流程「${p.flow}」的節點「${p.node}」會失敗：流程「${p.called}」在輸入「${p.input}」裡讀取記錄 ID 的位置太多，無法逐一檢查。` +
      `請在該流程中為每個迴圈使用各自的項目變數，並減少迴圈的巢狀層數。`,
    es: (p) =>
      `El nodo "${p.node}" del flujo "${p.flow}" fallará: el flujo "${p.called}" lee ID de registros en su entrada ` +
      `"${p.input}" en más lugares de los que se pueden comprobar. En ese flujo, dé a cada bucle su propia variable de ` +
      `elemento y anide menos los bucles.`,
    ar: (p) =>
      `ستفشل العقدة "${p.node}" في التدفق "${p.flow}": يقرأ التدفق "${p.called}" معرّفات سجلات في مُدخله "${p.input}" في ` +
      `مواضع أكثر مما يمكن التحقق منه. في ذلك التدفق، امنح كل حلقة متغيّر عنصر خاصًا بها وقلّل تداخل الحلقات.`,
    fr: (p) =>
      `Le nœud « ${p.node} » du flux « ${p.flow} » échouera : le flux « ${p.called} » lit des ID d’enregistrements dans ` +
      `son entrée « ${p.input} » à plus d’endroits qu’il n’est possible d’en vérifier. Dans ce flux, donnez à chaque ` +
      `boucle sa propre variable d’élément et imbriquez moins les boucles.`,
    'pt-BR': (p) =>
      `O nó "${p.node}" do fluxo "${p.flow}" falhará: o fluxo "${p.called}" lê IDs de registros na entrada ` +
      `"${p.input}" em mais lugares do que é possível verificar. Nesse fluxo, dê a cada loop sua própria variável de ` +
      `item e aninhe menos os loops.`,
    ru: (p) =>
      `Узел «${p.node}» потока «${p.flow}» завершится ошибкой: поток «${p.called}» читает ID записей во входном ` +
      `параметре «${p.input}» в большем числе мест, чем можно проверить. Задайте в этом потоке каждому циклу свою ` +
      `переменную элемента и уменьшите вложенность циклов.`,
    de: (p) =>
      `Der Knoten „${p.node}“ im Flow „${p.flow}“ schlägt fehl: Der Flow „${p.called}“ liest Datensatz-IDs in seiner ` +
      `Eingabe „${p.input}“ an mehr Stellen, als geprüft werden können. Geben Sie dort jeder Schleife eine eigene ` +
      `Elementvariable und verschachteln Sie die Schleifen weniger tief.`,
    ja: (p) =>
      `フロー「${p.flow}」のノード「${p.node}」は失敗します。フロー「${p.called}」が入力「${p.input}」の中でレコード ID を読む箇所が` +
      `多すぎて、すべてを確認できません。そのフローでは、ループごとに別の項目変数を使い、ループの入れ子を浅くしてください。`,
    ko: (p) =>
      `플로우 "${p.flow}"의 노드 "${p.node}"는 실패합니다. 플로우 "${p.called}"가 입력 "${p.input}"에서 레코드 ID를 읽는 위치가 너무 ` +
      `많아 모두 확인할 수 없습니다. 그 플로우에서 루프마다 별도의 항목 변수를 사용하고 루프 중첩을 줄이세요.`,
  },
});
