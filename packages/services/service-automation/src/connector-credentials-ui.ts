// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Integrations → "Connector Credentials" — the navigation entry of the
 * connector credential door, carried by the automation service that owns the
 * door (ruling A on #27230; cloud ADR-0009 shape, as `packages/cloud-connection`
 * restates it: the nav entry lives and dies with the capability — no automation
 * service, no entry).
 *
 * The page body is the console's `automation:connector-credentials` component
 * (`@object-ui/app-shell`), named by registry key like every other
 * framework-contributed Setup page. It reads `GET /api/v1/automation/connectors/credential-refs`
 * and writes through `PUT` / `DELETE …/credential-refs/:ref`; ⛔ no value ever
 * reaches it, since none of the three routes answers one.
 *
 * Registered by {@link AutomationServicePlugin} at `kernel:ready`. The entry
 * declares the door's own capability, `manage_metadata`, which every one of its
 * three routes asks before anything else: the rule the page's routes enforce
 * is stated by the plugin that enforces it, not borrowed from the group.
 *
 * ADR-0143 D5 — the same contribution carries Setup → Integrations →
 * "Connector Connections": the console's `automation:connector-connections`
 * page, which reads and drives the connector connection door
 * (`/api/v1/automation/connectors/:name/connection`). That door asks the
 * organization-scoped `manage_connector_connections` and nothing else, so the
 * entry asks it too: an organization administrator holds it and not
 * `manage_metadata`, and must see the page that connects their organization's
 * vendors.
 */

/** The console component the entry opens. */
export const CONNECTOR_CREDENTIALS_COMPONENT_REF = 'automation:connector-credentials';

/** The capability the credential door asks on all three routes. */
export const CONNECTOR_CREDENTIALS_NAV_CAPABILITY = 'manage_metadata';

/** The console component the connections entry opens (ADR-0143 D5). */
export const CONNECTOR_CONNECTIONS_COMPONENT_REF = 'automation:connector-connections';

/** The organization-scoped capability the connector connection door asks on every route. */
export const CONNECTOR_CONNECTIONS_NAV_CAPABILITY = 'manage_connector_connections';

/**
 * `priority` orders contributions within a group, lowest first. The group's
 * other contributors, read where they are declared: Datasources
 * (`@objectstack/service-datasource`) at 105, Cloud Connection
 * (`@objectstack/cloud-connection`) at 110, Webhooks / HTTP Deliveries
 * (`@objectstack/plugin-webhooks`) at 115 — so 120 sorts this entry after the
 * connection surfaces it serves.
 *
 * `group` names Setup's Integrations & Developer group by its live id. The
 * retired `group_integrations` still lands there through that group's
 * `renamedFrom`, but draws a `nav_contribution_group_renamed` warning on every
 * boot — the diagnostic meant for an app's stale group id, not the platform's.
 */
export const CONNECTOR_CREDENTIALS_UI_BUNDLE = {
    id: 'com.objectstack.service-automation.connector-credentials-ui',
    namespace: 'sys',
    version: '0.1.0',
    type: 'plugin',
    scope: 'system',
    name: 'Connector Credentials UI',
    description: 'Setup navigation for the connector credentials the installed apps declare (set, replace or clear each one) and for the OAuth connections an organization administrator connects.',
    navigationContributions: [
        {
            app: 'setup',
            group: 'group_integrations_dev',
            priority: 120,
            items: [
                {
                    id: 'nav_connector_credentials',
                    type: 'component',
                    label: 'Connector Credentials',
                    componentRef: CONNECTOR_CREDENTIALS_COMPONENT_REF,
                    icon: 'key-round',
                    requiredPermissions: [CONNECTOR_CREDENTIALS_NAV_CAPABILITY],
                },
                {
                    id: 'nav_connector_connections',
                    type: 'component',
                    label: 'Connector Connections',
                    componentRef: CONNECTOR_CONNECTIONS_COMPONENT_REF,
                    icon: 'plug',
                    requiredPermissions: [CONNECTOR_CONNECTIONS_NAV_CAPABILITY],
                },
            ],
        },
    ],
};
