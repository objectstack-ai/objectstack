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
sliding windows of `keywordTerms` from `@objectstack/core`, with the platform words and supplied
words still kept whole. The boot log says which, and tells "not installed" apart from "failed to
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

1. NFKC normalisation: fullwidth letters and digits fold to ASCII.
2. A run of Han characters: the layered words are matched first, by longest match (a word is kept
   whole, a stop word of two or more characters is dropped); the rest is cut by jieba, stop words
   dropped, and adjacent single characters joined into words of two (年|假 → 年假).
3. A run of Thai, Lao, Khmer or Myanmar: cut by `Intl.Segmenter`.
4. Everything else — English words, figures, document numbers, codes, and runs holding kana or
   Hangul — exactly as `keywordTerms` from `@objectstack/core` cuts it.

Two layers of words, the later one winning for a term: the platform's (`PLATFORM_WORDS`,
`PLATFORM_STOP_WORDS`), then the `entries` the caller passes. An entry with `enabled: false`
withdraws a platform word or stop word. The purpose `record_search` is reserved and refused with
`NOT_IMPLEMENTED`.

## Exports

| Export | What it is |
|:---|:---|
| `SegmenterServicePlugin` | The kernel plugin; registers the service under `segmenter`. |
| `SegmenterService`, `createSegmenterService` | The service and its async constructor (one load of jieba). |
| `SERVED_PURPOSES` | The purposes served: `knowledge`. |
| `jiebaLoader`, `isNotInstalled`, `JIEBA_CUT_MODE` | The jieba load, its not-installed test, and the cut it runs (`cut`). |
| `PLATFORM_WORDS`, `PLATFORM_STOP_WORDS` | The platform layer of words. |

## License

Apache-2.0
