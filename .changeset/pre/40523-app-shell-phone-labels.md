---
'@object-ui/app-shell': patch
---

fix(app-shell): the forgot-password page passes the SMS branch labels from the packs

Clause-②: no
Metadata-protocol: none

On a deployment that serves `features.phoneNumberOtp`, the forgot-password page that `@object-ui/app-shell` hosts showed the SMS reset branch in English in every other language: "Reset via SMS code", "Phone number", "Verification code", "Get code", the resend countdown, "New password", "Reset Password", "Reset via email instead" and the "Password reset" success screen. The page now passes each of those labels from the existing `auth.forgotPassword.*` pack keys, so a zh-Hans session reads 通过短信验证码重置, 手机号, 验证码, 获取验证码, 「60 秒后可重新发送」, 新密码, 重置密码 and 密码已重置.
