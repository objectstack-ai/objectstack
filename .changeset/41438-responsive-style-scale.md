---
'@objectstack/lint': patch
---

feat(lint): the SDUI style rule holds page metadata to the type scale and the status tokens

Clause-②: yes (widening)
Metadata-protocol: none

`validateResponsiveStyles` gains two rules, both warnings, so no page that validates today stops validating in a run without `--strict`. Under `os validate --strict` or `os lint --strict` they fail the run like any other warning, so a project whose CI passes either flag and writes an off-scale literal such as `fontSize: '13px'` fails after this release until the value moves onto the scale:

- **`style-font-size-off-scale`.** A `fontSize` in `responsiveStyles` written as a number, `px` or `rem` that is not one of the type scale's steps (30 / 24 / 16 / 14 / 12 / 11 px; 10px is flagged too). The hint names the nearest step's token, for example `var(--font-size-3xl)`. Tokens, `em`, `%`, keywords and `calc()` / `clamp()` are not judged.
- **`style-raw-status-color`.** A colour written as the raw hex of a status-pair token (light or dark theme), such as `#dcfce7` for `--success-subtle`. A raw hex does not follow the theme switch; the hint names the token, for example `hsl(var(--success-subtle))`.

A caller judging the platform's own pages can make both errors with `validateResponsiveStyles(stack, { strict: true })`. `os validate` and every authoring surface run the rule without it, and the rule still runs at the command line only: saving a page in Studio, over REST or over MCP shows none of these findings.

New exports: `STYLE_FONT_SIZE_OFF_SCALE`, `STYLE_RAW_STATUS_COLOR`, `SDUI_FONT_SIZE_SCALE`, `SDUI_STATUS_HEX` and the `ResponsiveStyleOptions` type.
