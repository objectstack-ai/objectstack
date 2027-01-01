// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { esESObjects } from './es-ES.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * Español (es-ES) — Setup App Translations
 */
export const esES: TranslationData = {
  objects: esESObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('es-ES'),
  apps: {
    workbench: {
      label: 'Área de trabajo',
      description: 'Tu trabajo diario: tareas, notas y aprobaciones',
      navigation: {
        nav_workbench_home: { label: 'Inicio' },
        nav_workbench_tasks: { label: 'Tareas' },
        nav_workbench_notes: { label: 'Notas' },
        nav_workbench_approvals: { label: 'Aprobaciones' },
        nav_workbench_people: { label: 'Personas' },
      },
    },
    account: {
      label: 'Cuenta',
      description: 'Configuración personal de seguridad e identidad',
      navigation: {
        grp_account_inbox: { label: 'Bandeja de entrada' },
        grp_account_security: { label: 'Seguridad' },
        grp_account_developer: { label: 'Desarrollador' },
        grp_account_ai_assistant: { label: 'Asistente de IA' },
        grp_account_menu: { label: 'Menú de la cuenta' },
        grp_account_menu_organization: { label: 'Organización' },
        grp_account_menu_admin: { label: 'Administración' },
        nav_account_menu_organizations: { label: 'Mis organizaciones' },
        nav_account_menu_create_organization: { label: 'Crear organización' },
        nav_account_menu_settings: { label: 'Configuración de la cuenta' },
        nav_account_menu_setup: { label: 'Configuración' },
        nav_account_profile: { label: 'Perfil' },
        nav_account_preferences: { label: 'Preferencias' },
        nav_account_notification_settings: { label: 'Configuración de notificaciones' },
        nav_account_memberships: { label: 'Mis organizaciones' },
        nav_account_linked: { label: 'Cuentas vinculadas' },
        nav_account_sessions: { label: 'Sesiones activas' },
        nav_account_calendar_feeds: { label: 'Suscripciones de calendario' },
        nav_account_api_keys: { label: 'Claves API' },
        nav_account_oauth_apps: { label: 'Aplicaciones OAuth' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'Conectar un asistente de IA' },
        nav_authorized_assistants: { label: 'Asistentes de IA autorizados' },
        nav_account_approval_delegations: { label: 'Fuera de la oficina' },
      },
    },
    setup: {
      label: 'Configuración',
      description: 'Configuración y administración de la plataforma',
      navigation: {
        group_users_org: { label: 'Usuarios y organización', keywords: ['Personas y Organización'] },
        group_access_sharing: { label: 'Acceso y uso compartido', keywords: ['Control de Acceso'] },
        group_apps_ai: { label: 'Aplicaciones e IA', keywords: ['Aplicaciones'] },
        group_routing_approvals: { label: 'Asignación y aprobaciones', keywords: ['Aprobaciones'] },
        group_audit_data: { label: 'Auditoría y datos', keywords: ['Diagnóstico'] },
        group_company: { label: 'Configuración de la empresa', keywords: ['Configuración'] },
        group_currency_units: { label: 'Monedas y unidades' },
        group_notifications: { label: 'Notificaciones' },
        group_login_security: { label: 'Inicio de sesión y seguridad' },
        group_integrations_dev: { label: 'Integraciones y desarrollo', keywords: ['Integraciones', 'Avanzado'] },
        nav_marketplace_browse: { label: 'Explorar Marketplace' },
        nav_packages: { label: 'Aplicaciones instaladas', keywords: ['Paquetes'] },
        nav_cloud_connection: { label: 'Conexión a la nube' },

        nav_system_overview: { label: 'Resumen del Sistema' },
        nav_connect_agent: { label: 'Conectar un asistente de IA' },

        nav_users: { label: 'Usuarios' },
        nav_organization: { label: 'Organización' },
        nav_business_units: { label: 'Unidades de negocio', keywords: ['Departamento', 'Estructura organizativa', 'División'] },
        nav_teams: { label: 'Equipos' },
        nav_organizations: { label: 'Organizaciones' },
        nav_invitations: { label: 'Invitaciones' },

        nav_sharing_rules: { label: 'Reglas de compartición' },
        nav_record_shares: { label: 'Detalle de uso compartido', keywords: ['Registros Compartidos'] },
        nav_queues: { label: 'Colas de trabajo', keywords: ['Colas'] },
        nav_queue_members: { label: 'Miembros de cola' },
        nav_assignment_rules: { label: 'Reglas de asignación' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'Proveedores SSO' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123).
        nav_scim_credentials: { label: 'Credenciales SCIM' },
        nav_api_keys: { label: 'Claves de API' },
        nav_access_overview: { label: 'Resumen de acceso' },
        nav_upgrade_notices: { label: 'Avisos de actualización' },
        nav_access_positions: { label: 'Puestos', keywords: ['Miembros de posiciones'] },
        nav_access_permission_sets: { label: 'Conjuntos de permisos', keywords: ['Concesiones de conjuntos de permisos'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: 'Solicitudes de aprobación', keywords: ['Solicitudes'] },
        nav_approval_actions: { label: 'Historial de aprobaciones' },
        nav_approval_delegations: { label: 'Delegaciones de aprobaciones', keywords: ['Delegaciones (ausencia)'] },
        nav_settings_localization: { label: 'Idioma y región', keywords: ['Localización'] },
        nav_exchange_rates: { label: 'Tipos de cambio' },
        nav_units_of_measure: { label: 'Unidades de medida' },
        nav_standard_unit_settings: { label: 'Decimales de unidades estándar', keywords: ['Ajustes de unidades estándar'] },
        nav_work_calendars: { label: 'Calendarios laborales' },
        nav_work_calendar_exceptions: { label: 'Festivos y días laborables trasladados', keywords: ['Excepciones de calendario'] },
        nav_settings_company: { label: 'Información de la empresa', keywords: ['Empresa'] },
        nav_settings_mail: { label: 'Canal de correo', keywords: ['Envío de correo'] },
        nav_settings_sms: { label: 'Canal de SMS', keywords: ['Envío de SMS'] },
        nav_settings_branding: { label: 'Marca' },
        nav_settings_auth: { label: 'Métodos de inicio de sesión', keywords: ['Autenticación'] },
        nav_settings_access_policy: { label: 'Política de acceso' },
        nav_settings_calendar_feeds: { label: 'Suscripciones de calendario' },
        nav_settings_storage: { label: 'Almacenamiento de archivos' },
        nav_settings_ai: { label: 'Servicio de modelos de IA', keywords: ['IA y Embedder'] },
        nav_settings_knowledge: { label: 'Conocimiento' },
        nav_knowledge_sync_states: { label: 'Estado de sincronización del conocimiento' },
        nav_search_terms: { label: 'Términos de búsqueda' },
        nav_settings_lifecycle: { label: 'Retención de datos', keywords: ['Ciclo de vida de los datos'] },
        nav_recycle_bin: { label: 'Papelera' },
        nav_job_runs: { label: 'Ejecuciones de tarea' },
        nav_settings_failing_jobs: { label: 'Tareas que fallan' },
        nav_public_forms: { label: 'Formularios públicos' },
        nav_notification_preferences: { label: 'Preferencias de notificación' },
        nav_notification_templates: { label: 'Plantillas de notificación' },

        nav_sessions: { label: 'Sesiones', keywords: ['Sesiones activas'] },
        nav_audit_logs: { label: 'Registro de auditoría' },
        nav_notifications: { label: 'Registro de envíos', keywords: ['Notificaciones'] },
        nav_notification_events: { label: 'Eventos de notificación' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2); gated by `pnpm check:app-nav-i18n` (#5750).
        nav_webhooks: { label: 'Webhooks' },
        nav_http_deliveries: { label: 'Entregas HTTP' },
        nav_datasources: { label: 'Fuentes de datos' },
        nav_connector_credentials: { label: 'Credenciales de conectores' },
        nav_connector_connections: { label: 'Conexiones de conectores' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'Aplicaciones OAuth' },
      },
    },
    studio: {
      label: 'App Studio',
      description: 'Banco de trabajo de metadatos para desarrolladores, analistas e implementadores',
      navigation: {
        group_overview: { label: 'Resumen' },
        nav_app_builder: { label: 'Generador de aplicaciones' },
        nav_metadata_directory: { label: 'Todos los tipos de metadatos' },
        group_data_model: { label: 'Modelo de datos' },
        nav_objects: { label: 'Objetos' },
        group_ux: { label: 'Experiencia de usuario' },
        nav_apps: { label: 'Aplicaciones' },
        nav_views: { label: 'Vistas' },
        nav_pages: { label: 'Páginas' },
        nav_dashboards: { label: 'Paneles' },
        nav_reports: { label: 'Informes' },
        nav_datasets: { label: 'Conjuntos de datos' },
        group_logic: { label: 'Lógica' },
        nav_actions: { label: 'Acciones' },
        nav_hooks: { label: 'Hooks' },
        group_automation: { label: 'Automatización' },
        nav_flows: { label: 'Flujos' },
        group_ai: { label: 'IA' },
        nav_agents: { label: 'Agentes' },
        nav_tools: { label: 'Herramientas' },
        nav_skills: { label: 'Habilidades' },
        group_developer: { label: 'Desarrollador' },
        nav_api_console: { label: 'Consola de API' },
        nav_flow_runs: { label: 'Ejecuciones de flujo' },
        nav_integrations: { label: 'Integraciones y API' },
        group_integration: { label: 'Integración' },
        nav_email_templates: { label: 'Plantillas de correo' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'Área de trabajo' },
    'com.objectstack.platform-objects.work': { name: 'Tareas y notas' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: 'Personalizaciones de la organización' },
  },

  books: {
    setup_manual: { label: 'Manual de configuración', groups: { all: { label: 'Documentación' } } },
    studio_manual: { label: 'Manual de App Studio', groups: { all: { label: 'Documentación' } } },
  },

  dashboards: {
    system_overview: {
      label: 'Resumen del Sistema',
      description: 'Estado de la plataforma, actividad de seguridad y eventos de auditoría recientes',
      widgets: {
        widget_total_users: { title: 'Usuarios Totales', description: 'Total de usuarios registrados en el sistema' },
        widget_organizations: { title: 'Organizaciones', description: 'Total de organizaciones en la plataforma' },
        widget_active_sessions: { title: 'Sesiones Activas', description: 'Número de sesiones de usuario activas en este momento' },
        widget_packages_installed: { title: 'Paquetes Instalados', description: 'Instalaciones de paquetes activas en los proyectos' },
        widget_login_events: { title: 'Eventos de Inicio de Sesión', description: 'Eventos de autenticación registrados por el log de auditoría' },
        widget_config_changes: { title: 'Cambios de Configuración', description: 'Modificaciones de configuración del sistema' },
        widget_events_by_type: { title: 'Eventos de Auditoría por Acción', description: 'Distribución de eventos de auditoría por tipo de acción' },
        widget_events_by_user: { title: 'Eventos por Usuario', description: 'Distribución de actividad entre usuarios' },
        widget_recent_events: { title: 'Volumen de Eventos por Acción', description: 'Volumen de eventos agrupado por acción (inicio de sesión, cierre de sesión, configuración, …)' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: 'Rango de fechas' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: 'Métricas de usuarios',
      measures: {
        user_count: {
          label: 'Usuarios',
          description: 'Número de cuentas de usuario registradas, activas o no.',
        },
      },
    },
    sys_organization_metrics: {
      label: 'Métricas de organizaciones',
      measures: {
        org_count: {
          label: 'Organizaciones',
          description: 'Número de organizaciones registradas; cada una tiene sus propios miembros, datos y configuración.',
        },
      },
    },
    sys_session_metrics: {
      label: 'Métricas de sesiones',
      measures: {
        session_count: {
          label: 'Sesiones',
          description: 'Número de sesiones registradas, una por cada inicio de sesión desde un navegador o dispositivo.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'Métricas de instalaciones de paquetes',
      measures: {
        package_count: {
          label: 'Instalaciones',
          description: 'Número de instalaciones de paquetes registradas, una por cada paquete instalado.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: 'Métricas del registro de auditoría',
      dimensions: {
        action: {
          label: 'Acción',
          description: 'Tipo de acción que registra una entrada del registro de auditoría, como crear, actualizar, eliminar, iniciar sesión o cambiar la configuración.',
        },
        user_id: {
          label: 'Usuario',
          description: 'Usuario que realizó la acción auditada; las entradas que escribe la propia plataforma se agrupan en «Sistema».',
        },
      },
      measures: {
        event_count: {
          label: 'Eventos',
          description: 'Número de entradas del registro de auditoría; cada una registra una acción realizada en el sistema por un usuario o por la propia plataforma.',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: 'Conexión a la nube',
      description:
        'Conecta este runtime a un plano de control de ObjectStack para explorar los paquetes '
        + 'privados de tu organización e instalarlos aquí.',
    },
    connect_agent: {
      label: 'Conectar un asistente de IA',
      description: 'Consulta datos y resuelve tareas en este sistema desde Claude, Doubao y otros asistentes de IA.',
    },
    authorized_assistants: {
      label: 'Asistentes de IA autorizados',
      subtitle: 'Los asistentes de IA a los que has permitido actuar como tú. Si retiras uno, ya no podrá acceder a este sistema.',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: 'Usuario' },
    sys_organization_detail: { label: 'Organización' },
    workbench_home: { label: 'Inicio' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: 'Responsable de la tarea',
      description: 'Comparte cada tarea con su responsable, que puede leerla y editarla.',
    },
  },
};
