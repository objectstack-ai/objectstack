/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { AuthPublicConfig } from '@object-ui/auth';
import type { TranslateFn } from '@object-ui/i18n';

/**
 * A sign-in refused because the method is not linked to any account here and
 * signing up through it is off (better-auth's `signup_disabled`; framework
 * ADR-0166 D3). The refused provider comes back as `?link=` (plugin-auth's
 * direct sign-in, and `SocialSignInButtons`' error address), so this page can
 * name it and, once the person signs in another way, take them to the Linked
 * Accounts page, which offers to link it on their own press (D6 T2).
 */
export const SIGNUP_DISABLED = 'signup_disabled';

/**
 * The parameter the refused provider comes back on: `@object-ui/auth`'s
 * `LINK_PROVIDER_PARAM`, spelled here so this module takes only types from
 * the auth package.
 */
const LINK_PARAM = 'link';

/** The account app's Linked Accounts page (`account:linked_accounts`). */
export const LINKED_ACCOUNTS_PATH = '/apps/account/component/account/linked_accounts';

const GENERIC = {
  key: 'auth.login.errors.signupDisabled',
  defaultValue:
    "The method you signed in with isn't linked to your account on this system yet, so it can't sign you in. Sign in another way first, then link it under Linked Accounts.",
};

/** The served name of the refused provider, or `null` when `link` names none this deployment serves. */
function refusedProviderName(link: string | null | undefined, config: AuthPublicConfig | null): string | null {
  if (!link) return null;
  const provider = config?.socialProviders?.find((p) => p.id === link && p.enabled !== false);
  return provider ? provider.name || provider.id : null;
}

/** Whether the deployment offers the person any way in other than the refused provider. */
function offersAnotherWay(link: string, config: AuthPublicConfig): boolean {
  const features = config.features ?? {};
  if (config.emailPassword?.enabled && !features.ssoEnforced) return true;
  if (features.sso) return true;
  return (config.socialProviders ?? []).some((p) => p.enabled !== false && p.id !== link);
}

/**
 * The sentence for `signup_disabled`: it names the refused provider when this
 * deployment serves it, and says to ask an administrator when there is no
 * other way in. A provider it cannot name reads as the general sentence, and
 * the value on the address is never shown.
 */
export function signupDisabledMessage(
  t: TranslateFn,
  link: string | null | undefined,
  config: AuthPublicConfig | null,
): string {
  const provider = refusedProviderName(link, config);
  if (!provider || !config) return t(GENERIC.key, { defaultValue: GENERIC.defaultValue });
  if (!offersAnotherWay(link!, config)) {
    return t('auth.login.errors.signupDisabledNoOtherWay', {
      provider,
      defaultValue:
        "{{provider}} isn't linked to your account on this system yet, so it can't sign you in, and this system offers no other way to sign in. Ask your administrator to set up an account for you.",
    });
  }
  return t('auth.login.errors.signupDisabledProvider', {
    provider,
    defaultValue:
      "{{provider}} isn't linked to your account on this system yet, so it can't sign you in. Sign in another way first; after you sign in, you'll be taken to Linked Accounts to link {{provider}}.",
  });
}

/** The general `signup_disabled` sentence, for `ssoCallbackRefusal`'s table. */
export const SIGNUP_DISABLED_COPY = GENERIC;

/**
 * Where a person who arrived refused with `signup_disabled` goes once signed
 * in another way: the Linked Accounts page, carrying the refused provider as
 * `?link=` (empty when none came back, which the page reads as "choose one
 * below"). `null` for any other arrival, which keeps the page's own redirect.
 */
export function signupDisabledLanding(code: string | null | undefined, link: string | null | undefined): string | null {
  if (code !== SIGNUP_DISABLED) return null;
  return `${LINKED_ACCOUNTS_PATH}?${new URLSearchParams({ [LINK_PARAM]: link ?? '' }).toString()}`;
}
