// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
    connectorEnvCredentialLine,
    connectorEnvCredentialListProblems,
    readConnectorEnvCredentialList,
    unlistedConnectorEnvCredentialMessage,
    unlistedConnectorEnvCredentials,
} from './connector-env-credentials.js';

const read = (value: string | undefined) => readConnectorEnvCredentialList({ OS_CONNECTOR_ENV_CREDENTIALS: value });

describe('OS_CONNECTOR_ENV_CREDENTIALS lists the server variables a connector may read', () => {
    it.each([undefined, '', ' ', ',', ' , '])('%j lists nothing, and nothing is wrong with it', (value) => {
        const list = read(value);
        expect([...list.names]).toEqual([]);
        expect(connectorEnvCredentialListProblems(list)).toEqual([]);
    });

    it('lists exact names, as written, trimmed', () => {
        expect([...read('BILLING_TOKEN, crm_key ,BILLING_TOKEN,crm.key-2').names]).toEqual(['BILLING_TOKEN', 'crm_key', 'crm.key-2']);
    });

    it.each(['*', 'BILLING_*', '1TOKEN', 'A B', 'A=B', 'A\u0001B'])('refuses the entry %j by its position, never quoting it, and keeps the others', (entry) => {
        const list = read(`BILLING_TOKEN,${entry}`);
        expect([...list.names]).toEqual(['BILLING_TOKEN']);
        const [problem, ...rest] = connectorEnvCredentialListProblems(list);
        expect(rest).toEqual([]);
        expect(problem).toContain('OS_CONNECTOR_ENV_CREDENTIALS: entry 2 is not the name of an environment variable');
        if (entry !== '*') expect(problem).not.toContain(entry);
    });

    it('a name the platform keeps stays closed, and is said', () => {
        const list = read('OS_BILLING,auth_secret,BILLING_TOKEN');
        expect([...list.names]).toEqual(['BILLING_TOKEN']);
        expect(connectorEnvCredentialListProblems(list).map((p) => /'(\w+)' is a setting/.exec(p)?.[1])).toEqual(['OS_BILLING', 'auth_secret']);
    });

    it('tells the operator what is set and not listed, with the whole line to write and no value', () => {
        const env = { OS_CONNECTOR_ENV_CREDENTIALS: 'CRM_KEY', CRM_KEY: 'v1', BILLING_TOKEN: 'dummy-value', OS_X: 'v2', EMPTY: '' };
        const use = (ref: string) => ({ ref, connectors: ['billing'] });
        const unlisted = unlistedConnectorEnvCredentials(['CRM_KEY', 'BILLING_TOKEN', 'billing_token', 'OS_X', 'EMPTY', 'UNSET'].map(use), env);
        expect(unlisted).toEqual([use('BILLING_TOKEN')]);
        const message = unlistedConnectorEnvCredentialMessage(unlisted[0]!, readConnectorEnvCredentialList(env));
        expect(message).toContain("connector 'billing' names credential 'BILLING_TOKEN'");
        expect(message).toMatch(/add it to the list: OS_CONNECTOR_ENV_CREDENTIALS=CRM_KEY,BILLING_TOKEN$/);
        expect(message).not.toContain('dummy-value');
    });

    it('the line keeps what is listed and drops what lists nothing', () => {
        expect(connectorEnvCredentialLine(read('A,*,OS_B'), ['C'])).toBe('OS_CONNECTOR_ENV_CREDENTIALS=A,C');
    });
});
