/**
 * Forgot Password Page for ObjectStack Console
 */

import { Link } from 'react-router-dom';
import { ForgotPasswordForm, type AuthLinkComponentProps } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { AuthPageLayout } from './AuthPageLayout.js';
import { passwordDoorRefusalMessages } from './signInRefusalMessages.js';

const RouterLink = ({ href, className, children }: AuthLinkComponentProps) => (
  <Link to={href} className={className}>{children}</Link>
);

export function ForgotPasswordPage() {
  const { t } = useObjectTranslation();

  return (
    <AuthPageLayout>
      <ForgotPasswordForm
        loginUrl="/login"
        title={t('auth.forgotPassword.title')}
        description={t('auth.forgotPassword.description')}
        linkComponent={RouterLink}
        errorMessages={passwordDoorRefusalMessages(t)}
        labels={{
          emailLabel: t('auth.forgotPassword.emailLabel'),
          emailPlaceholder: t('auth.forgotPassword.emailPlaceholder'),
          submitButton: t('auth.forgotPassword.submitButton'),
          submittingButton: t('auth.forgotPassword.submittingButton'),
          successTitle: t('auth.forgotPassword.successTitle'),
          successDescription: t('auth.forgotPassword.successDescription'),
          // The SMS code branch: its switch links, controls and success screen.
          usePhoneResetText: t('auth.forgotPassword.usePhoneResetText'),
          useEmailResetText: t('auth.forgotPassword.useEmailResetText'),
          phoneLabel: t('auth.forgotPassword.phoneLabel'),
          phonePlaceholder: t('auth.forgotPassword.phonePlaceholder'),
          // Its own subtitle, in place of `description`.
          phoneDescription: t('auth.forgotPassword.phoneDescription'),
          otpCodeLabel: t('auth.forgotPassword.otpCodeLabel'),
          otpCodePlaceholder: t('auth.forgotPassword.otpCodePlaceholder'),
          sendOtpButton: t('auth.forgotPassword.sendOtpButton'),
          // The countdown: every pack writes the form's own single-brace
          // `{seconds}` hole, which i18next's `{{…}}` interpolation leaves for
          // the form to fill, so no argument is passed (an inert one is refused
          // by check-i18n-call-site-keys).
          resendOtpCountdownText: t('auth.forgotPassword.resendOtpCountdownText'),
          newPasswordLabel: t('auth.forgotPassword.newPasswordLabel'),
          newPasswordPlaceholder: t('auth.forgotPassword.newPasswordPlaceholder'),
          resetButton: t('auth.forgotPassword.resetButton'),
          phoneSuccessTitle: t('auth.forgotPassword.phoneSuccessTitle'),
          phoneSuccessDescription: t('auth.forgotPassword.phoneSuccessDescription'),
          // The served length rule's sentences, with the form's own `{min}` /
          // `{max}` holes put back for it to fill.
          newPasswordRuleHint: t('auth.passwordRule.atLeast', { min: '{min}' }),
          newPasswordTooShortError: t('auth.passwordRule.tooShort', { min: '{min}' }),
          newPasswordTooLongError: t('auth.passwordRule.tooLong', { max: '{max}' }),
          noDeliveryTitle: t('auth.forgotPassword.noDeliveryTitle'),
          noDeliveryDescription: t('auth.forgotPassword.noDeliveryDescription'),
          noDeliveryAdminHint: t('auth.forgotPassword.noDeliveryAdminHint'),
          noDeliveryAdminCommand: t('auth.forgotPassword.noDeliveryAdminCommand'),
          backToSignInText: t('auth.forgotPassword.backToSignInText'),
          rememberPasswordText: t('auth.forgotPassword.rememberPasswordText'),
          signInText: t('auth.forgotPassword.signInText'),
        }}
      />
    </AuthPageLayout>
  );
}
