// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a person reads about a watermarked copy (objectstack#46319): why there
 * is none, sent as the envelope's `userMessage`, and the words added to the
 * copy's file name. In the caller's language through the package's one locale
 * reader (`copy-locale.ts`), else English. None of them tells the person to
 * download the original: the reader is often someone who may not.
 */

import { copyLocaleOf, type CopyLocale } from './copy-locale.js';

export type WatermarkedCopyRefusalWord =
  | 'notOffered'
  | 'typeUnsupported'
  | 'tooLarge'
  | 'passwordProtected'
  | 'failed'
  | 'busy'
  | 'tooManyRequests'
  | 'limitReached'
  | 'previewLimitReached';

/** `{limit}` in `tooLargeOver` is the size limit, as `30 MB`. */
type Words = Record<WatermarkedCopyRefusalWord | 'tooLargeOver' | 'suffix' | 'incompleteSuffix', string>;

const TABLES: Record<CopyLocale, Words> = {
  en: {
    notOffered: 'Watermarked copies are not available here.',
    typeUnsupported: 'This type of file has no watermarked copy.',
    tooLarge: 'This file is too large for a watermarked copy.',
    tooLargeOver: 'This file is over {limit}, the limit for a watermarked copy.',
    passwordProtected: 'This file needs a password to open, so no watermarked copy can be made.',
    failed: 'No watermarked copy of this file could be made. The file may be damaged.',
    busy: 'The server is busy. Try again in a moment.',
    tooManyRequests: 'Too many downloads in a short time. Try again in a minute.',
    limitReached: "This month's watermarked downloads are used up. They are available again on the 1st. You can still view the file online.",
    previewLimitReached: "This month's online previews are used up, and the watermarked copy of this file is made from its preview. They are available again on the 1st.",
    suffix: ' (watermarked)',
    incompleteSuffix: ' (watermarked, incomplete)',
  },
  'zh-CN': {
    notOffered: '这里没有开启水印版下载。',
    typeUnsupported: '此类文件没有水印版。',
    tooLarge: '文件太大，无法生成水印版。',
    tooLargeOver: '文件超过 {limit}，无法生成水印版。',
    passwordProtected: '此文件要密码才能打开，无法生成水印版。',
    failed: '此文件无法生成水印版，文件可能已损坏。',
    busy: '服务器繁忙，请稍后重试。',
    tooManyRequests: '下载太频繁，请一分钟后再试。',
    limitReached: '本月的水印版下载次数已用完，下月 1 日恢复。你仍然可以在线查看。',
    previewLimitReached: '本月的在线预览次数已用完，而此文件的水印版要先生成预览。下月 1 日恢复。',
    suffix: '-水印版',
    incompleteSuffix: '-水印版（不完整）',
  },
  'zh-Hant': {
    notOffered: '這裡沒有開啟浮水印版下載。',
    typeUnsupported: '此類檔案沒有浮水印版。',
    tooLarge: '檔案太大，無法產生浮水印版。',
    tooLargeOver: '檔案超過 {limit}，無法產生浮水印版。',
    passwordProtected: '此檔案需要密碼才能開啟，無法產生浮水印版。',
    failed: '此檔案無法產生浮水印版，檔案可能已損毀。',
    busy: '伺服器忙碌中，請稍後再試。',
    tooManyRequests: '下載過於頻繁，請一分鐘後再試。',
    limitReached: '本月的浮水印版下載次數已用完，下月 1 日恢復。你仍然可以線上檢視。',
    previewLimitReached: '本月的線上預覽次數已用完，而此檔案的浮水印版要先產生預覽。下月 1 日恢復。',
    suffix: '-浮水印版',
    incompleteSuffix: '-浮水印版（不完整）',
  },
  'ja-JP': {
    notOffered: '透かし入りコピーのダウンロードは利用できません。',
    typeUnsupported: 'この種類のファイルには透かし入りコピーがありません。',
    tooLarge: 'ファイルが大きすぎるため、透かし入りコピーを作成できません。',
    tooLargeOver: 'ファイルが {limit} を超えているため、透かし入りコピーを作成できません。',
    passwordProtected: 'このファイルを開くにはパスワードが必要なため、透かし入りコピーを作成できません。',
    failed: '透かし入りコピーを作成できませんでした。ファイルが破損している可能性があります。',
    busy: 'サーバーが混み合っています。しばらくしてからもう一度お試しください。',
    tooManyRequests: 'ダウンロードの間隔が短すぎます。1 分後にもう一度お試しください。',
    limitReached: '今月の透かし入りダウンロードの回数を使い切りました。来月 1 日に再び利用できます。オンラインでの表示は引き続き可能です。',
    previewLimitReached: '今月のオンラインプレビューの回数を使い切りました。このファイルの透かし入りコピーはプレビューから作成されます。来月 1 日に再び利用できます。',
    suffix: '（透かし入り）',
    incompleteSuffix: '（透かし入り・一部のみ）',
  },
  ko: {
    notOffered: '워터마크 사본을 다운로드할 수 없습니다.',
    typeUnsupported: '이 유형의 파일에는 워터마크 사본이 없습니다.',
    tooLarge: '파일이 너무 커서 워터마크 사본을 만들 수 없습니다.',
    tooLargeOver: '파일이 {limit}를 초과하여 워터마크 사본을 만들 수 없습니다.',
    passwordProtected: '이 파일은 암호가 있어야 열 수 있어 워터마크 사본을 만들 수 없습니다.',
    failed: '워터마크 사본을 만들 수 없습니다. 파일이 손상되었을 수 있습니다.',
    busy: '서버가 사용 중입니다. 잠시 후 다시 시도하세요.',
    tooManyRequests: '짧은 시간에 너무 많이 다운로드했습니다. 1분 후 다시 시도하세요.',
    limitReached: '이번 달 워터마크 다운로드 횟수를 모두 사용했습니다. 다음 달 1일에 다시 사용할 수 있습니다. 온라인으로는 계속 볼 수 있습니다.',
    previewLimitReached: '이번 달 온라인 미리보기 횟수를 모두 사용했습니다. 이 파일의 워터마크 사본은 미리보기로 만듭니다. 다음 달 1일에 다시 사용할 수 있습니다.',
    suffix: ' (워터마크)',
    incompleteSuffix: ' (워터마크, 일부)',
  },
  'es-ES': {
    notOffered: 'Las copias con marca de agua no están disponibles aquí.',
    typeUnsupported: 'Este tipo de archivo no tiene copia con marca de agua.',
    tooLarge: 'El archivo es demasiado grande para una copia con marca de agua.',
    tooLargeOver: 'El archivo supera {limit}, el límite para una copia con marca de agua.',
    passwordProtected: 'Este archivo necesita una contraseña para abrirse, así que no se puede crear una copia con marca de agua.',
    failed: 'No se pudo crear una copia con marca de agua. Es posible que el archivo esté dañado.',
    busy: 'El servidor está ocupado. Inténtelo de nuevo en un momento.',
    tooManyRequests: 'Demasiadas descargas en poco tiempo. Inténtelo de nuevo en un minuto.',
    limitReached: 'Se agotaron las descargas con marca de agua de este mes. Volverán a estar disponibles el día 1. Aún puede ver el archivo en línea.',
    previewLimitReached: 'Se agotaron las vistas previas de este mes, y la copia con marca de agua de este archivo se crea a partir de su vista previa. Volverán a estar disponibles el día 1.',
    suffix: ' (marca de agua)',
    incompleteSuffix: ' (marca de agua, incompleto)',
  },
  fr: {
    notOffered: 'Les copies avec filigrane ne sont pas disponibles ici.',
    typeUnsupported: "Ce type de fichier n'a pas de copie avec filigrane.",
    tooLarge: 'Ce fichier est trop volumineux pour une copie avec filigrane.',
    tooLargeOver: 'Ce fichier dépasse {limit}, la limite pour une copie avec filigrane.',
    passwordProtected: "Ce fichier demande un mot de passe à l'ouverture, aucune copie avec filigrane ne peut donc être créée.",
    failed: "La copie avec filigrane n'a pas pu être créée. Le fichier est peut-être endommagé.",
    busy: 'Le serveur est occupé. Réessayez dans un instant.',
    tooManyRequests: 'Trop de téléchargements en peu de temps. Réessayez dans une minute.',
    limitReached: 'Les téléchargements avec filigrane de ce mois sont épuisés. Ils seront de nouveau disponibles le 1er. Vous pouvez toujours consulter le fichier en ligne.',
    previewLimitReached: 'Les aperçus en ligne de ce mois sont épuisés, et la copie avec filigrane de ce fichier est créée à partir de son aperçu. Ils seront de nouveau disponibles le 1er.',
    suffix: ' (filigrane)',
    incompleteSuffix: ' (filigrane, incomplet)',
  },
  de: {
    notOffered: 'Kopien mit Wasserzeichen sind hier nicht verfügbar.',
    typeUnsupported: 'Für diesen Dateityp gibt es keine Kopie mit Wasserzeichen.',
    tooLarge: 'Die Datei ist zu groß für eine Kopie mit Wasserzeichen.',
    tooLargeOver: 'Die Datei ist größer als {limit}, die Grenze für eine Kopie mit Wasserzeichen.',
    passwordProtected: 'Diese Datei lässt sich nur mit Passwort öffnen, daher kann keine Kopie mit Wasserzeichen erstellt werden.',
    failed: 'Die Kopie mit Wasserzeichen konnte nicht erstellt werden. Die Datei ist möglicherweise beschädigt.',
    busy: 'Der Server ist ausgelastet. Versuchen Sie es gleich noch einmal.',
    tooManyRequests: 'Zu viele Downloads in kurzer Zeit. Versuchen Sie es in einer Minute noch einmal.',
    limitReached: 'Die Downloads mit Wasserzeichen für diesen Monat sind aufgebraucht. Ab dem 1. sind sie wieder verfügbar. Online ansehen können Sie die Datei weiterhin.',
    previewLimitReached: 'Die Online-Vorschauen für diesen Monat sind aufgebraucht, und die Kopie mit Wasserzeichen wird aus der Vorschau erstellt. Ab dem 1. sind sie wieder verfügbar.',
    suffix: ' (Wasserzeichen)',
    incompleteSuffix: ' (Wasserzeichen, unvollständig)',
  },
  'pt-BR': {
    notOffered: "Cópias com marca d'água não estão disponíveis aqui.",
    typeUnsupported: "Este tipo de arquivo não tem cópia com marca d'água.",
    tooLarge: "O arquivo é grande demais para uma cópia com marca d'água.",
    tooLargeOver: "O arquivo passa de {limit}, o limite para uma cópia com marca d'água.",
    passwordProtected: "Este arquivo precisa de senha para abrir, por isso não é possível criar uma cópia com marca d'água.",
    failed: "Não foi possível criar a cópia com marca d'água. O arquivo pode estar danificado.",
    busy: 'O servidor está ocupado. Tente novamente em instantes.',
    tooManyRequests: 'Muitos downloads em pouco tempo. Tente novamente em um minuto.',
    limitReached: "Os downloads com marca d'água deste mês acabaram. Eles voltam no dia 1º. Você ainda pode ver o arquivo on-line.",
    previewLimitReached: "As visualizações on-line deste mês acabaram, e a cópia com marca d'água deste arquivo é criada a partir da visualização. Elas voltam no dia 1º.",
    suffix: " (marca d'água)",
    incompleteSuffix: " (marca d'água, incompleto)",
  },
  ru: {
    notOffered: 'Копии с водяным знаком здесь недоступны.',
    typeUnsupported: 'Для файлов этого типа нет копии с водяным знаком.',
    tooLarge: 'Файл слишком большой для копии с водяным знаком.',
    tooLargeOver: 'Файл больше {limit}: это предел для копии с водяным знаком.',
    passwordProtected: 'Этот файл открывается только с паролем, поэтому копию с водяным знаком создать нельзя.',
    failed: 'Не удалось создать копию с водяным знаком. Возможно, файл повреждён.',
    busy: 'Сервер занят. Повторите попытку чуть позже.',
    tooManyRequests: 'Слишком много скачиваний за короткое время. Повторите попытку через минуту.',
    limitReached: 'Скачивания с водяным знаком на этот месяц закончились. Они снова будут доступны 1-го числа. Файл по-прежнему можно просматривать онлайн.',
    previewLimitReached: 'Онлайн-просмотры на этот месяц закончились, а копия этого файла с водяным знаком создаётся из просмотра. Они снова будут доступны 1-го числа.',
    suffix: ' (водяной знак)',
    incompleteSuffix: ' (водяной знак, неполный)',
  },
  ar: {
    notOffered: 'النسخ ذات العلامة المائية غير متاحة هنا.',
    typeUnsupported: 'لا توجد نسخة ذات علامة مائية لهذا النوع من الملفات.',
    tooLarge: 'هذا الملف أكبر من أن تُنشأ له نسخة ذات علامة مائية.',
    tooLargeOver: 'يتجاوز هذا الملف {limit}، وهو الحد الأقصى للنسخة ذات العلامة المائية.',
    passwordProtected: 'يتطلب فتح هذا الملف كلمة مرور، لذلك لا يمكن إنشاء نسخة ذات علامة مائية.',
    failed: 'تعذّر إنشاء نسخة ذات علامة مائية. قد يكون الملف تالفًا.',
    busy: 'الخادم مشغول. حاول مرة أخرى بعد قليل.',
    tooManyRequests: 'عمليات تنزيل كثيرة في وقت قصير. حاول مرة أخرى بعد دقيقة.',
    limitReached: 'استُنفدت تنزيلات العلامة المائية لهذا الشهر، وستتاح مجددًا في اليوم الأول من الشهر القادم. لا يزال بإمكانك عرض الملف على الإنترنت.',
    previewLimitReached: 'استُنفدت المعاينات لهذا الشهر، وتُنشأ النسخة ذات العلامة المائية لهذا الملف من معاينته. ستتاح مجددًا في اليوم الأول من الشهر القادم.',
    suffix: ' (علامة مائية)',
    incompleteSuffix: ' (علامة مائية، غير مكتملة)',
  },
};

/** A size limit as a person reads it. */
const limitText = (bytes: number): string => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

/** The words of the caller's language. */
export function watermarkedCopyWords(locale: string | undefined): {
  suffix: string;
  incompleteSuffix: string;
  refusal: (word: WatermarkedCopyRefusalWord, limitBytes?: number) => string;
} {
  const words = TABLES[copyLocaleOf(locale) ?? 'en'];
  return {
    suffix: words.suffix,
    incompleteSuffix: words.incompleteSuffix,
    refusal: (word, limitBytes) =>
      word === 'tooLarge' && limitBytes !== undefined && limitBytes > 0
        ? words.tooLargeOver.replace('{limit}', limitText(limitBytes))
        : words[word],
  };
}
