// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { platformEnvNameReason } from '@objectstack/spec/shared';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { runAuthoringRules } from './authoring-rules.js';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import {
  CONNECTOR_CREDENTIAL_PLATFORM_NAME,
  connectorPlatformCredentialNameSites,
  validateConnectorCredentialNames,
} from './validate-connector-credential-names.js';
import { CONNECTOR_CREDENTIAL_NAMES_USER_TEXT } from './validate-connector-credential-names.user-text.js';

const connector = (auth: unknown) => ({
  name: 'billing', label: 'Billing', type: 'api', provider: 'rest', providerConfig: { baseUrl: 'https://api.example.com' }, auth,
});
const judge = (auth: unknown) => validateConnectorCredentialNames({ connectors: [connector(auth)] });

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

  it.each(['validate', 'build', 'lint'] as const)('runs under os %s', (command) => {
    const normalized = { connectors: [connector({ type: 'bearer', credentialRef: 'OS_BILLING' })] };
    expect(runAuthoringRules(command, { normalized }).filter((f) => f.rule === CONNECTOR_CREDENTIAL_PLATFORM_NAME)).toHaveLength(1);
  });

  it('has a sentence in every platform locale, naming the connector and the name', () => {
    const entry = CONNECTOR_CREDENTIAL_NAMES_USER_TEXT[CONNECTOR_CREDENTIAL_PLATFORM_NAME]!;
    expect(Object.keys(entry).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    expect(FINDING_USER_TEXT_CATALOG[CONNECTOR_CREDENTIAL_PLATFORM_NAME]).toBe(entry);
    const finding = judge({ type: 'bearer', credentialRef: 'OS_BILLING' })[0]!;
    const english = findingUserMessage(finding, ['en']);
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const text = findingUserMessage(finding, [tag]);
      for (const shown of ['billing', 'OS_BILLING', 'BILLING_API_TOKEN']) expect(text, tag).toContain(shown);
      expect(text, tag).not.toMatch(/undefined|\$\{/);
      if (tag !== 'en') expect(text, tag).not.toBe(english);
    }
  });
});
