---
'@object-ui/console': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): each person chooses where a sign-in starts — the workbench or the app they used last

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: every signed-in user who is served the workbench, on the Account app's Preferences page, and wherever they land after sign-in.

- **A new choice on Preferences: 「When you sign in」 — "The workbench" or "The app I used last".** It is kept per person and per organization, on one `sys_user_preference` row (`ui.landing`, holding `workbench` or `last_app`), so it follows them to every device. With no choice stored the page checks where the person lands today: "The app I used last" while they have one, else "The workbench".
- **Both landing readers honour it.** `/` and `/home` (`resolveLandingPath`) and the chrome's Home (`resolveHomePath`, read by `useHomePath`) apply one order: a deep link, the product's `isDefault` app, a held permission set's `default_on` app, then the person's choice — "The workbench" puts the workbench ahead of the last app, "The app I used last" (or no choice) keeps the last app first — and then the first product app. A workbench the person is not served cannot be honoured, so the last app still follows it.
- **The choice rides the console's one preference read**, now six keys and the record-state prefix; `/` waits for it as it waits for the last app (at most two seconds), so a person who chose the workbench is not landed in their last app by a late read.
- The choice is not offered to a person whose permission sets do not serve the workbench: it could not change where they land.
- In `@object-ui/app-shell`: `resolveHomePath` takes the choice as an optional fourth argument; `useLandingPreference`, the `LandingPreference` type and `WORKBENCH_APP_PACKAGE_ID` are exported.
