// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_connector_connection — the connection record of a grant-bearing
 * declarative connector instance (ADR-0143 D3, Q2 = B).
 *
 * An `oauth2` instance with `grant: 'authorization_code'` is authorized once
 * by an administrator (D5). What that grant produces and cannot be obtained
 * again unattended is kept here, and nothing else:
 *
 *   - the refresh token (`refresh_token`, `Field.secret()`), replaced
 *     atomically when the authorization server rotates it (D2.1, D4);
 *   - the grant's status, scopes and expiry, for the Console and for the
 *     `degraded` reason D4 names ("not connected", "reconnect required");
 *   - the client the connection authorizes with when the instance does not
 *     declare one: a client the MCP authorization flow discovered or
 *     registered, or the client the administrator entered on an instance
 *     declaring `clientSource: 'installer'` (D2.1, 2026-11-02 amendment), in
 *     `registered_client` (`Field.secret()`), with the installer's client id
 *     repeated in plain `client_id` so a read can show which client is set
 *     without decrypting anything.
 *
 * ⛔ Not here: the access token. It lives in the automation plugin's
 * in-process cache only (D3, last bullet), as does every `client_credentials`
 * token, which the instance's client secret re-derives at any time — so a
 * `client_credentials` instance has no row. The client secret itself stays a
 * `credentialRef`, resolved through the #27237 chain (D3, first bullet).
 *
 * One row per `(organization, connector instance)` (Q1 = A: a connection is
 * shared by its organization, and every run of that organization dispatches
 * with it). The organization column is explicit so the row is bound to the
 * organization that connected it, not to whatever context reads it. A
 * connector instance is identified by `(package, name)` (ADR-0150 D4), so the
 * declared unique key is (`organization_id`, `connector_package`,
 * `connector_name`) (#31699, ruled "unique by package and name"): one
 * organization may connect two packages' instances of one name. A connection
 * naming no package (an instance the environment authored or a plugin
 * registers in code) is held to one per organization and name by the runtime
 * partial index `uniq_sys_connector_connection_packageless`, which the
 * declared surface cannot spell (metadata-protocol's
 * `connector-connection-packageless-index.ts`; driver-mongodb's runtime-owned
 * uniques).
 *
 * ⛔ Not a sign-in account (D6). Nothing here is a better-auth `account` row,
 * and no sign-in path reads it: an integration grant never lets anyone sign in,
 * and no sign-in revokes or replaces it.
 *
 * Writers and readers: the automation plugin alone (`connector-connections.ts`),
 * under a system context — the connect / callback / revoke door and the
 * per-dispatch refresh. The generic data door is closed, as on
 * `sys_connector_credential`.
 *
 * @namespace sys
 */
export const SysConnectorConnection = ObjectSchema.create({
  name: 'sys_connector_connection',
  label: 'Connector Connection',
  pluralLabel: 'Connector Connections',
  icon: 'plug',
  isSystem: true,
  managedBy: 'engine-owned',
  // ADR-0066 secure-by-default: a token store is not covered by the wildcard
  // grant. Everything reads and writes it through the automation plugin under
  // a system context.
  access: { default: 'private' },
  description:
    "Connection record of a grant-bearing connector instance (ADR-0143 D3): one row per organization and instance, holding the encrypted refresh token and the grant's status, scopes and expiry. Never an access token, never a sign-in account.",
  displayNameField: 'connector_name',
  nameField: 'connector_name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['connector_name', 'status', 'expires_at', 'connected_at'],

  fields: {
    organization_id: Field.text({
      label: 'Organization',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The organization that connected this instance; every run of that organization dispatches with this connection (ADR-0143 Q1).',
    }),

    connector_name: Field.text({
      label: 'Connector Instance',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The declarative connector instance this connection authorizes, exactly as declared.',
    }),

    // [ADR-0150 D8 row R11] The package that holds the connector instance
    // `connector_name` names, beside the name (ADR-0126 §4). Backfilled at
    // boot from the instance's one package holder
    // (`stored-reference-package-backfill.ts`); empty for an instance the
    // environment authored or a plugin registers in code, and for a name no
    // single package holds. A key part of the unique key below (#31699).
    // Width: the package-id class.
    connector_package: Field.text({
      label: 'Connector Package',
      required: false,
      readonly: true,
      maxLength: 255,
      description: 'The app the connector instance comes from. Filled in by the platform; empty for instances created here.',
    }),

    grant: Field.select(['authorization_code'], {
      label: 'Grant',
      required: true,
      readonly: true,
      description:
        'The OAuth2 grant that produced this connection. Only the authorization code grant keeps a row: a ' +
        'token of the client credentials grant can be fetched again with the client secret at any time.',
    }),

    refresh_token: Field.secret({
      label: 'Refresh Token',
      description:
        'The refresh token the authorization server issued, encrypted at rest and masked on every read; replaced atomically when the server rotates it. Absent when the server issues none.',
    }),

    registered_client: Field.secret({
      label: 'Registered Client',
      description:
        'The OAuth client this connection uses when the instance declares none of its own: either found or registered during MCP authorization, or entered by an administrator, with its ID, its secret and the addresses it needs. Stored encrypted and masked on every read. Empty when the instance declares its own addresses and client.',
    }),

    client_id: Field.text({
      label: 'Client ID',
      readonly: true,
      maxLength: 512,
      description:
        'The ID of the OAuth client an administrator entered for this connection; only for instances whose client the administrator provides. It is not a secret and shows which client is set. The client itself and its secret are kept in “Registered Client”. Empty for other instances.',
    }),

    client_has_secret: Field.boolean({
      label: 'Client Secret Set',
      readonly: true,
      defaultValue: false,
      description:
        'Whether the client the administrator entered has a secret. The secret is kept encrypted in “Registered Client” and is not shown here. No for a public client, and for instances whose client was not entered by an administrator.',
    }),

    status: Field.select(['connected', 'reconnect_required'], {
      label: 'Status',
      required: true,
      defaultValue: 'connected',
      description:
        '“connected” while the grant works; “reconnect required” once it no longer does: the authorization server refused to renew it, there is no refresh token or client to renew it with, or the other system refused the token while the list of MCP tools was read. “Status Reason” says which. Only connecting again returns it to “connected”.',
    }),

    status_reason: Field.textarea({
      label: 'Status Reason',
      readonly: true,
      description: 'Why the grant stopped working, in the platform\'s words. Never a token, and never the authorization server\'s own text.',
    }),

    scopes: Field.textarea({
      label: 'Scopes',
      readonly: true,
      description: 'The scopes the authorization server granted, space-separated, as it answered them.',
    }),

    expires_at: Field.datetime({
      label: 'Access Expires At',
      readonly: true,
      description: 'When the access token last obtained for this connection expires. The token itself is never stored.',
    }),

    revision: Field.number({
      label: 'Revision',
      required: true,
      readonly: true,
      defaultValue: 1,
      description: 'Raised on every write of the refresh token: a refresh writes the rotated token only over the revision it read, so a rotated token is never overwritten by a stale one.',
    }),

    connected_at: Field.datetime({
      label: 'Connected At',
      readonly: true,
      description: 'When an administrator last connected or reconnected this instance for the organization.',
    }),

    connected_by: Field.text({
      label: 'Connected By',
      readonly: true,
      maxLength: 255,
      description: 'The user id that last connected or reconnected it.',
    }),
  },

  indexes: [
    // One connection per instance in an organization — the connect door's
    // upsert key (ADR-0143 Q1 = A). [ADR-0150 D4 and D8 row R11, #31699] An
    // instance is (package, name), so the key carries the package column, and
    // one organization may connect both packages' instances of one name.
    // `unique: 'global'` materializes exactly the listed columns, the
    // organization column among them, and it is the spelling the drivers'
    // widening arms retire the old `(organization_id, connector_name)` key
    // under, create-before-drop, once the package-less guard stands beside it
    // (`uniq_sys_connector_connection_packageless`, metadata-protocol's
    // `connector-connection-packageless-index.ts`): `connector_package` is
    // NULL-distinct, so that guard holds connections naming no package to one
    // per organization and instance. Spelled `'organization'`, the old key
    // would read as an orphan whose drop is destructive (measured).
    { fields: ['organization_id', 'connector_package', 'connector_name'], unique: 'global' },
  ],

  enable: {
    // Engine-owned and write-only: no generic data door at all. The refresh
    // token is masked on every engine read regardless.
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: false,
    apiMethods: [],
  },
});
