---
'@objectstack/lint': minor
'@object-ui/components': minor
'@object-ui/console': minor
'@object-ui/cli': minor
---

feat(ui): a type scale and light status colours as design tokens, in both theme sheets and the SDUI token table

Clause-②: yes
Metadata-protocol: added

- Type scale 30 / 24 / 16 / 14 / 12 / 11 / 10 px. The first five are Tailwind's own `text-3xl`, `text-2xl`,
  `text-base`, `text-sm` and `text-xs`; the two steps below now have names, `text-2xs` (11px, 14px line) and
  `text-3xs` (10px, 14px line), in place of `text-[11px]` / `text-[10px]`. `text-3xs` is for dense framework UI only.
- Two prose line heights for 14px and 12px text that wraps to two or more lines (descriptions, callouts, help text),
  where Chinese reads dense at the single-line 20px / 16px: `leading-sm-prose` (22px) and `leading-xs-prose` (18px),
  written as `text-sm leading-sm-prose` / `text-xs leading-xs-prose`. Single-line UI keeps 20 / 16; the seven sizes
  and their own line heights are unchanged.
- Status pairs, one per tone (`neutral`, `info`, `success`, `warning`, `danger`): `--TONE-subtle` (background) and
  `--TONE-subtle-foreground` (text), a pale tint with dark text in the light theme and a deep tint with light text in
  the dark theme; the classes are `bg-TONE-subtle` and `text-TONE-subtle-foreground`. Every pair's text clears 4.5:1
  on its background and on the page and card surfaces, in both themes.
- An `--info` / `--info-foreground` fill beside `--success` and `--warning`, and `@object-ui/components`' own sheet
  now carries `--success` / `--warning` too, so `bg-success`, `bg-warning` and `bg-info` draw where only the library
  sheet is loaded. The existing `--success` / `--warning` values are unchanged.
- Page metadata (`responsiveStyles`) may now write `var(--font-size-3xl)` … `var(--font-size-2xs)` with their
  `var(--line-height-…)` pairs, `var(--line-height-sm-prose)` / `var(--line-height-xs-prose)`,
  `hsl(var(--TONE-subtle))`, `hsl(var(--TONE-subtle-foreground))` and `hsl(var(--info))` without an unknown-token warning. The 10px step is not offered to page metadata.
- `@objectstack/lint` exports the token table as `SDUI_DESIGN_TOKENS`; a test holds it and both theme sheets equal.
- `@object-ui/cli`: the generated app's `src/index.css` declares the same new `@theme` tokens (status fills,
  status pairs, `text-2xs` / `text-3xs`, `leading-sm-prose` / `leading-xs-prose`) and their light and dark values,
  so those classes compile in a generated app.
- Nothing existing is restyled: no current usage moves to the new tokens.
