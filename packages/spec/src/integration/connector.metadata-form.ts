// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Form Layout for Connector Metadata Type
 *
 * Lays out the AUTHORED entry (`DeclarativeConnectorEntrySchema`). No row holds
 * a secret: `authentication`, the runtime shape that carries secrets inline, is
 * refused on an authored entry and is left out, and `auth` names each secret by
 * its reference.
 *
 * What an entry may hold turns on `provider`: `providerConfig` and `auth` are
 * refused without one, and `actions` with one, so each row is shown on the side
 * that takes it.
 *
 * `auth` is a union on `type`, then on `grant` or `scheme`. The form lists every
 * member's key and shows each for the choice that takes it. `type` and `scheme`
 * declare no `options`: `api-key`, `app-credential` and the signing schemes are
 * no system identifiers, so the control takes its members from the schema and
 * the help says what they mean.
 */
export const connectorForm = defineMetadataForm({
  schemaId: 'connector',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'What the connector is called, and whether it is in use.',
      columns: 2,
      fields: [
        { field: 'label', type: 'text', required: true, colSpan: 1, helpText: 'The name people see, for example Billing API.' },
        { field: 'name', type: 'text', required: true, immutable: true, colSpan: 1, helpText: 'Unique identifier in snake_case. Flows call the connector by it, and it cannot be changed after the connector is created.' },
        { field: 'type', label: 'Kind of system', type: 'select', required: true, colSpan: 1, helpText: 'What the connector connects to.', options: [
          { label: 'Business application', value: 'saas' },
          { label: 'Database', value: 'database' },
          { label: 'File storage', value: 'file_storage' },
          { label: 'Message queue', value: 'message_queue' },
          { label: 'Web service (API)', value: 'api' },
          { label: 'Other', value: 'custom' },
        ] },
        { field: 'icon', colSpan: 1, helpText: 'Shown beside the name.' },
        { field: 'description', type: 'textarea', colSpan: 2, helpText: 'What the connector is for.' },
        { field: 'enabled', type: 'boolean', colSpan: 1, helpText: 'Turn off to keep the connector without using it.' },
      ],
    },
    {
      name: 'connection',
      label: 'Connection',
      description: 'How the connector reaches the other system and signs in to it.',
      fields: [
        { field: 'provider', type: 'text', helpText: 'What makes the calls: rest, openapi or mcp, or a provider a plugin adds. Blank: the entry only describes a system and cannot be called.' },
        { field: 'providerConfig', label: 'Provider settings', widget: 'json', visibleWhen: 'data.provider != null', helpText: 'Settings for the provider, as JSON. For rest, the base address: {"baseUrl": "https://api.example.com"}. For openapi, add "spec" with the address of the API description. For mcp, "transport". Never put a password or key here.' },
        {
          field: 'auth',
          label: 'Sign-in',
          type: 'composite',
          visibleWhen: 'data.provider != null',
          helpText: 'How the connector signs in. When the system asks for no sign-in, choose none or leave all of it blank.',
          fields: [
            { field: 'type', label: 'Method', required: true, helpText: 'none: no sign-in. bearer: a token. api-key: a key in a header or in the address. basic: a user name and password. oauth2: OAuth 2.0. app-credential: a Feishu, DingTalk or WeCom app. signed: each request is signed with a key.' },
            { field: 'grant', label: 'OAuth flow', type: 'select', required: true, visibleWhen: "data.type == 'oauth2'", helpText: 'Whether an administrator signs in once, or the connector signs in as itself.', options: [
              { label: 'An administrator signs in', value: 'authorization_code' },
              { label: 'The connector signs in as itself', value: 'client_credentials' },
            ] },
            { field: 'vendor', type: 'select', required: true, visibleWhen: "data.type == 'app-credential'", helpText: 'The platform the app belongs to.', options: [
              { label: 'Feishu app', value: 'feishu' },
              { label: 'DingTalk app', value: 'dingtalk' },
              { label: 'WeCom app', value: 'wecom' },
            ] },
            { field: 'scheme', label: 'Signing scheme', required: true, visibleWhen: "data.type == 'signed'", helpText: 'aliyun-acs3-hmac-sha256: Alibaba Cloud. tencentcloud-tc3-hmac-sha256: Tencent Cloud. alipay-v3: Alipay.' },
            { field: 'username', label: 'User name', type: 'text', required: true, visibleWhen: "data.type == 'basic'", helpText: 'The user name to sign in with.' },
            { field: 'appId', label: 'App ID', type: 'text', required: true, visibleWhen: "data.type == 'app-credential'", helpText: 'Feishu: the App ID. DingTalk: the AppKey. WeCom: the corp ID.' },
            { field: 'keyId', label: 'Key ID', type: 'text', required: true, visibleWhen: "data.type == 'signed'", helpText: 'Alibaba Cloud: the AccessKey ID. Tencent Cloud: the SecretId. Alipay: the app ID.' },
            { field: 'clientSource', label: 'Client comes from', type: 'select', visibleWhen: "data.type == 'oauth2' && data.grant == 'authorization_code'", helpText: 'Set this when the administrator of each deployment registers their own OAuth client and enters it on the connection. Client ID and Secret name are then not asked for here.', options: [
              { label: 'The administrator who connects it', value: 'installer' },
            ] },
            { field: 'clientId', label: 'Client ID', type: 'text', visibleWhen: "data.type == 'oauth2' && data.clientSource != 'installer'", helpText: 'ID of the OAuth client registered with the other system.' },
            { field: 'credentialRef', label: 'Secret name', type: 'text', visibleWhen: "data.type != null && data.type != 'none' && data.clientSource != 'installer'", helpText: 'The name the token, key or password is stored under, never the secret itself. Set its value in Setup, under Connector Credentials, or as a server environment variable of that name that the operator lists.' },
            { field: 'vendorPublicKeyRef', label: 'Alipay public key name', type: 'text', required: true, visibleWhen: "data.type == 'signed' && data.scheme == 'alipay-v3'", helpText: 'The name the Alipay public key is stored under. It is used to check Alipay\'s answers.' },
            { field: 'headerName', label: 'Header', type: 'text', visibleWhen: "data.type == 'api-key'", helpText: 'HTTP header that carries the key. Blank: X-API-Key.' },
            { field: 'paramName', label: 'Address parameter', type: 'text', visibleWhen: "data.type == 'api-key'", helpText: 'Fill this in when the system takes the key as a query parameter instead of a header.' },
            { field: 'authorizationUrl', label: 'Authorization address', type: 'text', visibleWhen: "data.type == 'oauth2' && data.grant == 'authorization_code'", helpText: 'Page where the administrator signs in. Leave it blank only for mcp over HTTP, which finds it.' },
            { field: 'tokenUrl', label: 'Token address', type: 'text', visibleWhen: "data.type == 'oauth2'", helpText: 'Address that issues tokens. Leave it blank only for mcp over HTTP, which finds it.' },
            { field: 'scopes', type: 'tags', visibleWhen: "data.type == 'oauth2'", helpText: 'The permissions to ask for, as the other system names them.' },
            { field: 'resource', type: 'text', visibleWhen: "data.type == 'oauth2'", helpText: 'Address of the API the token is for. Fill it in only when the other system asks for a resource or audience.' },
          ],
        },
      ],
    },
    {
      name: 'actions',
      label: 'Actions',
      description: 'What a flow can ask the connector to do.',
      collapsible: true,
      collapsed: true,
      fields: [
        {
          field: 'actions',
          type: 'repeater',
          visibleWhen: 'data.provider == null',
          helpText: 'One entry per action. With a provider, the actions come from the provider and are not listed here.',
          fields: [
            { field: 'label', type: 'text', required: true, helpText: 'The name people see.' },
            { field: 'key', type: 'text', required: true, helpText: 'Identifier of the action, unique in this connector.' },
            { field: 'description', type: 'textarea', helpText: 'What the action does.' },
            { field: 'effect', type: 'select', helpText: 'Whether the action changes anything in the other system. Blank: not known.', options: [
              { label: 'Only reads', value: 'read' },
              { label: 'Makes changes', value: 'write' },
            ] },
            { field: 'inputSchema', label: 'Input', widget: 'json', helpText: 'What the action takes, as a JSON Schema.' },
            { field: 'outputSchema', label: 'Output', widget: 'json', helpText: 'What the action returns, as a JSON Schema.' },
          ],
        },
      ],
    },
    {
      name: 'limits',
      label: 'Time limit and retries',
      description: 'How long to wait for the other system, and when to try again.',
      collapsible: true,
      collapsed: true,
      fields: [
        { field: 'requestTimeoutMs', label: 'Time limit (ms)', type: 'number', helpText: 'How long to wait for an answer, in milliseconds, from 1000 to 300000.' },
        {
          field: 'retryConfig',
          label: 'Retries',
          type: 'composite',
          helpText: 'When to try a failed request again.',
          fields: [
            { field: 'strategy', type: 'select', helpText: 'How the wait changes from one attempt to the next. Fixed: every wait is the first wait.', options: [
              { label: 'Longer each time, multiplied', value: 'exponential_backoff' },
              { label: 'Longer each time, by the same step', value: 'linear_backoff' },
              { label: 'Fixed', value: 'fixed_delay' },
              { label: 'Do not retry', value: 'no_retry' },
            ] },
            { field: 'maxAttempts', label: 'Attempts', type: 'number', helpText: 'How many times to send the request in all, counting the first, up to 10.' },
            { field: 'initialDelayMs', label: 'First wait (ms)', type: 'number', helpText: 'How long to wait before the first retry, in milliseconds.' },
            { field: 'maxDelayMs', label: 'Longest wait (ms)', type: 'number', helpText: 'No wait between two attempts is longer than this, in milliseconds.' },
            { field: 'backoffMultiplier', label: 'Wait multiplier', type: 'number', helpText: 'Each later wait is the one before it times this number. Used by the multiplied strategy only.' },
            { field: 'retryableStatusCodes', label: 'Status codes to retry', type: 'tags', helpText: 'HTTP status codes that count as worth another try. Blank: 408, 429, 500, 502, 503 and 504, or 429 and everything from 500 up when nothing under Retries is set.' },
            { field: 'retryOnNetworkError', label: 'Retry network errors', type: 'boolean', helpText: 'Also try again when the other system cannot be reached.' },
            { field: 'jitter', label: 'Vary the wait', type: 'boolean', helpText: 'Add a little random time to each wait, so that many requests do not retry at the same moment.' },
          ],
        },
      ],
    },
    {
      name: 'notes',
      label: 'Notes',
      collapsible: true,
      collapsed: true,
      fields: [
        { field: 'metadata', label: 'Extra information', widget: 'json', helpText: 'Notes of your own, as JSON. They do not change how the connector works.' },
      ],
    },
  ],
});
