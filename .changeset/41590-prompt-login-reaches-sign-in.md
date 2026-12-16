---
'@objectstack/plugin-auth': patch
'@object-ui/console': patch
---

fix(auth): an OIDC sign-in request with `prompt=login` shows the sign-in form, even to a browser already signed in as another account

Clause-②: no
Metadata-protocol: none

A client that sends `/oauth2/authorize?…&prompt=login` asks the provider to sign the person in again. Two things stopped that from happening when the browser already held a session:

- **The host's environment-access gate judged the old session first.** On a cloud-managed provider the gate refused a session of the wrong account before the provider read `prompt`, so the person was sent back to the client refused instead of to the sign-in page. A request whose every `prompt` names `login` now goes to the sign-in page unjudged: the provider hands out no code on that pass. The pass that does hand out the code, after the new sign-in, carries no `prompt=login` and is judged as before. A request that also names `request_uri` or `request` is judged as before.
- **The Console sign-in page replayed the request at once.** With a session present it sent the signed request straight back to the provider, `prompt=login` still in it, and the provider sent it back: the page and the provider bounced and the form never showed. The page now shows its form while the session is older than the signed request (the provider's `ba_iat` stamp, compared with when the session was created, both on the server's clock), and replays the request with `login` taken out of `prompt` once a newer session exists — after the form's sign-in, or after a social or SSO sign-in that comes back to the page.

A request without `prompt`, or whose `prompt` does not name `login`, is handled exactly as before. Nothing an author can write changes.
