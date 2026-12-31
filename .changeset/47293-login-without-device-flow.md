---
"@objectstack/cli": patch
---

fix(cli): `os login` asks for email and password on a server that has no browser sign-in

Clause-②: no
Metadata-protocol: none

`os login --url http://localhost:3000` ended in `Device request failed (404): Not Found` on a server started with `os dev`, because the browser sign-in for the CLI (`plugins: { deviceAuthorization: true }`) is off by default. In a terminal, `os login` now says that the server does not offer it and asks for the email and the password.

With `--json` it still asks nothing: it writes one record that names `--email` and `--password`, and exits 1. A server that offers the browser sign-in is signed in to as before, and an address that does not answer as an ObjectStack server gets the same error as before and is never sent a password.

The password prompt now takes a pasted password whose last character is Enter, where it used to keep waiting, and it no longer shows a password that is pasted the moment the prompt appears.

Nothing to migrate.
