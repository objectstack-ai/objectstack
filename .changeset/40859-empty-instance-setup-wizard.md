---
'@object-ui/console': patch
'@object-ui/app-shell': patch
---

feat(console): an empty instance's sign-in page leads to the first-run owner wizard, never under a walled tenancy posture

Clause-②: yes
Metadata-protocol: none

On a deployment nobody has an account on yet, the sign-in page's "Create the owner account" now opens the first-run owner wizard at `/setup` instead of the generic register form. The lead and its "Set up this deployment" copy are drawn only while the server reports no owner, and never under a walled tenancy posture (`group`, `isolated`), where the first registrant is not promoted; there, as on any deployment with no account whose page offers no owner path, the card reads "Sign in to your account" (the pack's existing `auth.login.title` / `description`) and welcomes nobody back. The register page draws its owner copy under the same rule and keeps its ordinary sign-up copy under a walled posture. `/setup` follows the same rule: under a walled posture a fresh deployment's `/setup` is the platform-settings deep link, not the wizard, and nothing is decided before the posture is read.

`@object-ui/app-shell` now exports `postureHasOrgWall`, the console's one spelling of the walled-posture rule, so the console's sign-in page and `/setup` read the same predicate the shell already uses.
