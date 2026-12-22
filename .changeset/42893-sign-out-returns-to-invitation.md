---
"@object-ui/auth": patch
"@object-ui/app-shell": patch
"@object-ui/console": patch
---

Signing out of the wrong account on an invitation comes back to that invitation when the sign-out goes through an identity provider (objectstack#42893).

Clause-②: yes (widening)
Metadata-protocol: none

- `useAuth().signOut` and the auth client's `signOut` accept `{ returnTo }` (the new exported type `SignOutOptions`): the page the person who signs in next goes on to, when the sign-out leaves the app through the identity provider's logout. It is an in-app path without the SPA basename, such as `/accept-invitation/ID`; anything else is dropped. The address sent to the provider does not change, since a provider redirects only to an address registered with it: the tab keeps the path for at most ten minutes and reads it once.
- `useAuth()` serves it on the return as `signOutReturnTo`, with `clearSignOutReturnTo()` for the page that takes it over. The sign-in pages open with it as `?redirect=`, and the Console's root goes to it after a sign-in through `afterSignOut: 'identity-provider'`.
- **Sign out and switch account** on the accept-invitation page passes its own address. The one-step link in the invitation mail is not kept across the trip: the person signs in or signs up, then accepts.
- A sign-out without `returnTo` sends and returns as before.
