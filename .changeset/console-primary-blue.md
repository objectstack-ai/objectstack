---
"@object-ui/app-shell": patch
"@object-ui/console": patch
"@object-ui/plugin-gantt": patch
"@objectstack/platform-objects": patch
"@objectstack/cloud-connection": patch
---

The console's primary color is blue instead of indigo: links, primary buttons, focus rings and the selection tint draw `#2563EB` in the light theme and `#60A5FA` in the dark one, where the text on a primary button is now a dark ink so that it stays readable. A deployment's own brand color and an app's own `branding.primaryColor` keep winning, as before.

The Workbench app no longer declares a `branding.primaryColor`; it draws the console's primary. Studio's is the same blue. The default PWA theme color served by the runtime config is `#2563eb`. An app that declares no `branding` now names the browser tab like any other app.

An environment where an administrator has edited the Workbench stores that app with the color it had then, so its home stays indigo: clear the app's primary color to get the blue.

The label of a gantt marker without a color of its own is drawn in the theme's ink for the primary, and the exported picture draws that marker in the blue. Links, bullets and quote bars in a marketplace package's description follow the primary color too.

Clause-②: no
Metadata-protocol: none
