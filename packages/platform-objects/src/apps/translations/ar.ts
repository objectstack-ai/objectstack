// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { arObjects } from './ar.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * العربية (ar) — Setup App Translations
 */
export const ar: TranslationData = {
  objects: arObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('ar'),
  apps: {
    workbench: {
      label: 'منضدة العمل',
      description: 'عملك اليومي: المهام والملاحظات والموافقات',
      navigation: {
        nav_workbench_home: { label: 'الرئيسية' },
        nav_workbench_tasks: { label: 'المهام' },
        nav_workbench_notes: { label: 'الملاحظات' },
        nav_workbench_approvals: { label: 'الموافقات' },
        nav_workbench_people: { label: 'الزملاء' },
      },
    },
    account: {
      label: 'الحساب',
      description: 'إعدادات الأمان والهوية الشخصية',
      navigation: {
        grp_account_inbox: { label: 'صندوق الوارد' },
        grp_account_security: { label: 'الأمان' },
        grp_account_developer: { label: 'المطوّر' },
        grp_account_ai_assistant: { label: 'مساعد الذكاء الاصطناعي' },
        grp_account_menu: { label: 'قائمة الحساب' },
        grp_account_menu_organization: { label: 'المؤسسة' },
        grp_account_menu_admin: { label: 'الإدارة' },
        nav_account_menu_organizations: { label: 'مؤسساتي' },
        nav_account_menu_create_organization: { label: 'إنشاء مؤسسة' },
        nav_account_menu_settings: { label: 'إعدادات الحساب' },
        nav_account_menu_setup: { label: 'الإعداد' },
        nav_account_profile: { label: 'الملف الشخصي' },
        nav_account_preferences: { label: 'التفضيلات' },
        nav_account_notification_settings: { label: 'إعدادات الإشعارات' },
        nav_account_memberships: { label: 'مؤسساتي' },
        nav_account_linked: { label: 'الحسابات المرتبطة' },
        nav_account_sessions: { label: 'الجلسات النشطة' },
        nav_account_calendar_feeds: { label: 'اشتراكات التقويم' },
        nav_account_api_keys: { label: 'مفاتيح API' },
        nav_account_oauth_apps: { label: 'تطبيقات OAuth' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'ربط مساعد ذكاء اصطناعي' },
        nav_authorized_assistants: { label: 'مساعدو الذكاء الاصطناعي المصرّح لهم' },
        nav_account_approval_delegations: { label: 'خارج المكتب' },
      },
    },
    setup: {
      label: 'الإعداد',
      description: 'إعدادات المنصة وإدارتها',
      navigation: {
        group_users_org: { label: 'المستخدمون والمؤسسة', keywords: ['الأشخاص والمؤسسة'] },
        group_access_sharing: { label: 'الوصول والمشاركة', keywords: ['التحكم في الوصول'] },
        group_apps_ai: { label: 'التطبيقات والذكاء الاصطناعي', keywords: ['التطبيقات'] },
        group_routing_approvals: { label: 'التوزيع والموافقات', keywords: ['الموافقات'] },
        group_audit_data: { label: 'التدقيق والبيانات', keywords: ['التشخيص'] },
        group_company: { label: 'إعدادات الشركة', keywords: ['التهيئة'] },
        group_currency_units: { label: 'العملات والوحدات' },
        group_notifications: { label: 'الإشعارات' },
        group_login_security: { label: 'تسجيل الدخول والأمان' },
        group_integrations_dev: { label: 'التكاملات والتطوير', keywords: ['عمليات التكامل', 'متقدم'] },
        nav_marketplace_browse: { label: 'تصفح السوق' },
        nav_packages: { label: 'التطبيقات المثبتة', keywords: ['الحزم'] },
        nav_cloud_connection: { label: 'الاتصال السحابي' },

        nav_system_overview: { label: 'نظرة عامة على النظام' },
        nav_connect_agent: { label: 'ربط مساعد ذكاء اصطناعي' },

        nav_users: { label: 'المستخدمون' },
        nav_organization: { label: 'المؤسسة' },
        nav_business_units: { label: 'وحدات الأعمال', keywords: ['قسم', 'الهيكل التنظيمي', 'قطاع'] },
        nav_teams: { label: 'الفرق' },
        nav_organizations: { label: 'المؤسسات' },
        nav_invitations: { label: 'الدعوات' },

        nav_sharing_rules: { label: 'قواعد المشاركة' },
        nav_record_shares: { label: 'تفاصيل المشاركة', keywords: ['مشاركات السجلات'] },
        nav_queues: { label: 'قوائم انتظار العمل', keywords: ['قوائم الانتظار'] },
        nav_queue_members: { label: 'أعضاء قائمة الانتظار' },
        nav_assignment_rules: { label: 'قواعد الإسناد' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'مزوّدو SSO' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123).
        nav_scim_credentials: { label: 'بيانات اعتماد SCIM' },
        nav_api_keys: { label: 'مفاتيح API' },
        nav_access_overview: { label: 'نظرة عامة على الوصول' },
        nav_upgrade_notices: { label: 'إشعارات الترقية' },
        nav_access_positions: { label: 'المناصب', keywords: ['أعضاء المناصب'] },
        nav_access_permission_sets: { label: 'مجموعات الأذونات', keywords: ['منح مجموعات الأذونات'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: 'طلبات الموافقة' },
        nav_approval_actions: { label: 'سجل الموافقات' },
        // `تفويضات الموافقة` is sys_approval_delegation's object
        // plural label, the page the entry opens; the former name stays a
        // search word.
        nav_approval_delegations: { label: 'تفويضات الموافقة', keywords: ['تفويضات الموافقة (خارج المكتب)'] },

        // Each nav_settings_* entry reads as its hub card's title in
        // service-settings' ar bundle (`setup-nav-hub-parity.test.ts`), so the
        // two delivery pages say إرسال here while the HTTP log below says تسليم,
        // as sys_http_delivery's ar object label does.
        nav_settings_localization: { label: 'اللغة والمنطقة', keywords: ['الترجمة والإعدادات المحلية'] },
        nav_exchange_rates: { label: 'أسعار الصرف' },
        nav_units_of_measure: { label: 'وحدات القياس' },
        nav_standard_unit_settings: { label: 'المنازل العشرية للوحدات القياسية', keywords: ['إعدادات الوحدات القياسية'] },
        nav_work_calendars: { label: 'تقويمات العمل' },
        nav_work_calendar_exceptions: { label: 'العطلات وأيام العمل البديلة', keywords: ['استثناءات التقويم'] },
        nav_settings_company: { label: 'معلومات الشركة', keywords: ['الشركة'] },
        nav_settings_mail: { label: 'قناة البريد الإلكتروني', keywords: ['إرسال البريد'] },
        nav_settings_sms: { label: 'قناة الرسائل النصية', keywords: ['إرسال الرسائل النصية'] },
        nav_settings_branding: { label: 'العلامة التجارية' },
        nav_settings_auth: { label: 'طرق تسجيل الدخول', keywords: ['المصادقة'] },
        nav_settings_access_policy: { label: 'سياسة الوصول' },
        nav_settings_calendar_feeds: { label: 'اشتراكات التقويم' },
        nav_settings_storage: { label: 'تخزين الملفات' },
        nav_settings_ai: { label: 'خدمة نماذج الذكاء الاصطناعي', keywords: ['الذكاء الاصطناعي والتضمين (Embedder)'] },
        nav_settings_knowledge: { label: 'المعرفة' },
        nav_knowledge_sync_states: { label: 'حالة مزامنة المعرفة' },
        nav_search_terms: { label: 'مصطلحات البحث' },
        nav_settings_lifecycle: { label: 'الاحتفاظ بالبيانات', keywords: ['دورة حياة البيانات'] },
        nav_recycle_bin: { label: 'سلة المحذوفات' },
        nav_job_runs: { label: 'عمليات تشغيل المهام' },
        nav_settings_failing_jobs: { label: 'المهام المتعثرة' },
        nav_public_forms: { label: 'النماذج العامة' },
        nav_notification_preferences: { label: 'تفضيلات الإشعارات' },
        nav_notification_templates: { label: 'قوالب الإشعارات' },

        nav_sessions: { label: 'الجلسات', keywords: ['الجلسات النشطة'] },
        nav_audit_logs: { label: 'سجل التدقيق' },
        nav_notifications: { label: 'سجل الإرسال', keywords: ['الإشعارات'] },
        nav_notification_events: { label: 'أحداث الإشعارات' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `خطافات الويب` is sys_webhook's own ar object plural label, and this
        // bundle is where that choice is RECORDED rather than reached by falling
        // back (#5750).
        nav_webhooks: { label: 'خطافات الويب' },
        nav_http_deliveries: { label: 'عمليات تسليم HTTP' },
        nav_datasources: { label: 'مصادر البيانات' },
        nav_connector_credentials: { label: 'بيانات اعتماد الموصلات' },
        nav_connector_connections: { label: 'اتصالات الموصلات' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'تطبيقات OAuth' },
      },
    },
    studio: {
      label: 'App Studio',
      description: 'منضدة عمل البيانات الوصفية للمطوّرين والمحللين والمنفّذين',
      navigation: {
        group_overview: { label: 'نظرة عامة' },
        nav_app_builder: { label: 'منشئ التطبيقات' },
        nav_metadata_directory: { label: 'كل أنواع البيانات الوصفية' },
        group_data_model: { label: 'نموذج البيانات' },
        nav_objects: { label: 'الكائنات' },
        group_ux: { label: 'تجربة المستخدم' },
        nav_apps: { label: 'التطبيقات' },
        nav_views: { label: 'طرق العرض' },
        nav_pages: { label: 'الصفحات' },
        nav_dashboards: { label: 'لوحات المعلومات' },
        nav_reports: { label: 'التقارير' },
        nav_datasets: { label: 'مجموعات البيانات' },
        group_logic: { label: 'المنطق' },
        nav_actions: { label: 'الإجراءات' },
        nav_hooks: { label: 'الخطافات' },
        group_automation: { label: 'الأتمتة' },
        nav_flows: { label: 'التدفقات' },
        group_ai: { label: 'الذكاء الاصطناعي' },
        nav_agents: { label: 'الوكلاء' },
        nav_tools: { label: 'الأدوات' },
        nav_skills: { label: 'المهارات' },
        group_developer: { label: 'المطوّر' },
        nav_api_console: { label: 'وحدة تحكم API' },
        nav_flow_runs: { label: 'عمليات تشغيل التدفقات' },
        nav_integrations: { label: 'عمليات التكامل وواجهات API' },
        group_integration: { label: 'التكامل' },
        nav_email_templates: { label: 'قوالب البريد الإلكتروني' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'منضدة العمل' },
    'com.objectstack.platform-objects.work': { name: 'المهام والملاحظات' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: 'تخصيصات المؤسسة' },
  },

  books: {
    setup_manual: { label: 'دليل الإعداد', groups: { all: { label: 'الوثائق' } } },
    studio_manual: { label: 'دليل App Studio', groups: { all: { label: 'الوثائق' } } },
  },

  dashboards: {
    system_overview: {
      label: 'نظرة عامة على النظام',
      description: 'صحة المنصة، ونشاط الأمان، وأحداث التدقيق الأخيرة',
      widgets: {
        widget_total_users: { title: 'إجمالي المستخدمين', description: 'إجمالي المستخدمين المسجّلين في النظام' },
        widget_organizations: { title: 'المؤسسات', description: 'إجمالي المؤسسات على المنصة' },
        widget_active_sessions: { title: 'الجلسات النشطة', description: 'عدد جلسات المستخدمين النشطة حاليًا' },
        widget_packages_installed: { title: 'الحزم المثبّتة', description: 'عمليات تثبيت الحزم النشطة عبر المشاريع' },
        widget_login_events: { title: 'أحداث تسجيل الدخول', description: 'أحداث المصادقة التي يسجّلها سجل التدقيق' },
        widget_config_changes: { title: 'تغييرات التهيئة', description: 'تعديلات تهيئة النظام' },
        widget_events_by_type: { title: 'أحداث التدقيق حسب الإجراء', description: 'توزيع أحداث التدقيق حسب نوع الإجراء' },
        widget_events_by_user: { title: 'الأحداث حسب المستخدم', description: 'توزيع النشاط بين المستخدمين' },
        widget_recent_events: { title: 'حجم الأحداث حسب الإجراء', description: 'حجم الأحداث مجمَّعًا حسب الإجراء (login، logout، config، …)' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: 'النطاق الزمني' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: 'مقاييس المستخدمين',
      measures: {
        user_count: {
          label: 'المستخدمون',
          description: 'عدد حسابات المستخدمين المسجلة، النشطة وغير النشطة.',
        },
      },
    },
    sys_organization_metrics: {
      label: 'مقاييس المؤسسات',
      measures: {
        org_count: {
          label: 'المؤسسات',
          description: 'عدد المؤسسات المسجلة؛ لكل مؤسسة أعضاؤها وبياناتها وإعداداتها الخاصة.',
        },
      },
    },
    sys_session_metrics: {
      label: 'مقاييس الجلسات',
      measures: {
        session_count: {
          label: 'الجلسات',
          description: 'عدد جلسات تسجيل الدخول المسجلة، جلسة واحدة لكل تسجيل دخول من متصفح أو جهاز.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'مقاييس تثبيت الحزم',
      measures: {
        package_count: {
          label: 'عمليات التثبيت',
          description: 'عدد عمليات تثبيت الحزم المسجلة، عملية واحدة لكل حزمة مثبتة.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: 'مقاييس سجل التدقيق',
      dimensions: {
        action: {
          label: 'الإجراء',
          description: 'نوع الإجراء الذي يسجله إدخال سجل التدقيق، مثل الإنشاء أو التحديث أو الحذف أو تسجيل الدخول أو تغيير الإعدادات.',
        },
        user_id: {
          label: 'المستخدم',
          description: 'المستخدم الذي نفّذ الإجراء الخاضع للتدقيق؛ تُجمع الإدخالات التي تكتبها المنصة بنفسها تحت «النظام».',
        },
      },
      measures: {
        event_count: {
          label: 'الأحداث',
          description: 'عدد إدخالات سجل التدقيق؛ يسجل كل إدخال إجراءً واحدًا نُفّذ في النظام من قِبل مستخدم أو من قِبل المنصة نفسها.',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: 'الاتصال السحابي',
      description: 'اربط وقت التشغيل هذا بمستوى تحكم ObjectStack لتصفح الحزم الخاصة بمؤسستك وتثبيتها هنا.',
    },
    connect_agent: {
      label: 'ربط مساعد ذكاء اصطناعي',
      description: 'ابحث عن البيانات وأنجز المهام في هذا النظام مباشرةً من Claude وDoubao ومساعدي الذكاء الاصطناعي الآخرين.',
    },
    authorized_assistants: {
      label: 'مساعدو الذكاء الاصطناعي المصرّح لهم',
      subtitle: 'مساعدو الذكاء الاصطناعي الذين سمحت لهم بالتصرف باسمك. اسحب الإذن من أحدهم ولن يتمكن بعد ذلك من الوصول إلى هذا النظام.',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: 'المستخدم' },
    sys_organization_detail: { label: 'المؤسسة' },
    workbench_home: { label: 'الرئيسية' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: 'المسؤول عن المهمة',
      description: 'تشارك كل مهمة مع المسؤول عنها، ويمكنه قراءتها وتعديلها.',
    },
  },
};
