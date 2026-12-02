---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the marketplace install dialog confirms a schema upgrade instead of failing it

Clause-②: no
Metadata-protocol: none

On a console served by the control plane, the marketplace install dialog (**Install to cloud…** on a package page) now reads the upgrade's schema verdict before an upgrade:

- When the chosen environment already holds the package, the dialog reads `GET /api/v1/cloud/packages/:id/upgrade-plan?environment_id=…` and lists each change that needs confirming in words, in the reader's language: a stored field removed while another is added with no declared rename, or a stored field whose type changes. The primary button reads **Confirm changes and update**, and its one click sends the verdict's token as `confirm_schema_upgrade` with the install, so the upgrade completes instead of answering `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`.
- With nothing to confirm, or on a fresh install, the request is the one it always was, and no plan is read for a fresh install.
- When the plan cannot be read, the dialog says so and installs as before; the control plane still decides.
- When the control plane refuses the token as stale, the dialog reads the plan again, lists the current changes, and asks for the confirmation again, in place of the refusal's text.
- When the refusal itself carries the findings and token (`error.details`), the dialog lists them from the refusal without another read; when neither the refusal nor the plan can be read, it says the update cannot be confirmed from this dialog.

Nothing to migrate.
