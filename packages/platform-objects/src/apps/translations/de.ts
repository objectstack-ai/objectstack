// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { deObjects } from './de.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * Deutsch (de) — Setup App Translations
 */
export const de: TranslationData = {
  objects: deObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('de'),
  apps: {
    workbench: {
      label: 'Arbeitsbereich',
      description: 'Ihre tägliche Arbeit: Aufgaben, Notizen und Genehmigungen',
      navigation: {
        nav_workbench_home: { label: 'Startseite' },
        nav_workbench_tasks: { label: 'Aufgaben' },
        nav_workbench_notes: { label: 'Notizen' },
        nav_workbench_approvals: { label: 'Genehmigungen' },
        nav_workbench_people: { label: 'Personen' },
      },
    },
    account: {
      label: 'Konto',
      description: 'Persönliche Sicherheits- und Identitätseinstellungen',
      navigation: {
        grp_account_inbox: { label: 'Posteingang' },
        grp_account_security: { label: 'Sicherheit' },
        grp_account_developer: { label: 'Entwickler' },
        grp_account_ai_assistant: { label: 'KI-Assistent' },
        grp_account_menu: { label: 'Kontomenü' },
        grp_account_menu_organization: { label: 'Organisation' },
        grp_account_menu_admin: { label: 'Verwaltung' },
        nav_account_menu_organizations: { label: 'Meine Organisationen' },
        nav_account_menu_create_organization: { label: 'Organisation erstellen' },
        nav_account_menu_settings: { label: 'Kontoeinstellungen' },
        nav_account_menu_setup: { label: 'Setup' },
        nav_account_profile: { label: 'Profil' },
        nav_account_preferences: { label: 'Einstellungen' },
        nav_account_notification_settings: { label: 'Benachrichtigungseinstellungen' },
        nav_account_memberships: { label: 'Meine Organisationen' },
        nav_account_linked: { label: 'Verknüpfte Konten' },
        nav_account_sessions: { label: 'Aktive Sitzungen' },
        nav_account_calendar_feeds: { label: 'Kalenderabonnements' },
        nav_account_api_keys: { label: 'API-Schlüssel' },
        nav_account_oauth_apps: { label: 'OAuth-Anwendungen' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'KI-Assistenten verbinden' },
        nav_authorized_assistants: { label: 'Autorisierte KI-Assistenten' },
        nav_account_approval_delegations: { label: 'Abwesenheit' },
      },
    },
    setup: {
      label: 'Setup',
      description: 'Plattformeinstellungen und Administration',
      navigation: {
        group_users_org: { label: 'Benutzer & Organisation', keywords: ['Personen und Organisation'] },
        group_access_sharing: { label: 'Zugriff & Freigabe', keywords: ['Zugriffssteuerung'] },
        group_apps_ai: { label: 'Apps & KI', keywords: ['Apps'] },
        group_routing_approvals: { label: 'Zuweisung & Genehmigungen', keywords: ['Genehmigungen'] },
        group_audit_data: { label: 'Audit & Daten', keywords: ['Diagnose'] },
        group_company: { label: 'Unternehmenseinstellungen', keywords: ['Konfiguration'] },
        group_currency_units: { label: 'Währungen & Einheiten' },
        group_notifications: { label: 'Benachrichtigungen' },
        group_login_security: { label: 'Anmeldung & Sicherheit' },
        group_integrations_dev: { label: 'Integrationen & Entwicklung', keywords: ['Integrationen', 'Erweitert'] },
        nav_marketplace_browse: { label: 'Marketplace durchsuchen' },
        nav_packages: { label: 'Installierte Apps', keywords: ['Pakete'] },
        nav_cloud_connection: { label: 'Cloud-Verbindung' },

        nav_system_overview: { label: 'Systemübersicht' },
        nav_connect_agent: { label: 'KI-Assistenten verbinden' },

        nav_users: { label: 'Benutzer' },
        nav_organization: { label: 'Organisation' },
        nav_business_units: { label: 'Geschäftseinheiten', keywords: ['Abteilung', 'Organisationsstruktur', 'Sparte'] },
        nav_teams: { label: 'Teams' },
        nav_organizations: { label: 'Organisationen' },
        nav_invitations: { label: 'Einladungen' },

        nav_sharing_rules: { label: 'Freigaberegeln' },
        nav_record_shares: { label: 'Freigabedetails', keywords: ['Datensatzfreigaben'] },
        nav_queues: { label: 'Arbeitswarteschlangen', keywords: ['Warteschlangen'] },
        nav_queue_members: { label: 'Warteschlangenmitglieder' },
        nav_assignment_rules: { label: 'Zuweisungsregeln' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'SSO-Anbieter' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123). The short form
        // of `sys_scim_connection_credential.pluralLabel`.
        nav_scim_credentials: { label: 'SCIM-Anmeldedaten' },
        nav_api_keys: { label: 'API-Schlüssel' },
        nav_access_overview: { label: 'Zugriffsübersicht' },
        nav_upgrade_notices: { label: 'Upgrade-Hinweise' },
        nav_access_positions: { label: 'Positionen', keywords: ['Positionsmitglieder'] },
        nav_access_permission_sets: { label: 'Berechtigungssätze', keywords: ['Vergabe von Berechtigungssätzen'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: 'Genehmigungsanfragen' },
        nav_approval_actions: { label: 'Genehmigungsverlauf' },
        // `Genehmigungsvertretungen` is sys_approval_delegation's object
        // plural label, the page the entry opens; the former name stays a
        // search word.
        nav_approval_delegations: { label: 'Genehmigungsvertretungen', keywords: ['Genehmigungsvertretungen (Abwesenheit)'] },

        // Each nav_settings_* entry reads as its hub card's title in
        // service-settings' de bundle (`setup-nav-hub-parity.test.ts`), so the
        // two delivery pages say Versand here, while the HTTP log below reads
        // as sys_http_delivery's de object label.
        nav_settings_localization: { label: 'Sprache und Region', keywords: ['Lokalisierung'] },
        nav_exchange_rates: { label: 'Wechselkurse' },
        nav_units_of_measure: { label: 'Maßeinheiten' },
        nav_standard_unit_settings: { label: 'Dezimalstellen der Standardeinheiten', keywords: ['Standardeinheiten-Einstellungen'] },
        nav_work_calendars: { label: 'Arbeitskalender' },
        nav_work_calendar_exceptions: { label: 'Feiertage und verschobene Arbeitstage', keywords: ['Kalenderausnahmen'] },
        nav_settings_company: { label: 'Unternehmensinformationen', keywords: ['Unternehmen'] },
        nav_settings_mail: { label: 'E-Mail-Kanal', keywords: ['E-Mail-Versand'] },
        nav_settings_sms: { label: 'SMS-Kanal', keywords: ['SMS-Versand'] },
        nav_settings_branding: { label: 'Branding' },
        nav_settings_auth: { label: 'Anmeldemethoden', keywords: ['Authentifizierung'] },
        nav_settings_access_policy: { label: 'Zugriffsrichtlinie' },
        nav_settings_calendar_feeds: { label: 'Kalenderabonnements' },
        nav_settings_storage: { label: 'Dateispeicher' },
        nav_settings_ai: { label: 'KI-Modelldienst', keywords: ['KI und Embedder'] },
        nav_settings_knowledge: { label: 'Wissen' },
        nav_knowledge_sync_states: { label: 'Wissenssynchronisierung' },
        nav_search_terms: { label: 'Suchbegriffe' },
        nav_settings_lifecycle: { label: 'Datenaufbewahrung', keywords: ['Datenlebenszyklus'] },
        nav_recycle_bin: { label: 'Papierkorb' },
        nav_job_runs: { label: 'Jobausführungen' },
        nav_settings_failing_jobs: { label: 'Fehlschlagende Jobs' },
        nav_public_forms: { label: 'Öffentliche Formulare' },
        nav_notification_preferences: { label: 'Benachrichtigungseinstellungen' },
        nav_notification_templates: { label: 'Benachrichtigungsvorlagen' },

        nav_sessions: { label: 'Sitzungen', keywords: ['Aktive Sitzungen'] },
        nav_audit_logs: { label: 'Audit-Protokoll' },
        nav_notifications: { label: 'Versandprotokoll', keywords: ['Benachrichtigungen'] },
        nav_notification_events: { label: 'Benachrichtigungsereignisse' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `Webhooks` is sys_webhook's own de object plural label, and this
        // bundle is where that choice is RECORDED rather than reached by falling
        // back (#5750).
        nav_webhooks: { label: 'Webhooks' },
        nav_http_deliveries: { label: 'HTTP-Zustellungen' },
        nav_datasources: { label: 'Datenquellen' },
        nav_connector_credentials: { label: 'Konnektor-Anmeldedaten' },
        nav_connector_connections: { label: 'Konnektor-Verbindungen' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'OAuth-Anwendungen' },
      },
    },
    studio: {
      label: 'App Studio',
      description: 'Metadaten-Werkbank für Entwickler, Analysten und Implementierer',
      navigation: {
        group_overview: { label: 'Übersicht' },
        nav_app_builder: { label: 'App-Builder' },
        nav_metadata_directory: { label: 'Alle Metadatentypen' },
        group_data_model: { label: 'Datenmodell' },
        nav_objects: { label: 'Objekte' },
        group_ux: { label: 'Benutzererlebnis' },
        nav_apps: { label: 'Apps' },
        nav_views: { label: 'Ansichten' },
        nav_pages: { label: 'Seiten' },
        nav_dashboards: { label: 'Dashboards' },
        nav_reports: { label: 'Berichte' },
        nav_datasets: { label: 'Datasets' },
        group_logic: { label: 'Logik' },
        nav_actions: { label: 'Aktionen' },
        nav_hooks: { label: 'Hooks' },
        group_automation: { label: 'Automatisierung' },
        nav_flows: { label: 'Flows' },
        group_ai: { label: 'KI' },
        nav_agents: { label: 'Agenten' },
        nav_tools: { label: 'Werkzeuge' },
        nav_skills: { label: 'Fähigkeiten' },
        group_developer: { label: 'Entwickler' },
        nav_api_console: { label: 'API-Konsole' },
        nav_flow_runs: { label: 'Flow-Ausführungen' },
        nav_integrations: { label: 'Integrationen und APIs' },
        group_integration: { label: 'Integration' },
        nav_email_templates: { label: 'E-Mail-Vorlagen' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'Arbeitsbereich' },
    'com.objectstack.platform-objects.work': { name: 'Aufgaben und Notizen' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: 'Organisationsanpassungen' },
  },

  books: {
    setup_manual: { label: 'Setup-Handbuch', groups: { all: { label: 'Dokumentation' } } },
    studio_manual: { label: 'App-Studio-Handbuch', groups: { all: { label: 'Dokumentation' } } },
  },

  dashboards: {
    system_overview: {
      label: 'Systemübersicht',
      description: 'Zustand der Plattform, Sicherheitsaktivität und aktuelle Audit-Ereignisse',
      widgets: {
        widget_total_users: { title: 'Benutzer gesamt', description: 'Gesamtzahl der im System registrierten Benutzer' },
        widget_organizations: { title: 'Organisationen', description: 'Gesamtzahl der Organisationen auf der Plattform' },
        widget_active_sessions: { title: 'Aktive Sitzungen', description: 'Anzahl der derzeit aktiven Benutzersitzungen' },
        widget_packages_installed: { title: 'Installierte Pakete', description: 'Aktive Paketinstallationen über alle Projekte' },
        widget_login_events: { title: 'Anmeldeereignisse', description: 'Vom Audit-Protokoll erfasste Authentifizierungsereignisse' },
        widget_config_changes: { title: 'Konfigurationsänderungen', description: 'Änderungen an der Systemkonfiguration' },
        widget_events_by_type: { title: 'Audit-Ereignisse nach Aktion', description: 'Verteilung der Audit-Ereignisse nach Aktionstyp' },
        widget_events_by_user: { title: 'Ereignisse nach Benutzer', description: 'Verteilung der Aktivität auf die Benutzer' },
        widget_recent_events: { title: 'Ereignisvolumen nach Aktion', description: 'Ereignisvolumen nach Aktion gruppiert (Anmeldung, Abmeldung, Konfiguration, …)' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: 'Zeitraum' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: 'Benutzerkennzahlen',
      measures: {
        user_count: {
          label: 'Benutzer',
          description: 'Anzahl der erfassten Benutzerkonten, ob aktiv oder nicht.',
        },
      },
    },
    sys_organization_metrics: {
      label: 'Organisationskennzahlen',
      measures: {
        org_count: {
          label: 'Organisationen',
          description: 'Anzahl der erfassten Organisationen; jede hat ihre eigenen Mitglieder, Daten und Einstellungen.',
        },
      },
    },
    sys_session_metrics: {
      label: 'Sitzungskennzahlen',
      measures: {
        session_count: {
          label: 'Sitzungen',
          description: 'Anzahl der erfassten Anmeldesitzungen, eine pro Anmeldung über einen Browser oder ein Gerät.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'Paketinstallationskennzahlen',
      measures: {
        package_count: {
          label: 'Installationen',
          description: 'Anzahl der erfassten Paketinstallationen, eine pro installiertem Paket.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: 'Audit-Protokoll-Kennzahlen',
      dimensions: {
        action: {
          label: 'Aktion',
          description: 'Art der Aktion, die ein Audit-Log-Eintrag festhält, etwa Erstellen, Aktualisieren, Löschen, Anmelden oder eine Konfigurationsänderung.',
        },
        user_id: {
          label: 'Benutzer',
          description: 'Benutzer, der die protokollierte Aktion ausgeführt hat; Einträge, die die Plattform selbst schreibt, werden unter „System“ zusammengefasst.',
        },
      },
      measures: {
        event_count: {
          label: 'Ereignisse',
          description: 'Anzahl der Audit-Log-Einträge; jeder hält eine Aktion im System fest, ausgeführt von einem Benutzer oder von der Plattform selbst.',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: 'Cloud-Verbindung',
      description: 'Verbinden Sie diese Laufzeit mit einer ObjectStack-Steuerungsebene, um die privaten Pakete Ihrer Organisation zu durchsuchen und hier zu installieren.',
    },
    connect_agent: {
      label: 'KI-Assistenten verbinden',
      description: 'Daten nachschlagen und Aufgaben erledigen: direkt aus Claude, Doubao und anderen KI-Assistenten.',
    },
    authorized_assistants: {
      label: 'Autorisierte KI-Assistenten',
      subtitle: 'Die KI-Assistenten, denen Sie erlaubt haben, als Sie zu handeln. Widerrufen Sie einen, kann er dieses System nicht mehr erreichen.',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: 'Benutzer' },
    sys_organization_detail: { label: 'Organisation' },
    workbench_home: { label: 'Startseite' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: 'Zuständige Person der Aufgabe',
      description: 'Gibt jede Aufgabe für die zuständige Person frei, die sie lesen und bearbeiten kann.',
    },
  },
};
