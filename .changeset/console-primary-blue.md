---
"@object-ui/app-shell": patch
"@object-ui/console": patch
"@objectstack/platform-objects": patch
"@objectstack/cloud-connection": patch
---

The console's primary color is blue instead of indigo: links, primary buttons, focus rings and the selection tint draw `#2563EB` in the light theme and `#60A5FA` in the dark one, where the text on a primary button is now a dark ink so that it stays readable. A deployment's own brand color and an app's own `branding.primaryColor` keep winning, as before.

The Workbench app no longer declares a `branding.primaryColor`; it draws the console's primary. Studio's is the same blue. The default PWA theme color served by the runtime config is `#2563eb`. An app that declares no `branding` now names the browser tab like any other app.

Metadata-protocol: none
