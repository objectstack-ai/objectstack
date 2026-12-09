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
          // The SMS code branch's own subtitle, in place of `description`.
          phoneDescription: t('auth.forgotPassword.phoneDescription'),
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
