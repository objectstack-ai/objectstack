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
  },
  created_at: {
    en: 'Timestamp when the record was created (auto-populated by the driver).',
    'zh-CN': '记录的创建时间，由系统自动写入。',
    'ja-JP': 'レコードが作成された日時。システムが自動で設定します。',
    'es-ES': 'Fecha y hora de creación del registro. El sistema la asigna automáticamente.',
  },
  created_by: {
    en: 'User who created the record (populated when an authenticated session is present).',
    'zh-CN': '创建该记录的用户。由已登录的用户创建时才有值。',
    'ja-JP': 'レコードを作成したユーザー。サインイン済みのユーザーが作成した場合に設定されます。',
    'es-ES': 'Usuario que creó el registro. Se rellena cuando lo crea un usuario con sesión iniciada.',
  },
  updated_at: {
    en: 'Timestamp of the most recent modification (auto-populated by the driver).',
    'zh-CN': '记录最近一次修改的时间，由系统自动写入。',
    'ja-JP': 'レコードが最後に変更された日時。システムが自動で設定します。',
    'es-ES': 'Fecha y hora de la última modificación. El sistema la asigna automáticamente.',
  },
  updated_by: {
    en: 'User who last modified the record (populated when an authenticated session is present).',
    'zh-CN': '最近一次修改该记录的用户。由已登录的用户修改时才有值。',
    'ja-JP': 'レコードを最後に変更したユーザー。サインイン済みのユーザーが変更した場合に設定されます。',
    'es-ES': 'Usuario que modificó el registro por última vez. Se rellena cuando lo modifica un usuario con sesión iniciada.',
  },
  owner_id: {
    en: 'Record owner (auto-stamped to the creating user on insert; reassignable). '
      + 'Drives owner-scoped views, reports and notifications.',
    'zh-CN': '记录的负责人。创建时自动设为创建人，之后可以更改。按负责人划分的视图、报表和通知都以此为准。',
    'ja-JP': 'レコードの所有者。作成時は作成者が自動で設定され、後から変更できます。所有者を基準とするビュー、レポート、通知はこの値に従います。',
    'es-ES': 'Propietario del registro. Al crearlo se asigna automáticamente a quien lo crea y después se puede cambiar. Las vistas, los informes y las notificaciones por propietario se basan en este valor.',
  },
  owning_business_unit_id: {
    en: 'Record-level business-unit ownership (ADR-0117 D1). Server-stamped scope anchor; '
      + 'NULL until the stamping middleware lands.',
    'zh-CN': '记录所属的业务单元。只由系统写入；在系统开始写入之前为空。',
    'ja-JP': 'レコードが属するビジネスユニット。システムだけが設定し、設定が始まるまでは空です。',
    'es-ES': 'Unidad de negocio a la que pertenece el registro. Solo la asigna el sistema; está vacía hasta que el sistema empiece a asignarla.',
  },
  owning_company_id: {
    en: 'The company this record belongs to: a business unit of kind company, or empty. Written when the record is '
      + 'created and not changed by an edit (ADR-0117).',
    'zh-CN': '记录归属的公司：类型为「公司」的业务单元，或为空。创建记录时写入，编辑记录不会改变它。',
    'ja-JP': 'レコードが属する会社。種類が「会社」のビジネスユニット、または空です。レコードの作成時に設定され、編集では変わりません。',
    'es-ES': 'Empresa a la que pertenece el registro: una unidad de negocio de tipo empresa, o vacía. Se asigna al crear el registro y no cambia al editarlo.',
  },
  queue: {
    en: 'Ownership queue (a queue machine name). With no owner the record sits in this queue for its members to '
      + 'claim; with an owner it is the home queue a release returns the record to.',
    'zh-CN': '记录所在的队列，值为队列的机器名称。没有负责人时，记录在此队列中等待成员领取；有负责人时，释放后的记录回到此队列。',
    'ja-JP': 'レコードが入るキュー（キューのマシン名）。所有者がいない間は、このキューのメンバーが引き受けるのを待ちます。所有者がいる場合は、解放されたレコードが戻るキューです。',
    'es-ES': 'Cola del registro (nombre de máquina de la cola). Sin propietario, el registro espera en esta cola a que un miembro lo tome; con propietario, es la cola a la que vuelve al liberarlo.',
  },
};
