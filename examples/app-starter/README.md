# @objectstack/example-starter — Starter app

A small, complete app an organization installs and then makes its own:
companies, the people at them and help articles. In the Console it is called
**Sample: Companies & Knowledge**, in each reader's language.

- `src/objects/` — `biz_company` (name, type, industry, website, phone,
  address) and `biz_contact` (name, company, job title, influence, email,
  phone). A contact is a person outside the organization, never a user.
  `biz_article` (title, Markdown body, category, status) holds help articles:
  how-tos, common questions and reference pages.
- `src/views/` — a grid and a board for companies and for contacts, a grid of
  articles. The create and edit form is each object's `fieldGroups`; the
  company's record page lists its contacts.
- `src/apps/` — the menu: companies, contacts, articles and the overview
  dashboard. The platform's tasks and notes are not in it: the workbench lists
  them in every environment.
- `src/datasets/`, `src/dashboards/` — one overview dashboard.
- `src/data/` — five sample companies, six sample contacts, and four help
  articles (setting up a laptop, a Wi-Fi and printing FAQ, a meeting rooms
  reference, and a draft on sharing files).
- `src/knowledge/` — `biz_articles`, a knowledge source over the published
  help articles: each `##` section of an article is one passage. See
  [Searching the help articles](#searching-the-help-articles).
- `src/translations/` — one file per platform locale, all 11: English
  (`en`, the source), Simplified and Traditional Chinese (`zh-Hans`,
  `zh-Hant`), Spanish, Arabic, French, Brazilian Portuguese, Russian, German,
  Japanese and Korean. `os i18n check --strict` holds them complete.

The API names carry the `biz_` namespace, so a tenant can install this
starter beside a CRM package without a name clash. Uninstalling the package
removes companies, contacts and articles; the platform's tasks and notes stay.

## Searching the help articles

The knowledge source is served only where knowledge retrieval is enabled. On a
deployment with no embedder (a fresh self-hosted server, `dev`, `test`) it is
held: nothing is indexed or sent anywhere, AI clients are offered no
`search_knowledge` tool, and the boot says so in one `info` line.

To enable search on a self-hosted deployment, save an embedder provider (and
its API key) in Settings, under **AI → Embedder**, then restart the server. At
the next start the published articles are indexed and `search_knowledge`
answers from them. **The body of every published article is then sent to that
provider** to be embedded (it opens with the title), and again each time an
article changes; drafts and the other fields are not.

## How to run

```bash
# From the monorepo root
pnpm --filter @objectstack/example-starter dev
pnpm --filter @objectstack/example-starter validate
pnpm --filter @objectstack/example-starter test   # boots it, checks the menu, uninstalls it
```
