// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Built-in translations of the descriptions the platform-injected system
 * fields carry (`../data/injected-system-column-provenance`), beside the ones
 * of their labels (`SYSTEM_FIELD_LABELS` in `i18n-resolver.ts`) and for the
 * same reason: an app's object has no translation entry for a column it never
 * declared, so the English definition reached every reader. The Console shows
 * a field's description on its list column header and under its form control.
 *
 * `en` is the definition's own `description` byte for byte: a row applies only
 * while the served description still equals it, so a description an author
 * wrote is never replaced. The locales are the ones of the label table, which
 * the save door also tries when it puts a served translation back to its
 * source. `i18n-resolver.test.ts` pins both.
 *
 * A translation says what the column means to the reader; which plugin or
 * driver writes it stays in the English text.
 *
 * Internal to `@objectstack/spec`: `translateObject` is the one reader.
 */
export const SYSTEM_FIELD_DESCRIPTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  organization_id: {
    en: 'Tenant scope (stamped on insert by org-scoping; never NULL — a write that names no organization is refused).',
    'zh-CN': '记录所属的组织。创建时由系统写入，不会为空：未指明组织的写入会被拒绝。',
    'ja-JP': 'レコードが属する組織。作成時にシステムが設定し、空にはなりません。組織を特定できない書き込みは拒否されます。',
    'es-ES': 'Organización a la que pertenece el registro. El sistema la asigna al crearlo y nunca queda vacía: se rechaza una escritura que no indica ninguna organización.',
    'zh-Hant': '記錄所屬的組織。建立時由系統寫入，不會為空：未指明組織的寫入會被拒絕。',
    ar: 'المؤسسة التي ينتمي إليها السجل. يعيّنها النظام عند الإنشاء ولا تكون فارغة أبدًا: تُرفض أي كتابة لا تحدد مؤسسة.',
    fr: 'Organisation à laquelle appartient l’enregistrement. Le système la renseigne à la création et elle n’est jamais vide : une écriture qui n’indique aucune organisation est refusée.',
    'pt-BR': 'Organização à qual o registro pertence. O sistema a define na criação e ela nunca fica vazia: uma gravação que não indica nenhuma organização é recusada.',
    ru: 'Организация, которой принадлежит запись. Система указывает её при создании, и она никогда не бывает пустой: сохранение без указания организации отклоняется.',
    de: 'Organisation, zu der der Datensatz gehört. Das System setzt sie beim Anlegen, und sie ist nie leer: Ein Schreibvorgang ohne Angabe einer Organisation wird abgelehnt.',
    ko: '레코드가 속한 조직입니다. 생성할 때 시스템이 설정하며 비어 있을 수 없습니다. 조직을 지정하지 않은 쓰기는 거부됩니다.',
  },
  created_at: {
    en: 'Timestamp when the record was created (auto-populated by the driver).',
    'zh-CN': '记录的创建时间，由系统自动写入。',
    'ja-JP': 'レコードが作成された日時。システムが自動で設定します。',
    'es-ES': 'Fecha y hora de creación del registro. El sistema la asigna automáticamente.',
    'zh-Hant': '記錄的建立時間，由系統自動寫入。',
    ar: 'تاريخ ووقت إنشاء السجل. يعيّنه النظام تلقائيًا.',
    fr: 'Date et heure de création de l’enregistrement. Le système les renseigne automatiquement.',
    'pt-BR': 'Data e hora de criação do registro. O sistema as define automaticamente.',
    ru: 'Дата и время создания записи. Система указывает их автоматически.',
    de: 'Datum und Uhrzeit, zu der der Datensatz angelegt wurde. Das System setzt sie automatisch.',
    ko: '레코드가 생성된 시각입니다. 시스템이 자동으로 설정합니다.',
  },
  created_by: {
    en: 'User who created the record (populated when an authenticated session is present).',
    'zh-CN': '创建该记录的用户。由已登录的用户创建时才有值。',
    'ja-JP': 'レコードを作成したユーザー。サインイン済みのユーザーが作成した場合に設定されます。',
    'es-ES': 'Usuario que creó el registro. Se rellena cuando lo crea un usuario con sesión iniciada.',
    'zh-Hant': '建立該記錄的使用者。由已登入的使用者建立時才有值。',
    ar: 'المستخدم الذي أنشأ السجل. يُملأ عندما ينشئه مستخدم سجّل الدخول.',
    fr: 'Utilisateur qui a créé l’enregistrement. Renseigné lorsqu’un utilisateur connecté le crée.',
    'pt-BR': 'Usuário que criou o registro. É preenchido quando um usuário conectado o cria.',
    ru: 'Пользователь, создавший запись. Заполняется, когда запись создаёт пользователь, выполнивший вход.',
    de: 'Benutzer, der den Datensatz angelegt hat. Wird gefüllt, wenn ein angemeldeter Benutzer ihn anlegt.',
    ko: '레코드를 만든 사용자입니다. 로그인한 사용자가 만들었을 때 채워집니다.',
  },
  updated_at: {
    en: 'Timestamp of the most recent modification (auto-populated by the driver).',
    'zh-CN': '记录最近一次修改的时间，由系统自动写入。',
    'ja-JP': 'レコードが最後に変更された日時。システムが自動で設定します。',
    'es-ES': 'Fecha y hora de la última modificación. El sistema la asigna automáticamente.',
    'zh-Hant': '記錄最近一次修改的時間，由系統自動寫入。',
    ar: 'تاريخ ووقت آخر تعديل على السجل. يعيّنه النظام تلقائيًا.',
    fr: 'Date et heure de la dernière modification. Le système les renseigne automatiquement.',
    'pt-BR': 'Data e hora da última modificação. O sistema as define automaticamente.',
    ru: 'Дата и время последнего изменения. Система указывает их автоматически.',
    de: 'Datum und Uhrzeit der letzten Änderung. Das System setzt sie automatisch.',
    ko: '레코드가 마지막으로 수정된 시각입니다. 시스템이 자동으로 설정합니다.',
  },
  updated_by: {
    en: 'User who last modified the record (populated when an authenticated session is present).',
    'zh-CN': '最近一次修改该记录的用户。由已登录的用户修改时才有值。',
    'ja-JP': 'レコードを最後に変更したユーザー。サインイン済みのユーザーが変更した場合に設定されます。',
    'es-ES': 'Usuario que modificó el registro por última vez. Se rellena cuando lo modifica un usuario con sesión iniciada.',
    'zh-Hant': '最近一次修改該記錄的使用者。由已登入的使用者修改時才有值。',
    ar: 'المستخدم الذي أجرى آخر تعديل على السجل. يُملأ عندما يعدّله مستخدم سجّل الدخول.',
    fr: 'Utilisateur qui a modifié l’enregistrement en dernier. Renseigné lorsqu’un utilisateur connecté le modifie.',
    'pt-BR': 'Usuário que modificou o registro pela última vez. É preenchido quando um usuário conectado o modifica.',
    ru: 'Пользователь, последним изменивший запись. Заполняется, когда запись изменяет пользователь, выполнивший вход.',
    de: 'Benutzer, der den Datensatz zuletzt geändert hat. Wird gefüllt, wenn ein angemeldeter Benutzer ihn ändert.',
    ko: '레코드를 마지막으로 수정한 사용자입니다. 로그인한 사용자가 수정했을 때 채워집니다.',
  },
  owner_id: {
    en: 'Record owner (auto-stamped to the creating user on insert; reassignable). '
      + 'Drives owner-scoped views, reports and notifications.',
    'zh-CN': '记录的负责人。创建时自动设为创建人，之后可以更改。按负责人划分的视图、报表和通知都以此为准。',
    'ja-JP': 'レコードの所有者。作成時は作成者が自動で設定され、後から変更できます。所有者を基準とするビュー、レポート、通知はこの値に従います。',
    'es-ES': 'Propietario del registro. Al crearlo se asigna automáticamente a quien lo crea y después se puede cambiar. Las vistas, los informes y las notificaciones por propietario se basan en este valor.',
    'zh-Hant': '記錄的負責人。建立時自動設為建立者，之後可以更改。依負責人劃分的檢視、報表和通知都以此為準。',
    ar: 'مالك السجل. يُعيَّن تلقائيًا عند الإنشاء إلى من أنشأه، ويمكن تغييره لاحقًا. وتعتمد عليه طرق العرض والتقارير والإشعارات المرتبطة بالمالك.',
    fr: 'Propriétaire de l’enregistrement. À la création, il s’agit automatiquement de la personne qui le crée ; il peut être changé ensuite. Les vues, rapports et notifications par propriétaire s’appuient sur cette valeur.',
    'pt-BR': 'Proprietário do registro. Na criação, é definido automaticamente como quem o cria e pode ser alterado depois. As visualizações, os relatórios e as notificações por proprietário se baseiam neste valor.',
    ru: 'Владелец записи. При создании им автоматически становится создавший её пользователь, позже владельца можно сменить. На это значение опираются представления, отчёты и уведомления по владельцу.',
    de: 'Eigentümer des Datensatzes. Beim Anlegen wird automatisch die anlegende Person eingetragen; das lässt sich später ändern. Ansichten, Berichte und Benachrichtigungen nach Eigentümer richten sich nach diesem Wert.',
    ko: '레코드의 소유자입니다. 생성할 때 만든 사람으로 자동 설정되며 나중에 바꿀 수 있습니다. 소유자 기준의 뷰, 보고서, 알림은 이 값을 따릅니다.',
  },
  owning_company_id: {
    en: 'The company this record belongs to: a business unit of kind company, or empty. Written when the record is '
      + 'created and not changed by an edit (ADR-0117).',
    'zh-CN': '记录归属的公司：类型为「公司」的业务单元，或为空。创建记录时写入，编辑记录不会改变它。',
    'ja-JP': 'レコードが属する会社。種類が「会社」のビジネスユニット、または空です。レコードの作成時に設定され、編集では変わりません。',
    'es-ES': 'Empresa a la que pertenece el registro: una unidad de negocio de tipo empresa, o vacía. Se asigna al crear el registro y no cambia al editarlo.',
    'zh-Hant': '記錄歸屬的公司：類型為「公司」的業務單位，或為空。建立記錄時寫入，編輯記錄不會改變它。',
    ar: 'الشركة التي ينتمي إليها السجل: وحدة أعمال من نوع «شركة»، أو فارغة. تُعيَّن عند إنشاء السجل ولا تتغير عند تعديله.',
    fr: 'Entreprise à laquelle appartient l’enregistrement : une unité commerciale de type « Entreprise », ou vide. Renseignée à la création de l’enregistrement, elle ne change pas lors d’une modification.',
    'pt-BR': 'Empresa à qual o registro pertence: uma unidade de negócios do tipo “Empresa”, ou vazia. É definida na criação do registro e não muda ao editá-lo.',
    ru: 'Компания, которой принадлежит запись: бизнес-подразделение типа «Компания» или пусто. Указывается при создании записи и не меняется при её редактировании.',
    de: 'Unternehmen, zu dem der Datensatz gehört: eine Geschäftseinheit der Art „Unternehmen“ oder leer. Wird beim Anlegen des Datensatzes gesetzt und durch Bearbeiten nicht geändert.',
    ko: '레코드가 속한 회사입니다. 유형이 ‘회사’인 사업부이거나 비어 있습니다. 레코드를 만들 때 설정되며 편집해도 바뀌지 않습니다.',
  },
  queue: {
    en: 'Ownership queue (a queue machine name). With no owner the record sits in this queue for its members to '
      + 'claim; with an owner it is the home queue a release returns the record to.',
    'zh-CN': '记录所在的队列，值为队列的机器名称。没有负责人时，记录在此队列中等待成员领取；有负责人时，释放后的记录回到此队列。',
    'ja-JP': 'レコードが入るキュー（キューのマシン名）。所有者がいない間は、このキューのメンバーが引き受けるのを待ちます。所有者がいる場合は、解放されたレコードが戻るキューです。',
    'es-ES': 'Cola del registro (nombre de máquina de la cola). Sin propietario, el registro espera en esta cola a que un miembro lo tome; con propietario, es la cola a la que vuelve al liberarlo.',
    'zh-Hant': '記錄所在的佇列，值為佇列的機器名稱。沒有負責人時，記錄在此佇列中等待成員領取；有負責人時，釋放後的記錄回到此佇列。',
    ar: 'قائمة الانتظار التي يوجد فيها السجل (الاسم البرمجي للقائمة). عندما لا يكون للسجل مالك، ينتظر في هذه القائمة حتى يتولاه أحد أعضائها؛ وعندما يكون له مالك، فهي القائمة التي يعود إليها عند تحريره.',
    fr: 'File d’attente de l’enregistrement (nom technique de la file). Sans propriétaire, l’enregistrement y attend qu’un membre le prenne en charge ; avec un propriétaire, c’est la file où il revient lorsqu’il est libéré.',
    'pt-BR': 'Fila do registro (nome de máquina da fila). Sem proprietário, o registro aguarda nesta fila até que um membro o assuma; com proprietário, é a fila para a qual ele volta ao ser liberado.',
    ru: 'Очередь, в которой находится запись (машинное имя очереди). Без владельца запись ждёт в этой очереди, пока её не возьмёт участник; при наличии владельца это очередь, в которую запись вернётся после освобождения.',
    de: 'Warteschlange des Datensatzes (Maschinenname der Warteschlange). Ohne Eigentümer wartet der Datensatz hier, bis ein Mitglied ihn übernimmt; mit Eigentümer ist es die Warteschlange, in die er bei der Freigabe zurückkehrt.',
    ko: '레코드가 있는 대기열입니다(대기열의 머신 이름). 소유자가 없으면 이 대기열에서 구성원이 맡기를 기다리고, 소유자가 있으면 레코드를 해제했을 때 돌아가는 대기열입니다.',
  },
};
