// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { ruObjects } from './ru.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * Русский (ru) — Setup App Translations
 */
export const ru: TranslationData = {
  objects: ruObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('ru'),
  apps: {
    workbench: {
      label: 'Рабочее место',
      description: 'Ваша повседневная работа: задачи, заметки и согласования',
      navigation: {
        nav_workbench_home: { label: 'Главная' },
        nav_workbench_tasks: { label: 'Задачи' },
        nav_workbench_notes: { label: 'Заметки' },
        nav_workbench_approvals: { label: 'Согласования' },
        nav_workbench_people: { label: 'Сотрудники' },
      },
    },
    account: {
      label: 'Учётная запись',
      description: 'Личные настройки безопасности и удостоверения',
      navigation: {
        grp_account_inbox: { label: 'Входящие' },
        grp_account_security: { label: 'Безопасность' },
        grp_account_developer: { label: 'Разработчик' },
        grp_account_ai_assistant: { label: 'ИИ-ассистент' },
        grp_account_menu: { label: 'Меню аккаунта' },
        grp_account_menu_organization: { label: 'Организация' },
        grp_account_menu_admin: { label: 'Администрирование' },
        nav_account_menu_organizations: { label: 'Мои организации' },
        nav_account_menu_create_organization: { label: 'Создать организацию' },
        nav_account_menu_settings: { label: 'Настройки аккаунта' },
        nav_account_menu_setup: { label: 'Настройка' },
        nav_account_profile: { label: 'Профиль' },
        nav_account_preferences: { label: 'Настройки' },
        nav_account_notification_settings: { label: 'Настройки уведомлений' },
        nav_account_memberships: { label: 'Мои организации' },
        nav_account_linked: { label: 'Связанные учётные записи' },
        nav_account_sessions: { label: 'Активные сеансы' },
        nav_account_calendar_feeds: { label: 'Подписки на календарь' },
        nav_account_api_keys: { label: 'API-ключи' },
        nav_account_oauth_apps: { label: 'Приложения OAuth' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'Подключить ИИ-ассистента' },
        nav_authorized_assistants: { label: 'Разрешённые ИИ-ассистенты' },
        nav_account_approval_delegations: { label: 'Вне офиса' },
      },
    },
    setup: {
      label: 'Настройка',
      description: 'Настройки и администрирование платформы',
      navigation: {
        group_users_org: { label: 'Пользователи и организация', keywords: ['Люди и организация'] },
        group_access_sharing: { label: 'Доступ и совместное использование', keywords: ['Управление доступом'] },
        group_apps_ai: { label: 'Приложения и ИИ', keywords: ['Приложения'] },
        group_routing_approvals: { label: 'Назначение и согласования', keywords: ['Согласования'] },
        group_audit_data: { label: 'Аудит и данные', keywords: ['Диагностика'] },
        group_company: { label: 'Настройки компании', keywords: ['Конфигурация'] },
        group_currency_units: { label: 'Валюты и единицы' },
        group_notifications: { label: 'Уведомления' },
        group_login_security: { label: 'Вход и безопасность' },
        group_integrations_dev: { label: 'Интеграции и разработка', keywords: ['Интеграции', 'Дополнительно'] },
        nav_marketplace_browse: { label: 'Обзор Marketplace' },
        nav_packages: { label: 'Установленные приложения', keywords: ['Пакеты'] },
        nav_cloud_connection: { label: 'Подключение к облаку' },

        nav_system_overview: { label: 'Обзор системы' },
        nav_connect_agent: { label: 'Подключить ИИ-ассистента' },

        nav_users: { label: 'Пользователи' },
        nav_organization: { label: 'Организация' },
        nav_business_units: { label: 'Бизнес-подразделения', keywords: ['Отдел', 'Организационная структура', 'Дивизион'] },
        nav_teams: { label: 'Команды' },
        nav_organizations: { label: 'Организации' },
        nav_invitations: { label: 'Приглашения' },

        nav_sharing_rules: { label: 'Правила общего доступа' },
        nav_record_shares: { label: 'Сведения о доступе', keywords: ['Общий доступ к записям'] },
        nav_queues: { label: 'Рабочие очереди', keywords: ['Очереди'] },
        nav_queue_members: { label: 'Участники очереди' },
        nav_assignment_rules: { label: 'Правила назначения' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'Поставщики SSO' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123). The short form
        // of `sys_scim_connection_credential.pluralLabel`.
        nav_scim_credentials: { label: 'Учётные данные SCIM' },
        nav_api_keys: { label: 'API-ключи' },
        nav_access_overview: { label: 'Обзор доступа' },
        nav_upgrade_notices: { label: 'Уведомления об обновлении' },
        nav_access_positions: { label: 'Должности', keywords: ['Участники должностей'] },
        nav_access_permission_sets: { label: 'Наборы разрешений', keywords: ['Предоставление наборов разрешений'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: 'Запросы на согласование' },
        nav_approval_actions: { label: 'История согласований' },
        // `Делегирования согласований` is sys_approval_delegation's object
        // plural label, the page the entry opens; the former name stays a
        // search word.
        nav_approval_delegations: { label: 'Делегирования согласований', keywords: ['Делегирования согласований (отсутствие)'] },

        // Each nav_settings_* entry reads as its hub card's title in
        // service-settings' ru bundle (`setup-nav-hub-parity.test.ts`), so the
        // two delivery pages say Доставка here, as the HTTP log below does after
        // sys_http_delivery's ru object label.
        nav_settings_localization: { label: 'Язык и регион', keywords: ['Локализация'] },
        nav_exchange_rates: { label: 'Курсы валют' },
        nav_units_of_measure: { label: 'Единицы измерения' },
        nav_standard_unit_settings: { label: 'Десятичные знаки стандартных единиц', keywords: ['Настройки стандартных единиц'] },
        nav_work_calendars: { label: 'Рабочие календари' },
        nav_work_calendar_exceptions: { label: 'Праздники и переносы рабочих дней', keywords: ['Исключения календаря'] },
        nav_settings_company: { label: 'Сведения о компании', keywords: ['Компания'] },
        nav_settings_mail: { label: 'Канал электронной почты', keywords: ['Доставка почты'] },
        nav_settings_sms: { label: 'Канал SMS', keywords: ['Доставка SMS'] },
        nav_settings_branding: { label: 'Брендинг' },
        nav_settings_auth: { label: 'Способы входа', keywords: ['Аутентификация'] },
        nav_settings_access_policy: { label: 'Политика доступа' },
        nav_settings_calendar_feeds: { label: 'Подписки на календарь' },
        nav_settings_storage: { label: 'Хранилище файлов' },
        nav_settings_ai: { label: 'Сервис моделей ИИ', keywords: ['ИИ и Embedder'] },
        nav_settings_knowledge: { label: 'Знания' },
        nav_knowledge_sync_states: { label: 'Состояние синхронизации знаний' },
        nav_search_terms: { label: 'Поисковые термины' },
        nav_settings_lifecycle: { label: 'Хранение данных', keywords: ['Жизненный цикл данных'] },
        nav_recycle_bin: { label: 'Корзина' },
        nav_job_runs: { label: 'Запуски заданий' },
        nav_settings_failing_jobs: { label: 'Сбои заданий' },
        nav_public_forms: { label: 'Публичные формы' },
        nav_notification_preferences: { label: 'Настройки уведомлений' },
        nav_notification_templates: { label: 'Шаблоны уведомлений' },

        nav_sessions: { label: 'Сеансы', keywords: ['Активные сеансы'] },
        nav_audit_logs: { label: 'Журнал аудита' },
        nav_notifications: { label: 'Журнал отправки', keywords: ['Уведомления'] },
        nav_notification_events: { label: 'События уведомлений' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `Веб-хуки` is sys_webhook's own ru object plural label, and this
        // bundle is where that choice is RECORDED rather than reached by falling
        // back (#5750).
        nav_webhooks: { label: 'Веб-хуки' },
        nav_http_deliveries: { label: 'HTTP-доставки' },
        nav_datasources: { label: 'Источники данных' },
        nav_connector_credentials: { label: 'Учётные данные коннекторов' },
        nav_connector_connections: { label: 'Подключения коннекторов' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'Приложения OAuth' },
      },
    },
    studio: {
      label: 'App Studio',
      description: 'Мастерская метаданных для разработчиков, аналитиков и интеграторов',
      navigation: {
        group_overview: { label: 'Обзор' },
        nav_app_builder: { label: 'Конструктор приложений' },
        nav_metadata_directory: { label: 'Все типы метаданных' },
        group_data_model: { label: 'Модель данных' },
        nav_objects: { label: 'Объекты' },
        group_ux: { label: 'Пользовательский интерфейс' },
        nav_apps: { label: 'Приложения' },
        nav_views: { label: 'Представления' },
        nav_pages: { label: 'Страницы' },
        nav_dashboards: { label: 'Дашборды' },
        nav_reports: { label: 'Отчёты' },
        nav_datasets: { label: 'Наборы данных' },
        group_logic: { label: 'Логика' },
        nav_actions: { label: 'Действия' },
        nav_hooks: { label: 'Хуки' },
        group_automation: { label: 'Автоматизация' },
        nav_flows: { label: 'Потоки' },
        group_ai: { label: 'ИИ' },
        nav_agents: { label: 'Агенты' },
        nav_tools: { label: 'Инструменты' },
        nav_skills: { label: 'Навыки' },
        group_developer: { label: 'Разработчик' },
        nav_api_console: { label: 'Консоль API' },
        nav_flow_runs: { label: 'Запуски потоков' },
        nav_integrations: { label: 'Интеграции и API' },
        group_integration: { label: 'Интеграция' },
        nav_email_templates: { label: 'Шаблоны писем' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'Рабочее место' },
    'com.objectstack.platform-objects.work': { name: 'Задачи и заметки' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: 'Настройки организации' },
  },

  books: {
    setup_manual: { label: 'Руководство по настройке', groups: { all: { label: 'Документация' } } },
    studio_manual: { label: 'Руководство по App Studio', groups: { all: { label: 'Документация' } } },
  },

  dashboards: {
    system_overview: {
      label: 'Обзор системы',
      description: 'Состояние платформы, активность безопасности и последние события аудита',
      widgets: {
        widget_total_users: { title: 'Всего пользователей', description: 'Общее число пользователей, зарегистрированных в системе' },
        widget_organizations: { title: 'Организации', description: 'Общее число организаций на платформе' },
        widget_active_sessions: { title: 'Активные сеансы', description: 'Число активных сейчас сеансов пользователей' },
        widget_packages_installed: { title: 'Установленные пакеты', description: 'Активные установки пакетов в проектах' },
        widget_login_events: { title: 'События входа', description: 'События аутентификации, записанные журналом аудита' },
        widget_config_changes: { title: 'Изменения конфигурации', description: 'Изменения конфигурации системы' },
        widget_events_by_type: { title: 'События аудита по действиям', description: 'Распределение событий аудита по типу действия' },
        widget_events_by_user: { title: 'События по пользователям', description: 'Распределение активности между пользователями' },
        widget_recent_events: { title: 'Объём событий по действиям', description: 'Объём событий, сгруппированный по действию (вход, выход, конфигурация, …)' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: 'Период' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: 'Показатели пользователей',
      measures: {
        user_count: {
          label: 'Число пользователей',
          description: 'Число учётных записей пользователей, как активных, так и неактивных.',
        },
      },
    },
    sys_organization_metrics: {
      label: 'Показатели организаций',
      measures: {
        org_count: {
          label: 'Число организаций',
          description: 'Число организаций; у каждой свои участники, данные и настройки.',
        },
      },
    },
    sys_session_metrics: {
      label: 'Показатели сеансов',
      measures: {
        session_count: {
          label: 'Число сеансов',
          description: 'Число сеансов входа: по одному на каждый вход из браузера или с устройства.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'Показатели установок пакетов',
      measures: {
        package_count: {
          label: 'Число установок',
          description: 'Число установок пакетов: по одной на каждый установленный пакет.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: 'Показатели журнала аудита',
      dimensions: {
        action: {
          label: 'Тип действия',
          description: 'Тип действия, которое фиксирует запись журнала аудита: создание, изменение, удаление, вход или изменение конфигурации.',
        },
        user_id: {
          label: 'Пользователь',
          description: 'Пользователь, выполнивший действие; записи, которые платформа создаёт сама, объединены под «Система».',
        },
      },
      measures: {
        event_count: {
          label: 'Число событий',
          description: 'Число записей журнала аудита; каждая фиксирует одно действие в системе, выполненное пользователем или самой платформой.',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: 'Подключение к облаку',
      description: 'Подключите эту среду выполнения к плоскости управления ObjectStack, чтобы просматривать частные пакеты вашей организации и устанавливать их здесь.',
    },
    connect_agent: {
      label: 'Подключить ИИ-ассистента',
      description: 'Находите данные и выполняйте задачи в этой системе прямо из Claude, Doubao и других ИИ-ассистентов.',
    },
    authorized_assistants: {
      label: 'Разрешённые ИИ-ассистенты',
      subtitle: 'ИИ-ассистенты, которым вы разрешили действовать от вашего имени. Отзовите доступ, и ассистент больше не сможет обращаться к этой системе.',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: 'Пользователь' },
    sys_organization_detail: { label: 'Организация' },
    workbench_home: { label: 'Главная' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: 'Исполнитель задачи',
      description: 'Открывает доступ к каждой задаче её исполнителю: он может читать и изменять её.',
    },
  },
};
