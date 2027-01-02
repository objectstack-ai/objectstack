// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Setup's platform-owned entries sit in their new groups, in the ruled order,
// under the new names, and every old name stays searchable (epic #39050,
// rulings D1–D4; #39057).
//
// What this file pins, on what THIS package ships:
//
//   - each entry of `SETUP_NAV_CONTRIBUTIONS` names one of the nine group ids of
//     `setup.app.ts` directly — never a retired id, so none of them draws the
//     `nav_contribution_group_renamed` notice — and, folded the way the registry
//     folds contributions (`applyNavContributions`: lower priority first, ties
//     in registration order), lands in the epic's order;
//   - the priority each contribution carries leaves the slot the epic's order
//     gives the capability plugins' entries between this package's ones;
//   - the Chinese labels read as the epic's table does, and every renamed entry
//     carries its new label in all eleven locales;
//   - every renamed entry keeps its former name as a search alias: the source
//     list on the item (`keywords`), each locale's former label on that locale's
//     bundle node; Business Units carries 部门 / 组织架构 / 事业部 (ruling D4);
//     every group that took a retired group over carries that group's former
//     name the same way;
//   - "All Settings" (`nav_settings_hub`) is in no navigation and no bundle.
//     Its address, `/apps/setup/system/settings`, still opens the settings hub:
//     the console's route is pinned by
//     `ui/apps/console/src/__tests__/AppContent.systemHubRoutes.test.tsx`, and
//     the hub's page list by `@objectstack/service-settings`'
//     `setup-nav-hub-parity.test.ts`.
//
// The entries capability plugins contribute (marketplace, approvals, sharing,
// security, audit, messaging, …) move to the new ids in their own packages;
// only their labels live in this package's bundles, and their renames are
// pinned here.
import { describe, expect, it } from 'vitest';
import { AppSchema, NavigationContributionSchema } from '@objectstack/spec/ui';

import { SETUP_APP } from './setup.app.js';
import { SETUP_NAV_CONTRIBUTIONS } from './setup-nav.contributions.js';
import { SetupAppTranslations } from './translations/index.js';
import { en } from './translations/en.js';
import { zhCN } from './translations/zh-CN.js';
import { zhHant } from './translations/zh-Hant.js';
import { jaJP } from './translations/ja-JP.js';
import { ko } from './translations/ko.js';
import { esES } from './translations/es-ES.js';
import { fr } from './translations/fr.js';
import { ptBR } from './translations/pt-BR.js';
import { ru } from './translations/ru.js';
import { de } from './translations/de.js';
import { ar } from './translations/ar.js';

const BUNDLES = { en, 'zh-CN': zhCN, 'zh-Hant': zhHant, 'ja-JP': jaJP, ko, 'es-ES': esES, fr, 'pt-BR': ptBR, ru, de, ar } as const;
type Locale = keyof typeof BUNDLES;
const LOCALES = Object.keys(BUNDLES) as Locale[];
const TRANSLATED = LOCALES.filter((l) => l !== 'en');

type NavItem = { id?: string; type?: string; label?: string; url?: string; keywords?: string[]; renamedFrom?: string[]; children?: NavItem[] };
type BundleNode = { label?: string; keywords?: string[] };

const bundleNode = (locale: Locale, id: string): BundleNode | undefined =>
  ((BUNDLES[locale].apps?.setup?.navigation ?? {}) as Record<string, BundleNode>)[id];

/** The shell's groups, in order. */
const shellGroups = (): NavItem[] => (SETUP_APP.navigation as NavItem[]).filter((i) => i.type === 'group');

/**
 * `SETUP_NAV_CONTRIBUTIONS` folded into the shell the way the registry does
 * (`SchemaRegistry.applyNavContributions`): sorted by priority, lower first,
 * ties in registration order (`Array.prototype.sort` is stable), each
 * contribution's items appended to the group whose id it names exactly.
 */
function foldPlatformItems(): Map<string, string[]> {
  const byGroup = new Map<string, string[]>(shellGroups().map((g) => [g.id!, []]));
  const sorted = [...SETUP_NAV_CONTRIBUTIONS].sort((a, b) => (a.priority ?? 200) - (b.priority ?? 200));
  for (const c of sorted) {
    const children = byGroup.get(String(c.group));
    if (!children) throw new Error(`contribution names no group of the shell: ${String(c.group)}`);
    children.push(...(c.items as NavItem[]).map((i) => String(i.id)));
  }
  return byGroup;
}

const platformItem = (id: string): NavItem | undefined =>
  SETUP_NAV_CONTRIBUTIONS.flatMap((c) => c.items as NavItem[]).find((i) => i.id === id);

// ── The epic's table, the platform-owned entries of each row ─────────────────
//
// The table on #39050 as #47926 regrouped it, keeping only the entries this
// package contributes, in the table's order. Company Settings is second, opens
// with Company Information and ends with the exchange rates and the units,
// whose own group is gone. Users & Organization ends with the
// organization list: the active organization's record (`nav_organization`,
// 当前组织) left the menu, and its name finds Company Information (#48186).
// The notification event list (`nav_notification_events`, 通知事件) is not in
// the table of #39050 either: once Delivery Log opened the delivery list
// (#39439) the event list, with its Send In-App Message action, needed its
// own entry.
// Access & Sharing opens with the access overview (`nav_access_overview`,
// 访问总览, #41282), first as the approved positions mockup draws it, then
// Positions and Permission Sets, each opening its own list (#41584: the
// directory hub between them is gone). Upgrade Notices (应用升级提示, #41804)
// follows the overview: both read the whole access layer.
// Audit & Data holds the runs of the background jobs (`nav_job_runs`,
// 任务执行, #45484), where the notice about a failing job sends the reader,
// and ends with Delivery Log and Notification Events: logs opened when
// something went wrong (#47926).
// Data Retention and File Storage left Audit & Data for the end of Integrations
// & Developer (#47491), the folded group: a new administrator does not need
// them, and Public Forms is no longer the last entry there.
const TABLE: ReadonlyArray<readonly [string, readonly string[], readonly string[]]> = [
  ['group_users_org', ['nav_users', 'nav_invitations', 'nav_teams', 'nav_business_units', 'nav_organizations'], ['用户', '邀请', '团队', '业务单元', '所有组织']],
  ['group_company', ['nav_settings_company', 'nav_settings_localization', 'nav_work_calendars', 'nav_work_calendar_exceptions', 'nav_exchange_rates', 'nav_units_of_measure'], ['公司信息', '语言与区域', '工作日历', '节假日与调休', '汇率', '计量单位']],
  ['group_access_sharing', ['nav_access_overview', 'nav_upgrade_notices', 'nav_access_positions', 'nav_access_permission_sets'], ['访问总览', '应用升级提示', '岗位', '权限集']],
  ['group_apps_ai', ['nav_packages', 'nav_settings_ai'], ['已安装应用', 'AI 模型服务']],
  ['group_routing_approvals', [], []],
  ['group_audit_data', ['nav_recycle_bin', 'nav_job_runs', 'nav_notifications', 'nav_notification_events'], ['回收站', '任务执行', '发送记录', '通知事件']],
  ['group_notifications', ['nav_settings_mail', 'nav_settings_sms'], ['邮件通道', '短信通道']],
  ['group_login_security', ['nav_settings_auth', 'nav_settings_access_policy', 'nav_sessions'], ['登录方式', '访问策略', '会话']],
  ['group_integrations_dev', ['nav_api_keys', 'nav_oauth_apps', 'nav_settings_calendar_feeds', 'nav_public_forms', 'nav_settings_lifecycle', 'nav_settings_storage'], ['API 密钥', 'OAuth 应用', '日历订阅', '对外表单', '数据保留', '文件存储']],
];

// ── Renamed entries: the former and the new label in every locale ────────────
//
// The first thirteen are this package's entries; the last two are contributed
// by capability plugins and only labelled here. Positions and Permission Sets
// (#41584) are new entries that took over the retired plugin-security entries
// Position Members and Permission Set Grants: each keeps the retired entry's
// name, in every locale, as its alias (the seat's call on that card). Their English label is the
// plugin's own literal (each plugin's tests hold the English bundle to it); the
// literal took the `en` column's name with #39204, and the plugin's item
// carries the former English name as its search alias.

const NEW_LABEL: Record<string, Record<Locale, string>> = {
  nav_packages: { 'en': 'Installed Apps', 'zh-CN': '已安装应用', 'zh-Hant': '已安裝應用程式', 'ja-JP': 'インストール済みアプリ', 'ko': '설치된 앱', 'es-ES': 'Aplicaciones instaladas', 'fr': 'Applications installées', 'pt-BR': 'Aplicativos instalados', 'ru': 'Установленные приложения', 'de': 'Installierte Apps', 'ar': 'التطبيقات المثبتة' },
  nav_settings_company: { 'en': 'Company Information', 'zh-CN': '公司信息', 'zh-Hant': '公司資訊', 'ja-JP': '会社情報', 'ko': '회사 정보', 'es-ES': 'Información de la empresa', 'fr': 'Informations sur l’entreprise', 'pt-BR': 'Informações da empresa', 'ru': 'Сведения о компании', 'de': 'Unternehmensinformationen', 'ar': 'معلومات الشركة' },
  nav_settings_localization: { 'en': 'Language & Region', 'zh-CN': '语言与区域', 'zh-Hant': '語言與地區', 'ja-JP': '言語と地域', 'ko': '언어 및 지역', 'es-ES': 'Idioma y región', 'fr': 'Langue et région', 'pt-BR': 'Idioma e região', 'ru': 'Язык и регион', 'de': 'Sprache und Region', 'ar': 'اللغة والمنطقة' },
  nav_work_calendar_exceptions: { 'en': 'Holidays & Workday Swaps', 'zh-CN': '节假日与调休', 'zh-Hant': '節假日與補班', 'ja-JP': '祝日と振替出勤', 'ko': '공휴일 및 대체 근무일', 'es-ES': 'Festivos y días laborables trasladados', 'fr': 'Jours fériés et jours ouvrés déplacés', 'pt-BR': 'Feriados e dias úteis compensados', 'ru': 'Праздники и переносы рабочих дней', 'de': 'Feiertage und verschobene Arbeitstage', 'ar': 'العطلات وأيام العمل البديلة' },
  nav_settings_mail: { 'en': 'Email Channel', 'zh-CN': '邮件通道', 'zh-Hant': '郵件通道', 'ja-JP': 'メールチャネル', 'ko': '이메일 채널', 'es-ES': 'Canal de correo', 'fr': 'Canal e-mail', 'pt-BR': 'Canal de e-mail', 'ru': 'Канал электронной почты', 'de': 'E-Mail-Kanal', 'ar': 'قناة البريد الإلكتروني' },
  nav_settings_sms: { 'en': 'SMS Channel', 'zh-CN': '短信通道', 'zh-Hant': '簡訊通道', 'ja-JP': 'SMS チャネル', 'ko': 'SMS 채널', 'es-ES': 'Canal de SMS', 'fr': 'Canal SMS', 'pt-BR': 'Canal de SMS', 'ru': 'Канал SMS', 'de': 'SMS-Kanal', 'ar': 'قناة الرسائل النصية' },
  nav_settings_auth: { 'en': 'Sign-in Methods', 'zh-CN': '登录方式', 'zh-Hant': '登入方式', 'ja-JP': 'サインイン方法', 'ko': '로그인 방법', 'es-ES': 'Métodos de inicio de sesión', 'fr': 'Méthodes de connexion', 'pt-BR': 'Métodos de login', 'ru': 'Способы входа', 'de': 'Anmeldemethoden', 'ar': 'طرق تسجيل الدخول' },
  nav_settings_ai: { 'en': 'AI Model Service', 'zh-CN': 'AI 模型服务', 'zh-Hant': 'AI 模型服務', 'ja-JP': 'AI モデルサービス', 'ko': 'AI 모델 서비스', 'es-ES': 'Servicio de modelos de IA', 'fr': 'Service de modèles d’IA', 'pt-BR': 'Serviço de modelos de IA', 'ru': 'Сервис моделей ИИ', 'de': 'KI-Modelldienst', 'ar': 'خدمة نماذج الذكاء الاصطناعي' },
  nav_settings_lifecycle: { 'en': 'Data Retention', 'zh-CN': '数据保留', 'zh-Hant': '資料保留', 'ja-JP': 'データ保持', 'ko': '데이터 보존', 'es-ES': 'Retención de datos', 'fr': 'Conservation des données', 'pt-BR': 'Retenção de dados', 'ru': 'Хранение данных', 'de': 'Datenaufbewahrung', 'ar': 'الاحتفاظ بالبيانات' },
  nav_notifications: { 'en': 'Delivery Log', 'zh-CN': '发送记录', 'zh-Hant': '傳送記錄', 'ja-JP': '送信履歴', 'ko': '발송 기록', 'es-ES': 'Registro de envíos', 'fr': 'Journal des envois', 'pt-BR': 'Registro de envios', 'ru': 'Журнал отправки', 'de': 'Versandprotokoll', 'ar': 'سجل الإرسال' },
  // Its page's own title. The epic had named it after the live sessions; the
  // maintainer took that back for this entry (#47384), and the epic's name is
  // the former one below.
  nav_sessions: { 'en': 'Sessions', 'zh-CN': '会话', 'zh-Hant': '工作階段', 'ja-JP': 'セッション', 'ko': '세션', 'es-ES': 'Sesiones', 'fr': 'Sessions', 'pt-BR': 'Sessões', 'ru': 'Сеансы', 'de': 'Sitzungen', 'ar': 'الجلسات' },
  nav_access_positions: { 'en': 'Positions', 'zh-CN': '岗位', 'zh-Hant': '職位', 'ja-JP': '役職', 'ko': '직위', 'es-ES': 'Puestos', 'fr': 'Postes', 'pt-BR': 'Cargos', 'ru': 'Должности', 'de': 'Positionen', 'ar': 'المناصب' },
  nav_access_permission_sets: { 'en': 'Permission Sets', 'zh-CN': '权限集', 'zh-Hant': '權限集', 'ja-JP': '権限セット', 'ko': '권한 세트', 'es-ES': 'Conjuntos de permisos', 'fr': 'Ensembles d’autorisations', 'pt-BR': 'Conjuntos de permissões', 'ru': 'Наборы разрешений', 'de': 'Berechtigungssätze', 'ar': 'مجموعات الأذونات' },
  nav_record_shares: { 'en': 'Sharing Details', 'zh-CN': '共享明细', 'zh-Hant': '共用明細', 'ja-JP': '共有の明細', 'ko': '공유 내역', 'es-ES': 'Detalle de uso compartido', 'fr': 'Détail des partages', 'pt-BR': 'Detalhes de compartilhamento', 'ru': 'Сведения о доступе', 'de': 'Freigabedetails', 'ar': 'تفاصيل المشاركة' },
  nav_queues: { 'en': 'Work Queues', 'zh-CN': '工作队列', 'zh-Hant': '工作佇列', 'ja-JP': '作業キュー', 'ko': '작업 대기열', 'es-ES': 'Colas de trabajo', 'fr': 'Files de travail', 'pt-BR': 'Filas de trabalho', 'ru': 'Рабочие очереди', 'de': 'Arbeitswarteschlangen', 'ar': 'قوائم انتظار العمل' },
};

const FORMER_LABEL: Record<string, Record<Locale, string>> = {
  nav_packages: { 'en': 'Packages', 'zh-CN': '软件包', 'zh-Hant': '套件', 'ja-JP': 'パッケージ', 'ko': '패키지', 'es-ES': 'Paquetes', 'fr': 'Packages', 'pt-BR': 'Pacotes', 'ru': 'Пакеты', 'de': 'Pakete', 'ar': 'الحزم' },
  nav_settings_company: { 'en': 'Company', 'zh-CN': '公司', 'zh-Hant': '公司', 'ja-JP': '会社', 'ko': '회사', 'es-ES': 'Empresa', 'fr': 'Entreprise', 'pt-BR': 'Empresa', 'ru': 'Компания', 'de': 'Unternehmen', 'ar': 'الشركة' },
  nav_settings_localization: { 'en': 'Localization', 'zh-CN': '本地化', 'zh-Hant': '在地化', 'ja-JP': 'ローカリゼーション', 'ko': '현지화', 'es-ES': 'Localización', 'fr': 'Localisation', 'pt-BR': 'Localização', 'ru': 'Локализация', 'de': 'Lokalisierung', 'ar': 'الترجمة والإعدادات المحلية' },
  nav_work_calendar_exceptions: { 'en': 'Calendar Exceptions', 'zh-CN': '日历例外', 'zh-Hant': '日曆例外', 'ja-JP': 'カレンダー例外', 'ko': '캘린더 예외', 'es-ES': 'Excepciones de calendario', 'fr': 'Exceptions de calendrier', 'pt-BR': 'Exceções de calendário', 'ru': 'Исключения календаря', 'de': 'Kalenderausnahmen', 'ar': 'استثناءات التقويم' },
  nav_settings_mail: { 'en': 'Mail Delivery', 'zh-CN': '邮件投递', 'zh-Hant': '郵件投遞', 'ja-JP': 'メール配信', 'ko': '메일 전송', 'es-ES': 'Envío de correo', 'fr': 'Envoi des e-mails', 'pt-BR': 'Envio de e-mail', 'ru': 'Доставка почты', 'de': 'E-Mail-Versand', 'ar': 'إرسال البريد' },
  nav_settings_sms: { 'en': 'SMS Delivery', 'zh-CN': '短信投递', 'zh-Hant': '簡訊投遞', 'ja-JP': 'SMS 配信', 'ko': 'SMS 전송', 'es-ES': 'Envío de SMS', 'fr': 'Envoi des SMS', 'pt-BR': 'Envio de SMS', 'ru': 'Доставка SMS', 'de': 'SMS-Versand', 'ar': 'إرسال الرسائل النصية' },
  nav_settings_auth: { 'en': 'Authentication', 'zh-CN': '认证', 'zh-Hant': '驗證', 'ja-JP': '認証', 'ko': '인증', 'es-ES': 'Autenticación', 'fr': 'Authentification', 'pt-BR': 'Autenticação', 'ru': 'Аутентификация', 'de': 'Authentifizierung', 'ar': 'المصادقة' },
  nav_settings_ai: { 'en': 'AI & Embedder', 'zh-CN': 'AI 与向量化', 'zh-Hant': 'AI 與 Embedder', 'ja-JP': 'AI と Embedder', 'ko': 'AI 및 Embedder', 'es-ES': 'IA y Embedder', 'fr': 'IA et Embedder', 'pt-BR': 'IA e Embedder', 'ru': 'ИИ и Embedder', 'de': 'KI und Embedder', 'ar': 'الذكاء الاصطناعي والتضمين (Embedder)' },
  nav_settings_lifecycle: { 'en': 'Data Lifecycle', 'zh-CN': '数据生命周期', 'zh-Hant': '資料生命週期', 'ja-JP': 'データライフサイクル', 'ko': '데이터 수명 주기', 'es-ES': 'Ciclo de vida de los datos', 'fr': 'Cycle de vie des données', 'pt-BR': 'Ciclo de vida dos dados', 'ru': 'Жизненный цикл данных', 'de': 'Datenlebenszyklus', 'ar': 'دورة حياة البيانات' },
  nav_notifications: { 'en': 'Notifications', 'zh-CN': '通知', 'zh-Hant': '通知', 'ja-JP': '通知', 'ko': '알림', 'es-ES': 'Notificaciones', 'fr': 'Notifications', 'pt-BR': 'Notificações', 'ru': 'Уведомления', 'de': 'Benachrichtigungen', 'ar': 'الإشعارات' },
  nav_sessions: { 'en': 'Active Sessions', 'zh-CN': '在线会话', 'zh-Hant': '線上工作階段', 'ja-JP': 'アクティブなセッション', 'ko': '활성 세션', 'es-ES': 'Sesiones activas', 'fr': 'Sessions actives', 'pt-BR': 'Sessões ativas', 'ru': 'Активные сеансы', 'de': 'Aktive Sitzungen', 'ar': 'الجلسات النشطة' },
  nav_access_positions: { 'en': 'Position Members', 'zh-CN': '岗位成员', 'zh-Hant': '職位成員', 'ja-JP': 'ポジションのメンバー', 'ko': '직위 구성원', 'es-ES': 'Miembros de posiciones', 'fr': 'Membres des postes', 'pt-BR': 'Membros de cargos', 'ru': 'Участники должностей', 'de': 'Positionsmitglieder', 'ar': 'أعضاء المناصب' },
  nav_access_permission_sets: { 'en': 'Permission Set Grants', 'zh-CN': '权限集授权', 'zh-Hant': '權限集授權', 'ja-JP': '権限セットの付与', 'ko': '권한 세트 부여', 'es-ES': 'Concesiones de conjuntos de permisos', 'fr': 'Octroi des ensembles d’autorisations', 'pt-BR': 'Concessões de conjuntos de permissões', 'ru': 'Предоставление наборов разрешений', 'de': 'Vergabe von Berechtigungssätzen', 'ar': 'منح مجموعات الأذونات' },
  nav_record_shares: { 'en': 'Record Shares', 'zh-CN': '记录共享', 'zh-Hant': '記錄共用', 'ja-JP': 'レコード共有', 'ko': '레코드 공유', 'es-ES': 'Registros Compartidos', 'fr': 'Partages d’enregistrements', 'pt-BR': 'Compartilhamentos de registros', 'ru': 'Общий доступ к записям', 'de': 'Datensatzfreigaben', 'ar': 'مشاركات السجلات' },
  nav_queues: { 'en': 'Queues', 'zh-CN': '队列', 'zh-Hant': '佇列', 'ja-JP': 'キュー', 'ko': '대기열', 'es-ES': 'Colas', 'fr': 'Files d’attente', 'pt-BR': 'Filas', 'ru': 'Очереди', 'de': 'Warteschlangen', 'ar': 'قوائم الانتظار' },
};

/**
 * Pages that left the menu for the toolbar of the list they belong to
 * (#47925), and the organization's record, which Company Information links to
 * (#48186): every name the page had in the menu finds the entry it is under.
 */
const PAGES_UNDER_A_LIST: Record<string, Record<Locale, string[]>> = {
  nav_queues: { 'en': ['Queue Members'], 'zh-CN': ['队列成员'], 'zh-Hant': ['佇列成員'], 'ja-JP': ['キューメンバー'], 'ko': ['대기열 구성원'], 'es-ES': ['Miembros de cola'], 'fr': ['Membres de file d’attente'], 'pt-BR': ['Membros da fila'], 'ru': ['Участники очереди'], 'de': ['Warteschlangenmitglieder'], 'ar': ['أعضاء قائمة الانتظار'] },
  nav_job_runs: { 'en': ['Failing Jobs'], 'zh-CN': ['任务失败提醒'], 'zh-Hant': ['任務失敗提醒'], 'ja-JP': ['ジョブ失敗の通知'], 'ko': ['작업 실패 알림'], 'es-ES': ['Tareas que fallan'], 'fr': ['Tâches en échec'], 'pt-BR': ['Tarefas com falha'], 'ru': ['Сбои заданий'], 'de': ['Fehlschlagende Jobs'], 'ar': ['المهام المتعثرة'] },
  nav_settings_company: { 'en': ['Organization'], 'zh-CN': ['当前组织'], 'zh-Hant': ['目前組織'], 'ja-JP': ['現在の組織'], 'ko': ['현재 조직'], 'es-ES': ['Organización'], 'fr': ['Organisation'], 'pt-BR': ['Organização'], 'ru': ['Организация'], 'de': ['Organisation'], 'ar': ['المؤسسة'] },
  nav_units_of_measure: { 'en': ['Standard Unit Decimals', 'Standard Unit Settings'], 'zh-CN': ['标准单位小数位', '标准单位设置'], 'zh-Hant': ['標準單位小數位數', '標準單位設定'], 'ja-JP': ['標準単位の小数桁数', '標準単位の設定'], 'ko': ['표준 단위 소수 자릿수', '표준 단위 설정'], 'es-ES': ['Decimales de unidades estándar', 'Ajustes de unidades estándar'], 'fr': ['Décimales des unités standard', 'Paramètres des unités standard'], 'pt-BR': ['Casas decimais das unidades padrão', 'Configurações de unidades padrão'], 'ru': ['Десятичные знаки стандартных единиц', 'Настройки стандартных единиц'], 'de': ['Dezimalstellen der Standardeinheiten', 'Standardeinheiten-Einstellungen'], 'ar': ['المنازل العشرية للوحدات القياسية', 'إعدادات الوحدات القياسية'] },
};

const FORMER_GROUP_NAMES: Record<string, Record<Locale, string[]>> = {
  group_users_org: { 'en': ['People & Organization'], 'zh-CN': ['人员与组织'], 'zh-Hant': ['人員與組織'], 'ja-JP': ['ユーザーと組織'], 'ko': ['사용자 및 조직'], 'es-ES': ['Personas y Organización'], 'fr': ['Personnes et organisation'], 'pt-BR': ['Pessoas e organização'], 'ru': ['Люди и организация'], 'de': ['Personen und Organisation'], 'ar': ['الأشخاص والمؤسسة'] },
  group_access_sharing: { 'en': ['Access Control'], 'zh-CN': ['访问控制'], 'zh-Hant': ['存取控制'], 'ja-JP': ['アクセス制御'], 'ko': ['액세스 제어'], 'es-ES': ['Control de Acceso'], 'fr': ['Contrôle d’accès'], 'pt-BR': ['Controle de acesso'], 'ru': ['Управление доступом'], 'de': ['Zugriffssteuerung'], 'ar': ['التحكم في الوصول'] },
  group_apps_ai: { 'en': ['Apps'], 'zh-CN': ['应用'], 'zh-Hant': ['應用程式'], 'ja-JP': ['アプリ'], 'ko': ['앱'], 'es-ES': ['Aplicaciones'], 'fr': ['Applications'], 'pt-BR': ['Aplicativos'], 'ru': ['Приложения'], 'de': ['Apps'], 'ar': ['التطبيقات'] },
  group_routing_approvals: { 'en': ['Approvals'], 'zh-CN': ['审批'], 'zh-Hant': ['核准'], 'ja-JP': ['承認'], 'ko': ['승인'], 'es-ES': ['Aprobaciones'], 'fr': ['Approbations'], 'pt-BR': ['Aprovações'], 'ru': ['Согласования'], 'de': ['Genehmigungen'], 'ar': ['الموافقات'] },
  group_audit_data: { 'en': ['Diagnostics'], 'zh-CN': ['诊断'], 'zh-Hant': ['診斷'], 'ja-JP': ['診断'], 'ko': ['진단'], 'es-ES': ['Diagnóstico'], 'fr': ['Diagnostics'], 'pt-BR': ['Diagnóstico'], 'ru': ['Диагностика'], 'de': ['Diagnose'], 'ar': ['التشخيص'] },
  group_company: { 'en': ['Configuration', 'Currency & Units'], 'zh-CN': ['配置', '货币与单位'], 'zh-Hant': ['設定', '貨幣與單位'], 'ja-JP': ['構成', '通貨と単位'], 'ko': ['구성', '통화 및 단위'], 'es-ES': ['Configuración', 'Monedas y unidades'], 'fr': ['Configuration', 'Devises et unités'], 'pt-BR': ['Configuração', 'Moedas e unidades'], 'ru': ['Конфигурация', 'Валюты и единицы'], 'de': ['Konfiguration', 'Währungen & Einheiten'], 'ar': ['التهيئة', 'العملات والوحدات'] },
  group_integrations_dev: { 'en': ['Integrations', 'Advanced'], 'zh-CN': ['集成', '高级'], 'zh-Hant': ['整合', '進階'], 'ja-JP': ['統合', '詳細'], 'ko': ['통합', '고급'], 'es-ES': ['Integraciones', 'Avanzado'], 'fr': ['Intégrations', 'Avancé'], 'pt-BR': ['Integrações', 'Avançado'], 'ru': ['Интеграции', 'Дополнительно'], 'de': ['Integrationen', 'Erweitert'], 'ar': ['عمليات التكامل', 'متقدم'] },
};

/** Entries contributed by a capability plugin: no source list can sit on the item here. */
const PLUGIN_ITEMS = new Set(['nav_record_shares', 'nav_queues']);

/** Former source-language labels on this package's renamed items. */
const SOURCE_KEYWORDS: Record<string, string[]> = {
  nav_packages: ['Packages'],
  nav_settings_company: ['Company', 'Organization'],
  nav_settings_localization: ['Localization'],
  nav_work_calendar_exceptions: ['Calendar Exceptions'],
  nav_settings_mail: ['Mail Delivery'],
  nav_settings_sms: ['SMS Delivery'],
  nav_settings_auth: ['Authentication'],
  nav_settings_ai: ['AI & Embedder'],
  nav_settings_lifecycle: ['Data Lifecycle'],
  // The literal said "Notification Events" while the English bundle served
  // "Notifications": both were names an administrator read. "Notification
  // Events" is the name of the event list's own entry now (#39439), so a
  // search for it finds that entry, not the Delivery Log.
  nav_notifications: ['Notifications'],
  nav_sessions: ['Active Sessions'],
  nav_access_positions: ['Position Members'],
  nav_access_permission_sets: ['Permission Set Grants'],
};

/** Ruling D4: Business Units keeps its name; these are its search aliases. */
const BUSINESS_UNIT_ALIASES: Record<Locale, string[]> = {
  en: ['Department', 'Organization Structure', 'Division'],
  'zh-CN': ['部门', '组织架构', '事业部'],
  'zh-Hant': ['部門', '組織架構', '事業部'],
  'ja-JP': ['部門', '組織図', '事業部'],
  ko: ['부서', '조직도', '본부'],
  'es-ES': ['Departamento', 'Estructura organizativa', 'División'],
  fr: ['Département', 'Organigramme', 'Division'],
  'pt-BR': ['Departamento', 'Estrutura organizacional', 'Divisão'],
  ru: ['Отдел', 'Организационная структура', 'Дивизион'],
  de: ['Abteilung', 'Organisationsstruktur', 'Sparte'],
  ar: ['قسم', 'الهيكل التنظيمي', 'قطاع'],
};

describe('Setup platform-owned entries: groups, order, names and aliases (#39057)', () => {
  it('the table and the shell agree on the nine groups, in order', () => {
    expect(shellGroups().map((g) => g.id)).toEqual(TABLE.map(([group]) => group));
  });

  it('every contribution names a group of the shell by its own id, never a retired one', () => {
    const ids = new Set(shellGroups().map((g) => g.id));
    const retired = new Set(shellGroups().flatMap((g) => g.renamedFrom ?? []));
    // Control: the shell still lists retired ids, so the second check can fail.
    expect(retired.has('group_configuration')).toBe(true);
    // Currency & Units was folded into Company Settings (#47926): a package
    // still naming it lands there.
    expect(shellGroups().filter((g) => (g.renamedFrom ?? []).includes('group_currency_units')).map((g) => g.id)).toEqual(['group_company']);
    const named = SETUP_NAV_CONTRIBUTIONS.map((c) => String(c.group));
    expect(named.filter((g) => !ids.has(g))).toEqual([]);
    expect(named.filter((g) => retired.has(g))).toEqual([]);
  });

  it('folded like the registry folds them, the entries land in the table\'s order', () => {
    const folded = foldPlatformItems();
    for (const [group, ids] of TABLE) {
      expect({ group, ids: folded.get(group) }).toEqual({ group, ids: [...ids] });
    }
    // Every entry of this package is in the table: nothing is left out of it.
    const all = SETUP_NAV_CONTRIBUTIONS.flatMap((c) => (c.items as NavItem[]).map((i) => i.id));
    expect(all.sort()).toEqual(TABLE.flatMap(([, ids]) => ids).sort());
  });

  it('the priorities leave the capability plugins\' entries their slots', () => {
    const priorities = (group: string, id: string) =>
      SETUP_NAV_CONTRIBUTIONS.find((c) => c.group === group && (c.items as NavItem[]).some((i) => i.id === id))?.priority;
    // Company Information opens Company Settings, before Branding
    // (service-settings, 100); Installed Apps opens Apps & AI.
    expect(priorities('group_company', 'nav_settings_company')).toBe(50);
    expect(priorities('group_apps_ai', 'nav_packages')).toBe(100);
    // After the marketplace and AI entries other packages put between 101 and 299.
    expect(priorities('group_apps_ai', 'nav_settings_ai')).toBe(300);
    // After the Audit Log (plugin-audit, 100) and Branding (service-settings, 100).
    expect(priorities('group_audit_data', 'nav_recycle_bin')).toBe(200);
    expect(priorities('group_company', 'nav_settings_localization')).toBe(200);
    // After Sharing Details (plugin-sharing, 310).
    expect(priorities('group_audit_data', 'nav_notifications')).toBe(320);
    expect(priorities('group_audit_data', 'nav_notification_events')).toBe(320);
    // Notification Templates before the channels, Notification Preferences after.
    expect(priorities('group_notifications', 'nav_settings_mail')).toBe(200);
    // Public Forms after the integrations other packages contribute; Data
    // Retention and File Storage last, after the knowledge packages' Search
    // Terms (510) and Knowledge Sync Status (511) (#47491).
    expect(priorities('group_integrations_dev', 'nav_api_keys')).toBe(100);
    expect(priorities('group_integrations_dev', 'nav_public_forms')).toBe(500);
    expect(priorities('group_integrations_dev', 'nav_settings_lifecycle')).toBe(520);
    expect(priorities('group_integrations_dev', 'nav_settings_storage')).toBe(520);
  });

  it('Data Retention and File Storage sit in a group that starts folded, behind the gate they always had (#47491)', () => {
    const group = shellGroups().find((g) => g.id === 'group_integrations_dev') as { expanded?: boolean; requiredPermissions?: string[] };
    expect(group.expanded).not.toBe(true);
    // The group asks for nothing (#47926), so the entries' own gate is the
    // one that decides who sees them.
    expect(group.requiredPermissions).toBeUndefined();
    for (const id of ['nav_settings_lifecycle', 'nav_settings_storage']) {
      expect({ id, gate: (platformItem(id) as { requiredPermissions?: string[] } | undefined)?.requiredPermissions })
        .toEqual({ id, gate: ['manage_platform_settings'] });
    }
  });

  it('zh-CN: each entry reads as the epic\'s table does', () => {
    for (const [group, ids, labels] of TABLE) {
      expect({ group, labels: ids.map((id) => bundleNode('zh-CN', id)?.label) }).toEqual({ group, labels: [...labels] });
    }
  });

  it('the shell and its contributions still parse', () => {
    expect(AppSchema.safeParse(SETUP_APP).success).toBe(true);
    for (const c of SETUP_NAV_CONTRIBUTIONS) expect(NavigationContributionSchema.safeParse(c).success).toBe(true);
  });

  for (const id of Object.keys(NEW_LABEL)) {
    it(`${id}: the new label in every locale, the former one kept as an alias`, () => {
      for (const locale of LOCALES) {
        const node = bundleNode(locale, id);
        const label = NEW_LABEL[id]![locale];
        expect({ locale, label: node?.label }).toEqual({ locale, label });
        // The source locale's aliases sit on the item, never on its bundle node.
        const expected = locale === 'en' ? undefined : [FORMER_LABEL[id]![locale], ...(PAGES_UNDER_A_LIST[id]?.[locale] ?? [])];
        expect({ locale, keywords: node?.keywords }).toEqual({ locale, keywords: expected });
      }
      if (!PLUGIN_ITEMS.has(id)) {
        const item = platformItem(id);
        expect(item?.label).toBe(NEW_LABEL[id]!.en);
        expect(item?.keywords).toEqual(SOURCE_KEYWORDS[id]);
      }
    });
  }

  it('Notification Events: its own entry after Delivery Log, named in every locale, and the only one that name finds', () => {
    // The event list (`sys_notification`), whose toolbar carries Send In-App
    // Message, gated on that action's capability (#39439).
    expect(platformItem('nav_notification_events')).toMatchObject({
      type: 'object', label: 'Notification Events', objectName: 'sys_notification', viewName: 'recent',
      requiresObject: 'sys_notification', requiredPermissions: ['setup.write'],
    });
    const EVENTS: Record<Locale, string> = {
      'en': 'Notification Events', 'zh-CN': '通知事件', 'zh-Hant': '通知事件', 'ja-JP': '通知イベント', 'ko': '알림 이벤트',
      'es-ES': 'Eventos de notificación', 'fr': 'Événements de notification', 'pt-BR': 'Eventos de notificação',
      'ru': 'События уведомлений', 'de': 'Benachrichtigungsereignisse', 'ar': 'أحداث الإشعارات',
    };
    for (const locale of LOCALES) {
      expect({ locale, node: bundleNode(locale, 'nav_notification_events') }).toEqual({ locale, node: { label: EVENTS[locale] } });
    }
    // No other entry keeps the name as a search alias.
    const all = SETUP_NAV_CONTRIBUTIONS.flatMap((c) => c.items as NavItem[]);
    expect(all.filter((i) => (i.keywords ?? []).includes('Notification Events')).map((i) => i.id)).toEqual([]);
  });

  it('Business Units keeps its name and carries 部门 / 组织架构 / 事业部 (ruling D4)', () => {
    const item = platformItem('nav_business_units');
    expect(item?.label).toBe('Business Units');
    expect(item?.keywords).toEqual(BUSINESS_UNIT_ALIASES.en);
    for (const locale of TRANSLATED) {
      expect({ locale, keywords: bundleNode(locale, 'nav_business_units')?.keywords }).toEqual({ locale, keywords: BUSINESS_UNIT_ALIASES[locale] });
    }
  });

  it('each group that took a retired group over carries that group\'s former name', () => {
    const groups = new Map(shellGroups().map((g) => [g.id!, g]));
    for (const [id, names] of Object.entries(FORMER_GROUP_NAMES)) {
      // The source list on the shell's group, each locale's on its bundle node.
      expect({ id, keywords: groups.get(id)?.keywords }).toEqual({ id, keywords: names.en });
      expect(bundleNode('en', id)?.keywords).toBeUndefined();
      for (const locale of TRANSLATED) {
        const node = bundleNode(locale, id);
        expect(node?.label, `${locale} ${id} keeps its label beside its keywords`).toBeTruthy();
        expect({ locale, id, keywords: node?.keywords }).toEqual({ locale, id, keywords: names[locale] });
      }
    }
    // Every group with a `renamedFrom` is covered, and only those.
    expect(Object.keys(FORMER_GROUP_NAMES).sort()).toEqual(
      shellGroups().filter((g) => (g.renamedFrom ?? []).length > 0).map((g) => g.id).sort(),
    );
  });

  it('a page that left the menu is found by its names under the entry that leads to it (#47925, #48186)', () => {
    for (const [host, byLocale] of Object.entries(PAGES_UNDER_A_LIST)) {
      for (const locale of TRANSLATED) {
        expect({ host, locale, keywords: bundleNode(locale, host)?.keywords ?? [] })
          .toEqual({ host, locale, keywords: expect.arrayContaining(byLocale[locale]) });
      }
      // The source names sit on the item; Work Queues is plugin-sharing's.
      if (!PLUGIN_ITEMS.has(host)) expect({ host, keywords: platformItem(host)?.keywords })
        .toEqual({ host, keywords: [...(FORMER_LABEL[host] ? [FORMER_LABEL[host]!.en] : []), ...byLocale.en] });
    }
    for (const gone of ['nav_organization', 'nav_queue_members', 'nav_settings_failing_jobs', 'nav_standard_unit_settings']) {
      expect(platformItem(gone)).toBeUndefined();
      for (const locale of LOCALES) expect({ locale, node: bundleNode(locale, gone) }).toEqual({ locale, node: undefined });
    }
  });

  it('the button on each list carries the name of the page it opens, in every language (#47925)', () => {
    const objects = (locale: Locale) =>
      (SetupAppTranslations as Record<string, { objects?: Record<string, { pluralLabel?: string; _actions?: Record<string, { label?: string }> }> }>)[locale].objects!;
    for (const locale of LOCALES) {
      expect({ locale, label: objects(locale).sys_unit?._actions?.open_standard_unit_decimals?.label })
        .toEqual({ locale, label: objects(locale).sys_standard_unit_setting?.pluralLabel });
      expect({ locale, label: objects(locale).sys_job_run?._actions?.open_failing_jobs?.label })
        .toEqual({ locale, label: PAGES_UNDER_A_LIST.nav_job_runs![locale][0] });
    }
  });

  it('the retired Overview group\'s name still finds the pinned System Overview entry', () => {
    // `group_overview` left no group to carry its former name (cef9a803^), so
    // the pinned entry does: in its label, matched as the palette matches
    // (lower case, substring), or in its bundle node's keywords.
    const FORMER_OVERVIEW: Record<Locale, string> = {
      'en': 'Overview', 'zh-CN': '总览', 'zh-Hant': '總覽', 'ja-JP': '概要', 'ko': '개요', 'es-ES': 'Resumen',
      'fr': 'Aperçu', 'pt-BR': 'Visão geral', 'ru': 'Обзор', 'de': 'Übersicht', 'ar': 'نظرة عامة',
    };
    for (const locale of LOCALES) {
      const node = bundleNode(locale, 'nav_system_overview');
      const name = FORMER_OVERVIEW[locale];
      const inLabel = (node?.label ?? '').toLowerCase().includes(name.toLowerCase());
      expect({ locale, found: inLabel || (node?.keywords ?? []).includes(name) }).toEqual({ locale, found: true });
    }
    // The two locales whose label does not contain it carry it as a keyword.
    expect(bundleNode('zh-CN', 'nav_system_overview')).toEqual({ label: '系统概览', keywords: ['总览'] });
    expect(bundleNode('zh-Hant', 'nav_system_overview')).toEqual({ label: '系統概覽', keywords: ['總覽'] });
  });

  it('"All Settings" (`nav_settings_hub`) is in no navigation and no bundle', () => {
    expect(platformItem('nav_settings_hub')).toBeUndefined();
    const hub = '/apps/setup/system/settings';
    const all = SETUP_NAV_CONTRIBUTIONS.flatMap((c) => c.items as NavItem[]);
    expect(all.filter((i) => i.url === hub)).toEqual([]);
    // Control: the settings pages under the hub keep their own entries.
    const pages = all.filter((i) => i.url?.startsWith(`${hub}/`)).map((i) => i.id);
    expect(pages).toEqual(expect.arrayContaining(['nav_settings_company', 'nav_settings_localization', 'nav_settings_mail']));
    for (const locale of LOCALES) expect({ locale, node: bundleNode(locale, 'nav_settings_hub') }).toEqual({ locale, node: undefined });
  });
});

// ── Access & Sharing reads as the mockup draws it (#41584) ───────────────────
//
// The approved mockup (evidence/positions-access-redesign, positions-v6.html,
// phase 1) draws the group as 访问总览 / 岗位 / 权限集 / 共享规则 / 共享明细.
// This package contributes the first three; plugin-sharing the last two. No
// directory hub sits between the entries and the lists they open, and neither
// Position Members nor Permission Set Grants is an entry any more: their names
// are aliases of the entries that took the job over (the alias table above).
describe('Access & Sharing: direct Positions and Permission Sets entries (#41584)', () => {
  const DIRECTORY = '/apps/setup/component/security/access-directory';

  it('the retired entries\' names find only the entry that took each job over, in every locale', () => {
    const all = SETUP_NAV_CONTRIBUTIONS.flatMap((c) => c.items as NavItem[]);
    const holders = (name: string) => all.filter((i) => (i.keywords ?? []).includes(name)).map((i) => i.id);
    expect(holders('Position Members')).toEqual(['nav_access_positions']);
    expect(holders('Permission Set Grants')).toEqual(['nav_access_permission_sets']);
    for (const locale of TRANSLATED) {
      const nodes = Object.entries((BUNDLES[locale].apps?.setup?.navigation ?? {}) as Record<string, BundleNode>);
      const found = (name: string) => nodes.filter(([, n]) => (n.keywords ?? []).includes(name)).map(([id]) => id);
      expect({ locale, ids: found(FORMER_LABEL.nav_access_positions![locale]) }).toEqual({ locale, ids: ['nav_access_positions'] });
      expect({ locale, ids: found(FORMER_LABEL.nav_access_permission_sets![locale]) }).toEqual({ locale, ids: ['nav_access_permission_sets'] });
    }
  });

  it('Positions and Permission Sets open their lists below the directory, in the environment scope', () => {
    expect(platformItem('nav_access_positions')).toMatchObject({
      type: 'url', label: 'Positions', url: `${DIRECTORY}/position?scope=environment`,
    });
    expect(platformItem('nav_access_permission_sets')).toMatchObject({
      type: 'url', label: 'Permission Sets', url: `${DIRECTORY}/permission?scope=environment`,
    });
  });

  it('each entry of the group is gated like the directory it reads (`studio.access`)', () => {
    const group = SETUP_NAV_CONTRIBUTIONS.filter((c) => c.group === 'group_access_sharing').flatMap((c) => c.items as Array<NavItem & { requiredPermissions?: string[] }>);
    expect(group.map((i) => [i.id, i.requiredPermissions])).toEqual([
      ['nav_access_overview', ['studio.access']],
      ['nav_upgrade_notices', ['studio.access']],
      ['nav_access_positions', ['studio.access']],
      ['nav_access_permission_sets', ['studio.access']],
    ]);
  });

  it('en: the entries read Access Overview, Positions, Permission Sets', () => {
    expect(['nav_access_overview', 'nav_access_positions', 'nav_access_permission_sets'].map((id) => bundleNode('en', id)?.label))
      .toEqual(['Access Overview', 'Positions', 'Permission Sets']);
  });

  it('the directory hub and the two assignment entries are in no contribution and no bundle', () => {
    const all = SETUP_NAV_CONTRIBUTIONS.flatMap((c) => c.items as NavItem[]);
    // Control: the walk reads the group's entries.
    expect(all.some((i) => i.id === 'nav_access_overview')).toBe(true);
    const gone = ['nav_access_directory', 'nav_position_holders', 'nav_permission_set_assignment'];
    expect(all.filter((i) => gone.includes(String(i.id)))).toEqual([]);
    for (const locale of LOCALES) {
      expect({ locale, nodes: gone.map((id) => bundleNode(locale, id)) }).toEqual({ locale, nodes: [undefined, undefined, undefined] });
    }
  });
});
