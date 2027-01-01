// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46424] What a person reads when the action they started ran out of time, or
 * [#46713] when its own code crashed: the `userMessage` beside the developer
 * sentence, in their language and with the action's label.
 *
 * The runner decides whether something may be stored and says so, by code for a
 * timeout (`actionTimeoutAnswer`, `quickjs-runner.ts`) and by the mark for a
 * crash (`action-crash-mark.ts`); this module only words it, so a sentence that
 * says "nothing was saved" is never written anywhere else.
 *
 * The rows are the platform locale table's languages (`PLATFORM_LOCALES`,
 * `@objectstack/spec/system`). They are held here and not in the operation
 * message catalog (`BUILTIN_OPERATION_MESSAGES`), which carries four of them.
 */

import { itemOwnerPackageId, readItemTranslation, resolveBundleLocale, type PlatformLocaleTag } from '@objectstack/spec/system';
import { readerTextLocale } from '@objectstack/types';
import { resolveI18nLabel, type I18nLabel } from '@objectstack/spec/ui';
import type { ActionBodyCrash } from './action-crash-mark.js';
import { actionOwnObject, type HookRefusalI18nSource } from './hook-refusal-catalogue.js';
import { ACTION_TIMED_OUT, type ActionTimeoutCode } from './quickjs-runner.js';

interface EndingWords {
  /** The action, with no label to name it by. */
  unnamed: string;
  named(label: string): string;
  timedOut(action: string): string;
  resultUnknown(action: string): string;
  /** The action's own code failed, and nothing it wrote is stored. */
  crashed(action: string): string;
  /** The action's own code failed, and what it wrote may be stored. */
  crashedPartWay(action: string): string;
}

const WORDS: Readonly<Record<PlatformLocaleTag, EndingWords>> = {
  en: {
    unnamed: 'This',
    named: (label) => `“${label}”`,
    timedOut: (action) => `${action} took too long and was stopped. Nothing was saved. Please try again.`,
    resultUnknown: (action) => `${action} took too long, and its result is not known. Check the record before you try again.`,
    crashed: (action) => `${action} could not finish because of an error in the app. Nothing was saved. Trying again will not help. Please tell your administrator.`,
    crashedPartWay: (action) => `${action} could not finish because of an error in the app, and part of its work may have been saved. Check the record, do not run it again, and tell your administrator.`,
  },
  'zh-Hans': {
    unnamed: '该操作',
    named: (label) => `「${label}」`,
    timedOut: (action) => `${action}用时过长，已被停止。没有保存任何内容，请重试。`,
    resultUnknown: (action) => `${action}用时过长，结果未知。请先查看相关记录，再决定是否重试。`,
    crashed: (action) => `${action}未能完成，因为应用出现错误。没有保存任何内容。重试不会有用，请联系管理员。`,
    crashedPartWay: (action) => `${action}未能完成，因为应用出现错误，部分内容可能已经保存。请先查看相关记录，不要重复执行，并联系管理员。`,
  },
  'zh-Hant': {
    unnamed: '此操作',
    named: (label) => `「${label}」`,
    timedOut: (action) => `${action}耗時過長，已被停止。沒有儲存任何內容，請再試一次。`,
    resultUnknown: (action) => `${action}耗時過長，結果不明。請先查看相關記錄，再決定是否重試。`,
    crashed: (action) => `${action}未能完成，因為應用程式發生錯誤。沒有儲存任何內容。重試不會有用，請聯絡系統管理員。`,
    crashedPartWay: (action) => `${action}未能完成，因為應用程式發生錯誤，部分內容可能已經儲存。請先查看相關記錄，不要重複執行，並聯絡系統管理員。`,
  },
  es: {
    unnamed: 'La acción',
    named: (label) => `La acción «${label}»`,
    timedOut: (action) => `${action} tardó demasiado y se detuvo. No se guardó nada. Inténtelo de nuevo.`,
    resultUnknown: (action) => `${action} tardó demasiado y no se conoce su resultado. Revise el registro antes de volver a intentarlo.`,
    crashed: (action) => `${action} no pudo completarse por un error de la aplicación. No se guardó nada. Volver a intentarlo no servirá. Avise a su administrador.`,
    crashedPartWay: (action) => `${action} no pudo completarse por un error de la aplicación, y es posible que se haya guardado una parte. Revise el registro, no vuelva a ejecutarla y avise a su administrador.`,
  },
  ar: {
    unnamed: 'الإجراء',
    named: (label) => `الإجراء «${label}»`,
    timedOut: (action) => `استغرق ${action} وقتًا أطول من اللازم وتم إيقافه. لم يتم حفظ أي شيء. يُرجى المحاولة مرة أخرى.`,
    resultUnknown: (action) => `استغرق ${action} وقتًا أطول من اللازم، ونتيجته غير معروفة. تحقق من السجل قبل المحاولة مرة أخرى.`,
    crashed: (action) => `تعذّر إكمال ${action} بسبب خطأ في التطبيق. لم يتم حفظ أي شيء. لن تفيد إعادة المحاولة. يُرجى إبلاغ المسؤول.`,
    crashedPartWay: (action) => `تعذّر إكمال ${action} بسبب خطأ في التطبيق، وربما تم حفظ جزء من العمل. تحقق من السجل، ولا تكرر التنفيذ، وأبلغ المسؤول.`,
  },
  fr: {
    unnamed: 'L’action',
    named: (label) => `L’action « ${label} »`,
    timedOut: (action) => `${action} a pris trop de temps et a été arrêtée. Rien n’a été enregistré. Veuillez réessayer.`,
    resultUnknown: (action) => `${action} a pris trop de temps et son résultat n’est pas connu. Vérifiez l’enregistrement avant de réessayer.`,
    crashed: (action) => `${action} n’a pas pu se terminer à cause d’une erreur dans l’application. Rien n’a été enregistré. Réessayer ne servira à rien. Veuillez prévenir votre administrateur.`,
    crashedPartWay: (action) => `${action} n’a pas pu se terminer à cause d’une erreur dans l’application, et une partie a peut-être été enregistrée. Vérifiez l’enregistrement, ne relancez pas l’action et prévenez votre administrateur.`,
  },
  'pt-BR': {
    unnamed: 'A ação',
    named: (label) => `A ação “${label}”`,
    timedOut: (action) => `${action} demorou demais e foi interrompida. Nada foi salvo. Tente novamente.`,
    resultUnknown: (action) => `${action} demorou demais e o resultado não é conhecido. Verifique o registro antes de tentar novamente.`,
    crashed: (action) => `${action} não pôde ser concluída por causa de um erro no aplicativo. Nada foi salvo. Tentar novamente não vai ajudar. Avise o administrador.`,
    crashedPartWay: (action) => `${action} não pôde ser concluída por causa de um erro no aplicativo, e parte do trabalho pode ter sido salva. Verifique o registro, não a execute novamente e avise o administrador.`,
  },
  ru: {
    unnamed: 'Действие',
    named: (label) => `Действие «${label}»`,
    timedOut: (action) => `${action} выполнялось слишком долго и было остановлено. Ничего не сохранено. Повторите попытку.`,
    resultUnknown: (action) => `${action} выполнялось слишком долго, и его результат неизвестен. Проверьте запись, прежде чем повторять попытку.`,
    crashed: (action) => `${action} не удалось завершить из-за ошибки в приложении. Ничего не сохранено. Повторная попытка не поможет. Сообщите администратору.`,
    crashedPartWay: (action) => `${action} не удалось завершить из-за ошибки в приложении, и часть изменений могла сохраниться. Проверьте запись, не запускайте действие повторно и сообщите администратору.`,
  },
  de: {
    unnamed: 'Die Aktion',
    named: (label) => `Die Aktion „${label}“`,
    timedOut: (action) => `${action} hat zu lange gedauert und wurde abgebrochen. Es wurde nichts gespeichert. Bitte versuchen Sie es erneut.`,
    resultUnknown: (action) => `${action} hat zu lange gedauert, und das Ergebnis ist nicht bekannt. Prüfen Sie den Datensatz, bevor Sie es erneut versuchen.`,
    crashed: (action) => `${action} konnte wegen eines Fehlers in der App nicht abgeschlossen werden. Es wurde nichts gespeichert. Ein neuer Versuch hilft nicht. Bitte informieren Sie Ihren Administrator.`,
    crashedPartWay: (action) => `${action} konnte wegen eines Fehlers in der App nicht abgeschlossen werden, und ein Teil wurde möglicherweise gespeichert. Prüfen Sie den Datensatz, führen Sie die Aktion nicht erneut aus und informieren Sie Ihren Administrator.`,
  },
  ja: {
    unnamed: 'この操作',
    named: (label) => `「${label}」`,
    timedOut: (action) => `${action}は時間がかかりすぎたため停止されました。何も保存されていません。もう一度お試しください。`,
    resultUnknown: (action) => `${action}は時間がかかりすぎたため、結果を確認できません。再試行する前にレコードを確認してください。`,
    crashed: (action) => `${action}はアプリのエラーのため完了できませんでした。何も保存されていません。再試行しても解決しません。管理者に連絡してください。`,
    crashedPartWay: (action) => `${action}はアプリのエラーのため完了できませんでした。一部が保存されている可能性があります。レコードを確認し、再実行せずに管理者に連絡してください。`,
  },
  ko: {
    unnamed: '이 작업',
    named: (label) => `‘${label}’ 작업`,
    timedOut: (action) => `${action}이 너무 오래 걸려 중지되었습니다. 저장된 내용은 없습니다. 다시 시도해 주세요.`,
    resultUnknown: (action) => `${action}이 너무 오래 걸려 결과를 알 수 없습니다. 다시 시도하기 전에 레코드를 확인하세요.`,
    crashed: (action) => `앱 오류로 ${action}을 완료하지 못했습니다. 저장된 내용은 없습니다. 다시 시도해도 해결되지 않습니다. 관리자에게 알려 주세요.`,
    crashedPartWay: (action) => `앱 오류로 ${action}을 완료하지 못했으며, 일부가 저장되었을 수 있습니다. 레코드를 확인하고, 다시 실행하지 말고 관리자에게 알려 주세요.`,
  },
};

/** What the sentence needs of an action: where its label's translation is, and the label it declares. */
export interface EndedAction {
  name: string;
  objectName?: string;
  object?: string;
  label?: unknown;
}

/** The action's label in `locale`: its translation, else the declared one, else `undefined`. Never its machine name. */
function labelOf(action: EndedAction, locale: string, i18n: HookRefusalI18nSource | undefined): string | undefined {
  const object = actionOwnObject(action);
  const key = `${object === undefined ? 'globalActions' : `objects.${object}._actions`}.${action.name}.label`;
  let translated: string | undefined;
  try {
    const service = i18n?.();
    const packageId = itemOwnerPackageId(action) ?? i18n?.packageId;
    if (service) translated = readItemTranslation(service, key, readerTextLocale(service, key, locale, packageId), packageId);
  } catch {
    // A label that cannot be translated is shown as declared.
  }
  const label = translated ?? resolveI18nLabel(action.label as I18nLabel | undefined, locale);
  return typeof label === 'string' && label.trim() !== '' ? label : undefined;
}

type Caller = { locale?: unknown; workspaceLocale?: unknown } | null | undefined;

/**
 * The words for `caller`, and the action as they name it: in the request's
 * `locale`, then the `workspaceLocale`, then English, as every refusal of the
 * action doors reads it (`operationUserMessage`, `@objectstack/core`).
 */
function wordsFor(action: EndedAction, caller: Caller, i18n: HookRefusalI18nSource | undefined): { words: EndingWords; subject: string } {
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
  return { words, subject: label === undefined ? words.unnamed : words.named(label) };
}

/** The sentence for a timeout of `code`, in the caller's language. */
export function actionTimeoutMessage(
  code: ActionTimeoutCode,
  action: EndedAction,
  caller: Caller,
  i18n?: HookRefusalI18nSource,
): string {
  const { words, subject } = wordsFor(action, caller, i18n);
  return code === ACTION_TIMED_OUT ? words.timedOut(subject) : words.resultUnknown(subject);
}

/** [#46713] The sentence for a crash of the action's own code, in the caller's language. */
export function actionCrashMessage(
  crash: Pick<ActionBodyCrash, 'mayBeStored'>,
  action: EndedAction,
  caller: Caller,
  i18n?: HookRefusalI18nSource,
): string {
  const { words, subject } = wordsFor(action, caller, i18n);
  return crash.mayBeStored ? words.crashedPartWay(subject) : words.crashed(subject);
}
