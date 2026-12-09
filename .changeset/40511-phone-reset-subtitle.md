---
'@object-ui/auth': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
'@object-ui/app-shell': patch
---

fix(auth): the SMS reset branch of the forgot-password page states its own subtitle

Clause-②: yes (widening)
Metadata-protocol: none

On a deployment that serves `features.phoneNumberOtp`, choosing "Reset via SMS code" on the forgot-password page kept the subtitle "Enter your email address and we'll send you a link to reset your password" while the form asked for a phone number and a code. `ForgotPasswordForm` now takes an optional `labels.phoneDescription` (English default "Enter your phone number and we'll text you a verification code.") and shows it in place of `description` while the SMS branch is open; the email branch is unchanged. Every shipped pack gains `auth.forgotPassword.phoneDescription` in its own language, and both forgot-password pages pass it.
