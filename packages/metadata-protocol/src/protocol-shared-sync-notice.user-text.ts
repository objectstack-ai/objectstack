// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of the shared-sync notices
 * (`protocol-shared-sync-notice.ts`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`), under the ladder of
 * `@objectstack/lint/runtime` as `build-probes.user-text.ts` uses it.
 *
 * Their reader is the person who switched a sync on or off in Studio. Each
 * sentence says which other sync writes the same records and what that means
 * for the records, in no term of the mapping (`upsertKey`, a read position).
 *
 * | rule | params |
 * |---|---|
 * | `sync-records-shared` | `job`, `object`, `others` |
 * | `sync-records-overwritten` | `job`, `object`, `others` |
 * | `sync-records-left-shared` | `job`, `object`, `others` |
 *
 * `job` and `object` are labels. `others` is a list {@link sharedSyncJobList}
 * wrote: each job's label with its package's name, because a duplicated
 * package's job has the label of the original.
 */

import { renderUserText, userTextLocaleOf } from '@objectstack/lint/runtime';
import type { UserTextEntry, UserTextParams } from '@objectstack/lint/runtime';
import type { PlatformLocaleTag } from '@objectstack/spec/system';

/** The rule id of a job switched on beside another one that writes the same records. Stable across releases. */
export const SYNC_RECORDS_SHARED = 'sync-records-shared';
/** The rule id of the same, where the two sources are set up differently. Stable across releases. */
export const SYNC_RECORDS_OVERWRITTEN = 'sync-records-overwritten';
/** The rule id of a job that stopped writing records another job still writes. Stable across releases. */
export const SYNC_RECORDS_LEFT_SHARED = 'sync-records-left-shared';

export type SharedSyncRule = typeof SYNC_RECORDS_SHARED | typeof SYNC_RECORDS_OVERWRITTEN | typeof SYNC_RECORDS_LEFT_SHARED;

const SHARED: UserTextEntry = {
  en: (p) =>
    `"${p.job}" and ${p.others} now write the same records in "${p.object}". Nothing is duplicated while they run. ` +
    `If you later switch one off or remove its records, records the other also uses can be left out of date or go missing.`,
  'zh-Hans': (p) =>
    `“${p.job}”和${p.others}现在会写入“${p.object}”中的同一批记录。同时运行时不会产生重复记录。` +
    `但以后如果停用其中一个，或清除它的记录，另一个也在用的记录可能会过时或缺失。`,
  'zh-Hant': (p) =>
    `「${p.job}」和${p.others}現在會寫入「${p.object}」中的同一批記錄。同時執行時不會產生重複記錄。` +
    `但以後如果停用其中一個，或清除它的記錄，另一個也在用的記錄可能會過時或缺失。`,
  es: (p) =>
    `"${p.job}" y ${p.others} escriben ahora los mismos registros en "${p.object}". Mientras se ejecutan, no se duplica nada. ` +
    `Si más adelante desactiva uno o elimina sus registros, los que también usa el otro pueden quedar desactualizados o faltar.`,
  ar: (p) =>
    `تكتب "${p.job}" و${p.others} الآن السجلات نفسها في "${p.object}". لا يتكرر أي سجل أثناء تشغيلهما. ` +
    `إذا أوقفت إحداهما لاحقًا أو أزلت سجلاتها، فقد تصبح سجلات تستخدمها الأخرى أيضًا قديمة أو مفقودة.`,
  fr: (p) =>
    `« ${p.job} » et ${p.others} écrivent désormais les mêmes enregistrements dans « ${p.object} ». Rien n’est dupliqué tant qu’elles s’exécutent. ` +
    `Si vous en désactivez une plus tard ou supprimez ses enregistrements, ceux que l’autre utilise aussi peuvent devenir obsolètes ou manquer.`,
  'pt-BR': (p) =>
    `"${p.job}" e ${p.others} agora gravam os mesmos registros em "${p.object}". Nada é duplicado enquanto estão em execução. ` +
    `Se mais tarde você desativar uma delas ou remover os registros dela, registros que a outra também usa podem ficar desatualizados ou faltar.`,
  ru: (p) =>
    `«${p.job}» и ${p.others} теперь записывают одни и те же записи в «${p.object}». Пока они работают, дубликаты не появляются. ` +
    `Если позже отключить одно из заданий или удалить его записи, записи, нужные и другому, могут устареть или пропасть.`,
  de: (p) =>
    `„${p.job}“ und ${p.others} schreiben jetzt dieselben Datensätze in „${p.object}“. Solange beide laufen, entsteht nichts doppelt. ` +
    `Wenn Sie später einen davon ausschalten oder seine Datensätze entfernen, können Datensätze, die auch der andere nutzt, veralten oder fehlen.`,
  ja: (p) =>
    `「${p.job}」と${p.others}は、「${p.object}」の同じレコードに書き込むようになりました。両方が動いている間、レコードは重複しません。` +
    `後で一方をオフにしたり、そのレコードを削除したりすると、もう一方も使うレコードが古いまま残ったり、なくなったりすることがあります。`,
  ko: (p) =>
    `"${p.job}" 및 ${p.others} 작업이 이제 "${p.object}"의 같은 레코드에 씁니다. 함께 실행되는 동안에는 중복이 생기지 않습니다. ` +
    `나중에 하나를 끄거나 그 레코드를 제거하면, 다른 작업도 사용하는 레코드가 오래된 상태로 남거나 없어질 수 있습니다.`,
};

const OVERWRITTEN: UserTextEntry = {
  en: (p) =>
    `"${p.job}" and ${p.others} write the same records in "${p.object}" but their sources are set up differently. ` +
    `Where both send a record with the same key, each run overwrites what the other wrote. If they are not the same records, give one of them its own object.`,
  'zh-Hans': (p) =>
    `“${p.job}”和${p.others}会写入“${p.object}”中的同一批记录，但数据来源的设置不同。` +
    `两边有编号相同的记录时，每次运行都会覆盖对方写入的内容。如果它们不是同一批数据，请让其中一个写入单独的对象。`,
  'zh-Hant': (p) =>
    `「${p.job}」和${p.others}會寫入「${p.object}」中的同一批記錄，但資料來源的設定不同。` +
    `兩邊有編號相同的記錄時，每次執行都會覆蓋對方寫入的內容。如果它們不是同一批資料，請讓其中一個寫入單獨的物件。`,
  es: (p) =>
    `"${p.job}" y ${p.others} escriben los mismos registros en "${p.object}", pero sus orígenes están configurados de forma distinta. ` +
    `Cuando ambos envían un registro con la misma clave, cada ejecución sobrescribe lo que escribió el otro. Si no son los mismos registros, asigne a uno de ellos su propio objeto.`,
  ar: (p) =>
    `تكتب "${p.job}" و${p.others} السجلات نفسها في "${p.object}" لكن إعدادات مصدريهما مختلفة. ` +
    `عندما ترسل كلتاهما سجلًا بالمفتاح نفسه، يستبدل كل تشغيل ما كتبته الأخرى. إذا لم تكن السجلات نفسها، فخصّص لإحداهما كائنًا خاصًا بها.`,
  fr: (p) =>
    `« ${p.job} » et ${p.others} écrivent les mêmes enregistrements dans « ${p.object} », mais leurs sources sont configurées différemment. ` +
    `Quand les deux envoient un enregistrement de même clé, chaque exécution écrase ce que l’autre a écrit. S’il ne s’agit pas des mêmes enregistrements, donnez à l’une d’elles son propre objet.`,
  'pt-BR': (p) =>
    `"${p.job}" e ${p.others} gravam os mesmos registros em "${p.object}", mas as origens estão configuradas de forma diferente. ` +
    `Quando ambas enviam um registro com a mesma chave, cada execução sobrescreve o que a outra gravou. Se não forem os mesmos registros, dê a uma delas um objeto próprio.`,
  ru: (p) =>
    `«${p.job}» и ${p.others} записывают одни и те же записи в «${p.object}», но их источники настроены по-разному. ` +
    `Если оба присылают запись с одинаковым ключом, каждый запуск перезаписывает то, что записало другое задание. Если это разные данные, назначьте одному из них отдельный объект.`,
  de: (p) =>
    `„${p.job}“ und ${p.others} schreiben dieselben Datensätze in „${p.object}“, ihre Quellen sind aber unterschiedlich eingerichtet. ` +
    `Senden beide einen Datensatz mit demselben Schlüssel, überschreibt jeder Lauf, was der andere geschrieben hat. Sind es nicht dieselben Datensätze, geben Sie einem davon ein eigenes Objekt.`,
  ja: (p) =>
    `「${p.job}」と${p.others}は「${p.object}」の同じレコードに書き込みますが、読み取り元の設定が異なります。` +
    `両方が同じキーのレコードを送ると、実行のたびに相手が書いた内容を上書きします。同じデータでない場合は、一方に専用のオブジェクトを割り当ててください。`,
  ko: (p) =>
    `"${p.job}" 및 ${p.others} 작업은 "${p.object}"의 같은 레코드에 쓰지만 원본 설정이 서로 다릅니다. ` +
    `둘 다 같은 키의 레코드를 보내면 실행할 때마다 상대가 쓴 내용을 덮어씁니다. 같은 데이터가 아니라면 하나에 별도의 개체를 지정하세요.`,
};

const LEFT_SHARED: UserTextEntry = {
  en: (p) =>
    `"${p.job}" no longer writes to "${p.object}"; ${p.others} still does. The records stay. ` +
    `Those "${p.job}" wrote last can keep an old value, or stay after they were deleted in the source.`,
  'zh-Hans': (p) =>
    `“${p.job}”不再写入“${p.object}”，${p.others}仍在写入。已有的记录会保留。` +
    `其中最后由“${p.job}”写入的记录，可能停留在旧值，也可能在来源中已删除却仍然保留。`,
  'zh-Hant': (p) =>
    `「${p.job}」不再寫入「${p.object}」，${p.others}仍在寫入。已有的記錄會保留。` +
    `其中最後由「${p.job}」寫入的記錄，可能停留在舊值，也可能在來源中已刪除卻仍然保留。`,
  es: (p) =>
    `"${p.job}" ya no escribe en "${p.object}"; ${p.others} sigue haciéndolo. Los registros se conservan. ` +
    `Los que "${p.job}" escribió por última vez pueden conservar un valor antiguo o seguir ahí aunque se hayan eliminado en el origen.`,
  ar: (p) =>
    `لم تعد "${p.job}" تكتب في "${p.object}"، وما زالت ${p.others} تكتب فيه. تبقى السجلات كما هي. ` +
    `السجلات التي كانت "${p.job}" آخر من كتبها قد تحتفظ بقيمة قديمة، أو تبقى بعد حذفها من المصدر.`,
  fr: (p) =>
    `« ${p.job} » n’écrit plus dans « ${p.object} » ; ${p.others} continue. Les enregistrements restent. ` +
    `Ceux que « ${p.job} » a écrits en dernier peuvent garder une ancienne valeur, ou rester après leur suppression dans la source.`,
  'pt-BR': (p) =>
    `"${p.job}" não grava mais em "${p.object}"; ${p.others} continua gravando. Os registros permanecem. ` +
    `Os que "${p.job}" gravou por último podem manter um valor antigo ou permanecer depois de excluídos na origem.`,
  ru: (p) =>
    `«${p.job}» больше не записывает в «${p.object}»; ${p.others} продолжает. Записи остаются. ` +
    `Те, что последним записало «${p.job}», могут сохранить старое значение или остаться после удаления в источнике.`,
  de: (p) =>
    `„${p.job}“ schreibt nicht mehr in „${p.object}“; ${p.others} schreibt weiter. Die Datensätze bleiben. ` +
    `Die zuletzt von „${p.job}“ geschriebenen können einen alten Wert behalten oder bleiben, obwohl sie in der Quelle gelöscht wurden.`,
  ja: (p) =>
    `「${p.job}」は「${p.object}」に書き込まなくなりました。${p.others}は引き続き書き込みます。レコードは残ります。` +
    `最後に「${p.job}」が書き込んだレコードは、古い値のままになったり、ソースで削除された後も残ったりすることがあります。`,
  ko: (p) =>
    `"${p.job}" 작업은 더 이상 "${p.object}"에 쓰지 않으며, ${p.others} 작업은 계속 씁니다. 레코드는 그대로 남습니다. ` +
    `"${p.job}" 작업이 마지막으로 쓴 레코드는 오래된 값을 유지하거나, 원본에서 삭제된 뒤에도 남아 있을 수 있습니다.`,
};

export const SHARED_SYNC_USER_TEXT: Readonly<Record<SharedSyncRule, UserTextEntry>> = Object.freeze({
  [SYNC_RECORDS_SHARED]: SHARED,
  [SYNC_RECORDS_OVERWRITTEN]: OVERWRITTEN,
  [SYNC_RECORDS_LEFT_SHARED]: LEFT_SHARED,
});

/** One rule's sentence, for the request's locale, else the workspace default, else `en`. */
export function sharedSyncUserMessage(
  rule: SharedSyncRule,
  params: UserTextParams,
  locales: readonly (string | null | undefined)[],
): string {
  return renderUserText(SHARED_SYNC_USER_TEXT[rule], params, locales);
}

/** The locale the sentences answer in, so a label is read in the same language. Every entry answers in every locale. */
export function sharedSyncUserTextLocale(locales: readonly (string | null | undefined)[]): PlatformLocaleTag {
  return userTextLocaleOf(SHARED, locales);
}

/** How each locale writes a quoted label, the package it is in, and a list. */
const LIST: Readonly<Record<PlatformLocaleTag, { quote: readonly [string, string]; holder: readonly [string, string]; join: string }>> = {
  en: { quote: ['"', '"'], holder: [' (', ')'], join: ', ' },
  'zh-Hans': { quote: ['“', '”'], holder: ['（', '）'], join: '、' },
  'zh-Hant': { quote: ['「', '」'], holder: ['（', '）'], join: '、' },
  es: { quote: ['"', '"'], holder: [' (', ')'], join: ', ' },
  ar: { quote: ['"', '"'], holder: [' (', ')'], join: '، ' },
  fr: { quote: ['« ', ' »'], holder: [' (', ')'], join: ', ' },
  'pt-BR': { quote: ['"', '"'], holder: [' (', ')'], join: ', ' },
  ru: { quote: ['«', '»'], holder: [' (', ')'], join: ', ' },
  de: { quote: ['„', '“'], holder: [' (', ')'], join: ', ' },
  ja: { quote: ['「', '」'], holder: ['（', '）'], join: '、' },
  ko: { quote: ['"', '"'], holder: [' (', ')'], join: ', ' },
};

/** The `others` param: every job by its label, with its package's name where it has one. */
export function sharedSyncJobList(jobs: ReadonlyArray<{ label: string; holder?: string }>, locale: PlatformLocaleTag): string {
  const { quote, holder, join } = LIST[locale];
  return jobs.map((job) => `${quote[0]}${job.label}${quote[1]}${job.holder ? `${holder[0]}${job.holder}${holder[1]}` : ''}`).join(join);
}
