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
otherwise it starts without the mail service and prints that message, and a
password reset is answered as before while only the log says that no mail left.
Set the variable the message names, or `OS_EMAIL_PROVIDER=log` where no mail
should be sent.

Mail can also begin to leave. A server whose artifact names `resend`, `postmark`
or `smtp`, whose environment already holds the key or the host, and which leaves
`OS_EMAIL_PROVIDER` unset, recorded its mail; it now sends it from the first
start. `OS_EMAIL_PROVIDER=log` keeps the old behaviour.

Push can change its route. A server bound to the cloud whose artifact names the
direct transport sent through the hosted relay; it now sends direct. Set the
environment variable each `credentialRef` names: an unset one does not stop the
start, and the pushes fail when they are sent. A `push` block the platform refuses, such as one with a secret written
inline, stops a stack that requires `push` in the same way.

The `email` and `sms` blocks are read through the stack schemas, so an artifact
with a block `defineStack` refuses (`os build` writes none) stops this start,
whatever `requires` lists. When the environment supplies the SMTP host, user or
password, the artifact's `secure` is not used, nor its `port` beside a host from
the environment: TLS is required unless `OS_EMAIL_SMTP_SECURE=false`.

A start in the project directory is unchanged: it reads these keys from the
project's own config, never from the compiled artifact beside it.
