# @objectstack/service-segmenter

The provider for the kernel's **`segmenter`** service slot — `ISegmenterService` from
`@objectstack/spec/contracts`. It answers the keyword terms of a question for knowledge
retrieval, with a Han run cut into real words by a dictionary segmenter
([`@node-rs/jieba`](https://www.npmjs.com/package/@node-rs/jieba), HMM off) instead of the
sliding windows of three and two characters.

**Nothing calls it yet.** The knowledge adapters still cut their own terms; they read this
slot in a later release. Registering the plugin today changes no search.

## Installation

```bash
pnpm add @objectstack/service-segmenter
```

`@node-rs/jieba` is an optional dependency with prebuilt binaries (Linux glibc and musl, macOS,
Windows). Without it, or when it fails to load, the service still registers and answers by the
sliding windows of `keywordTerms` from `@objectstack/core`, with the supplied words still kept
whole. The boot log says which, and tells "not installed" apart from "failed to
load".

## Usage

```typescript
import { LiteKernel } from '@objectstack/core';
import { SEGMENTER_SERVICE, type ISegmenterService } from '@objectstack/spec/contracts';
import { SegmenterServicePlugin } from '@objectstack/service-segmenter';

const kernel = new LiteKernel();
kernel.use(new SegmenterServicePlugin());
await kernel.bootstrap();

const segmenter = kernel.getService<ISegmenterService>(SEGMENTER_SERVICE);
segmenter.keywordTerms('我在集团干了12年了，一年有几天年假？'); // ['集团', '一年', '年假', '12']
segmenter.keywordTerms('明规条款怎么查', { entries: [{ term: '明规条款', kind: 'word' }] }); // ['明规条款']
segmenter.status(); // { engine: 'dictionary', segmenter: 'jieba', purposes: ['knowledge'] }
```

## The rule (purpose `knowledge`)

1. NFKC normalisation between separators: fullwidth letters and digits fold to ASCII.
2. The supplied `word` entries are taken out of the whole question by longest match, in any script
   (明规条款, `OA审批`, `5G套餐`), and kept whole. A word that holds a separator other than a single
   space (`R&D`, 《员工手册》) is not found: the question is split at its separators first.
3. A run of Han characters: cut by one process-wide jieba instance, with the platform words in its
   dictionary. Words equal to a stop word are dropped (compared whole, so 还是 never eats 归还), and
   adjacent single characters are joined into words of two (年|假 → 年假). Without jieba, the stop
   words of two characters or more are taken out of the run and the rest is windowed.
4. A run of Thai, Lao, Khmer or Myanmar: cut by `Intl.Segmenter`.
5. Everything else — English words, figures, document numbers, codes, and runs holding kana or
   Hangul — exactly as `keywordTerms` from `@objectstack/core` cuts it.

Two layers of words, the later one winning for a term: the platform's (`PLATFORM_WORDS`,
`PLATFORM_STOP_WORDS`), then the `entries` the caller passes, read afresh on every call. An entry
with `enabled: false` withdraws a platform stop word or an earlier entry; the platform words live in
jieba's dictionary and are not withdrawn. The purpose `record_search` is reserved and refused with
`NOT_IMPLEMENTED`.

## The 检索词条 object

The plugin also registers `sys_search_term` (检索词条, declared in `@objectstack/platform-objects`) on
the manifest service: the administrator's search words, one set for the whole deployment, editable only
with `manage_platform_settings`. A record's `term`, `kind`, `purpose` and `enabled` are a
`SegmenterEntry` one to one; `knowledge_source` scopes it to one knowledge source (empty: every source).
A platform word cannot be disabled by a record (it lives in jieba's dictionary); make it a stop word
instead. **Nothing reads the records yet**, so the object has no Setup entry: the knowledge service
passes them as `entries` in a later release.

## Exports

| Export | What it is |
|:---|:---|
| `SegmenterServicePlugin` | The kernel plugin; registers the service under `segmenter`, and `sys_search_term`. |
| `SEARCH_TERM_BUNDLE_ID` | The id of the manifest bundle that registers `sys_search_term`. |
| `SegmenterService`, `createSegmenterService` | The service and its async constructor (one load of jieba). |
| `SERVED_PURPOSES` | The purposes served: `knowledge`. |
| `jiebaLoader`, `isNotInstalled`, `JIEBA_CUT_MODE` | The jieba load, its not-installed test, and the cut it runs (`cut`). |
| `PLATFORM_WORDS`, `PLATFORM_STOP_WORDS` | The platform layer of words (`PLATFORM_WORDS` is `PLATFORM_SEARCH_WORDS` of `@objectstack/platform-objects`). |

## License

Apache-2.0
