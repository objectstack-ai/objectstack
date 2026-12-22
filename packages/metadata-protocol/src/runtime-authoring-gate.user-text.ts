// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of the runtime authoring gate's own hierarchy-scope
 * finding (`findHierarchyScopeCapabilityGaps`, `runtime-authoring-gate.ts`), in
 * every platform locale (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`).
 *
 * ## Why it is here and not in the lint catalog
 *
 * The producer of a finding composes the sentence its user reads, in the
 * request's language, and no consumer keeps a translation table. Whether a
 * hierarchy resolver is mounted is a fact about the deployment, so the gate
 * itself produces this finding: no `@objectstack/lint` rule owns the id, and
 * `FINDING_USER_TEXT_CATALOG` has no entry for it. `build-probes.user-text.ts`
 * is this package's precedent. The locale ladder is the lint package's
 * (`renderUserText`): the request's locale, else the workspace default, else
 * `en`.
 *
 * ## Who reads it
 *
 * The person who saved or published a permission set. The same sentence serves
 * a draft's warning and a publish's refusal, so it states the setting, its
 * effect and the change to make, and never says whether the write landed. The
 * developer detail (the capability, the package) stays in the finding's
 * `message` and `hint`.
 *
 * ## The words
 *
 * The record-scope words are the ones Setup shows for these settings, copied
 * per locale from the access vocabulary
 * (`packages/plugins/plugin-security/src/translations/access-vocabulary.ts`,
 * `securityAccessOperation*Scope` and `securityAccessValueScope*`). Copied, not
 * imported: that package depends on this one.
 */

import { renderUserText } from '@objectstack/lint/runtime';
import type { UserTextParams } from '@objectstack/lint/runtime';
import type { findHierarchyScopeGrants } from '@objectstack/spec/security';
import type { PlatformLocaleTag } from '@objectstack/spec/system';

type HierarchyScopeGrant = ReturnType<typeof findHierarchyScopeGrants>[number];

/** What the sentence interpolates: the two names as the user knows them, and the setting as stored. */
export interface HierarchyScopeUserTextParams {
    /** The permission set's label, else its API name. */
    readonly permissionSet: string;
    /** The object's label where the gate holds the object, else its API name. */
    readonly object: string;
    readonly key: HierarchyScopeGrant['key'];
    readonly scope: HierarchyScopeGrant['scope'];
}

/** One locale's names for the two settings and the five record scopes. */
type ScopeWords = Readonly<Record<HierarchyScopeGrant['key'] | HierarchyScopeGrant['scope'] | 'own' | 'org', string>>;

/** One locale's sentence, over names and words already resolved. */
type ScopeSentence = (p: {
    readonly set: string;
    readonly object: string;
    readonly setting: string;
    readonly scope: string;
    readonly own: string;
    readonly org: string;
}) => string;

const entryOf = (words: ScopeWords, sentence: ScopeSentence) => (p: UserTextParams): string =>
    sentence({
        set: p.permissionSet!,
        object: p.object!,
        setting: words[p.key as HierarchyScopeGrant['key']],
        scope: words[p.scope as HierarchyScopeGrant['scope']],
        own: words.own,
        org: words.org,
    });

/** The finding's sentences. Typed by the platform locale table, so a locale added there does not compile without one. */
export const HIERARCHY_SCOPE_USER_TEXT: Readonly<Record<PlatformLocaleTag, (p: UserTextParams) => string>> = Object.freeze({
    en: entryOf({
        readScope: 'Record scope (view)',
        writeScope: 'Record scope (change)',
        own: 'Own',
        own_and_reports: 'Own and reports',
        unit: 'Own department',
        unit_and_below: 'Department and below',
        org: 'Whole organization',
    }, (p) =>
        `In permission set "${p.set}", "${p.setting}" for "${p.object}" is set to "${p.scope}", which this environment ` +
        `does not support: people with this set would reach only their own records. Choose "${p.own}" or "${p.org}" instead.`),
    'zh-Hans': entryOf({
        readScope: '记录范围（看）',
        writeScope: '记录范围（改）',
        own: '本人',
        own_and_reports: '本人及下属',
        unit: '本部门',
        unit_and_below: '本部门及下级',
        org: '全组织',
    }, (p) =>
        `权限集“${p.set}”中“${p.object}”的“${p.setting}”设为“${p.scope}”，当前环境不支持这一档：` +
        `拥有该权限集的人实际只能触及自己的记录。请改为“${p.own}”或“${p.org}”。`),
    'zh-Hant': entryOf({
        readScope: '記錄範圍（檢視）',
        writeScope: '記錄範圍（變更）',
        own: '本人',
        own_and_reports: '本人及下屬',
        unit: '本部門',
        unit_and_below: '本部門及下級',
        org: '全組織',
    }, (p) =>
        `權限集「${p.set}」中「${p.object}」的「${p.setting}」設為「${p.scope}」，目前環境不支援這個範圍：` +
        `擁有該權限集的人實際只能觸及自己的記錄。請改為「${p.own}」或「${p.org}」。`),
    es: entryOf({
        readScope: 'Ámbito de registros (ver)',
        writeScope: 'Ámbito de registros (modificar)',
        own: 'Propios',
        own_and_reports: 'Propios y de subordinados',
        unit: 'Departamento propio',
        unit_and_below: 'Departamento e inferiores',
        org: 'Toda la organización',
    }, (p) =>
        `En el conjunto de permisos "${p.set}", "${p.setting}" de "${p.object}" tiene el valor "${p.scope}", que este ` +
        `entorno no admite: quienes tengan este conjunto solo accederían a sus propios registros. Elija "${p.own}" o ` +
        `"${p.org}" en su lugar.`),
    ar: entryOf({
        readScope: 'نطاق السجلات (العرض)',
        writeScope: 'نطاق السجلات (التغيير)',
        own: 'الخاصة به',
        own_and_reports: 'الخاصة به وبمرؤوسيه',
        unit: 'قسمه',
        unit_and_below: 'القسم وما دونه',
        org: 'المؤسسة بأكملها',
    }, (p) =>
        `في مجموعة الأذونات "${p.set}"، ضُبط "${p.setting}" للكائن "${p.object}" على "${p.scope}"، وهو نطاق لا تدعمه ` +
        `هذه البيئة: لن يصل حاملو هذه المجموعة إلا إلى سجلاتهم الخاصة. اختر "${p.own}" أو "${p.org}" بدلاً منه.`),
    fr: entryOf({
        readScope: 'Portée des enregistrements (consulter)',
        writeScope: 'Portée des enregistrements (modifier)',
        own: 'Les siens',
        own_and_reports: 'Les siens et ceux de ses subordonnés',
        unit: 'Son service',
        unit_and_below: 'Son service et ses sous-services',
        org: 'Toute l’organisation',
    }, (p) =>
        `Dans l’ensemble d’autorisations « ${p.set} », « ${p.setting} » pour « ${p.object} » est réglé sur ` +
        `« ${p.scope} », que cet environnement ne prend pas en charge : les détenteurs de cet ensemble n’accéderaient ` +
        `qu’à leurs propres enregistrements. Choisissez plutôt « ${p.own} » ou « ${p.org} ».`),
    'pt-BR': entryOf({
        readScope: 'Escopo de registros (ver)',
        writeScope: 'Escopo de registros (alterar)',
        own: 'Próprios',
        own_and_reports: 'Próprios e dos subordinados',
        unit: 'Próprio departamento',
        unit_and_below: 'Departamento e abaixo',
        org: 'Toda a organização',
    }, (p) =>
        `No conjunto de permissões "${p.set}", "${p.setting}" de "${p.object}" está definido como "${p.scope}", o que ` +
        `este ambiente não oferece: quem tem este conjunto acessaria apenas os próprios registros. Escolha ` +
        `"${p.own}" ou "${p.org}".`),
    ru: entryOf({
        readScope: 'Область записей (просмотр)',
        writeScope: 'Область записей (изменение)',
        own: 'Свои',
        own_and_reports: 'Свои и подчинённых',
        unit: 'Своего отдела',
        unit_and_below: 'Отдела и нижестоящих',
        org: 'Вся организация',
    }, (p) =>
        `В наборе разрешений «${p.set}» для «${p.object}» параметр «${p.setting}» имеет значение «${p.scope}», которое ` +
        `эта среда не поддерживает: владельцы набора получат доступ только к собственным записям. Выберите ` +
        `«${p.own}» или «${p.org}».`),
    de: entryOf({
        readScope: 'Datensatzbereich (ansehen)',
        writeScope: 'Datensatzbereich (ändern)',
        own: 'Eigene',
        own_and_reports: 'Eigene und die der Unterstellten',
        unit: 'Eigene Abteilung',
        unit_and_below: 'Abteilung und darunter',
        org: 'Gesamte Organisation',
    }, (p) =>
        `Im Berechtigungssatz „${p.set}“ steht „${p.setting}“ für „${p.object}“ auf „${p.scope}“. Diese Umgebung ` +
        `unterstützt das nicht: Inhaber dieses Satzes würden nur ihre eigenen Datensätze erreichen. Wählen Sie ` +
        `stattdessen „${p.own}“ oder „${p.org}“.`),
    ja: entryOf({
        readScope: 'レコード範囲（参照）',
        writeScope: 'レコード範囲（変更）',
        own: '本人',
        own_and_reports: '本人と部下',
        unit: '自部門',
        unit_and_below: '自部門と下位部門',
        org: '組織全体',
    }, (p) =>
        `権限セット「${p.set}」では、「${p.object}」の「${p.setting}」が「${p.scope}」に設定されていますが、この環境では` +
        `サポートされていません。この権限セットを持つユーザーが実際に扱えるのは自分のレコードだけになります。` +
        `「${p.own}」または「${p.org}」に変更してください。`),
    ko: entryOf({
        readScope: '레코드 범위(보기)',
        writeScope: '레코드 범위(변경)',
        own: '본인',
        own_and_reports: '본인 및 부하 직원',
        unit: '소속 부서',
        unit_and_below: '부서 및 하위 부서',
        org: '조직 전체',
    }, (p) =>
        `권한 세트 "${p.set}"에서 "${p.object}"의 "${p.setting}" 설정값이 "${p.scope}"입니다. 이 환경에서는 이 범위를 ` +
        `지원하지 않으므로 이 권한 세트의 보유자는 자신의 레코드에만 접근하게 됩니다. "${p.own}" 또는 "${p.org}" 중에서 선택하세요.`),
});

/** The finding's sentence, in the first of `locales` that names a platform locale, else `en`. */
export function hierarchyScopeUserMessage(
    params: HierarchyScopeUserTextParams,
    locales: readonly (string | null | undefined)[],
): string {
    return renderUserText(HIERARCHY_SCOPE_USER_TEXT, { ...params }, locales);
}
