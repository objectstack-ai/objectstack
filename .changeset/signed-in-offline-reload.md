---
"@object-ui/auth": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
"@object-ui/console": patch
---

Signed in and offline, a reload says "No network connection" with Retry, and the page opens by itself when the network is back. Before, it waited about a minute and then went to a sign-in page that could not load. A server that does not answer for a minute is named in place too. A refused session still goes to the sign-in page. `useAuth()` has two new members, `sessionReadFailure` and `retrySessionRead`; an `AuthGuard` with a `loadingFallback` keeps showing it while `sessionReadFailure` is set. The `AuthState` that `onAuthStateChange` receives carries `sessionReadFailure` too: with it set, `isAuthenticated: false` is not a sign-out.

Clause-②: yes (widening)
Metadata-protocol: none
