---
'@objectstack/runtime': patch
---

fix(runtime)!: a start from a built artifact alone applies the app's email, SMS, push, app name and analytics cubes

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — deployment behaviour; no metadata key is added or changed

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is one way to start the server, which now refuses a mail or push setting that a start in the project directory already refuses, and whether it does depends on the variables of that one deployment -->

`os build` writes the stack's `appName`, `email`, `sms`, `push` and
`analyticsCubes` into the artifact. `os start --artifact <file>` and
`OS_ARTIFACT_PATH` (the container image), in a directory with no
`objectstack.config.ts`, left them out and said nothing. An app that names its
sender sent mail as `no-reply@objectstack.local` under the name "ObjectStack",
a cube it declares answered 404, and an app that asks for the direct push
transport got the hosted relay, or did not start under `OS_CLOUD_URL=off`.

`createDefaultHostConfig` now returns these keys from the artifact, so that
start builds the services as a start in the project directory does. The
`OS_APP_NAME`, `OS_EMAIL_*` and `OS_SMS_*` variables still win.

**BREAKING** for a server started this way whose artifact names a mail provider
and gives it no way to deliver, for example `email: { provider: 'resend' }` with
`OS_EMAIL_API_KEY` unset. Before, that start used the default provider, which
records mail and delivers none. Now, when the stack lists `email` in `requires`,
it stops with the message a start in the project directory already gives;
otherwise it starts without the mail service and prints that message. Set the
variable the message names, or `OS_EMAIL_PROVIDER=log` where no mail should be
sent. A `push` block the platform refuses, such as one with a secret written
inline, stops a stack that requires `push` in the same way.

A start in the project directory is unchanged: it reads these keys from the
project's own config, never from the compiled artifact beside it.
