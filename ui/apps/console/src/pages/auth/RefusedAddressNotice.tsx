/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { AUTH_PRIMARY_BUTTON_CLASS, AuthErrorBanner } from '@object-ui/auth';
import { Card } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import {
  ssoCallbackRefusalMessage,
  ssoCallbackTechnicalDetail,
  type SsoCallbackError,
} from './ssoCallbackRefusal';

/**
 * Where a signed-in person goes on to from {@link RefusedAddressNotice}: the
 * Account app, which every signed-in person can open. Never `/`, whose landing
 * may open the very system that was refused and start the same sign-in again.
 */
export const REFUSED_ADDRESS_WAY_ON = '/apps/account';

/**
 * The code and the server's description of a refused sign-in, written for
 * administrators, behind a toggle the person can open and pass on. The
 * description comes from the page's address, so it is drawn as text only.
 */
export function RefusalTechnicalDetails({ error }: { error: SsoCallbackError }) {
  const { t } = useObjectTranslation();
  return (
    <details className="px-1 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">
        {t('auth.login.errors.ssoTechnicalDetails', { defaultValue: 'Technical details' })}
      </summary>
      <p className="mt-1 break-words font-mono" data-testid="sso-callback-refusal-detail">
        {ssoCallbackTechnicalDetail(error)}
      </p>
    </details>
  );
}

/**
 * What a person who arrives ALREADY signed in reads when the sign-in service
 * refused the address of the system they were signing in to
 * (`isRefusedAddress`). The page stays here until they press the one way on:
 * going on by itself would drop the reason and, where the console's landing
 * opens that system, start the refused sign-in over.
 */
export function RefusedAddressNotice({ error, onContinue }: { error: SsoCallbackError; onContinue: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <Card
      data-testid="refused-address-notice"
      className="flex flex-col gap-5 rounded-xl border-border/60 px-7 py-7 shadow-sm shadow-primary/5"
    >
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        {t('auth.login.errors.ssoAddressRefusedTitle', { defaultValue: 'The system could not be opened' })}
      </h1>
      <div className="flex flex-col gap-1.5">
        <AuthErrorBanner message={ssoCallbackRefusalMessage(t, error.code)} />
        <RefusalTechnicalDetails error={error} />
      </div>
      <button
        type="button"
        data-testid="refused-address-continue"
        onClick={onContinue}
        className={AUTH_PRIMARY_BUTTON_CLASS}
      >
        {t('auth.login.errors.ssoAddressRefusedContinue', { defaultValue: 'Go to my account' })}
      </button>
    </Card>
  );
}
