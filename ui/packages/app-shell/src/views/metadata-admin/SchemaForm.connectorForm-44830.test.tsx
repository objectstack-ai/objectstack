// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44830 — the declared connector form, drawn over the served
 * connector schema.
 *
 * What an entry may hold turns on `provider`, and `auth` is a union on `type`,
 * then on `grant` or `scheme`. A form that offered every row would let an
 * author fill in keys the save door refuses. Pins:
 *  - without a provider the entry lists actions, with one it takes settings and
 *    a sign-in instead;
 *  - each sign-in shows its own rows, and an installer's client asks for none;
 *  - what the rows write for each sign-in passes the save door's schema;
 *  - a status code is written as a number, and text that is no number as typed;
 *  - an emptied list of codes goes back to its default;
 *  - CONTROL: a list of names is still written as text.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@object-ui/plugin-detail';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from './SchemaForm';
import { registerBuiltinAnchors } from './anchors';
import { getMetadataResource } from './registry';

afterEach(cleanup);

type Json = Record<string, unknown>;

const DOOR = getMetadataTypeSchema('connector')!;
const SCHEMA = z.toJSONSchema(DOOR, { unrepresentable: 'any' });
const ENTRY = { name: 'billing', label: 'Billing', type: 'api' };

function renderConnector(value: Json) {
  const onChange = vi.fn();
  render(
    <SchemaForm schema={SCHEMA as never} form={METADATA_FORM_REGISTRY.connector as never} value={value} onChange={onChange} />,
  );
  return () => onChange.mock.calls.at(-1)![0] as Json;
}

const row = (label: string) => screen.queryByLabelText(new RegExp(`^${label.replace(/[()]/g, '\\$&')}`));
const AUTH_ROWS = [
  'OAuth flow', 'Vendor', 'Signing scheme', 'User name', 'App ID', 'Key ID', 'Client comes from', 'Client ID', 'Secret name',
  'Alipay public key name', 'Header', 'Address parameter', 'Authorization address', 'Token address', 'Scopes', 'Resource',
];
const shown = () => AUTH_ROWS.filter((label) => row(label));

describe('the connector form over the served schema (objectstack#44830)', () => {
  it('⭐ an entry without a provider lists actions and asks for no sign-in', () => {
    renderConnector(ENTRY);
    expect(row('Provider settings')).toBeNull();
    expect(screen.queryByText('Sign-in')).toBeNull();
    fireEvent.click(screen.getAllByText('Actions')[0]!);
    expect(screen.getByText(/^One entry per action/)).toBeInTheDocument();
  });

  it('⭐ an entry with a provider takes settings and a sign-in, and lists no actions', () => {
    renderConnector({ ...ENTRY, provider: 'rest' });
    expect(screen.getByText('Provider settings')).toBeInTheDocument();
    expect(screen.getByText('Sign-in')).toBeInTheDocument();
    expect(row('Method')).toHaveAttribute('role', 'combobox');
    expect(shown()).toEqual([]);
    expect(screen.queryByText('Actions')).toBeNull();
  });

  const url = 'https://auth.example.com/token';
  it.each<[string, Json, string[]]>([
    ['none', { type: 'none' }, []],
    ['bearer', { type: 'bearer', credentialRef: 'KEY' }, ['Secret name']],
    ['api-key', { type: 'api-key', credentialRef: 'KEY' }, ['Secret name', 'Header', 'Address parameter']],
    ['basic', { type: 'basic', username: 'u', credentialRef: 'KEY' }, ['User name', 'Secret name']],
    ['app-credential', { type: 'app-credential', vendor: 'feishu', appId: 'a', credentialRef: 'KEY' }, ['Vendor', 'App ID', 'Secret name']],
    ['signed', { type: 'signed', scheme: 'aliyun-acs3-hmac-sha256', keyId: 'k', credentialRef: 'KEY' }, ['Signing scheme', 'Key ID', 'Secret name']],
    ['alipay', { type: 'signed', scheme: 'alipay-v3', keyId: 'k', credentialRef: 'KEY', vendorPublicKeyRef: 'PUB' }, ['Signing scheme', 'Key ID', 'Secret name', 'Alipay public key name']],
    ['oauth2, as itself', { type: 'oauth2', grant: 'client_credentials', tokenUrl: url, clientId: 'c', credentialRef: 'KEY' }, ['OAuth flow', 'Client ID', 'Secret name', 'Token address', 'Scopes', 'Resource']],
    ['oauth2, installer', { type: 'oauth2', grant: 'authorization_code', clientSource: 'installer', authorizationUrl: url, tokenUrl: url }, ['OAuth flow', 'Client comes from', 'Authorization address', 'Token address', 'Scopes', 'Resource']],
  ])('⭐ %s: its own rows, and what they write is accepted', (_kind, auth, rows) => {
    const entry = { ...ENTRY, provider: 'rest', auth };
    expect(DOOR.safeParse(entry).error?.issues ?? []).toEqual([]);
    renderConnector(entry);
    expect(shown()).toEqual(rows);
  });

  it('a value left from another sign-in is still shown, so it can be cleared', () => {
    const written = renderConnector({ ...ENTRY, provider: 'rest', auth: { type: 'bearer', credentialRef: 'KEY', username: 'u' } });
    fireEvent.change(row('User name')!, { target: { value: '' } });
    expect(written().auth).toEqual({ type: 'bearer', credentialRef: 'KEY' });
  });

  it('⭐ a status code is written as a number, a scope as text', () => {
    const typed = (label: string, text: string, value: Json) => {
      const written = renderConnector({ ...ENTRY, provider: 'rest', ...value });
      if (label === 'Status codes to retry') fireEvent.click(screen.getByText('Time limit and retries'));
      fireEvent.change(row(label)!, { target: { value: text } });
      fireEvent.keyDown(row(label)!, { key: 'Enter' });
      cleanup();
      return written();
    };
    const codes = typed('Status codes to retry', '429, 503', { retryConfig: { maxAttempts: 2 } });
    expect(codes.retryConfig).toEqual({ maxAttempts: 2, retryableStatusCodes: [429, 503] });
    expect(DOOR.safeParse(codes).success).toBe(true);
    expect((typed('Status codes to retry', 'abc', {}).retryConfig as Json).retryableStatusCodes).toEqual(['abc']);
    // An emptied list of codes goes back to the default the help names.
    const written = renderConnector({ ...ENTRY, retryConfig: { maxAttempts: 2, retryableStatusCodes: [429] } });
    fireEvent.click(screen.getByText('Time limit and retries'));
    fireEvent.click(screen.getByRole('button', { name: /429/ }));
    expect(written().retryConfig).toEqual({ maxAttempts: 2 });
    cleanup();
    const auth = { type: 'oauth2', grant: 'client_credentials' };
    expect((typed('Scopes', '42', { auth }).auth as Json).scopes).toEqual(['42']);
  });

  it('⭐ New asks how the connector reaches the other system', () => {
    registerBuiltinAnchors();
    const { createFields } = getMetadataResource('connector')!;
    expect(createFields).toEqual(expect.arrayContaining(['provider', 'providerConfig', 'auth']));
    // Every key it lists is one the schema declares.
    expect(Object.keys(SCHEMA.properties as Json)).toEqual(expect.arrayContaining(createFields!));
  });
});
