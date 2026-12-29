// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { PLATFORM_ENV_OLDER_NAMES, platformEnvNameReason } from '@objectstack/spec/shared';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { runAuthoringRules } from './authoring-rules.js';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import {
  CONNECTOR_CREDENTIAL_PLATFORM_NAME,
  FLOW_SECRET_PLATFORM_NAME,
  connectorPlatformCredentialNameSites,
  flowPlatformSecretNameSites,
  validateConnectorCredentialNames,
  validateFlowSecretNames,
} from './validate-connector-credential-names.js';
import { CONNECTOR_CREDENTIAL_NAMES_USER_TEXT } from './validate-connector-credential-names.user-text.js';

const connector = (auth: unknown) => ({
  name: 'billing', label: 'Billing', type: 'api', provider: 'rest', providerConfig: { baseUrl: 'https://api.example.com' }, auth,
});
const judge = (auth: unknown) => validateConnectorCredentialNames({ connectors: [connector(auth)] });
const hook = (config: unknown) => ({
  name: 'heartbeat', label: 'Heartbeat', type: 'api',
  nodes: [{ id: 'end', type: 'end', label: 'End' }, { id: 'start', type: 'start', label: 'Start', config }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
});
const judgeHook = (config: unknown) => validateFlowSecretNames({ flows: [hook(config)] });

describe('a credential reference names a credential of the app, never a setting of the platform', () => {
  it.each(['OS_BILLING', 'os_billing', 'OBJECTSTACK_BILLING', 'AUTH_SECRET', 'DATABASE_URL'])('refuses %s, in the runtime\'s own words', (name) => {
    const [finding, ...rest] = judge({ type: 'bearer', credentialRef: name });
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      severity: 'error', rule: CONNECTOR_CREDENTIAL_PLATFORM_NAME, where: "connector 'billing'",
      path: 'connectors[0].auth.credentialRef', message: `${platformEnvNameReason(name)}.`,
    });
  });

  it('judges the vendor public key\'s reference too', () => {
    expect(judge({ type: 'signed', scheme: 'alipay-v3', credentialRef: 'ALIPAY_KEY', vendorPublicKeyRef: 'OS_ALIPAY' }).map((f) => f.path))
      .toEqual(['connectors[0].auth.vendorPublicKeyRef']);
  });

  it.each(['BILLING_API_TOKEN', 'GITHUB_CLIENT_SECRET', 'POS_TOKEN', 'OSS_KEY'])('CONTROL: takes %s', (name) => {
    expect(judge({ type: 'bearer', credentialRef: name })).toEqual([]);
  });

  it('is total over malformed connectors', () => {
    for (const item of [null, 'x', {}, { auth: null }, { auth: { credentialRef: 7 } }]) {
      expect(connectorPlatformCredentialNameSites(item)).toEqual([]);
      expect(validateConnectorCredentialNames({ connectors: [item] })).toEqual([]);
    }
  });

  it.each([...PLATFORM_ENV_OLDER_NAMES, 'OBJECTSTACK_HOOK', 'auth_secret'])('refuses %s as an api flow\'s secret, in the same words', (name) => {
    expect(judgeHook({ hookId: 'h1', secretRef: name })).toMatchObject([{
      severity: 'error', rule: FLOW_SECRET_PLATFORM_NAME, where: "flow 'heartbeat'",
      path: 'flows[0].nodes[1].config.secretRef', message: `${platformEnvNameReason(name)}.`,
    }]);
  });

  it('CONTROL: takes a name of the app as an api flow\'s secret, and leaves an `OS_` name to the key\'s schema', () => {
    expect(judgeHook({ hookId: 'h1', secretRef: 'SRM_HEARTBEAT_SECRET' })).toEqual([]);
    expect(judgeHook({ hookId: 'h1', secretRef: 'OS_HOOK' })).toEqual([]);
    for (const flow of [null, {}, { nodes: [null, { type: 'start' }, { type: 'http', config: { secretRef: 'AUTH_SECRET' } }] }]) {
      expect(flowPlatformSecretNameSites(flow)).toEqual([]);
    }
  });

  it.each(['validate', 'build', 'lint'] as const)('runs under os %s', (command) => {
    const normalized = {
      connectors: [connector({ type: 'bearer', credentialRef: 'OS_BILLING' })], flows: [hook({ hookId: 'h1', secretRef: 'AUTH_SECRET' })],
    };
    const rules = runAuthoringRules(command, { normalized }).map((f) => f.rule);
    for (const rule of [CONNECTOR_CREDENTIAL_PLATFORM_NAME, FLOW_SECRET_PLATFORM_NAME]) expect(rules.filter((r) => r === rule)).toHaveLength(1);
  });

  it.each([
    [CONNECTOR_CREDENTIAL_PLATFORM_NAME, judge({ type: 'bearer', credentialRef: 'OS_BILLING' })[0]!, ['billing', 'OS_BILLING', 'BILLING_API_TOKEN']],
    [FLOW_SECRET_PLATFORM_NAME, judgeHook({ hookId: 'h1', secretRef: 'AUTH_SECRET' })[0]!, ['heartbeat', 'AUTH_SECRET', 'SRM_HEARTBEAT_SECRET']],
  ])('%s has a sentence in every platform locale, naming the item and the name', (rule, finding, shownInAll) => {
    const entry = CONNECTOR_CREDENTIAL_NAMES_USER_TEXT[rule]!;
    expect(Object.keys(entry).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    expect(FINDING_USER_TEXT_CATALOG[rule]).toBe(entry);
    const english = findingUserMessage(finding, ['en']);
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const text = findingUserMessage(finding, [tag]);
      for (const shown of shownInAll) expect(text, tag).toContain(shown);
      expect(text, tag).not.toMatch(/undefined|\$\{/);
      if (tag !== 'en') expect(text, tag).not.toBe(english);
    }
  });
});
