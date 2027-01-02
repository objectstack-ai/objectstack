---
'@objectstack/spec': minor
'@objectstack/plugin-auth': patch
'@object-ui/auth': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(auth): the register page can show the application a visitor came to get

Clause-②: yes (widening)
Metadata-protocol: added

- `features.signUpOffer` on `GET /api/v1/auth/config`, and the host option `AuthManagerOptions.signUpOffer` behind it, take an optional `application`: a `heading` (at most 80 characters), and optionally a `tagline` (at most 160) and an https `iconUrl`. The host resolves the words in the request language.
- With an `application`, the Console's register page is a two-column card on a wide screen: the icon, heading, tagline and the offer's lines on the left, the form on the right. On a phone it is one centred column. The brand row above the card goes, and the footer says "Powered by" and the product name. An icon that does not load is left out.
- Without an `application`, and for an invitation sign-up or a deployment's first owner, the page keeps its layout.
- `RegisterForm` takes `hideHeader`, for a page that draws its own heading.
- The password placeholders on the register form are shorter in every language, so a phone no longer cuts them off.
