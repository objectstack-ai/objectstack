// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isPlatformEnvName } from '@objectstack/spec/shared';

/**
 * Resolves a credential REFERENCE to its plaintext secret, or `undefined`/empty
 * when unknown. Two references go through it: a declarative connector's
 * `auth.credentialRef` (third in its chain, after the environment and the
 * `sys_connector_credential` store — #27237; an unresolved one degrades the
 * instance naming it), and
 * an `api` flow's start-node `config.secretRef` (at every inbound post — an
 * unresolved one refuses that post as unavailable). May be async so an
 * enterprise resolver can hit a vault. The open-tier default reads from
 * `process.env` (see {@link defaultEnvCredentialResolver}).
 */
export type CredentialResolver = (ref: string) => string | undefined | Promise<string | undefined>;

/**
 * What no environment variable's name holds. ⛔ Not the letters-digits-underscore
 * grammar: a host's variable may have a dash or a dot.
 */
// eslint-disable-next-line no-control-regex
const NO_VARIABLE_NAME = /[\u0000-\u001f\u007f=]/;

/**
 * Open-tier credential resolver (ADR-0097 §3, ADR-0015 open/enterprise line):
 * a reference is the name of an environment variable. This is the
 * degraded-but-honest story for environments without a managed secrets service —
 * static credentials from env/config are open source; managed vaulting, OAuth2
 * refresh, and per-tenant connection lifecycle are the enterprise tier.
 *
 * A reference in metadata names a credential of the app, never a setting of the
 * platform: a name the platform owns (`isPlatformEnvName`) answers nothing,
 * whether or not it is set. Nor does a reference that is no variable name, one
 * with a control character or `=` in it. Every road from metadata to the environment ends in
 * this function, so it is the one place that asks. The stored value and the
 * host's own resolver are asked for such a name as for any other.
 */
export const defaultEnvCredentialResolver: CredentialResolver = (ref) =>
    typeof process !== 'undefined' && !NO_VARIABLE_NAME.test(ref) && !isPlatformEnvName(ref) ? process.env?.[ref] : undefined;
