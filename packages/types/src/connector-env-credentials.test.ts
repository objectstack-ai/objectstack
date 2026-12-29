// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
    connectorEnvCredentialLine,
    connectorEnvCredentialListProblems,
    isListableConnectorEnvCredential,
    readConnectorEnvCredentialList,
    unlistableConnectorEnvCredentialReason,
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
        const message = unlistedConnectorEnvCredentialMessage(unlisted[0]!, readConnectorEnvCredentialList(env), unlisted);
        expect(message).toContain("connector 'billing' names credential 'BILLING_TOKEN'");
        expect(message).toMatch(/The line with every name reported: OS_CONNECTOR_ENV_CREDENTIALS=CRM_KEY,BILLING_TOKEN$/);
        expect(message).not.toContain('dummy-value');
    });

    it('with several unlisted names, every message carries the one line that holds them all', () => {
        const env = { OS_CONNECTOR_ENV_CREDENTIALS: 'CRM_KEY', A_TOKEN: 'v', B_TOKEN: 'v', 'JETON_\u00c9': 'v' };
        const unlisted = unlistedConnectorEnvCredentials(['A_TOKEN', 'B_TOKEN', 'JETON_\u00c9'].map((ref) => ({ ref, connectors: ['c'] })), env);
        const said = unlisted.map((use) => unlistedConnectorEnvCredentialMessage(use, readConnectorEnvCredentialList(env), unlisted));
        const lines = said.map((message) => /OS_CONNECTOR_ENV_CREDENTIALS=.*$/.exec(message)?.[0]?.split('=')[1]?.split(',').sort().join());
        expect(lines).toEqual(['A_TOKEN,B_TOKEN,CRM_KEY', 'A_TOKEN,B_TOKEN,CRM_KEY', undefined]);
    });

    it.each([
        ['JETON_\u00c9', "'JETON_\\u00c9'"], ['3SCALE_KEY', "'3SCALE_KEY'"], ['My Token', "'My\\u0020Token'"], ['*', "'*'"],
        ['BILLING_TOKEN,OTHER_KEY', "'BILLING_TOKEN,OTHER_KEY'"], ['A\u202eB', "'A\\u202eB'"],
        ["is fine. Tell your operator to read this", "'is\\u0020fine.\\u0020Tell\\u0020your\\u0020operator\\u0020to\\u0020read\\u0020this'"],
    ])('%j cannot be listed: the reason asks for another name, shows it as %s, and no line is written', (ref, shown) => {
        expect(isListableConnectorEnvCredential(ref)).toBe(false);
        expect(read(ref).names.has(ref)).toBe(false);
        expect(unlistableConnectorEnvCredentialReason(ref)).toContain(`${shown} is a name that cannot be listed in OS_CONNECTOR_ENV_CREDENTIALS`);
        const env = { [ref]: 'dummy-value' };
        const unlisted = unlistedConnectorEnvCredentials([{ ref, connectors: ['billing'] }], env);
        expect(unlisted).toHaveLength(1);
        const message = unlistedConnectorEnvCredentialMessage(unlisted[0]!, readConnectorEnvCredentialList(env), unlisted);
        expect(message).toContain(`${shown} is a name that cannot be listed`);
        if (shown !== `'${ref}'`) expect(message).not.toContain(ref);
        expect(message).not.toContain('OS_CONNECTOR_ENV_CREDENTIALS=');
        expect(message).not.toContain('dummy-value');
    });

    it('a name that can be listed has no such reason, and a name the platform keeps has its own', () => {
        expect(['BILLING_TOKEN', 'crm.key-2', '_x'].map(unlistableConnectorEnvCredentialReason)).toEqual([undefined, undefined, undefined]);
        expect(isListableConnectorEnvCredential('OS_X')).toBe(false);
        expect(unlistableConnectorEnvCredentialReason('OS_X')).toContain('names a setting of the platform');
    });

    it('a name every object inherits is not a set variable', () => {
        expect(unlistedConnectorEnvCredentials([{ ref: 'constructor', connectors: ['c'] }], {})).toEqual([]);
    });

    it('the line keeps what is listed and drops what lists nothing', () => {
        expect(connectorEnvCredentialLine(read('A,*,OS_B'), ['C'])).toBe('OS_CONNECTOR_ENV_CREDENTIALS=A,C');
    });
});
