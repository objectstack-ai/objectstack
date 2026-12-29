/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useRef, useState } from 'react';
import { useAuth } from './useAuth.js';
import type { AuthPublicConfig } from './types.js';

/**
 * The password length rule the console password forms state and check before
 * submit: the range the server serves on its public auth config
 * (`emailPassword.minPasswordLength` / `maxPasswordLength`, objectstack#40443),
 * which is the range its sign-up, reset, set-password and change-password doors
 * enforce.
 *
 * A server that predates those keys serves neither. The rule then falls back to
 * what the forms did before: better-auth's default minimum of 8, and no maximum
 * (the server still refuses an over-long password).
 */
export interface PasswordLengthRule {
  /** The shortest password accepted: the served minimum, otherwise 8. */
  min: number;
  /** The longest password accepted; `undefined` when the server serves none. */
  max?: number;
  /**
   * Whether `min` is the server's own answer. False means the fallback of 8,
   * which a server that serves no minimum may not hold to, so a form names
   * the number only when this is true.
   */
  served: boolean;
}

/** better-auth's own default minimum: the rule when the server serves none. */
export const DEFAULT_MIN_PASSWORD_LENGTH = 8;

const isLength = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

/** The rule a public auth config states, or the fallback when it states none. */
export function readPasswordLengthRule(config: AuthPublicConfig | null | undefined): PasswordLengthRule {
  const served = config?.emailPassword;
  const minServed = isLength(served?.minPasswordLength);
  const min = minServed ? (served?.minPasswordLength as number) : DEFAULT_MIN_PASSWORD_LENGTH;
  const max = isLength(served?.maxPasswordLength) ? served?.maxPasswordLength : undefined;
  return max === undefined ? { min, served: minServed } : { min, max, served: minServed };
}

/** Why a password breaks the rule, or `null` when it keeps it. */
export function passwordLengthProblem(
  password: string,
  rule: PasswordLengthRule,
): 'too_short' | 'too_long' | null {
  if (password.length < rule.min) return 'too_short';
  if (rule.max !== undefined && password.length > rule.max) return 'too_long';
  return null;
}

/**
 * Why a password breaks a bound the server SERVES, or `null`: the check a
 * form adds on top of what it did before. An unserved minimum (the fallback
 * of 8) is left to the form's existing check, so a server that serves no rule
 * keeps the form's old behaviour.
 */
export function servedPasswordLengthProblem(
  password: string,
  rule: PasswordLengthRule,
): 'too_short' | 'too_long' | null {
  const problem = passwordLengthProblem(password, rule);
  return problem === 'too_short' && !rule.served ? null : problem;
}

/**
 * Fill a label's `{min}` / `{max}` holes with the rule's numbers. Single
 * braces, like `RegisterForm`'s `{provider}`: i18next leaves them alone, so a
 * host passes its translated label as is and the form puts the served number
 * in. A label with no hole is returned unchanged.
 */
export function fillPasswordLengthRule(label: string, rule: PasswordLengthRule): string {
  return label
    .replace(/\{min\}/g, String(rule.min))
    .replace(/\{max\}/g, rule.max === undefined ? '' : String(rule.max));
}

/**
 * The rule the server serves, read once per mount through `getAuthConfig()`
 * (the client caches the config). `settled` is false until the read answers or
 * fails; until then, and after a failed read, `rule` is the fallback, so a
 * form can check a password at any moment.
 *
 * The read keys on the mount, never on `getAuthConfig`'s identity: outside an
 * `AuthProvider` `useAuth()` answers a fresh object on every render, and a
 * callback's identity is no promise either (ui/AGENTS.md #10).
 */
export function usePasswordLengthRule(): { rule: PasswordLengthRule; settled: boolean } {
  const { getAuthConfig } = useAuth();
  const readConfig = useRef(getAuthConfig);
  readConfig.current = getAuthConfig;
  const [state, setState] = useState<{ rule: PasswordLengthRule; settled: boolean }>({
    rule: readPasswordLengthRule(null),
    settled: false,
  });
  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => readConfig.current())
      .then((config) => {
        if (!cancelled) setState({ rule: readPasswordLengthRule(config), settled: true });
      })
      .catch(() => {
        if (!cancelled) setState({ rule: readPasswordLengthRule(null), settled: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}
