---
"@object-ui/console": patch
"@object-ui/app-shell": patch
"@object-ui/auth": patch
"@object-ui/i18n": patch
---

Account and sign-in pages from the owner walkthrough (#40303), and the invitation page's brand colour (#40877):

- Profile: saving your name, applying a cropped photo and removing the photo each show a success toast, like every settings form.
- Invitation page: names the person who invited you by their name (from the public invitation preview), falling back to their email.
- Invitation page: takes the brand colour set in Setup › Branding as its primary colour, the same rule as the sign-in pages, so the colour no longer changes at set-password. `@object-ui/app-shell` now exports that rule (`authBrandPrimary`, `AUTH_BRAND_PRIMARY_CLASSES`, `servedAuthBrandPrimaryProps`); the console's sign-in layout reads it from there.
- Register page with self sign-up closed: the title reads "Registration is by invitation" instead of "Create an account" (new key `auth.register.byInvitationTitle`).
- Forgot-password page on a deployment that sends no mail: says so before you submit, instead of promising a link.
- New keys `profile.avatar.updated` and `profile.avatar.removed`.

Clause-②: yes (widening: new `@object-ui/app-shell` exports and new i18n keys)
Metadata-protocol: none
