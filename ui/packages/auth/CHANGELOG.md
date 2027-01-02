# @object-ui/auth

## 19.2.0

### Patch Changes

- 3386793: refactor(console): the record form, the object data page and the position delete no longer read the retired tenancy posture `group`
  
  Clause-②: no
  Metadata-protocol: none
  
  A server refuses to start with the posture, so no page showed these any more: the "Creates in …" badge on a new record, the organization column on an object's data page, and the reading of several organizations when a position is deleted. Under `single` and `isolated` every page is as before.
- 43c1aae: fix(console): a refused phone sign-in reads in the user's language
  
  Clause-②: no
  Metadata-protocol: none
  
  - Signing in with a phone number and a wrong password showed "Invalid phone number or password" in English in every language. It now shows a translated sentence, with the same advice on the pause and on resetting the password as an email sign-in.
  - A verification code entered for a number no account holds also reads in the user's language.
  - `createAuthClient` gives these two errors a `code`: `INVALID_PHONE_NUMBER_OR_PASSWORD` and `PHONE_NUMBER_NOT_EXIST`.
- 81a66a5: feat(auth): the register page can show the application a visitor came to get
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - `features.signUpOffer` on `GET /api/v1/auth/config`, and the host option `AuthManagerOptions.signUpOffer` behind it, take an optional `application`: a `heading` (at most 80 characters), and optionally a `tagline` (at most 160) and an https `iconUrl`. The host resolves the words in the request language.
  - With an `application`, the Console's register page is a two-column card on a wide screen: the icon, heading, tagline and the offer's lines on the left, the form on the right. On a phone it is one centred column. The brand row above the card goes, and the footer says "Powered by" and the product name. An icon that does not load is left out.
  - Without an `application`, and for an invitation sign-up or a deployment's first owner, the page keeps its layout.
  - `RegisterForm` takes `hideHeader`, for a page that draws its own heading.
  - The password placeholders on the register form are shorter in every language, so a phone no longer cuts them off.
- 3b1dfa9: Signed in and offline, a reload says "No network connection" with Retry, and the page opens by itself when the network is back. Before, it waited about a minute and then went to a sign-in page that could not load. A server that does not answer for a minute is named in place too. A refused session still goes to the sign-in page. `useAuth()` has two new members, `sessionReadFailure` and `retrySessionRead`; an `AuthGuard` with a `loadingFallback` keeps showing it while `sessionReadFailure` is set. The `AuthState` that `onAuthStateChange` receives carries `sessionReadFailure` too: with it set, `isAuthenticated: false` is not a sign-out.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [c3d6cf3]
- Updated dependencies [4faf763]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [8296b7c]
- Updated dependencies [2a8516c]
- Updated dependencies [1e512c5]
- Updated dependencies [05f40d8]
- Updated dependencies [8296b7c]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [1bfadf1]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [bad4860]
- Updated dependencies [fef6f8c]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [dac45cc]
- Updated dependencies [6df145f]
- Updated dependencies [479b934]
- Updated dependencies [14cb1d3]
- Updated dependencies [75a9c93]
- Updated dependencies [5b2dc44]
- Updated dependencies [1998006]
- Updated dependencies [27aab87]
- Updated dependencies [cfbcd7e]
- Updated dependencies [b81fad2]
- Updated dependencies [69e679e]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [c661630]
- Updated dependencies [dbe23c6]
- Updated dependencies [c9bb544]
- Updated dependencies [8a95139]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [449258f]
- Updated dependencies [ee53bc9]
- Updated dependencies [774578e]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [941f36d]
- Updated dependencies [65d1718]
- Updated dependencies [4d92e6c]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [5c4bd90]
- Updated dependencies [f20ca08]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [7548772]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [df901f7]
- Updated dependencies [60618ea]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [fdbb6d1]
- Updated dependencies [5d9cac5]
- Updated dependencies [1d26d97]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [9aff31d]
- Updated dependencies [524c8da]
- Updated dependencies [c446666]
- Updated dependencies [81a66a5]
- Updated dependencies [dd23f16]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
  - @objectstack/spec@19.2.0
  - @object-ui/types@19.2.0

## 19.1.0

### Minor Changes

- ffe79a2: feat(auth): an OIDC sign-in provider may declare `iconUrl`, drawn on its sign-in button
  
  Clause-②: yes
  Metadata-protocol: added
  
  An `oidcProviders` entry (`OidcProviderConfig`) may now carry `iconUrl`, an absolute image URL (for example an `https:` URL or a `data:` URL of an SVG). `GET /auth/config` serves it unchanged on that provider's entry in `socialProviders` (`AuthProviderInfo.iconUrl`), and the sign-in button draws it at 16 px in place of the default mark. A provider without it, and every built-in social provider, is served and drawn exactly as before; an image that fails to load falls back to the default mark.
  
  ```ts
  oidcProviders: [
    {
      providerId: 'corp_sso',
      name: 'Corp SSO',
      clientId: '…',
      clientSecret: '…',
      discoveryUrl: 'https://idp.example.com/.well-known/openid-configuration',
      iconUrl: 'https://idp.example.com/mark.svg',
    },
  ],
  ```
  
  A value that is not an absolute URL (an icon name, a relative path) is refused. Nothing to migrate.
- c02db7d: feat(plugin-auth,app-shell): the console draws a screen watermark where the server puts one on the session
  
  Clause-②: yes (widening)
  Metadata-protocol: added (`SessionSchema.screenWatermark`, a key of the session answer)
  
  The console can repeat the signed-in person's name, account and the time faintly over every signed-in page, so a screenshot or a photo of the screen can be traced. The open edition has no switch for it and never shows it: nothing changes in an open deployment.
  
  - **`IScreenWatermarkService`** (`@objectstack/spec/contracts`, registered as `screen-watermark`) says whether one organization's sessions show the mark. The open edition registers none.
  - **`GET /auth/get-session`** carries `session.screenWatermark` (`{ name?, account }`) while that service says yes. The account is the person's email, else their phone number with its middle digits starred (`138****5678`), else the last eight characters of their user id. A generated placeholder address is never shown. In an impersonation session the mark names the administrator who started it.
  - **The mark** takes no clicks, is hidden from screen readers and from print, and lies over dialogs and fullscreen views. The sign-in page and public forms have none. It deters and helps trace; it prevents nothing, and nothing may rely on it as an access control.

### Patch Changes

- 83b3d03: perf(ui): the console's packages read zod-free spec helpers from `@objectstack/spec/browser-safe`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **New on `@objectstack/spec/browser-safe`** (re-exports only, each already declared in a zod-free module and the same object its home subpath serves): `isCustomizationPackage`; the field value-type families `BOOLEAN_VALUE_TYPES`, `SINGLE_OPTION_TYPES`, `CALENDAR_DATE_TYPES`, `CLOCK_TIME_TYPES`, `COMPUTED_VALUE_TYPES`, `FILE_REFERENCE_TYPES`, `INSTANT_TYPES`, `STRING_VALUE_TYPES`; `isExtensionFieldName`, `BASE_FIELD_DISPLAY_WHITELIST`, `resolveFieldHistory`; `BUILTIN_MEMBERSHIP_ROLE_OPTIONS`; `PAGE_TEMPLATE_OPEN_GRID`, `EXPRESSION_BINDABLE_TEXT_KEYS`, `formExplicitlyWithdraws`; `recordChangeTriggerHookEvents`; `getMetadataCreateSeed`; `isPublicFormServedField`; and the list-view grouping helpers `compileListViewGroupRowsQuery`, `COLUMN_SUMMARY_AGGREGATION`, `LIST_VIEW_GROUP_COUNT_ALIAS`, `columnSummaryAlias`, `columnSummaryNodeFunctions`, with the `QueryInput` type the last of them returns a query of. The entry's built graph still links no `zod`.
  - **ui imports switched.** 160 ui source files whose every spec value import is served by `./browser-safe` now take those values from it (type imports stay on their home subpaths as `import type`). Same objects, so no behaviour changes; a file no longer reaches a protocol subpath's schema graph through a plain helper.
  - No schema, parse, accepted value, default or refusal text changes.
- 3018e1d: Account and sign-in pages from the owner walkthrough (#40303), and the invitation page's brand colour (#40877):
  
  - Profile: saving your name, applying a cropped photo and removing the photo each show a success toast, like every settings form.
  - Invitation page: names the person who invited you by their name (from the public invitation preview), falling back to their email.
  - Invitation page: takes the brand colour set in Setup › Branding as its primary colour, the same rule as the sign-in pages, so the colour no longer changes at set-password. `@object-ui/app-shell` now exports that rule (`authBrandPrimary`, `AUTH_BRAND_PRIMARY_CLASSES`, `servedAuthBrandPrimaryProps`); the console's sign-in layout reads it from there.
  - Register page with self sign-up closed: the title reads "Registration is by invitation" instead of "Create an account" (new key `auth.register.byInvitationTitle`).
  - Forgot-password page on a deployment that sends no mail: says so before you submit, instead of promising a link.
  - New keys `profile.avatar.updated` and `profile.avatar.removed`.
  
  Clause-②: yes (widening: new `@object-ui/app-shell` exports and new i18n keys)
  Metadata-protocol: none
- b39923a: fix(console): an invitee who reopens an invitation they already accepted sees they joined, with a way in
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The console's accept-invitation page now reads the server's `409 INVITATION_ALREADY_ACCEPTED` answer by its code. It says the invitation was already accepted and that the invitee joined the organization, by the name the answer carries, with an "Open organization" button. The button makes that organization the active one and opens the console root, the same way Continue does after accepting.
  
  Before, the page showed its generic "This invitation has already been used, has expired, or was revoked" sentence. Every other refusal reads as before, including the not-found answer for an unknown, expired or revoked invitation, or one whose recipient has since left the organization.
  
  `@object-ui/auth` now carries `organizationId`, `organizationName` and `organizationSlug` from a refusal's body on the thrown error, as strings only. `@object-ui/i18n` adds the three new strings in every shipped language. No prop or metadata changed. Nothing to migrate.
- 7e95101: feat(auth): the sign-in page continues into an administrator's forced password change, so the temporary password is typed once
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A person whose administrator created or reset their account with a temporary password used to sign in with it and then meet a full-screen form that asked for the same temporary password again. Now `LoginForm`, after a password sign-in, reads the session once; when it reports `PASSWORD_RESET_REQUIRED` the form asks for the new password (twice) right there and sends the password just typed as the current one, to the same change-password endpoint. The server's rule is unchanged: a password change still proves the current password.
  
  - The password just typed is held in memory for that step only. It is dropped when the change succeeds, when the person chooses "Sign out instead", and when the page is left, and it is never written to browser storage.
  - The step's checks and refusals read as the full-screen form's do: matching passwords, the served length rule, a new password different from the temporary one, and the same sentences for a wrong current password and a length refusal.
  - Everyone who reaches the posture another way keeps today's full-screen form: someone coming back later, signing in another way (single sign-on, a verification code), or with two-factor sign-in on. An expired password is not this step either.
  - `LoginForm` calls `onSuccess` once the session has been read, and after a forced change once it has been made. A host that reacts to the session instead of `onSuccess` can follow the sign-in through the new `onSignInStepChange` prop and hold its own work until the form lets go. The console's sign-in page does this.
  - `LoginFormLabels` gains the `forcedPasswordChange*` members, and `@object-ui/i18n` carries their `auth.login.*` keys in every language.
- cbb1894: Clause-②: yes (widening)
  Metadata-protocol: none
  
  The console follows a leave of the active organization without a reload. A
  metadata action that posts better-auth's `organization/leave`,
  `organization/delete` or `organization/remove-member` over the data lane now
  reports a possible move of the active organization, as `create`, `set-active`
  and `accept-invitation` already did. The provider reads the session and the
  organization list once: the list drops the row that went, and when the
  session's own `activeOrganizationId` says the server holds no active
  organization any more, the console drops its own too (the account footer, the
  `X-Tenant-ID` stamp and the member row with it), exactly what the next full
  load would show. A session answer without that field moves nothing.
  
  The same report is now raised for a click that runs through the action door
  (`POST /api/v1/actions/OBJECT/ACTION`), the road a declared `type: 'api'`
  action such as Leave Organization or Set Active takes: when the door call
  succeeds and the declared target is one of those six endpoints, the console
  rereads the session as it does for a direct call. For that, `@object-ui/auth`
  now exports `ACTIVE_ORGANIZATION_MOVING_ENDPOINTS` (the one list of those
  endpoints), `movesActiveOrganization(url, method)` (its matcher) and
  `notifyActiveOrganizationMayHaveMoved()` (raises the report; emit-only, the
  emitter stays package-internal).
- f53f5a6: feat(console): a Linked Accounts page where a person links and unlinks their own sign-in methods
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The Account app's Linked Accounts entry now opens a page instead of the `sys_account` list (framework ADR-0166 D5). It lists every way the signed-in person can sign in:
  
  - Their password, shown as "Password". It is not a linked account, so it has no Unlink button; the password is managed on the profile page.
  - Each identity linked to their account, with an Unlink button. Unlinking asks first, naming the method and the account. The last way in is not offered. A session older than the server's fresh age is asked to sign in again, and the page says nothing changed.
  - Each sign-in method the deployment serves that they have not linked, with a Link button. Linking goes to that service to confirm and comes back to the page, whether it was linked or refused. A refusal is said on the page.
  
  The page also reads `?link=<provider id>`. It asks the person whether to link that method, and the link starts only when they press the button. An empty `?link=` points at the list. A method the deployment does not serve says no link was started, and the value is not shown.
  
  A sign-in refused with `signup_disabled` (the method is linked to no account here and signing up through it is off) now has its own sentence on the login page. When the address names a method the deployment serves, the sentence names it, and after the person signs in another way the console takes them to Linked Accounts to link it. When that method is the only way in, the sentence says to ask an administrator.
  
  `@object-ui/auth` adds `listLinkedAccounts`, `unlinkAccount` and `linkSocialAccount` to the client and the auth context (optional members, supplied by `createAuthClient`), the `LinkedAccount` and `LinkSocialAccountOptions` types, `CREDENTIAL_PROVIDER_ID`, `LINK_PROVIDER_PARAM` and `refusalReturnURL`. `SocialSignInButtons` now sends a refused sign-in back with the pressed provider as `?link=`. `@object-ui/i18n` adds the page's copy and the three `signup_disabled` sentences in all eleven language packs.
- 4d9adbb: perf(console): the organization list, the active member row, the auth config and the caller's regional defaults are asked at parse time on a full load
  
  Clause-②: no
  Metadata-protocol: none
  
  On a full reload of a signed-in console these reads left only after the first wave of boot reads had answered and the console had rendered far enough to ask, a whole extra round trip on a slow link. They need nothing from that wave, so `index.html` now asks them during parse, beside the existing early reads, and the console adopts each answer instead of asking again:
  
  - **`GET /api/v1/auth/organization/list`, `GET /api/v1/auth/organization/get-active-member` and `GET /api/v1/auth/config`** go into the existing early-read slot, spelled as the auth client's bearer fetch sends them, and that fetch now adopts a matching read under the same rules `createAuthenticatedFetch` already applies (same URL and headers, once, within a minute, never across a signed-out session). The member row is asked only when an active organization is stored, and is dropped unless the session names that same organization. The config is asked on the shell's routes.
  - **`GET /api/v1/auth/me/localization`** leaves at parse time on every signed-in boot, not only a device's first visit. With a stored language choice it states the language the console booted in and leaves at once; otherwise it waits for discovery, as the first-visit read always did. `LocalizationFetchProvider`'s first attempt takes it when it is the same request, and asks again at once if it failed.
  
  Anything that differs costs the console one request of its own, never a different answer. Storage usage and the preference rows are still asked by the console: the first waits on the admin answer, the second on the keys the mounted surfaces need.
- 1ed43a2: Signing out of the wrong account on an invitation comes back to that invitation when the sign-out goes through an identity provider (objectstack#42893).
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - `useAuth().signOut` and the auth client's `signOut` accept `{ returnTo }` (the new exported type `SignOutOptions`): the page the person who signs in next goes on to, when the sign-out leaves the app through the identity provider's logout. It is an in-app path without the SPA basename, such as `/accept-invitation/ID`; anything else is dropped. The address sent to the provider does not change, since a provider redirects only to an address registered with it: the tab keeps the path for at most ten minutes and reads it once.
  - `useAuth()` serves it on the return as `signOutReturnTo`, with `clearSignOutReturnTo()` for the page that takes it over. The sign-in pages open with it as `?redirect=`, and the Console's root goes to it after a sign-in through `afterSignOut: 'identity-provider'`.
  - **Sign out and switch account** on the accept-invitation page passes its own address. The one-step link in the invitation mail is not kept across the trip: the person signs in or signs up, then accepts.
  - A sign-out without `returnTo` sends and returns as before.
- 66e358a: fix(console): an open dialog keeps what was typed when the session renews, and opens at its final width
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An open create or edit dialog could go blank while someone was typing in it. When any API answer carried a renewed session token, the console read the session again, treated the unchanged person as a new one, reloaded their organization list and redrew the whole page, so the dialog came back empty. A renewal for the same person now leaves the page as it is. A person whose fields changed, or a different person, is still taken as before.
  
  The New and Edit dialogs, and a create or edit an action opens, also opened narrow and widened a moment later on any object with more than six fields, because the dialog counted its fields only after reading the object's definition. The console already holds that definition when it opens the dialog and now hands it over, so the dialog has its final width from the first paint. `ModalForm` gains an optional `objectDef` prop for this; a host that does not pass it sees no change. No metadata changed. Nothing to migrate.
- 614322a: fix(plugin-auth, console): the refusal of a default password is shown in the reader's language
  
  Clause-②: yes (widening) — widened face: `details.cause: 'dev_seed_password'` on two plugin-auth refusals; `refusalText` and `refusalSentence` exported from `@object-ui/auth`; two new keys in `@object-ui/i18n`, `auth.login.errors.defaultPasswordChoice` and `auth.login.errors.defaultPasswordSignIn` (its TranslationKeys and all eleven locale packs)
  Metadata-protocol: none
  
  A server outside development mode refuses the development seed password, when someone signs in with it and when someone chooses it. The console showed the server's English sentence for both in every language, because each refusal shares its error code with others.
  
  Both refusals now carry `details: { cause: 'dev_seed_password' }` beside their unchanged status, code and message. The console reads that cause and shows a localized sentence in all 11 languages: on sign-in and the forced password change that follows it, sign-up, forgotten and reset password, set password, first-run setup, an invitation accepted with a new password, the expired-password screen and the profile page. A client that reads only the code sees no change.
  
  `refusalText(error, messages)` and `refusalSentence(error, messages)` are now exported from `@object-ui/auth`: they look up `CODE:cause` first, then `CODE`. The phone sign-in, phone reset and one-step invitation calls of its client now carry the refusal's `details` on the thrown error, as the other calls already did.
- 1488b8e: docs(auth): the description of `AuthProviderOptions` no longer points at a spec type that is gone
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/spec` retired its `AuthProviderConfig` type, so the comment on `AuthProviderOptions` now says which versions used that name. No type and no behaviour changes.
- 5e4bbec: fix(console): a server that is still starting no longer signs the person out
  
  Clause-②: no
  Metadata-protocol: none
  
  Opening the console asks the server whether the stored sign-in is still good. A server that was starting answered 503, and the console read that as a refusal: it removed the sign-in and opened the sign-in page. Now a 5xx, 408 or 429 answer, a network error, and no answer within 10 seconds keep it. The loading screen stays while the console asks again, for about a minute, and nothing is shown as signed in before the server confirms it. A 401, any other refusal, and a 200 that names no user still remove the sign-in, on the later checks too.
- a7632e3: fix(auth, console): a person whose account is refused twice at sign-in reads why instead of getting the sign-in form again and again
  
  Clause-②: no
  Metadata-protocol: none
  
  Under direct sign-in, an identity provider can refuse an account that is not a member of the environment's organization, for example after the person was removed from it. The page sends that person to the provider's sign-in form once, so they can choose another account, and stops on the reason when the account is refused again. On a browser that had held a session, it never stopped: the tab's note that the form had been shown was swept away with the ended session's data before the page read it, so every refusal looked like the first, until the sign-in limit answered "too many sign-ins".
  
  The note now survives that sweep. It holds `1` and nothing about a person, and a sign-in that works drops it, so a later refusal in the same tab goes to the sign-in form once again.
- 49d76c6: fix(auth): the console shows an organization's new name after a rename, without a reload
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  After Rename Organization or Edit Organization, the account row at the foot of the sidebar, the organization switcher and the phone's top bar kept the old name until a reload. They now follow at once. The same holds for a new logo or slug.
  
  A successful better-auth `organization/update`, posted by a metadata action over the data lane or through the action door, now reports that an organization's details may have changed. So does a declared action that ran through the action door on a `sys_organization` record, declares `refreshAfter: true` and calls a route outside `/api/v1/auth/`: a deployment that renames through a route of its own. The auth provider answers the report with one read of the organization list and copies the name, slug and logo onto the organizations it holds. It adds and drops none, does not change which organization is active, and reads neither the session nor the member row again. Any other action sends no extra request.
  
  The provider's member row is now keyed on the active organization's id, so new details of the same organization no longer read it again.
  
  New exports of `@object-ui/auth`: `changesOrganizationDetails(url, method)`, which matches `organization/update`, and `notifyOrganizationDetailsMayHaveChanged()`, which raises the report (emit-only).
- d2a348a: fix(ui): in Arabic, the controls inside an input box stand at the end of the text
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The full-screen button and the character counter of a long text stand on the left of the box, where the text ends. They lay over the first letters.
  - The eye of a password, the percent sign and the buttons of a date or time stand on the left too. They stood on the right, before the text.
  - The sign of a currency and the magnifier of a search box stand on the right, where the reading begins, with room for them. They stood at the far end.
  
  A left-to-right console looks the same as before.
- 30643f2: In a right-to-left language such as Arabic, more of the console keeps its spacing on the side it is read from: icons stand clear of their labels, counts and buttons move to the end of their row, a search box keeps its room under the magnifier, and the dots of an approval's history sit on their line. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- ea93364: In a right-to-left language such as Arabic, text starts on the right in more places: menu entries stand beside their icons, and so do names in lists and buttons. A written arrow ("old → new", previous and next article, "View all") points the way the person reads, a note behind a name keeps its gap, the line between two panes is on the side where they meet, and code keeps its left-to-right order. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- 656b4c1: fix(console): lists, field controls and record pages say in the reader's language what they said in English
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  These texts were written in English for everyone. They now come from the language packs, in every language the console ships. A component used without a language provider keeps its English.
  
  - **Lists.** Naming, adding and removing a filter tab, a filter bar with no field, the bar of selected records outside the grid, the row height button, the names of the cells of an import preview, the gallery's loading line, and the notice of a list the reader may not see.
  - **Field controls.** Location, signature, QR code, tags, picked people and capabilities, the default title of the record picker, and the word a list cell shows for a stored vector or grid. The read-only QR code button now reads "Show QR code", as the editable one was already named. The two buttons of the location control wrap on a narrow screen, where the longer German words ran out of the card.
  - **Record pages.** The notices of a block the reader may not see, an empty history, the count of fields a new record filled in, and the send button of a reply.
  - **Pages around them.** A block that failed to draw or is still loading, an action that failed without a reason, the dismiss button of a notification, a shared record's banner, and the login sentence for an email domain with no SSO provider. `LoginForm` takes that sentence as the new optional label `ssoNoProviderText`, and shows it in place of the server's English answer for such a domain.
  - **Studio.** The words around an item's history, layers, details drawer, type actions, Quick Find and filter bar editor, in Chinese. Studio itself speaks English and Chinese, so other languages read English there, as in the rest of Studio.
  
  Some English changes with it:
  
  - The row height button writes "Compact" and "Extra tall" instead of the stored `compact` and `extra_tall`.
  - A block or a page that is still loading reads "Loading…" without its technical name, the gallery reads "Loading records…", and loading lines end in `…` instead of three dots.
  - The bar of selected records reads "3 selected" as the grid's does, and one character of a QR code is counted in the singular.
  - A gallery record opens under the title "Record Detail" instead of "Gallery Item", and the record picker is titled "Select record" instead of "Select Record".
  - An action chain that failed without a reason reads "Action failed" instead of "Chain failed".
  - In Studio, the lock badge no longer names a decision record, and the button of the details drawer reads "Open full page".
  
  Nothing to migrate.
- be1d933: fix(auth, console): the auth client's requests state the language chosen in the console, not the browser's
  
  Clause-②: no
  Metadata-protocol: none
  
  The auth client's requests carried the browser's `Accept-Language`. In a Japanese console on an English browser, a refusal the page has no words of its own for, such as a new password that was used recently, was shown in English. Every request `createAuthClient` sends to an API path now states the language on `<html lang>`, by the same rule `createAuthenticatedFetch` follows: an `Accept-Language` the caller set stays, and a page that names no language adds no header. A language switch applies from the next request.
  
  Whatever else the server words from a request's language on these routes follows too: a reset or verification mail to a person who has saved no language of their own, and the texts a host puts in the public auth config.
  
  The console's early boot reads of the organization list, the member row and the auth config state the same language, so the boot sends as many requests as before.
- 2518f79: fix(auth): a session read that nobody answered no longer signs the person out
  
  Clause-②: no
  Metadata-protocol: none
  
  The console reads the session again while you work, for example when the server renews the session token. When that one read met a network failure or a server that could not answer (`5xx`, `408`, `429`), the console showed the sign-in page, although the session was still valid. What you were typing was lost, and so was a secret that is shown only once.
  
  Now you stay on the same page. The console asks again by itself until the server answers, and that answer decides: an ended or revoked session still opens the sign-in page. If nobody answers and the stored token is of another session, for example because an impersonation started or stopped, the sign-in page still opens.
  
  Every session read now gives up after 10 seconds, as the one at page load already did, and counts as "nobody answered".
  
  A `200` answer to the session read that is not JSON, such as a network's own sign-in page, also counts as "nobody answered". A JSON answer that names no user counts as "no session". Both used to leave the console signed in with no user. Nothing to migrate.
- 5afbfef: fix(ui): the lines of a document remember which columns a person switched on
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A column that starts hidden (`defaultHidden`) and is switched on in the "Columns" menu of a document's lines is there the next time a document of that kind is opened: in the create form, in the edit form, in the edit state of a record page and in a `record:line_items` panel. Switching it off again is remembered too. Before, the choice was gone as soon as the form closed.
  
  The choice is kept in this browser, for the parent object and the relationship of the lines, as a list keeps its column widths: it stays when the person signs out, and a different person signing in on the same browser clears it. A remembered column that is gone, or that no longer starts hidden, is skipped. A column whose `visibleWhen` is false stays away and comes back with its choice. A print page draws the columns of its author, whatever was switched on.
  
  `GridField` of `@object-ui/fields` takes a new optional prop, `linesOf`: the parent object, the child object and the relationship field its choice is remembered for. Without it the choice lasts until the grid is closed, as before.
- 9bf5f38: fix(console): sign-in pages go on only to a path inside the app, and a password change signs out the other devices
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The Console's sign-in, sign-up and set-password pages, and the callbacks they hand to single sign-on and email verification, now read the address to go on to by one rule: a path inside this app. Any other address goes to the Console home. `@object-ui/auth` exports that rule as `isInAppPath`, for a host that builds its own sign-in page.
  
  The change-password form on the profile page, the forced change at sign-in and the expired-password screen show a **Sign out other devices** box. It is ticked to start with, and the change then ends the account's other sessions. Clear it to keep them for that change. The person stays signed in, in the organization they were working in. `LoginFormLabels` gains the optional `forcedPasswordChangeSignOutOthersLabel`, and the locale packs gain the box's label under `auth.login` and `auth.passwordChange`.
  
  No metadata changed. Nothing to migrate.
- e14bd11: fix(console): the invite dialogs stop saying no email goes out once mail is set up, without a reload
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An administrator who sets up mail in Setup and then opens Invite User (or Resend Invitation) in the same tab now sees the dialog without the "no email will go out" notice. Before, the notice stayed until the page was reloaded: the console read the deployment's auth config (`features`) once per signed-in stretch, so a change the server already served did not reach the action predicates and notices.
  
  - `@object-ui/auth`: `AuthClient` gains an optional `refreshConfig()`, which drops the cached `GET /config` answer and reads it again; the client from `createAuthClient` implements it. `AuthContextValue` gains an optional `refreshAuthConfig()`: it resolves with the new answer and gives `getAuthConfig` a new identity, so every effect keyed on it reads the new answer. A hand-built client or context without them keeps working as before.
  - `@object-ui/console`: the settings page calls `refreshAuthConfig()` after every successful save, clear or action, on any namespace (the sign-in doors and other served flags move the same way). A failed re-read keeps the answer the console holds. A load or a refused save reads nothing new.
  
  Nothing to migrate.
- e3f5050: chore(ui): the Console and the `@object-ui/*` packages are licensed under Apache-2.0
  
  Clause-②: no
  Metadata-protocol: none
  
  The packages under `ui/` move from MIT to Apache-2.0, the license of the rest of the repository. Versions already published under MIT stay under MIT. Each package ships the Apache-2.0 text as `LICENSE` and keeps the earlier notice as `LICENSE-MIT`. Plugins that `create-plugin` scaffolds are not affected: the author still picks the license.
  
  The Vercel AI Elements files in `@object-ui/plugin-chatbot` are now marked Apache-2.0 with Vercel's copyright line. They were marked MIT by mistake: the upstream license was already Apache-2.0 when they were copied.
- Updated dependencies [4c6923d]
- Updated dependencies [11a513d]
- Updated dependencies [815d00e]
- Updated dependencies [b08059b]
- Updated dependencies [3342d36]
- Updated dependencies [815d00e]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [c584bcc]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [1180845]
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [d64c775]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [37ac366]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [4f02fdf]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [0a131f8]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [35b28d6]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [4bdc4d4]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [63c1d06]
- Updated dependencies [4871475]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [a9f5739]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [b6832cf]
- Updated dependencies [b3f4664]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [049557b]
- Updated dependencies [038dc88]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [7ad933a]
- Updated dependencies [da5a795]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [a9ed809]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [84cf907]
- Updated dependencies [74f3d3a]
- Updated dependencies [0403382]
- Updated dependencies [5092b5b]
- Updated dependencies [6abe06b]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [509c0a0]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [099fb6a]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [048f5b5]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [ed6e7b7]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [7501e72]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [9b3088c]
- Updated dependencies [d343cb9]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [014117c]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [8627dfd]
- Updated dependencies [e32ed74]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [66abe4e]
- Updated dependencies [dc975f3]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [fb94413]
- Updated dependencies [f4c32f6]
- Updated dependencies [bc20a7d]
- Updated dependencies [87ca4a4]
- Updated dependencies [ae0cffa]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [feee648]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [87a283c]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [4b8ffc9]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [44a1375]
- Updated dependencies [5ee600a]
- Updated dependencies [e5cc244]
- Updated dependencies [10f8e9b]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [758efbb]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [648304f]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [b85dbe4]
- Updated dependencies [11090b8]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [7ecd1bd]
- Updated dependencies [60f46a9]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [7e8d62c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [17281cc]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [d25f662]
- Updated dependencies [5204657]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [e3af294]
- Updated dependencies [110d6b7]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [75061c3]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [12031a3]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [166fd66]
- Updated dependencies [08b775b]
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [6c6b627]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [6b79e2c]
- Updated dependencies [f0b1db5]
- Updated dependencies [785186a]
- Updated dependencies [c8334ee]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [6c463cc]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [08b245e]
- Updated dependencies [1b80e58]
- Updated dependencies [e6e5da5]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [5998194]
- Updated dependencies [e3edde2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [ef788eb]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [5810116]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [f34e5d5]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [93afcf2]
- Updated dependencies [9aee2ff]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [6d64f5b]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [b689ef7]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [17b8548]
- Updated dependencies [11a7f80]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [f8a9cc7]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [28417c3]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [eff7a8b]
- Updated dependencies [0286028]
- Updated dependencies [11ecb86]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [8b5c059]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [8b483f5]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [6968906]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [2b9d152]
- Updated dependencies [1567efd]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [358e113]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [8a31f1f]
- Updated dependencies [afc34f6]
- Updated dependencies [dca9a4d]
- Updated dependencies [ab7c0ab]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [1dfc827]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [1a34dfc]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [7f32622]
- Updated dependencies [db66fab]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [6e13de7]
- Updated dependencies [de8761b]
- Updated dependencies [f02985c]
- Updated dependencies [8773344]
- Updated dependencies [e4cf0a2]
- Updated dependencies [c34b261]
- Updated dependencies [407c63b]
- Updated dependencies [ffabac8]
- Updated dependencies [0429a0e]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [12f5b63]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [2cdd524]
- Updated dependencies [40cbb80]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [3bc66f3]
- Updated dependencies [8e79fa6]
- Updated dependencies [84f4919]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [1061c61]
- Updated dependencies [b1c9ff5]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [be512ee]
- Updated dependencies [c0a96ed]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [3357a24]
- Updated dependencies [75a4ac5]
- Updated dependencies [8f637fe]
- Updated dependencies [a214433]
- Updated dependencies [c087a03]
- Updated dependencies [c12fbdd]
- Updated dependencies [35d0ed2]
- Updated dependencies [ed0c118]
- Updated dependencies [617d557]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [a26f3ff]
- Updated dependencies [83f3f17]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [0e91235]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [a9cdefb]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [6a318a2]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [f981e0e]
- Updated dependencies [b67adf0]
- Updated dependencies [13d304a]
- Updated dependencies [fdb397f]
- Updated dependencies [b3ed5a8]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [f740ce0]
- Updated dependencies [cb3f246]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [a8c5383]
- Updated dependencies [acf6297]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [ca6b61b]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [9f96835]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [1ce16e4]
- Updated dependencies [f50bca4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [a0b32aa]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [e3f5050]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
  - @objectstack/spec@19.1.0
  - @object-ui/types@19.1.0

## 19.0.0

### Minor Changes

- 1602a49: feat(account-menu): a host that serves its own organization entries says so with `features.hostOrganizationMenu`, and the built-in organization rows and switcher yield
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Who sees it: a signed-in person on a deployment whose host sets the new option, such as the cloud control plane. Every other deployment is unchanged.
  
  - **Before:** the account menu's built-in My Organizations and Create Organization rows, and its organization switcher, yielded only on a cloud-managed environment (`features.cloudManaged`). A host that is multi-organization but not cloud-managed, such as the cloud control plane, could contribute its own My Organizations into `grp_account_menu_organization`, but the menu then showed two, because a contribution cannot remove the platform's rows.
  - **Now:** the host option `AuthManagerOptions.hostOrganizationMenu` (plugin-auth) is served as `features.hostOrganizationMenu` on `/auth/config`. It is always a boolean, `false` unless the host sets it. While it is `true`, the Account app's built-in organization rows are not drawn: their `visible` gains `&& features.hostOrganizationMenu != true`. The menu's built-in organization switcher is not drawn either. The rows the host contributes into `grp_account_menu_organization` are the section.
  - **Package metadata cannot set it.** A package that contributes a row into `grp_account_menu_organization` still only adds it beside the built-in rows, as #39901 states.
  - **Added:** `hostOrganizationMenu` joins the public feature-flag registry (surface `shell`, hide-when-on). So `requiresFeature` on an action, a param or a field group now accepts `hostOrganizationMenu`, and `AuthFeaturesConfigSchema` declares the key.
  - **Release together:** the built-in organization rows fail closed when `/auth/config` does not carry the key, because a predicate naming an absent `features` key withholds the row. Ship `@objectstack/plugin-auth` and `@objectstack/platform-objects` in the same release, as the fixed version group already does.

### Patch Changes

- 5b32625: fix(auth): a cloud-managed runtime's password refusal is shown in the session's language and points at the identity provider's button
  
  Clause-②: yes (widening) — `@object-ui/auth` `ForgotPasswordFormProps` gains the optional `errorMessages`; `@object-ui/i18n` gains `auth.login.errors.managedPasswordSignIn` and `auth.login.errors.managedPasswordReset` in every locale
  Metadata-protocol: none
  
  A cloud-managed runtime refuses the password doors (sign-in, forgot password, reset password, set password) with 409 `RESOURCE_CONFLICT`. Its code never reached the pages. The hosted relay and the set-password route answer in the platform's error envelope, `{ success: false, error: { code, message } }`, which the auth client did not read. Forgot and reset dropped the code where the client threw. So each of those pages showed the server's English sentence or `Auth request failed with status 409`, whatever the language.
  
  - **`@object-ui/auth`.** The client's error builder reads `code`, `message`, `details` and `userMessage` from the envelope's `error` when the flat body has none; a better-auth refusal answers exactly as before. `forgotPassword`, `resetPassword` and `setInitialPassword` now keep the refusal's code and status too. `ForgotPasswordForm` gains an `errorMessages` prop, the same code-to-text map `LoginForm` takes; without it the server's message is shown as before.
  - **`@object-ui/app-shell`.** `signInRefusalMessages` maps `RESOURCE_CONFLICT` to a sentence that says the deployment signs people in through its identity provider and points at its button above the form. The new `passwordDoorRefusalMessages` carries the matching sentence for the forgot, reset and set-password doors, and the package's forgot-password page passes it.
  - **`@object-ui/i18n`.** Two keys, `auth.login.errors.managedPasswordSignIn` and `auth.login.errors.managedPasswordReset`, in every locale.
  - **`@object-ui/console`.** The forgot-password, reset-password and set-password pages show the same sentence.
  
  On the sign-in door only a cloud-managed runtime answers this code, so a self-hosted sign-in is unchanged. On the reset and set-password doors a self-hosted deployment answers the same 409 `RESOURCE_CONFLICT` in two cases: an account its identity provider provisions while SSO-only mode is on, and a pending SSO person not yet signed in. Those pages now show the same localized sentence in place of the server's English one; it is true for that reader too. Nothing to migrate.
- ca4ec2a: fix(auth): a "Sign in with SSO" request that never answers gives the sign-in page back after 20 seconds
  
  Clause-②: no
  Metadata-protocol: none
  
  On the login page, when the request behind "Sign in with SSO" got no answer, the button kept spinning and the email field stayed locked until the page was reloaded. The request now runs under the same 20-second limit as the identity-provider buttons: once it passes, the request is cancelled, the page says the sign-in timed out, and the email field and the button can be used again to retry. An answering request still sends the browser to the identity provider as before.
- 7bd5d28: feat(auth): `directSignIn.afterSignOut` lets an explicit sign-out return through the identity provider's sign-in page
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A deployment with direct sign-in on can now choose where an explicit sign-out returns once the identity provider has ended its own session. The default keeps today's behaviour, so nothing changes until a deployment sets the new value.
  
  - The auth plugin's `directSignIn` option takes `afterSignOut: 'hold' | 'identity-provider'`, and the environment variable `OS_AUTH_DIRECT_SIGN_IN_AFTER_SIGN_OUT` wins over it, like the other direct sign-in settings. `hold` is the default. Any other value refuses to boot, naming the variable and both values.
  - `GET /api/v1/auth/config` serves `features.afterSignOut` while the direct sign-in setting is on, on the same terms as `features.localSignIn`, and leaves it out otherwise. `AuthFeaturesConfigSchema` in `@objectstack/spec` gains the optional `afterSignOut` enum, and `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS` gains `'afterSignOut'`.
  - `hold`: the Console's sign-out sends the sign-in page as the provider's return address, and the page holds with a button to sign in again, as before.
  - `identity-provider`: while `features.directSignIn` reads `true`, the Console's sign-out sends `{basePath}/sign-in/direct` instead, so after the provider's logout the browser goes through the direct sign-in door to the provider's own sign-in page. The door starts a fresh sign-in without the browser's cookies, and the provider has just ended its session, so it asks for credentials; it does not loop. Register the door's absolute address as a post-logout redirect URI at the provider.
  - `@object-ui/auth`: `AuthPublicConfig.features` gains the optional `afterSignOut`. When the tab holds no auth config at sign-out, the client reads it once (3 seconds at most) and keeps the sign-in page if it cannot.
  - Module exports on the `@objectstack/plugin-auth` entry: the type `DirectSignInAfterSignOut`. In `direct-sign-in.ts` (not on the package entry): `DIRECT_SIGN_IN_AFTER_SIGN_OUT`, and `DIRECT_SIGN_IN_ENV.afterSignOut`.
- e25ca63: fix(console, auth): a cold console load sends `me/localization` once, and asks for the cookie session at parse time
  
  Clause-②: no
  Metadata-protocol: none
  
  On a device's first visit the console sent `GET /api/v1/auth/me/localization` twice. The language seed asked before the app mounted. The localization provider asked again after its own mount, because the seed's request had already settled and requests are shared only while they are in flight. The provider's boot read now takes the seed's answer to the same request once, but only when it was an authenticated answer about the browser's current owner. A re-read after a write to the user's own row still asks the server, and so does any later mount.
  
  With no stored Bearer (a cookie session), `get-session` was asked by `AuthProvider` only after React mounted. That mount waits on the seed's bounded race, so the session check waited for the language read. `index.html`'s parse-time session check now asks the cookie session's question too, without an `Authorization` header. `preflightAuth()` hands the answer to `AuthProvider` through the existing slot with a null token. A signed-out answer is handed on as well: a body naming no user, or the server's 401 `UNAUTHENTICATED`. A signed-out visitor therefore still sends one `get-session`. `AuthProvider` takes a null-token answer only while no token is stored. A protected route still waits for the session answer, and the seed's race and the language applied before first paint are unchanged.
- 370e14d: fix(auth): signing out keeps the list layout for the same person; a change of user still clears it
  
  Clause-②: no
  Metadata-protocol: none
  
  Column widths, row height and tab order are kept only in the browser, so the sign-out purge (`purgeSignedOutUserClientState`, run by `AuthProvider` on `signOut()` and on every session read that answers "no session", including a session that ended on its own) reset every list at every sign-out. It now keeps the list layout: `localStorage` keys starting `list-layout:` (written by `@object-ui/app-shell`) and `grid-columns-` (the grid's own copy of column widths and order, also used by a record page's related tab). An entry is kept only while it holds that layout and nothing else: view ids, field names, widths and a row height. An entry holding anything more, such as a filter, a search term or record data, is removed like any other key. These keys are kept only in `localStorage`; the same keys in `sessionStorage` are still removed.
  
  A different person signing in on that browser still clears everything (`purgePreviousUserClientState` keeps none of these keys), so their lists open at each view's defaults. Nothing changes for an app that writes no keys under these prefixes.
- f2ef7d8: fix(ui): the kanban card owner, history timeline, user menu and presence stack draw letters-only initials
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A person whose display name carries punctuation, such as `Alice (Sales)`, now shows `AS` on the kanban card owner's avatar, the history timeline, the user menu and the presence stack, where those four faces drew `A(`. They now use the same rule as the people cell and the avatar widget: initials are made of letters only, a single-word name gives its first two letters (`Admin` → `AD`), a name of three or more words gives its first and last words' first letters (`John Michael Doe` → `JD`), a single CJK word gives its last one or two characters, and a name with no letter gives `?`. The user menu still falls back to the email's first character when there is no name.
  
  The rule, `getPersonInitials`, is now exported by `@object-ui/types`, the lowest package all of these faces can reach; `@object-ui/fields` re-exports the same function, so its `getPersonInitials` export is unchanged. `@object-ui/auth` now depends on `@object-ui/types`.
- 4d4ec16: feat(console): from 768 px up a sign-in lands in the last-used app, and the platform home page retires
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  From 768 px up there is no platform home page any more. A sign-in, the SSO round trip and the old `/home` address all land the person in an app their permission sets show, in this order: the app they last had open, while it is still there for them; else the app the product declares `isDefault`; else the first app somebody put into the environment (never Setup or Studio).
  
  - A person with no such app at all stays on `/home`, which now draws only the no-apps empty state: 「No applications yet」, and for a viewer who may add an app the same doors the sidebar's 「Add app」 offers (build with AI, start from a template, the app marketplace). An administrator's first-run checklist stays above it.
  - An administrator's first-run checklist, while it has open items, moves to the top of the Setup app's first page (the page Setup opens on). It is drawn from 768 px up only, and a phone is unchanged.
  - `@object-ui/app-shell` exports `SetupFirstPageSlotProvider`, through which a host puts its element above the Setup app's first page.
  - The console's Home affordances (⌘⇧H, the way back from a missing app, Studio's way out) go where the landing goes. Where the chrome cannot yet tell which apps a permission set hides (Studio, the AI pages, or before that answer arrives) they point at `/home`, which resolves the landing itself.
  - The SSO sign-in's callback is the console root instead of `/home`, so it lands the same way.
  - A phone is unchanged: it still lands in the last app first, and `/home` is still its app list.
  - `@object-ui/app-shell` exports `resolveDesktopHomePath(apps, lastApp)`, the desktop's Home.
  - `RedirectWithSplash` takes an optional `state`, so the hops from `/` and `/home` into the landing app keep what the visit carried (an old `/ai` address's Builder handoff).
  - Every console locale gains `home.noAppsAddDescription`.
- 79a355b: fix(auth): "Sign in with SSO" brings a signed-out person back to the link they opened
  
  Clause-②: no
  Metadata-protocol: none
  
  A person who opened a record link while signed out is sent to the sign-in page, which remembers the link. Password and provider-button sign-in took them to it afterwards; signing in with SSO by work email took them to their last app instead. The SSO sign-in now comes back to the sign-in page with that link, the same way the provider buttons do, and the page then takes the person to it. Only a link inside this site is kept: a full web address or one pointing at another host is dropped, and the person lands where any sign-in does. With no link, nothing changes.
- 58e1a3b: fix(auth, console): saving your name on the profile page keeps the page on screen and shows "Profile updated successfully."; a language save that changes the interface language still confirms
  
  Clause-②: no
  Metadata-protocol: none
  
  `useAuth().updateUser` (`@object-ui/auth`) installed the answer of better-auth's `POST /update-user` as the session user. That endpoint answers `{ status: true }`, not the user, so for a moment the signed-in user had no `id`, `name` or `email`: the header showed "?" and "User", and every consumer keyed on the identity dropped its children and mounted them again. In the console the page went blank, its data was read again, and the profile card's success alert, which is local state, was lost. `updateUser` now keeps the same user and applies the fields it wrote to it, the way better-auth builds the stored row. The page is not remounted, and the alert stays. The avatar upload and remove, which call `updateUser` too, no longer blank the page either.
  
  The profile page's Language card (`@object-ui/console`) also confirms a save with a toast. A save that changes the interface language remounts the page under the console shell's language key, by design, and that remount took the card's inline alert with it. The console's toaster sits above that key, so the toast stays. A save that does not change the interface language shows the inline alert as before, and the toast beside it.
  
  Nothing to migrate.
- da184da: fix(auth)!: `createAuthClient().updateUser` declares `Promise<void>`, because the server answers a receipt, not the user
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-member-retyped @object-ui/auth#AuthClient.updateUser) A published member of a runtime-exported type is retyped: one member's return annotation narrows from one concrete type to another. `AuthClient.updateUser` declared `Promise<AuthUser>`, but better-auth's `POST /update-user` answers the receipt `{ status: true }` and the client cast that receipt to `AuthUser`; the member now declares `Promise<void>` and the call resolves with nothing. No request byte, URL or refusal changes, and the diff touches no `packages/spec` path and no ADR-0087 shape surface. The affected party is a TypeScript consumer (a caller reading the result, or a host passing its own `AuthClient` as `AuthProviderOptions.client`), and the compiler delivers the break at their own site; `objectstack migrate meta`, `spec-changes.json` and the upgrade guide have nothing to rewrite. -->
  
  **BREAKING** for a typed caller and for a host that implements `AuthClient` itself, shipped as `patch`: the change is not to the metadata protocol (`Metadata-protocol: none`). Nothing that worked at runtime breaks for a caller of `createAuthClient()`: the value it now drops was never a user.
  
  The published typing narrows. `AuthClient.updateUser` was declared to return the updated user, but better-auth's `POST /update-user` answers `{ status: true }`, and the client passed that answer on as if it were a user. A caller that trusted the type read a user with no `id`, `name` or `email`.
  
  - FROM `AuthClient.updateUser` declared to resolve the updated user TO `AuthClient.updateUser: (data: Partial<AuthUser>) => Promise<void>`, which resolves nothing (it was `(data: Partial<AuthUser>) => Promise<AuthUser>`). At runtime `createAuthClient().updateUser` resolves with `undefined` instead of the receipt. A refusal still rejects, as before.
  - **A caller that read the result** (`(await client.updateUser(data)).name`) no longer compiles. It read `undefined` at runtime. Read the stored fields with `getSession()` after the write. `useAuth().updateUser` already resolved with nothing and keeps the session user's identity, so React callers see no change.
  - **A host that builds its own `AuthClient` and passes it as `AuthProviderOptions.client`**, with an `updateUser` that returns the user (`async (data): Promise<AuthUser> => …`), no longer assigns to the interface. Return nothing from it, or annotate it `Promise<void>`. `AuthProvider` never read that value.
- eef1cbf: feat(auth): `createAuthenticatedFetch` accepts one `trustedOrigin` beside `sameOriginOnly`, and the console passes its configured server's origin
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - `@object-ui/auth`: `createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin })` treats one further origin like the page's own. A cross-origin http(s) URL gets `Authorization`, `X-Tenant-ID` and `Accept-Language` only when its parsed origin (scheme, host and port) equals `trustedOrigin` exactly; every other origin, and a URL that does not parse, still goes to the bare global `fetch`. Spell the value the way `URL.origin` spells it (`https://api.example.com`, no path, no trailing slash). Without `trustedOrigin`, and without `sameOriginOnly`, nothing changes.
  - `@object-ui/app-shell`: when the console is built with `VITE_SERVER_URL` set to an absolute http(s) URL on another origin than the page, its `sameOriginOnly` requests to that server carry the stored session token: the renderers' `apiFetch` (the share dialog's list, create and revoke, the AI agent and model lists, pending approvals and the in-chat approval), metadata `type: 'api'` actions, context-selector option reads and personal views. Requests to any other origin, including a separately configured `VITE_AI_BASE_URL` host, still carry none. An empty or relative `VITE_SERVER_URL` changes nothing.
- cb3f8b9: fix(console): the profile page's password card shows a password refusal in the session's language
  
  Clause-②: no
  Metadata-protocol: none
  
  The profile page's password card (set a local password, change password) now maps a refusal's `code` through `passwordDoorRefusalMessages`, as the set-password and reset-password pages do: a 409 `RESOURCE_CONFLICT` (a cloud-managed runtime, an SSO-only account, a pending SSO person) shows the localized sentence instead of the server's English one. Any other code keeps the server's message.
  
  `@object-ui/auth`: `sendVerificationEmail`, `signOut` and `signInWithProvider` now reject through the same error builder as the other doors, so the thrown error carries the refusal's `code` and HTTP `status`, read from better-auth's flat body or from the ADR-0112 envelope. The `message` is unchanged.
- 9a13387: fix(deps): the fixed releases for seven advisories, and better-auth 1.7.29
  
  Clause-②: no
  Metadata-protocol: none
  
  A downstream install now resolves the fixed release of every dependency these packages declare that `pnpm audit` flagged:
  
  - `fast-xml-parser` 5.12.1 (GHSA-7cfw-w2rf-f3jc): `@objectstack/driver-odata` declares `^5.12.1`; `@objectstack/plugin-auth` keeps its exact pin, now `5.12.1`, the same release `@better-auth/sso` resolves.
  - `glob` 14.0.6 (GHSA-qxr8-q827-836c): `@objectstack/metadata` and `@object-ui/cli` declare `^14.0.6`.
  
  The same release refreshes four runtime dependencies to their latest patch level:
  
  - `better-auth` and the `@better-auth/*` family 1.7.12 → 1.7.29 (`@objectstack/plugin-auth`, `@object-ui/auth`), still exact. The upstream releases in between include stricter session revocation (a revoke or sign-out that a hook vetoes now fails instead of reporting success, and revoking a session expires its cookies), an origin check on anonymous sign-in, headers and cookies set by a `hooks.before` hook now reaching the response, and stricter organization role and invitation handling. Every symbol `@objectstack/plugin-auth` imports is still exported.
  
    What changes for an auth client, from the vendor:
    - The address-change link (`GET /verify-email` with a change-email token) no longer signs anyone in. The new address is marked verified only when the address being left was verified.
    - A refused authorization-code exchange whose session has ended now leaves the code unspent. The same code keeps answering `400 invalid_request` (`session no longer exists`) until it expires, and it can never mint a token.
    - Registering a native OAuth client with a plain-http, non-loopback redirect URI is still refused `400 OAUTH_REGISTER_FAILED`. `details.upstreamError` now names `invalid_redirect_uri`.
    - Only an organization role that may create invitations may list them. `GET /organization/list-invitations` refuses every other role `403 YOU_ARE_NOT_ALLOWED_TO_LIST_INVITATIONS`, and `get-full-organization` answers it no invitations; this includes `member` and `external`. A pending invitation id works as a join link, so it is shown only to roles that could mint one. A person's own received invitations stay on `GET /organization/list-user-invitations`.
  
    What `@objectstack/plugin-auth` keeps as it was:
    - The texted sign-in and reset codes are read under the vendor's new identifiers. A password reset by texted code completes, and the checks that read those codes still apply: the account a reset names, and a code texted before a credential change being ended.
    - A blank invitation role or an empty entry in a role list (`"member,"`) is still refused `400 ROLE_NOT_FOUND` with the sentence that says the role is empty. The vendor now drops empty entries itself.
    - A locked account's address-change link is still refused with the lockout answer, and the address does not move.
    - An address-change link opened without signing in, for an account enrolled in a second factor, still does not move the address: it is refused `401 UNAUTHENTICATED` ("Sign in to confirm the address change"), and no session is issued. Before, the link met the second-factor challenge; it no longer signs anyone in. Signed in, the link works as before; an account with no second factor follows the vendor's link.
    - The remove-member owner guard reads both roles the way the vendor now does: trimmed, with empty entries dropped.
  - `nodemailer` `^10.6.2` (`@objectstack/plugin-email`).
  - `@modelcontextprotocol/sdk` `^1.32.2` (`@objectstack/mcp`, `@objectstack/connector-mcp`).
  
  The transitive `ws`, `cross-spawn` and `minimatch` advisories, and `undici` 8.14.0, are fixed in this repository's own install only; nothing published declares them. No API or export of these packages changes.
- 27ce3c0: fix(auth): `removeMember` sends `memberIdOrEmail`, the key the remove-member endpoint reads, so the console's Remove member works again
  
  Clause-②: no
  Metadata-protocol: none
  
  The console's Members page sent `POST /organization/remove-member` with `{ organizationId, memberIdOrUserId }`. better-auth's remove-member endpoint reads `memberIdOrEmail`, so every removal was refused with `400 VALIDATION_ERROR` naming `body.memberIdOrEmail`, and the member stayed in the organization. The auth client now sends `memberIdOrEmail`, the same key `@objectstack/client`'s `organizations.removeMember` sends, and that call is now typed against better-auth's own organization client, so another spelling no longer compiles there.
  
  The parameter of `removeMember` is renamed on `AuthClient` and on the `useAuth()` / `AuthContext` value: `removeMember({ organizationId, memberIdOrUserId })` becomes `removeMember({ organizationId, memberIdOrEmail })`. The value is unchanged: a member id (or the member's email). Code that called it with the old key never removed anyone; rename the key.
- 8e8b136: fix: small UX sweep — Setup paths in the Studio refusal, the no-mail password notice and the home-currency refusals; one pair read for a renamed object
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/i18n`, `@object-ui/console`, `@object-ui/auth`**: four sentences named a Setup place that is no longer there, or skipped its group. The App Studio access refusal ("Setup → Permission Set Assignment") now names `Setup → Access & Sharing → Permission Set Assignment`; the forgot-password notice of a deployment that sends no mail ("from Setup → Users") names `Setup → Users & Organization → Users`; the first-run checklist's external-assistant row ("Setup → AI & Embedder") names `Setup → Apps & AI → AI Model Service`; and the cloud welcome page's timezone line ("Settings → Localization") names `Setup → Company Settings → Language & Region`. All eleven languages follow, in the words that language's Setup menu shows, with one exception: Traditional Chinese, whose pack is converted from Simplified Chinese, writes 權限與共享, 應用與 AI and 語言與區域 where its Setup menu shows 權限與共用, 應用程式與 AI and 語言與地區. The English fallbacks in the console and the auth form follow.
  - **`@objectstack/objectql`**: the refusal of a write that needs a home currency, and the `home_currency_unset` and `rate_missing` remedies of the home-amount recompute report, named "Localization → Default currency" and "Setup → Exchange Rates". They now name `Setup → Company Settings → Language & Region → Default currency` and `Setup → Currency & Units → Exchange Rates`.
  - **`@objectstack/rest`**: the by-name read of an object whose `.custom` arrangement changes a tab title and that renames the object's label without a plural asked the pair's catalog twice. It asks once, as the list read already did. What is served is unchanged.
- b37e2a0: fix(console): the sign-up names what creating the account agrees to, the first-run checklist's one line offers the rows it counts, and an empty marketplace offers a way on
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: a person signing up, and a first-time administrator on a new environment (objectstack-ai/objectstack#39869).
  
  - **The consent line on the sign-up.** Under the 「Create account」 button the console's register page now says what creating the account agrees to, with the terms of service and the privacy policy as links: one translated sentence per set of links the server's auth config serves (`features.termsUrl`, `features.privacyUrl`), and no line when it serves none. The footer keeps its links. `@object-ui/auth`: `RegisterForm` takes an optional `consent` node, drawn right under its submit button; unset, the form is unchanged.
  - **The create-organization dialog** now says what creating it does: the organization is the team's shared space, and creating it also sets up its environment, where the team's apps and data live (`workspace.createDescription`, every pack). The first organization's name is still prefilled from a work e-mail's domain.
  - **The first-run checklist's one line.** Above Home's no-apps page, with two rows left or fewer, the checklist folds to one line that listed only the rows left while its progress counted every row (「2 of 4 done」 beside two rows). The line now also offers 「Show completed (n)」, which opens the whole card with the done rows drawn; hiding them there folds it back to the line.
  - **An empty marketplace.** Where the catalog lists no approved app, the page now offers 「New blank app」 under its sentence, the build door of the 「Add app」 list, to the viewers that list admits. A filter that matches nothing is unchanged.
  - `@object-ui/i18n`: `auth.register.consent.*` and `marketplace.emptyNextStep` in every pack; `workspace.createDescription` reworded in every pack.
- 5a81496: perf(console): a returning visit asks the shell's permissions, app lists and app bundle while the page is still loading
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: a signed-in person reopening the console on an app route, `/` or `/home`.
  
  - **Before:** `GET /auth/me/permissions`, `GET /meta/app` and the URL's `GET /meta/app/APP/bundle` left only after the session check had answered and the console had rendered far enough to ask; `GET /me/apps` waited one more wave, for the permissions answer.
  - **Now:** the page asks all four while it is still parsing, beside the session check, and the console takes each answer instead of asking again. Measured locally under a 300 ms network: the four answers land about 600 ms sooner and the first list rows paint about 200 ms sooner; every read still goes out once.
  - The console takes an early answer only when its own request would have been the same one: same URL, Bearer, language, tenant header and session user, a plain `GET`, within a minute. Any difference costs a request, never a wrong answer. A session check that answers signed out or fails aborts the early reads, so nothing of them is used.
  - The console now sets `<html lang>` to the language it boots in before it first renders, so the boot's first requests carry that language instead of `en`, and keeps it (`os:boot:lang` in `localStorage`) for the next load's early reads.
- 860fa47: feat(auth): a host can say what a new account gets, served as `features.signUpOffer` on `/auth/config` and drawn on the register page
  
  Clause-②: yes
  Metadata-protocol: added
  
  Who sees it: a host that sets the new option, such as the cloud control plane, and the visitors of its register page. Every other deployment serves the same `/auth/config` and draws the same register page as before.
  
  - **Spec.** `AuthFeaturesConfigSchema` declares an optional `signUpOffer`: `{ title, lines }` (`SignUpOfferTextSchema`, exported with the `SignUpOfferText` and `SignUpOfferTextParsed` types), a non-blank title and one to three non-blank lines, each at most 40 characters, already resolved by the host in the request language: sized for one line of small text, so the offer never pushes the form down. It is a value, not a flag: it joins `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS`, so `requiresFeature` does not accept it.
  - **plugin-auth.** The new host option `AuthManagerOptions.signUpOffer(request: { acceptLanguage })` is called per request with that request's `accept-language` header, and its answer is served as `features.signUpOffer` exactly as given. Unset, or answering `undefined`, serves no key. The answer is checked against the schema first: an answer that fails it, an option that throws, or one that answers a promise serves no key and is reported once at `error` naming `AuthManagerOptions.signUpOffer` and the first issue; the rest of `/auth/config` is never failed by it. Same rules as `AuthManagerOptions.organizationEditions`.
  - **@object-ui/auth.** `AuthPublicConfig['features']` carries `signUpOffer?: SignUpOfferText`.
  - **@object-ui/auth.** `RegisterForm` takes an optional `intro` block, drawn right under the header's description and above the fields. Unset, nothing is drawn there.
  - **Console.** The register page passes the served `features.signUpOffer` as that block, for an ordinary sign-up only: one line of small text under the description, the title first in medium weight and the items after it separated by a middle dot, as the host worded them. An invitation sign-up and the deployment's first owner see no offer. No offer served, the page is unchanged.
- af29db1: feat(console): a page button that creates something can land on it, the console follows an organization the server made active, and a refusal's next step is on screen
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Who sees it: anyone using a page button that creates a record or an organization (cloud's 「创建组织」 on 我的组织 is the first), and anyone whose create is refused with a next step.
  
  - **A create lands where it says** (`@objectstack/spec`, `@object-ui/components`). An inline page action (`element:button`'s `action`, `InlineActionSchema`) may declare the same `onSuccess` block a registered action has: `{ navigate, openIn }`, where `navigate` reads `${result.*}` from the call's answer, so `onSuccess: { navigate: '/apps/APP/page/get_started?org=${result.id}' }` lands the person on what they created. The button now hands it to the action runner, which performs the hop after the call succeeds, as for a registered action; a refused call performs none. The rules are the registered action's, with the same words: only beside `api`, `script` and `flow`, the same scheme guard on `navigate`, and not beside `opensInNewTab: true` on a `script` action.
  - **The console follows an organization the server made active** (`@object-ui/auth`). better-auth's `organization/create` makes the new organization active (unless `keepCurrentActiveOrganization` is set), and `organization/set-active` and `organization/accept-invitation` make theirs active, without a token rotation the console could see. When a metadata action runs one of these three and it succeeds, the console reads the session and the organization list once and adopts the organization the server names: the switcher lists the new organization, the active organization, its `X-Tenant-ID` stamp and the member row follow, without a reload. Any other organization call (rename, members, invitations sent) changes nothing, and a create that kept the current organization only adds the row.
  - **A refusal's next step is on screen** (`@object-ui/app-shell`). A refusal whose text the server marked as written for the person (`userMessage`) is shown whole in the action dialog, line breaks kept, with no 更多 / More: its second sentence is the next step (upgrade a plan, the address to write to). An unmarked diagnostic still leads with its first sentence and keeps the rest one click away.
- c0f7d0e: fix(console): on a deployment that sends no mail, the verify-email page no longer says a mail was sent, and the forgot-password page tells the administrator how to reset their own password
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: anyone signing up, signing in or resetting a password on a deployment with no mail transport (the server reports `features.emailDelivery: false` on `/auth/config`).
  
  - **Verify-email page.** Before: it offered "Send verification email" and answered "Verification email sent!" although nothing left the server, and the sign-up arrival said a link and a code had been sent. Now: it reads `features.emailDelivery` the way the forgot-password page does. With no delivery it says this deployment sends no mail and that an administrator has to create or admit the account; it offers no send and no code field, only the way back to sign-in. A server that sends no `emailDelivery` key, or a config read that fails, keeps the page as it was.
  - **Forgot-password page.** The no-mail screen keeps its line about asking an administrator, and adds one for the administrator, who has no one to ask: run `objectstack user set-password` with your email address on the computer that runs the system.
  - **`ForgotPasswordForm` labels.** Two new optional labels, `noDeliveryAdminHint` and `noDeliveryAdminCommand`, carry that line; both have English defaults.
  - **Language packs.** New keys `auth.forgotPassword.noDeliveryAdminHint`, `auth.forgotPassword.noDeliveryAdminCommand`, `auth.verifyEmail.noDeliveryTitle` and `auth.verifyEmail.noDeliveryDescription`, in every shipped locale.
- f20e5c9: fix(auth): a person's first organization, created from a page action, lands on the page its hop names instead of bouncing to /organizations
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: a person with no organization yet who creates one from a page button whose `onSuccess.navigate` opens an organization page (the cloud control plane's 我的组织 → get-started, cloud#5539).
  
  - **Before:** the hop landed while the console was still reading the new active organization from the server, so the organization gate saw no organization and sent the person to `/organizations` (on the cloud control plane, back to 我的组织).
  - **After:** while that read runs for a console holding no active organization, the provider's `isOrganizationsLoading` is raised, so the gate waits for the answer and then draws the page. A read that fails still lets the gate decide. A person who already had an organization sees no change.
- 3a89481: fix(auth): creating or switching an organization through a page action no longer flashes the organization gate's loading state
  
  Clause-②: no
  Metadata-protocol: none
  
  - After a page action creates an organization, sets one active or accepts an invitation, the console re-reads the session to follow the organization the server moved. That re-read used to hand the provider a new user object even when the signed-in person had not changed, so the provider loaded the organization list a second time: `isOrganizationsLoading` went up again, the organization gate showed its loading fallback and the current page remounted once.
  - The re-read now keeps the held user when the session answer names the same person with the same fields. A different person, or a changed field, is still taken, and that person's organizations still load.
- 92fef93: feat(auth): `/auth/config` serves the password length rule, and the console password forms state and check it
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Who sees it: anyone creating, setting, resetting or changing a password in the console on a deployment that changes `auth.password_min_length` or `auth.password_max_length`.
  
  - **Served.** `GET /auth/config` now carries `emailPassword.minPasswordLength` and `emailPassword.maxPasswordLength`: the length range the sign-up, reset, set-password and change-password doors enforce (the two settings, otherwise the library defaults of 8 and 128). Both keys are new and optional on `EmailPasswordConfigPublicSchema`; a host that predates them serves neither.
  - **Stated before submit.** With a served minimum, the reset, set-password, first-run setup and profile password forms show 「Use at least N characters.」 under the new-password field, and the sign-up form's placeholder names N. A deployment that raises the minimum to 12 shows 12, not 8.
  - **Checked before submit.** A password shorter than the served minimum, or longer than the served maximum, is refused on the form with a sentence that names the bound, before any request. The server's own length refusal names no number: the form has already refused anything outside the rule it read, so the server refuses only when its rule changed after the page read it, and the page's number would be the old one.
  - **No rule served.** A server that serves neither key keeps today's forms: the minimum of 8, no line under the field, no client-side maximum, and the server's refusal names no number.
  - **For hosts of `RegisterForm`.** `passwordPlaceholder` and `passwordTooShortError` may carry a `{min}` hole (and `passwordTooLongError`, a new label, a `{max}` hole), filled with the served bound the way `socialButton` fills `{provider}`. The shipped packs' two sign-up labels now carry `{min}`. New `@object-ui/auth` exports: `readPasswordLengthRule`, `usePasswordLengthRule`, `passwordLengthProblem`, `servedPasswordLengthProblem`, `fillPasswordLengthRule`, `DEFAULT_MIN_PASSWORD_LENGTH`, `PasswordLengthRule`. `passwordDoorRefusalMessages` takes the rule as an optional second argument, for the check before submit; a server refusal is read without it.
- 842dae7: fix(auth): the forced password change, the invitation accept form and the phone-OTP reset state and check the served password length
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: a user on a deployment whose `/auth/config` serves `emailPassword.minPasswordLength` (and optionally `maxPasswordLength`) who changes a forced or expired password, joins through an invitation link, or resets a password with an SMS code. A server that serves no rule draws these three forms exactly as before.
  
  - **Forced and expired password change** (the full-screen remediation overlay). Under the new password field: "Use at least N characters." A password outside a served bound is refused before any request, with the same sentence the other console password forms use. A server length refusal (`PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG`) now shows a translated sentence instead of the server's English text.
  - **Invitation accept** (one-step join). The same hint under the password field and the same check before submit; a server length refusal shows the translated sentence.
  - **Phone-OTP reset.** `@object-ui/auth`'s `ForgotPasswordForm` takes three new optional labels, `newPasswordRuleHint`, `newPasswordTooShortError` and `newPasswordTooLongError`, each with a `{min}` or `{max}` hole the form fills with the served number. Unset, they default to the English sentences. The form states the served minimum under the new password field and refuses a password outside a served bound before the reset request. Both console hosts pass the translated `auth.passwordRule.*` sentences.
  - **After a server length refusal** the rule the form read is stale, so on these three forms and on the reset, set-password and profile password forms the hint and the check before submit name no number from then on, the same as when no rule is served.
- 5e48ee7: fix(auth): the SMS reset branch of the forgot-password page states its own subtitle
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  On a deployment that serves `features.phoneNumberOtp`, choosing "Reset via SMS code" on the forgot-password page kept the subtitle "Enter your email address and we'll send you a link to reset your password" while the form asked for a phone number and a code. `ForgotPasswordForm` now takes an optional `labels.phoneDescription` (English default "Enter your phone number and we'll text you a verification code.") and shows it in place of `description` while the SMS branch is open; the email branch is unchanged. Every shipped pack gains `auth.forgotPassword.phoneDescription` in its own language, and both forgot-password pages pass it.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [f38a3ca]
- Updated dependencies [1cbcf46]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [8e46424]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [2df9691]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [b863d2b]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [f4de1de]
- Updated dependencies [53c9575]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [e01b8be]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [de25d58]
- Updated dependencies [0585797]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5dbcc02]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [9f6f306]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [f3d0a9f]
- Updated dependencies [8c5a81e]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [4ab2c82]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [0b2118f]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [bbc7e03]
- Updated dependencies [543585d]
- Updated dependencies [7e89bc6]
- Updated dependencies [70194ff]
- Updated dependencies [f2ef7d8]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [595844b]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [7501d0c]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [45ef94e]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b4c99b8]
- Updated dependencies [8ddadc1]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [00aa574]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [4ed453d]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [1cda7ea]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [57445a6]
- Updated dependencies [01967c3]
- Updated dependencies [5078f2f]
- Updated dependencies [1f3e9f6]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [227e952]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [0439a04]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [3d4f423]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [9981f27]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [da50177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [c94191d]
- Updated dependencies [ebac615]
- Updated dependencies [2d18ba8]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [0a71cde]
- Updated dependencies [c279520]
- Updated dependencies [c385d3b]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [9a65a48]
- Updated dependencies [079edad]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [50b4bf8]
- Updated dependencies [91875c7]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [3e87d7b]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [67d87f3]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [cd10d6a]
- Updated dependencies [da08375]
- Updated dependencies [b316afa]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [3fbcce2]
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [28c2fe8]
- Updated dependencies [b29b77a]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [e542b7b]
- Updated dependencies [0d68ce2]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [643519b]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [fc198b2]
- Updated dependencies [44d0f88]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [0c45d66]
- Updated dependencies [b98173c]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [599a005]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [05e97de]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [8fdb82a]
- Updated dependencies [2475dac]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [478d982]
- Updated dependencies [28ed967]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [04a5aaf]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [babd660]
- Updated dependencies [7d50dc8]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [d5be690]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0
  - @object-ui/types@19.0.0

## 18.6.0

### Patch Changes

- e53e02e: feat(console): a Mobile App page in the account app shows the code that connects the ObjectOS mobile app to this server
  
  Clause-②: yes (widening) — a new account-app navigation entry and component (`account:mobile_app`), a new `mobileApp` namespace in the `@object-ui/i18n` packs, and a new optional `features.publicBaseUrl` served on `GET /api/v1/auth/config` (declared in `AuthFeaturesConfigSchema`, registered in `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS`, typed on `AuthPublicConfig`); nothing that worked before is refused
  Metadata-protocol: added
  
  The account app (avatar menu → Profile) gains a **Mobile App** entry after Profile. Its page shows a QR code that encodes `objectos://connect?server=<this server's public base URL, URL-encoded>`, the same link as copyable text, and one line saying the code holds only the server's address, never the account.
  
  `GET /api/v1/auth/config` now serves `features.publicBaseUrl`: the base URL the auth layer builds every link from (`OS_AUTH_URL`, then `BETTER_AUTH_URL`, then `OS_BASE_URL`), with any sub-path mount, as an address only (scheme, host and path; a credential, query or fragment in the setting is never served). The page encodes that URL. The page normalises it the same way again before use, so the code carries the server's address and nothing else. The browser's own address is never used, because it can be an internal or proxied host. When that URL names `localhost` or a private address, or a public host on plain `http:` (the mobile app signs in through it, so it must be HTTPS), the page shows no code and says how to fix it: set `OS_AUTH_URL` on the server to its public `https://` address and restart it. A server that does not publish the field gets a page saying it does not offer this yet.
  
  No app-store links are shown: no setting carries them today.
- 3372da0: fix(plugin-auth)!: under the local sign-in path `off`, the auth settings save keeps a way to sign in, and a client the IP allow-list refuses at the direct sign-in door lands on the sign-in page
  
  Clause-②: yes (narrowing) — narrowed: with direct sign-in on and its local sign-in path `off` (`directSignIn.localSignIn: 'off'`, or `OS_AUTH_DIRECT_SIGN_IN_LOCAL_PATH=off`), an auth settings save (`PUT /api/settings/auth`) that turns Google off, or clears a Google client credential no environment variable backs, while Google is the last way in the sign-in page offers answers `400 SETTINGS_VALIDATION` with the new copy `googleLocalOff` and saves nothing, where it saved, even with email and password (or phone sign-in) switched on; and a `GET /api/v1/auth/sign-in/direct` from a client the IP allow-list refuses answers `302` to the Console's `/login?error=IP_NOT_ALLOWED` (keeping a same-origin `?redirect=`), where it answered the `403 IP_NOT_ALLOWED` JSON body. Widened: under `off` with nothing else in force (no Google, no identity provider row, no social or OIDC provider with credentials, no host sign-in handoff), a save of `email_password_enabled: false` answers `200` and saves, where it answered `400 SETTINGS_VALIDATION`, because the sign-in page offers no email and password there either way; module exports (not on the package entry) `DIRECT_SIGN_IN_NETWORK_REFUSED`, `isDirectSignInDoorNavigation` and `directSignInNetworkRefusal`; a `googleLocalOff` key on the sign-in floor copy, in all 11 locales; the `@object-ui/i18n` key `auth.login.errors.networkNotAllowed`, in all 11 shipped locales (no key renamed or removed); the Console sign-in page explains `?error=IP_NOT_ALLOWED`; `markSignOutRoundTrip` in `@object-ui/auth` takes the sign-in page path it records.
  Metadata-protocol: none
  Skills-docs: none — no skill under `skills/**` teaches direct sign-in, the auth settings save, the IP allow-list or the sign-out note; `content/docs/permissions/sso.mdx` gains the rules in this change.
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped. The moved answers are a runtime refusal of one settings save under a deployment switch and the status of one refused auth navigation, so there is nothing stored for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for a deployment running direct sign-in with the local sign-in path `off`: saving the auth settings with Google off (or with an unbacked Google client credential cleared) while Google is the last way in the sign-in page offers is refused `400 SETTINGS_VALIDATION` and nothing is saved, unless another way in the page offers remains (another identity provider row, a social or OIDC provider with a client ID and secret, or a host sign-in handoff). Email and password and phone sign-in do not count there, because the page does not offer them; turning email and password on in the same save does not help. Before, the save went through and the sign-in page then showed "No sign-in method is available". Also **BREAKING** for anything that reads the status of `GET /api/v1/auth/sign-in/direct` from a client outside the IP allow-list: it is now `302` to `/login?error=IP_NOT_ALLOWED` with no cookie set, instead of the `403` JSON body.
  
  Unchanged: the local sign-in path `hidden` (the default) and direct sign-in off, where email and password and phone sign-in count as before; the IP allow-list itself, which does not exempt the door: nothing is started and no provider is read for a refused client, every other auth request from it (including a `POST` to the door and the door path with a trailing slash) is still refused `403 IP_NOT_ALLOWED`, and the refusal is still audited and logged.
  
  What to do: nothing, unless you turn Google off as the last way in under `off`, or switch email and password off there. Register another identity provider first, or set `OS_AUTH_DIRECT_SIGN_IN_LOCAL_PATH=hidden` (with email and password sign-in on) and restart. If email and password sign-in was switched off under `off` (that save is no longer refused), setting the local path back to `hidden` is not enough: set `OS_AUTH_EMAIL_PASSWORD_ENABLED=true` as well, then restart. A client that checked the door's `403` status should check for the `302` to `/login?error=IP_NOT_ALLOWED` instead.
  
  Also fixed: the `503` sentence for a provider delete whose provider list could not be read now says the sign-in page offers no email and password, which is true under both reasons the check runs; and the note a provider-logout sign-out leaves in the tab now records the sign-in page the provider returns to, and only a load of that page reads it, so a provider that never sends the browser back no longer makes the next deep link opened in that tab drop its `?redirect=`.
- 842637a: feat(auth): an invitation is accepted in one step with the proof its mail carries
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The invitation mail carries a mailbox proof.** The accept link in the mail carries a single-use proof bound to the invitation, its address and its expiry; a resend retires it. The proof is never at rest in clear, the stored mail row never holds the proof, and the console's copy-link action answers the link without it. The invitation mail is sent inline, never through the durable mail queue, because the queue delivers from the stored row.
  - **One door redeems it.** `POST /api/v1/auth/organization/accept-invitation-one-step` takes the invitation id, the proof, a name and a password. In one request it creates the account (or sets the password of an account whose address is not verified, ending every session that account had with the reason a password reset records, in an order that matches the vendor's order), verifies the address, accepts the invitation and signs in. The password-age stamp and the forced-change clear that every password change writes are written too. On an account whose password it replaces, the password history is consulted before the proof is spent and extended after, as the reset door does. The proof is spent only by a request that passed every gate; one server process serializes concurrent redemptions of a proof, and across server processes single use is as strong as the store's consume. A bad proof gets one `INVALID_TOKEN` refusal that does not say which check failed, and the real proof stays usable. The door is rate-limited per client network address and per invitation, and runs the sign-up gates before anything is written: email sign-up switched off, SSO-only mode, password length, complexity and breach checks, a name for a new account, and who may sign up. A refused request leaves the proof usable.
  - **An address with an account signs in as today.** The door sets a password on an existing account only when it reads all of these: the address is not verified; the account's only sign-in account is its email and password one, or it has none; it has no second factor, enabled or enrolled; its user row holds no phone number, verified or not; it holds no standing grant (an API key, an OAuth client consent, an OAuth access or refresh token, an OAuth client, a device authorization, an SSO provider, a SCIM credential or a link to an identity provider's directory, revoked or expired ones included); its identity source is local; and the server allows a local password here (not SSO-only, email and password on). Every other account answers `sign_in`, including one in a state no rule names and one whose reading fails, and the proof stays unspent. Every reading is taken again once the account's sessions are revoked and before the password is written; an account that no longer passes then answers `sign_in` with its sessions revoked, and the proof stays unspent. Every store this plugin mounts that is keyed by a user, and every column of the vendor's user model with every plugin this plugin can mount, is classified as a claim the judge reads or as no claim, and a test holds each classification to what is mounted. The classification covers what this plugin mounts and nothing another package mounts.
  - **`sys_device_code` gains an index on `user_id`** (`@objectstack/platform-objects`), so the door reads a user's device authorizations by an indexed lookup, as it reads every other standing grant.
  - **A cloud-managed environment refuses it.** With `OS_CLOUD_MANAGED=1` the door sets no local password: a request carrying a proof answers `409 RESOURCE_CONFLICT`, the cloud-managed refusal, before the proof is read. `CLOUD_MANAGED_REFUSAL_MESSAGES` gains the door's message. A process without the variable is unaffected.
  - **Without the proof, a session must hold the verified invited address.** Called with a session and no proof, the door accepts only when the session's address is the invited one and verified, and otherwise answers `verify_email`. A copied link still owes the verification mail.
  - **`SendTemplateInput.deliverOnlyData`** (`@objectstack/spec`): render values delivered with the message and never written to the stored mail row, which gives no sign they were overlaid. Required template variables are checked against `data` alone. A send carrying them is delivered inline, never through the durable queue, so its sender gives up queued delivery where a queue is mounted. Only the server-side template send declares the key; `POST /email/send` and a script's `ctx.email.send` take a `SendEmailInput`, which has none.
  - **The accept page offers one form.** A signed-out visitor whose link carries the proof sees a name and password form, or a provider sign-in, in place of the sign-in redirect. The accept page does not keep the proof in its address. A provider sign-in returns to the page, which redeems the invitation for the new session. A link without the proof keeps today's path. The `@object-ui/auth` client gains `acceptInvitationOneStep`, with the types `AuthInvitationOneStepInput` and `AuthInvitationOneStepOutcome`.
- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [a061708]
- Updated dependencies [c59198f]
- Updated dependencies [fb3d1ff]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [bb3c163]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [22bf910]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [743308b]
- Updated dependencies [2487242]
- Updated dependencies [92a5cac]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @objectstack/spec@18.6.0

## 18.5.0

### Minor Changes

- 4dbcbdd: feat(plugin-auth): with single sign-on configured, a signed-out visit can go straight to the identity provider and come back to the page it asked for
  
  Clause-②: yes (widening) — `/auth/config` serves a new `features.directSignIn` flag (always, `false` unless the setting is on) and, while it is on, a `localSignIn` value (`hidden` | `off`); `PUBLIC_AUTH_FEATURES` gains `directSignIn`, so `requiresFeature` accepts the new value `'directSignIn'`; `GET /api/v1/auth/sign-in/direct` answers while the setting is on. With the setting off (every existing deployment) the door is not mounted and every other answer is unchanged.
  Metadata-protocol: added
  
  A deployment that signs people in through one identity provider can now skip the sign-in page. Turn it on with the auth plugin's `directSignIn` option, or with the environment:
  
  - `OS_AUTH_DIRECT_SIGN_IN_ENABLED` — `true` or `false` (also `1`/`0`, `on`/`off`, `yes`/`no`); wins over the option.
  - `OS_AUTH_DIRECT_SIGN_IN_PROVIDER` — the provider to use: an `oidcProviders` entry's `providerId` or an SSO provider's `providerId`. Unnamed, the one configured provider is used; with none or several, the sign-in page is shown as before.
  - `OS_AUTH_DIRECT_SIGN_IN_LOCAL_PATH` — `hidden` (default: the password form stays reachable at `/login?local=1`) or `off` (the sign-in form offers no local way in, in any of its states: no email or phone form, no sign-up link and no break-glass link, also on an OAuth client's hand-off and when no provider can start). An unknown value refuses to boot. `off` is the page's choice only: the server's `/sign-in/email` still accepts a password.
  
  While it is on, a signed-out visitor to the Console sign-in page is sent through `GET /api/v1/auth/sign-in/direct?callbackURL=…` to the identity provider and comes back to the same sign-in URL, where the usual post-sign-in steps run (organization pick, OAuth and mobile hand-offs, the safe `?redirect=`). The door keeps only a same-origin path as the return address; an absolute URL, `//host`, a backslash, a control character or any of these behind percent-encoding is dropped, and the sign-in returns to the Console root. It mints nothing: it starts the identity provider's own sign-in and passes its state cookie through.
  
  The page never loops: an identity-provider error, a return without a session (a blocked cookie), a door that could not start, or an explicit sign-out in that tab, also one that went through the identity provider's logout and came back (the maintainer's ruling, comment 6879236460 on #33183: only a fresh signed-out visit starts on its own; `@object-ui/auth` keeps a short note in the tab's `sessionStorage` for that round trip and reads it once) shows the page with a **Continue with single sign-on** button (and the reason, where there is one) instead of starting again. A start the identity provider's sign-in rate limit refused says so (`error=direct_sign_in_rate_limited`: wait a few seconds and try again) rather than pointing at the configuration. With the setting on and its door mounted by the same reading, `/auth/config` never advertises a door that is not there. An OAuth client's hand-off (`client_id` / `redirect_uri` on the URL) keeps today's page. `/auth/config` serves `directSignIn: true` only while a provider can be started, so the page does not navigate to a door that would turn it back. API keys, bearer tokens, `/api/*` and `/mcp` are never redirected.

### Patch Changes

- 5604aeb: Clause-②: yes (widening)
  Metadata-protocol: none
  
  Organization invitation refusals now read in the console's language. Opening an
  invitation link that is unknown, already used, expired or revoked shows the
  console's own sentence instead of better-auth's "Invitation not found!" (the
  lookup's not-found answer carries no code, so it is read by its route, its 400
  status and the missing code, never by its English text), and that sentence now
  says the invitation may already have been used and where an accepted
  invitation's organization is. Inviting someone who is already a member shows a
  translated sentence instead of "User is already a member of this organization".
  Errors thrown by `@object-ui/auth` now also carry the HTTP `status`.
  
  Widening, nothing removed or narrowed: `@object-ui/i18n` gains the key
  `organization.errors.alreadyMember` in all eleven locale packs (and rewords
  `organization.errors.invitationNotFound`), and errors thrown by
  `@object-ui/auth` gain a numeric `status` property beside the existing
  `message` and `code`.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [605d712]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [16e3486]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [6c5d31f]
- Updated dependencies [b462444]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [9317833]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0

## 18.4.0

### Patch Changes

- ffeda13: refactor(auth)!: retire twelve zero-consumer exports (the Turnstile script URL, the two phone-identifier helpers, the authenticated-fetch options type, the org-role list, the invitation-status list and guard, and five form primitives)
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/auth#TURNSTILE_SCRIPT_URL, @object-ui/auth#normalizePhoneIdentifier, @object-ui/auth#looksLikePhoneIdentifier, @object-ui/auth#AuthenticatedAdapterOptions, @object-ui/auth#ORG_ROLES, @object-ui/auth#AUTH_INVITATION_STATUSES, @object-ui/auth#isAuthInvitationStatus, @object-ui/auth#AUTH_FIELD_LABEL_CLASS, @object-ui/auth#AUTH_INPUT_CLASS, @object-ui/auth#AuthCheckIcon, @object-ui/auth#AuthDivider, @object-ui/auth#AuthMailIcon) the retired operands are a script URL constant, two sign-in identifier helpers, an options interface, two closed vocabulary lists with one narrowing guard, two class-name strings and three presentational components; nothing in the workspace or in hotcrm imports any of them from the package entry, and no packages/spec schema, registered node type, conversion surface or stored shape names them, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a host that imports any of these twelve names from `@object-ui/auth`. None had an importer anywhere in the workspace or in hotcrm, so the Console and every `@object-ui/*` package are unaffected. Every module stays in the package: `TurnstileWidget` keeps loading its script, `LoginForm` keeps reading phone identifiers, `createAuthClient` keeps narrowing invitation statuses, `org-roles.ts` keeps building its pickers from the role list, and `LoginForm` / `RegisterForm` / `ForgotPasswordForm` keep drawing with the form primitives. Only the entry stops publishing them. `TurnstileWidget`, `createAuthenticatedFetch`, `ORG_ROLE_OWNER` / `ORG_ROLE_ADMIN` / `ORG_ROLE_DELEGATED_ADMIN` / `ORG_ROLE_MEMBER`, `ORG_ROLE_LABELS`, `orgRoleGrade`, `invitableOrgRoles`, `assignableOrgRoles`, the `OrgRole` and `AuthInvitationStatus` types, `AUTH_LINK_CLASS`, `AUTH_PRIMARY_BUTTON_CLASS`, `AuthAlertIcon`, `AuthErrorBanner`, `AuthFormHeader` and `AuthSpinner` stay exported unchanged.
  
  What leaves, and what to write instead:
  
  - FROM `TURNSTILE_SCRIPT_URL` TO `TurnstileWidget`, which loads the Cloudflare Turnstile script itself.
  - FROM `normalizePhoneIdentifier`, `looksLikePhoneIdentifier` TO `LoginForm`, which accepts a phone number as the identifier and normalizes it; keep a local copy if your own sign-in form needs them.
  - FROM `AuthenticatedAdapterOptions` TO a local interface: no function in the package takes it (`createAuthenticatedFetch` has its own options).
  - FROM `ORG_ROLES` TO `invitableOrgRoles` / `assignableOrgRoles` for the roles a picker offers, or the four `ORG_ROLE_*` constants.
  - FROM `AUTH_INVITATION_STATUSES`, `isAuthInvitationStatus` TO the `AuthInvitationStatus` type; `AuthInvitation.status` already arrives narrowed from `createAuthClient`.
  - FROM `AUTH_FIELD_LABEL_CLASS`, `AUTH_INPUT_CLASS`, `AuthCheckIcon`, `AuthDivider`, `AuthMailIcon` TO no replacement: the built-in forms apply them themselves; copy the class strings or icons if a custom form needs the same look.
- a4c3e73: feat(console,mobile,auth): the Console registers the mobile shell's push token under its own session and unregisters it on sign-out and when the shell removes the connection
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@object-ui/console`:** in the ObjectStack mobile shell, a signed-in person who has reached Home or an app is asked for push permission once per page load, after a short delay (never on a sign-in screen): the Console calls `getPushToken()` and registers the token with `POST /api/v1/notifications/devices`. A `null` answer (simulator, permission denied, no token) sends nothing. A token the shell rotates is registered again; an unchanged token for the same person is not sent twice. Another person signing in on the page registers the device for them, and the registry moves the token away from the previous person. An impersonation never registers, so the impersonated person's pushes never reach the administrator's device. The registration sends `deviceId` as the shell's `installId` when it has one, and `origin` only when the page was loaded over `http:` or `https:`. The device is unregistered (`DELETE /api/v1/notifications/devices/:deviceId`) before sign-out ends the session, and when the shell removes this connection; a shell that is neither iOS nor Android registers nothing. A browser is unchanged.
  - **`@object-ui/mobile`:** `ObjectStackNative` gains the optional `installId` (`string | null`), and the package exports `NATIVE_PUSH_TOKEN_CHANGED_EVENT` (`objectstack-native:pushTokenChanged`, announced as `has('pushTokenChanged')`) with its event type `NativePushTokenChangedEvent`. Both are feature-detected: a shell that predates them carries neither.
  - **`@object-ui/auth`:** `registerBeforeSignOut(step)` registers a step that `signOut()` awaits while the session still exists, and returns the function that removes it. The steps run together and can never hold sign-out back: a rejection is reported and dropped, and sign-out goes ahead after `BEFORE_SIGN_OUT_TIMEOUT_MS` (3 s) whether or not they have settled.
- c322421: fix(console,auth): after an explicit sign-out, whoever signs in next lands on their own home, not on the page the previous person had open
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@object-ui/auth`: `AuthContextValue.sessionEndedBySignOut`**, `true` from a `signOut()` until a session is established again in the tab, whoever it belongs to; `false` on load, while signed in, and after a session that ended any other way (expired, revoked, signed out in another tab). It is a new required member of the exported `AuthContextValue` type: code that builds its own value of that type (a test double, a custom provider) must add `sessionEndedBySignOut: false` (or its own reading) to type-check.
  - **`@object-ui/console`: `LoginRedirect`** sends the visitor to `/login` with no `?redirect=` after an explicit sign-out. A new member signing in after the administrator signed out of a Setup page used to land on that page and read "you do not have access to this app". A session that expires or is revoked under the person still keeps the path (list state stripped as before), so that person signs back in where they were.
- 10ecafd: fix(app-shell,auth,i18n): the organization form says requiring MFA needs two-factor on, an accepted save says who must enroll and when, and the enrollment screen names a two-factor-off deployment in the user's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Organization form, before saving.** While two-factor is off on the deployment (`features.twoFactor: false` in `/api/v1/auth/config`), the `sys_organization` edit form says, under its title, that Require Multi-Factor Auth needs two-factor, that a save with it ticked is refused, and how to turn two-factor on (Require multi-factor authentication in Setup → Authentication, or `OS_AUTH_TWO_FACTOR=true`). When the save is refused, the server's refusal shows on the field, as before.
  - **Organization form, after an accepted save.** A save that turns `require_mfa` on for a row that stored it off adds a line to the saved toast: every member without an authenticator app must set one up, and is blocked from data once the MFA grace period ends (7 days unless changed in Setup → Authentication), counted from their first use after the change. A save of a row that already required it says nothing new.
  - **Enrollment screen.** `enrollTotp` and `verifyTotp` of `@object-ui/auth` now reject with the HTTP `status` and the server's `code` on the error (the message is unchanged). The authenticator step reads a `404` (the `/two-factor/*` endpoints are not mounted while two-factor is off) as a translated sentence saying enrollment is not available and who can turn it on, instead of `Two-factor enable failed (404)`, and `INVALID_PASSWORD` as the password screen's sentence. Any other refusal keeps the server's message.
  - **The widening.** `@object-ui/i18n` gains `auth.remediation.mfa.unavailable`, `console.organizationMfa.needsTwoFactor` and `console.organizationMfa.nowRequired` in all ten language packs. The two enrollment rejections gain the optional `status` and `code` properties.
- fdd0641: fix(auth): the sign-in page reads the sign-in methods the server has now, not the ones it had when the tab was opened (#30299)
  
  Clause-②: no
  Metadata-protocol: none
  
  The auth client kept the first `/auth/config` answer for the life of the page. An administrator who turned email and password off on the Authentication settings page (with another way in configured) and then signed out was shown the email and password form on the sign-in page, from the copy read while signed in, although the server refuses that form. The client now forgets the cached config whenever the tab is left without a session: on sign-out, and when a session read finds none (an expired session reaches the sign-in page without a sign-out). Readers on one page still share one request, and nothing changes while a session lasts.
- 7b10a30: fix(auth): the forgot-password page no longer says a reset link was sent on a deployment that sends no mail (#30366)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `GET /api/v1/auth/config` reports `features.emailDelivery`: `false` when no email service is wired or the stock `log` transport only writes mail to the server console. On such a deployment the forgot-password form used to answer every request with "Check your email — we've sent a password reset link", although no mail leaves. When the server reports `emailDelivery: false`, the success screen now says a reset link can't be emailed here and to ask an administrator, who can set a new password from Setup → Users.
  
  The text describes the deployment, never the address: it carries no address, and a known and an unknown address read the same, so the page adds no account-existence oracle. Only an explicit `false` changes it; a server that predates the flag (no `emailDelivery` key) or a failed config fetch keeps the "check your email" screen, since those deployments may well send mail.
  
  `ForgotPasswordFormLabels` gains `noDeliveryTitle` and `noDeliveryDescription`, and `AuthPublicConfig.features` gains `emailDelivery`. New strings `auth.forgotPassword.noDeliveryTitle` and `auth.forgotPassword.noDeliveryDescription` in all ten locales, passed by the Console's forgot-password page and `DefaultForgotPasswordPage`.
- 8a83814: fix(auth): with email+password sign-in off, phone sign-in on and no single sign-on, the login card draws the phone way in on first paint instead of a single sign-on view
  
  Clause-②: no
  Metadata-protocol: none
  
  `LoginForm` collapsed into the single sign-on view whenever the server turned email+password sign-in off (`emailPassword.enabled: false`), whether or not single sign-on existed. A deployment that signs in by phone only showed its users "Use a password instead" and, behind it, a "Back to single sign-on" button with no single sign-on anywhere. Now, with the password door shut, no single sign-on offered (`features.sso`) or enforced (`features.ssoEnforced`) and a phone way in advertised (`features.phoneNumber` or `features.phoneNumberOtp`), the form is drawn on first paint:
  
  - the identifier field reads "Phone number" (the existing `phoneLabel` / `phonePlaceholder` labels), since the server refuses an email address;
  - with phone OTP the only way in, the form opens on the verification-code step and offers no switch to a password form the server refuses;
  - no "Back to single sign-on" button, no sign-up link and no password-form description, all of which name a door the server refuses.
  
  A shut password door with single sign-on offered, declared enforcement, the no-method state and a failed config fetch (the password form, break-glass) are unchanged.
- 8b3e68d: feat(auth,app-shell): the create-organization dialog draws the host's organization-create choices and sends the picked edition
  
  Clause-②: yes (widening): `@object-ui/auth` declares the optional `features.organizationEditions` and widens `createOrganization`'s `edition` from 'developer' to string; every value accepted before is still accepted
  Metadata-protocol: none
  
  - **`@object-ui/auth`:** `AuthPublicConfig.features` declares `organizationEditions`, typed from `@objectstack/spec`'s `OrganizationEditionChoice` (`edition`, `label`, `hint`, `memberLimit`). `createOrganization`'s `edition` takes the `edition` value of any served choice (`string`), not only `developer`; it still rides the `edition` query parameter, and an absent value still sends none.
  - **Console (`CreateWorkspaceDialog`):** where `/auth/config` serves `features.organizationEditions`, the dialog draws one choice per entry under the name, with the host's label and hint as given. Every choice starts unchecked and at most one is picked; the picked choice's `edition` goes with the create call and is kept when a taken slug is retried. With the list absent or empty, or nothing picked, the dialog and its create call are unchanged.
- fe1249b: feat(auth): `createOrganization` can ask for a Developer Edition organization, and `AuthPublicConfig.features` declares `developerEditionCreate`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `createOrganization` takes an optional `edition?: 'developer'` and sends it as the `edition` query parameter of `POST /organization/create`, beside `timezone`. The body stays `{ name, slug, logo }`. With no edition, no parameter is sent and the request is unchanged. `AuthPublicConfig.features` declares the optional `developerEditionCreate` boolean that `@objectstack/spec`'s `AuthFeaturesConfigSchema` serves: `true` only where the host's create door accepts `?edition=developer`. No console surface offers the choice yet.
- f75466c: fix(console): a clean self-hosted install reads as a first run — the sign-in page leads with creating the owner account, sign-up says every problem inline at once, Home says each item once, and a wrong password on a box with no mail points to the administrator
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  What a visitor and an administrator see on a fresh deployment (objectstack#32021):
  
  - **Sign-in on a box nobody has an account on.** The page asked the first visitor "Welcome back". When `GET /api/v1/auth/bootstrap-status` answers `hasOwner: false` (the probe that already switched the card's footer between "Sign up" and "Have an invitation?"), the card is now titled "Set up this deployment" and leads with a "Create the owner account" button, with the sign-in form below it. The probe now runs for every posture that offers a form to a visitor not invited, not only `invite_only`. A probe that fails, or a box that has an owner, keeps "Welcome back" exactly as before.
  - **Sign-up.** `RegisterForm` is `noValidate` and checks every field on submit, so the browser's one-at-a-time bubble (in the browser's language) is gone, and a short password that also does not match shows both messages together, each under its own field with `aria-invalid` and `aria-describedby`. Three new labels, `nameRequiredError`, `emailRequiredError` and `emailInvalidError`, carry the empty-name, empty-email and malformed-email messages; the minimum stays 8, as the auth config serves none. The banner still carries what the server refuses.
  - **Home.** "No email service is set up" and "Connect an AI assistant" are each said once: the deployment notice keeps its email line (what it says and who sees it are ruled, objectstack#30120), and the first-run checklist leaves its Email delivery row out while that line is drawn; the checklist's assistant row, while it is not done, stands in for Home's Connect an AI Assistant card, which members (who get no checklist) still see. The notice now uses the same 1120px width as the rest of Home, and the checklist sits closer under it, so "Your apps" is not pushed below the fold.
  - **The checklist's assistant row** says it is about an external AI assistant over MCP, and that the built-in AI is set up separately.
  - **A wrong password with no mail transport.** When `/api/v1/auth/config` reports `features.emailDelivery: false`, the refusal says to ask the administrator to reset the password, instead of pointing to a reset email that never arrives.
  - **zh-CN wording.** The checklist names the current language and country in the reader's language; the managed-by note says 账号系统 instead of 「经身份服务写入」; and the AI settings page translates Embedder, Trace, Prompt and PII (向量化, 请求追踪, 提示词, 个人敏感信息).
  
  New `@object-ui/i18n` keys, in every pack: `auth.login.firstOwner.{title,description,createButton,signInDivider}`, `auth.login.errors.invalidCredentialsNoMail`, `auth.register.{nameRequiredError,emailRequiredError,emailInvalidError}` and `auth.register.firstOwner.{title,description}`. Nothing is removed or renamed.
- cc8c4b0: fix(console): a refused single sign-on says why in words an end user can act on, "Sign in with SSO" with no email asks for one, and a checkbox no longer draws as a circle
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The login page names each refusal.** A single sign-on refused with `SELF_REGISTRATION_CLOSED`, `account_not_linked`, `saml_error` / `invalid_saml_response` or `state_not_found` used to read "the sign-in link expired or was already used. Please try again." followed by the raw cause in parentheses. Each now has its own sentence ("Your account isn't set up for this system yet. Ask your administrator to invite you.", and so on). The code and the server's description, which are written for administrators, move behind a "Technical details" toggle under the banner. A code with no sentence of its own keeps the generic one.
  - **`LoginForm` checks the email before it asks the server.** Pressing "Sign in with SSO" with an empty or whitespace-only email field used to send the request and show the server's `email, organizationSlug, domain or providerId is required`. It now shows "Enter your work email to sign in with SSO." and sends nothing. The same sentence replaces the untranslated one a phone number in that field got. The text is the new `LoginFormLabels.ssoEmailRequiredText` label (optional; English default as above), which both login pages pass from `auth.login.ssoEmailRequiredText`.
  - **`@object-ui/i18n`** adds `auth.login.ssoEmailRequiredText` and `auth.login.errors.ssoAccountNotInvited`, `ssoAccountNotLinked`, `ssoResponseRejected`, `ssoStartFromLoginPage` and `ssoTechnicalDetails` to all 11 packs.
  - **Console theme:** the 16px checkbox drew `rounded-sm` at 10px under the theme's larger corner radius, so every checkbox looked like a radio button, for example the two independent toggles of "Edit Sign-In Options". The console stylesheet now gives the checkbox a 4px corner; every other `rounded-sm` is unchanged.
- 4c3abd6: fix(auth): signing in with a phone number and password on an account with two-factor sign-in on asks for the code, as the email path does, instead of saying "Invalid phone number or password."
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`AuthClient.signInWithPhonePassword`** now answers `SignInResult`, the same type `signIn` answers: a session, or `{ twoFactor: { methods } }` when the server accepted the password and holds a pending two-factor sign-in. Finish it with `verifySignInTwoFactor`. Code that reads `result.user` / `result.session` straight off the answer must check `result.twoFactor` first (the two members are optional on the union, as on `signIn`).
  - **`AuthContextValue.signInWithPhonePassword`** resolves `{ twoFactorRequired: boolean }` instead of `void`; on `true`, `twoFactorChallenge` is set and `LoginForm` draws the code step.
  - A custom `AuthClient` implementation (a test double, an alternative backend) keeps type-checking as long as it returns a session; it may now also return the challenge.
- 530788c: fix(auth): a session that ended on the server now returns the Console to the sign-in page on the next in-app navigation, instead of reading every 401 as a missing page or a network fault
  
  Clause-②: no
  Metadata-protocol: none
  
  When the session ended on the server (signed out elsewhere, expired, revoked), the Console kept the signed-in shell and answered each click with "Page Not Found" or "Couldn't load records … Check your connection", and only a full reload reached the sign-in page. Now a `401` answered to any API call made through `createAuthenticatedFetch` makes `AuthProvider` ask the server once whether a session is still held. When the server says there is none, the provider clears the session, and the route guard sends the visitor to `/login` with the current page as `?redirect=`, the same place a reload goes, so they sign back in where they were.
  
  Nothing else changes: a `403` or a `404` renders as before and asks nothing; a `401` while the server still holds the session (one endpoint refusing one request) leaves the page alone; a re-check the server does not answer (transport error) keeps the session; and with no session held, on the sign-in page included, a `401` is ignored, so there is no redirect loop. A burst of `401`s from one navigation makes one re-check.
- c04aa29: fix(auth): a sign-in refused because the identity provider deactivated the account says so, instead of "You have been banned… contact support"
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The login page tells a deactivation from a ban.** plugin-auth refuses the password sign-in of an account its identity provider deactivated through SCIM with `403 BANNED_USER` and `details: { cause: 'scim_deactivated' }`. The Console login page and `DefaultLoginPage` showed better-auth's "You have been banned from this application. Please contact support if you believe this is an error." for it. They now show "Your account has been deactivated by your organization. Contact your administrator." in the session's language. An administrator's ban answers with no `details` and keeps the server's wording.
  - **`@object-ui/auth`:** a refused call that goes through the auth client's error mapping now carries the response body's `details` object on the thrown error (`error.details`), beside `code`, `message`, `dependents` and `userMessage`. A `details` value that is not a plain object is not carried.
  - **`LoginForm`'s `errorMessages`** is read under `CODE:cause` first (the refusal's `code` and `details.cause`, for example `BANNED_USER:scim_deactivated`), then under `CODE`, then the server's message is shown. A refusal with no cause, or with a cause the map has no entry for, answers exactly as before.
  - **`@object-ui/i18n`** adds `auth.login.errors.accountDeactivated` to all 11 packs.
- 6cde924: fix(console): a refused organization delete lists what the organization still holds, by object label, in the user's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `@object-ui/i18n` gains two keys in every shipped locale pack, so the published `en` export and `TranslationKeys` (`typeof en`) widen: `organization.settings.deleteRestricted` (the refusal's frame sentence) and `organization.settings.deleteRestrictedOther` (the "Other records" line). No key is removed or renamed; `organization.settings.deleteDescription` and `organization.settings.deleteConfirmDescription` keep their keys and change their text.
  
  The organization delete is refused with 409 `DELETE_RESTRICTED` while the organization still owns records, and the answer lists them as `dependents: [{ object, count }]`. The console showed that refusal as the server's English sentence, with internal table names such as `sys_billing_invoice_line`, in every language. Now the confirm dialog stays open and lists the remaining records itself: each object under its label from the loaded translation bundle, with its count, and every object no label resolves for counted on one "Other records" line. No API name and no server English is shown.
  
  The danger-zone and confirm copy no longer promise that all data is permanently deleted. In every shipped locale they say what the delete does: it removes the organization with its members and invitations, and it is refused, removing nothing, while the organization still holds records.
  
  `@object-ui/auth`: an auth-client rejection now carries the body's `dependents` (entries without an `object` dropped, a withheld count left out) and a producer-marked `userMessage`, beside `code` and `message`. Nothing else about the thrown error changes.
- 7f5a237: fix(auth): the Console's phone-code sign-in and verify-email page continue to the two-factor prompt when the account has an enrolled second factor
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`AuthClient.signInWithPhoneOtp`** now answers `SignInResult`, the same type `signIn` and `signInWithPhonePassword` answer: a session, or `{ twoFactor: { methods } }` when the server accepted the code for an account with an enrolled second factor. Finish it with `verifySignInTwoFactor`. It used to reject with "No account is registered for this phone number." for that answer. Code that reads `result.user` / `result.session` straight off the answer must check `result.twoFactor` first.
  - **`AuthContextValue.signInWithPhoneOtp`** resolves `{ twoFactorRequired: boolean }` instead of `void`; on `true`, `twoFactorChallenge` is set and `LoginForm` draws the same code step the password sign-in paths reach. A hand-built `AuthContextValue` (a test double passed to `AuthCtx.Provider`) whose `signInWithPhoneOtp` resolves nothing must now resolve `{ twoFactorRequired: false }`.
  - **Console `/verify-email`**: when verifying the address would also sign in an account with an enrolled second factor, the page says the email is verified (it used to say verification failed) and sends the person to sign in, where the two-factor step follows.
  - A custom `AuthClient` implementation (a test double, an alternative backend) keeps type-checking as long as it returns a session; it may now also return the challenge.
- 633cce6: fix(auth): the forgot-password form sends one reset request at a time
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/auth`:** `ForgotPasswordForm` ignores a submit while its reset request is pending, so a fast double or triple click on "Send reset link" sends one `POST /request-password-reset`, not one per click. The button shows its submitting label and, like the email field, is disabled until the request answers; a request that fails (a 429 included) releases the form, so the next submit is sent. Before, the form's only guard was the provider's `isLoading`, which tracks the session read and was never raised for this call. The phone (SMS code) branch is unchanged.
- f127b04: fix(plugin-auth)!: under invite_only, a self-serve sign-up is admitted only by the invitation it presents
  
  Clause-②: yes (narrowing) — under the `invite_only` audience posture an email-and-password sign-up for an invited address is admitted only when it presents that invitation's id as `invitationId`, and the address alone is refused `SELF_REGISTRATION_CLOSED`; a social OAuth creation is admitted by an invitation only when its identity provider verified the address. The sign-up request widens: `RegisterRequestSchema` and `RegisterRequest` gain `invitationId`, `SignUpData`, `RegisterForm` and the auth context's `signUp` gain it, and `os register` gains `--invitation`.
  Metadata-protocol: added — RegisterRequest gains the optional invitationId key (packages/spec/authorable-surface/api.json)
  
  <!-- adr-0087: not-required (no-migration-prescription) No key is removed, renamed or re-shaped and no stored row is rewritten: RegisterRequest gains an optional key, and a sign-up under invite_only that does not present its invitation is refused with the posture's existing code and message. -->
  
  **BREAKING** accept-set narrowing at the email-and-password sign-up door (`@objectstack/plugin-auth`), under the `invite_only` audience posture, the default.
  
  A sign-up under `invite_only` presents the invitation it is admitted by: the invitation's id, the last segment of the `/accept-invitation/` link the invitation mail carries, sent in the `/sign-up/email` body as `invitationId` beside `email`, `password` and `name`. The invitation must be pending, unexpired and addressed to that email. Anything else is refused `403 SELF_REGISTRATION_CLOSED` with the same message an uninvited sign-up gets, and nothing is written.
  
  **Upgrading.** A client that signs an invitee up sends `invitationId` beside the `email`, `password` and `name` it already sends. The one-line fix: send the id the invitation link carries as `invitationId`.
  
  **Who moves.** Nothing in this repository: the Console, the SDK, the CLI, the `@objectstack/verify` harness and the test fixtures all present the id; a client outside it that signs invitees up under `invite_only`, such as a custom front-end or a script, sends the accept link's last path segment as `invitationId`.
  
  **Operators.** Deploy the Console bundle together with the server; on a deployment with no mail transport, hand the invitee the link with the invitation's **Copy Invite Link** action; give an out-of-band recovery invitation row an `id` of your own, which the sign-up sends; and review accounts created before the upgrade that are unverified and hold or accepted an invitation.
  
  - **Unchanged:** the first account of a new deployment, and the operator's own provisioning (admin create, SCIM, the boot command's seed), need no invitation. The `open` and `email_domain` postures match an invitation by address as before. A magic-link or email-OTP creation, whose own flow answers from the mailbox, matches by address; an SSO provider's creation is unchanged.
  - **Social OAuth under `invite_only`:** a creation through a social provider is admitted by an invitation only when the provider verified the address; otherwise it is refused with the same code as an uninvited sign-up.
  - **No mail transport:** hand the invitee the link with the invitation's **Copy Invite Link** action; it carries the id.
  - `@objectstack/spec`: `RegisterRequestSchema` declares the optional `invitationId`.
  - `@objectstack/client`: `auth.register()` sends it through, typed by the widened `RegisterRequest`.
  - `@objectstack/cli`: `os register --invitation ID`.
  - `@objectstack/verify`: the harness's `signUp` presents the invitation it seeds.
  - `@object-ui/auth`: `SignUpData.invitationId`, `RegisterForm`'s `invitationId` prop and the sixth argument of the context's `signUp` send it.
  - `@object-ui/console`: `/register` opened from an invitation link sends that link's id with the sign-up; so does `@object-ui/app-shell`'s `DefaultRegisterPage`, whose package now also exports `invitationIdOf`.
- c0abfb7: fix(auth,app-shell): every sign-out clears the browser storage the signed-out user's session wrote
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/auth`:** every sign-out path clears the `localStorage` and `sessionStorage` keys the session wrote: `signOut()`, and any session read the server answers with "no session" in a browser that has held a session (a session that expired, was revoked or was ended in another tab, at boot or in place). It is the same allowlist sweep a change of session user already runs. The sweep leaves the session token key (`auth-session-token`, which the auth client manages itself), the session-user pointer (`auth-session-user-id`), the theme (`vite-ui-theme`) and the sign-in page language (`objectui-locale`, `objectui-locale-seed`). A session read the server does not answer (a network failure, or an error status other than 401) is not a sign-out and clears nothing. Server-side user preferences are not changed. A host that keeps its own setting in browser storage under another key finds it cleared at sign-out, as it already was when a different user signed in.
  - **`@object-ui/app-shell`:** a list's search write still waiting on its debounce is dropped before `signOut()` ends the session, and as soon as a session ends any other way, so none is written after sign-out.
- Updated dependencies [7d0b47c]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [ac890f5]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [25fea77]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bb86ff9]
- Updated dependencies [2046d21]
- Updated dependencies [243eba1]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [b55d6ab]
- Updated dependencies [aad1603]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [5268f50]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [f4d9c09]
- Updated dependencies [c77dd17]
- Updated dependencies [ebe0a98]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [8cf1fd0]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [3fed8ce]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [8aaa69f]
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [2b3e3eb]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [f56354c]
- Updated dependencies [5f84ef0]
- Updated dependencies [fdfcc7a]
- Updated dependencies [e627eaa]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [1368536]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [e336a33]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [a888c5c]
- Updated dependencies [9ae8291]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [0b23b2a]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
  - @objectstack/spec@18.4.0

## 18.3.0

### Patch Changes

- 4daad78: docs: the README's Contributing Guide and Roadmap links point at the ObjectStack repository (objectstack#26080)
  
  Every package README linked its "Contributing Guide" and "Roadmap" to `CONTRIBUTING.md` and `ROADMAP.md` in the archived `objectstack-ai/objectui` repository. Those documents now live at the root of `objectstack-ai/objectstack`, which is where the links point; the `@object-ui/console` README's roadmap links move there too. No code, export or behaviour changes.
  
  Clause-②: no
  Metadata-protocol: none
- 319d6fa: feat(auth,app-shell,i18n,console): an invitation link opened signed out names the inviter and the organization on the sign-in and sign-up pages
  
  Clause-②: no
  Metadata-protocol: none
  
  A visitor who opened an invitation link while signed out landed on 「接受邀请 · 请使用收到邀请的邮箱。」 and then 「注册账号并加入」, and neither page said who had invited them or to which organization. The server has answered that question anonymously since `GET /api/v1/auth/organization/invitation-preview?id=ID`, but no page read it.
  
  - **`@object-ui/auth`:** `getInvitationPreview(invitationId)` on the auth client, `AuthProvider` and `useAuth()`, with the `AuthInvitationPreview` type (`organizationName`, `inviterName`, `email`). It needs no session. It resolves the preview, resolves `null` for the server's not-found answer, and rejects with the server's `code` and the HTTP `status` on any other failure.
  - **`@object-ui/app-shell`:** `useInvitationPreview(redirect)` and `invitationArrivalCopy(page, preview, t)`. `DefaultLoginPage` and `DefaultRegisterPage` use them for a visitor arriving from `/accept-invitation/ID`, and the card reads 「林晓 邀请你加入 晓林装饰工作室」. The masked invited address (`z***@example.com`) is shown as the address to use. It never fills the email field, because a masked value is not an address. An unknown or expired invitation, a failed read, or a server without the route keeps the generic copy.
  - **`@object-ui/console`:** the console's own `/login` and `/register` do the same.
  - **`@object-ui/i18n`:** `auth.login.invitationPreviewTitle`, `auth.login.invitationPreviewTitleNoInviter`, `auth.login.invitationPreviewDescription` and `auth.register.invitationPreviewDescription`, in all ten locale packs.
  
  What to do: nothing. A host that mocks `useAuth()` without `getInvitationPreview` keeps the generic invitation copy.
- 4373103: fix(auth): sign-out follows the provider-logout redirect that better-auth answers, so signing out of a hosted environment also ends the cloud session
  
  Clause-②: no
  Metadata-protocol: none
  
  On an environment signed in through an identity provider (ObjectOS Cloud, or any OIDC provider wired through `oidcProviders`), 退出登录 ended only the environment session. better-auth's `POST /sign-out` already answers `{ success: true, url, redirect: true }` for such a user, with `url` pointing at the provider's end-session endpoint, but the Console ignored it. The provider session survived, and 「使用 ObjectOS Cloud 继续」 signed the next person on a shared browser straight back in as the user who had just signed out, with no password.
  
  - `createAuthClient().signOut()` now sends `callbackURL` = the SPA's own sign-in page (`<basename>/login`, so `/_console/login` on a hosted environment). better-auth passes it to the provider as `post_logout_redirect_uri`.
  - When the answer carries `redirect: true` with an absolute `http:` or `https:` URL, the client clears the bearer token and then sends the window there with `window.location.assign`. Any other URL is ignored.
  - `AuthProvider.signOut()` still resets its state and purges the tab's cached metadata before the page unloads. The header's 退出登录, the user menu and the remediation overlay's sign-out link all go through it.
  
  What to do: nothing. A deployment without a provider gets `{ success: true }` from better-auth, and sign-out keeps its in-app route to the sign-in page. To end the provider session as well, register the environment's sign-in page (`<origin>/_console/login`) as a post-logout redirect URI with the provider.
- 7587fd4: docs(ui): package homepages and README links point at objectstack.ai/docs; objectui.org is retired
  
  Clause-②: no
  Metadata-protocol: none
  
  The ObjectUI documentation site at objectui.org is retired. Its pages now live in the ObjectStack docs, mostly under [User Interface](https://objectstack.ai/docs/frontend). Every `@object-ui/*` package's `homepage` and README links now go to the matching page there, and the old objectui.org addresses answer with a permanent redirect to the same page. The `description` fields spell the product name "ObjectUI". The `@objectstack/skills` bundle's ObjectUI skill links to the same pages. Nothing else changes in what these packages ship.
- 0561a98: fix(console-auth): an invitation link the server no longer knows reads "This invitation link is no longer valid" instead of offering a sign-up it will refuse, and a refused invitee is told which address the invitation was sent to
  
  Clause-②: no (`getInvitationPreview`'s exported signature is unchanged; it now resolves `null` only for the preview door's own not-found body, which is what its documented contract already said)
  
  Metadata-protocol: none
  
  The signed-out invitation preview answers one 404 for an unknown, expired, accepted, rejected or cancelled invitation. The login and register pages read that 404 as "no preview", kept the "Accept your invitation … Create an account and join" flow, and the sign-up then failed with "Self-registration is not open on this system. Ask an administrator for an invitation." — telling a person holding an invitation link to go and get one.
  
  - **A dead link.** All four pages (the console's `/login` and `/register`, and app-shell's `DefaultLoginPage` and `DefaultRegisterPage`) now show "This invitation link is no longer valid" with a link to the plain sign-in, and no sign-up prompt or form. The copy does not say which of the five cases it is, because the server does not say.
  - **A refused invitation sign-up.** A `SELF_REGISTRATION_CLOSED` refusal on a register page opened from an invitation link reads the preview again. If the invitation is gone, the page shows the same notice. If it is still pending, the refusal reads "This invitation was sent to i***@example.com. Register with that address to accept it.", using the masked address the preview already returns.
  - **`@object-ui/auth`.** `getInvitationPreview` resolves `null` only for a 404 that carries the door's `RESOURCE_NOT_FOUND` body. A 404 without it (a server that does not have the route) now rejects like any other failed read, so a page keeps its generic invitation copy instead of calling a valid link dead.
  - **`@object-ui/app-shell`.** New `useInvitationArrival` (`preview`, `gone`, `recheck`) and `InvitationGoneNotice`; `useInvitationPreview` is unchanged. `signUpRefusalMessages` takes an optional invitation argument.
  - **`@object-ui/i18n`.** Five new keys in all ten packs: `auth.login.invitationGoneTitle`, `auth.login.invitationGoneDescription`, `auth.login.invitationGoneSignIn`, `auth.register.errors.invitationSentTo`, `auth.register.errors.invitationAddressOnly`.
- b339465: fix(plugin-auth): Create User with no email names Email, and a wrong password on the password-change screen reads in the user's language
  
  Clause-②: no
  Metadata-protocol: none
  
  - **The refusal.** Create User with neither an email nor a phone number used to answer "Either email or phoneNumber is required", naming a request key the dialog does not show. It now answers "Email is required", or "Email or phone number is required" where phone sign-in is on. The status (400) and code (`INVALID_REQUEST`) are unchanged.
  - **The password-change screen.** A wrong current or temporary password is refused with the code `INVALID_PASSWORD` and the English message "Invalid password", but `createAuthClient`'s `changePassword` threw a bare `Error` that dropped the code, and the screen showed the message as it came. `changePassword` now keeps the code on the thrown error, and the screen shows a translated sentence for that code in every console language pack. Any other refusal still shows the server's message.
- fc5d509: feat(plugin-auth): opt-in Cloudflare Turnstile on email sign-up — off unless both `OS_TURNSTILE_SITE_KEY` and `OS_TURNSTILE_SECRET_KEY` are set
  
  Clause-②: yes (widening: the public auth config gains `features.turnstileSiteKey`, served only while the challenge is on; `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS` and `AuthFeaturesConfigSchema` gain `turnstileSiteKey`; with the challenge on, `/sign-up/email` answers better-auth's `captcha` refusals `400 MISSING_RESPONSE`, `403 VERIFICATION_FAILED` and `500 UNKNOWN_ERROR`; two new env vars; `@object-ui/auth` gains `TurnstileWidget`, `TURNSTILE_SCRIPT_URL`, `RegisterForm`'s `turnstileSiteKey` prop and `captchaFailed`/`captchaRetry` labels, `SignUpData.captchaToken` and a fifth `signUp` argument; `@object-ui/app-shell` gains `signUpCaptchaFailedMessage`)
  Metadata-protocol: added
  
  A deployment can now ask for a human check before an email/password account is created. Set both variables and:
  
  - **The server** mounts better-auth's `captcha` plugin with the `cloudflare-turnstile` provider on `/sign-up/email` only. A sign-up without a token in the `x-captcha-response` header is refused before anything is read or written, a token is verified with Cloudflare using the secret, and a verification that cannot complete fails closed. Sign-in and password reset are not challenged (better-auth's default list would have included them; it is overridden). The per-address rate limit still runs first. Server-side registrations through `auth.api.signUpEmail` (the development admin seed, demo staff) are unaffected.
  - **The public auth config** (`GET /api/v1/auth/config`) serves `features.turnstileSiteKey`, the public site key, and never the secret.
  - **The Console** renders the challenge on `/register` and on the first-run `/setup` wizard, holds submit until it is solved, and sends the token. A failed, expired or refused challenge shows one retry message, never Cloudflare's code or the plugin's text. The Console document's content-security-policy admits `https://challenges.cloudflare.com` in `script-src` and `frame-src` only while both variables are set.
  
  With either variable unset or blank nothing changes: no plugin, no config key, no widget, the same policy. A deployment that sets only one gets one boot `warn` naming the missing variable.
- 49aba82: fix(auth): sign-in, password reset and the authenticator set-up work at phone width
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured in a real Console at 375 and 390 px, against the showcase and CRM examples. No page scrolled sideways, but three things failed on a phone, and all three are fixed. Above the `sm` breakpoint nothing changes.
  
  - Every control on the sign-in, forgot-password and reset-password pages, and in the remediation overlay, was under the 44 px touch-target floor: 40 px fields and buttons, a 28 px show-password toggle, text links 14 to 17 px tall, the 32 px language button. Below `sm` each is now at least 44 px. Links inside a sentence keep their size.
  - The sign-in and forgot-password fields used 14 px text, so iOS zoomed the page each time one took focus. They use 16 px on a phone.
  - The authenticator set-up step of the remediation overlay (QR code, backup codes, code field) is taller than a phone screen once the keyboard is up, and the overlay did not scroll: the heading went off the top and the Verify button under the keyboard, out of reach. The overlay now scrolls.
  
  What to do: nothing.
- d8b7ef4: fix(auth): a user with two-factor sign-in on is asked for their code after the password, instead of staying on the sign-in page
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A user who turned on two-factor sign-in (an authenticator app) and signed in with their password could not get into the Console: the server accepted the password and asked for the second factor, the Console dropped that answer, and the sign-in page stayed as it was, with no code field and no message.
  
  The sign-in form now shows a second step: the 6-digit code from the authenticator app, or one of the backup codes saved at set-up. A wrong code says so in place and the user can try again; "Back to sign in" returns to the password step. When the server ends the attempt (too many wrong codes, or ten minutes passed), the password step comes back with the reason. Both login pages (the Console's and `DefaultLoginPage`) show the step, in every language pack.
  
  Added to `@object-ui/auth`: `AuthClient.signIn` answers `{ twoFactor: { methods } }` for such an account (exported `SignInResult`, `TwoFactorChallenge`, `TwoFactorMethod`); `AuthClient.verifySignInTwoFactor(code, 'totp' | 'backup-code')` finishes it (`SignInTwoFactorCodeKind`); `useAuth()` gains `twoFactorChallenge`, `verifySignInTwoFactor` and `cancelTwoFactorChallenge`, and its `signIn` resolves `{ twoFactorRequired }`; `LoginFormLabels` gains ten `twoFactor*` labels. `@object-ui/i18n` gains the matching `auth.login.twoFactor*` and `auth.login.errors.twoFactor*` keys.
  
  What to do: nothing, unless you pass your own `AuthClient` to `AuthProvider`. `verifySignInTwoFactor` is a required member of `AuthClient`, so such an implementation must add it to type-check (and its `signIn` may now answer `{ twoFactor }`).
- f2bf293: fix(auth): the sign-in card says no sign-in method is available instead of showing SSO-only copy when email+password is off and nothing else is advertised
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  With email+password sign-in turned off (`PUT /api/settings/auth {"email_password_enabled": false}`) and no SSO, the sign-in page read "Sign in with your organization's single sign-on" with no SSO button, plus a "Use a password instead" link to a form the server refuses (`EMAIL_PASSWORD_DISABLED`). Nobody could tell why there was no way in.
  
  - **`@object-ui/auth`:** `LoginForm` reads SSO enforcement only from the server's `features.ssoEnforced`; `emailPassword.enabled: false` now means the password door is shut, not that an identity provider stands in front of it. When the server also advertises no SSO, no social or OIDC provider and no phone sign-in, the card shows "No sign-in method is available. Contact your administrator." with nothing to click and no sign-up link. The SSO line is drawn only under declared enforcement or when SSO is on, and the "Use a password instead" link only while the form it opens holds a method the server accepts (email+password, the SSO button or phone sign-in). New optional label `LoginFormLabels.noSignInMethodText`.
  - **`@object-ui/i18n`:** `auth.login.noSignInMethodText` in all ten locale packs.
  - **`@object-ui/app-shell`, `@object-ui/console`:** both sign-in pages pass the translated label.
  
  Unchanged: an SSO-enforced deployment keeps its SSO-only view and break-glass link, and a failed `/auth/config` read still falls back to the password form.
  
  What to do: nothing. A host that does not pass `noSignInMethodText` gets the English default.
- 925e860: fix(auth): when SSO is the way in, the sign-in card offers the SSO email field and "Sign in with SSO" on first paint
  
  Clause-②: no
  Metadata-protocol: none
  
  On a deployment that advertises SSO (`features.sso`) and either enforces it (`features.ssoEnforced`) or has email+password sign-in turned off (`emailPassword.enabled: false`), the sign-in card first showed only the SSO-only sentence and a "Use a password instead" link. The email-routed "Sign in with SSO" button, the deployment's only working way in, sat inside the password form and appeared only after that link was clicked; with the password door shut, that link opened a form whose password half the server refuses.
  
  `LoginForm` now draws the email field and the "Sign in with SSO" button in the SSO-only view itself, with no password field. Under enforcement, "Use a password instead" still reveals the password form for the break-glass admin, and "Back to single sign-on" returns to the SSO view. With email+password sign-in turned off, that link is now offered only when phone+password sign-in is on, since otherwise the form it opens is one the server refuses. A deployment with federated providers only, a server whose password form is shown, and the no-method state are unchanged. No new label: the field reuses `emailLabel` and `emailPlaceholder`, the button `ssoButton`.
  
  What to do: nothing.
- Updated dependencies [ea025d3]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [8eeb3b3]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [0fb0dda]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [385aa12]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [fbb8bec]
- Updated dependencies [aad9ad5]
- Updated dependencies [e0aed00]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [8441a01]
- Updated dependencies [0027c4a]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [dc4755c]
- Updated dependencies [4793aa4]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [7e3822c]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [3739d8d]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [11a7f96]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [001c04b]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ba0084e]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [e7a6cc7]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [5114b0e]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [9467a1b]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [d68d129]
- Updated dependencies [a20dcae]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [31204d1]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [4b06a54]
- Updated dependencies [ebbb5b8]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [d0f308c]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [55a4898]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [b64980a]
- Updated dependencies [bbb98c4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0

## 18.2.0

### Minor Changes

- 9a0af4e: **BREAKING** Object UI's changes from its 18.1.0 release to the day it moved into this repository, released here as one entry. They are objectui commits `a3c0da9`..`9e1fe03`, the release commit to the freeze. Their 65 changesets came across with the code under `ui/.changeset/`, which `changeset version` does not read, so this entry carries them into the release. Each of those 65 files stays in `ui/.changeset/` unchanged, as the full record of its change. Five of the changes are breaking retirements; each has a paragraph below and points at the file that holds its migration table.
  
  <!-- adr-0087: not-required (no-migration-prescription) The five retirements below shipped in objectui before it merged into this repository, and each one is an `@object-ui/*` surface: a renderer node type and its schema (`html`), a widget source member (`module`), exports nothing read, three providers that duplicated `@object-ui/react` and `@object-ui/app-shell` names, and nine `@object-ui/types` schema keys. None is an `@objectstack/spec` key, object definition or stored shape, so the ADR-0087 registries in `packages/spec` have no entry to write and `objectstack migrate meta` has nothing to rewrite. objectui had no conversion registry; each old spelling is refused by name, at validation or by the compiler, and each change ships its own migration in the original changeset this entry points to, which is why this entry does not restate them (maintainer ruling 28 = B on objectstack#25831). -->
  
  ### The raw-HTML `html` node type is retired (objectui#13449, PR #13475)
  
  `@object-ui/components` no longer registers `html` or `ui:html`, `@object-ui/core` drops it from the public blocks, and `@object-ui/types` no longer exports `HtmlSchema`. Its renderer wrote the authored string into the page with no sanitiser. A page that still names the node draws the unknown-component panel, and `objectui validate` refuses `type: "html"` by name. The `html` field type is a different layer and stays. Migration: `ui/.changeset/13449-retire-html-renderer.md`.
  
  ### The `module` widget source is retired (objectui#13450, PR #13473)
  
  `WidgetRegistry` no longer loads a widget's code from a URL at runtime, and `@object-ui/types` no longer exports `WidgetSourceModule`. That loader was a runtime dynamic import and needed `unsafe-eval` under a strict content security policy. A manifest that still declares the `module` source is refused before anything is fetched, with a message that names both replacement sources. Migration: `ui/.changeset/13450-retire-widget-module-source.md`.
  
  ### Nine zero-consumer modules are retired and the runner is private (objectui#13453 part 1, PR #13506)
  
  `@object-ui/core` drops the fluent schema builders and the drag-and-drop, keyboard and sharing protocol bridges. `@object-ui/react` drops `useFocusTrap`, `useFocusReturn`, `useRovingFocus`, `usePageTransition`, `useSchemaPersistence` and `createLocalStorageAdapter`. `@object-ui/collaboration` drops `LiveCursors`. The test-only reset helpers are no longer on the package roots of `@object-ui/core`, `@object-ui/app-shell`, `@object-ui/types` and `@object-ui/plugin-detail`. Nothing in ObjectUI read any of them. `@object-ui/runner` is now private. Details: `ui/.changeset/13453-core-retire-dead-modules.md`, `13453-react-retire-dead-hooks.md`, `13453-collaboration-retire-live-cursors.md` and `13453-test-helpers-off-barrels.md`.
  
  ### The providers trio is retired (objectui#13453 part 2, PR #13507)
  
  `@object-ui/providers` no longer exports `DataSourceProvider` / `useDataSource`, `MetadataProvider` / `useMetadata` or `ThemeProvider` / `useTheme`. They duplicated names that `@object-ui/react` and `@object-ui/app-shell` publish with different implementations. `UploadProvider` and the upload adapters are unchanged. Migration: `ui/.changeset/13453-providers-retire-trio.md`.
  
  ### Nine duration keys carry their unit in their name (objectstack#25762, PR #13515)
  
  Nine keys on `carousel`, the three chatbot nodes, `ActionSchema`, `ActionSchema.retry`, `toast`, `tooltip`, `hover-card` and `report` now end in `Ms` or `Seconds`. The value and its unit do not change. An old key is refused at its own path with a message that names the new key, and its TypeScript member is `never`. Migration table: `ui/.changeset/25762-duration-keys-carry-unit.md`.
  
  ### Also in this range
  
  - Every package's `react` / `react-dom` peer range is `^19.0.0` (was `^18.0.0 || ^19.0.0`): a React 18 host is no longer supported (objectui#13465, PR #13481).
  - The `react-pages` capability (`kind: 'react'` pages) now defaults to off in `@object-ui/core`; a host turns it on. The Console sets zod's `jitless` before any module runs, so zod no longer probes for `eval` (PR #13526).
  - An invalid `gantt` block is refused with each schema issue named, instead of drawn (objectui#13459, PR #13490). An action's `confirmText` or `successMessage` with no template hole is shown exactly as written (objectui#13476, PR #13482).
  - A record section whose fields are all empty folds into one "Show N empty fields" row (objectui#13386, PR #13483). The list, gallery, map and timeline record preview mounts `RecordDetailPanel` (PR #13486).
  - Bulk actions keep each failed record's id and reason, and refresh the bound list once per run (objectui#13442, PR #13474). The AI build chat's plan card says how the build will land (objectui#12724, PR #13508). Assistant answers render text and charts in stream order (objectui#13492, PR #13500).
  - Inline locale-map labels and descriptions on reports and pages show in the viewer's language (objectui#13470, #13488; PRs #13487, #13501). Positions show by label in a permission set's assigned users (objectui#13477, PR #13493). The translation preview draws the `positions` and `permissions` groups (objectui#13478, PR #13485). Calendar events with a lookup `titleField` show the record's display name (PR #13480). Unlabeled datasource enum selects get readable option labels (objectui#13353, PR #13499).
  - More console pages are translated (objectui#13460, PRs #13489, #13503). Icon-only buttons have accessible names and clickable controls are keyboard-reachable (objectui#13461, PR #13494).
  - Every published package declares `sideEffects` (objectui#13464, PR #13495). One `react` 19.3.0 line and one `zod` `^4.6.5` range across the packages, and single-copy pins for `@ai-sdk/react`, `ai` and `better-auth` (objectstack#25685, #25727; PRs #13472, #13496, #13512).
  - Tooling and test-only changes for the merge, which publish nothing: workspace-root readers and test assumptions (objectstack#25723, #25733; PRs #13484, #13498) and warm test imports (objectstack#25763, PR #13513).
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed

### Patch Changes

- ff91895: fix(auth,console): the sign-up form shows a password mismatch under the confirm field, and the register page links privacy and terms
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Mismatch on the field.** `RegisterForm` showed "Passwords do not match" as the error banner at the top of the form, above the name field. The message now sits under the confirm-password input, which carries `aria-invalid` and names the message through `aria-describedby`. Editing either password clears it. The banner still carries what the server refuses (an existing account, a closed registration). The text is the same `labels.passwordMismatchError`, so no locale key changes. Every page that renders `RegisterForm` gets this.
  - **Legal links on sign-up.** The console's `/register` now draws the same footer as `/login`: the locale switch, plus the privacy and terms links that `GET /api/v1/auth/config` serves as `features.privacyUrl` / `features.termsUrl`. A link appears only when its URL is served and is an http(s) URL or a same-origin path. Both pages now read the links through one shared reader.
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [47af3dd]
- Updated dependencies [07586f5]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [c8cb510]
- Updated dependencies [9494dd8]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/spec@18.2.0

## 18.1.0

### Minor Changes

- ff77cfc: On a cloud-managed environment (`features.cloudManaged: true` from `/auth/config`), the console says what the server already enforces. Setup → Users shows one line saying where people are invited (the organization, in the cloud) and marks a user who holds no permission set beyond the baseline as "Not authorized", read from their `sys_user_permission_set` and `sys_user_position` rows. The identity import entry is not offered, the organization members page shows a note instead of Invite member, and the recovery-password reminder does not show. With the flag absent or `false`, nothing changes.
  
  `AuthPublicConfig['features']` gains `cloudManaged`. `ObjectGrid` gains the `rowAdornment` host prop, a node drawn beside one row's title (the declared name field's cell, else the first shown column, and the card title in the card view), and `ListView` forwards its own `rowAdornment` to the grid.
  
  Clause-②: yes
  Metadata-protocol: none
- 2958f17: The console knows the `external` organization role that objectstack#25515 added to `@objectstack/spec`'s membership vocabulary (objectui#13427). Without it `ORG_ROLE_LABELS` no longer type-checked against an `@objectstack/spec` that lists the role.
  
  `@object-ui/auth` exports `ORG_ROLE_EXTERNAL` and labels it (`organization.roles.external`, "External"). Every pack in `@object-ui/i18n` carries the key; zh reads 外部成员, as the server's own `sys_member.role` option does. Wherever the installed spec lists the role, the invite dialog offers it to every issuer who can invite, a delegated admin included, because objectstack's invitation cap admits it from any issuer: it confers less than a member. Owners and admins can also set it from the members page. On the grade ladder it sits with `member`, as it does in objectstack's cap, so it never unlocks an administrative affordance.

### Patch Changes

- 0984c77: The `@objectstack/*` pin moves from `915e940499` to objectstack `e649c2d91e`, the 18.1.0 release commit (objectstack#25606), past objectstack#25483 and objectstack#25564, which ship together in that release (objectui#13440).
  
  `@object-ui/auth` now takes `ORG_ROLE_EXTERNAL` from `@objectstack/spec`'s `MEMBERSHIP_ROLE_EXTERNAL` instead of spelling the literal. The exported name and its value (`'external'`) are unchanged, and `ORG_ROLE_LABELS` is typed by `OrgRole` alone again. The published module now imports that constant, so it needs an `@objectstack/spec` that exports it (18.1.0 or later); the publish step floors the `@objectstack/*` ranges at the release that contains the pin. With that spec the invite dialog lists `external` among the roles it offers, as objectui#13427 described for a spec that lists the role.

## 18.0.0

### Major Changes

- 6f3299f: objectui moves to major 18, following `@objectstack/*` from 17 to 18 (objectui#12334). objectui's major is not a count of its own breaking changes: it tracks the major of the `@objectstack/spec` its packages depend on, so that the same major means compatible across the two projects. These packages already declare `@objectstack/*` on the 18 line (objectui#12030), so every package in the fixed release group crosses to 18 together. It is the one `major` that rule admits: objectui's own breaking changes ship as `minor`, described in their entries.
  
  The 18 line is released from Changesets pre mode on the `next` tag (`.changeset/pre.json`), as `@objectstack/*` 18 is: these releases are `18.0.0-next.N` on the npm `next` dist-tag, and they do not move `latest`. The first `18.0.0` on `latest` comes when `@objectstack` 18 is generally available and this repository leaves pre mode.
  
  What a consumer must do to take it is in the `@objectstack/*` 18 entry of this release (objectui#12030): move its own `@objectstack/*` packages to the 18 line at the same time.

### Minor Changes

- f1a177c: `LoginForm` shows its "Don't have an account? Sign up" row only when the caller passes `registerUrl` (objectui#11634). The prop used to default to `'/register'`, so a caller that passed `undefined` to withhold the link got it back. Both console login pages pass `undefined` when the server's `/auth/config` reports `emailPassword.disableSignUp: true`, so a deployment with sign-up turned off still offered a sign-up link. The server refused the sign-up and `/register` sent the user back to the login page.
  
  **Behaviour change.** A `LoginForm` rendered without `registerUrl` no longer shows a sign-up link. A caller that left the prop out and relied on the `'/register'` default now passes the URL itself, `registerUrl="/register"`, to keep the link. The console app's login page and `@object-ui/app-shell`'s `DefaultLoginPage` already pass the URL whenever sign-up is on, so neither changes. Leaving the prop out, or passing `undefined`, is the one way to render no link: no second "off" value is added.
  
  **Clause-②: no.** The prop's type is unchanged (`registerUrl?: string`). No export, prop, type member or i18n key is added or removed.
- daa7caf: The console's login and register pages offer a generic sign-up only where the server would accept one (objectui#11691). `/api/v1/auth/config` states the sign-up rule as two keys, `emailPassword.disableSignUp` and `features.audiencePosture`, and the server deliberately does not force the first from the second: under `invite_only` its sign-up route still admits a pending invitee. The pages read only `disableSignUp`, so under the default `invite_only` posture `/login` offered "Sign up" and `/register` refused the finished form with `SELF_REGISTRATION_CLOSED`.
  
  Both pages now read both keys:
  
  - `disableSignUp: true` still hides sign-up outright, invitation links included.
  - Under `open` or `email_domain`, nothing changes.
  - Under `invite_only`, `/login` shows no "Sign up" link. A visitor who arrived from an invitation (`?redirect=/accept-invitation/ID`, the signed-out bounce of the invitation page) still gets the link, and `/register` still renders the form for them. A deployment with no owner yet (`GET /api/v1/auth/bootstrap-status` answers `hasOwner: false`) keeps the link for its first owner, because the server admits the first account under every posture.
  - Otherwise `/register` says that self-registration is not open and points back to sign-in, before any field is filled in, instead of refusing the submitted form.
  - A server that sends no `audiencePosture` is answered as before, by `disableSignUp` alone. A posture value the console does not recognise reads as closed.
  
  **Clause-②: yes.** `@object-ui/auth`'s published `AuthPublicConfig.features` gains an optional `audiencePosture` member, typed as `@objectstack/spec`'s `AudiencePosture`. The package's `@objectstack/spec` range moves from `^17.0.0` to `^17.3.0`, the first release that declares that type. No export, prop or i18n key is added or removed: the register page's explanation reuses the existing `auth.register.errors.selfRegistrationClosed` sentence.
- dfa15c8: A new workspace now takes its creator's browser timezone when it is created, so its first administrator is no longer asked for a zone the browser already knows (objectui#11908).
  
  `createOrganization` accepts an optional `timezone`, an IANA zone such as `Asia/Shanghai`, on both `AuthClient` and the `useAuth()` context. The client sends it as the `timezone` query parameter of `POST /organization/create`; the request body stays `{ name, slug }` (plus `logo` when given). When the zone is absent or empty, no parameter is sent and the server keeps its default zone. A server that does not read the parameter ignores it.
  
  The console's create-workspace dialog and the first-run setup page's create branch both pass the browser's `Intl.DateTimeFormat().resolvedOptions().timeZone`. A browser that reports no zone sends none. Existing workspaces are unchanged, and the one-time timezone prompt still asks about a workspace whose zone is still the default.
- c5406c2: Depend on the `@objectstack/*` 18 prerelease line (objectui#12030).
  
  Every `@objectstack/*` range these packages declare in `dependencies` or `peerDependencies` moves from `^17.x` to `^18.0.0-next.0`, the `next` prerelease of `@objectstack/*` 18 (raised to `^18.0.0-next.1` by objectui#12370 before release).
  
  **Breaking for consumers:** an install that resolves `@objectstack/spec` (or `@objectstack/client`, `@objectstack/formula`, `@objectstack/lint`) 17.x no longer satisfies these ranges. A consumer must move its own `@objectstack/*` packages to the 18 line, starting with `18.0.0-next.1` (objectui#12370), at the same time as it takes this release.
  
  **objectui's own surface moves with it:**
  
  - `element:record_picker`'s registration stops publishing the `object`, `filter`, `sort` and `limit` inputs, which spec 18 retires; a JSX page that writes one now gets `unknown-prop`.
  - The `CapabilityMultiSelectField` widget's curated capability set (`@object-ui/fields`) follows spec 18: `manage_mailboxes` in, `manage_org_presentation` out.
  - `element:number` and `element:repeater` nodes that bind no object are accepted, as spec 18's row and `PageComponentSchema` accept them; the two `ELEMENT_*_OBJECT_REQUIRED` refusals are gone.
  
  **Retired with the spec:** `@objectstack/spec` 18 tombstones `object-grid`'s `defaultFilters` and refuses it by name, and `ObjectGrid` and `ObjectView` stop reading it (`table.defaultFilters` on an `object-view` included). A view that still carries it renders unfiltered: rename the key to `filter`, whose value is the same rule array.
- 37db09f: A user whose administrator forced a password change gets the change-password overlay instead of raw `403` responses (objectui#12365).
  
  The ObjectStack backend answers an administrator-forced password change with `403 PASSWORD_RESET_REQUIRED`, its own code distinct from natural expiry `PASSWORD_EXPIRED` (objectstack#23287 ruling C′, carried by objectstack#23440).
  
  - **`@object-ui/auth`:** the authenticated fetch wrapper now treats `PASSWORD_RESET_REQUIRED` as an auth-policy gate, like `MFA_REQUIRED` and `PASSWORD_EXPIRED`, so `AuthProvider` sets `remediationRequired` for it. Before the backend emits the code this changes nothing.
  - **`@object-ui/app-shell`:** `RemediationOverlay` routes `PASSWORD_RESET_REQUIRED` to the change-password form. It shows the title "You must change your password" for it, because "Your password has expired" is false for a forced reset. `PASSWORD_EXPIRED` keeps its title.
  - **`@object-ui/i18n`:** adds `auth.remediation.password.resetTitle` to all ten built-in language packs.
  
  No export is added or removed, and the type of `remediationRequired` (`{ code: string; message: string }`) is unchanged.
- ff9df88: Depend on `@objectstack/*` `18.0.0-next.1` (objectui#12370).
  
  Every `@objectstack/*` range these packages declare moves from `^18.0.0-next.0` to `^18.0.0-next.1`; the console and the runner bundle `18.0.0-next.1`. A consumer moves its own `@objectstack/*` packages to `18.0.0-next.1` with this release.
  
  **Accept sets that narrow with it.** `@object-ui/types` validates page action rows and view data bindings through the spec's own rows, so its faces (`safeValidateSchema` and `StrictAnyComponentSchema`) now refuse what `18.0.0-next.1` refuses. Each was accepted on `18.0.0-next.0`:
  
  - `onSuccess` on an `action:button` / `action:icon` row, or an `action:group` / `action:menu` member, whose executor is the `url`, `navigation`, `modal`, `flow` or `form` built-in, or that has no executor at all. Write the hop on an `api` or `script` action (or a host handler name), or drop it.
  - `onSuccess` beside `operation: 'update'`, and an `onSuccess` block carrying a key outside `{ navigate, openIn }`.
  - `actionType: 'navigation'` on a row (and `type: 'navigation'` on a container member): write `'url'`.
  - A `url` executor's `target` that is not openable, judged on the executor the runner runs, including a row whose `name` selects it.
  - A view `data` binding with `provider: 'api'`: bind the object or static rows; an API call is the page element's binding.
- 8ed7e5a: `LoginForm` gains an optional `hideHeader` prop and a password reveal toggle, and the shared auth form styles take the console login artboard's sizes (objectui#12600).
  
  - **`hideHeader`** (default `false`) renders no header — no icon disc, no title, no description — for a host that draws its own. Left unset, the header renders exactly as before. Under SSO-only mode a headless form still shows the SSO-only description, as one line above the federated buttons.
  - **Password reveal toggle.** The password field carries a 28 px show/hide button. Its accessible name comes from two new optional `LoginFormLabels` members, `showPasswordText` and `hidePasswordText` (defaults "Show password" / "Hide password").
  - **Shared styles, every auth form:** `AUTH_INPUT_CLASS` and `AUTH_PRIMARY_BUTTON_CLASS` are 40 px tall (`h-10`, were `h-11`); the primary button is one flat `bg-primary` fill (was a `--primary` gradient); `AUTH_FIELD_LABEL_CLASS` is 13 px. `LoginForm`'s "Sign up" line is 13 px and its enterprise SSO button is 40 px with the inputs' radius.
  - `LoginForm`'s root caps its width at 400 px (`sm:max-w-[400px]`) instead of fixing it there (`sm:w-[400px]`), so it fits a host card narrower than 400 px; wherever it had 400 px or more, nothing changes.
  
  **Clause-②: yes.** Added: `LoginFormProps.hideHeader`, `LoginFormLabels.showPasswordText`, `LoginFormLabels.hidePasswordText`, all optional. Nothing is removed or renamed.
- 9b69e13: `LoginForm` no longer tells an SSO-enforced environment's users to use a password (objectui#12682).
  
  - **While the auth config resolves**, the header shows its title and no description. It used to show the password form's description ("Enter your email and password to continue", or the `description` the host passed) because SSO enforcement was not known yet. Once the config answers, the description is what it was: `labels.ssoOnlyDescription` under SSO-only mode, `description` otherwise. A failed config read still falls back to the password form and its description.
  - **Under SSO-only mode** (`features.ssoEnforced`), the provider buttons are no longer followed by an "or continue with email" divider with no email form under it. The divider now renders only while the password form is shown, so it comes back with the form when "Use a password instead" is clicked. A server that does not enforce SSO keeps the divider exactly as before.
  - **`SocialSignInButtons` gains `hideDivider`** (optional, default `false`), which omits the divider under the buttons. Left unset, the component renders exactly as before, so `RegisterForm` and every other caller are unchanged.
  
  **Clause-②: yes.** Added: `SocialSignInButtonsProps.hideDivider`, optional. Nothing is removed or renamed.
- 84b8ffa: The console splash no longer waits for requests the first screen does not need (objectui#12809).
  
  - **The organization chain runs in parallel.** When the `get-session` answer carries the organization plugin's `activeOrganizationId`, `AuthProvider` names the active organization from that id and the `organization/list` answer, and asks for the member row (`get-active-member`) at the same time as the list. It no longer asks for `get-full-organization` on boot: nothing the console reads uses the members or invitations that answer adds. An id the list does not carry names no organization, and the stored id is cleared, as before. A session answer without the key (a sign-in response, or a server without the organization plugin) takes the old path. Switching organization, the single-membership repair, sign-in and sign-out are unchanged.
  - **`AuthClientSession.activeOrganizationId`** is a new optional member: the id better-auth's organization plugin puts on the session, or `null` when the session holds none.
  - **The console waits only for the metadata the current route reads.** `AppContent` used to hold the splash until the object, dashboard, report and page lists had all loaded, on every route. It now waits for the lists the current route reads (an object page waits for objects; a dashboard for dashboards and objects). After the first screen, opening a route whose lists have not loaded shows a skeleton where the page will be, inside the console, instead of an empty list or a "not found". A route a host adds through `extraRoutes` still waits for all four lists.

### Patch Changes

- d75f212: Published text no longer teaches the retired view-level `provider: 'api'` data source (objectui#12364). A view binds `provider: 'object'` or `provider: 'value'`; a metadata-declared API call is the page element's `dataSource` binding. Text only: no schema accepts or refuses anything new, and no renderer behaves differently.
  
  - **`@object-ui/types`:** the `object-tree` `data` description drops the `api` provider from the providers it names.
  - **`@object-ui/plugin-grid` / `@object-ui/plugin-map`:** the `data` input descriptions drop the `api` provider.
  - **`@object-ui/plugin-calendar` / `@object-ui/plugin-gantt` / `@object-ui/plugin-map`:** the error thrown when no `DataSource` is available now reads `DataSource required for the object provider` (was `DataSource required for object/api providers`). It fires in exactly the same conditions as before.
  - **`@object-ui/react` / `@object-ui/auth`:** the README and docblocks describe `SchemaRendererProvider`'s `apiFetch` as what it is now: the host's authenticated fetch the renderers use for their own reads of the host's API (chart metadata, dataset dimension labels, record-permission probes). It is not a channel for a view's data source.
  - **`@object-ui/app-shell`:** comment wording only in `ConsoleShell`, `useConsoleActionRuntime` and `ObjectView` (these comments ship in the built JS): no behaviour change.
  - **`@object-ui/core`:** docblock wording only on `normalizeListViewSchema` and `resolveRecordSourceObjectName` (these ship in `dist/*.d.ts` and the built JS): no behaviour change.
- 6e141d9: After a reload, the console no longer keeps the previous organization's id once the server says the session has no active organization (objectui#12698). better-auth clears a session's active organization before it refuses a `set-active` to an organization the user is not a member of. On the next boot `AuthProvider` asked the server, heard "none", and left the old id in `ActiveOrganizationStorage`, so `X-Tenant-ID` and the metadata seed cache kept naming that organization. `refreshOrganizations` now clears the stored id whenever the server answers with no active organization, including when the single-membership repair (ADR-0081) is refused. When the repair succeeds, the server is re-stamped and the stored id follows the server's answer, as before. Nothing is added to or removed from the package entry.
  
  The console header (`WorkspaceSwitcher`, `CurrentOrganizationIndicator`) now names only the organization the server reports as active, and shows no organization at all when there is none, instead of falling back to the first membership.
- 5d69b0e: `AuthProvider` no longer asks `get-session` a second time when the console has just validated the stored session before rendering. The validated answer becomes the provider's first state, once per page load; signing in or out, switching organisation and refreshing the session read it from the server as before.

## 17.7.0

### Minor Changes

- b57107d: fix(auth,app-shell,console): a browser that changes hands no longer keeps the previous account's UI language
  
  Both device language slots (`objectui-locale` and `objectui-locale-seed`) hold the
  language of whoever last signed in on the browser. A boot resolves its language from
  them before anyone is signed in. When the session then turns out to belong to someone
  else (an SSO redirect back into the console, or a sign-in in another window),
  `SessionUserScope.adopt` already purged both slots (objectui#5664). But the live
  language had already been derived from them, and nothing re-derived it. A new account
  with no `sys_user.locale` of its own therefore read the previous account's language
  for its whole first session.
  
  - `@object-ui/auth` (new exports, hence minor): `getSessionOwnerChangeCount()` and
    `subscribeSessionOwnerChange(listener)` report that the change-of-owner purge ran
    in this page-load. They are held in memory, with no new storage key.
    `SessionUserScope.adopt` now returns `true` when it purged a previous owner.
  - `@object-ui/app-shell`: `useSignedInUserLocale` resets the UI language on an owner
    change, the same way a boot of the swept storage would resolve it. It then
    re-reads the new owner's `sys_user.locale`, which applies after the reset.
  - `@object-ui/console`: `LocalizationFetchProvider` and the boot-time seed fetch no
    longer write an answer that was requested before an owner change. Such an answer
    describes the previous owner.
  - `@object-ui/i18n` (docs only): the seed was documented as the "tenant's" locale.
    It is the server's resolved locale for the signed-in caller: their own
    `sys_user.locale`, else `Accept-Language`, else the deployment default. The docs
    now say so, and declare what a visitor who has not signed in reads: the last
    owner's language, until someone else signs in.
- 7ea8118: fix(auth, console): a registration started from an invitation link comes back to the invitation after email verification
  
  better-auth builds the verification mail's link server-side from the
  `/sign-up/email` request's `callbackURL`, defaulting it to `/`. The console kept
  `?redirect=/accept-invitation/ID` from the login page through `/register` to the
  "check your inbox" screen, but `createAuthClient().signUp` never sent a
  `callbackURL`, so the mail read `callbackURL=/` and the invitee verified onto the
  workspace picker ("Create workspace") instead of the invitation.
  
  `@object-ui/auth` (additive):
  
  - `SignUpData.callbackURL` is forwarded verbatim to `/sign-up/email`. Absent, the
    key stays off the wire and the server default is untouched.
  - `useAuth().signUp(name, email, password, callbackURL?)` takes it as an optional
    fourth argument.
  - `RegisterForm` gains a `verificationCallbackURL` prop, forwarded to `signUp`.
  
  `@object-ui/console`:
  
  - `RegisterPage` passes a safe `?redirect=` as the verification callback, and the
    verify-email prompt's "Resend" sends the same value. Before, Resend sent the
    bare router path, which the server redirects to at the ORIGIN root, outside
    the `/_console` mount.
  - Both resolve the route through the new `withConsoleBaseRootRelative`. The server
    never sees `<base href>`, and better-auth refuses a document-relative `./…`
    callback — what `withConsoleBase` answers in the embedded build — with
    `403 INVALID_CALLBACK_URL`, failing the whole sign-up.
- 328abeb: Four Console surfaces that read English under a zh-CN session now read the session's
  language (objectui#10900). English stays the default.
  
  - **The generic action success toast.** When an action declares no `successMessage`, the
    runner falls back to "Action completed successfully".
    That fallback now goes through a translator: `ActionRunner.setTranslator(translate)` is
    new in `@object-ui/core`, and `<ActionProvider>` and `useActionRunner` in
    `@object-ui/react` install the session's `t` on the runner they build. The pack key is
    `actions.completedSuccessfully`. An author's `successMessage` still reaches the toast
    untranslated, and a runner with no translator installed still toasts the English sentence.
  - **The social sign-in buttons on the login and sign-up pages.** `SocialSignInButtons`
    takes a new `buttonText` prop, a template whose `{provider}` is replaced with the
    provider's display name; unset, the buttons keep "Continue with {provider}" and
    "Sign up with {provider}". `LoginForm` and `RegisterForm` take a new `socialButton`
    label and pass it, with their existing `orText` label, to the buttons. `orText` was
    documented as the divider label but rendered nowhere; it now sets the divider under the
    buttons, and its documented default is corrected from "or" to "or continue with email",
    the text that divider has always shown. The console's login and sign-up pages and
    `@object-ui/app-shell`'s `DefaultLoginPage` / `DefaultRegisterPage` pass the new
    `auth.login.*` and `auth.register.*` `socialButton` / `orText` keys. The provider's display
    name is inserted as-is: the component's own label for the branded providers it knows,
    otherwise the name the server reports.
  - **Build Doctor.** The build conversation's Build Doctor button (its accessible name and
    both tooltips) and the title of the drawer it opens read `console.ai.buildDoctor`,
    `console.ai.buildDoctorTitle` and `console.ai.buildDoctorDisabledTitle`.
  - **Setup → marketplace.** On `system/marketplace` and the pages under it, the breadcrumb
    segment after System reads `console.breadcrumb.marketplace` instead of the humanized URL
    slug; other `system/*` segments are unchanged. The zh marketplace search placeholder
    reads 「按名称或标识搜索应用…」 instead of 「按名称或 manifest ID 搜索应用…」. The search
    itself is unchanged: it matches the display name, the identifier and the description.
  
  All ten locale packs carry the nine new keys; no existing `en` value changes.
  
  **Clause-②: yes** — besides the nine pack keys, the public surface widens by four optional
  members: `ActionRunner.setTranslator`, `SocialSignInButtonsProps.buttonText`,
  `LoginFormLabels.socialButton` and `RegisterFormLabels.socialButton`. Nothing is removed,
  renamed or narrowed, no accept set changes, and `@object-ui/react` exports nothing new.
- 0ea7054: Remove 37 runtime dependencies that no file in the declaring package consumes, and gate
  the direction so the next one cannot land (objectui#8198).
  
  `check:phantom-deps` judges imports that are not declared; nothing judged the reverse,
  so a declaration could outlive its last consumer indefinitely. That is what happened to
  `recharts` in `@object-ui/components` after objectui#7397 deleted its only importer — it
  was removed by hand on objectui#7625, and nothing would have reported the next one. The
  new `pnpm check:unused-deps` asks the reverse question over `dependencies` and
  `optionalDependencies` of every released package.
  
  **Potentially breaking, for consumers relying on hoisting.** Nothing these packages ship
  changes: their Vite `external` predicates are path-based and never read `dependencies`,
  so no built artifact moves. What changes is the install graph — a project that imports
  one of the removed packages while depending only on the ObjectUI package that used to
  drag it in will no longer resolve it. Declare it directly; that is the correct
  dependency edge in either case. The removals, by package:
  
  - `@object-ui/plugin-designer`: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`, `@object-ui/fields`
  - `@object-ui/plugin-chatbot`: `react-markdown`, `react-syntax-highlighter`, `remark-gfm` (and the orphaned `@types/react-syntax-highlighter`)
  - `@object-ui/plugin-report`: `@object-ui/plugin-grid`, `clsx`, `react-i18next`, `tailwind-merge`
  - `@object-ui/plugin-map`: `@objectstack/spec`, `lucide-react`, `zod`
  - `@object-ui/runner`: `class-variance-authority`, `clsx`, `tailwind-merge`
  - `@object-ui/core`: `lodash`, `zod`
  - `@object-ui/layout`: `clsx`, `tailwind-merge`, and `react-dom` — which it pinned at an exact version in `dependencies` while also declaring it as a peer range, i.e. a library hard-depending on the renderer it asks its host to supply
  - `@object-ui/plugin-dashboard`: `clsx`, `tailwind-merge`, and the same `react-dom` defect
  - `@object-ui/plugin-ai`: `@object-ui/react`, `clsx`, `tailwind-merge`
  - `@object-ui/fields`: `clsx`, `tailwind-merge`
  - `@object-ui/console`: `@object-ui/react-runtime`, `sucrase`
  - `@object-ui/auth`: `@object-ui/types`
  - `@object-ui/plugin-calendar`: `@object-ui/fields`
  - `@object-ui/plugin-editor`, `@object-ui/plugin-markdown`: `@object-ui/react`
  - `@object-ui/react`: `react-hook-form`
  
  Every one was verified by a whole-package grep before removal — the name appeared nowhere
  under the package but its own manifest and CHANGELOG — and the whole workspace builds,
  type-checks and tests green afterwards.
- 686d5d9: `AuthGuard`'s `requiredRoles` now matches against `user.positions` — the one published spelling (framework ADR-0090 D3) — keeping the `user.role` scalar fallback only for sessions that carry no `positions` key at all (guest / legacy identities). This restores position-holder admission on protocol-17 deployments (where the retired `roles` key is never emitted) and closes the matching over-admission: a coarse scalar `role` no longer passes a gate whose position the server says the user lacks. Preview mode now emits `positions: [role]` instead of the retired `roles` key — it was the last producer — so preview identities are shaped like protocol-17 sessions for every `positions` consumer. The hand-copied `roles?: string[]` mirror key is removed from the client `AuthUser` type; breaking only for TypeScript consumers that compiled against `AuthUser['roles']` (read `positions` instead — no runtime payload ever carried `roles` at protocol 17). Maintainer ruling 2026-08-22 on objectui#5424.
- c8da8b3: Stop showing an access-denied screen to a real administrator while their
  adminship is still resolving.
  
  `useIsWorkspaceAdmin()` returned a bare `boolean`, so "the inputs have not
  arrived yet" and "resolved: not an admin" were the same answer. One of its three
  sources — the active organization member row — is fetched some round trips after
  the session (`listOrganizations` → `getActiveOrganization` → `getActiveMember`),
  so an administrator whose adminship lives only in that row rendered at least
  once as a non-admin, and every gate downstream acted on it: the two marketplace
  surfaces painted `MarketplaceAccessDenied`, the console chrome dropped and
  re-added its admin nav entry, and `AppContent` fired a `<Navigate to="/home"
  replace>` that the later flip could not undo.
  
  **Breaking (published API, hence `minor` per this repo's version policy):**
  `useIsWorkspaceAdmin(): boolean` is replaced by
  `useWorkspaceAdminStatus(): { isAdmin: boolean; isResolved: boolean }`. The old
  name is removed rather than kept alongside, so a call site that ignores the
  third state fails to compile instead of silently refusing an administrator.
  
      -const isAdmin = useIsWorkspaceAdmin();
      +const { isAdmin, isResolved } = useWorkspaceAdminStatus();
  
  `AuthProvider` gains `isMembershipResolved` on its context — the organization /
  member pipeline has reached a terminal state — because `organizations`,
  `activeOrganization` and `activeMember` read `[]` / `null` / `null` both before
  the pipeline starts and after it finds nothing.
  
  No extra wait for administrators: `isResolved` is true the instant `isAdmin` is,
  so an admin the session already identifies through `positions[]` never waits on
  the member row.

### Patch Changes

- 639114c: Reconcile `@object-ui/app-shell` with `@objectstack/spec` 17.3.0 (objectui#7122).
  
  `SchemaDiffEntryKind` gained an `unreachable` member in 17.3.0, and the external
  datasource validation panel labels those kinds through a map that is TOTAL over
  the union on purpose — so an upstream addition fails the build rather than
  rendering a blank cell. That mechanism fired: the package did not compile against
  17.3.0 until the kind was labelled. It now reads "Not checked — remote
  unreachable", following the spec's own ruling that this kind asserts nothing
  about the remote schema and must never be surfaced as "schema changed": it means
  introspection could not complete, which is often transient, and labelling it like
  a mismatch would tell an operator to repair a schema nobody has read.
  
  Two internal flow-inspector types were renamed (`FlowNodeLike` →
  `InspectorFlowNode` / `ScopeFlowNode`) because 17.3.0 began exporting its own
  `FlowNodeLike`; neither name is in this package's published entry, so no consumer
  import changes.
  
  `@object-ui/auth`: a README sentence claiming the preview-mode prop aligns with
  the spec's `PreviewModeConfig` is corrected — 17.3.0 removed that symbol. The
  `previewMode` prop itself is host-supplied, unchanged, and unaffected.
- 9b1b105: `useWorkspaceAdminStatus` stops deriving platform-administrator standing from a NAME in the
  session's `positions[]`, and reads the ADR-0095 posture rung (`user.isPlatformAdmin`) instead.
  
  Framework objectstack#15948 (declared BREAKING) redefined that array: it used to be the
  `sys_user.role` scalar split on commas, and it is now built by `resolveUserAuthzGrants` from
  ADR-0057 D4 `sys_user_position` assignments. `sys_user_position` is `apiEnabled` with
  unconstrained `position` values, so a caller holding tenant-administration authority can mint a
  row spelling `platform_admin` for one of their own users — and the third leg of this hook, which
  scanned `positions[]` for any admin-sounding name, answered `true` for them. The server was
  already fixed (`platform-admin-gate.ts` dropped its positions leg and four evaluator sites moved
  to the rung), so what such a principal got was a Console painting platform-administrator surfaces
  while every underlying call was refused: misleading, in the direction that reveals platform
  structure to a tenant-controlled account.
  
  The array read is narrowed rather than deleted, name by name. `org_owner` and `org_admin` stay:
  `resolveUserAuthzGrants` emits exactly those from the ACTIVE organization's `sys_member.role`, a
  minted spelling of them claims authority inside the tenant that the minter already holds, and they
  are what lets a stamped tenant administrator resolve on the first frame (objectui#5619) instead of
  waiting for the member pipeline. `platform_admin` is dropped and replaced by the rung, which is
  byte-for-byte what the server's own `hasPlatformAdminStanding` returns. `owner`, `admin`,
  `super_admin`, `superadmin` and `system_admin` are dropped from the array read too — no server
  derivation emits any of them into `positions[]` (the membership leg normalizes `owner`/`admin` to
  `org_*` first), so a hit could only ever have been a tenant-written row. All five remain valid for
  the two scalar legs, where they are the raw membership role and the stored `user.role`.
  
  The docblock that argued AGAINST reading `user.isPlatformAdmin` — on the grounds that the server
  computed it as `'platform_admin' in positions`, "two spellings for one fact" — is rewritten rather
  than left standing. After objectstack#15948 the flag derives from the unscoped `admin_full_access` grant and
  the array does not, so they can disagree and the rung is right.
  
  No behaviour changes for a genuine administrator: a platform administrator on a single-tenant
  deployment still resolves through the flag (objectui#5389 stays green), a tenant administrator
  still resolves through the member row and through `org_owner`/`org_admin`, and the objectui#5619
  `isResolved` semantics are unchanged. Pinned by `__tests__/workspaceAdminRung-8291.test.tsx`.
- ebfc3c2: `ActiveOrganizationStorage.clear()` now verifies that the persisted key is actually
  gone and, when it is not, both reports the failure and stops `get()` answering from
  the surviving value — instead of swallowing the failed removal (objectui#5731).
  
  `clear()` nulled `_memoryValue` and then removed the persisted key inside a
  `try`/`catch` that discarded any failure. Since objectui#5703 `get()` prefers a
  NON-NULL `localStorage` read and only falls through to `_memoryValue`, so the two
  halves of `clear()` were not equally strong: nulling memory always sticks, while a
  removal that did not stick left the key readable and the read order preferred it.
  Sign-out is one of `clear()`'s five callers, so the failure mode was "sign-out does
  not stick", and it was silent — the cleared organization went back on the wire as
  `X-Tenant-ID` on every subsequent request.
  
  The removal is now judged by a READ-BACK rather than by catching the throw, which is
  both narrower and wider in the right directions. Wider: a wrapped or proxied
  `localStorage` whose `removeItem` is a silent no-op never throws and leaves identical
  residue, and is now covered. Narrower: SSR and the partitioned-iframe browser where
  every operation throws have nothing readable to resurrect, were already safe, and are
  not reported as failures.
  
  A key whose removal could not be verified is quarantined in memory for the rest of the
  page-load: `get()` skips the persisted branch for it and answers from `_memoryValue`,
  which `clear()` has just nulled and which a later `set()` refills with the value that
  write was meant to persist. The quarantine is released as soon as a removal on that key
  sticks. An unstamped `X-Tenant-ID` is a documented state of the edge contract
  (objectui#5279); a re-stamped signed-out organization is not.
  
  The failure is not thrown and not returned. All five call sites — sign-out's
  `purgeSignedOutClientCaches`, `switchOrganization`, `deleteOrganization`,
  `leaveOrganization`, and the session-user purge that runs on the SIGN-IN path — arrive
  after the transition they follow up on has already happened, and none can act on a
  storage failure; a `boolean` every caller ignores would read as handled when it is not.
  So the invariant is restored inside `clear()` and the failure is reported to the
  console.
  
  A working `localStorage` behaves exactly as before: the removal sticks, nothing is
  quarantined, nothing is reported, and a non-null persisted read is still authoritative.
  `set()`'s swallowed write failure is deliberately untouched — that swallow is
  objectui#5703's memory fallback, and it is the correct kind, because the memory copy
  upholds `set()`'s postcondition where nulling memory could not uphold `clear()`'s.
- 9a5d669: `ActiveOrganizationStorage.get()` now prefers a non-null `localStorage` read and falls
  back to the in-memory value otherwise, instead of returning the `localStorage` read
  unconditionally — so the fallback is reachable in the browser state it was written for
  (objectui#5703).
  
  `set()` already swallowed a failed `localStorage.setItem` into `_memoryValue`, but
  `get()` only consulted `_memoryValue` when the READ itself threw. There is a real
  browser state where the read does not throw and the fallback is nonetheless the only
  copy: `localStorage` present and readable but rejecting writes — Safari private
  browsing, and any quota-exhausted origin, where `setItem` throws `QuotaExceededError`.
  In that state the active org was stored and could not be read back, measured as
  `_memoryValue = org-42` alongside `get() = null`.
  
  The cost was silent and lasted the whole session rather than the documented first-boot
  window: `createAuthenticatedFetch` reads `get()`, so `X-Tenant-ID` was never stamped on
  any request. Per the edge contract documented on objectui#5279 that header is a routing
  hint a reader falls through on — the framework scopes from the session — so no row
  visibility rode on this; what was missing is the tenant-routing input, on every request.
  `switchOrganization` also appeared to succeed while the client-side stamp never
  followed.
  
  Sign-out is unaffected, and that is the half worth stating: the new fallback fires
  exactly when the `localStorage` read is null, which is the state `clear()` leaves
  behind. It answers `null` there because `clear()` nulls `_memoryValue` too. That
  property is now pinned by test rather than relied upon, so a future `clear()` that only
  removed the persisted key fails a test instead of quietly re-stamping a cleared org.
  
  A non-null persisted read still wins over the memory value, so a working `localStorage`
  behaves exactly as before.
- 32ef595: Restore platform-admin detection for permission-set-derived administrators.
  
  `useIsWorkspaceAdmin` decides Setup app + Studio visibility, App Marketplace
  gating and the "Build an app" CTAs. Its third source read `user.roles`, a key
  the protocol-17 session face no longer emits (framework ADR-0090 D3 renamed it
  to `positions`). An administrator whose adminship comes from the
  `admin_full_access` permission set — the single-tenant deployment shape, where
  there is no organization member row and the server deliberately no longer
  overwrites `user.role` — matched none of the three sources and read as **not an
  administrator**: Setup and Studio simply disappeared for them.
  
  The hook now reads `user.positions[]`, the one spelling the session publishes.
  Detection is restored for that path and unchanged everywhere else: an active
  member row with an admin role, a stored `user.role` admin scalar, and
  preview/no-auth mode all behave exactly as before, and nobody who was not an
  administrator becomes one — pinned by four negative cases alongside the
  positive one.
  
  Also corrects the now-stale documentation that described the removed spelling:
  the hook's own docblock, the `roles?: string[]` declaration on the client
  `AuthUser` (kept for one remaining compile-time reader; see objectui#5424), and
  two comments in `@object-ui/app-shell`'s Home page. No behaviour change from the
  comment corrections.
- 343c598: The active organization id is now stored per user, and a change of session user drops the
  previous user's client state wholesale (objectui#5664).
  
  `auth-active-organization-id` was a single un-namespaced `localStorage` key while its
  siblings were already user-scoped (`objectui-recent-items:u:`, `objectui-favorites:u:`,
  `flow-palette-recents:u:`). On a browser handed from one account to another — a shared
  machine, a kiosk, a handover, a support session — the arriving user's console read the
  PREVIOUS user's organization id. The header workspace chip rendered the previous user's
  workspace for a user whose `organization/list` was empty, and the consequence past the
  cosmetics is the one worth stating: the polluted org context suppressed
  `RequireOrganization`'s routing into the guided "Create your workspace" first-run flow, so
  a brand-new user on that browser silently never got the new-user flow at all.
  
  Nothing about row visibility rode on this. With the stale id the server answers
  `403 USER_IS_NOT_A_MEMBER` on `get-full-organization` and `set-active`, and lists zero
  environments; the damage was entirely in what the client believed about itself.
  
  Three changes, and the third is the one that closes the class rather than the instance:
  
  - The key is per-user (`auth-active-organization-id:u:$userId`), matching the convention
    its siblings already use.
  - It can no longer be written un-namespaced at all. Where no session user is known yet the
    value lives in memory for that page-load only — a namespacing that kept a bare-key
    fallback would re-open the defect the first time a write happened before the user id
    resolved.
  - **A change of session user drops the previous user's client state wholesale.** This is an
    allowlist sweep of both `localStorage` and `sessionStorage`, not a list of known keys, so
    the NEXT storage key someone adds without a `:u:` scope is covered before it is written.
    Only device-scoped entries survive: the arriving session's own bearer token, the pointer
    recording whose state the browser holds, and the UI theme.
  
  Both properties objectui#5703 established are preserved and still pinned: `get()` prefers a
  non-null `localStorage` read and falls back to the in-memory value, and the memory value is
  nulled BEFORE storage is touched — by `clear()` as before, and now by the user-change purge
  too, so the outgoing user's org id cannot outlive their persisted key on the sign-out-then-
  sign-in path that never reloads the page.
  
  Existing browsers are not migrated. A value sitting under the retired bare key is
  unattributable — nothing recorded whose org id it is — so migrating it is precisely the
  defect it would be migrating away from, and it is deleted instead. A signed-in user loses
  nothing durable: the active organization is a server-owned fact that
  `AuthProvider.refreshOrganizations` re-asks for whenever the list is non-empty and no
  active org is held, including the ADR-0081 single-membership repair. One boot re-supplies
  it; users with no organization land on the guided first-run flow, which is the outcome this
  card is about.
  
  `apps/console`'s pre-render auth preflight purges every spelling of the active-org key —
  the retired bare one and each `:u:` scope — when it finds a dead bearer token, and
  deliberately leaves the session-user pointer in place so the next sign-in can still tell
  that the browser changed hands.
- 2dd9443: `purgeSignedOutClientCaches()` — the sweep that drops the signed-out user's
  `objectui:metadata:*` seed cache on sign-out (objectui#5198) — now costs one key when a
  single `removeItem` throws, instead of aborting the rest of the sweep (objectui#5777).
  
  The `try` wrapped the WHOLE loop, not each removal. A `removeItem` that threw on key `n`
  aborted the walk, so keys `n+1..end` were never swept, and the failure was swallowed —
  `AuthProvider`'s `signOut` believed the purge had completed. The entries this sweeps are
  the previous principal's org-scoped, PERMISSION-FILTERED app list — objectui#5198
  classifies a surviving entry as a cross-principal disclosure on a shared browser, not
  mere staleness — so a partial sweep here is the sharper half of the same defect class
  objectui#5763 fixed on the sign-in path (`sweepStore` in `ActiveOrganizationStorage.ts`).
  
  `Object.keys(sessionStorage)` — the reason a guard exists here at all — stays guarded on
  its own; only the per-key guard is new. Same as `sweepStore`, a failed removal here is
  not verified by read-back and not quarantined the way `ActiveOrganizationStorage.clear()`
  (objectui#5731) quarantines a key: this function does not own reads for the metadata
  seed cache (`MetadataProvider` in `@object-ui/app-shell` does), so there is no `get()` to
  guard and nothing to quarantine — adding read-back verification would be a general
  storage-error-handling refactor of the module, out of this card's scope. What is
  mirrored is the reporting channel: a key whose `removeItem` throws is named in a
  `console.warn`, the same channel `sweepStore` and `clear()` use, so a partial sweep is
  discoverable instead of silent.
  
  Adds a partial-failure test: a `sessionStorage` whose `removeItem` throws on one metadata
  key, asserting every other metadata key on both sides of it is still swept and unrelated
  non-matching keys are untouched, plus a control that the warning fires only on an actual
  failure.
- ff2d547: `sweepStore()` — the walk that drops the previous user's `localStorage`/`sessionStorage`
  state on a change of session user (objectui#5664 part 3) — now costs one key when a
  single `removeItem` throws, instead of aborting the rest of the sweep (objectui#5763).
  
  The `try` wrapped the WHOLE loop, not each removal. A `removeItem` that threw on key
  `n` aborted the walk, so keys `n+1..end` were never swept, and the failure was
  swallowed — `purgePreviousUserClientState()` returned normally and `SessionUserScope.adopt`
  believed the sign-in purge had completed. This is an ALLOWLIST sweep precisely so the
  next un-namespaced key — one nobody has written yet — cannot re-open the cross-user
  pollution class #5664 fixed; a partial sweep is a partial allowlist, and which keys
  survived depended on `Object.keys` iteration order rather than on anything bounded. The
  previous user's org id, recents, favourites, or a `sessionStorage` metadata seed (their
  permission-filtered app list, a cross-principal disclosure per objectui#5198) could all
  land on the wrong side of the abort.
  
  `Object.keys(store)` — the reason a guard exists here at all — stays guarded on its
  own; only the per-key guard is new, so one uncooperative key now costs exactly that key.
  
  Unlike `ActiveOrganizationStorage.clear()` (objectui#5731), a failed removal here is
  NOT verified by read-back and NOT quarantined: `clear()` owns every future read of its
  one key through `ActiveOrganizationStorage.get()`, so a "still readable" verdict and a
  quarantine are what keep a failed `clear()` from handing the value straight back.
  `sweepStore` walks keys it does not own reads for — another package's recents cache, a
  metadata seed — so there is no `get()` here to guard and nothing to quarantine; adding
  read-back verification for keys this function does not otherwise touch would be a
  general storage-error-handling refactor of the module, which this card is scoped away
  from. What IS mirrored is the reporting channel: a key whose `removeItem` throws is
  named in a `console.warn`, the same channel `clear()` uses, so a partial sweep is
  discoverable instead of silent. The caller (`SessionUserScope.adopt`, on the sign-in
  path, inside an `AuthProvider` effect) still cannot act on the failure and must not
  throw either.
  
  A working `localStorage`/`sessionStorage` behaves exactly as before: every
  non-device-scoped key is removed, nothing is reported, and the device-scoped allowlist
  (`auth-session-token`, `auth-session-user-id`, `vite-ui-theme`) is unaffected.
- 36918bf: `switchOrganization` now re-resolves identity for the organization it just switched
  to by its own explicit decision, instead of depending on an accidental
  `TokenStorage` side effect to notice the switch (objectui#5750).
  
  `AuthProvider.switchOrganization` has never called `loadSession()` itself. Identity
  re-resolved across a switch only because `POST /organization/set-active` happens to
  return the SIGNED `token.signature` spelling in `set-auth-token`, which differs from
  the UNSIGNED `session.token` spelling `getSession()` normally stores — so
  `TokenStorage.set` reads the flip as a rotation and the objectui#4467 subscription
  calls `loadSession()` for it (measured and pinned in objectui#5749/#5719). That
  signed spelling is deterministic on the raw session token, not on the organization:
  two switches with no `get-session` landing in between produce the identical signed
  value, so the SECOND `TokenStorage.set` sees no change, never notifies, and identity
  is left answering for whichever organization the FIRST switch targeted even though
  `activeOrganization` already reads as the new one.
  
  Reachable in the console via `OrganizationLayout`'s slug-driven effect (the "Manage"
  link on an org card, plus its own "Back to organizations" button) — ordinary
  client-side navigation with no full-page reload and nothing debouncing repeat
  switches. `WorkspaceSwitcher` and `OrganizationsPage`'s own card click were not
  reachable paths for this: both force `window.location.href` immediately after a
  successful switch, and the resulting fresh `AuthProvider` mount always performs an
  authoritative `loadSession()` regardless of how the race above resolved.
  
  `switchOrganization` now tracks the organization it last resolved to itself and
  re-resolves explicitly whenever a switch's target differs from that, while
  suppressing the (now redundant) rotation notification for its own `set-active`
  call — so the common single-switch path still spends exactly one `get-session`, not
  two. A generation guard discards a still-in-flight, now-superseded switch's answer
  rather than let it clobber a later switch's fresher one.
- 934a532: Document the `X-Tenant-ID` edge contract that `createAuthenticatedFetch` stamps, and the
  unstamped-first-request window in which it is not sent (objectui#5279). Documentation
  only — no behaviour changes.
  
  The header had no written contract anywhere, and the shape of the missing information was
  actively misleading: its only non-CORS consumer lives in the **cloud** repository, so a
  search confined to this repo and the framework (`objectstack`) returns zero readers and
  reads as "nothing consumes this stamp". #5279 was filed on exactly that reading, and was
  held until a cloud-side reading came back non-empty. Without the contract written down,
  the next person to grep reaches the same false conclusion and deletes a live routing
  input.
  
  `packages/auth/README.md` gains "The `X-Tenant-ID` edge contract": what the header means
  (a routing hint carrying the better-auth `activeOrganizationId` — not an identity claim,
  not an authorization input, not what scopes rows), who stamps it and under exactly which
  condition, who reads it, and what a reader may and may not assume. The framework half is
  stated as a negative with its pin — `resolveAuthzContext` takes `tenantId` from the
  API-key principal or `session.activeOrganizationId` and from no header — alongside
  `plugin-sharing`'s record that trusting `x-tenant-id` as identity *was* a vulnerability.
  The configuration half is quoted from the contract this package can actually resolve,
  `TenantRoutingConfigSchema` in `@objectstack/spec/cloud`, where `X-Tenant-ID` is the
  default of a configurable `tenantHeaderName` and `header` ranks second of six
  identification sources behind `subdomain`.
  
  The unstamped-first-request gap gets its own section: `ActiveOrganizationStorage` is
  filled only after `AuthProvider`'s async `getSession` -> `listOrganizations` ->
  `getActiveOrganization` chain resolves, so early-boot requests carry no tenant header at
  all. What a reader observes is documented as **absent, never present-and-empty**, with the
  five situations that open the window and the instruction to fall through to the next
  identification source rather than fail closed. The gap is recorded, deliberately not
  closed: the cloud readers observe today's behaviour, so changing when the header first
  appears is its own decision.
  
  Three cases in `createAuthenticatedFetch.test.tsx` pin the statements the prose makes
  about the wire — no active organization means no header at all, the stamp is not gated on
  `/api/` the way `Authorization` is, and the active organization overwrites a caller-set
  `X-Tenant-ID` — so the documentation cannot drift away from the behaviour unnoticed.

## 17.6.0

### Minor Changes

- 1b21b1a: `AuthInvitation.status` is the closed four-member union it always documented, enforced at the auth client's wire boundary.
  
  The field was declared `status: string` while its own doc comment enumerated
  `'pending' | 'accepted' | 'rejected' | 'canceled'`, and `createAuthClient` cast
  better-auth's `any` responses straight to `AuthInvitation[]` with no check. The
  enumeration was therefore advisory: any value a backend stored reached the
  console untouched, where the invitations screen coloured it through a
  `default: 'secondary'` badge arm and printed it with
  `defaultValue: inv.status` — the raw wire string rendered as interface copy, in
  all ten packs (objectui#3879). Nobody could trigger it today, because the four
  are what better-auth writes; it was the contract that was loose, and a loose
  consumer is where an unexpected value would have hidden.
  
  `AuthInvitationStatus` now carries the union and **binds better-auth's own
  `InvitationStatus`** rather than restating it, the way `org-roles.ts` binds the
  spec's `BUILTIN_MEMBERSHIP_ROLES` — a member-for-member copy is the state one
  upstream release away from drifting silently. The runtime list
  (`AUTH_INVITATION_STATUSES`) is derived from a total map keyed by that union, so
  a fifth status upstream is a build failure here rather than a gap in the guard.
  `isAuthInvitationStatus` is exported alongside, and all four invitation-returning
  client methods (`listInvitations`, `listUserInvitations`, `getInvitation`,
  `inviteMember`) narrow their wire rows through it.
  
  Behaviour change, stated because it is one: an invitation whose `status` is
  outside the set now **fails loudly** — the call rejects with a message naming the
  value it refused and the four it expected — instead of resolving into a badge.
  Both call paths already render a rejection with a retry, so the throw lands on a
  designed surface. Degrading quietly was the alternative and was deliberately not
  taken: a neutral label is how the raw value shipped in the first place, and
  dropping the row would delete an invitation from an administrative ledger without
  saying so. The console's badge switch is exhaustive over the union now and has no
  `default:` arm, so if better-auth ever adds a member the type-check gate stops the
  build at the one place a human has to choose a colour.
  
  Consumers assigning an arbitrary string to `AuthInvitation.status` (a hand-built
  fixture, a mock) will need one of the four members.

### Patch Changes

- 5458414: Publish relative import specifiers with explicit `.js` extensions so these six packages load under plain Node ESM.
  
  Node's ESM resolver does not extension-search relative specifiers and `tsc` never rewrites them, so an extensionless `./Foo` in the source shipped as an extensionless `./Foo` in `dist` and importing the package entry outside a bundler failed with `ERR_MODULE_NOT_FOUND`. Bundled consumers were unaffected. Unbundled consumers — plain Node ESM, an SSR host importing the package directly, anyone running the published tarball without a build step — can now import these entries, and so can the downstream `@object-ui/plugin-*` packages that evaluate through `mobile`, `permissions` and `providers`.
- 61b097c: Sign-out now drops the client-side caches that belonged to the session it ends,
  and the metadata seed cache is keyed by session identity.
  
  `sessionStorage` is per-tab, not per-session, and no sign-out call site reloads
  the page — so the `objectui:metadata:*` entries (the app list the server
  permission-filters per session) and the active-organization id survived into
  whatever happened next in that tab. A second person signing in on a shared,
  kiosk or handover browser was seeded with the previous user's filtered app list.
  Organization scoping did not close this: two users in the same organization
  computed the same cache key.
  
  `AuthProvider.signOut()` now purges the `objectui:metadata:` entries and clears
  `ActiveOrganizationStorage` (and the in-memory organization block) on both the
  success and failure paths, and `MetadataProvider` keys each entry by a
  fingerprint of the session token, so an entry that escapes the purge is
  unreadable by the next principal rather than merely undeleted. Entries left by
  another principal are deleted the first time a console mounts.
- a9e17b4: `auth.forgotPassword.successDescription`'s address hole is now spelled with
  single braces (`{email}`) instead of i18next's double braces (`{{email}}`),
  in all ten locale packs.
  
  This is a spelling-only change — rendered output is byte-identical in every
  language, because the hole was never filled by i18next in the first place:
  `ForgotPasswordForm` substitutes the address itself once the user submits
  the form (the label renders before the address exists, so `t()` cannot do
  it). `{{email}}` and a genuinely unfilled i18next hole were indistinguishable
  at the call site, and passing `email` as an interpolation argument — the
  natural "fix" for what looks like a missing argument — would let i18next
  consume the hole and cause the address to be appended a second time
  (objectui#4135).
  
  Converging on `{x}` for every hole a component fills downstream of `t()`
  (the convention `resendOtpCountdownText`'s `{seconds}` already used) puts
  this hole outside i18next's `{{…}}` syntax entirely, so the ambiguity is
  gone by construction rather than fenced by an exemption. Accordingly,
  `scripts/check-i18n-call-site-keys.mjs`'s `EXTERNALLY_INTERPOLATED_HOLES`
  registry entry for this key is retired — the gate needs no exemption for a
  hole i18next was never going to touch.
  
  `ForgotPasswordForm.tsx`'s replacement marker and its own built-in default
  label move to the same spelling in the same change, as does the inline
  `defaultValue` at `apps/console/src/pages/auth/ForgotPasswordPage.tsx`'s
  call site.
- Updated dependencies [88085e3]
- Updated dependencies [279fb13]
- Updated dependencies [1184192]
- Updated dependencies [a2a9747]
- Updated dependencies [af5e292]
- Updated dependencies [7f96b10]
- Updated dependencies [f1d4748]
- Updated dependencies [578e025]
- Updated dependencies [598c89a]
- Updated dependencies [b8b9af4]
- Updated dependencies [97abb24]
- Updated dependencies [deb157a]
- Updated dependencies [d2ce342]
- Updated dependencies [9695da7]
- Updated dependencies [58b8346]
- Updated dependencies [3cf4de0]
- Updated dependencies [c9dc811]
- Updated dependencies [a0b9e91]
- Updated dependencies [99bd015]
  - @object-ui/types@17.6.0

## 17.5.0

### Minor Changes

- 5cc847c: The data lane now honors `set-auth-token`, so impersonation takes effect at all (#4467).

  The console injects the same localStorage bearer from two lanes: the AUTH lane
  (`createBearerFetch` inside `createAuthClient`) and the DATA lane
  (`createAuthenticatedFetch` — the adapter, `provider: 'api'` data sources, and every
  metadata `type: 'api'` action). better-auth's server-side bearer plugin hands a ROTATED
  session token back in the `set-auth-token` response header on whichever lane the call
  arrived over, and only the auth lane read it. A rotation issued to a data-lane call was
  discarded and the browser kept sending the old token.

  `POST /auth/admin/impersonate-user` is exactly such a call — an ordinary metadata action.
  The impersonated session token was dropped on the floor while the server's bearer plugin
  kept overwriting the impersonation cookie with the admin bearer the console kept sending,
  so impersonation was a complete no-op in the console rather than merely an invisible one.
  Support staff believed they were seeing a user's view while acting entirely as themselves.

  Published behaviour that moves: a data-lane response carrying `set-auth-token` now
  replaces the stored session token, on any API call this lane authenticated (untrusted
  targets remain the `sameOriginOnly` option's job — it short-circuits before any header
  work). The accepted cost, recorded on the card: while impersonating, the administrator's
  own token is replaced in localStorage for the duration, and a client that misses the stop
  rotation is stranded until re-login.

  Also in this release, all additive:

  - `AuthContextValue.refreshSession()` re-resolves `user`/`session` from the server in
    place, without raising `isLoading` — the transitions that change WHO the session is
    without going through `signIn`/`signOut`.
  - `TokenStorage.subscribeRotation()` notifies when a token already in hand is replaced by
    a different one. First store, `clear()`, and re-storing the same value stay silent:
    those transitions have an owner that updates identity itself.
  - `AuthClientSession.impersonatedBy?: string` — optional, set by better-auth's admin
    plugin for the life of an impersonated session.

### Patch Changes

- 58bebf6: Organization & invitation console: translate the English holdouts a zh session was left reading (#4474)

  Three families of string, one sweep over `console/organizations/`:

  - **Role names** now come from the single shared `ORG_ROLE_LABELS` map at every
    site. The role badges on the members and invitations pages were rendering the
    raw server identifier (`owner`) under a CSS `capitalize` that made it look like
    a label in English and left it untranslated everywhere else; the accept page
    did the same in its role row and inside its otherwise-translated sentence. The
    map's four `organization.roles.*` keys existed in no locale pack, so even the
    dropdown that did consult it fell through to English — all ten packs now carry
    them. An unrecognized role renders verbatim rather than blank.
  - **Server-echoed errors** are mapped by better-auth's stable `code`, never by
    matching its English text. `createAuthClient` was dropping that code for every
    `organization.*` call while preserving it for sign-in/sign-up, so the console
    had nothing to key on; all sixteen organization methods now go through the same
    `toAuthError` helper. Messages are unchanged — the code simply stops being
    thrown away. An unmapped code still shows the server's own sentence.
  - **Icon-only `aria-label`s** (member actions, copy invitation link, cancel
    invitation, and a fourth on the share-link copy button) are translated — for an
    icon-only control this is the only name a screen reader gets.

- 564252c: `features.passkeys` and `features.magicLink` are documented as reserved, so enabling them no longer implies a login-page entry point that does not exist

  `GET /api/v1/auth/config` advertises eight login-surface capability flags. Six of them gate something real — `sso` gates the "Sign in with SSO" button, `phoneNumberOtp` the verification-code mode, `deviceAuthorization` the device-approval page — and each carries a doc comment saying what it gates. Two did not gate anything: `passkeys` and `magicLink` existed only as two undocumented lines in `AuthPublicConfig.features`, consumed by no component, no route and no metadata. A deployer who turned one on got a flag that changed nothing, with nothing anywhere to say so. That is the mirror of the defect the audit was looking for (framework#2874 P2②): not UI advertising a capability the backend lacks, but a backend advertising a capability the UI lacks.

  Both flags are now marked reserved at the two places a deployer meets them. The declarations in `packages/auth/src/types.ts` carry doc comments — which ship in the published `.d.ts`, so the warning appears on hover — stating that enabling the flag adds no entry point and naming the follow-up card. `packages/auth/README.md` gains a "Server Feature Flags" section documenting what the `features` map is for and a "Reserved flags" table saying the same thing in prose. Per the maintainer's ruling on objectui#2514, the UI is deliberately not built here; it is filed as objectui#4179 and left unscheduled.

  No runtime behaviour changes: nothing read these flags before and nothing reads them now. What changes is that the published types and docs stop being silent about it.

  The three artifacts are pinned together by `packages/auth/src/__tests__/reserved-auth-features.test.ts`, which asserts the declarations still exist, that each carries a reserved marking naming the card, that the README section says the same, and — the inverse direction — that no source file under `packages/*/src`, `apps/*/src` or `examples/*/src` references either identifier. The sweep covers `.json` as well as `.ts`/`.tsx` because `AppContent` hands the whole `features` object to `ExpressionProvider`, so authored metadata can reach these flags without any source file naming them. Two calibration cases keep the pin from rotting into a vacuous pass: one asserts the sweep reads a non-trivial number of files, the other that it can still find a flag that _is_ consumed. When the UI is eventually built, the pin fails and its docblock spells out the retirement checklist — the doc comments, the README section and the pin itself come out in the same PR.

  `features.twoFactor` is untouched and explicitly excluded: two-factor is implemented in this package (`enableTwoFactor` / `verifyTwoFactor`) and its challenge is driven by server-side remediation rather than by the flag, so `LoginForm` not reading it is the design rather than a gap. The README says so, and the pin asserts `twoFactor` never appears in the reserved table.

- Updated dependencies [f650253]
- Updated dependencies [3d9769a]
- Updated dependencies [92876f0]
- Updated dependencies [d9d3463]
- Updated dependencies [2a40f69]
- Updated dependencies [bec3e14]
- Updated dependencies [1f9b905]
- Updated dependencies [abb0f81]
- Updated dependencies [38ab505]
- Updated dependencies [7e4f0e5]
- Updated dependencies [c1d939f]
- Updated dependencies [bb68488]
- Updated dependencies [ab04728]
  - @object-ui/types@17.5.0

## 17.4.0

### Patch Changes

- Updated dependencies [d229dfa]
- Updated dependencies [c2fd122]
- Updated dependencies [48132f7]
- Updated dependencies [7e5bb5d]
- Updated dependencies [e6fdbdc]
- Updated dependencies [7e2b7e9]
- Updated dependencies [c1e1e6b]
  - @object-ui/types@17.4.0

## 17.3.0

### Patch Changes

- Updated dependencies [d915c47]
- Updated dependencies [9e9e9a9]
- Updated dependencies [23018cc]
- Updated dependencies [f44d872]
- Updated dependencies [f833d3a]
- Updated dependencies [d22ae31]
  - @object-ui/types@17.3.0

## 17.2.0

### Minor Changes

- 09d30a4: Stop declaring 18 `@object-ui/auth` / `@object-ui/components` / `@object-ui/react`
  symbols under names `@objectstack/spec` owns (objectui#3159, objectstack#4115
  batch 5).

  **Breaking for importers of all three packages** — six exported names changed,
  because the spec exports the same name for a _different_ thing:

  | package      | was                          | now                      | what the spec's same-named export actually is                                  |
  | :----------- | :--------------------------- | :----------------------- | :----------------------------------------------------------------------------- |
  | `auth`       | `AuthSession`                | `AuthClientSession`      | the SERVER's session record (`{ id, userId, expiresAt: ISO string, token? }`)  |
  | `auth`       | `AuthProviderConfig`         | `AuthProviderOptions`    | an OAuth/OIDC provider registration (`{ id, clientId, clientSecret, scope? }`) |
  | `components` | `FilterCondition`            | `FilterBuilderCondition` | the recursive ObjectQL predicate AST (`$and`/`$or`/`$not`)                     |
  | `components` | `Field`                      | `FieldContainer`         | an object FIELD's metadata and its builder namespace                           |
  | `react`      | `ConflictResolutionStrategy` | `ConflictResolution`     | the metadata-MERGE policy (`error \| priority \| first-wins \| last-wins`)     |

  The `react` rename is the odd one out: the new name is the **spec's own** name
  for the union that hook always used, so it is a re-export rather than a dialect.

  Eleven more keep their names and are now **imported or derived from the spec**
  instead of re-declared: `TenancyPosture`, `DelegableScope` (+`DelegableAdminScope`),
  `AuthUser`, `ShareLinkPermission`, `ShareLinkAudience`, `ShareLink`, `SortItem`,
  `OfflineStrategy`, `OfflineCacheConfig`, `OfflineSyncConfig`, `OfflineConfig`,
  `NavigationConfig`.

  **Three of the copies were losing information, not just duplicating it.**

  - `AuthUser` never declared the spec's `positions` or `tenantId` — the
    authorization inputs. Its `[key: string]: unknown` index signature meant the
    omission was invisible at every call site _and_ to any structural comparison
    (the objectstack#4075 mechanism). It now `extends` the spec principal, so the
    display-only fields (`image`, `role`, `roles`, `emailVerified`) are the delta
    and the spec's keys arrive on their own.
  - `useNavigationOverlay`'s copy carried the note _"inline … to avoid importing
    from `@object-ui/types` (which may not be a direct dependency of
    `@object-ui/react`)"_. The vocabulary belongs to `@objectstack/spec`, which
    **is** a direct dependency — the same expired "kept local to avoid a
    dependency" comment objectui#3169 found in `@object-ui/app-shell`.
  - `useOffline` and `usePerformance` both opened with _"Types aligned with
    `@objectstack/spec` v2.0.7"_. The installed spec is 17.0.0-rc.1.

  `ShareLink` derives from the spec row **minus `password_hash`** — omitted rather
  than optional, because it is the credential itself and typing it in a browser
  package is an invitation to render it. `password_protected` (the boolean the UI
  needs in its place) is the one local addition.

  The config types derive from each schema's **input** side, not `z.infer`.
  `useOffline(config: OfflineConfig = {})` defaults to the empty object, which the
  output type — every `.default()`ed key required — would reject outright.

  `@objectstack/spec` moves from `devDependencies` to `dependencies` in
  `@object-ui/components`: its public type surface now references the spec.

  Scored `minor`, not `major`, per this repo's fixed-group rule — objectui's major
  tracks `@objectstack`, so breaking changes of our own ship as minor with the
  semantics spelled out above (see AGENTS.md §版本号策略). A `major` here would carry
  all 39 packages of the fixed group to `18.0.0` and off objectstack's 17.x line.

### Patch Changes

- Updated dependencies [4ae0ac4]
- Updated dependencies [696e3c1]
- Updated dependencies [4bf612c]
- Updated dependencies [cb82705]
- Updated dependencies [f572849]
- Updated dependencies [444457c]
- Updated dependencies [022e4c3]
- Updated dependencies [009e25d]
- Updated dependencies [726b89c]
  - @object-ui/types@17.2.0

## 17.1.0

### Patch Changes

- fc60ad3: refactor(auth): derive the org-role vocabulary from `@objectstack/spec` instead of mirroring it

  `org-roles.ts` restated the four membership-role names that `@objectstack/spec`
  owns as `BUILTIN_MEMBERSHIP_ROLES`. That was a mirror for packaging reasons
  only: this package took no dependency on the spec, and no published spec
  carried the constants. Both blockers are gone — `@objectstack/spec@17.0.0-rc.0`
  ships ADR-0108's closed vocabulary and the workspace already pins
  `^17.0.0-rc.0` — so the four `ORG_ROLE_*` constants are now re-exports,
  `OrgRole` is `BuiltinMembershipRole`, and `ORG_ROLES` is
  `[...BUILTIN_MEMBERSHIP_ROLES]`. The list cannot drift from what the server's
  enforced `select` accepts, by construction.

  Deliberately still local: `ORG_ROLE_LABELS` and the grade ladder
  (`orgRoleGrade` / `invitableOrgRoles` / `assignableOrgRoles`). They are console
  concerns — i18n keys and screen-narrowing rules — and folding them into the
  name list would be the modeling error ADR-0108 D4 warns about: _what names
  exist_ is a list; _which names mean authority_ and _how a name projects_ are
  rules that belong next to what they govern.

  The #2907 drift guard (`is EXACTLY the framework four`) is dropped — a derived
  list cannot drift, and asserting a re-export against a literal is noise. No
  behaviour changes: the four names, their display order, and their labels are
  exactly what they already were.

- Updated dependencies [9e7349e]
- Updated dependencies [8864971]
- Updated dependencies [b41f401]
- Updated dependencies [19e9fa0]
- Updated dependencies [38ca8be]
- Updated dependencies [4952edf]
- Updated dependencies [7f0252e]
- Updated dependencies [7639a61]
- Updated dependencies [94e63ef]
- Updated dependencies [c4db402]
- Updated dependencies [5319bf1]
- Updated dependencies [49e5671]
- Updated dependencies [b5b97e2]
- Updated dependencies [f59f2c1]
- Updated dependencies [4874117]
- Updated dependencies [ce08d55]
- Updated dependencies [2374a49]
- Updated dependencies [ea7f477]
- Updated dependencies [7f23cd0]
- Updated dependencies [24e0e0a]
- Updated dependencies [3a6cf24]
- Updated dependencies [aa35561]
- Updated dependencies [03bd53b]
- Updated dependencies [3c1f321]
- Updated dependencies [a045a32]
- Updated dependencies [912496d]
- Updated dependencies [9867281]
  - @object-ui/types@17.1.0

## 17.0.0

### Minor Changes

- 8b4bc94: feat(console): group tenancy posture affordances — org switcher as write
  context + org attribution in read views (framework ADR-0105 Phase 1)

  Under the new `group` tenancy posture the server widens reads to every
  organization the member belongs to (`organization_id IN accessible_org_ids`)
  while writes land in the ACTIVE organization — so the console's existing
  "which org am I in = which org's data I see" presentation becomes wrong the
  moment a deployment switches postures. The ADR requires these affordances to
  land WITH Phase 1, not after.

  - `@object-ui/auth`: `AuthPublicConfig.features.tenancyPosture`
    (`'single' | 'group' | 'isolated'`, exported as `TenancyPosture`) mirrors
    the server's public auth config key. It gates nothing — `multiOrgEnabled`
    stays the capability flag; this only tells the console how to render org
    context.
  - `useTenancyPosture()` (app-shell): reads the posture from the cached auth
    config fetch; `undefined` (older server, unrecognized value, fetch failure)
    keeps every group affordance off, so non-group deployments render
    pixel-identical to today.
  - `WorkspaceSwitcher`: under `group` the dropdown labels the active org
    "Working organization" and explains the split — new records are created
    here, views show data from all your organizations.
  - `RecordFormPage` (create mode): org-walled objects show a "Creates in
    <active org>" badge naming the engine's write target (ADR-0105 D5 stamps
    `organization_id` from the active org).
  - Default list columns (`ObjectView`, `InterfaceListPage`, `ObjectDataPage`):
    under `group`, org-walled objects get a TRAILING `organization_id`
    attribution column so cross-org rows are attributable at a glance.
    Render-time only — never persisted into saved view/page metadata, and
    business fields still lead.

- 54886ca: feat(console): make the `delegated_admin` org role reachable, and narrow both role pickers to what the server will accept (framework#3697)

  The framework registered a fourth organization role — `delegated_admin`, the
  grade that may reach `/organization/invite-member` **without** being an org
  admin, which is what finally gives ADR-0105 D8's scope-bounded issuance gate a
  caller. objectui#2868 already shipped the placement half of that UX (units and
  positions narrowed by `describeDelegableScope()`), but the console could not
  select the role in the first place: `MembersPage` and `InviteMemberDialog` each
  inlined `type Role = 'owner' | 'admin' | 'member'`, so the capability the
  framework grew was unreachable from either screen.

  **One vocabulary, not two.** The role names, labels and narrowing rules now live
  in `@object-ui/auth`'s new `org-roles` module (`ORG_ROLES`, `ORG_ROLE_LABELS`,
  `orgRoleGrade`, `invitableOrgRoles`, `assignableOrgRoles`) and both screens
  consume it. Note this list still **mirrors** the server rather than deriving
  from it — `/auth/config` publishes feature flags but no role vocabulary, so
  there is no surface to read; objectstack-ai/objectstack#3723 tracks making one
  list the source for all of them. Until then a server-side role addition means
  one console edit instead of two.

  **The pickers now narrow, the way the placement picker already does.** Both
  mirror a _different_ server gate, and offering an option the server would refuse
  is the failure they prevent:

  - **Invite role** ← the framework's `beforeCreateInvitation` role cap: never
    above the issuer's own grade, and an issuer below admin grade may invite as
    `member` only. A `delegated_admin` who picked "Admin" would have been refused
    with a 403; that option is simply no longer offered.
  - **Change role** ← better-auth's `update-member-role` route: it requires the
    `member:["update"]` permission (owner/admin only — `delegated_admin` is built
    from `memberAc` and holds `member: []`), and only an owner may set `owner` or
    re-role an existing owner. An actor who may re-role nobody now gets no items
    instead of three that would 403.

  Narrowing is convenience, not the boundary — the server re-checks every one of
  these — and it fails toward _less_: an unresolved membership offers `member`
  alone on invite, and nothing on re-role.

  An ordinary invitation is unchanged: with the default role and no placement, the
  request body is byte-identical to before.

  Note for translators: `organization.roles.*` has never been defined in any
  locale bundle — all four labels (owner/admin/member included) resolve through
  their `defaultValue` English fallback. The new role follows the same pattern
  rather than being the only localized one.

- b5609cb: feat(console): scoped-invitation placement — invite someone straight into a
  business unit and positions (framework ADR-0105 D8)

  An invitation may now carry PLACEMENT INTENT: the business unit the invitee
  lands in and the positions they are assigned when they accept. A plant admin's
  invitee arrives already in the right unit and role instead of waiting on a
  platform admin to finish the job by hand.

  - `@object-ui/auth`: `inviteMember` accepts optional `businessUnitId` /
    `positions` (passed through better-auth's invitation `additionalFields`), and
    a new `describeDelegableScope()` reads
    `GET /api/v1/security/my-delegable-scope`.
  - `InviteMemberDialog`: an optional "Placement" section listing **only** the
    units the issuer may place into and the positions they may hand out.
    Positions appear once a unit is chosen — an unanchored assignment is refused
    by the server, so offering it first would mislead.

  The narrowing is convenience, not the boundary: the server authorizes the pair
  against the ISSUER's `adminScope` (ADR-0090 D12) at issuance and rejects the
  whole invitation when it is out of scope. Accordingly the section is **hidden**
  whenever the caller has no delegable authority, or the deployment exposes no
  delegated-administration runtime at all (the endpoint answers 501 ⇒ `null`) —
  never a form the server would refuse. An ordinary invitation is unchanged: with
  no placement chosen, the request body is byte-identical to before.

### Patch Changes

- 503d3f6: docs(auth): the org-role vocabulary is closed — correct the mirror's standing instruction (framework ADR-0108)

  `org-roles.ts` carried a standing instruction that is now wrong: _"a role added
  server-side must be added HERE too."_ There are no server-side additions left
  to chase.

  The framework used to register every declared `position` / `permission` name as
  an organization role, so the console's list could always fall behind the
  server's. That channel was retired (framework ADR-0108, objectstack#3723):
  every value stored in `sys_member.role` is projected into
  `current_user.positions`, so a business role handed out that way was capability
  with none of the position system's controls — no `granted_by`, no validity
  window, no scope check. `sys_member.role` is now a closed, framework-owned list
  of `owner` / `admin` / `delegated_admin` / `member`, and an app's own business
  roles are positions, granted through `sys_user_position` or an invitation's
  placement (framework ADR-0105 D8).

  So this mirror is now complete **by construction** rather than by vigilance.
  Nothing about the console's behaviour changes — the four names and their labels
  are what they already were.

  Still a mirror rather than a derivation, but only for a packaging reason now:
  the names live in `@objectstack/spec` as `BUILTIN_MEMBERSHIP_ROLES` /
  `BUILTIN_MEMBERSHIP_ROLE_OPTIONS`, which `@object-ui/auth` cannot import yet —
  this package takes no dependency on `@objectstack/spec`, and those constants
  ship in the first release carrying ADR-0108 (they are absent from the published
  16.1.0). A new test pins the list to exactly those four in display order until
  then, so drift fails loudly instead of silently offering a value the server's
  enforced `select` would reject.

- Updated dependencies [1767124]
- Updated dependencies [8ecf5a6]
- Updated dependencies [dfd3705]
- Updated dependencies [6dee2cb]
- Updated dependencies [c7cff19]
- Updated dependencies [cd09a7b]
- Updated dependencies [f1abf0e]
- Updated dependencies [f05b84e]
- Updated dependencies [662bdf9]
- Updated dependencies [059a052]
- Updated dependencies [53642d4]
- Updated dependencies [8aae006]
- Updated dependencies [d147a13]
  - @object-ui/types@17.0.0

## 16.1.0

### Minor Changes

- 803558e: feat(data): thread the host's authenticated fetch into `provider: 'api'` data sources (#2725)

  `provider: 'api'` view data sources went through a bare `globalThis.fetch`, so
  custom endpoints (gantt composite trees, report aggregates) carried only
  same-origin cookies while every native `/api/v1/*` request carried
  `Authorization: Bearer` — the moment cookie HMAC verification failed (dev
  restart rotating the fallback auth secret, cookie expiry/rotation in prod)
  those views 401'd while the rest of the app kept working.

  - **`@object-ui/react`** — `SchemaRendererProvider` accepts an optional
    `apiFetch`; nested providers inherit it from their parent so re-wrapped
    subtrees (react pages, preview surfaces) keep the host's authentication.
    `useViewData` defaults the api-provider adapter's fetch to the context
    `apiFetch` (explicit `adapterOptions.fetch` still wins).
  - **`@object-ui/auth`** — `createAuthenticatedFetch` gains a
    `sameOriginOnly` option: cross-origin URLs pass through to the bare fetch
    with no `Authorization` / `X-Tenant-ID` / `Accept-Language`, so metadata-
    supplied third-party URLs never see the platform token.
  - **`@object-ui/app-shell`** — the console wires
    `createAuthenticatedFetch({ sameOriginOnly: true })` (settle-signal wrapped)
    as `apiFetch` on the root `SchemaRendererProvider`.
  - **`@object-ui/plugin-gantt`** — `ObjectGantt` resolves its api-provider
    DataSource with the context `apiFetch`, covering reads and write-backs.

  Behaviour is unchanged for hosts that don't provide `apiFetch` (bare fetch +
  cookies, as before).

### Patch Changes

- Updated dependencies [7cf4051]
- Updated dependencies [94d4876]
- Updated dependencies [2b17339]
- Updated dependencies [31b77d4]
- Updated dependencies [6d4fbe6]
- Updated dependencies [62b9ab5]
- Updated dependencies [29c6040]
- Updated dependencies [faebac3]
- Updated dependencies [199fa83]
  - @object-ui/types@16.1.0

## 16.0.0

### Patch Changes

- 45c6fb4: Login-page auth-config hardening (#2625, #2626):

  - `createAuthClient.getConfig` now single-flights + caches the `/auth/config`
    fetch (the login page's three consumers used to fire three requests) and
    retries failures with backoff (500ms/1.5s/3.5s, 8s per-attempt abort) before
    rejecting. A cold-starting environment kernel no longer strands the page
    without its SSO buttons; a final failure clears the cache so later callers
    retry.
  - `LoginForm` holds a spinner instead of painting the password-form defaults
    while config resolves — an SSO-only deployment must never flash a password
    wall at JIT users who have no password. A failed config still falls back to
    the password form (break-glass beats lock-out).
  - `signInWithProvider` gains a 20s watchdog: a sign-in request that hangs now
    rejects with a clear timeout error so the provider button recovers instead
    of spinning forever.
  - Removed LoginForm's duplicate "or" divider — SocialSignInButtons already
    renders its own, and the stacked pair read as a rendering glitch.

- 077e45b: `signInWithProvider` with `type: 'oidc'` now signs in through better-auth's
  core social route (`POST /sign-in/social`) and only falls back to the legacy
  `POST /sign-in/oauth2` endpoint when the social route rejects the provider.

  better-auth ≥ 1.7 restructured the `genericOAuth` plugin: generic OAuth/OIDC
  providers are injected into the core social sign-in flow and the dedicated
  `/sign-in/oauth2` endpoint no longer exists. The old client therefore 404'd on
  every "Continue with ObjectStack" click (platform SSO broken end-to-end on
  current framework). The fallback keeps the button working against older
  (< 1.7) servers during the coordinated rollout; when both routes fail, the
  social-route error is surfaced since on a ≥ 1.7 server it is the real failure.

- 022735f: RegisterForm: drop the duplicate "or" divider (matching the LoginForm fix in
  #2629). SocialSignInButtons already renders its own "or continue with email"
  divider under the provider buttons; RegisterForm stacked a second "OR" line on
  top, which read as a rendering glitch on the sign-up page.
- Updated dependencies [210806a]
- Updated dependencies [b4ef588]
- Updated dependencies [5534535]
- Updated dependencies [9b8f978]
  - @object-ui/types@16.0.0

## 15.0.0

### Patch Changes

- @object-ui/types@15.0.0

## 14.1.0

### Patch Changes

- 6b2d74e: fix(auth): gate the device-approval page on `features.deviceAuthorization` (framework#2874 / #2513)

  `DeviceAuthPage` hit the RFC 8628 `/device*` endpoints unconditionally, even
  though the better-auth `deviceAuthorization` plugin is opt-in (off by default) —
  so on a deployment without it the page rendered an approve form that only failed
  on submit. It now reads `features.deviceAuthorization` from the public auth
  config and shows a plain "not enabled" notice when the capability is off,
  matching the "form follows plugin" honesty guard the framework side introduced
  in #2874. `AuthPublicConfig.features` gains the `deviceAuthorization` flag
  (previously absent from the client type). A config-fetch error fails open so a
  transient blip never hides a legitimately-enabled page.

- Updated dependencies [2ded18c]
- Updated dependencies [e628d1f]
- Updated dependencies [887062c]
- Updated dependencies [9e2d58f]
- Updated dependencies [d5b1bc0]
- Updated dependencies [f0f10f5]
  - @object-ui/types@14.1.0

## 14.0.0

### Minor Changes

- 94d00d4: feat(auth): phone number + password sign-in on the login page

  The login page's password mode now accepts an **email OR a phone number** as the
  identifier and routes by shape — email → `/sign-in/email`, phone →
  `/sign-in/phone-number` (better-auth phoneNumber plugin, framework#2780). It
  coexists with the existing phone-OTP mode.

  - Gated on `features.phoneNumber` (phoneNumber plugin enabled). Unlike phone-OTP
    it needs no SMS service, so it uses that coarser capability flag, not
    `features.phoneNumberOtp`. When the flag is off the field stays email-only.
  - New `AuthClient.signInWithPhonePassword(phoneNumber, password)` wired through
    `AuthContext` / `AuthProvider` / `useAuth`.
  - New `normalizePhoneIdentifier` / `looksLikePhoneIdentifier` helpers that mirror
    the backend's `normalizePhoneNumber` exactly (strip `[\s\-().]`, validate
    `^\+?[0-9]{6,15}$`, **no** forced E.164 / country code — the backend stores the
    light-stripped form, so anything heavier would break the lookup).
  - SSO stays email-only (a phone-shaped identifier no longer attempts domain
    routing).

  Only works for accounts that have both a phone number and a password set;
  phone-only accounts set a password on first OTP sign-in.

### Patch Changes

- Updated dependencies [86c69c3]
- Updated dependencies [6a74160]
  - @object-ui/types@14.0.0

## 13.2.0

### Patch Changes

- 53c40c2: feat: identity import — the stock ImportWizard now drives sys_user bulk import (framework#2782)

  The Users list gets an Import entry for platform admins (gated on
  `features.admin` from `/api/v1/auth/config` plus workspace-admin), wired to
  the dedicated `POST /api/v1/auth/admin/import-users` pipeline instead of the
  generic data import (which would bypass better-auth hashing and produce
  accounts that can never sign in).

  - **plugin-grid**: two generic, backend-agnostic ImportWizard slots —
    `extraOptionsContent` (host-injected options on the preview step) and
    `renderResultExtra` (host-rendered content on the result step).
  - **app-shell**: identity import dataSource adapter — splits files into the
    endpoint's ≤500-row batches (idempotent upsert makes re-runs safe), injects
    the selected password policy, renumbers per-batch results onto the whole
    file, and enriches rows with their sign-in identity. Password policy panel
    (`none` default / `invite` / `temporary`) and a one-shot temporary-password
    reveal with CSV download (client memory only — nothing is persisted).
    Async-job/undo surfaces are hidden for identity import by design.
  - **auth**: `AuthPublicConfig.features.admin` typing.
  - **i18n**: en/zh strings for the identity import panels.
  - @object-ui/types@13.2.0

## 13.1.0

### Patch Changes

- @object-ui/types@13.1.0

## 13.0.0

### Patch Changes

- Updated dependencies [619097e]
  - @object-ui/types@13.0.0

## 12.1.0

### Patch Changes

- Updated dependencies [c31874d]
  - @object-ui/types@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [226fde9]
- Updated dependencies [e4de456]
  - @object-ui/types@12.0.0

## 11.5.0

### Patch Changes

- Updated dependencies [9255686]
- Updated dependencies [1072701]
  - @object-ui/types@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [8bf6295]
- Updated dependencies [1948c5b]
- Updated dependencies [c38d107]
  - @object-ui/types@11.4.0

## 11.3.0

### Patch Changes

- @object-ui/types@11.3.0

## 11.2.0

### Patch Changes

- @object-ui/types@11.2.0

## 11.1.0

### Minor Changes

- 6fb6738: Auth: remediation overlay for the ADR-0069 session gate (enforced MFA / password expiry)

  The ObjectStack backend now blocks logged-in users from protected resources with `403 { error: { code: 'MFA_REQUIRED' | 'PASSWORD_EXPIRED' } }`. The Console now detects this on every API response and raises a full-screen, guided remediation flow instead of leaving the user on failing requests.

  - `@object-ui/auth`: the authenticated fetch wrapper detects the gate and broadcasts it via a tiny module-level emitter; `AuthProvider` exposes `remediationRequired` + `setRemediationRequired`; the `twoFactorClient` plugin is enabled and `enrollTotp` / `verifyTotp` are added to the auth client (`changePassword` already existed).
  - `@object-ui/app-shell`: a `RemediationOverlay` (mounted in `ConsoleShell`) renders the guided flow — change an expired password, or enrol an authenticator (password confirm → QR + backup codes → verify TOTP) — then reloads so the app re-fetches cleanly. Auth + metadata + `me/*` reads stay reachable (server allow-list), so the overlay renders above a normally-loading shell.

### Patch Changes

- @object-ui/types@11.1.0

## 7.3.0

### Patch Changes

- @object-ui/types@7.3.0

## 7.2.0

### Patch Changes

- cf746c9: fix(auth): only render the "Sign in with SSO" button when the server reports it

  `LoginForm` rendered the SSO button unconditionally, so a deployment without
  enterprise SSO wired (the default for self-hosted / `os dev` local runs) showed
  a button whose `POST /sign-in/sso` route isn't mounted — clicking it surfaced
  the misleading "No SSO provider is configured for this email domain." only at
  click time.

  The button is now gated on `features.sso` from `GET /auth/config`, mirroring how
  `SocialSignInButtons` already gates social providers. It defaults to hidden, so a
  failed config fetch or an older server that doesn't report the flag simply omits
  the button rather than offering a dead end. Requires the matching
  `@objectstack/plugin-auth` change that surfaces `features.sso`.

- Updated dependencies [d23db5c]
  - @object-ui/types@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [677f7ed]
- Updated dependencies [a71be60]
- Updated dependencies [cb03bc3]
  - @object-ui/types@7.1.0

## 7.0.0

### Minor Changes

- 18d0339: Relabel metadata-driven UI on a language switch without a page refresh (#1319)

  Switching the UI language left server-resolved metadata labels (object/field/
  view labels, action-dialog text) in the old language until a hard refresh,
  because renderers cache those labels by object name and never refetch on a
  language change.

  **`@object-ui/auth`** — `createAuthenticatedFetch` now folds the active
  `<html lang>` into `Accept-Language` on API calls (never clobbering an explicit
  header), so a switch carries the new locale on every subsequent request.

  **`@object-ui/app-shell`** — `ConnectedShellInner` drops the adapter's
  locale-blind metadata cache in the render phase and remounts the metadata
  subtree via `key={language}`, so every renderer refetches in the new locale.
  The adapter and its connection sit above the key and are preserved — an in-app
  relabel, not a reconnect.

  **`@object-ui/i18n`** — dev-mode missing-key warnings: `createI18n` gains
  `warnMissingKeys` (default on outside production) wiring a deduped i18next
  `missingKeyHandler`. `useObjectLabel`'s convention-key probes are flagged so
  their intentional misses (which fall back to server metadata) stay silent.

  Pairs with the framework-side locale-aware metadata changes in
  `@objectstack/client` / `@objectstack/objectql` / `@objectstack/rest`.

### Patch Changes

- f011479: getSession self-heals a stale localStorage bearer: an invalid `auth-session-token` used to SHADOW a perfectly valid cookie session — SSO landings (e.g. the cloud console's sso-exchange into a tenant environment) only set the cookie and cannot touch the target origin's localStorage, so users with a leftover token bounced back to the login page forever. On a bearer get-session miss the client now retries once cookie-only: a live cookie session wins (its token replaces the stale one); an affirmative double-miss drops the dead token; transport errors keep it. getSession also no longer throws on network errors (better-fetch rethrows them).
- Updated dependencies [ddbe4a2]
- Updated dependencies [9049bbe]
- Updated dependencies [cb2fdb1]
- Updated dependencies [6cfa330]
- Updated dependencies [ad8ade6]
- Updated dependencies [3870c20]
- Updated dependencies [b88c560]
- Updated dependencies [d16566f]
- Updated dependencies [300d755]
- Updated dependencies [4eb9cb6]
- Updated dependencies [858ad94]
  - @object-ui/types@7.0.0

## 6.2.3

### Patch Changes

- @object-ui/types@6.2.3

## 6.2.2

### Patch Changes

- @object-ui/types@6.2.2

## 6.2.1

### Patch Changes

- @object-ui/types@6.2.1

## 6.2.0

### Patch Changes

- @object-ui/types@6.2.0

## 6.1.0

### Patch Changes

- Updated dependencies [991b62d]
  - @object-ui/types@6.1.0

## 6.0.4

### Patch Changes

- @object-ui/types@6.0.4

## 6.0.3

### Patch Changes

- @object-ui/types@6.0.3

## 6.0.2

### Patch Changes

- @object-ui/types@6.0.2

## 6.0.1

### Patch Changes

- @object-ui/types@6.0.1

## 6.0.0

### Patch Changes

- @object-ui/types@6.0.0

## 5.4.2

### Patch Changes

- @object-ui/types@5.4.2

## 5.4.1

### Patch Changes

- @object-ui/types@5.4.1

## 5.4.0

### Patch Changes

- Updated dependencies [3a8c754]
  - @object-ui/types@5.4.0

## 5.3.2

### Patch Changes

- @object-ui/types@5.3.2

## 5.3.1

### Patch Changes

- @object-ui/types@5.3.1

## 5.3.0

### Patch Changes

- @object-ui/types@5.3.0

## 5.2.1

### Patch Changes

- @object-ui/types@5.2.1

## 5.2.0

### Patch Changes

- Updated dependencies [de0c5e6]
- Updated dependencies [9997cae]
- Updated dependencies [70b5570]
  - @object-ui/types@5.2.0

## 5.1.1

### Patch Changes

- @object-ui/types@5.1.1

## 5.1.0

### Patch Changes

- Updated dependencies [cf30cc2]
- Updated dependencies [5b80cfd]
  - @object-ui/types@5.1.0

## 5.0.2

### Patch Changes

- @object-ui/types@5.0.2

## 5.0.1

### Patch Changes

- @object-ui/types@5.0.1

## 5.0.0

### Patch Changes

- Updated dependencies [7213027]
  - @object-ui/types@5.0.0

## 4.8.0

### Patch Changes

- @object-ui/types@4.8.0

## 4.7.0

### Patch Changes

- @object-ui/types@4.7.0

## 4.6.0

### Patch Changes

- @object-ui/types@4.6.0

## 4.5.0

### Patch Changes

- Updated dependencies [ab5e281]
  - @object-ui/types@4.5.0

## 4.4.0

### Patch Changes

- @object-ui/types@4.4.0

## 4.3.1

### Patch Changes

- @object-ui/types@4.3.1

## 4.3.0

### Patch Changes

- @object-ui/types@4.3.0

## 4.2.1

### Patch Changes

- @object-ui/types@4.2.1

## 4.2.0

### Patch Changes

- @object-ui/types@4.2.0

## 4.1.0

### Patch Changes

- @object-ui/types@4.1.0

## 4.0.12

### Patch Changes

- @object-ui/types@4.0.12

## 4.0.11

### Patch Changes

- @object-ui/types@4.0.11

## 4.0.10

### Patch Changes

- @object-ui/types@4.0.10

## 4.0.9

### Patch Changes

- @object-ui/types@4.0.9

## 4.0.8

### Patch Changes

- 3d58eaa: fix(auth,app-shell): hide Log out menu item when auth is disabled (guest/preview mode)

  When the console runs against a server with `discovery.services.auth.enabled === false`
  (or in preview mode), `AuthProvider` hardcodes `isAuthenticated: true` and the mock
  `signOut()` has no real backend. Previously, clicking "Log out" in the user menu had
  no visible effect — the user/session were nulled but the UI stayed authenticated.

  Changes:

  - **`@object-ui/auth`** — added `isAuthEnabled: boolean` to `AuthContextValue`
    (`true` only when real auth is in use, `false` for guest/preview modes).
  - **`@object-ui/app-shell`** — `AppHeader` and `AppSidebar` now hide the "Log out"
    menu item entirely when `!isAuthEnabled`, so users aren't presented with an action
    that can't actually do anything. Also fixed two missed i18n strings in
    `AppSidebar` ("Settings", "Log out").
  - **`@object-ui/i18n`** — added `user.{profile,settings,logout}` namespace to all
    10 built-in locales (en/zh translated; ja/ko/de/fr/es/pt/ru/ar fall back to
    English pending native translation).
  - @object-ui/types@4.0.8

## 4.0.7

### Patch Changes

- @object-ui/types@4.0.7

## 4.0.6

### Patch Changes

- @object-ui/types@4.0.6

## 4.0.5

### Patch Changes

- @object-ui/types@4.0.5

## 4.0.4

### Patch Changes

- @object-ui/types@4.0.4

## 4.0.3

### Patch Changes

- 4be43e2: **Page-mode record forms (`editMode: 'page'`).** New per-object metadata flag that opts a record's create/edit form into a dedicated full-screen route (`/apps/:appName/:objectName/new`, `/apps/:appName/:objectName/record/:recordId/edit`). Two new declarative actions `navigate_create` and `navigate_edit` open these routes from JSON action buttons. Default modal behavior is preserved for objects that do not set `editMode`.

  **`@object-ui/plugin-list` & `@object-ui/plugin-detail`: `ComponentRegistry` singleton fix.** Both plugins' Vite configs now mark all `@object-ui/*` packages as external so each plugin no longer bundles its own private copy of `@object-ui/core`. Cross-plugin component lookups now resolve correctly from the same singleton registry. `plugin-list` dist shrank from multi-MB to 67 kB (gzip 16 kB); `plugin-detail` to 124 kB (gzip 28 kB).

  **`@object-ui/app-shell` `CreateViewDialog` churn fix.** `existingSet` is now memoised on the joined string key of `existingLabels` rather than the raw array reference, preventing the name-suggest `useEffect` from re-firing on every parent render.

  **CI fixes.** `ReportViewer` conditional-formatting test now accepts both `rgb(...)` and hex color representations. `ObjectView` i18n mocks rewritten to mirror the real hook shapes (`useObjectTranslation`, `useObjectLabel`).

- Updated dependencies [4be43e2]
  - @object-ui/types@4.0.3

## 4.0.1

### Patch Changes

- @object-ui/types@4.0.1

## 4.0.0

### Patch Changes

- Updated dependencies
  - @object-ui/types@4.0.0

## 3.4.0

### Patch Changes

- Updated dependencies [f1ca238]
- Updated dependencies [de881ef]
  - @object-ui/types@3.4.0

## 3.3.2

### Patch Changes

- @object-ui/types@3.3.2

## 3.3.1

### Patch Changes

- @object-ui/types@3.3.1

## 3.3.0

### Patch Changes

- @object-ui/types@3.3.0

## 3.2.0

### Patch Changes

- @object-ui/types@3.2.0

## 3.1.5

### Patch Changes

- @object-ui/types@3.1.5

## 3.1.4

### Patch Changes

- @object-ui/types@3.1.4

## 3.1.3

### Patch Changes

- @object-ui/types@3.1.3

## 3.1.2

### Patch Changes

- @object-ui/types@3.1.2

## 3.1.1

### Patch Changes

- Updated dependencies
  - @object-ui/types@3.1.1

## 3.0.3

### Patch Changes

- @object-ui/types@3.0.3

## 3.0.2

### Patch Changes

- @object-ui/types@3.0.2

## 3.0.1

### Patch Changes

- @object-ui/types@3.0.1

### Added

- **Preview Mode** (`previewMode` prop on `AuthProvider`): Auto-login with simulated identity for marketplace demos and app showcases. Configurable role, display name, session expiry, read-only mode, and banner message.
- **PreviewBanner** component: Renders a status banner when preview mode is active.
- `isPreviewMode` and `previewMode` fields exposed on `AuthContextValue` / `useAuth()` hook.
- New `PreviewModeOptions` type mirroring spec's `PreviewModeConfig`.

### Changed

- Upgraded `@objectstack/spec` from `^3.0.2` to `^3.0.4`.

## 3.0.0

### Minor Changes

- 87979c3: Upgrade to @objectstack v3.0.0 and console bundle optimization
  - Upgraded all @objectstack/\* packages from ^2.0.7 to ^3.0.0
  - Breaking change migrations: Hub → Cloud namespace, definePlugin removed, PaginatedResult.value → .records, PaginatedResult.count → .total, client.meta.getObject() → client.meta.getItem()
  - Console bundle optimization: split monolithic 3.7 MB chunk into 17 granular cacheable chunks (95% main entry reduction)
  - Added gzip + brotli pre-compression via vite-plugin-compression2
  - Lazy MSW loading for build:server (~150 KB gzip saved)
  - Added bundle analysis with rollup-plugin-visualizer

### Patch Changes

- Updated dependencies [87979c3]
  - @object-ui/types@3.0.0

## 2.0.0

### Major Changes

- b859617: Release v1.0.0 — unify all package versions to 1.0.0

### Patch Changes

- Updated dependencies [b859617]
  - @object-ui/types@2.0.0
