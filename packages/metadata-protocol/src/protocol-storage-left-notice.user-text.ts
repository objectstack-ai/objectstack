// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `object-storage-left`
 * (`protocol-storage-left-notice.ts`), in every platform locale, rendered as
 * `protocol-shared-sync-notice.user-text.ts` renders its own.
 *
 * Its reader is the person who uninstalled a package or deleted an object with
 * its data. No screen of the platform deletes a table, so it says where to.
 *
 * Params: `object` is a label, `table` the table's name, `place` a phrase of
 * {@link storagePlace}.
 */

import { renderUserText, userTextLocaleOf } from '@objectstack/lint/runtime';
import type { UserTextEntry, UserTextParams } from '@objectstack/lint/runtime';
import type { PlatformLocaleTag } from '@objectstack/spec/system';

export const STORAGE_LEFT_USER_TEXT: UserTextEntry = {
  en: (p) =>
    `The data of "${p.object}" was not deleted, because its table could not be removed. Table: ${p.table}. Location: ${p.place}. ` +
    `It cannot be removed from this page: once that database can be reached, delete the table there with a database tool. ` +
    `If the package is installed or the object is created again before that, the old records can come back.`,
  'zh-Hans': (p) =>
    `“${p.object}”的数据没有删除，因为它的表没能删掉。表：${p.table}。位置：${p.place}。` +
    `这张表不能在本页面删除：等该数据库可以连接后，请用数据库工具在那里删除它。` +
    `如果在此之前重新安装软件包或重新创建这个对象，旧记录可能会再次出现。`,
  'zh-Hant': (p) =>
    `「${p.object}」的資料沒有刪除，因為它的資料表未能刪除。資料表：${p.table}。位置：${p.place}。` +
    `這張資料表不能在本頁面刪除：等該資料庫可以連線後，請用資料庫工具在那裡刪除它。` +
    `如果在此之前重新安裝軟體套件或重新建立這個物件，舊記錄可能會再次出現。`,
  es: (p) =>
    `Los datos de "${p.object}" no se eliminaron porque no se pudo quitar su tabla. Tabla: ${p.table}. Ubicación: ${p.place}. ` +
    `No se puede quitar desde esta página: cuando se pueda acceder a esa base de datos, elimine allí la tabla con una herramienta de base de datos. ` +
    `Si antes se vuelve a instalar el paquete o a crear el objeto, los registros antiguos pueden reaparecer.`,
  ar: (p) =>
    `لم تُحذف بيانات "${p.object}" لأن جدولها لم يُزَل. الجدول: ${p.table}. الموقع: ${p.place}. ` +
    `لا يمكن إزالته من هذه الصفحة: عندما يصبح الوصول إلى قاعدة البيانات هذه ممكنًا، احذف الجدول هناك بأداة قواعد بيانات. ` +
    `إذا أُعيد تثبيت الحزمة أو إنشاء الكائن قبل ذلك، فقد تظهر السجلات القديمة من جديد.`,
  fr: (p) =>
    `Les données de « ${p.object} » n’ont pas été supprimées, car sa table n’a pas pu être retirée. Table : ${p.table}. Emplacement : ${p.place}. ` +
    `Elle ne peut pas être retirée depuis cette page : dès que cette base de données est accessible, supprimez-y la table avec un outil de base de données. ` +
    `Si le package est réinstallé ou l’objet recréé avant cela, les anciens enregistrements peuvent réapparaître.`,
  'pt-BR': (p) =>
    `Os dados de "${p.object}" não foram excluídos porque a tabela não pôde ser removida. Tabela: ${p.table}. Local: ${p.place}. ` +
    `Ela não pode ser removida nesta página: quando esse banco de dados puder ser acessado, exclua a tabela lá com uma ferramenta de banco de dados. ` +
    `Se antes disso o pacote for instalado ou o objeto for criado novamente, os registros antigos podem reaparecer.`,
  ru: (p) =>
    `Данные «${p.object}» не удалены: не удалось удалить таблицу. Таблица: ${p.table}. Расположение: ${p.place}. ` +
    `На этой странице удалить её нельзя: когда эта база данных станет доступна, удалите таблицу в ней с помощью инструмента для баз данных. ` +
    `Если до этого снова установить пакет или создать объект, старые записи могут появиться снова.`,
  de: (p) =>
    `Die Daten von „${p.object}“ wurden nicht gelöscht, weil die Tabelle nicht entfernt werden konnte. Tabelle: ${p.table}. Ort: ${p.place}. ` +
    `Auf dieser Seite lässt sie sich nicht entfernen: Löschen Sie die Tabelle dort mit einem Datenbankwerkzeug, sobald diese Datenbank erreichbar ist. ` +
    `Wird das Paket vorher erneut installiert oder das Objekt erneut angelegt, können die alten Datensätze wieder erscheinen.`,
  ja: (p) =>
    `「${p.object}」のデータは削除されていません。テーブルを削除できなかったためです。テーブル: ${p.table}。場所: ${p.place}。` +
    `このページからは削除できません。そのデータベースに接続できるようになったら、データベースツールでテーブルを削除してください。` +
    `その前にパッケージを再インストールするか、オブジェクトを作り直すと、古いレコードが再び表示されることがあります。`,
  ko: (p) =>
    `"${p.object}"의 데이터가 삭제되지 않았습니다. 테이블을 제거하지 못했기 때문입니다. 테이블: ${p.table}. 위치: ${p.place}. ` +
    `이 페이지에서는 제거할 수 없습니다. 해당 데이터베이스에 연결할 수 있게 되면 데이터베이스 도구로 그곳에서 테이블을 삭제하세요. ` +
    `그 전에 패키지를 다시 설치하거나 개체를 다시 만들면 이전 레코드가 다시 나타날 수 있습니다.`,
};

/** How each locale names the datasource, the main database, and either of the two. */
const PLACE: Readonly<Record<PlatformLocaleTag, { named: (name: string) => string; main: string; or: string }>> = {
  en: { named: (name) => `datasource "${name}"`, main: 'the main database', or: ' or ' },
  'zh-Hans': { named: (name) => `数据源“${name}”`, main: '主数据库', or: '或' },
  'zh-Hant': { named: (name) => `資料來源「${name}」`, main: '主資料庫', or: '或' },
  es: { named: (name) => `origen de datos "${name}"`, main: 'base de datos principal', or: ' o ' },
  ar: { named: (name) => `مصدر البيانات "${name}"`, main: 'قاعدة البيانات الرئيسية', or: ' أو ' },
  fr: { named: (name) => `source de données « ${name} »`, main: 'base de données principale', or: ' ou ' },
  'pt-BR': { named: (name) => `fonte de dados "${name}"`, main: 'banco de dados principal', or: ' ou ' },
  ru: { named: (name) => `источник данных «${name}»`, main: 'основная база данных', or: ' или ' },
  de: { named: (name) => `Datenquelle „${name}“`, main: 'Hauptdatenbank', or: ' oder ' },
  ja: { named: (name) => `データソース「${name}」`, main: 'メインデータベース', or: 'または' },
  ko: { named: (name) => `데이터 소스 "${name}"`, main: '기본 데이터베이스', or: ' 또는 ' },
};

/** The `place` param: the datasource, the main database, or both where which of them is not known. */
export function storagePlace(storage: { datasource?: string; placeUnknown?: true }, locale: PlatformLocaleTag): string {
  const { named, main, or } = PLACE[locale];
  if (storage.datasource === undefined) return main;
  return storage.placeUnknown ? `${named(storage.datasource)}${or}${main}` : named(storage.datasource);
}

/** The sentence, for the request's locale, else the workspace default, else `en`. */
export function storageLeftUserMessage(params: UserTextParams, locales: readonly (string | null | undefined)[]): string {
  return renderUserText(STORAGE_LEFT_USER_TEXT, params, locales);
}

/** The locale the sentence answers in, so a label and the place are read in the same language. */
export function storageLeftUserTextLocale(locales: readonly (string | null | undefined)[]): PlatformLocaleTag {
  return userTextLocaleOf(STORAGE_LEFT_USER_TEXT, locales);
}
