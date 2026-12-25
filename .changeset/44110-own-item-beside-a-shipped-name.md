---
'@objectstack/metadata-protocol': patch
'@objectstack/service-automation': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(metadata-protocol)!: a package's own published email template, dashboard or report counts as a holder of its name beside a package that ships that name

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered overlay-type-own-item-holds-its-name -->

**BREAKING** accept-set narrowing of an email template sent or rendered with no package named (`POST /api/v1/email/render`, and `sendTemplate` and `renderTemplate` in process). It applies only where two packages hold the name: an installed app ships the item, and another app, which does not depend on it, has published its own item of the same name. No switch restores the old behaviour.

You install app `crm`, which ships an email template `welcome`. In Studio you publish your own `welcome` in app `hr`. Which template was sent, and which app a list named, depended on which app was loaded first.

FROM → TO, now the same in every order and after a restart:

- **A flow of `hr` sends `hr`'s `welcome`.** Before, it sent `crm`'s text, and the run looked fine. A flow of `crm` keeps sending `crm`'s. A flow of `crm` that you customized (in `crm.custom`) sends `crm`'s too.
- **`POST /api/v1/email/render` with `package: "hr"` renders `hr`'s template.** Before, `409`.
- **A send or render that names no package is refused**: `409 RESOURCE_CONFLICT`, naming both apps. Before, it sent `crm`'s template if `crm` was loaded first. The in-process layered read (`getMetaItemLayered`) of a `dashboard`, `report` or `email_template` is refused the same way, as `GET /api/v1/meta/:type/:name/layers` already was.
- **A send, render or read that still names an app you uninstalled is refused** with the same `409`, naming the app that holds the name now. Before, if the uninstalled app had been loaded first, a send used the other app's template and a read found nothing.
- **The lists show both items, each under its own app.** Before, `GET /api/v1/meta/dashboard` left out `hr`'s dashboard, and `?package=hr` returned it marked as `crm`'s.
- **In the console**, a menu entry without a label of its own is named after the dashboard or report of the open app, which is the one it opens.

What to do: name the app you mean. That is `package` in the body of `POST /api/v1/email/render`, and `callerPackageId` in `sendTemplate` and `renderTemplate`. A flow's `notify` step does it by itself. If a caller has no app to name, for example a flow that belongs to no app, give one of the two templates another name.

Unchanged: a name only one app holds, the sign-in, invitation and password mails the platform sends, a customization saved in `crm.custom`, and a `view`.
