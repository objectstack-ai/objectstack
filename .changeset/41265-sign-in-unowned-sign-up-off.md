---
'@object-ui/console': patch
---

fix(console): the sign-in card welcomes nobody back on a deployment with sign-up turned off and no account yet

Clause-②: no
Metadata-protocol: none

On a deployment started with sign-up turned off (`OS_DISABLE_SIGNUP`) that nobody has an account on yet, the sign-in card greeted the first visitor with "Welcome back". The sign-in page now asks the server whether the deployment has an account even when sign-up is off, and while it has none the card reads "Sign in to your account" with its usual description, as it already did under a walled tenancy posture. Sign-up stays off: no sign-up link and no owner path are offered. A deployment that has accounts keeps "Welcome back", and so does a page whose question to the server failed.
