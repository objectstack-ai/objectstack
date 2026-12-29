// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which server environment variables an app's connector may read.
 *
 * A declarative connector names its credential (`auth.credentialRef`), and a
 * reference may be answered by the environment variable of that name. Which
 * variables a connector may read is the operator's to say: they list the names in
 * {@link CONNECTOR_ENV_CREDENTIALS_ENV}, comma-separated. The list is empty on
 * every server until they do, in every posture and under every command.
 *
 * The setting holds exact names, compared as written, case included. There is no
 * wildcard and no prefix form: an entry that is not a name lists nothing. A name
 * the platform keeps for itself (`isPlatformEnvName`) lists nothing either.
 *
 * Read by the automation service, before it reads a variable for a connector, and
 * by `os doctor`. ⛔ Never a second parser.
 */

import { isPlatformEnvName, shownCredentialReference, unreadEnvReferenceReason } from '@objectstack/spec/shared';

/** The server setting that lists them. */
export const CONNECTOR_ENV_CREDENTIALS_ENV = 'OS_CONNECTOR_ENV_CREDENTIALS';

type Env = Readonly<Record<string, string | undefined>>;

/** An environment variable's name: an ASCII letter or `_`, then letters, digits, `_`, and the `-` and `.` some hosts use. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** What {@link CONNECTOR_ENV_CREDENTIALS_ENV} says. */
export interface ConnectorEnvCredentialList {
    /** The names a connector may read. */
    readonly names: ReadonlySet<string>;
    /** The positions, from 1, of the entries that are not a name. ⛔ Never the entry itself: it may be a pasted secret. */
    readonly malformed: readonly number[];
    /** The listed names that are the platform's own, and so stay closed. */
    readonly platformNames: readonly string[];
}

const processEnv = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {};

/** Read the setting. Unset or empty lists nothing; an empty entry (a trailing comma) is skipped. */
export function readConnectorEnvCredentialList(env: Env = processEnv()): ConnectorEnvCredentialList {
    const names = new Set<string>();
    const malformed: number[] = [];
    const platformNames: string[] = [];
    (env[CONNECTOR_ENV_CREDENTIALS_ENV] ?? '').split(',').forEach((written, index) => {
        const name = written.trim();
        if (name === '') return;
        if (!ENV_NAME.test(name)) malformed.push(index + 1);
        else if (isPlatformEnvName(name)) platformNames.push(name);
        else names.add(name);
    });
    return { names, malformed, platformNames };
}

/** What is wrong with the setting, one line per kind; none when it is fine. For the operator. */
export function connectorEnvCredentialListProblems(list: ConnectorEnvCredentialList): string[] {
    const problems: string[] = [];
    if (list.malformed.length > 0) {
        const one = list.malformed.length === 1;
        problems.push(
            `${CONNECTOR_ENV_CREDENTIALS_ENV}: ${one ? 'entry' : 'entries'} ${list.malformed.join(', ')} ${one ? 'is' : 'are'} not the name `
                + `of an environment variable, so ${one ? 'it lists' : 'they list'} nothing. Write exact names separated by commas; `
                + 'a wildcard or a prefix is not read.',
        );
    }
    for (const name of list.platformNames) {
        problems.push(
            `${CONNECTOR_ENV_CREDENTIALS_ENV}: '${name}' is a setting of the platform, so no connector reads it, listed or not. `
                + 'Remove it from the list.',
        );
    }
    return problems;
}

/** The setting as it has to read for `add` to be listed too: the exact line for the operator to write. */
export function connectorEnvCredentialLine(list: ConnectorEnvCredentialList, add: readonly string[]): string {
    return `${CONNECTOR_ENV_CREDENTIALS_ENV}=${[...new Set([...list.names, ...add])].join(',')}`;
}

/** A credential reference, and the connectors that name it. */
export interface ConnectorCredentialUse {
    readonly ref: string;
    readonly connectors: readonly string[];
}

/**
 * Whether the operator can list `ref`: it has the form of a listed name, and it
 * is not the platform's own. Everything that tells a person to list a name asks
 * this first.
 */
export function isListableConnectorEnvCredential(ref: string): boolean {
    return ENV_NAME.test(ref) && !isPlatformEnvName(ref);
}

/**
 * Why no server variable can answer `ref`, and what to do; `undefined` when the
 * operator can list it. Never says whether a variable of that name is set. No
 * closing full stop, so a caller can end or continue it.
 */
export function unlistableConnectorEnvCredentialReason(ref: string): string | undefined {
    const unread = unreadEnvReferenceReason(ref);
    if (unread !== undefined) return unread;
    if (isListableConnectorEnvCredential(ref)) return undefined;
    return `${shownCredentialReference(ref)} is a name that cannot be listed in ${CONNECTOR_ENV_CREDENTIALS_ENV}, so no connector reads a server variable of `
        + "that name. To supply it from one, give the credential a name of ASCII letters, digits, '_', '-' and '.' that starts with a letter "
        + "or '_', such as 'BILLING_API_TOKEN'";
}

/**
 * The uses whose variable is set on this server and not listed: what the
 * operator is told. A name that cannot be listed is among them. ⛔ For the
 * operator only (the server log, `os doctor`): it says that the variable exists.
 */
export function unlistedConnectorEnvCredentials(
    uses: readonly ConnectorCredentialUse[],
    env: Env = processEnv(),
): ConnectorCredentialUse[] {
    const { names } = readConnectorEnvCredentialList(env);
    return uses.filter(({ ref }) => !names.has(ref) && unreadEnvReferenceReason(ref) === undefined
        && Object.prototype.hasOwnProperty.call(env, ref) && (env[ref] ?? '') !== '');
}

/**
 * One unlisted use in words. `unlisted` is every use reported with it: the line
 * to write lists them all, so pasting it never drops one. A name that cannot be
 * listed gets no line. For the operator.
 */
export function unlistedConnectorEnvCredentialMessage(
    use: ConnectorCredentialUse,
    list: ConnectorEnvCredentialList,
    unlisted: readonly ConnectorCredentialUse[],
): string {
    const one = use.connectors.length === 1;
    const ref = shownCredentialReference(use.ref);
    const named = `${one ? 'connector' : 'connectors'} ${use.connectors.map((name) => `'${name}'`).join(', ')} ${one ? 'names' : 'name'} credential `
        + `${ref}. The environment variable ${ref} is set but not listed, so it is not read. `;
    const unlistable = unlistableConnectorEnvCredentialReason(use.ref);
    if (unlistable !== undefined) return `${named}${unlistable}. Rename the variable to match.`;
    const add = [use, ...unlisted].map(({ ref }) => ref).filter(isListableConnectorEnvCredential);
    return `${named}To let connectors read it, list it. The line with every name reported: ${connectorEnvCredentialLine(list, add)}`;
}
