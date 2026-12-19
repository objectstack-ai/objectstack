# @objectstack/knowledge-bench

The platform's knowledge retrieval benchmark: a fixed Chinese and English corpus, every
question asked in the `vector`, `keyword` and `hybrid` retrieval modes, scored **hit@3**.
Private, never published.

## What it measures

`corpus/corpus.json` holds fictional articles (English product help and a Chinese company
handbook) and the questions asked of them. Each question names the articles that
answer it. A `lexical` question shares key words with its article; a `paraphrase` question
asks the same thing in other words.

A run indexes the articles through the same retrieval path a deployment serves: the
knowledge service (`@objectstack/service-knowledge`) over the libSQL store
(`@objectstack/knowledge-turso`, the store the `knowledge` capability mounts when the
database is not PostgreSQL), with the kernel's segmenter (`@objectstack/service-segmenter`,
jieba when it is installed) cutting keyword terms. The store lives in an in-memory libSQL
database that is closed when the run ends. Each mode gets its own source, and every
question is a record-level search (`granularity: 'record'`) for the top 3 articles.

A question **hits** in a mode when an article it expects is among the first 3 distinct
articles its search returned. The reading gives hit@3 per mode, split by language and by
question kind, and names the questions that missed.

The run is separate from the scenario-card builds (`@objectstack/scenarios`). It builds no
app and runs no model turn, so a failed card build cannot blank this reading. The scenario
runner never receives the embedder setting.

## The embedder is yours

The embedder is the OpenAI-compatible one the platform ships (`@objectstack/embedder-openai`).
It reads **the same environment names a server reads** for its `ai.embedder_*` settings, and
resolves them the same way:

| Variable | Meaning |
|:--|:--|
| `OS_AI_EMBEDDER_PROVIDER` | `openai`, `azure`, `dashscope`, `zhipu`, `siliconflow`, `doubao`, `minimax`, `ollama` or `custom`. Unset or `none`: not measured. |
| `OS_AI_EMBEDDER_API_KEY` | Required, except for `ollama`. |
| `OS_AI_EMBEDDER_BASE_URL` | Required for `custom` and `azure`, and read only for those two. Every other provider uses its preset endpoint. |
| `OS_AI_EMBEDDER_MODEL` | The model id, for example `text-embedding-3-small`, `text-embedding-v3` or `bge-m3`. |
| `OS_AI_EMBEDDER_DIMENSIONS` | The vector width. Set it for a model the embedder does not know (it assumes 1536 otherwise), for example `1024` for `bge-m3`. |
| `OS_AI_EMBEDDER_BATCH_SIZE` | Inputs per request; held to the model's documented cap. |

A local model is configuration. Ollama on this machine is
`OS_AI_EMBEDDER_PROVIDER=ollama OS_AI_EMBEDDER_MODEL=bge-m3 OS_AI_EMBEDDER_DIMENSIONS=1024`.
Ollama on another host is `custom` with `OS_AI_EMBEDDER_BASE_URL=http://HOST:11434/v1`.

The key is never written to a reading. A reading names the provider, the model, the width
and, for `custom` and `azure`, the endpoint's host. Each distinct text is embedded once per
run, so a run sends one request per article and per question, batched.

## Running it

```bash
pnpm install
pnpm turbo run build --filter='@objectstack/knowledge-bench^...' --concurrency=2   # the closure, once
pnpm --filter @objectstack/knowledge-bench bench --out /tmp/knowledge-bench.json
pnpm --filter @objectstack/knowledge-bench bench --rescore /tmp/knowledge-bench.json   # offline
```

Every run writes a reading, and only a measured reading has scores:

| The run | `status` | Exit |
|:--|:--|:--|
| measured every mode | `measured` | 0 |
| no embedder configured | `not_measured` | 0 |
| an `OS_AI_EMBEDDER_*` value is invalid | `not_measured` | 2 |
| the embedder or the store failed | `not_measured` | 1 |

**"Not measured" is never 0.** A `not_measured` reading has a reason and no score.
A reading records the corpus hash. `--rescore` refuses a reading taken on a different
corpus, so readings from two corpus versions are never compared. Changing any article or
question means bumping `version` in `corpus.json`.

## Tests

`pnpm --filter @objectstack/knowledge-bench test` runs offline, with no embedder:

- `test/score.test.ts` checks the scorer on a recorded reading
  (`test/fixtures/mini-reading.json`), including the discrimination cases. A wrong ranking,
  where the expected article is at rank 4 or missing, must fail hit@3. A question missing
  from the recording is refused rather than scored as a miss.
- `test/embedder-config.test.ts` checks how the `OS_AI_EMBEDDER_*` variables are read.
- `test/run.test.ts` checks the run's plumbing with a fixed bag-of-words embedder, through
  the real service and store. Its numbers describe that fake embedder, so none is pinned
  and none is ever published.
