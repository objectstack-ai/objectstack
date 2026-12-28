// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46424] What a person reads when the action they started ran out of time:
 * the `userMessage` beside the runner's developer sentence, in their language
 * and with the action's label.
 *
 * The runner decides which of the two it is and says so by code
 * (`actionTimeoutAnswer`, `quickjs-runner.ts`); this module only words it, so a
 * sentence that says "nothing was saved" is never written anywhere else.
 *
 * The rows are the platform locale table's languages (`PLATFORM_LOCALES`,
 * `@objectstack/spec/system`). They are held here and not in the operation
 * message catalog (`BUILTIN_OPERATION_MESSAGES`), which carries four of them.
 */

import { itemOwnerPackageId, readItemTranslation, resolveBundleLocale, type PlatformLocaleTag } from '@objectstack/spec/system';
import { resolveI18nLabel, type I18nLabel } from '@objectstack/spec/ui';
import { actionOwnObject, negotiatedLocale, type HookRefusalI18nSource } from './hook-refusal-catalogue.js';
import { ACTION_TIMED_OUT, type ActionTimeoutCode } from './quickjs-runner.js';

interface TimeoutWords {
  /** The action, with no label to name it by. */
  unnamed: string;
  named(label: string): string;
  timedOut(action: string): string;
  resultUnknown(action: string): string;
}

const WORDS: Readonly<Record<PlatformLocaleTag, TimeoutWords>> = {
  en: {
    unnamed: 'This',
    named: (label) => `“${label}”`,
    timedOut: (action) => `${action} took too long and was stopped. Nothing was saved. Please try again.`,
    resultUnknown: (action) => `${action} took too long, and its result is not known. Check the record before you try again.`,
  },
  'zh-Hans': {
    unnamed: '该操作',
    named: (label) => `「${label}」`,
    timedOut: (action) => `${action}用时过长，已被停止。没有保存任何内容，请重试。`,
    resultUnknown: (action) => `${action}用时过长，结果未知。请先查看相关记录，再决定是否重试。`,
  },
  'zh-Hant': {
    unnamed: '此操作',
    named: (label) => `「${label}」`,
    timedOut: (action) => `${action}耗時過長，已被停止。沒有儲存任何內容，請再試一次。`,
    resultUnknown: (action) => `${action}耗時過長，結果不明。請先查看相關記錄，再決定是否重試。`,
  },
  es: {
    unnamed: 'La acción',
    named: (label) => `La acción «${label}»`,
    timedOut: (action) => `${action} tardó demasiado y se detuvo. No se guardó nada. Inténtelo de nuevo.`,
    resultUnknown: (action) => `${action} tardó demasiado y no se conoce su resultado. Revise el registro antes de volver a intentarlo.`,
  },
  ar: {
    unnamed: 'الإجراء',
    named: (label) => `الإجراء «${label}»`,
    timedOut: (action) => `استغرق ${action} وقتًا أطول من اللازم وتم إيقافه. لم يتم حفظ أي شيء. يُرجى المحاولة مرة أخرى.`,
    resultUnknown: (action) => `استغرق ${action} وقتًا أطول من اللازم، ونتيجته غير معروفة. تحقق من السجل قبل المحاولة مرة أخرى.`,
  },
  fr: {
    unnamed: 'L’action',
    named: (label) => `L’action « ${label} »`,
    timedOut: (action) => `${action} a pris trop de temps et a été arrêtée. Rien n’a été enregistré. Veuillez réessayer.`,
    resultUnknown: (action) => `${action} a pris trop de temps et son résultat n’est pas connu. Vérifiez l’enregistrement avant de réessayer.`,
  },
  'pt-BR': {
    unnamed: 'A ação',
    named: (label) => `A ação “${label}”`,
    timedOut: (action) => `${action} demorou demais e foi interrompida. Nada foi salvo. Tente novamente.`,
    resultUnknown: (action) => `${action} demorou demais e o resultado não é conhecido. Verifique o registro antes de tentar novamente.`,
  },
  ru: {
    unnamed: 'Действие',
    named: (label) => `Действие «${label}»`,
    timedOut: (action) => `${action} выполнялось слишком долго и было остановлено. Ничего не сохранено. Повторите попытку.`,
    resultUnknown: (action) => `${action} выполнялось слишком долго, и его результат неизвестен. Проверьте запись, прежде чем повторять попытку.`,
  },
  de: {
    unnamed: 'Die Aktion',
    named: (label) => `Die Aktion „${label}“`,
    timedOut: (action) => `${action} hat zu lange gedauert und wurde abgebrochen. Es wurde nichts gespeichert. Bitte versuchen Sie es erneut.`,
    resultUnknown: (action) => `${action} hat zu lange gedauert, und das Ergebnis ist nicht bekannt. Prüfen Sie den Datensatz, bevor Sie es erneut versuchen.`,
  },
  ja: {
    unnamed: 'この操作',
    named: (label) => `「${label}」`,
    timedOut: (action) => `${action}は時間がかかりすぎたため停止されました。何も保存されていません。もう一度お試しください。`,
    resultUnknown: (action) => `${action}は時間がかかりすぎたため、結果を確認できません。再試行する前にレコードを確認してください。`,
  },
  ko: {
    unnamed: '이 작업',
    named: (label) => `‘${label}’ 작업`,
    timedOut: (action) => `${action}이 너무 오래 걸려 중지되었습니다. 저장된 내용은 없습니다. 다시 시도해 주세요.`,
    resultUnknown: (action) => `${action}이 너무 오래 걸려 결과를 알 수 없습니다. 다시 시도하기 전에 레코드를 확인하세요.`,
  },
};

/** What the sentence needs of an action: where its label's translation is, and the label it declares. */
export interface TimedOutAction {
  name: string;
  objectName?: string;
  object?: string;
  label?: unknown;
}

/** The action's label in `locale`: its translation, else the declared one, else `undefined`. Never its machine name. */
function labelOf(action: TimedOutAction, locale: string, i18n: HookRefusalI18nSource | undefined): string | undefined {
  const object = actionOwnObject(action);
  const key = `${object === undefined ? 'globalActions' : `objects.${object}._actions`}.${action.name}.label`;
  let translated: string | undefined;
  try {
    const service = i18n?.();
    if (service) translated = readItemTranslation(service, key, negotiatedLocale(service, locale), itemOwnerPackageId(action) ?? i18n?.packageId);
  } catch {
    // A label that cannot be translated is shown as declared.
  }
  const label = translated ?? resolveI18nLabel(action.label as I18nLabel | undefined, locale);
  return typeof label === 'string' && label.trim() !== '' ? label : undefined;
}

/**
 * The sentence for `code` in the caller's language: the request's `locale`,
 * then the `workspaceLocale`, then English, as every refusal of the action
 * doors reads it (`operationUserMessage`, `@objectstack/core`).
 */
export function actionTimeoutMessage(
  code: ActionTimeoutCode,
  action: TimedOutAction,
  caller: { locale?: unknown; workspaceLocale?: unknown } | null | undefined,
  i18n?: HookRefusalI18nSource,
): string {
  let locale = 'en';
  let row: string | undefined;
  for (const asked of [caller?.locale, caller?.workspaceLocale]) {
    if (typeof asked !== 'string' || asked === '') continue;
    row = resolveBundleLocale(WORDS, asked);
    if (row === undefined) continue;
    locale = asked;
    break;
  }
  const words = WORDS[(row ?? 'en') as PlatformLocaleTag];
  const label = labelOf(action, locale, i18n);
  const subject = label === undefined ? words.unnamed : words.named(label);
  return code === ACTION_TIMED_OUT ? words.timedOut(subject) : words.resultUnknown(subject);
}
