// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `job-not-scheduled`
 * (`protocol-job-schedule-advisory.ts`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`), under the ladder of
 * `@objectstack/lint/runtime` as `build-probes.user-text.ts` uses it.
 *
 * Its reader is the person who saved a background job in Studio. `job` is the
 * job's label. The sentence names what there is to check and not the thrown
 * reason, which stays in the developer's `message`.
 */

import { renderUserText, userTextLocaleOf } from '@objectstack/lint/runtime';
import type { UserTextEntry, UserTextParams } from '@objectstack/lint/runtime';
import type { PlatformLocaleTag } from '@objectstack/spec/system';

export const JOB_NOT_SCHEDULED_USER_TEXT: UserTextEntry = {
  en: (p) => `"${p.job}" is saved, but it does not run. Check its schedule and its organization, then save it again.`,
  'zh-Hans': (p) => `“${p.job}”已保存，但不会运行。请检查它的运行时间和所属组织，然后重新保存。`,
  'zh-Hant': (p) => `「${p.job}」已儲存，但不會執行。請檢查它的執行時間和所屬組織，然後重新儲存。`,
  es: (p) => `"${p.job}" se guardó, pero no se ejecuta. Revise su programación y su organización y vuelva a guardar.`,
  ar: (p) => `تم حفظ "${p.job}" لكنها لا تعمل. تحقّق من جدولها ومن مؤسستها ثم احفظها مرة أخرى.`,
  fr: (p) => `« ${p.job} » est enregistrée, mais elle ne s’exécute pas. Vérifiez sa planification et son organisation, puis enregistrez-la de nouveau.`,
  'pt-BR': (p) => `"${p.job}" foi salva, mas não é executada. Verifique o agendamento e a organização e salve novamente.`,
  ru: (p) => `Задание «${p.job}» сохранено, но не выполняется. Проверьте его расписание и организацию и сохраните снова.`,
  de: (p) => `„${p.job}“ ist gespeichert, wird aber nicht ausgeführt. Prüfen Sie den Zeitplan und die Organisation und speichern Sie erneut.`,
  ja: (p) => `「${p.job}」は保存されましたが、実行されません。スケジュールと組織を確認して、もう一度保存してください。`,
  ko: (p) => `"${p.job}" 작업이 저장되었지만 실행되지 않습니다. 일정과 조직을 확인한 다음 다시 저장하세요.`,
};

export function jobNotScheduledUserMessage(params: UserTextParams, locales: readonly (string | null | undefined)[]): string {
  return renderUserText(JOB_NOT_SCHEDULED_USER_TEXT, params, locales);
}

/** The locale the sentence answers in, so the job's label is read in the same language. */
export function jobScheduleUserTextLocale(locales: readonly (string | null | undefined)[]): PlatformLocaleTag {
  return userTextLocaleOf(JOB_NOT_SCHEDULED_USER_TEXT, locales);
}
