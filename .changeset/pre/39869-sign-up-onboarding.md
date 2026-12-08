---
'@object-ui/auth': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(console): the sign-up names what creating the account agrees to, the first-run checklist's one line offers the rows it counts, and an empty marketplace offers a way on

Clause-②: no
Metadata-protocol: none

Who sees it: a person signing up, and a first-time administrator on a new environment (objectstack-ai/objectstack#39869).

- **The consent line on the sign-up.** Under the 「Create account」 button the console's register page now says what creating the account agrees to, with the terms of service and the privacy policy as links: one translated sentence per set of links the server's auth config serves (`features.termsUrl`, `features.privacyUrl`), and no line when it serves none. The footer keeps its links. `@object-ui/auth`: `RegisterForm` takes an optional `consent` node, drawn right under its submit button; unset, the form is unchanged.
- **The create-organization dialog** now says what creating it does: the organization is the team's shared space, and creating it also sets up its environment, where the team's apps and data live (`workspace.createDescription`, every pack). The first organization's name is still prefilled from a work e-mail's domain.
- **The first-run checklist's one line.** Above Home's no-apps page, with two rows left or fewer, the checklist folds to one line that listed only the rows left while its progress counted every row (「2 of 4 done」 beside two rows). The line now also offers 「Show completed (n)」, which opens the whole card with the done rows drawn; hiding them there folds it back to the line.
- **An empty marketplace.** Where the catalog lists no approved app, the page now offers 「New blank app」 under its sentence, the build door of the 「Add app」 list, to the viewers that list admits. A filter that matches nothing is unchanged.
- `@object-ui/i18n`: `auth.register.consent.*` and `marketplace.emptyNextStep` in every pack; `workspace.createDescription` reworded in every pack.
