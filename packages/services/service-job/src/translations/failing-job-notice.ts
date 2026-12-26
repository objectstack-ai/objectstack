// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The texts of the notice about jobs that keep failing (`../failing-job-notice.ts`),
 * of its topic for the topic pickers, and of its settings page
 * (`../failing-job-settings.ts`), in the shipped languages.
 *
 * The messages are the `messages` group of this package's bundle: single-segment
 * ids that start with `jobFailing`, the English record the one source and every
 * fallback. The page's English is the settings manifest itself. "Job Runs" is
 * the name of the Setup entry that lists the runs, in each language as
 * `@objectstack/platform-objects` writes it.
 */

import type { PlatformTranslationData, TranslationData } from '@objectstack/spec/system';
import { FAILING_JOBS_NAMESPACE } from '../failing-job-settings.js';

type Messages = NonNullable<TranslationData['messages']>;

export const enFailingJobMessages = {
  jobFailingTitleOne: 'The job {{job}} keeps failing',
  jobFailingTitleMany: '{{count}} jobs keep failing',
  jobFailingItem: '{{job}}: failed {{failures}} times in a row since {{since}}',
  jobFailingSeparator: '\n',
  jobFailingBody: '{{jobs}}\n\nThe runs and their errors are in Setup, under “Job Runs”; “Run Again” there runs a job once more. You get no other notice about a job until it has worked and fails again.',
  jobFailingTopicLabel: 'A job keeps failing',
  jobFailingTopicDescription: 'A background job failed several times in a row; the administrators are told which one and since when.',
  jobFailingTitleVariable: 'The title of the notice.',
  jobFailingBodyVariable: 'The text of the notice: one line for each job.',
  jobFailingCountVariable: 'How many jobs the notice names.',
} as const satisfies Messages;

/** One text id of the notice's catalog. */
export type FailingJobMessageId = keyof typeof enFailingJobMessages;

/** One translated language: the settings page, and every English message id. */
function translated(
  page: { title: string; description: string; notify: [string, string]; afterFailures: [string, string] },
  messages: Record<FailingJobMessageId, string>,
): PlatformTranslationData {
  const key = ([label, help]: [string, string]) => ({ label, help });
  return {
    settings: {
      [FAILING_JOBS_NAMESPACE]: {
        title: page.title,
        description: page.description,
        keys: { notify: key(page.notify), after_failures: key(page.afterFailures) },
      },
    },
    messages,
  };
}

export const failingJobsTranslations: Record<string, PlatformTranslationData> = {
  en: { messages: enFailingJobMessages },
  'zh-CN': translated(
    {
      title: '任务失败提醒',
      description: '后台任务一直失败时，何时告诉管理员。',
      notify: [
        '通知管理员',
        '给每位管理员发送一条应用内消息；已设置邮件的，也发送一封邮件。每个任务只通知一次，恢复正常后再次失败才会重新通知。每小时最多一条消息，其中列出所有这类任务。',
      ],
      afterFailures: [
        '连续失败多少次后通知',
        '因超过时间限制而被停止的运行算作失败。带重试的运行只算一次，在最后一次重试之后计入。',
      ],
    },
    {
      jobFailingTitleOne: '任务 {{job}} 一直失败',
      jobFailingTitleMany: '{{count}} 个任务一直失败',
      jobFailingItem: '{{job}}：已连续失败 {{failures}} 次，始于 {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\n每次运行及其错误，请在系统设置的“任务执行”中查看；在那里点击“重新运行”可再运行一次。任务恢复正常并再次失败之前，不会再收到关于它的通知。',
      jobFailingTopicLabel: '任务一直失败',
      jobFailingTopicDescription: '某个后台任务已连续多次运行失败；系统会告诉管理员是哪个任务、从什么时候开始。',
      jobFailingTitleVariable: '通知的标题。',
      jobFailingBodyVariable: '通知的正文：每个任务一行。',
      jobFailingCountVariable: '通知中列出的任务数量。',
    },
  ),
  'zh-Hant': translated(
    {
      title: '任務失敗提醒',
      description: '背景工作一直失敗時，何時告訴管理員。',
      notify: [
        '通知管理員',
        '給每位管理員傳送一則應用程式內訊息；已設定郵件的，也傳送一封郵件。每個任務只通知一次，恢復正常後再次失敗才會重新通知。每小時最多一則訊息，其中列出所有這類任務。',
      ],
      afterFailures: [
        '連續失敗多少次後通知',
        '因超過時間限制而被停止的執行算作失敗。帶重試的執行只算一次，在最後一次重試之後計入。',
      ],
    },
    {
      jobFailingTitleOne: '任務 {{job}} 一直失敗',
      jobFailingTitleMany: '{{count}} 個任務一直失敗',
      jobFailingItem: '{{job}}：已連續失敗 {{failures}} 次，始於 {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\n每次執行及其錯誤，請在系統設定的「任務執行」中查看；在那裡點選「重新執行」可再執行一次。任務恢復正常並再次失敗之前，不會再收到關於它的通知。',
      jobFailingTopicLabel: '任務一直失敗',
      jobFailingTopicDescription: '某個背景工作已連續多次執行失敗；系統會告訴管理員是哪個任務、從什麼時候開始。',
      jobFailingTitleVariable: '通知的標題。',
      jobFailingBodyVariable: '通知的內文：每個任務一行。',
      jobFailingCountVariable: '通知中列出的任務數量。',
    },
  ),
  'ja-JP': translated(
    {
      title: 'ジョブ失敗の通知',
      description: 'ジョブが失敗し続けているとき、いつ管理者に知らせるか。',
      notify: [
        '管理者に知らせる',
        '各管理者にアプリ内メッセージを送ります。メールが設定されている場合はメールも送ります。1 つのジョブについての通知は 1 回だけで、正常に戻ったあと再び失敗したときにもう一度送ります。メッセージは 1 時間に 1 件までで、該当するすべてのジョブを記載します。',
      ],
      afterFailures: [
        '連続で何回失敗したら知らせるか',
        '時間制限で停止された実行は失敗と数えます。再試行のある実行は、最後の再試行のあとに 1 回と数えます。',
      ],
    },
    {
      jobFailingTitleOne: 'ジョブ {{job}} が失敗し続けています',
      jobFailingTitleMany: '{{count}} 件のジョブが失敗し続けています',
      jobFailingItem: '{{job}}：{{since}} から {{failures}} 回連続で失敗',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\n各実行とそのエラーは、セットアップの「ジョブ実行」で確認できます。そこで「再実行」を押すと、もう一度実行されます。ジョブが正常に戻って再び失敗するまで、同じジョブの通知は届きません。',
      jobFailingTopicLabel: 'ジョブが失敗し続けている',
      jobFailingTopicDescription: 'ジョブが何回も連続で失敗しました。どのジョブがいつから失敗しているかを管理者に知らせます。',
      jobFailingTitleVariable: '通知のタイトル。',
      jobFailingBodyVariable: '通知の本文。ジョブごとに 1 行です。',
      jobFailingCountVariable: '通知に記載されたジョブの件数。',
    },
  ),
  ko: translated(
    {
      title: '작업 실패 알림',
      description: '백그라운드 작업이 계속 실패할 때 언제 관리자에게 알릴지 정합니다.',
      notify: [
        '관리자에게 알리기',
        '각 관리자에게 앱 내 메시지를 보내고, 이메일이 설정되어 있으면 이메일도 보냅니다. 작업마다 한 번만 알리며, 정상으로 돌아온 뒤 다시 실패할 때 새로 알립니다. 메시지는 한 시간에 최대 한 건이며 해당하는 모든 작업을 나열합니다.',
      ],
      afterFailures: [
        '연속 몇 회 실패 후 알릴지',
        '시간 제한으로 중단된 실행은 실패로 셉니다. 재시도가 있는 실행은 마지막 재시도 뒤에 한 번으로 셉니다.',
      ],
    },
    {
      jobFailingTitleOne: '작업 {{job}}이(가) 계속 실패하고 있습니다',
      jobFailingTitleMany: '작업 {{count}}개가 계속 실패하고 있습니다',
      jobFailingItem: '{{job}}: {{since}}부터 연속 {{failures}}회 실패',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\n각 실행과 오류는 설정의 “작업 실행”에서 볼 수 있습니다. 그곳에서 “다시 실행”을 누르면 한 번 더 실행됩니다. 작업이 정상으로 돌아온 뒤 다시 실패하기 전까지는 같은 작업에 대한 알림이 더 오지 않습니다.',
      jobFailingTopicLabel: '작업이 계속 실패함',
      jobFailingTopicDescription: '백그라운드 작업이 여러 번 연속으로 실패했습니다. 어떤 작업이 언제부터 실패했는지 관리자에게 알립니다.',
      jobFailingTitleVariable: '알림의 제목.',
      jobFailingBodyVariable: '알림의 본문: 작업마다 한 줄.',
      jobFailingCountVariable: '알림에 나열된 작업 수.',
    },
  ),
  'es-ES': translated(
    {
      title: 'Tareas que fallan',
      description: 'Cuándo se avisa a los administradores de que una tarea en segundo plano sigue fallando.',
      notify: [
        'Avisar a los administradores',
        'Envía a cada administrador un mensaje en la aplicación y, si el correo está configurado, también un correo. De cada tarea se avisa una sola vez, y de nuevo solo si ha vuelto a funcionar y falla otra vez. Como máximo, un mensaje por hora reúne todas esas tareas.',
      ],
      afterFailures: [
        'Tras cuántos fallos seguidos',
        'Una ejecución detenida por su límite de tiempo cuenta como fallo. Una ejecución con reintentos cuenta una sola vez, tras el último reintento.',
      ],
    },
    {
      jobFailingTitleOne: 'La tarea {{job}} sigue fallando',
      jobFailingTitleMany: '{{count}} tareas siguen fallando',
      jobFailingItem: '{{job}}: {{failures}} fallos seguidos desde {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\nLas ejecuciones y sus errores están en Configuración, en «Ejecuciones de tarea»; allí, «Volver a ejecutar» la ejecuta una vez más. No recibirá otro aviso sobre una tarea hasta que vuelva a funcionar y falle de nuevo.',
      jobFailingTopicLabel: 'Una tarea sigue fallando',
      jobFailingTopicDescription: 'Una tarea en segundo plano ha fallado varias veces seguidas; se indica a los administradores cuál es y desde cuándo.',
      jobFailingTitleVariable: 'El título del aviso.',
      jobFailingBodyVariable: 'El texto del aviso: una línea por tarea.',
      jobFailingCountVariable: 'Cuántas tareas nombra el aviso.',
    },
  ),
  fr: translated(
    {
      title: 'Tâches en échec',
      description: 'Quand les administrateurs sont avertis qu’une tâche en arrière-plan continue d’échouer.',
      notify: [
        'Avertir les administrateurs',
        'Envoie à chaque administrateur un message dans l’application et, si l’e-mail est configuré, un e-mail. Chaque tâche est signalée une seule fois, puis de nouveau seulement si elle a refonctionné et échoue encore. Un message par heure au plus énumère toutes ces tâches.',
      ],
      afterFailures: [
        'Après combien d’échecs consécutifs',
        'Une exécution arrêtée par sa limite de temps compte comme un échec. Une exécution avec nouvelles tentatives compte une seule fois, après la dernière tentative.',
      ],
    },
    {
      jobFailingTitleOne: 'La tâche {{job}} continue d’échouer',
      jobFailingTitleMany: '{{count}} tâches continuent d’échouer',
      jobFailingItem: '{{job}} : {{failures}} échecs consécutifs depuis {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\nLes exécutions et leurs erreurs se trouvent dans la Configuration, sous « Exécutions de tâches » ; « Relancer » y exécute la tâche une fois de plus. Vous ne recevrez pas d’autre avis sur une tâche tant qu’elle n’aura pas refonctionné puis échoué de nouveau.',
      jobFailingTopicLabel: 'Une tâche continue d’échouer',
      jobFailingTopicDescription: 'Une tâche en arrière-plan a échoué plusieurs fois de suite ; les administrateurs apprennent laquelle et depuis quand.',
      jobFailingTitleVariable: 'Le titre de l’avis.',
      jobFailingBodyVariable: 'Le texte de l’avis : une ligne par tâche.',
      jobFailingCountVariable: 'Le nombre de tâches citées dans l’avis.',
    },
  ),
  'pt-BR': translated(
    {
      title: 'Tarefas com falha',
      description: 'Quando os administradores são avisados de que uma tarefa em segundo plano continua falhando.',
      notify: [
        'Avisar os administradores',
        'Envia a cada administrador uma mensagem no aplicativo e, se o e-mail estiver configurado, também um e-mail. Cada tarefa é avisada uma única vez, e de novo somente se voltar a funcionar e falhar outra vez. No máximo uma mensagem por hora lista todas essas tarefas.',
      ],
      afterFailures: [
        'Após quantas falhas seguidas',
        'Uma execução interrompida pelo limite de tempo conta como falha. Uma execução com novas tentativas conta uma única vez, após a última tentativa.',
      ],
    },
    {
      jobFailingTitleOne: 'A tarefa {{job}} continua falhando',
      jobFailingTitleMany: '{{count}} tarefas continuam falhando',
      jobFailingItem: '{{job}}: {{failures}} falhas seguidas desde {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\nAs execuções e seus erros estão na Configuração, em “Execuções de tarefas”; ali, “Executar novamente” executa a tarefa mais uma vez. Você não receberá outro aviso sobre uma tarefa até que ela volte a funcionar e falhe de novo.',
      jobFailingTopicLabel: 'Uma tarefa continua falhando',
      jobFailingTopicDescription: 'Uma tarefa em segundo plano falhou várias vezes seguidas; os administradores são informados de qual é e desde quando.',
      jobFailingTitleVariable: 'O título do aviso.',
      jobFailingBodyVariable: 'O texto do aviso: uma linha por tarefa.',
      jobFailingCountVariable: 'Quantas tarefas o aviso lista.',
    },
  ),
  ru: translated(
    {
      title: 'Сбои заданий',
      description: 'Когда сообщать администраторам, что фоновое задание постоянно завершается сбоем.',
      notify: [
        'Сообщать администраторам',
        'Отправляет каждому администратору сообщение в приложении, а если настроена почта, то и письмо. О каждом задании сообщается один раз и снова только после того, как оно заработало и опять дало сбой. Не чаще одного сообщения в час, в нём перечислены все такие задания.',
      ],
      afterFailures: [
        'После скольких сбоев подряд',
        'Запуск, остановленный по ограничению времени, считается сбоем. Запуск с повторными попытками считается один раз, после последней попытки.',
      ],
    },
    {
      jobFailingTitleOne: 'Задание {{job}} постоянно завершается сбоем',
      jobFailingTitleMany: 'Заданий, которые постоянно завершаются сбоем: {{count}}',
      jobFailingItem: '{{job}}: сбоев подряд: {{failures}}, начиная с {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\nЗапуски и их ошибки находятся в приложении «Настройка», в разделе «Запуски заданий»; кнопка «Запустить снова» там выполнит задание ещё раз. Новое уведомление о задании придёт, только если оно заработает и снова даст сбой.',
      jobFailingTopicLabel: 'Задание постоянно завершается сбоем',
      jobFailingTopicDescription: 'Фоновое задание несколько раз подряд завершилось сбоем; администраторам сообщается, какое это задание и с какого времени.',
      jobFailingTitleVariable: 'Заголовок уведомления.',
      jobFailingBodyVariable: 'Текст уведомления: по одной строке на задание.',
      jobFailingCountVariable: 'Сколько заданий перечислено в уведомлении.',
    },
  ),
  de: translated(
    {
      title: 'Fehlschlagende Jobs',
      description: 'Wann die Administratoren erfahren, dass ein Hintergrundjob immer wieder fehlschlägt.',
      notify: [
        'Administratoren benachrichtigen',
        'Sendet jedem Administrator eine Nachricht in der App und, wenn E-Mail eingerichtet ist, auch eine E-Mail. Jeder Job wird einmal gemeldet und erst dann wieder, wenn er funktioniert hat und erneut fehlschlägt. Höchstens eine Nachricht pro Stunde führt alle diese Jobs auf.',
      ],
      afterFailures: [
        'Nach wie vielen Fehlschlägen in Folge',
        'Eine Ausführung, die durch ihr Zeitlimit beendet wird, zählt als Fehlschlag. Eine Ausführung mit Wiederholungen zählt einmal, nach der letzten Wiederholung.',
      ],
    },
    {
      jobFailingTitleOne: 'Der Job {{job}} schlägt immer wieder fehl',
      jobFailingTitleMany: '{{count}} Jobs schlagen immer wieder fehl',
      jobFailingItem: '{{job}}: {{failures}} Fehlschläge in Folge seit {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\nDie Ausführungen und ihre Fehler stehen im Setup unter „Jobausführungen“; „Erneut ausführen“ startet den Job dort noch einmal. Zu einem Job kommt erst dann wieder eine Nachricht, wenn er funktioniert hat und erneut fehlschlägt.',
      jobFailingTopicLabel: 'Ein Job schlägt immer wieder fehl',
      jobFailingTopicDescription: 'Ein Hintergrundjob ist mehrmals in Folge fehlgeschlagen; die Administratoren erfahren, welcher und seit wann.',
      jobFailingTitleVariable: 'Der Titel der Nachricht.',
      jobFailingBodyVariable: 'Der Text der Nachricht: eine Zeile pro Job.',
      jobFailingCountVariable: 'Wie viele Jobs die Nachricht aufführt.',
    },
  ),
  ar: translated(
    {
      title: 'المهام المتعثرة',
      description: 'متى يُبلَّغ المسؤولون بأن مهمة خلفية تفشل باستمرار.',
      notify: [
        'إبلاغ المسؤولين',
        'يرسل إلى كل مسؤول رسالة داخل التطبيق، وبريدًا إلكترونيًا أيضًا إذا كان البريد مُعدًّا. يُبلَّغ عن كل مهمة مرة واحدة، ثم لا يُبلَّغ عنها مجددًا إلا بعد أن تعمل وتفشل من جديد. رسالة واحدة في الساعة على الأكثر تسرد كل هذه المهام.',
      ],
      afterFailures: [
        'بعد كم فشل متتالٍ',
        'التشغيل الذي يوقفه حدّه الزمني يُعد فشلًا. والتشغيل الذي له إعادة محاولة يُحسب مرة واحدة، بعد آخر محاولة.',
      ],
    },
    {
      jobFailingTitleOne: 'المهمة {{job}} تفشل باستمرار',
      jobFailingTitleMany: 'عدد المهام التي تفشل باستمرار: {{count}}',
      jobFailingItem: '{{job}}: عدد مرات الفشل المتتالية {{failures}} منذ {{since}}',
      jobFailingSeparator: '\n',
      jobFailingBody: '{{jobs}}\n\nتجد عمليات التشغيل وأخطاءها في الإعداد، ضمن «عمليات تشغيل المهام»، ويشغّلها «تشغيل مرة أخرى» هناك مرة إضافية. لن يصلك إشعار آخر عن المهمة نفسها إلا بعد أن تعمل ثم تفشل من جديد.',
      jobFailingTopicLabel: 'مهمة تفشل باستمرار',
      jobFailingTopicDescription: 'فشلت مهمة خلفية عدة مرات متتالية؛ ويُبلَّغ المسؤولون بالمهمة وبوقت بدء الفشل.',
      jobFailingTitleVariable: 'عنوان الإشعار.',
      jobFailingBodyVariable: 'نص الإشعار: سطر لكل مهمة.',
      jobFailingCountVariable: 'عدد المهام المذكورة في الإشعار.',
    },
  ),
};
