---
'@object-ui/components': patch
'@object-ui/console': patch
'@object-ui/cli': patch
---

fix(ui): the light theme's neutral status background is one step darker, so a gray badge keeps its fill on a hovered table row

Clause-②: no
Metadata-protocol: none

The light value of `--neutral-subtle` moves from `#f1f1f5` (`240 16.7% 95.3%`) to `#e5e5ec` (`240 15.6% 91.2%`), in the component library's stylesheet, the console's stylesheet and the stylesheet the `objectui` CLI generates for the app it serves and builds from a schema, so the three stay equal. Against a hovered table row (`#f6f6f9`) the gray badge's fill reads 1.16:1 instead of 1.04:1, and 1.25:1 instead of 1.13:1 against white; its text (`#475569`, unchanged) reads 6.04:1 on the new fill. The dark theme, the other four tones and the text colour are unchanged.
