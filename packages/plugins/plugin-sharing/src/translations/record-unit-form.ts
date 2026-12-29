// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D5, D6] What the sharing-rule form says where a rule cannot take the
 * business unit from the record, in the shipped languages. HAND-AUTHORED; read by
 * `../record-unit-form-text.ts`.
 *
 * The name in quotes is the option's own label in the console
 * (`setupAccess.sharingRule.record_unit` of `@object-ui/i18n`): change the two together.
 */

import type { SharingLocale } from './pages.js';

const en = {
  recordUnitNotServed:
    'This environment cannot share with a "Business unit on the record" yet, because its database stores a share for each person and not for each business unit. You can choose a fixed business unit instead.',
  recordUnitPlatformObject:
    'This object belongs to the platform, so a rule on it cannot share with a "Business unit on the record". Choose another recipient type.',
  recordUnitOtherStorage:
    'The way this object\'s records are stored does not support sharing with a "Business unit on the record". Choose another recipient type.',
  recordUnitNoField: 'This object has no field that holds a business unit. Add one first.',
  recordUnitNoFieldRemedy: 'Once you have added the field, come back here to choose it. The rule cannot be saved until then.',
};

export const recordUnitFormMessages: Readonly<Record<SharingLocale, typeof en>> = {
  en,
  'zh-CN': {
    recordUnitNotServed: '这个环境暂时不能按「记录上的业务单元」共享，因为它的数据库按人保存共享，不按业务单元保存。可以先选一个固定的业务单元。',
    recordUnitPlatformObject: '这是平台自带的对象，它的规则不能按「记录上的业务单元」共享。请选择其他接收方类型。',
    recordUnitOtherStorage: '这个对象的数据存放方式不支持按「记录上的业务单元」共享。请选择其他接收方类型。',
    recordUnitNoField: '这个对象没有填业务单元的字段，请先添加一个。',
    recordUnitNoFieldRemedy: '添加字段以后，回到这里就能选到它。现在保存不了。',
  },
  'zh-Hant': {
    recordUnitNotServed: '這個環境暫時不能按「記錄上的業務單位」共用，因為它的資料庫按人儲存共用，不按業務單位儲存。可以先選一個固定的業務單位。',
    recordUnitPlatformObject: '這是平台內建的物件，它的規則不能按「記錄上的業務單位」共用。請選擇其他接收方類型。',
    recordUnitOtherStorage: '這個物件的資料存放方式不支援按「記錄上的業務單位」共用。請選擇其他接收方類型。',
    recordUnitNoField: '這個物件沒有填業務單位的欄位，請先新增一個。',
    recordUnitNoFieldRemedy: '新增欄位以後，回到這裡就能選到它。現在無法儲存。',
  },
  'ja-JP': {
    recordUnitNotServed: 'この環境では、データベースが共有をビジネスユニットごとではなくユーザーごとに保存するため、まだ「レコード上のビジネスユニット」と共有できません。代わりに特定のビジネスユニットを選択できます。',
    recordUnitPlatformObject: 'これはプラットフォームのオブジェクトのため、ルールで「レコード上のビジネスユニット」と共有できません。別の受信者タイプを選択してください。',
    recordUnitOtherStorage: 'このオブジェクトのデータの保存方法は、「レコード上のビジネスユニット」との共有に対応していません。別の受信者タイプを選択してください。',
    recordUnitNoField: 'このオブジェクトにはビジネスユニットを保持するフィールドがありません。先に追加してください。',
    recordUnitNoFieldRemedy: 'フィールドを追加すると、ここで選択できるようになります。それまではルールを保存できません。',
  },
  'es-ES': {
    recordUnitNotServed: 'Este entorno todavía no puede compartir con la «Unidad de negocio del registro», porque su base de datos guarda lo compartido por persona y no por unidad de negocio. Puede elegir una unidad de negocio fija.',
    recordUnitPlatformObject: 'Este objeto pertenece a la plataforma, así que una regla sobre él no puede compartir con la «Unidad de negocio del registro». Elija otro tipo de destinatario.',
    recordUnitOtherStorage: 'La forma en que se almacenan los registros de este objeto no permite compartir con la «Unidad de negocio del registro». Elija otro tipo de destinatario.',
    recordUnitNoField: 'Este objeto no tiene ningún campo que contenga una unidad de negocio. Añada uno primero.',
    recordUnitNoFieldRemedy: 'Cuando haya añadido el campo, vuelva aquí para elegirlo. Hasta entonces no se puede guardar la regla.',
  },
  ar: {
    recordUnitNotServed: 'لا يمكن لهذه البيئة بعد المشاركة مع «وحدة الأعمال في السجل»، لأن قاعدة بياناتها تحفظ المشاركة لكل شخص وليس لكل وحدة أعمال. يمكنك اختيار وحدة أعمال ثابتة بدلاً من ذلك.',
    recordUnitPlatformObject: 'هذا الكائن تابع للمنصة، لذلك لا يمكن لقاعدة عليه المشاركة مع «وحدة الأعمال في السجل». اختر نوع مستلم آخر.',
    recordUnitOtherStorage: 'طريقة تخزين سجلات هذا الكائن لا تدعم المشاركة مع «وحدة الأعمال في السجل». اختر نوع مستلم آخر.',
    recordUnitNoField: 'لا يحتوي هذا الكائن على حقل يحمل وحدة أعمال. أضف حقلاً أولاً.',
    recordUnitNoFieldRemedy: 'بعد إضافة الحقل، عد إلى هنا لاختياره. لا يمكن حفظ القاعدة قبل ذلك.',
  },
  fr: {
    recordUnitNotServed: 'Cet environnement ne peut pas encore partager avec l’« Unité commerciale de l’enregistrement », car sa base de données conserve les partages par personne et non par unité commerciale. Vous pouvez choisir une unité commerciale fixe.',
    recordUnitPlatformObject: 'Cet objet appartient à la plateforme : une règle sur cet objet ne peut pas partager avec l’« Unité commerciale de l’enregistrement ». Choisissez un autre type de destinataire.',
    recordUnitOtherStorage: 'Le mode de stockage des enregistrements de cet objet ne permet pas de partager avec l’« Unité commerciale de l’enregistrement ». Choisissez un autre type de destinataire.',
    recordUnitNoField: 'Cet objet n’a aucun champ contenant une unité commerciale. Ajoutez-en un d’abord.',
    recordUnitNoFieldRemedy: 'Une fois le champ ajouté, revenez ici pour le choisir. La règle ne peut pas être enregistrée avant.',
  },
  'pt-BR': {
    recordUnitNotServed: 'Este ambiente ainda não pode compartilhar com a "Unidade de negócios do registro", porque o banco de dados guarda o compartilhamento por pessoa, e não por unidade de negócios. Você pode escolher uma unidade de negócios fixa.',
    recordUnitPlatformObject: 'Este objeto pertence à plataforma, por isso uma regra nele não pode compartilhar com a "Unidade de negócios do registro". Escolha outro tipo de destinatário.',
    recordUnitOtherStorage: 'A forma como os registros deste objeto são armazenados não permite compartilhar com a "Unidade de negócios do registro". Escolha outro tipo de destinatário.',
    recordUnitNoField: 'Este objeto não tem nenhum campo que contenha uma unidade de negócios. Adicione um primeiro.',
    recordUnitNoFieldRemedy: 'Depois de adicionar o campo, volte aqui para escolhê-lo. Até lá, a regra não pode ser salva.',
  },
  ru: {
    recordUnitNotServed: 'Эта среда пока не может предоставлять доступ получателю «Подразделение из записи», потому что её база данных хранит доступ по людям, а не по подразделениям. Можно выбрать конкретное подразделение.',
    recordUnitPlatformObject: 'Это объект платформы, поэтому правило для него не может предоставлять доступ получателю «Подразделение из записи». Выберите другой тип получателя.',
    recordUnitOtherStorage: 'Способ хранения записей этого объекта не поддерживает доступ для получателя «Подразделение из записи». Выберите другой тип получателя.',
    recordUnitNoField: 'У этого объекта нет поля, в котором указано подразделение. Сначала добавьте его.',
    recordUnitNoFieldRemedy: 'Когда поле будет добавлено, вернитесь сюда и выберите его. До этого правило нельзя сохранить.',
  },
  de: {
    recordUnitNotServed: 'Diese Umgebung kann noch nicht mit dem „Geschäftsbereich im Datensatz“ teilen, weil ihre Datenbank Freigaben pro Person und nicht pro Geschäftsbereich speichert. Sie können stattdessen einen festen Geschäftsbereich wählen.',
    recordUnitPlatformObject: 'Dieses Objekt gehört zur Plattform, daher kann eine Regel dafür nicht mit dem „Geschäftsbereich im Datensatz“ teilen. Wählen Sie einen anderen Empfängertyp.',
    recordUnitOtherStorage: 'Die Art, wie die Datensätze dieses Objekts gespeichert sind, unterstützt das Teilen mit dem „Geschäftsbereich im Datensatz“ nicht. Wählen Sie einen anderen Empfängertyp.',
    recordUnitNoField: 'Dieses Objekt hat kein Feld, das einen Geschäftsbereich enthält. Fügen Sie zuerst eines hinzu.',
    recordUnitNoFieldRemedy: 'Sobald Sie das Feld hinzugefügt haben, können Sie es hier auswählen. Bis dahin lässt sich die Regel nicht speichern.',
  },
  ko: {
    recordUnitNotServed: '이 환경은 데이터베이스가 공유를 사업부가 아니라 사람별로 저장하기 때문에 아직 "레코드의 사업부"와 공유할 수 없습니다. 대신 특정 사업부를 선택할 수 있습니다.',
    recordUnitPlatformObject: '플랫폼에 속한 개체이므로 이 개체의 규칙은 "레코드의 사업부"와 공유할 수 없습니다. 다른 수신자 유형을 선택하세요.',
    recordUnitOtherStorage: '이 개체의 레코드 저장 방식은 "레코드의 사업부"와의 공유를 지원하지 않습니다. 다른 수신자 유형을 선택하세요.',
    recordUnitNoField: '이 개체에는 사업부를 담는 필드가 없습니다. 먼저 필드를 추가하세요.',
    recordUnitNoFieldRemedy: '필드를 추가한 뒤 여기로 돌아오면 선택할 수 있습니다. 그 전에는 규칙을 저장할 수 없습니다.',
  },
};
