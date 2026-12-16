---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui and objectui teach the type scale, the status tones and source-page headings

Clause-②: no
Metadata-protocol: none

The UI skills now teach the platform's one UI spec, with no file growing:

- **`objectstack-ui/rules/pages.md`.** Font sizes in `responsiveStyles` are the scale tokens `var(--font-size-3xl|2xl|base|sm|xs|2xs)` (the `$29` price example used `40px` / `32px`; it now writes `var(--font-size-3xl)` / `var(--font-size-2xl)`), and a status colour is a tone pair token, never its hex. A source page (`kind: 'html'` / `'react'`) on a column type (`home` / `app` / `utility`) gets its `h1` from the frame, drawn from the page's `label`, so its own headings start at `h2`; the `kind: 'html'` example no longer writes a 32px `h1`. The component catalogue names `badge` with `tone`, `alert` with `severity` and the `row-table` badge column with `tones`.
- **`objectui/rules/styling.md`.** A type-scale rule (`text-3xl` … `text-2xs`; never `text-[Npx]`, `text-lg`, `text-xl` or `text-4xl` and up; no hand-written `h1` in a page) and the `bg-TONE-subtle text-TONE-subtle-foreground` status pairs.
- **`objectui/rules/composition.md`.** A callout in a schema writes `severity`; the JSX `Alert` takes its colours from `ALERT_SEVERITY_CLASSES`. A status `Badge` takes `tone`.
- **`objectui/guides/mobile.md`.** The iOS input-zoom example writes `var(--font-size-base)` instead of `16px`.
- **`objectui/guides/plugin-development.md`.** The widget example's heading writes `text-base` instead of `text-lg`, which is off the scale.

Nothing an author can write changes. The bundle's eval cases are not shipped.
