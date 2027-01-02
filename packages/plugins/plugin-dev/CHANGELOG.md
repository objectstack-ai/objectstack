# @objectstack/plugin-dev

## 19.2.0

### Patch Changes

- 0dba0fb: feat(service-datasource,plugin-dev,verify)!: development and verify run on SQLite only, and refuse when it cannot load
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no published skill names `databaseDriver: 'memory'`, the third engine of the SQLite fallback, or the database `DevPlugin` assembles
  
  Development used to have a third database behind the two builds of SQLite: an in-memory document store that treats filters, types and unwritten columns differently, so an app could pass there and fail on its real database. It is gone from `os dev`, from `DevPlugin` and from `@objectstack/verify`.
  
  **BREAKING**
  
  - **A development start where neither build of SQLite loads is refused.** Before, it ran on the document store with a warning. The refusal gives both load failures and the commands that repair them, `npm rebuild better-sqlite3` (`pnpm rebuild better-sqlite3`) or `npm install @objectstack/driver-sqlite-wasm`. `os db clean` and `DevPlugin` refuse the same way. A direct caller of `resolveSqliteDriver` gets it as `SqliteEngineUnavailableError`, exported by `@objectstack/service-datasource`; a boot throws the connection service's error with the same text. Native SQLite still comes first, with WASM SQLite behind it.
  - **`bootStack(config, { databaseDriver: 'memory' })` of `@objectstack/verify` is refused** with `INVALID_REQUEST` (400), and the type no longer admits it.
    - FROM `bootStack(config, { databaseDriver: 'memory' })`
    - TO `bootStack(config)`
  - **A managed datasource an app declares with `driver: 'memory'` runs on SQLite under verify**, as every other managed datasource already did. The declaration stays valid, and outside verify it still opens the in-memory driver.
  - **`NATIVE_SQLITE_MEMORY_FALLBACK_WARNING` is no longer exported** by `@objectstack/service-datasource`, and `SqliteFallbackEngine` no longer has `'memory'`. FROM a check on `resolved.engine === 'memory'` TO a catch of `SqliteEngineUnavailableError`.
  
  `DevPlugin` keeps its data in an in-memory SQLite database, empty at every start, and closes it when the stack stops. It now has a database under the `isolated` tenancy posture too, where the document store refused to be built and the stack ran without one. `@objectstack/plugin-dev` no longer installs `@objectstack/driver-memory`: an app that imports it has to declare it. The kernel service `driver.com.objectstack.driver.memory` is gone with it: the engine's default driver is the one to ask for. `DevPlugin` opens no database where the host mounts a `DefaultDatasourcePlugin`, before it, after it or in `extraPlugins`, and puts none in its place when that one cannot be opened: the boot is refused. It opens none either where a driver service is registered before it, other than an OData service or the `telemetry` store. A host whose driver is registered later turns DevPlugin's database off with `services: { driver: false }`.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key or stored value changes, and `driver: 'memory'` in a datasource stays valid; what narrows is a test-harness option, one exported constant and one union member, which the compiler reports at the caller, and a development start with no loadable SQLite, which names its own repair -->
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [41da329]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [87dad36]
- Updated dependencies [c3d6cf3]
- Updated dependencies [67a44af]
- Updated dependencies [4faf763]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [85a7bb0]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [24c595b]
- Updated dependencies [8296b7c]
- Updated dependencies [9eff509]
- Updated dependencies [4726a12]
- Updated dependencies [2a8516c]
- Updated dependencies [404eae1]
- Updated dependencies [1e512c5]
- Updated dependencies [404eae1]
- Updated dependencies [b7206da]
- Updated dependencies [05f40d8]
- Updated dependencies [11ce6fe]
- Updated dependencies [11ce6fe]
- Updated dependencies [3a9ac08]
- Updated dependencies [8c1dfcb]
- Updated dependencies [2a5112e]
- Updated dependencies [8296b7c]
- Updated dependencies [3ff5279]
- Updated dependencies [af22a25]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [1bfadf1]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [bad4860]
- Updated dependencies [ae75db0]
- Updated dependencies [6928055]
- Updated dependencies [46476b7]
- Updated dependencies [fef6f8c]
- Updated dependencies [224fb08]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [e1bcb2f]
- Updated dependencies [739f3bb]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [dac45cc]
- Updated dependencies [479b934]
- Updated dependencies [14cb1d3]
- Updated dependencies [8048c27]
- Updated dependencies [3680894]
- Updated dependencies [9d3e216]
- Updated dependencies [01c9835]
- Updated dependencies [c2488a8]
- Updated dependencies [99aab2b]
- Updated dependencies [2a37b2e]
- Updated dependencies [5b2dc44]
- Updated dependencies [e1792a8]
- Updated dependencies [1998006]
- Updated dependencies [4193be5]
- Updated dependencies [27aab87]
- Updated dependencies [cfbcd7e]
- Updated dependencies [a83771c]
- Updated dependencies [b81fad2]
- Updated dependencies [567fdbb]
- Updated dependencies [5fe871a]
- Updated dependencies [dfb8af1]
- Updated dependencies [27538f2]
- Updated dependencies [69e679e]
- Updated dependencies [f211048]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [a78107c]
- Updated dependencies [c661630]
- Updated dependencies [dbe23c6]
- Updated dependencies [c9bb544]
- Updated dependencies [8a95139]
- Updated dependencies [fa9bcef]
- Updated dependencies [05736ae]
- Updated dependencies [8b894cb]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [449258f]
- Updated dependencies [ee53bc9]
- Updated dependencies [2d9df1c]
- Updated dependencies [774578e]
- Updated dependencies [cfca57f]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [1a724e2]
- Updated dependencies [c254a68]
- Updated dependencies [941f36d]
- Updated dependencies [a77e0c7]
- Updated dependencies [65d1718]
- Updated dependencies [4d92e6c]
- Updated dependencies [5517ee6]
- Updated dependencies [4eba238]
- Updated dependencies [719a504]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [b312b75]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [645460a]
- Updated dependencies [ee3c5f9]
- Updated dependencies [e870cd7]
- Updated dependencies [5c4bd90]
- Updated dependencies [bf034e4]
- Updated dependencies [f20ca08]
- Updated dependencies [7791a05]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [cd6d813]
- Updated dependencies [ecadc4a]
- Updated dependencies [30a1b49]
- Updated dependencies [667afd3]
- Updated dependencies [f595b5b]
- Updated dependencies [fd8c895]
- Updated dependencies [50c00ff]
- Updated dependencies [3ddfef6]
- Updated dependencies [6be4052]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [b804e76]
- Updated dependencies [7548772]
- Updated dependencies [e492bc6]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [df901f7]
- Updated dependencies [60618ea]
- Updated dependencies [4d4be29]
- Updated dependencies [83fbcb3]
- Updated dependencies [73af3e4]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [e453749]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [5a2a148]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [fdbb6d1]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [5d9cac5]
- Updated dependencies [1d26d97]
- Updated dependencies [5e32d64]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [d346cb3]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [184bd8c]
- Updated dependencies [d399068]
- Updated dependencies [6f538f9]
- Updated dependencies [2c590e0]
- Updated dependencies [399297b]
- Updated dependencies [76050a4]
- Updated dependencies [7919127]
- Updated dependencies [9aff31d]
- Updated dependencies [524c8da]
- Updated dependencies [81a66a5]
- Updated dependencies [f07a26f]
- Updated dependencies [170b083]
- Updated dependencies [dd23f16]
- Updated dependencies [1825048]
- Updated dependencies [45bc6f2]
- Updated dependencies [edbb3a9]
- Updated dependencies [830d98d]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
- Updated dependencies [0bdd8e4]
  - @objectstack/spec@19.2.0
  - @objectstack/core@19.2.0
  - @objectstack/objectql@19.2.0
  - @objectstack/plugin-security@19.2.0
  - @objectstack/plugin-sharing@19.2.0
  - @objectstack/service-storage@19.2.0
  - @objectstack/types@19.2.0
  - @objectstack/runtime@19.2.0
  - @objectstack/rest@19.2.0
  - @objectstack/plugin-hono-server@19.2.0
  - @objectstack/plugin-auth@19.2.0
  - @objectstack/service-i18n@19.2.0
  - @objectstack/setup@19.2.0
  - @objectstack/account@19.2.0
  - @objectstack/workbench@19.2.0
  - @objectstack/service-realtime@19.2.0

## 19.1.0

### Patch Changes

- Updated dependencies [4c6923d]
- Updated dependencies [11a513d]
- Updated dependencies [815d00e]
- Updated dependencies [b08059b]
- Updated dependencies [3342d36]
- Updated dependencies [815d00e]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [c584bcc]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [1180845]
- Updated dependencies [764cedb]
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [31b4f79]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [5ea7e14]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [a6e397f]
- Updated dependencies [d64c775]
- Updated dependencies [1d6694e]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [f1b64bb]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [9558a2c]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [2586315]
- Updated dependencies [312b9ef]
- Updated dependencies [e0e3004]
- Updated dependencies [704cf13]
- Updated dependencies [0491682]
- Updated dependencies [37a76a9]
- Updated dependencies [3c0db9d]
- Updated dependencies [c75cc19]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [f93438b]
- Updated dependencies [f4c6c63]
- Updated dependencies [8dd4f6d]
- Updated dependencies [1bd5051]
- Updated dependencies [b781b5a]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [306f882]
- Updated dependencies [4f02fdf]
- Updated dependencies [287c473]
- Updated dependencies [09bf141]
- Updated dependencies [a937aa7]
- Updated dependencies [f5090f7]
- Updated dependencies [262f3d2]
- Updated dependencies [62c7d13]
- Updated dependencies [20a0f20]
- Updated dependencies [8aa4747]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [2080339]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [e79431a]
- Updated dependencies [0a131f8]
- Updated dependencies [3fa0a4d]
- Updated dependencies [7e91033]
- Updated dependencies [cacbc0f]
- Updated dependencies [c8142d6]
- Updated dependencies [a694652]
- Updated dependencies [35b28d6]
- Updated dependencies [942e6de]
- Updated dependencies [76ea6ac]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [83b3d03]
- Updated dependencies [871ab1c]
- Updated dependencies [ba75be8]
- Updated dependencies [bf52b7a]
- Updated dependencies [c828771]
- Updated dependencies [52311bb]
- Updated dependencies [c65793f]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [1d9ccc4]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [da28b1c]
- Updated dependencies [63c1d06]
- Updated dependencies [4871475]
- Updated dependencies [86b723c]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [61864b9]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [36d4659]
- Updated dependencies [bee9299]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [2df4098]
- Updated dependencies [1c9fff1]
- Updated dependencies [4d2b470]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [cafae93]
- Updated dependencies [b6832cf]
- Updated dependencies [23997ba]
- Updated dependencies [9510b47]
- Updated dependencies [f013498]
- Updated dependencies [b3f4664]
- Updated dependencies [80c4f2f]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [a22d4ee]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [ead82c3]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [b79fa53]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [4c861da]
- Updated dependencies [69b329a]
- Updated dependencies [6cb499d]
- Updated dependencies [990ea57]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [b6a9040]
- Updated dependencies [dcd4901]
- Updated dependencies [3918944]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
- Updated dependencies [ab638f6]
- Updated dependencies [6ac6bc0]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [a2a26ab]
- Updated dependencies [4cd75c6]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [0edc6b8]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [e9c44f7]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [3015370]
- Updated dependencies [969f716]
- Updated dependencies [a1a6ef7]
- Updated dependencies [b041ccd]
- Updated dependencies [29f54dd]
- Updated dependencies [91158f3]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [f53f5a6]
- Updated dependencies [5e7ea61]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [94650e7]
- Updated dependencies [d6991bd]
- Updated dependencies [5e170d4]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [5092b5b]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [4e194f3]
- Updated dependencies [d9fd5a4]
- Updated dependencies [6d281d5]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [f63dcab]
- Updated dependencies [09b3c34]
- Updated dependencies [509c0a0]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [c40cc3d]
- Updated dependencies [099fb6a]
- Updated dependencies [fab77af]
- Updated dependencies [b8f01e8]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [07e90f6]
- Updated dependencies [0d58aee]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [bb3f4c3]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [e269b84]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [c596704]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [2441a7a]
- Updated dependencies [774f1f8]
- Updated dependencies [aae9bdb]
- Updated dependencies [9e0685d]
- Updated dependencies [d7aa411]
- Updated dependencies [9619945]
- Updated dependencies [7501e72]
- Updated dependencies [d7b6513]
- Updated dependencies [61f5eee]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [394c4bb]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [5d5271b]
- Updated dependencies [25feadc]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [dfadfc2]
- Updated dependencies [eeccdaf]
- Updated dependencies [7097146]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [4ada480]
- Updated dependencies [d0154d5]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [15a0e9e]
- Updated dependencies [945a6b7]
- Updated dependencies [78eeb8f]
- Updated dependencies [833cac3]
- Updated dependencies [7a7d3b2]
- Updated dependencies [60f8e95]
- Updated dependencies [045a0b9]
- Updated dependencies [746a64b]
- Updated dependencies [18bd119]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [3403d33]
- Updated dependencies [660744d]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [4a9b07e]
- Updated dependencies [d802299]
- Updated dependencies [3ebd694]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [f12bc7b]
- Updated dependencies [37fee99]
- Updated dependencies [96546b0]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [d0e97dc]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [3903b28]
- Updated dependencies [290090f]
- Updated dependencies [9b3088c]
- Updated dependencies [a295b81]
- Updated dependencies [297fcee]
- Updated dependencies [d343cb9]
- Updated dependencies [1acd044]
- Updated dependencies [2eeb90a]
- Updated dependencies [3e8be7e]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [8f98dda]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [1de5d7f]
- Updated dependencies [17500a7]
- Updated dependencies [3a42e75]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [707d8ae]
- Updated dependencies [2ee1d2a]
- Updated dependencies [5771104]
- Updated dependencies [b535805]
- Updated dependencies [f2eaa80]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [4354e26]
- Updated dependencies [9ba1bc0]
- Updated dependencies [367cb60]
- Updated dependencies [3cec4b3]
- Updated dependencies [a03b7e8]
- Updated dependencies [5e53fe5]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [6a80e41]
- Updated dependencies [0dcfc43]
- Updated dependencies [d70670a]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [b595f37]
- Updated dependencies [ae2251f]
- Updated dependencies [90ab22c]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [94f9b12]
- Updated dependencies [6d3fb10]
- Updated dependencies [8627dfd]
- Updated dependencies [3a2af41]
- Updated dependencies [e7d9e67]
- Updated dependencies [45eece5]
- Updated dependencies [e32ed74]
- Updated dependencies [d866687]
- Updated dependencies [d6f762b]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [88c82ed]
- Updated dependencies [eee52ca]
- Updated dependencies [e1f47ae]
- Updated dependencies [0bddcb5]
- Updated dependencies [8036882]
- Updated dependencies [f887ed7]
- Updated dependencies [66abe4e]
- Updated dependencies [d7e803b]
- Updated dependencies [1e5f496]
- Updated dependencies [dc975f3]
- Updated dependencies [e72f157]
- Updated dependencies [77af6ee]
- Updated dependencies [0cb15ae]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [5e79c27]
- Updated dependencies [3e5f0cd]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [0d4831a]
- Updated dependencies [c99990f]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [74ee189]
- Updated dependencies [adbcc00]
- Updated dependencies [06151b1]
- Updated dependencies [f4c32f6]
- Updated dependencies [56f4e36]
- Updated dependencies [51f1c12]
- Updated dependencies [e21af03]
- Updated dependencies [180bb1f]
- Updated dependencies [64108f3]
- Updated dependencies [2521267]
- Updated dependencies [bc20a7d]
- Updated dependencies [87ca4a4]
- Updated dependencies [b31aa29]
- Updated dependencies [e0a7bf1]
- Updated dependencies [bb80438]
- Updated dependencies [b31205a]
- Updated dependencies [e73daa9]
- Updated dependencies [7e8e1cc]
- Updated dependencies [653e5be]
- Updated dependencies [84f3cac]
- Updated dependencies [1c32ef5]
- Updated dependencies [ada6154]
- Updated dependencies [69ac64e]
- Updated dependencies [6932803]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [64d8a89]
- Updated dependencies [f578e5a]
- Updated dependencies [73b94cf]
- Updated dependencies [6ebf7ec]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [feee648]
- Updated dependencies [66889f8]
- Updated dependencies [a0a5ba3]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [ee23720]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [1a44249]
- Updated dependencies [f1f1e20]
- Updated dependencies [87a283c]
- Updated dependencies [41a3b70]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [4b8ffc9]
- Updated dependencies [4b8ffc9]
- Updated dependencies [0fd3ee7]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [eab5d15]
- Updated dependencies [062f668]
- Updated dependencies [44a1375]
- Updated dependencies [614322a]
- Updated dependencies [1e6c3e8]
- Updated dependencies [5ee600a]
- Updated dependencies [e5cc244]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [c028a68]
- Updated dependencies [1488b8e]
- Updated dependencies [c986559]
- Updated dependencies [e09b596]
- Updated dependencies [e081648]
- Updated dependencies [acf5afc]
- Updated dependencies [648304f]
- Updated dependencies [1115352]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [1bfdf93]
- Updated dependencies [161af62]
- Updated dependencies [4972935]
- Updated dependencies [7388931]
- Updated dependencies [e4f4935]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [32cb240]
- Updated dependencies [5216d15]
- Updated dependencies [dcf452f]
- Updated dependencies [7c19ac3]
- Updated dependencies [dce67e5]
- Updated dependencies [b85dbe4]
- Updated dependencies [11090b8]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [182aafa]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [ef2bcaa]
- Updated dependencies [20ff6ac]
- Updated dependencies [7ecd1bd]
- Updated dependencies [e585d33]
- Updated dependencies [e30cff2]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [4f8503d]
- Updated dependencies [343f88d]
- Updated dependencies [362f7cf]
- Updated dependencies [71704b6]
- Updated dependencies [7e8d62c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [4d55b0a]
- Updated dependencies [97702d7]
- Updated dependencies [35e4404]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [6ff326c]
- Updated dependencies [9cf1164]
- Updated dependencies [baa7130]
- Updated dependencies [d59b415]
- Updated dependencies [01c0ba0]
- Updated dependencies [0855a71]
- Updated dependencies [0acf5cf]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [18f6217]
- Updated dependencies [c2b1503]
- Updated dependencies [0498a31]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [34b7990]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [5b1e697]
- Updated dependencies [be00508]
- Updated dependencies [e3af294]
- Updated dependencies [90bd287]
- Updated dependencies [4b34e1a]
- Updated dependencies [110d6b7]
- Updated dependencies [2642b60]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [f423573]
- Updated dependencies [75061c3]
- Updated dependencies [58f6fcc]
- Updated dependencies [1294586]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [6b0150c]
- Updated dependencies [5b305c1]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [f464cd4]
- Updated dependencies [12031a3]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [f6322df]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [19f2f4e]
- Updated dependencies [166fd66]
- Updated dependencies [5955173]
- Updated dependencies [273dd8e]
- Updated dependencies [08b775b]
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [2a95b86]
- Updated dependencies [cb0254f]
- Updated dependencies [cb0254f]
- Updated dependencies [7d3594d]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [36852d6]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [8929521]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [60f248b]
- Updated dependencies [6c6b627]
- Updated dependencies [51b042c]
- Updated dependencies [e7e82e5]
- Updated dependencies [649db08]
- Updated dependencies [349cb3b]
- Updated dependencies [8b9cd06]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [051b187]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [01dca60]
- Updated dependencies [822c535]
- Updated dependencies [266e3dd]
- Updated dependencies [8182e94]
- Updated dependencies [c14ca05]
- Updated dependencies [6b79e2c]
- Updated dependencies [f70d090]
- Updated dependencies [61343a3]
- Updated dependencies [f0b1db5]
- Updated dependencies [e3ee4b9]
- Updated dependencies [383c7f2]
- Updated dependencies [c8334ee]
- Updated dependencies [3dcc5fc]
- Updated dependencies [8981e05]
- Updated dependencies [b00e06f]
- Updated dependencies [502fe49]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [5c21b38]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [c6b31d0]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [bdb2613]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [cb8262b]
- Updated dependencies [64a0035]
- Updated dependencies [ad231d5]
- Updated dependencies [1106e5b]
- Updated dependencies [b6976f8]
- Updated dependencies [d5bf2dd]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [2b73990]
- Updated dependencies [fb7fd0c]
- Updated dependencies [6c463cc]
- Updated dependencies [ed5d1b5]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [27d33fd]
- Updated dependencies [f530f22]
- Updated dependencies [3a0d234]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [3185502]
- Updated dependencies [4c6936e]
- Updated dependencies [c2e58b6]
- Updated dependencies [87c4dab]
- Updated dependencies [1c690f9]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [7808e32]
- Updated dependencies [346fb90]
- Updated dependencies [1b80e58]
- Updated dependencies [a2e5265]
- Updated dependencies [fc0f669]
- Updated dependencies [e6e5da5]
- Updated dependencies [c05cd14]
- Updated dependencies [90b2f7c]
- Updated dependencies [5fb38a1]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [092ba9d]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [9e9f40b]
- Updated dependencies [e3edde2]
- Updated dependencies [e93e5da]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [1ccd5c8]
- Updated dependencies [6fc662d]
- Updated dependencies [65c6cc7]
- Updated dependencies [2051878]
- Updated dependencies [24eb2d4]
- Updated dependencies [fe94a60]
- Updated dependencies [2481f9e]
- Updated dependencies [346fb90]
- Updated dependencies [5cb4dd4]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [33c3a35]
- Updated dependencies [1cd7f21]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [adc8bc4]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [ea61347]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [0b5944f]
- Updated dependencies [5810116]
- Updated dependencies [09ad21f]
- Updated dependencies [4b5af49]
- Updated dependencies [e4e1730]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [37e9738]
- Updated dependencies [f34e5d5]
- Updated dependencies [03d28e4]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [93afcf2]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [a19eb90]
- Updated dependencies [ba52057]
- Updated dependencies [6d64f5b]
- Updated dependencies [6dc38fb]
- Updated dependencies [0ae426c]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [0ebaa5e]
- Updated dependencies [58a8b4d]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [12ae40f]
- Updated dependencies [b689ef7]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [4b5b07c]
- Updated dependencies [17b8548]
- Updated dependencies [11a7f80]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3666405]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [ae4490d]
- Updated dependencies [dcefe50]
- Updated dependencies [0acf8ae]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [53d74a3]
- Updated dependencies [eff7a8b]
- Updated dependencies [bcd97e5]
- Updated dependencies [7259f2a]
- Updated dependencies [be37e8f]
- Updated dependencies [0286028]
- Updated dependencies [af0356e]
- Updated dependencies [366593d]
- Updated dependencies [a0a380c]
- Updated dependencies [afdbeac]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [e766a5c]
- Updated dependencies [e766a5c]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [f1bef1c]
- Updated dependencies [8b5c059]
- Updated dependencies [43db914]
- Updated dependencies [f7ab04e]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [b6a8577]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [0089770]
- Updated dependencies [596e851]
- Updated dependencies [0538da3]
- Updated dependencies [8b483f5]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [f8bd78b]
- Updated dependencies [d5bed1b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [4a5e3c4]
- Updated dependencies [21c4f11]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [f413c43]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [b8ab7bb]
- Updated dependencies [8b5b150]
- Updated dependencies [0390cb7]
- Updated dependencies [7de29ed]
- Updated dependencies [b8bbaad]
- Updated dependencies [066cfec]
- Updated dependencies [6968906]
- Updated dependencies [8abaa69]
- Updated dependencies [b508016]
- Updated dependencies [68bd55e]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [2b9d152]
- Updated dependencies [26b7542]
- Updated dependencies [aad0f3b]
- Updated dependencies [40dfae6]
- Updated dependencies [2a46fdf]
- Updated dependencies [8e06ddb]
- Updated dependencies [1567efd]
- Updated dependencies [d92a334]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [358e113]
- Updated dependencies [dc8ac5f]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [36b16d0]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [69ad978]
- Updated dependencies [7e50691]
- Updated dependencies [3f4a682]
- Updated dependencies [4daaa26]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [262c31a]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [b156524]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [ac1c9a3]
- Updated dependencies [ac1c9a3]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [a00c82c]
- Updated dependencies [8a31f1f]
- Updated dependencies [66ee374]
- Updated dependencies [b213602]
- Updated dependencies [ff80c02]
- Updated dependencies [a1b6ff2]
- Updated dependencies [c840b5c]
- Updated dependencies [afc34f6]
- Updated dependencies [2585f74]
- Updated dependencies [1f194da]
- Updated dependencies [dca9a4d]
- Updated dependencies [ab7c0ab]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [a9f639c]
- Updated dependencies [16fa46b]
- Updated dependencies [0879854]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [6f6eede]
- Updated dependencies [1dfc827]
- Updated dependencies [700d6a8]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49b8efb]
- Updated dependencies [eb6a1f1]
- Updated dependencies [fa213c7]
- Updated dependencies [8b51bd5]
- Updated dependencies [4169105]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [4836c07]
- Updated dependencies [ffbecc7]
- Updated dependencies [9e451e7]
- Updated dependencies [a4144c0]
- Updated dependencies [4953aac]
- Updated dependencies [1a34dfc]
- Updated dependencies [844d9d5]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [524d99e]
- Updated dependencies [7f32622]
- Updated dependencies [db66fab]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [6e13de7]
- Updated dependencies [de8761b]
- Updated dependencies [f02985c]
- Updated dependencies [8773344]
- Updated dependencies [e4cf0a2]
- Updated dependencies [c34b261]
- Updated dependencies [407c63b]
- Updated dependencies [ffabac8]
- Updated dependencies [c7c6991]
- Updated dependencies [3f89b13]
- Updated dependencies [0429a0e]
- Updated dependencies [28fd4bc]
- Updated dependencies [22b109f]
- Updated dependencies [b30fce9]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [76eb34b]
- Updated dependencies [2d46d62]
- Updated dependencies [46a0c30]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [2cdd524]
- Updated dependencies [40cbb80]
- Updated dependencies [ab1647b]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [e5d023b]
- Updated dependencies [3bc66f3]
- Updated dependencies [0daa0da]
- Updated dependencies [8e79fa6]
- Updated dependencies [2033e81]
- Updated dependencies [36e21e0]
- Updated dependencies [3ec46a4]
- Updated dependencies [84f4919]
- Updated dependencies [dee2590]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [5fbc8b4]
- Updated dependencies [2a6a5c9]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [5b90c25]
- Updated dependencies [7bebda0]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [39f8cd5]
- Updated dependencies [bcb85af]
- Updated dependencies [02f5977]
- Updated dependencies [fcb6ed2]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [e2e9bd3]
- Updated dependencies [644ebcb]
- Updated dependencies [d1d4aea]
- Updated dependencies [04a9123]
- Updated dependencies [32cf777]
- Updated dependencies [da0cf7a]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [a9cdefb]
- Updated dependencies [490bf6f]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [1061c61]
- Updated dependencies [74ad094]
- Updated dependencies [ef2d465]
- Updated dependencies [99cfd3c]
- Updated dependencies [10503f0]
- Updated dependencies [acef5b1]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [08dd976]
- Updated dependencies [2cb6b27]
- Updated dependencies [c99b1c3]
- Updated dependencies [81e5392]
- Updated dependencies [b24f51f]
- Updated dependencies [cb45508]
- Updated dependencies [c0a96ed]
- Updated dependencies [e5cd574]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [6563856]
- Updated dependencies [3bebc0f]
- Updated dependencies [3357a24]
- Updated dependencies [8f637fe]
- Updated dependencies [a214433]
- Updated dependencies [c087a03]
- Updated dependencies [c12fbdd]
- Updated dependencies [35d0ed2]
- Updated dependencies [ed0c118]
- Updated dependencies [617d557]
- Updated dependencies [7e78a4d]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [c880dac]
- Updated dependencies [a26f3ff]
- Updated dependencies [edc21c4]
- Updated dependencies [83f3f17]
- Updated dependencies [adfbca4]
- Updated dependencies [6184b14]
- Updated dependencies [b9bcc37]
- Updated dependencies [5a53ada]
- Updated dependencies [3d8ac4f]
- Updated dependencies [bf6ae59]
- Updated dependencies [2d181e0]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [35f3285]
- Updated dependencies [0e91235]
- Updated dependencies [a0b1c04]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [8365b9f]
- Updated dependencies [46ef353]
- Updated dependencies [a9cdefb]
- Updated dependencies [7514e6b]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [90bbb78]
- Updated dependencies [b107824]
- Updated dependencies [6a318a2]
- Updated dependencies [c2d62e4]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [a9b772d]
- Updated dependencies [1c01a6f]
- Updated dependencies [d25c799]
- Updated dependencies [161d6d9]
- Updated dependencies [bf389a8]
- Updated dependencies [3ac0107]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [e24ed6a]
- Updated dependencies [d4c984e]
- Updated dependencies [27342ed]
- Updated dependencies [e46e723]
- Updated dependencies [40bbd9b]
- Updated dependencies [b26f06f]
- Updated dependencies [f981e0e]
- Updated dependencies [0b0e31f]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [c3ba1be]
- Updated dependencies [b3ed5a8]
- Updated dependencies [a325173]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [2c126c1]
- Updated dependencies [ebb175a]
- Updated dependencies [82d20a8]
- Updated dependencies [c8e7724]
- Updated dependencies [12a5f19]
- Updated dependencies [adcf39b]
- Updated dependencies [f740ce0]
- Updated dependencies [89315ce]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [a8c5383]
- Updated dependencies [c2d62e4]
- Updated dependencies [acf6297]
- Updated dependencies [ce32b01]
- Updated dependencies [d1d4aea]
- Updated dependencies [d7a984c]
- Updated dependencies [99913b2]
- Updated dependencies [c868d22]
- Updated dependencies [c9f9536]
- Updated dependencies [ccea750]
- Updated dependencies [72c9d11]
- Updated dependencies [c8f29ed]
- Updated dependencies [202afe1]
- Updated dependencies [a85c9ff]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [4a3693b]
- Updated dependencies [43e8d62]
- Updated dependencies [2ea54c2]
- Updated dependencies [cebcf21]
- Updated dependencies [7ec651c]
- Updated dependencies [160f4db]
- Updated dependencies [68d2158]
- Updated dependencies [38391a9]
- Updated dependencies [c46cae2]
- Updated dependencies [ca6b61b]
- Updated dependencies [03fdce3]
- Updated dependencies [9e5e5c4]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [1111cec]
- Updated dependencies [53a5e3e]
- Updated dependencies [6e512c9]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [4d4fe1c]
- Updated dependencies [9f96835]
- Updated dependencies [8069d8b]
- Updated dependencies [6f97086]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [fee01fb]
- Updated dependencies [c06d999]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [b7a139a]
- Updated dependencies [e57965c]
- Updated dependencies [1ce16e4]
- Updated dependencies [9ee5116]
- Updated dependencies [ba0d567]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [1cc1eb5]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [b4eb83a]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [b1f211c]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [012a02a]
- Updated dependencies [155b1b0]
- Updated dependencies [67d0139]
- Updated dependencies [f5917e5]
- Updated dependencies [b0396a2]
- Updated dependencies [b0396a2]
- Updated dependencies [a0b32aa]
- Updated dependencies [adbb1ab]
- Updated dependencies [ffd01e2]
- Updated dependencies [c2eaa7f]
- Updated dependencies [23e517e]
- Updated dependencies [101f479]
- Updated dependencies [a9b772d]
- Updated dependencies [a2ed15e]
- Updated dependencies [23207d2]
- Updated dependencies [0dbedad]
- Updated dependencies [4a10dd7]
- Updated dependencies [ddae5fa]
- Updated dependencies [5c80183]
- Updated dependencies [cec24da]
- Updated dependencies [586a697]
- Updated dependencies [b1556ca]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [d29f99d]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [2a09e09]
- Updated dependencies [2a60d89]
- Updated dependencies [11e584a]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [808781b]
- Updated dependencies [b046d89]
- Updated dependencies [cbf4e83]
- Updated dependencies [557de0e]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [2231b10]
- Updated dependencies [63e4a8c]
- Updated dependencies [e506e3a]
- Updated dependencies [ce00944]
- Updated dependencies [f6708fb]
- Updated dependencies [5758d88]
- Updated dependencies [8b4251f]
- Updated dependencies [f5218bb]
- Updated dependencies [4edaa5a]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
- Updated dependencies [112a0d3]
  - @objectstack/spec@19.1.0
  - @objectstack/objectql@19.1.0
  - @objectstack/core@19.1.0
  - @objectstack/runtime@19.1.0
  - @objectstack/plugin-auth@19.1.0
  - @objectstack/rest@19.1.0
  - @objectstack/plugin-security@19.1.0
  - @objectstack/plugin-sharing@19.1.0
  - @objectstack/setup@19.1.0
  - @objectstack/service-storage@19.1.0
  - @objectstack/plugin-hono-server@19.1.0
  - @objectstack/driver-memory@19.1.0
  - @objectstack/service-i18n@19.1.0
  - @objectstack/types@19.1.0
  - @objectstack/service-realtime@19.1.0
  - @objectstack/account@19.1.0
  - @objectstack/workbench@19.1.0

## 19.0.0

### Minor Changes

- c99c8a5: fix(automation)!: a flow already published or stored that carries a durable-pause shape loads with a warning instead of being refused; new saves still refuse it (#39282)
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  Skills-docs: none — `skills/` describes the two durable-pause rules as authoring refusals, which they still are on every save and publish; what changes is only how an already-published or stored body is read on load
  
  The two rules that refuse a durable pause where the run cannot continue as written — `flow-sequential-branch-durable-pause-refused` (#38875) and `flow-concurrent-branch-durable-pause-refused` (#38838) — now judge a body differently by where it comes from:
  
  - **A save or a publish** (create, re-save, Studio draft, MCP `save_metadata_draft`, `registerFlow` from a write door, `os validate`, `defineFlow`) still refuses it, `422 INVALID_METADATA`, anchored at the edge, exactly as before.
  - **A load** of a body already published or stored — an installed package's artifact (through the objectql plugin, or the metadata plugin's artifact source that `createStandaloneStack`, `os serve` and the verify harness boot through, whether the flow sits in a package, in a single-package artifact's top-level `flows`, or inside the environment-artifact envelope), a marketplace install of a published version, a stored `sys_metadata` row the engine arms at boot or on sync — loads it. The flow is armed and runs, and the load logs a finding (`[artifact_at_rest_finding]` on the artifact read, `[flow_at_rest_finding]` on arming) naming the rule, the node and the edge. The engine's registration status serves the same finding as `atRestFindings` on the `registered` state. The run-time guard still fails a run that would really drop a branch; a run whose conditions are complementary parks and resumes as written. The concurrent guard's watch lives in process memory, which the warning says.
  - **`os migrate meta --stored`** previews such a stored row as pending, with its other conversions, and lists the rule as a TODO naming the node and the edge (it previously reported the row failed and skipped its other conversions). `--apply` still goes through the save door, so that row's rewrite is refused until it is rewritten by hand.
  - **Copying a package (`duplicatePackage`) and an `unmanaged` import** write through the save door and stay strict: a package carrying the shape (HotCRM 7.0.1 among them) cannot be duplicated or imported unmanaged until the flow is rewritten. Installing it, from the marketplace too, and booting it are loads and are unaffected.
  
  Before this change one such flow (HotCRM 7.0.1's `quote_generation`) made the whole artifact fail its all-or-nothing read, so a framework pin move dropped every package of the installed app.
  
  New in `@objectstack/spec/automation`: `parseAtRest`, `parseWithPosture`, `ParsePosture`, `AtRestFinding`, `describeAtRestFinding`, `AT_REST_TOLERATED_RULES` and the two rule-id constants. `FlowRegistration`'s `registered` arm gains the optional `atRestFindings`.
  
  **BREAKING** for TypeScript callers of `@objectstack/core`'s `resolveArtifactPackageEntries` and `resolveArtifactPackageOrder`: the read posture is now a required second argument. FROM `resolveArtifactPackageEntries(artifact)` TO `resolveArtifactPackageEntries(artifact, { posture: 'at-rest' })` on a load path (an artifact already built and published) or `{ posture: 'strict' }` on a build, publish or CLI check, which behaves as before. A returned entry carries `findings` only when the at-rest read loaded past a tolerated rule. `AutomationEngine.registerFlow` and `canonicalizeStoredFlow` take an optional `{ posture }` that defaults to strict, so existing callers are unchanged. No metadata changes and no stored metadata is refused.
  
  <!-- adr-0087: not-required (no-migration-prescription) no key, value or metadata type is removed or renamed: an exported function gains a required argument, and a stored body is accepted on load where it was refused, which no metadata rewrite migrates -->
- ac67006: feat(workbench): the built-in Workbench app (工作台), served by `os dev` and `os serve`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Who sees it: every signed-in person, in every environment the stock boot serves, and the administrator who tailors it.
  
  - **A new built-in app, Workbench (工作台).** The new package `@objectstack/workbench` (`com.objectstack.workbench`) registers it beside Setup and Account in both stock boot loops, so `os dev`, `os serve` and the examples carry it. Its menu, in order: Home (首页, the `workbench:home` console component), Approvals (审批, the approvals inbox, shown where the approvals service runs), Tasks (任务, `sys_task` opening on Assigned to Me) and Notes (备忘, `sys_note` opening on My Notes). Labelled in every platform locale.
  - **Visible to everyone, hideable.** It declares no `requiredPermissions`, so every signed-in person is offered it. A permission set's `tabPermissions: { workbench: 'hidden' }` hides it like any app, for some people or for everyone; a customer who does not want it hides it for everyone.
  - **An ordinary platform app, not a kernel package.** Its package is project-scoped and the app carries no protection lock, so an administrator customizes it through its `.custom` pair (`POST /packages/com.objectstack.workbench/ensure-customization`), and every person is served the customized app.
  - **It claims the namespace `workbench` and the app name `workbench`.** A customer package whose namespace is `workbench`, or a customer app named `workbench`, now collides with the built-in one: the package is refused at install or boot as a namespace conflict, a bare `workbench` read becomes ambiguous, and `/me/apps` merges the two apps by name. To fix it, rename your package's namespace or your app (for example `acme_workbench`) and update the references to it (navigation, permission-set `tabPermissions`, translation keys `apps.workbench.*`).
  - **`PLATFORM_PROVIDED_APP_NAMES`** (`@objectstack/spec/system`) now lists `workbench`: a stack's translation bundle may carry `apps.workbench.*` keys, and `os validate` resolves them against the served platform app instead of refusing them as orphans.

### Patch Changes

- c71328e: fix(plugin-security)!: a kernel that composes SecurityPlugin boots only with an enforcing record-sharing service
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-interface-only packages/plugins/plugin-security/src/sharing-floor.ts#SecurityWithoutSharingError) No authorable key, accepted value or metadata type changes, and every metadata document that parsed before parses the same. What narrows is which plugin compositions boot: no stored row or authored value has to be rewritten. -->
  
  **BREAKING — upgrade note.** A kernel that composes `SecurityPlugin` must also mount `SharingServicePlugin` (`@objectstack/plugin-sharing`); it now refuses to boot otherwise. `SecurityPlugin` decides which objects and operations a principal may use, and the sharing service decides which rows, so the two are mounted together on every kernel, whatever objects it registers.
  
  - `bootstrap()` is refused with `SecurityWithoutSharingError` (exported by `@objectstack/plugin-security`), whose message names the fix. The check runs per kernel at `kernel:bootstrapped`, before any socket opens.
  - Only a sharing service whose enforcement middleware is installed counts. There is no switch that turns the check off, and `SecurityPlugin` does not mount the sharing service itself: the packages stay independent.
  
  Who moves, and the fix:
  
  - `os serve` with the default preset: nothing. `sharing` is on the always-on slate.
  - `os serve --preset minimal` with `auth`: list `sharing` in `requires` (`requires: ['auth', 'sharing']`).
  - A hand-composed kernel: mount `SharingServicePlugin` from `@objectstack/plugin-sharing` on every kernel that composes `SecurityPlugin`, beside it. On a host that runs one kernel per environment, that is every environment kernel, and the host's own kernel when it composes `SecurityPlugin`.
  
  What a kernel that mounts the sharing service for the first time now does, for API clients and tests alike:
  
  - Rows are scoped by each object's sharing model: a private object's rows are read by their owner and by the principals they are shared with, and an external member of an organization reads only the rows it owns on an org-readable object.
  - A by-id write to a row the caller cannot read answers `RECORD_NOT_FOUND` (404), as on every kernel that mounts the sharing service. It is still a refusal.
  - The sharing service registers its own objects, so the first boot creates their tables.
  
  `DevPlugin` (`@objectstack/plugin-dev`) composes `SharingServicePlugin` beside `SecurityPlugin`, so a dev stack boots as before and record sharing is enforced in it. The identity-objects kit example in `@objectstack/plugin-auth` mounts it beside `SecurityPlugin`, and the `objectstack-platform` skill states the rule.
- a4ee212: fix(cli,plugin-dev)!: a stack that mounts AuthPlugin refuses to boot when its security plugin fails to load
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no key of any schema is added, removed or re-shaped and no stored row is converted: what moves is whether a boot proceeds when the security plugin composed with auth fails to load, and the fix (correct the configuration or the install the error names) is made by hand, not by a mechanical conversion -->
  
  **BREAKING** for a stack that boots with auth on while `@objectstack/plugin-security` fails to import, construct or register. No switch restores the old behaviour.
  
  - **The rule.** On the `auth` tier, `os serve` composes `SecurityPlugin` with `AuthPlugin`. Once `AuthPlugin` has mounted, the security plugin is required: a failure to import it, construct it or register it with the kernel refuses the boot — non-zero exit, before any plugin starts or the database is opened — with an error naming `SecurityPlugin` and the plugin's own message. This holds in every posture, `--dev` included. `DevPlugin` applies the same rule: with its auth plugin mounted, a security plugin that cannot be imported, constructed or initialized makes `init()` throw, and one that fails to start makes `start()` throw before the HTTP server starts, each with the plugin's own message.
  - **Unchanged.** A boot that composes no security plugin is not affected: no `auth` tier (`--preset minimal`), the CLI composes no security plugin, the cloud host kernel, or — under `DevPlugin` — a stack with auth not mounted or `services.security` set to `false`.
  - **Who moves, and the fix.** A stack that used to boot with this failure now stops and names it. Correct what the error names: a configuration the plugin refuses (for example an `isDefault` permission set whose name is reserved for an AI assistant's permission ceiling) is corrected in the stack config; a missing or broken install is repaired by reinstalling the deployment's dependencies.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c2436f0]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [8c629b2]
- Updated dependencies [b02484e]
- Updated dependencies [f8da76b]
- Updated dependencies [7a3f86c]
- Updated dependencies [9abc732]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [4c2d8d7]
- Updated dependencies [cc03bdc]
- Updated dependencies [f38a3ca]
- Updated dependencies [f38a3ca]
- Updated dependencies [ef39b2c]
- Updated dependencies [7878cf0]
- Updated dependencies [93fa4f9]
- Updated dependencies [a998964]
- Updated dependencies [1d19acf]
- Updated dependencies [1cbcf46]
- Updated dependencies [f3028c5]
- Updated dependencies [1c05546]
- Updated dependencies [9fea316]
- Updated dependencies [cceb5c6]
- Updated dependencies [d558de0]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [5f18b9b]
- Updated dependencies [e6e5224]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [94a2d8b]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [d053c7d]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [4db08d5]
- Updated dependencies [c9b3f7a]
- Updated dependencies [8e46424]
- Updated dependencies [d5ece3e]
- Updated dependencies [2d33205]
- Updated dependencies [78f3ab2]
- Updated dependencies [3c038eb]
- Updated dependencies [f5cfdd2]
- Updated dependencies [f4dbcc2]
- Updated dependencies [1950f07]
- Updated dependencies [d17adf5]
- Updated dependencies [9c29d73]
- Updated dependencies [f848e37]
- Updated dependencies [bf69cb4]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [96faf44]
- Updated dependencies [2df9691]
- Updated dependencies [961f474]
- Updated dependencies [a6cf988]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [4b1eb0e]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [9e65474]
- Updated dependencies [8596c80]
- Updated dependencies [cf4d9b2]
- Updated dependencies [ec227fc]
- Updated dependencies [8856afc]
- Updated dependencies [c480f33]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [65b67be]
- Updated dependencies [1caee8c]
- Updated dependencies [dbb2f68]
- Updated dependencies [cdb327f]
- Updated dependencies [5cd2b54]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [43639a6]
- Updated dependencies [d99b746]
- Updated dependencies [467b13b]
- Updated dependencies [338ef35]
- Updated dependencies [b863d2b]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [c321914]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [37f7814]
- Updated dependencies [8384d18]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [6d0089c]
- Updated dependencies [99ece3c]
- Updated dependencies [3cfa5bc]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [f4de1de]
- Updated dependencies [4890cd0]
- Updated dependencies [c9aad65]
- Updated dependencies [53c9575]
- Updated dependencies [7eaa3f5]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [c59ee99]
- Updated dependencies [f44758b]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [fcbebf2]
- Updated dependencies [74a15cb]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [ea58563]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [7c122ff]
- Updated dependencies [50d6da8]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [de25d58]
- Updated dependencies [7dd1a2f]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [c9b0a23]
- Updated dependencies [a8126d2]
- Updated dependencies [c4d6acc]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [ed33f8a]
- Updated dependencies [1c4db09]
- Updated dependencies [17ed9e7]
- Updated dependencies [5dbcc02]
- Updated dependencies [cf7e443]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [a7292a5]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [4dbee9f]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [0e91213]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [8c5a81e]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [b7fe94a]
- Updated dependencies [011635f]
- Updated dependencies [0b2118f]
- Updated dependencies [81eae2b]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [0d4f190]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [abf1eeb]
- Updated dependencies [ec545de]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [543585d]
- Updated dependencies [70194ff]
- Updated dependencies [7be1eed]
- Updated dependencies [0002eaf]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [d24a502]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [ddceb22]
- Updated dependencies [595844b]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [76bff41]
- Updated dependencies [6bc775f]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [ac43336]
- Updated dependencies [a3ee862]
- Updated dependencies [7501d0c]
- Updated dependencies [756df0a]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [45ef94e]
- Updated dependencies [3f568c1]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [e17c2ae]
- Updated dependencies [37c9ccb]
- Updated dependencies [24ff03c]
- Updated dependencies [24ff03c]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [e343ab7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b4c99b8]
- Updated dependencies [8ddadc1]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [00aa574]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [6cfb782]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [1cda7ea]
- Updated dependencies [9c57bd2]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [01967c3]
- Updated dependencies [5078f2f]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [227e952]
- Updated dependencies [422df61]
- Updated dependencies [30778f3]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [0439a04]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [3d4f423]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [9981f27]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [da50177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [f131c83]
- Updated dependencies [c94191d]
- Updated dependencies [ebac615]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [0a71cde]
- Updated dependencies [66452df]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [191235b]
- Updated dependencies [9a65a48]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [be61425]
- Updated dependencies [33a0d4f]
- Updated dependencies [33a0d4f]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [50b4bf8]
- Updated dependencies [6b7b305]
- Updated dependencies [91875c7]
- Updated dependencies [520cf3f]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [92b4167]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [3e87d7b]
- Updated dependencies [8071f35]
- Updated dependencies [e2a0e90]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [5e1d58a]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [e69fa46]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [98099ea]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [cd10d6a]
- Updated dependencies [da08375]
- Updated dependencies [32dc5d8]
- Updated dependencies [b316afa]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [809c270]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [ecd10e9]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [93fa911]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [e81a44f]
- Updated dependencies [d085e6c]
- Updated dependencies [887f4de]
- Updated dependencies [bd46e3d]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [783a569]
- Updated dependencies [ba2d960]
- Updated dependencies [923c406]
- Updated dependencies [49b2dd8]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [a2205a8]
- Updated dependencies [6c5a317]
- Updated dependencies [b29b77a]
- Updated dependencies [f5f77c8]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [0771cdd]
- Updated dependencies [f7252bc]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [d89d3e2]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [1dccbb1]
- Updated dependencies [acc6ca8]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [b993a58]
- Updated dependencies [e542b7b]
- Updated dependencies [a5e71ae]
- Updated dependencies [170f9f8]
- Updated dependencies [0d68ce2]
- Updated dependencies [ca26605]
- Updated dependencies [2d6102c]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [643519b]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [670bc89]
- Updated dependencies [fc198b2]
- Updated dependencies [0fc9eab]
- Updated dependencies [44d0f88]
- Updated dependencies [d38006b]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [0fff9ae]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [270d160]
- Updated dependencies [3c3a154]
- Updated dependencies [fb32a1c]
- Updated dependencies [4a3b532]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [7814822]
- Updated dependencies [1a3eb7f]
- Updated dependencies [05c3f32]
- Updated dependencies [f28c39f]
- Updated dependencies [7341b89]
- Updated dependencies [1fe9c62]
- Updated dependencies [8d4395b]
- Updated dependencies [f927afa]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [eb8895f]
- Updated dependencies [9a13387]
- Updated dependencies [1e87dc1]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [360820b]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [6810b2c]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [2417d66]
- Updated dependencies [ad4984f]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [91f131b]
- Updated dependencies [bb2c500]
- Updated dependencies [dfd06d8]
- Updated dependencies [4251444]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [b5911b2]
- Updated dependencies [a53022e]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [8feef82]
- Updated dependencies [e6f8428]
- Updated dependencies [c0c6154]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [fb9b1a5]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [4b7826d]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [89b6da3]
- Updated dependencies [0b5a370]
- Updated dependencies [011532e]
- Updated dependencies [259cc46]
- Updated dependencies [a9fd276]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [259cc46]
- Updated dependencies [9ebdf16]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [6b551a0]
- Updated dependencies [3adf532]
- Updated dependencies [3b9c6ed]
- Updated dependencies [3c2f3ba]
- Updated dependencies [d99b3da]
- Updated dependencies [8fdb82a]
- Updated dependencies [8fdb82a]
- Updated dependencies [538565c]
- Updated dependencies [7642f26]
- Updated dependencies [d412014]
- Updated dependencies [bb1eb21]
- Updated dependencies [2475dac]
- Updated dependencies [791e151]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [389b4f9]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [7017e4e]
- Updated dependencies [28d9947]
- Updated dependencies [c24c527]
- Updated dependencies [8e8b136]
- Updated dependencies [1d3472c]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [ad77eb1]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [2f640d9]
- Updated dependencies [b3d1e75]
- Updated dependencies [e8b5040]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [8f24289]
- Updated dependencies [478d982]
- Updated dependencies [91734b2]
- Updated dependencies [04bd17a]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [24187c9]
- Updated dependencies [1602a49]
- Updated dependencies [e090bdd]
- Updated dependencies [c0847eb]
- Updated dependencies [cf323ff]
- Updated dependencies [c20f591]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [6ccfb45]
- Updated dependencies [b82e007]
- Updated dependencies [5a6c3bf]
- Updated dependencies [3fd287b]
- Updated dependencies [04a5aaf]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [35d5985]
- Updated dependencies [8824573]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [58c5982]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [77cffda]
- Updated dependencies [1fa1195]
- Updated dependencies [24810d7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [c448c61]
- Updated dependencies [a071255]
- Updated dependencies [9fd31c7]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5ca4e9e]
- Updated dependencies [2d8b7fa]
- Updated dependencies [72e54d5]
- Updated dependencies [f8dcd3e]
- Updated dependencies [5d8d69d]
- Updated dependencies [66c854d]
- Updated dependencies [92ab056]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [c8bb9a5]
- Updated dependencies [793e077]
- Updated dependencies [b3247dd]
- Updated dependencies [f72f335]
- Updated dependencies [98a4b0c]
- Updated dependencies [425f170]
- Updated dependencies [ef68c6e]
- Updated dependencies [372ce7c]
- Updated dependencies [c059e60]
- Updated dependencies [92b9906]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [9d58002]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [6588aec]
- Updated dependencies [0c190a8]
- Updated dependencies [babd660]
- Updated dependencies [df8a1b8]
- Updated dependencies [75925e1]
- Updated dependencies [dbf103d]
- Updated dependencies [ed32a0a]
- Updated dependencies [7d50dc8]
- Updated dependencies [777da7f]
- Updated dependencies [bb365d2]
- Updated dependencies [560b558]
- Updated dependencies [d59d875]
- Updated dependencies [852270a]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [bc2aaf1]
- Updated dependencies [4e55e4e]
- Updated dependencies [64b278e]
- Updated dependencies [4101f1f]
- Updated dependencies [53a5506]
- Updated dependencies [695b9db]
- Updated dependencies [c71328e]
- Updated dependencies [d2bc1ff]
- Updated dependencies [56bed06]
- Updated dependencies [c6ce49b]
- Updated dependencies [6b61265]
- Updated dependencies [6927c3f]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [ecd4b2b]
- Updated dependencies [1e692d1]
- Updated dependencies [d5be690]
- Updated dependencies [6f32107]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
- Updated dependencies [9e8a3b9]
  - @objectstack/spec@19.0.0
  - @objectstack/objectql@19.0.0
  - @objectstack/runtime@19.0.0
  - @objectstack/plugin-hono-server@19.0.0
  - @objectstack/plugin-auth@19.0.0
  - @objectstack/plugin-security@19.0.0
  - @objectstack/types@19.0.0
  - @objectstack/plugin-sharing@19.0.0
  - @objectstack/service-storage@19.0.0
  - @objectstack/rest@19.0.0
  - @objectstack/core@19.0.0
  - @objectstack/setup@19.0.0
  - @objectstack/service-realtime@19.0.0
  - @objectstack/service-i18n@19.0.0
  - @objectstack/workbench@19.0.0
  - @objectstack/account@19.0.0
  - @objectstack/driver-memory@19.0.0

## 18.6.0

### Patch Changes

- Updated dependencies [e53e02e]
- Updated dependencies [35c9a30]
- Updated dependencies [661ede2]
- Updated dependencies [1f923d7]
- Updated dependencies [4f20614]
- Updated dependencies [a00b422]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [afba96e]
- Updated dependencies [c493adb]
- Updated dependencies [84e6bbb]
- Updated dependencies [fb79d47]
- Updated dependencies [99a6ec0]
- Updated dependencies [69783b7]
- Updated dependencies [329f2f7]
- Updated dependencies [5af956f]
- Updated dependencies [bb17350]
- Updated dependencies [3372da0]
- Updated dependencies [66f6638]
- Updated dependencies [a061708]
- Updated dependencies [b109659]
- Updated dependencies [c59198f]
- Updated dependencies [fb3d1ff]
- Updated dependencies [9a7f8c1]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [8f052e9]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [54f8e16]
- Updated dependencies [60fca0f]
- Updated dependencies [bb3c163]
- Updated dependencies [3c2fb32]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [4176c95]
- Updated dependencies [d6b1c2e]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [568d416]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [6091b64]
- Updated dependencies [6844e6b]
- Updated dependencies [61ded62]
- Updated dependencies [d3bea96]
- Updated dependencies [18194fb]
- Updated dependencies [75ab117]
- Updated dependencies [6080387]
- Updated dependencies [8fd5004]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [6cc3f97]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [d5e6b20]
- Updated dependencies [803f909]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [162fe54]
- Updated dependencies [c9ef653]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [4c0cf65]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [1ccb445]
- Updated dependencies [8c6ddc5]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [80cdbd4]
- Updated dependencies [89d5a41]
- Updated dependencies [842637a]
- Updated dependencies [c4c0794]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [22bf910]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [c77f8ca]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [1a30a17]
- Updated dependencies [a8e09bb]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [d0348cf]
- Updated dependencies [b91cefa]
- Updated dependencies [4fb8790]
- Updated dependencies [36af6b0]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [62d9d0d]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [583bbf3]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [cc5472e]
- Updated dependencies [a825152]
- Updated dependencies [9cf74ae]
- Updated dependencies [4771d66]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [46991d0]
- Updated dependencies [743308b]
- Updated dependencies [bb169c3]
- Updated dependencies [0465f4a]
- Updated dependencies [2487242]
- Updated dependencies [c0665c0]
- Updated dependencies [3a78b89]
- Updated dependencies [92a5cac]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [0ad377c]
- Updated dependencies [348fbc0]
- Updated dependencies [ea1edf9]
- Updated dependencies [0ff3b14]
- Updated dependencies [e2a4c66]
- Updated dependencies [f84dc19]
- Updated dependencies [6dd5716]
- Updated dependencies [c37e47a]
- Updated dependencies [3f5ffe7]
- Updated dependencies [8319820]
- Updated dependencies [a6c2b83]
- Updated dependencies [8b7c5d5]
- Updated dependencies [6880b04]
- Updated dependencies [d18d54b]
- Updated dependencies [1354d2a]
- Updated dependencies [0593356]
- Updated dependencies [e735892]
- Updated dependencies [a2bb7d5]
- Updated dependencies [6aeb665]
- Updated dependencies [6eceb46]
- Updated dependencies [6feea4e]
- Updated dependencies [a8261ce]
- Updated dependencies [c1ec627]
  - @objectstack/spec@18.6.0
  - @objectstack/plugin-auth@18.6.0
  - @objectstack/objectql@18.6.0
  - @objectstack/rest@18.6.0
  - @objectstack/runtime@18.6.0
  - @objectstack/plugin-security@18.6.0
  - @objectstack/core@18.6.0
  - @objectstack/service-i18n@18.6.0
  - @objectstack/service-storage@18.6.0
  - @objectstack/driver-memory@18.6.0
  - @objectstack/plugin-hono-server@18.6.0
  - @objectstack/types@18.6.0
  - @objectstack/account@18.6.0
  - @objectstack/setup@18.6.0
  - @objectstack/service-realtime@18.6.0

## 18.5.0

### Patch Changes

- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [2399e39]
- Updated dependencies [f4cafd5]
- Updated dependencies [4aceae5]
- Updated dependencies [c747cf0]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [68cb68e]
- Updated dependencies [7c36f52]
- Updated dependencies [1cf2a5a]
- Updated dependencies [3c44a97]
- Updated dependencies [66919b6]
- Updated dependencies [605d712]
- Updated dependencies [05b56ef]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [28a2f0f]
- Updated dependencies [89d7bef]
- Updated dependencies [89d7bef]
- Updated dependencies [895ace4]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [d635599]
- Updated dependencies [a1e0402]
- Updated dependencies [548f8ff]
- Updated dependencies [6718884]
- Updated dependencies [d3ceb1d]
- Updated dependencies [16e3486]
- Updated dependencies [16e3486]
- Updated dependencies [de31809]
- Updated dependencies [834d5f5]
- Updated dependencies [5e250a6]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [5430b4a]
- Updated dependencies [932eab5]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [a1604ce]
- Updated dependencies [b22be27]
- Updated dependencies [6c5d31f]
- Updated dependencies [c05c0c7]
- Updated dependencies [b462444]
- Updated dependencies [5ea8ce5]
- Updated dependencies [e0ce1b5]
- Updated dependencies [4ace1fa]
- Updated dependencies [534e115]
- Updated dependencies [61ed314]
- Updated dependencies [3c42e63]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [9317833]
- Updated dependencies [5e29b7e]
- Updated dependencies [b4c8461]
- Updated dependencies [0c2aeb9]
- Updated dependencies [ba35dfd]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [fd7b378]
- Updated dependencies [a752057]
- Updated dependencies [7adb1b5]
- Updated dependencies [86c18df]
- Updated dependencies [1bed853]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [d4cfbfb]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [a3a3cea]
- Updated dependencies [728be58]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [28c9b42]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [6e1ab9b]
- Updated dependencies [cbb876c]
- Updated dependencies [4dbcbdd]
- Updated dependencies [633d8c4]
- Updated dependencies [7e2eadd]
- Updated dependencies [d4fbb4d]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [0be91f0]
- Updated dependencies [218b012]
- Updated dependencies [a2be78d]
- Updated dependencies [4a0c480]
- Updated dependencies [df9fe94]
- Updated dependencies [467ec26]
- Updated dependencies [8f9eb3d]
- Updated dependencies [6ff3eee]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [e3f0cfd]
- Updated dependencies [03dc626]
- Updated dependencies [babd5d4]
- Updated dependencies [8b53cc8]
- Updated dependencies [67725f1]
- Updated dependencies [a27d88d]
- Updated dependencies [d01f514]
- Updated dependencies [06b5669]
- Updated dependencies [b392ff7]
- Updated dependencies [6107290]
- Updated dependencies [489ef5f]
- Updated dependencies [480246b]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [b070e1c]
- Updated dependencies [c43bffd]
- Updated dependencies [ea67b26]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [1c25b50]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [1c32f6d]
- Updated dependencies [b8f6237]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [1e358cc]
- Updated dependencies [3eac63a]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
- Updated dependencies [e540baf]
- Updated dependencies [de5eb08]
- Updated dependencies [0a6f193]
  - @objectstack/spec@18.5.0
  - @objectstack/objectql@18.5.0
  - @objectstack/core@18.5.0
  - @objectstack/runtime@18.5.0
  - @objectstack/rest@18.5.0
  - @objectstack/plugin-auth@18.5.0
  - @objectstack/plugin-hono-server@18.5.0
  - @objectstack/plugin-security@18.5.0
  - @objectstack/service-storage@18.5.0
  - @objectstack/types@18.5.0
  - @objectstack/account@18.5.0
  - @objectstack/setup@18.5.0
  - @objectstack/driver-memory@18.5.0
  - @objectstack/service-i18n@18.5.0
  - @objectstack/service-realtime@18.5.0

## 18.4.0

### Patch Changes

- Updated dependencies [31fe289]
- Updated dependencies [7d0b47c]
- Updated dependencies [9728ab1]
- Updated dependencies [f6a429b]
- Updated dependencies [eb96480]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [de24d17]
- Updated dependencies [b90a6f7]
- Updated dependencies [486b0a9]
- Updated dependencies [9ed2ee1]
- Updated dependencies [769adff]
- Updated dependencies [e8dc483]
- Updated dependencies [82142ed]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [3b8c724]
- Updated dependencies [75bbebb]
- Updated dependencies [c23501b]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [5f47410]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [314ad95]
- Updated dependencies [b5eb61d]
- Updated dependencies [771b2db]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [665db00]
- Updated dependencies [e3b56b2]
- Updated dependencies [18112bf]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [cd5f554]
- Updated dependencies [f19fbb8]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [63b86b3]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [13aa6a3]
- Updated dependencies [391d748]
- Updated dependencies [af3451b]
- Updated dependencies [ddcdc80]
- Updated dependencies [000e773]
- Updated dependencies [7fc401f]
- Updated dependencies [4013e30]
- Updated dependencies [3a27208]
- Updated dependencies [343ddb2]
- Updated dependencies [0c666c3]
- Updated dependencies [f672e0d]
- Updated dependencies [38717d3]
- Updated dependencies [bfbdeec]
- Updated dependencies [4adc890]
- Updated dependencies [fdad178]
- Updated dependencies [bcdf8d3]
- Updated dependencies [ac890f5]
- Updated dependencies [59bcd22]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [a545a04]
- Updated dependencies [8fed00f]
- Updated dependencies [8fed00f]
- Updated dependencies [25fea77]
- Updated dependencies [2fbddd4]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [1a3ea0c]
- Updated dependencies [bb86ff9]
- Updated dependencies [8f05e61]
- Updated dependencies [9afcd6a]
- Updated dependencies [870ebce]
- Updated dependencies [d1d90b7]
- Updated dependencies [2046d21]
- Updated dependencies [243eba1]
- Updated dependencies [fd749a4]
- Updated dependencies [a26abbc]
- Updated dependencies [8eca18f]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [47226e6]
- Updated dependencies [a545a04]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [8589756]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [a93ef3e]
- Updated dependencies [0e4dfbe]
- Updated dependencies [8cc709d]
- Updated dependencies [b5765be]
- Updated dependencies [5a878a3]
- Updated dependencies [fabd259]
- Updated dependencies [29702d5]
- Updated dependencies [1aeeafd]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [26c2efd]
- Updated dependencies [f7afab8]
- Updated dependencies [7b80724]
- Updated dependencies [1de7def]
- Updated dependencies [2445cb4]
- Updated dependencies [fb1ab89]
- Updated dependencies [455b4f0]
- Updated dependencies [4dde0ae]
- Updated dependencies [e8e924f]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [d5f3bc5]
- Updated dependencies [e3948ae]
- Updated dependencies [b55d6ab]
- Updated dependencies [1c5cee6]
- Updated dependencies [aad1603]
- Updated dependencies [e00bcc6]
- Updated dependencies [ab159a9]
- Updated dependencies [66a8822]
- Updated dependencies [7145bf3]
- Updated dependencies [739c972]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [63de248]
- Updated dependencies [a59d00a]
- Updated dependencies [a2437b5]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [ea41c49]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [deabe3b]
- Updated dependencies [badf24d]
- Updated dependencies [5268f50]
- Updated dependencies [a30c4f4]
- Updated dependencies [e2bcd5c]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [9052337]
- Updated dependencies [449c858]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [7569fb5]
- Updated dependencies [f4d9c09]
- Updated dependencies [da3c742]
- Updated dependencies [4a3b186]
- Updated dependencies [a2826a1]
- Updated dependencies [2a6a28d]
- Updated dependencies [902f162]
- Updated dependencies [c77dd17]
- Updated dependencies [555eb1b]
- Updated dependencies [ebe0a98]
- Updated dependencies [60dac8b]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [8847e09]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [704efef]
- Updated dependencies [78eb352]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0373715]
- Updated dependencies [0f920b9]
- Updated dependencies [6bd00d2]
- Updated dependencies [b48490e]
- Updated dependencies [b5696b4]
- Updated dependencies [ea62933]
- Updated dependencies [256a4b7]
- Updated dependencies [33bc8ae]
- Updated dependencies [293a85b]
- Updated dependencies [022b4e7]
- Updated dependencies [41dc302]
- Updated dependencies [ed4b832]
- Updated dependencies [d463b99]
- Updated dependencies [d9f8f7f]
- Updated dependencies [30002df]
- Updated dependencies [b065fad]
- Updated dependencies [8c9260f]
- Updated dependencies [b70d9aa]
- Updated dependencies [f6199a8]
- Updated dependencies [57675a2]
- Updated dependencies [4c31821]
- Updated dependencies [f5e23e2]
- Updated dependencies [6a01718]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [e11a575]
- Updated dependencies [8cf1fd0]
- Updated dependencies [4bf30da]
- Updated dependencies [9f61e06]
- Updated dependencies [a5cb4f1]
- Updated dependencies [d36d4ad]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [fd3ab0a]
- Updated dependencies [7fe019f]
- Updated dependencies [e735425]
- Updated dependencies [71d094c]
- Updated dependencies [4363945]
- Updated dependencies [8b16445]
- Updated dependencies [6ee8c61]
- Updated dependencies [2f369cd]
- Updated dependencies [9b3c29d]
- Updated dependencies [f4b4c8a]
- Updated dependencies [db50231]
- Updated dependencies [0e1311d]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [1f029a7]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [b6e6545]
- Updated dependencies [90457e7]
- Updated dependencies [1f30be1]
- Updated dependencies [c6c2426]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [4d165ac]
- Updated dependencies [22ee4c4]
- Updated dependencies [efbe1a0]
- Updated dependencies [d5fa237]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [c0fb794]
- Updated dependencies [3fed8ce]
- Updated dependencies [bafbc68]
- Updated dependencies [0ebb080]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [34a30e8]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [00205e1]
- Updated dependencies [8aaa69f]
- Updated dependencies [698e8d4]
- Updated dependencies [59630d9]
- Updated dependencies [e43a169]
- Updated dependencies [fe88ecd]
- Updated dependencies [5e85952]
- Updated dependencies [ef4af73]
- Updated dependencies [ae31539]
- Updated dependencies [7e697ff]
- Updated dependencies [96b9350]
- Updated dependencies [d9a232f]
- Updated dependencies [d655caf]
- Updated dependencies [1cd0e01]
- Updated dependencies [3487ccc]
- Updated dependencies [cc16008]
- Updated dependencies [f2abd47]
- Updated dependencies [cfe3563]
- Updated dependencies [2b3e3eb]
- Updated dependencies [5b7269f]
- Updated dependencies [4fd8db3]
- Updated dependencies [ca3629f]
- Updated dependencies [da1a01a]
- Updated dependencies [6dd196d]
- Updated dependencies [d834a36]
- Updated dependencies [a74856d]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [b96b875]
- Updated dependencies [c62e72a]
- Updated dependencies [aab20c1]
- Updated dependencies [351c22c]
- Updated dependencies [450bfb6]
- Updated dependencies [5defbfe]
- Updated dependencies [f56354c]
- Updated dependencies [e55347d]
- Updated dependencies [5f84ef0]
- Updated dependencies [5f84ef0]
- Updated dependencies [9046e02]
- Updated dependencies [f647430]
- Updated dependencies [36a8700]
- Updated dependencies [69db709]
- Updated dependencies [fdfcc7a]
- Updated dependencies [5a8dbc7]
- Updated dependencies [c924627]
- Updated dependencies [fb94249]
- Updated dependencies [98ba756]
- Updated dependencies [e627eaa]
- Updated dependencies [0243357]
- Updated dependencies [7231dc7]
- Updated dependencies [074a014]
- Updated dependencies [9253be4]
- Updated dependencies [c8223fb]
- Updated dependencies [4ed2092]
- Updated dependencies [3224545]
- Updated dependencies [8fca8f7]
- Updated dependencies [26d30d7]
- Updated dependencies [a15b544]
- Updated dependencies [489f0ce]
- Updated dependencies [3684d18]
- Updated dependencies [d9f626b]
- Updated dependencies [1a66fcf]
- Updated dependencies [64b46fe]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [f00fb1b]
- Updated dependencies [b4acdb7]
- Updated dependencies [c655af8]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [1934918]
- Updated dependencies [99992dd]
- Updated dependencies [d5a3ad3]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [aad7d2f]
- Updated dependencies [4f6fb53]
- Updated dependencies [4b23a46]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [7ac0479]
- Updated dependencies [ff04ad8]
- Updated dependencies [9526041]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [0561e60]
- Updated dependencies [45f0f81]
- Updated dependencies [fa4cb68]
- Updated dependencies [036a9fb]
- Updated dependencies [91d88ec]
- Updated dependencies [fb71296]
- Updated dependencies [aac03d9]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [9bff554]
- Updated dependencies [1368536]
- Updated dependencies [f97a2d9]
- Updated dependencies [577a4ff]
- Updated dependencies [02498c9]
- Updated dependencies [7aab601]
- Updated dependencies [5c5f382]
- Updated dependencies [d51079c]
- Updated dependencies [2830f31]
- Updated dependencies [c419609]
- Updated dependencies [b74db27]
- Updated dependencies [e34723f]
- Updated dependencies [9052363]
- Updated dependencies [eeb6cc1]
- Updated dependencies [b6fc890]
- Updated dependencies [38c528e]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [e267b96]
- Updated dependencies [146d190]
- Updated dependencies [225e179]
- Updated dependencies [be75078]
- Updated dependencies [0bc0774]
- Updated dependencies [e765a09]
- Updated dependencies [1e474e3]
- Updated dependencies [4caa238]
- Updated dependencies [327ef0f]
- Updated dependencies [7575116]
- Updated dependencies [0763bf6]
- Updated dependencies [2b11a71]
- Updated dependencies [3dee601]
- Updated dependencies [eefda1a]
- Updated dependencies [3191e00]
- Updated dependencies [de6d893]
- Updated dependencies [5192297]
- Updated dependencies [326453e]
- Updated dependencies [6d6f86b]
- Updated dependencies [a95cb06]
- Updated dependencies [f1d1f6c]
- Updated dependencies [b3a5554]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [cc28407]
- Updated dependencies [8420864]
- Updated dependencies [36f0c6a]
- Updated dependencies [0208b68]
- Updated dependencies [3c1b8c7]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [d8a2f0d]
- Updated dependencies [7d82b2d]
- Updated dependencies [3c18783]
- Updated dependencies [4462b4d]
- Updated dependencies [724753d]
- Updated dependencies [c5758b0]
- Updated dependencies [e336a33]
- Updated dependencies [e336a33]
- Updated dependencies [1a17e96]
- Updated dependencies [3452dec]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [35929be]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [af90f30]
- Updated dependencies [245afc1]
- Updated dependencies [ee9ad83]
- Updated dependencies [7e9f25b]
- Updated dependencies [070e879]
- Updated dependencies [a888c5c]
- Updated dependencies [ade13d3]
- Updated dependencies [9ae8291]
- Updated dependencies [a2cb3aa]
- Updated dependencies [4f1de9f]
- Updated dependencies [fe9f59f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [ca1ddc3]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [28a1527]
- Updated dependencies [ae9c134]
- Updated dependencies [b811f6a]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [c249611]
- Updated dependencies [0b23b2a]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [d4b14a8]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [2d04cd2]
- Updated dependencies [0f7389c]
- Updated dependencies [6739719]
- Updated dependencies [b58beb8]
- Updated dependencies [5d4f2aa]
- Updated dependencies [9dbcc1f]
- Updated dependencies [04127cc]
- Updated dependencies [474c030]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [f4cd4ec]
- Updated dependencies [b3d2f4b]
- Updated dependencies [d0fbe11]
- Updated dependencies [70981e6]
- Updated dependencies [85c7374]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [bca2a51]
- Updated dependencies [767f110]
- Updated dependencies [42e1211]
- Updated dependencies [18cdcb2]
- Updated dependencies [cd6618e]
- Updated dependencies [c86d3c9]
- Updated dependencies [c1e08fe]
- Updated dependencies [983abd9]
- Updated dependencies [669a8aa]
- Updated dependencies [7193160]
- Updated dependencies [6aa658a]
- Updated dependencies [8941669]
- Updated dependencies [3631d11]
- Updated dependencies [cbf6956]
- Updated dependencies [904dab2]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [24bc259]
- Updated dependencies [e542831]
- Updated dependencies [3299873]
- Updated dependencies [7d13a33]
- Updated dependencies [136eba4]
- Updated dependencies [4cd48e2]
- Updated dependencies [72d7db0]
- Updated dependencies [d0da880]
- Updated dependencies [7b2bb66]
- Updated dependencies [30dcd8a]
- Updated dependencies [c92b887]
- Updated dependencies [bb47215]
- Updated dependencies [e06d04f]
- Updated dependencies [2fc3fce]
- Updated dependencies [a58fe66]
- Updated dependencies [44a030b]
- Updated dependencies [33bad96]
- Updated dependencies [43a51b5]
- Updated dependencies [c8c76f8]
- Updated dependencies [a794e32]
- Updated dependencies [e669735]
- Updated dependencies [99c0b22]
- Updated dependencies [21510bb]
- Updated dependencies [d7c0389]
- Updated dependencies [8304b08]
- Updated dependencies [6dd2ca5]
- Updated dependencies [917f024]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [5210acf]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [eb92a48]
- Updated dependencies [bdbaf80]
- Updated dependencies [a7293f7]
- Updated dependencies [6ffe37e]
- Updated dependencies [545161b]
- Updated dependencies [1f3e6fd]
- Updated dependencies [59e6463]
- Updated dependencies [bb67b98]
- Updated dependencies [cad764d]
- Updated dependencies [63a470a]
- Updated dependencies [4851668]
- Updated dependencies [adb2b89]
  - @objectstack/objectql@18.4.0
  - @objectstack/spec@18.4.0
  - @objectstack/runtime@18.4.0
  - @objectstack/plugin-auth@18.4.0
  - @objectstack/core@18.4.0
  - @objectstack/plugin-security@18.4.0
  - @objectstack/rest@18.4.0
  - @objectstack/service-storage@18.4.0
  - @objectstack/plugin-hono-server@18.4.0
  - @objectstack/service-realtime@18.4.0
  - @objectstack/types@18.4.0
  - @objectstack/driver-memory@18.4.0
  - @objectstack/account@18.4.0
  - @objectstack/setup@18.4.0
  - @objectstack/service-i18n@18.4.0

## 18.3.0

### Patch Changes

- Updated dependencies [ea025d3]
- Updated dependencies [af1e1e0]
- Updated dependencies [2f21b48]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [8eeb3b3]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [1c5fe3c]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a98693d]
- Updated dependencies [8c0306f]
- Updated dependencies [416d9dd]
- Updated dependencies [d9bf777]
- Updated dependencies [898703f]
- Updated dependencies [bb91ae8]
- Updated dependencies [fb91e97]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [f9f27a0]
- Updated dependencies [f9f27a0]
- Updated dependencies [6328a07]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [76a1275]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [cb8988e]
- Updated dependencies [6279efe]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [9fab076]
- Updated dependencies [1f1eda4]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [ef7067f]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [4f93696]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [96e7a43]
- Updated dependencies [31a6ca7]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [b29a88c]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [1d7816d]
- Updated dependencies [d887aa9]
- Updated dependencies [2a40f98]
- Updated dependencies [39fd5fb]
- Updated dependencies [e1ab32e]
- Updated dependencies [5aad4e0]
- Updated dependencies [b2b3124]
- Updated dependencies [5bd3d2f]
- Updated dependencies [67cf0b1]
- Updated dependencies [e46e25c]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [0eb2d21]
- Updated dependencies [49d652e]
- Updated dependencies [045cfa4]
- Updated dependencies [685d9f3]
- Updated dependencies [0fb0dda]
- Updated dependencies [693a729]
- Updated dependencies [9fa70b4]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [d4ff1a0]
- Updated dependencies [10f27b6]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [ee9a8d6]
- Updated dependencies [385aa12]
- Updated dependencies [79d5dac]
- Updated dependencies [8bb2c31]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [1ed3360]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [7735d1d]
- Updated dependencies [7739573]
- Updated dependencies [99aeee6]
- Updated dependencies [bc4c963]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [da7bcc8]
- Updated dependencies [8d66cbe]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [a1d8bf6]
- Updated dependencies [4fa4f2c]
- Updated dependencies [a0413fc]
- Updated dependencies [76b4ae4]
- Updated dependencies [85663a5]
- Updated dependencies [33ab543]
- Updated dependencies [eac6d96]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [a3014cb]
- Updated dependencies [fbb8bec]
- Updated dependencies [f557d90]
- Updated dependencies [b8b3208]
- Updated dependencies [aad9ad5]
- Updated dependencies [86f2afe]
- Updated dependencies [e29a1b1]
- Updated dependencies [72c0152]
- Updated dependencies [524befb]
- Updated dependencies [81d00a4]
- Updated dependencies [e0aed00]
- Updated dependencies [481ade6]
- Updated dependencies [a75ddba]
- Updated dependencies [875d007]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [ca167f6]
- Updated dependencies [4a5396b]
- Updated dependencies [a3d24c9]
- Updated dependencies [a7de844]
- Updated dependencies [ecd944f]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [04141a6]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [a7c2595]
- Updated dependencies [8441a01]
- Updated dependencies [db44327]
- Updated dependencies [0027c4a]
- Updated dependencies [9cd54fa]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [dd9921e]
- Updated dependencies [2fc3861]
- Updated dependencies [d5151a7]
- Updated dependencies [bc496bf]
- Updated dependencies [01eab23]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [47c3e12]
- Updated dependencies [e063a87]
- Updated dependencies [03cc871]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [92493e3]
- Updated dependencies [07585bf]
- Updated dependencies [fdf844c]
- Updated dependencies [6a648ac]
- Updated dependencies [9cbe507]
- Updated dependencies [2695de7]
- Updated dependencies [e8cdf4e]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d8de26d]
- Updated dependencies [d3b0a40]
- Updated dependencies [ed8b237]
- Updated dependencies [2a3dec2]
- Updated dependencies [7e1089e]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [b339465]
- Updated dependencies [5954705]
- Updated dependencies [dc4755c]
- Updated dependencies [0a52b7d]
- Updated dependencies [4793aa4]
- Updated dependencies [119931d]
- Updated dependencies [95f545e]
- Updated dependencies [5f6dc96]
- Updated dependencies [3a054cb]
- Updated dependencies [c4390f7]
- Updated dependencies [f934a41]
- Updated dependencies [00c9a0b]
- Updated dependencies [b6db369]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [d85ff19]
- Updated dependencies [7e3822c]
- Updated dependencies [50015d8]
- Updated dependencies [645534d]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [3739d8d]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [5f31470]
- Updated dependencies [d70e94a]
- Updated dependencies [11a7f96]
- Updated dependencies [ae64120]
- Updated dependencies [139bc18]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [50646f0]
- Updated dependencies [f9a1363]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [7abe151]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [2db3281]
- Updated dependencies [3238750]
- Updated dependencies [df34d37]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [35ffb77]
- Updated dependencies [04c8930]
- Updated dependencies [776c1d8]
- Updated dependencies [001c04b]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [744ad0a]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [700ec85]
- Updated dependencies [1c61f48]
- Updated dependencies [8bceb6a]
- Updated dependencies [125ad06]
- Updated dependencies [f048e42]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [4a7b99f]
- Updated dependencies [9eaa209]
- Updated dependencies [cd065d3]
- Updated dependencies [e2d0dab]
- Updated dependencies [d3fdd46]
- Updated dependencies [aa46d14]
- Updated dependencies [ba0084e]
- Updated dependencies [a8d2fd7]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [1e346e9]
- Updated dependencies [eeec88d]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [58cb05d]
- Updated dependencies [16e7a80]
- Updated dependencies [8e87403]
- Updated dependencies [93c0a63]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [5e706e7]
- Updated dependencies [e7a6cc7]
- Updated dependencies [3944d2e]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [d2c4874]
- Updated dependencies [0c03ce2]
- Updated dependencies [d94dd3a]
- Updated dependencies [f3f7b62]
- Updated dependencies [5114b0e]
- Updated dependencies [6e11a92]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [67103cc]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [28ef35e]
- Updated dependencies [e170d42]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [0c6b7b8]
- Updated dependencies [86fb645]
- Updated dependencies [c16040d]
- Updated dependencies [1617b7f]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [a96bf3c]
- Updated dependencies [899782b]
- Updated dependencies [2587485]
- Updated dependencies [60d8522]
- Updated dependencies [fc28644]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [b95a856]
- Updated dependencies [70943dd]
- Updated dependencies [92b7bbd]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [4a49ad7]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [581d294]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [0b99747]
- Updated dependencies [5e1b9b0]
- Updated dependencies [153869d]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [62b3ec3]
- Updated dependencies [d0df873]
- Updated dependencies [462b4f9]
- Updated dependencies [9a0c622]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [d659c1d]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [d9885f5]
- Updated dependencies [af8448f]
- Updated dependencies [51058ef]
- Updated dependencies [4df6292]
- Updated dependencies [f125ce4]
- Updated dependencies [93153f0]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [f6a04e3]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [dfbe34d]
- Updated dependencies [c347d22]
- Updated dependencies [5d3f82b]
- Updated dependencies [85f7a0d]
- Updated dependencies [344a16d]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [4138ce8]
- Updated dependencies [dbb7ea8]
- Updated dependencies [3ff32c4]
- Updated dependencies [391216f]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [fa5e863]
- Updated dependencies [a2fcede]
- Updated dependencies [4522c3e]
- Updated dependencies [ac4715a]
- Updated dependencies [9467a1b]
- Updated dependencies [e7d3ada]
- Updated dependencies [9e6df40]
- Updated dependencies [40eab63]
- Updated dependencies [08610a9]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [04e0c2c]
- Updated dependencies [e832ddb]
- Updated dependencies [d68d129]
- Updated dependencies [fe5ed7c]
- Updated dependencies [bd68248]
- Updated dependencies [f72bc9e]
- Updated dependencies [a20dcae]
- Updated dependencies [3291213]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [186a83a]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [8209a2f]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [399df5b]
- Updated dependencies [31204d1]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [03797bd]
- Updated dependencies [4b8cbe2]
- Updated dependencies [de708b3]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [f966f01]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [4b06a54]
- Updated dependencies [107be28]
- Updated dependencies [ebbb5b8]
- Updated dependencies [9bdfe37]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [c9c6828]
- Updated dependencies [dbe2a93]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [b391feb]
- Updated dependencies [81cd9eb]
- Updated dependencies [59775a0]
- Updated dependencies [2da42e7]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [fc55892]
- Updated dependencies [3ff7fb7]
- Updated dependencies [fd43dc2]
- Updated dependencies [a6a369e]
- Updated dependencies [2ea6042]
- Updated dependencies [601832b]
- Updated dependencies [5c4e752]
- Updated dependencies [85ea224]
- Updated dependencies [33ee9aa]
- Updated dependencies [c9636f1]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [d0f308c]
- Updated dependencies [2b15e30]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [42ff86f]
- Updated dependencies [55a4898]
- Updated dependencies [f87239a]
- Updated dependencies [dde5df4]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [b64980a]
- Updated dependencies [bbb98c4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [5afe7d7]
- Updated dependencies [2bfdc42]
- Updated dependencies [1fd68ea]
- Updated dependencies [6f35b74]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [54c2496]
- Updated dependencies [b388cfe]
- Updated dependencies [64646ae]
- Updated dependencies [6bc7643]
- Updated dependencies [04b1402]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [79bf748]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [071bda6]
- Updated dependencies [b48eeb1]
- Updated dependencies [f1c1ca5]
- Updated dependencies [3a856f6]
- Updated dependencies [e2772b4]
- Updated dependencies [790d9cf]
- Updated dependencies [cfd237f]
- Updated dependencies [0b740c6]
  - @objectstack/spec@18.3.0
  - @objectstack/objectql@18.3.0
  - @objectstack/core@18.3.0
  - @objectstack/plugin-security@18.3.0
  - @objectstack/runtime@18.3.0
  - @objectstack/rest@18.3.0
  - @objectstack/driver-memory@18.3.0
  - @objectstack/service-storage@18.3.0
  - @objectstack/plugin-auth@18.3.0
  - @objectstack/types@18.3.0
  - @objectstack/service-i18n@18.3.0
  - @objectstack/plugin-hono-server@18.3.0
  - @objectstack/service-realtime@18.3.0
  - @objectstack/account@18.3.0
  - @objectstack/setup@18.3.0

## 18.2.0

### Patch Changes

- f4860da: Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/cli`, `@objectstack/hono` and `@objectstack/plugin-dev` now depend on the other `@objectstack/*` packages at exactly their own release version, not at a caret range. Twenty-one dependencies were published as `^<version>`: eight of the CLI's (`core`, `driver-memory`, `driver-mongodb`, `driver-sql`, `driver-sqlite-wasm`, `objectql`, `observability`, `runtime`), the Hono adapter's `runtime`, and twelve of `plugin-dev`'s (`account`, `driver-memory`, `objectql`, `plugin-auth`, `plugin-hono-server`, `plugin-security`, `rest`, `runtime`, `service-i18n`, `service-realtime`, `service-storage`, `setup`).
  
  Every `@objectstack/*` package is released together on one version, so the range bought nothing. What it did was let an app that pins exact `@objectstack/*` versions still install a newer release of these packages, and of everything they depend on, through the CLI, which mixes two releases in one tree. They are now published exact, like the other `@objectstack/*` dependencies of these three packages.
  
  If you pinned exact versions and added `overrides` to hold these packages at your version, you can remove those overrides once you are on this release. Peer dependencies keep their caret ranges.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- Updated dependencies [733b3c8]
- Updated dependencies [48e84a9]
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [0dc4b5d]
- Updated dependencies [50af6fa]
- Updated dependencies [e8de8a7]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [431f065]
- Updated dependencies [8654435]
- Updated dependencies [65145d3]
- Updated dependencies [e2b40a2]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [f123f75]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [e44a1ff]
- Updated dependencies [47af3dd]
- Updated dependencies [073f08b]
- Updated dependencies [6a6ebff]
- Updated dependencies [07586f5]
- Updated dependencies [43edf90]
- Updated dependencies [5874d25]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [3761710]
- Updated dependencies [3b8ea15]
- Updated dependencies [b4199c9]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [a4eae06]
- Updated dependencies [bb85f5f]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [1ac2bb5]
- Updated dependencies [1ac2bb5]
- Updated dependencies [69fa23d]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [be78977]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [d284ff3]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [7a04ba2]
- Updated dependencies [9ca36b1]
- Updated dependencies [e12d3f3]
- Updated dependencies [39a78b1]
- Updated dependencies [1d2a246]
- Updated dependencies [c8cb510]
- Updated dependencies [1ee1d1b]
- Updated dependencies [e3e936e]
- Updated dependencies [f6c6193]
- Updated dependencies [3821ec8]
- Updated dependencies [83a26c3]
- Updated dependencies [9494dd8]
- Updated dependencies [1af2cea]
- Updated dependencies [7e4af20]
- Updated dependencies [d9e6ac2]
- Updated dependencies [07bdecd]
- Updated dependencies [2409c9c]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [1d3ad39]
- Updated dependencies [b7b04e5]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [69aa630]
- Updated dependencies [876aa27]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5cf1b9d]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/plugin-security@18.2.0
  - @objectstack/core@18.2.0
  - @objectstack/objectql@18.2.0
  - @objectstack/types@18.2.0
  - @objectstack/rest@18.2.0
  - @objectstack/spec@18.2.0
  - @objectstack/runtime@18.2.0
  - @objectstack/plugin-auth@18.2.0
  - @objectstack/plugin-hono-server@18.2.0
  - @objectstack/service-storage@18.2.0
  - @objectstack/account@18.2.0
  - @objectstack/setup@18.2.0
  - @objectstack/driver-memory@18.2.0
  - @objectstack/service-i18n@18.2.0
  - @objectstack/service-realtime@18.2.0

## 18.1.0

### Patch Changes

- Updated dependencies [54df640]
- Updated dependencies [448374d]
- Updated dependencies [e207b97]
- Updated dependencies [94842ba]
- Updated dependencies [7cacad5]
- Updated dependencies [df8bb40]
- Updated dependencies [0091d84]
- Updated dependencies [d5d8146]
- Updated dependencies [5e9b100]
- Updated dependencies [7532ea3]
- Updated dependencies [fde7456]
- Updated dependencies [de9cd1f]
- Updated dependencies [f90ea67]
- Updated dependencies [c2d4072]
- Updated dependencies [78ab647]
- Updated dependencies [fbb42d9]
- Updated dependencies [950f949]
- Updated dependencies [5872450]
- Updated dependencies [6440cf1]
- Updated dependencies [72518d2]
- Updated dependencies [925fd07]
- Updated dependencies [ad8cf92]
- Updated dependencies [e7befa7]
- Updated dependencies [02e6d73]
- Updated dependencies [4cef6e2]
- Updated dependencies [55d7aab]
- Updated dependencies [98c3d00]
- Updated dependencies [5050442]
- Updated dependencies [2b1382a]
- Updated dependencies [865d2c8]
- Updated dependencies [2941a19]
- Updated dependencies [abc25a3]
- Updated dependencies [644e4b2]
- Updated dependencies [0715fac]
- Updated dependencies [60b42cd]
- Updated dependencies [9cfc575]
- Updated dependencies [b9a79ef]
- Updated dependencies [63085c3]
- Updated dependencies [0b8bce4]
- Updated dependencies [f802213]
- Updated dependencies [86d2360]
- Updated dependencies [688052e]
- Updated dependencies [6b656bf]
- Updated dependencies [2069b81]
- Updated dependencies [9532e27]
- Updated dependencies [157ebd0]
- Updated dependencies [1862d8d]
- Updated dependencies [30d21f6]
- Updated dependencies [eddffc3]
- Updated dependencies [69712d5]
- Updated dependencies [dfe60e3]
- Updated dependencies [aaee084]
- Updated dependencies [e939357]
- Updated dependencies [045858f]
- Updated dependencies [baedcec]
- Updated dependencies [03c12a5]
- Updated dependencies [f8c5fb3]
- Updated dependencies [d96f618]
- Updated dependencies [b289090]
- Updated dependencies [386f60f]
- Updated dependencies [28c9a2c]
- Updated dependencies [4bf079c]
- Updated dependencies [0f1eeee]
- Updated dependencies [f46ef4d]
- Updated dependencies [3782b2d]
- Updated dependencies [2354058]
- Updated dependencies [edcc8ce]
- Updated dependencies [e5f194b]
- Updated dependencies [2aaee3b]
- Updated dependencies [9340181]
- Updated dependencies [9340181]
- Updated dependencies [2e242bb]
- Updated dependencies [fccbd9d]
- Updated dependencies [c8f4c43]
- Updated dependencies [4f97aeb]
- Updated dependencies [c4b49c3]
- Updated dependencies [db9c02a]
- Updated dependencies [c6bdcac]
- Updated dependencies [02ad31a]
- Updated dependencies [0148071]
- Updated dependencies [03966ce]
- Updated dependencies [1b3b65e]
- Updated dependencies [331613c]
- Updated dependencies [5801a4f]
- Updated dependencies [425c743]
- Updated dependencies [d609f60]
- Updated dependencies [6b44efa]
- Updated dependencies [a1e51d6]
- Updated dependencies [e3aa111]
- Updated dependencies [863c580]
- Updated dependencies [7f5b19d]
- Updated dependencies [fb7501b]
- Updated dependencies [504d8b3]
- Updated dependencies [14e7239]
- Updated dependencies [fe0ec2b]
- Updated dependencies [dfab597]
- Updated dependencies [9127f23]
- Updated dependencies [3a440b0]
- Updated dependencies [24360dc]
- Updated dependencies [ecb4e69]
- Updated dependencies [8dfd126]
- Updated dependencies [bda53bb]
- Updated dependencies [b62f959]
- Updated dependencies [b964ea1]
- Updated dependencies [4395cbc]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [d196748]
- Updated dependencies [a285ff2]
- Updated dependencies [829cb77]
- Updated dependencies [5f30f00]
- Updated dependencies [09e07c2]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [f4112a7]
- Updated dependencies [f4112a7]
- Updated dependencies [db1c7cc]
- Updated dependencies [258f4e6]
- Updated dependencies [882372d]
- Updated dependencies [303aef0]
- Updated dependencies [eee2f0d]
- Updated dependencies [b3034ee]
- Updated dependencies [d12e650]
- Updated dependencies [b3f3298]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [ee63b47]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [3306cad]
- Updated dependencies [c898bd8]
- Updated dependencies [431327b]
- Updated dependencies [2b7c331]
- Updated dependencies [8a49e37]
- Updated dependencies [7c68b10]
- Updated dependencies [915e940]
- Updated dependencies [0fab7ba]
- Updated dependencies [35d942e]
- Updated dependencies [025f6de]
- Updated dependencies [9f39094]
- Updated dependencies [6abee03]
- Updated dependencies [1361a5a]
  - @objectstack/plugin-security@18.1.0
  - @objectstack/spec@18.1.0
  - @objectstack/core@18.1.0
  - @objectstack/runtime@18.1.0
  - @objectstack/objectql@18.1.0
  - @objectstack/service-storage@18.1.0
  - @objectstack/driver-memory@18.1.0
  - @objectstack/plugin-auth@18.1.0
  - @objectstack/plugin-hono-server@18.1.0
  - @objectstack/rest@18.1.0
  - @objectstack/types@18.1.0
  - @objectstack/account@18.1.0
  - @objectstack/setup@18.1.0
  - @objectstack/service-i18n@18.1.0
  - @objectstack/service-realtime@18.1.0

## 18.0.0

### Minor Changes

- 086fa46: feat(cli,plugin-dev): an app under `os serve` or `DevPlugin` that declares its own `sys_organization` default record page boots, and its page is the only default
  
  Clause-②: yes (widening)
  
  A deployment holds at most one `isDefault: true` record page per object, and a second one is refused at registration with `DEFAULT_RECORD_PAGE_CONFLICT`. `plugin-auth` registers `sys_organization_detail` as the default record page of `sys_organization` unless it is constructed with `registerOrganizationRecordPage: false`. `os serve` and `DevPlugin` construct `AuthPlugin` themselves and never passed that option, so an app served by either one that shipped its own default page for `sys_organization` was refused at boot, with no switch to set.
  
  - **What changes.** Both roots now read the app's own pages before they construct `AuthPlugin`. When the app declares an `isDefault: true` record page for `sys_organization`, they pass `registerOrganizationRecordPage: false`, and the app's page is the only default. When it does not, `plugin-auth`'s page registers as before. There is no new configuration key: the page the author already wrote is the switch. Plugin order and precedence rules play no part.
  - **One rule for both roots.** The reading is `stackDeclaresOrganizationRecordPage(stack, plugins?)`, a new export of `@objectstack/core`. It reads the stack's `pages` (or each package body's, for a multi-package stack) and the bundle of each app plugin already in `plugins`, and judges each page with `defaultRecordPageObject` from `@objectstack/spec/ui`, the reading the registration refusal uses.
  - **The refusal's remedy (`@objectstack/objectql`).** `DEFAULT_RECORD_PAGE_CONFLICT`'s message now says to set `isDefault: false` on one of the two pages, "or compose the deployment without the other package's page". It said to compose the deployment without the other package, which a host cannot do when that package is the platform's auth plugin. The code, the `422` status and the named pages are unchanged.
  - **Nothing to adopt.** An app that ships its own `sys_organization` default record page boots under `os serve` and `DevPlugin` with no further change. A deployment that composes its own kernel still sets `registerOrganizationRecordPage: false` on `AuthPlugin` itself.

### Patch Changes

- Updated dependencies [5a871e4]
- Updated dependencies [f8ef144]
- Updated dependencies [fc34d00]
- Updated dependencies [ffba02e]
- Updated dependencies [b27f8de]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [d11fa8c]
- Updated dependencies [d11fa8c]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [913fd6d]
- Updated dependencies [8eac321]
- Updated dependencies [de43524]
- Updated dependencies [7d45c8e]
- Updated dependencies [a5a781b]
- Updated dependencies [04669a4]
- Updated dependencies [073b1b2]
- Updated dependencies [9a7838e]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [6464df3]
- Updated dependencies [c395405]
- Updated dependencies [29527f2]
- Updated dependencies [7c7741d]
- Updated dependencies [1e8b628]
- Updated dependencies [12d1476]
- Updated dependencies [7c2eab9]
- Updated dependencies [3b8e2b1]
- Updated dependencies [14ccb1d]
- Updated dependencies [7879391]
- Updated dependencies [c0803b0]
- Updated dependencies [0ca8180]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [1f949da]
- Updated dependencies [71a8b5e]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [014863d]
- Updated dependencies [f7005cb]
- Updated dependencies [3983965]
- Updated dependencies [9b2953d]
- Updated dependencies [3230d66]
- Updated dependencies [3230d66]
- Updated dependencies [0c910d5]
- Updated dependencies [21301a3]
- Updated dependencies [1366740]
- Updated dependencies [f7546a4]
- Updated dependencies [25e16ab]
- Updated dependencies [605b3e2]
- Updated dependencies [5fcc794]
- Updated dependencies [8a058d8]
- Updated dependencies [3465ad4]
- Updated dependencies [c849af2]
- Updated dependencies [9d13b5f]
- Updated dependencies [317cddd]
- Updated dependencies [b2e7870]
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [959c209]
- Updated dependencies [c28f317]
- Updated dependencies [17e4425]
- Updated dependencies [7d7943d]
- Updated dependencies [aa71c4d]
- Updated dependencies [19bb55e]
- Updated dependencies [19bb55e]
- Updated dependencies [ba8af87]
- Updated dependencies [6a49efb]
- Updated dependencies [99801d8]
- Updated dependencies [2e10c9a]
- Updated dependencies [dac99c2]
- Updated dependencies [5c9bfb0]
- Updated dependencies [0d3ea29]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [48cca4a]
- Updated dependencies [45e206e]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [e7e6544]
- Updated dependencies [cd3d391]
- Updated dependencies [149294c]
- Updated dependencies [990341a]
- Updated dependencies [9646991]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [c8a9783]
- Updated dependencies [9e9e6f9]
- Updated dependencies [2fbe1fd]
- Updated dependencies [60bcfe7]
- Updated dependencies [66949b7]
- Updated dependencies [d112087]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [8c5aa50]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [f9b4217]
- Updated dependencies [eebaf3b]
- Updated dependencies [c7d6037]
- Updated dependencies [240890c]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [7958bdf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [a7a48b7]
- Updated dependencies [b88c356]
- Updated dependencies [a3bcbcf]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [1fb274e]
- Updated dependencies [1fb274e]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [f85a83b]
- Updated dependencies [93125ae]
- Updated dependencies [29678f2]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [e67ba80]
- Updated dependencies [c8d06a9]
- Updated dependencies [cdeabec]
- Updated dependencies [4935c66]
- Updated dependencies [c6fe02d]
- Updated dependencies [c6fe02d]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [a543e24]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [6ff6ed6]
- Updated dependencies [2b61f2d]
- Updated dependencies [d0bb78e]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [fe98cc6]
- Updated dependencies [3aa0c7b]
- Updated dependencies [3aa0c7b]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4049cac]
- Updated dependencies [7ebbc01]
- Updated dependencies [4578c56]
- Updated dependencies [fbcbcf1]
- Updated dependencies [fbcbcf1]
- Updated dependencies [c512c25]
- Updated dependencies [ffb31fc]
- Updated dependencies [0b997ea]
- Updated dependencies [3513ac7]
- Updated dependencies [81bd9fa]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [0ee2d15]
- Updated dependencies [a45d5d8]
- Updated dependencies [4f4c4ed]
- Updated dependencies [b15f8a1]
- Updated dependencies [f6e1d49]
- Updated dependencies [f2626c7]
- Updated dependencies [59d993c]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [e87070e]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [c8c803c]
- Updated dependencies [f05649f]
- Updated dependencies [e030d43]
- Updated dependencies [ca135dc]
- Updated dependencies [e36ee53]
- Updated dependencies [1884948]
- Updated dependencies [8a995b8]
- Updated dependencies [54c3ce1]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [746637e]
- Updated dependencies [00bee27]
- Updated dependencies [fdfdd7e]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [f66c440]
- Updated dependencies [440bed6]
- Updated dependencies [c572fe2]
- Updated dependencies [166a94f]
- Updated dependencies [dd986d8]
- Updated dependencies [b53b949]
- Updated dependencies [b2549a8]
- Updated dependencies [7806a14]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [194a42d]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [ce3d0ad]
- Updated dependencies [ce3d0ad]
- Updated dependencies [e148ca9]
- Updated dependencies [557ae7c]
- Updated dependencies [f782f17]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [da989bb]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d303b3e]
- Updated dependencies [018b077]
- Updated dependencies [0fea05f]
- Updated dependencies [86bf9ed]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [25be876]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [18d9990]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [26aa999]
- Updated dependencies [874a38d]
- Updated dependencies [cb3bb93]
- Updated dependencies [ad14957]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [4b7c630]
- Updated dependencies [87cd458]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [1bb1da1]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [615cba8]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [b62260c]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [9859e4e]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [8558668]
- Updated dependencies [322ff1e]
- Updated dependencies [680a86b]
- Updated dependencies [d952358]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [c11b758]
- Updated dependencies [f9ebb7d]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [8532783]
- Updated dependencies [eb20c33]
- Updated dependencies [9432bac]
- Updated dependencies [6373952]
- Updated dependencies [3caae97]
- Updated dependencies [3f69471]
- Updated dependencies [87e902d]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [3fdb92d]
- Updated dependencies [8d8f965]
- Updated dependencies [147a0d1]
- Updated dependencies [21914c3]
- Updated dependencies [1959aac]
- Updated dependencies [ed03834]
- Updated dependencies [e1deaef]
- Updated dependencies [117817e]
- Updated dependencies [4663801]
- Updated dependencies [d294951]
- Updated dependencies [0cbfb7c]
- Updated dependencies [7f2f081]
- Updated dependencies [4267484]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [4216796]
- Updated dependencies [a22e67b]
- Updated dependencies [5f37d36]
- Updated dependencies [62ce45d]
- Updated dependencies [c5b43b6]
- Updated dependencies [6662e3f]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [0aef788]
- Updated dependencies [c40a0dd]
- Updated dependencies [bb7ccde]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [646303e]
- Updated dependencies [e9bc60b]
- Updated dependencies [52ff308]
- Updated dependencies [d1f082d]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [8024e12]
- Updated dependencies [c4b84ad]
- Updated dependencies [252a582]
- Updated dependencies [abf8655]
- Updated dependencies [f931e76]
- Updated dependencies [1912af4]
- Updated dependencies [0511341]
- Updated dependencies [a3d47c2]
- Updated dependencies [21c8644]
- Updated dependencies [dfb3ba2]
- Updated dependencies [e5f9f01]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [d4aaeaf]
- Updated dependencies [4cc3ff9]
- Updated dependencies [3d6392f]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [3490bf5]
- Updated dependencies [920bc12]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [3c1a046]
- Updated dependencies [6f4c518]
- Updated dependencies [08b38cb]
- Updated dependencies [87d0619]
- Updated dependencies [917b1a0]
- Updated dependencies [d9d7edd]
- Updated dependencies [4e0838d]
- Updated dependencies [d45d0e9]
- Updated dependencies [cb9841a]
- Updated dependencies [60f9baf]
- Updated dependencies [f5ef054]
- Updated dependencies [0d34066]
- Updated dependencies [8d3dd6f]
- Updated dependencies [8ed3786]
- Updated dependencies [584e737]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [01d5034]
- Updated dependencies [f24574a]
- Updated dependencies [e790cfc]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [09ef77c]
- Updated dependencies [5d3018d]
- Updated dependencies [404fc47]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [3d231ba]
- Updated dependencies [301eec6]
- Updated dependencies [572ecfb]
- Updated dependencies [5547ad4]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [24e064f]
- Updated dependencies [0f05907]
- Updated dependencies [5e725b8]
- Updated dependencies [6d96721]
- Updated dependencies [086fa46]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [28e294f]
- Updated dependencies [775ed65]
- Updated dependencies [0be162c]
- Updated dependencies [02a691a]
- Updated dependencies [e4ec6ec]
- Updated dependencies [fc1a55a]
- Updated dependencies [249130f]
- Updated dependencies [b1e9280]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [e1cefa5]
- Updated dependencies [1d79556]
- Updated dependencies [c980d11]
- Updated dependencies [0ecac96]
- Updated dependencies [b9dbc3d]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [3fed1eb]
- Updated dependencies [1692cd1]
- Updated dependencies [0d784da]
- Updated dependencies [be50633]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [a35f7a6]
- Updated dependencies [daafae6]
- Updated dependencies [650933e]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [cac0be8]
- Updated dependencies [1f3ac4f]
- Updated dependencies [57994c3]
- Updated dependencies [1eac7ad]
- Updated dependencies [70d4c06]
- Updated dependencies [989aa48]
- Updated dependencies [23e689d]
- Updated dependencies [9fcea20]
- Updated dependencies [19c554d]
- Updated dependencies [5bb9a83]
- Updated dependencies [bc0538a]
- Updated dependencies [f606ba2]
- Updated dependencies [d176b0a]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [c5dd7fc]
- Updated dependencies [c263588]
- Updated dependencies [ee0e115]
- Updated dependencies [7c6b7f4]
- Updated dependencies [4feb2d0]
- Updated dependencies [f7cd580]
- Updated dependencies [c9810dd]
- Updated dependencies [e611e2b]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [1ac24f2]
- Updated dependencies [0a052e6]
- Updated dependencies [30c33e3]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [cd86e41]
- Updated dependencies [ae0ca66]
- Updated dependencies [c03077e]
- Updated dependencies [3bc407d]
- Updated dependencies [f77ba41]
- Updated dependencies [395ca21]
- Updated dependencies [76560a1]
- Updated dependencies [9e0945c]
- Updated dependencies [23d0bc7]
- Updated dependencies [7428da0]
- Updated dependencies [069fd40]
- Updated dependencies [6ee483c]
- Updated dependencies [b55be42]
- Updated dependencies [abb6df0]
- Updated dependencies [0b1179f]
- Updated dependencies [941c78a]
- Updated dependencies [8776119]
- Updated dependencies [f7a5ebe]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9d4fb3c]
- Updated dependencies [c5cf546]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [34b740f]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [0cfd0c4]
- Updated dependencies [ae4dfaf]
- Updated dependencies [099cc9d]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2e15620]
- Updated dependencies [0cb45e9]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [605aa01]
- Updated dependencies [a33f3d5]
- Updated dependencies [d050a8f]
- Updated dependencies [9e797a8]
- Updated dependencies [b25d98a]
- Updated dependencies [75ced06]
- Updated dependencies [5fb8d15]
- Updated dependencies [5c2ac83]
- Updated dependencies [4ffdebe]
- Updated dependencies [03ac4ec]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [aefab7c]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [6e43b7b]
- Updated dependencies [6dede7a]
- Updated dependencies [727091c]
- Updated dependencies [62f959d]
- Updated dependencies [c1c0a90]
- Updated dependencies [ab3ba2c]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [f792290]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [d702b18]
- Updated dependencies [a06f0d4]
- Updated dependencies [a06f0d4]
- Updated dependencies [9f024d8]
- Updated dependencies [9975c26]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [5a9a80b]
- Updated dependencies [1489952]
- Updated dependencies [aaaeeac]
- Updated dependencies [8eccf51]
- Updated dependencies [8a88901]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [99e9d29]
- Updated dependencies [70cfb12]
- Updated dependencies [aa31569]
- Updated dependencies [8259ea0]
- Updated dependencies [9040945]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [1bf5f6e]
- Updated dependencies [1bf5f6e]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [2bcd406]
- Updated dependencies [2bcd406]
- Updated dependencies [58a2faa]
- Updated dependencies [e74ec56]
- Updated dependencies [58a2faa]
- Updated dependencies [2bcd406]
- Updated dependencies [e74ec56]
- Updated dependencies [af284b0]
- Updated dependencies [cbfa5e4]
- Updated dependencies [14a8bd2]
- Updated dependencies [83dfbc0]
- Updated dependencies [9822b05]
- Updated dependencies [889bf12]
- Updated dependencies [7a8733f]
- Updated dependencies [1e001c7]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [d79dc48]
- Updated dependencies [1173017]
- Updated dependencies [51ad8e4]
- Updated dependencies [ec749fb]
- Updated dependencies [c4526a7]
- Updated dependencies [fa26308]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [01fafde]
- Updated dependencies [370833a]
- Updated dependencies [2f569a9]
- Updated dependencies [69147ab]
- Updated dependencies [3a734e0]
- Updated dependencies [6868514]
- Updated dependencies [ba5bfe9]
- Updated dependencies [26501ae]
- Updated dependencies [9112bcd]
- Updated dependencies [31e7d0b]
- Updated dependencies [94e60c0]
- Updated dependencies [94e60c0]
- Updated dependencies [9524666]
- Updated dependencies [d65826f]
- Updated dependencies [741aa85]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [cf16a0d]
- Updated dependencies [cf540a7]
- Updated dependencies [d8e11b5]
- Updated dependencies [44a5011]
- Updated dependencies [adb7910]
- Updated dependencies [adb7910]
- Updated dependencies [f573976]
- Updated dependencies [2a1e48a]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
- Updated dependencies [e22defb]
- Updated dependencies [45bec43]
- Updated dependencies [964a237]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [8311650]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [325a92e]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
- Updated dependencies [cdf3777]
  - @objectstack/core@18.0.0
  - @objectstack/objectql@18.0.0
  - @objectstack/spec@18.0.0
  - @objectstack/plugin-security@18.0.0
  - @objectstack/runtime@18.0.0
  - @objectstack/plugin-auth@18.0.0
  - @objectstack/rest@18.0.0
  - @objectstack/service-storage@18.0.0
  - @objectstack/types@18.0.0
  - @objectstack/plugin-hono-server@18.0.0
  - @objectstack/service-realtime@18.0.0
  - @objectstack/service-i18n@18.0.0
  - @objectstack/driver-memory@18.0.0
  - @objectstack/account@18.0.0
  - @objectstack/setup@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [8ed3786]
- Updated dependencies [fa26308]
- Updated dependencies [01fafde]
- Updated dependencies [26501ae]
- Updated dependencies [9112bcd]
- Updated dependencies [94e60c0]
- Updated dependencies [94e60c0]
- Updated dependencies [9524666]
- Updated dependencies [adb7910]
- Updated dependencies [adb7910]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
- Updated dependencies [45bec43]
- Updated dependencies [964a237]
  - @objectstack/plugin-hono-server@18.0.0-next.5
  - @objectstack/spec@18.0.0-next.5
  - @objectstack/objectql@18.0.0-next.5
  - @objectstack/runtime@18.0.0-next.5
  - @objectstack/plugin-security@18.0.0-next.5
  - @objectstack/plugin-auth@18.0.0-next.5
  - @objectstack/rest@18.0.0-next.5
  - @objectstack/account@18.0.0-next.5
  - @objectstack/setup@18.0.0-next.5
  - @objectstack/core@18.0.0-next.5
  - @objectstack/driver-memory@18.0.0-next.5
  - @objectstack/service-i18n@18.0.0-next.5
  - @objectstack/service-realtime@18.0.0-next.5
  - @objectstack/service-storage@18.0.0-next.5
  - @objectstack/types@18.0.0-next.5

## 18.0.0-next.4

### Patch Changes

- Updated dependencies [b2e7870]
- Updated dependencies [6a49efb]
- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [646303e]
- Updated dependencies [e9bc60b]
- Updated dependencies [52ff308]
- Updated dependencies [d1f082d]
- Updated dependencies [f5ef054]
- Updated dependencies [0d34066]
- Updated dependencies [8d3dd6f]
- Updated dependencies [03ac4ec]
- Updated dependencies [b0a1df0]
- Updated dependencies [6e43b7b]
- Updated dependencies [727091c]
- Updated dependencies [f792290]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [d702b18]
- Updated dependencies [a06f0d4]
- Updated dependencies [a06f0d4]
- Updated dependencies [9975c26]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [5a9a80b]
- Updated dependencies [1489952]
- Updated dependencies [aaaeeac]
- Updated dependencies [8eccf51]
- Updated dependencies [8a88901]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [99e9d29]
- Updated dependencies [70cfb12]
- Updated dependencies [aa31569]
- Updated dependencies [8259ea0]
- Updated dependencies [9040945]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [1bf5f6e]
- Updated dependencies [1bf5f6e]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [2bcd406]
- Updated dependencies [2bcd406]
- Updated dependencies [58a2faa]
- Updated dependencies [e74ec56]
- Updated dependencies [58a2faa]
- Updated dependencies [2bcd406]
- Updated dependencies [e74ec56]
- Updated dependencies [af284b0]
- Updated dependencies [cbfa5e4]
- Updated dependencies [14a8bd2]
- Updated dependencies [83dfbc0]
- Updated dependencies [9822b05]
- Updated dependencies [889bf12]
- Updated dependencies [7a8733f]
- Updated dependencies [1e001c7]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [d79dc48]
- Updated dependencies [1173017]
- Updated dependencies [51ad8e4]
- Updated dependencies [ec749fb]
- Updated dependencies [c4526a7]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [370833a]
- Updated dependencies [2f569a9]
- Updated dependencies [69147ab]
- Updated dependencies [3a734e0]
- Updated dependencies [6868514]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [d65826f]
- Updated dependencies [741aa85]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [cf16a0d]
- Updated dependencies [cf540a7]
- Updated dependencies [d8e11b5]
- Updated dependencies [44a5011]
- Updated dependencies [f573976]
- Updated dependencies [2a1e48a]
- Updated dependencies [e22defb]
  - @objectstack/core@18.0.0-next.4
  - @objectstack/plugin-security@18.0.0-next.4
  - @objectstack/plugin-auth@18.0.0-next.4
  - @objectstack/objectql@18.0.0-next.4
  - @objectstack/spec@18.0.0-next.4
  - @objectstack/rest@18.0.0-next.4
  - @objectstack/service-storage@18.0.0-next.4
  - @objectstack/runtime@18.0.0-next.4
  - @objectstack/plugin-hono-server@18.0.0-next.4
  - @objectstack/driver-memory@18.0.0-next.4
  - @objectstack/service-i18n@18.0.0-next.4
  - @objectstack/service-realtime@18.0.0-next.4
  - @objectstack/account@18.0.0-next.4
  - @objectstack/setup@18.0.0-next.4
  - @objectstack/types@18.0.0-next.4

## 18.0.0-next.3

### Patch Changes

- Updated dependencies [b15f8a1]
- Updated dependencies [4216796]
- Updated dependencies [c40a0dd]
- Updated dependencies [60f9baf]
- Updated dependencies [b9dbc3d]
- Updated dependencies [3fed1eb]
- Updated dependencies [a35f7a6]
- Updated dependencies [1eac7ad]
- Updated dependencies [9fcea20]
- Updated dependencies [f606ba2]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [ee0e115]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [0a052e6]
- Updated dependencies [ae0ca66]
- Updated dependencies [23d0bc7]
- Updated dependencies [7428da0]
- Updated dependencies [b55be42]
- Updated dependencies [abb6df0]
- Updated dependencies [0b1179f]
- Updated dependencies [8776119]
- Updated dependencies [f7a5ebe]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9d4fb3c]
- Updated dependencies [c5cf546]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [34b740f]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [0cfd0c4]
- Updated dependencies [ae4dfaf]
- Updated dependencies [099cc9d]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2e15620]
- Updated dependencies [0cb45e9]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [605aa01]
- Updated dependencies [a33f3d5]
- Updated dependencies [d050a8f]
- Updated dependencies [9e797a8]
- Updated dependencies [b25d98a]
- Updated dependencies [75ced06]
- Updated dependencies [5fb8d15]
- Updated dependencies [5c2ac83]
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [aefab7c]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [6dede7a]
- Updated dependencies [62f959d]
- Updated dependencies [c1c0a90]
- Updated dependencies [ab3ba2c]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
- Updated dependencies [cdf3777]
  - @objectstack/spec@18.0.0-next.3
  - @objectstack/service-storage@18.0.0-next.3
  - @objectstack/plugin-security@18.0.0-next.3
  - @objectstack/rest@18.0.0-next.3
  - @objectstack/runtime@18.0.0-next.3
  - @objectstack/objectql@18.0.0-next.3
  - @objectstack/plugin-hono-server@18.0.0-next.3
  - @objectstack/plugin-auth@18.0.0-next.3
  - @objectstack/core@18.0.0-next.3
  - @objectstack/account@18.0.0-next.3
  - @objectstack/setup@18.0.0-next.3
  - @objectstack/driver-memory@18.0.0-next.3
  - @objectstack/service-i18n@18.0.0-next.3
  - @objectstack/service-realtime@18.0.0-next.3
  - @objectstack/types@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- 086fa46: feat(cli,plugin-dev): an app under `os serve` or `DevPlugin` that declares its own `sys_organization` default record page boots, and its page is the only default
  
  Clause-②: yes (widening)
  
  A deployment holds at most one `isDefault: true` record page per object, and a second one is refused at registration with `DEFAULT_RECORD_PAGE_CONFLICT`. `plugin-auth` registers `sys_organization_detail` as the default record page of `sys_organization` unless it is constructed with `registerOrganizationRecordPage: false`. `os serve` and `DevPlugin` construct `AuthPlugin` themselves and never passed that option, so an app served by either one that shipped its own default page for `sys_organization` was refused at boot, with no switch to set.
  
  - **What changes.** Both roots now read the app's own pages before they construct `AuthPlugin`. When the app declares an `isDefault: true` record page for `sys_organization`, they pass `registerOrganizationRecordPage: false`, and the app's page is the only default. When it does not, `plugin-auth`'s page registers as before. There is no new configuration key: the page the author already wrote is the switch. Plugin order and precedence rules play no part.
  - **One rule for both roots.** The reading is `stackDeclaresOrganizationRecordPage(stack, plugins?)`, a new export of `@objectstack/core`. It reads the stack's `pages` (or each package body's, for a multi-package stack) and the bundle of each app plugin already in `plugins`, and judges each page with `defaultRecordPageObject` from `@objectstack/spec/ui`, the reading the registration refusal uses.
  - **The refusal's remedy (`@objectstack/objectql`).** `DEFAULT_RECORD_PAGE_CONFLICT`'s message now says to set `isDefault: false` on one of the two pages, "or compose the deployment without the other package's page". It said to compose the deployment without the other package, which a host cannot do when that package is the platform's auth plugin. The code, the `422` status and the named pages are unchanged.
  - **Nothing to adopt.** An app that ships its own `sys_organization` default record page boots under `os serve` and `DevPlugin` with no further change. A deployment that composes its own kernel still sets `registerOrganizationRecordPage: false` on `AuthPlugin` itself.

### Patch Changes

- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [cb9841a]
- Updated dependencies [584e737]
- Updated dependencies [3d231ba]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [0f05907]
- Updated dependencies [086fa46]
- Updated dependencies [0be162c]
- Updated dependencies [fc1a55a]
- Updated dependencies [249130f]
- Updated dependencies [b1e9280]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [e1cefa5]
- Updated dependencies [1d79556]
- Updated dependencies [c980d11]
- Updated dependencies [0ecac96]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [1692cd1]
- Updated dependencies [0d784da]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [daafae6]
- Updated dependencies [650933e]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [cac0be8]
- Updated dependencies [1f3ac4f]
- Updated dependencies [57994c3]
- Updated dependencies [70d4c06]
- Updated dependencies [989aa48]
- Updated dependencies [23e689d]
- Updated dependencies [19c554d]
- Updated dependencies [5bb9a83]
- Updated dependencies [bc0538a]
- Updated dependencies [d176b0a]
- Updated dependencies [c5dd7fc]
- Updated dependencies [c263588]
- Updated dependencies [7c6b7f4]
- Updated dependencies [4feb2d0]
- Updated dependencies [f7cd580]
- Updated dependencies [c9810dd]
- Updated dependencies [e611e2b]
- Updated dependencies [1ac24f2]
- Updated dependencies [30c33e3]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [cd86e41]
- Updated dependencies [c03077e]
- Updated dependencies [3bc407d]
- Updated dependencies [f77ba41]
- Updated dependencies [395ca21]
- Updated dependencies [76560a1]
- Updated dependencies [9e0945c]
- Updated dependencies [069fd40]
- Updated dependencies [6ee483c]
- Updated dependencies [941c78a]
  - @objectstack/plugin-security@18.0.0-next.2
  - @objectstack/spec@18.0.0-next.2
  - @objectstack/core@18.0.0-next.2
  - @objectstack/rest@18.0.0-next.2
  - @objectstack/runtime@18.0.0-next.2
  - @objectstack/objectql@18.0.0-next.2
  - @objectstack/plugin-auth@18.0.0-next.2
  - @objectstack/service-storage@18.0.0-next.2
  - @objectstack/service-i18n@18.0.0-next.2
  - @objectstack/plugin-hono-server@18.0.0-next.2
  - @objectstack/driver-memory@18.0.0-next.2
  - @objectstack/account@18.0.0-next.2
  - @objectstack/setup@18.0.0-next.2
  - @objectstack/service-realtime@18.0.0-next.2
  - @objectstack/types@18.0.0-next.2

## 18.0.0-next.1

### Patch Changes

- Updated dependencies [dac99c2]
- Updated dependencies [5c9bfb0]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [87e902d]
- Updated dependencies [777eed2]
- Updated dependencies [ed03834]
- Updated dependencies [5f37d36]
- Updated dependencies [8024e12]
- Updated dependencies [1912af4]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [d4aaeaf]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [3490bf5]
- Updated dependencies [920bc12]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [3c1a046]
- Updated dependencies [6f4c518]
- Updated dependencies [08b38cb]
- Updated dependencies [917b1a0]
- Updated dependencies [d9d7edd]
- Updated dependencies [d45d0e9]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [01d5034]
- Updated dependencies [f24574a]
- Updated dependencies [e790cfc]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [09ef77c]
- Updated dependencies [5d3018d]
- Updated dependencies [404fc47]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [572ecfb]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [24e064f]
- Updated dependencies [5e725b8]
- Updated dependencies [6d96721]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [28e294f]
- Updated dependencies [775ed65]
- Updated dependencies [02a691a]
- Updated dependencies [e4ec6ec]
- Updated dependencies [be50633]
- Updated dependencies [325a92e]
  - @objectstack/plugin-security@18.0.0-next.1
  - @objectstack/spec@18.0.0-next.1
  - @objectstack/core@18.0.0-next.1
  - @objectstack/objectql@18.0.0-next.1
  - @objectstack/rest@18.0.0-next.1
  - @objectstack/runtime@18.0.0-next.1
  - @objectstack/plugin-auth@18.0.0-next.1
  - @objectstack/types@18.0.0-next.1
  - @objectstack/service-storage@18.0.0-next.1
  - @objectstack/service-i18n@18.0.0-next.1
  - @objectstack/account@18.0.0-next.1
  - @objectstack/setup@18.0.0-next.1
  - @objectstack/driver-memory@18.0.0-next.1
  - @objectstack/plugin-hono-server@18.0.0-next.1
  - @objectstack/service-realtime@18.0.0-next.1

## 18.0.0-next.0

### Patch Changes

- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [959c209]
- Updated dependencies [c28f317]
- Updated dependencies [17e4425]
- Updated dependencies [7d7943d]
- Updated dependencies [aa71c4d]
- Updated dependencies [19bb55e]
- Updated dependencies [19bb55e]
- Updated dependencies [ba8af87]
- Updated dependencies [99801d8]
- Updated dependencies [2e10c9a]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [48cca4a]
- Updated dependencies [45e206e]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [e7e6544]
- Updated dependencies [cd3d391]
- Updated dependencies [149294c]
- Updated dependencies [990341a]
- Updated dependencies [9646991]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [c8a9783]
- Updated dependencies [9e9e6f9]
- Updated dependencies [2fbe1fd]
- Updated dependencies [60bcfe7]
- Updated dependencies [d112087]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [8c5aa50]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [c7d6037]
- Updated dependencies [240890c]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [a7a48b7]
- Updated dependencies [b88c356]
- Updated dependencies [a3bcbcf]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [1fb274e]
- Updated dependencies [1fb274e]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [f85a83b]
- Updated dependencies [93125ae]
- Updated dependencies [29678f2]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [e67ba80]
- Updated dependencies [c8d06a9]
- Updated dependencies [cdeabec]
- Updated dependencies [4935c66]
- Updated dependencies [c6fe02d]
- Updated dependencies [c6fe02d]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [a543e24]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [6ff6ed6]
- Updated dependencies [2b61f2d]
- Updated dependencies [d0bb78e]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [fe98cc6]
- Updated dependencies [3aa0c7b]
- Updated dependencies [3aa0c7b]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4049cac]
- Updated dependencies [7ebbc01]
- Updated dependencies [4578c56]
- Updated dependencies [fbcbcf1]
- Updated dependencies [fbcbcf1]
- Updated dependencies [c512c25]
- Updated dependencies [ffb31fc]
- Updated dependencies [0b997ea]
- Updated dependencies [3513ac7]
- Updated dependencies [81bd9fa]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [0ee2d15]
- Updated dependencies [a45d5d8]
- Updated dependencies [4f4c4ed]
- Updated dependencies [f6e1d49]
- Updated dependencies [f2626c7]
- Updated dependencies [59d993c]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [e87070e]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [c8c803c]
- Updated dependencies [f05649f]
- Updated dependencies [e030d43]
- Updated dependencies [ca135dc]
- Updated dependencies [e36ee53]
- Updated dependencies [1884948]
- Updated dependencies [8a995b8]
- Updated dependencies [54c3ce1]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [746637e]
- Updated dependencies [00bee27]
- Updated dependencies [fdfdd7e]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [f66c440]
- Updated dependencies [440bed6]
- Updated dependencies [c572fe2]
- Updated dependencies [166a94f]
- Updated dependencies [dd986d8]
- Updated dependencies [b53b949]
- Updated dependencies [b2549a8]
- Updated dependencies [7806a14]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [ce3d0ad]
- Updated dependencies [ce3d0ad]
- Updated dependencies [e148ca9]
- Updated dependencies [557ae7c]
- Updated dependencies [f782f17]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [da989bb]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d303b3e]
- Updated dependencies [018b077]
- Updated dependencies [0fea05f]
- Updated dependencies [86bf9ed]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [25be876]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [18d9990]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [26aa999]
- Updated dependencies [874a38d]
- Updated dependencies [cb3bb93]
- Updated dependencies [ad14957]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [4b7c630]
- Updated dependencies [87cd458]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [1bb1da1]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [615cba8]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [b62260c]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [9859e4e]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [8558668]
- Updated dependencies [322ff1e]
- Updated dependencies [680a86b]
- Updated dependencies [d952358]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [c11b758]
- Updated dependencies [f9ebb7d]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [8532783]
- Updated dependencies [eb20c33]
- Updated dependencies [9432bac]
- Updated dependencies [6373952]
- Updated dependencies [3caae97]
- Updated dependencies [3f69471]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [3fdb92d]
- Updated dependencies [8d8f965]
- Updated dependencies [147a0d1]
- Updated dependencies [21914c3]
- Updated dependencies [1959aac]
- Updated dependencies [e1deaef]
- Updated dependencies [117817e]
- Updated dependencies [4663801]
- Updated dependencies [d294951]
- Updated dependencies [0cbfb7c]
- Updated dependencies [7f2f081]
- Updated dependencies [4267484]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [a22e67b]
- Updated dependencies [62ce45d]
- Updated dependencies [c5b43b6]
- Updated dependencies [6662e3f]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [0aef788]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [c4b84ad]
- Updated dependencies [252a582]
- Updated dependencies [abf8655]
- Updated dependencies [f931e76]
- Updated dependencies [0511341]
- Updated dependencies [a3d47c2]
- Updated dependencies [21c8644]
- Updated dependencies [dfb3ba2]
- Updated dependencies [e5f9f01]
- Updated dependencies [3d6392f]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [8311650]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
  - @objectstack/spec@18.0.0-next.0
  - @objectstack/runtime@18.0.0-next.0
  - @objectstack/plugin-security@18.0.0-next.0
  - @objectstack/objectql@18.0.0-next.0
  - @objectstack/plugin-auth@18.0.0-next.0
  - @objectstack/core@18.0.0-next.0
  - @objectstack/rest@18.0.0-next.0
  - @objectstack/service-realtime@18.0.0-next.0
  - @objectstack/service-storage@18.0.0-next.0
  - @objectstack/types@18.0.0-next.0
  - @objectstack/plugin-hono-server@18.0.0-next.0
  - @objectstack/account@18.0.0-next.0
  - @objectstack/setup@18.0.0-next.0
  - @objectstack/driver-memory@18.0.0-next.0
  - @objectstack/service-i18n@18.0.0-next.0

## 17.7.0

### Patch Changes

- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [c205b6c]
- Updated dependencies [db0cf22]
- Updated dependencies [ad7c351]
- Updated dependencies [e901c27]
- Updated dependencies [a387354]
- Updated dependencies [f6b7520]
- Updated dependencies [36e4647]
- Updated dependencies [93a54b8]
- Updated dependencies [f623e2f]
- Updated dependencies [6091136]
- Updated dependencies [e3ad492]
- Updated dependencies [96a9719]
- Updated dependencies [41a3c8d]
- Updated dependencies [c52c49d]
- Updated dependencies [cfa4d74]
- Updated dependencies [99589f9]
- Updated dependencies [36ad321]
- Updated dependencies [dcc5ef4]
- Updated dependencies [748b240]
- Updated dependencies [9b7a0ef]
- Updated dependencies [50e1c65]
- Updated dependencies [713b0fa]
- Updated dependencies [5a9292e]
- Updated dependencies [30af17e]
- Updated dependencies [1878ef9]
- Updated dependencies [7aab759]
- Updated dependencies [1c52a5e]
- Updated dependencies [97239c3]
- Updated dependencies [c2cd651]
- Updated dependencies [99e1912]
- Updated dependencies [7ebb543]
- Updated dependencies [3911901]
- Updated dependencies [222ecc2]
- Updated dependencies [04f0cc4]
- Updated dependencies [1fd5664]
- Updated dependencies [3937ad2]
- Updated dependencies [3a6d92f]
- Updated dependencies [7526058]
- Updated dependencies [53fd35e]
- Updated dependencies [23365ea]
- Updated dependencies [32d5769]
- Updated dependencies [ceb4a93]
- Updated dependencies [16eefc6]
- Updated dependencies [ee75aae]
- Updated dependencies [6e33b67]
- Updated dependencies [1d0600b]
- Updated dependencies [ab52182]
- Updated dependencies [57cc695]
- Updated dependencies [db3fee3]
- Updated dependencies [4c8363f]
- Updated dependencies [49524f6]
- Updated dependencies [9f13c94]
- Updated dependencies [9f13c94]
- Updated dependencies [d956910]
- Updated dependencies [6d67ad5]
- Updated dependencies [ca0dfb6]
- Updated dependencies [8b123c0]
- Updated dependencies [45efcfa]
- Updated dependencies [45efcfa]
- Updated dependencies [6d728b8]
- Updated dependencies [6d728b8]
- Updated dependencies [c9c555a]
- Updated dependencies [b206403]
- Updated dependencies [68c5ab7]
- Updated dependencies [520f66f]
- Updated dependencies [b793010]
- Updated dependencies [5555047]
- Updated dependencies [5555047]
- Updated dependencies [85e29b8]
- Updated dependencies [aa46322]
- Updated dependencies [100c394]
- Updated dependencies [2f837a5]
- Updated dependencies [abe8f28]
- Updated dependencies [72217cd]
- Updated dependencies [72af58c]
- Updated dependencies [1289925]
- Updated dependencies [958cfe2]
- Updated dependencies [ced3e1a]
- Updated dependencies [7d674df]
- Updated dependencies [3f1bc81]
- Updated dependencies [72f3c74]
- Updated dependencies [529d971]
- Updated dependencies [16d241a]
- Updated dependencies [4331a6b]
- Updated dependencies [83b3d32]
- Updated dependencies [a7ab047]
- Updated dependencies [f9a8eb8]
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [bd70706]
- Updated dependencies [1ac7308]
- Updated dependencies [10454b3]
- Updated dependencies [aa0d4b9]
- Updated dependencies [5d0e4e2]
- Updated dependencies [9e9d693]
- Updated dependencies [5c9138b]
- Updated dependencies [045b946]
- Updated dependencies [6ec54f0]
- Updated dependencies [316be32]
- Updated dependencies [a1ca156]
- Updated dependencies [6946f2f]
- Updated dependencies [98eb3b9]
- Updated dependencies [5b5e83f]
- Updated dependencies [417443e]
- Updated dependencies [be55fd2]
- Updated dependencies [a2aadab]
- Updated dependencies [8843505]
- Updated dependencies [234d1d8]
- Updated dependencies [fe10172]
- Updated dependencies [83e2fee]
- Updated dependencies [5259a35]
- Updated dependencies [ed15448]
- Updated dependencies [9d91f58]
- Updated dependencies [9059082]
- Updated dependencies [309224d]
- Updated dependencies [c7a60e1]
- Updated dependencies [e83c9f6]
- Updated dependencies [3eb38ae]
- Updated dependencies [33f9791]
- Updated dependencies [1c3a4d9]
- Updated dependencies [025008a]
- Updated dependencies [50b5e03]
- Updated dependencies [045f764]
- Updated dependencies [75ddcd1]
- Updated dependencies [2df3d13]
- Updated dependencies [07bf21f]
- Updated dependencies [6fb7115]
- Updated dependencies [53021e3]
- Updated dependencies [26d710e]
- Updated dependencies [a0176ef]
- Updated dependencies [c9be1f1]
- Updated dependencies [149153c]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [833d57c]
- Updated dependencies [607463d]
- Updated dependencies [088428f]
- Updated dependencies [cab6396]
- Updated dependencies [f5b8e29]
- Updated dependencies [e864db5]
- Updated dependencies [41a1135]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [5e0b489]
- Updated dependencies [07c842d]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [dcb11c2]
- Updated dependencies [0728cbf]
- Updated dependencies [e6dc7a2]
- Updated dependencies [faf8dce]
- Updated dependencies [f243a29]
- Updated dependencies [d16b9fb]
- Updated dependencies [131b937]
- Updated dependencies [13a22d0]
- Updated dependencies [753e7a1]
- Updated dependencies [80f9f7e]
- Updated dependencies [bab7685]
- Updated dependencies [fb69825]
- Updated dependencies [48eb9c1]
- Updated dependencies [8832655]
- Updated dependencies [100f68b]
- Updated dependencies [8963dbf]
- Updated dependencies [1354e7b]
- Updated dependencies [1cbe165]
- Updated dependencies [3c7785d]
- Updated dependencies [6dd99b8]
- Updated dependencies [568dc0b]
- Updated dependencies [15fe567]
- Updated dependencies [0bddffd]
- Updated dependencies [7e0066a]
  - @objectstack/spec@17.7.0
  - @objectstack/runtime@17.7.0
  - @objectstack/core@17.7.0
  - @objectstack/driver-memory@17.7.0
  - @objectstack/service-storage@17.7.0
  - @objectstack/plugin-security@17.7.0
  - @objectstack/objectql@17.7.0
  - @objectstack/types@17.7.0
  - @objectstack/plugin-auth@17.7.0
  - @objectstack/rest@17.7.0
  - @objectstack/plugin-hono-server@17.7.0
  - @objectstack/account@17.7.0
  - @objectstack/setup@17.7.0
  - @objectstack/service-i18n@17.7.0
  - @objectstack/service-realtime@17.7.0

## 17.6.0

### Patch Changes

- 49d2a24: The `verify --rls` report and messages, the dev plugin's tenancy and no-auth messages and the Hono server's no-API warning no longer cite tracker numbers; each one states the decision behind it in words
  
  Clause-②: no
  
  Strings these three packages show to operators, and print in verification reports, sent the reader to an issue-tracker number for the reason behind them. The number goes; where the sentence did not already say what was decided, it now does.
  
  - `@objectstack/verify`, the `objectstack verify --rls` report: the header reads `=== objectstack verify (RLS / cross-owner by-id-write invariant) — <app> ===`, and the position-persona line reads `── position personas (each holds one declared position and nothing else) — N of M declared position(s) probed`.
  - `@objectstack/verify`, an `rls-hole` verdict's detail: it says the by-id write bypassed RLS, and that a caller that cannot read a record must not be able to write it.
  - `@objectstack/verify`, the refusal when the RLS probe persona cannot be provisioned (no ObjectQL engine): it says a by-id write that bypasses RLS is what becomes unreachable. The matching position-persona refusal drops its citation.
  - `@objectstack/verify`, the records the probe writes: the probe permission set's row-level-security policy description, the probe `sys_permission_set` row's description and the position persona's `sys_user_position` reason drop their citations. Each already said what it is for.
  - `@objectstack/verify`, the `bootStack` refusal for `multiTenant: true` when the app does not declare `@objectstack/organizations`: the citation beside "a package merely reachable through NODE_PATH or a hoisted workspace store is not accepted" goes.
  - `@objectstack/plugin-dev`, the `REST API NOT enabled` warning for a stack that mounts no auth: it says anonymous access to object data is always denied, with no setting that turns that off.
  - `@objectstack/plugin-dev`, the two refusals for an `OrganizationsPlugin` that refused to be constructed or failed to initialize: they drop their citations. Each already says `OS_ALLOW_DEGRADED_TENANCY` covers only an absent multi-org runtime, not a present one that declined.
  - `@objectstack/plugin-hono-server`, the boot warning for a server with no data or discovery API mounted: it drops its citation. It already says the plugin is a transport adapter that serves neither.
  
  Text only: no status, error code, exit code, route, field, export, verdict or count moves. A log filter or script that matched the old text (for example the report header's `RLS / #NNNN` spelling) needs the new spelling.
- f7c6d65: Provenance comments in `@objectstack/plugin-dev` were re-anchored
  
  Comment and docblock lines under `src/` that cited tracker numbers which no
  longer resolve on GitHub now cite the commit in this repository's history that
  decided the matter, and say in their own words what was decided. Comments
  only: no service, boot-log line, warning text, type, export or runtime
  behaviour changes.
- Updated dependencies [e5c7d07]
- Updated dependencies [e5c7d07]
- Updated dependencies [e5c7d07]
- Updated dependencies [6f1f1c1]
- Updated dependencies [addbbf0]
- Updated dependencies [93d4e0e]
- Updated dependencies [88b484e]
- Updated dependencies [9905e61]
- Updated dependencies [f11b5f2]
- Updated dependencies [0cb72cf]
- Updated dependencies [c1d8051]
- Updated dependencies [a918fe7]
- Updated dependencies [41dcf11]
- Updated dependencies [c46279f]
- Updated dependencies [688ddef]
- Updated dependencies [b1aab1e]
- Updated dependencies [274e162]
- Updated dependencies [05a7547]
- Updated dependencies [0efbdc3]
- Updated dependencies [c8dd8dd]
- Updated dependencies [03cdb9a]
- Updated dependencies [15b586d]
- Updated dependencies [542670d]
- Updated dependencies [e73ee2d]
- Updated dependencies [e73ee2d]
- Updated dependencies [92fe081]
- Updated dependencies [c4c68ca]
- Updated dependencies [d78a0bd]
- Updated dependencies [5363e2d]
- Updated dependencies [7001918]
- Updated dependencies [c876a74]
- Updated dependencies [f1e921a]
- Updated dependencies [7a1faf1]
- Updated dependencies [c9d234c]
- Updated dependencies [5a23096]
- Updated dependencies [a94f3ba]
- Updated dependencies [3fbf3ca]
- Updated dependencies [eb4b17c]
- Updated dependencies [24d521e]
- Updated dependencies [b785c3b]
- Updated dependencies [97005ae]
- Updated dependencies [2473e26]
- Updated dependencies [3a89d45]
- Updated dependencies [c96beb2]
- Updated dependencies [6e3aa75]
- Updated dependencies [f379f57]
- Updated dependencies [889139c]
- Updated dependencies [05cb2bc]
- Updated dependencies [3f45b6c]
- Updated dependencies [7510663]
- Updated dependencies [4bf4e7e]
- Updated dependencies [4d04b6b]
- Updated dependencies [9a4b2bb]
- Updated dependencies [9b384f6]
- Updated dependencies [a6866da]
- Updated dependencies [1a75e39]
- Updated dependencies [67c1b11]
- Updated dependencies [72f8c38]
- Updated dependencies [cd901d7]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [89801cd]
- Updated dependencies [1ab9892]
- Updated dependencies [fbec216]
- Updated dependencies [35587f7]
- Updated dependencies [cd6d8a5]
- Updated dependencies [ace770d]
- Updated dependencies [7184436]
- Updated dependencies [ed54768]
- Updated dependencies [d3f88fa]
- Updated dependencies [99786f9]
- Updated dependencies [63bfe69]
- Updated dependencies [96e7244]
- Updated dependencies [4b45afa]
- Updated dependencies [1940afd]
- Updated dependencies [4f83db5]
- Updated dependencies [f5c7b2c]
- Updated dependencies [6afccda]
- Updated dependencies [671d4c1]
- Updated dependencies [bbcd20c]
- Updated dependencies [165c1d4]
- Updated dependencies [d7b9817]
- Updated dependencies [f80e2a6]
- Updated dependencies [22e584c]
- Updated dependencies [c8111a5]
- Updated dependencies [c8111a5]
- Updated dependencies [7afdc5c]
- Updated dependencies [9ad6544]
- Updated dependencies [c9c182e]
- Updated dependencies [4b4ee88]
- Updated dependencies [4b4ee88]
- Updated dependencies [e47355b]
- Updated dependencies [b9087d7]
- Updated dependencies [f115b1f]
- Updated dependencies [7c5a311]
- Updated dependencies [49d2a24]
- Updated dependencies [f10d802]
- Updated dependencies [856321f]
- Updated dependencies [76bd58f]
- Updated dependencies [6b004c0]
- Updated dependencies [93e9e42]
- Updated dependencies [157baa7]
- Updated dependencies [ca5408c]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [793fb83]
- Updated dependencies [8fec76a]
- Updated dependencies [ceee88f]
- Updated dependencies [8460592]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [dcd3309]
- Updated dependencies [f6ccca4]
- Updated dependencies [95fed33]
- Updated dependencies [26437ae]
- Updated dependencies [33b6e8b]
- Updated dependencies [cb4c31d]
- Updated dependencies [05be352]
- Updated dependencies [d67b942]
- Updated dependencies [f8178ff]
- Updated dependencies [d1633f3]
- Updated dependencies [32d3b3c]
- Updated dependencies [8f78495]
- Updated dependencies [a3dc817]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [31c3996]
- Updated dependencies [95555e7]
- Updated dependencies [657b6b7]
- Updated dependencies [a29a0ea]
- Updated dependencies [de8cd58]
- Updated dependencies [83480c6]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [e161ad3]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
- Updated dependencies [c35436c]
- Updated dependencies [58a77db]
- Updated dependencies [a9d36d5]
- Updated dependencies [b3d7a70]
- Updated dependencies [514001a]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [a11faee]
- Updated dependencies [2c1cef3]
- Updated dependencies [27c0cf3]
- Updated dependencies [097ef80]
- Updated dependencies [70dae53]
- Updated dependencies [f20f669]
- Updated dependencies [2bddb19]
- Updated dependencies [bafb8c9]
- Updated dependencies [9c8b65a]
- Updated dependencies [665cab3]
- Updated dependencies [665cab3]
- Updated dependencies [45ce12a]
- Updated dependencies [682873d]
- Updated dependencies [1bd14c9]
- Updated dependencies [432c8ab]
- Updated dependencies [62b90d7]
- Updated dependencies [cb45469]
- Updated dependencies [7a606a9]
- Updated dependencies [f3b16fc]
- Updated dependencies [d6d6e87]
- Updated dependencies [df1feae]
- Updated dependencies [ef96c9e]
- Updated dependencies [336e191]
- Updated dependencies [336e191]
- Updated dependencies [454bbb6]
- Updated dependencies [9bdc6d3]
- Updated dependencies [24c554d]
- Updated dependencies [f0cc16e]
- Updated dependencies [55012df]
- Updated dependencies [3dc33b2]
- Updated dependencies [9969228]
- Updated dependencies [95e24b0]
- Updated dependencies [1a4c7f8]
- Updated dependencies [c7396f1]
- Updated dependencies [434c6c7]
- Updated dependencies [4b59a38]
- Updated dependencies [d2bc644]
- Updated dependencies [cfa9315]
- Updated dependencies [0803a8b]
- Updated dependencies [0d42104]
- Updated dependencies [a3d7588]
- Updated dependencies [b8191f7]
- Updated dependencies [315888d]
- Updated dependencies [01e78dc]
- Updated dependencies [1741c5d]
- Updated dependencies [04b202e]
- Updated dependencies [a186aea]
- Updated dependencies [3711e0b]
- Updated dependencies [a8acee2]
- Updated dependencies [a51920f]
- Updated dependencies [0f6dcac]
- Updated dependencies [682873f]
- Updated dependencies [2123fcc]
- Updated dependencies [00f045d]
  - @objectstack/rest@17.6.0
  - @objectstack/plugin-security@17.6.0
  - @objectstack/spec@17.6.0
  - @objectstack/objectql@17.6.0
  - @objectstack/core@17.6.0
  - @objectstack/service-realtime@17.6.0
  - @objectstack/driver-memory@17.6.0
  - @objectstack/runtime@17.6.0
  - @objectstack/plugin-auth@17.6.0
  - @objectstack/service-storage@17.6.0
  - @objectstack/types@17.6.0
  - @objectstack/plugin-hono-server@17.6.0
  - @objectstack/account@17.6.0
  - @objectstack/setup@17.6.0
  - @objectstack/service-i18n@17.6.0

## 17.5.0

### Minor Changes

- a9fb83e: fix(core,runtime,plugin-dev,plugin-security): a release artifact whose `packages` is `null` is refused as malformed, never read as absent (#19926)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing authorable moves: no spec key, Zod schema, export, config field or stored metadata shape is added, removed, renamed or re-spelled. ObjectStackDefinitionSchema already refused packages null, and so did composeStacks with two or more inputs, so an authored stack that passed its schema reads exactly as before; what narrows is the runtime readers' behaviour on an artifact that bypassed that parse, and objectstack migrate meta has no document to rewrite for it. -->
  
  **BREAKING** — an accept-set narrowing on a value the schema already refuses, shipped as `minor` under the launch-window convention (`check-changeset-no-major` refuses `major` until GA; breaking-ness is carried by this banner and the ADR-0087 disposition above, not by the level).
  
  `ObjectStackDefinitionSchema.packages` is `z.array(ArtifactPackageSchema).optional()`, and `.optional()` admits `undefined`, not `null`. The schema refused `packages: null` (`invalid_type`), and `composeStacks` refused it with two or more inputs (`STACK_SCHEMA_INVALID`, `status: 422`). The runtime readers below read it as absent instead: a single-package artifact whose own top level is the one package body. Those readers now follow the declaration. An absent `packages` is `undefined` and nothing else; `null` is one of the present, non-array values the rule beside `AssembledPackageBodySchema` calls malformed, like `{}`, `0` or `'x'`, and it is refused with the same envelope: `INVALID_ARTIFACT_PACKAGES`, `status: 422`. No error code is added.
  
  - **`@objectstack/core`**: `resolveArtifactPackageOrder` refuses `packages: null` where it returned `[artifact]`. The refusal message names the value `null`, not `object`. The resolver's callers that hand it the whole artifact raise the refusal: the kernel `manifest` service's `register()` (`ObjectQLPlugin`) and `@objectstack/verify`'s collection reader for a collection the stack's top level does not carry.
  - **`@objectstack/runtime`**: `resolveArtifactCollections` drops `null` from its absent branch, so `AppPlugin`, `createStandaloneStack`, `loadArtifactBundle`'s runtime-module merge and `resolveProjectDatabaseUrl` answer a `packages: null` artifact exactly as they already answer `packages: {}`. `carriedPackageIds`, and `resolveArtifactGrantBinding` for an artifact whose `grantedPermissions` is a record, read the package list through the core resolver and raise its refusal too.
  - **`@objectstack/plugin-dev`**: the i18n detector's private absent guard moves in lockstep with the resolver's absent branch, so `devI18nPluginOptions` reaches the resolver and raises its refusal when the `i18n` config (on the stack or its `manifest`), a non-empty `manifest.translations` and a non-empty top-level `translations` do not answer first. `DevPlugin` keeps its posture: it reports the metadata defect on its `error` line and boots on the in-memory i18n fallback.
  - **`@objectstack/plugin-security`**: `appSecurityPluginOptions` has no guard of its own and raises the resolver's refusal for `packages: null`.
  - **What does not change**: the schema; an absent `packages` (no key, or an explicit `undefined`), which still returns the caller's own object by identity; a well-formed `packages[]`; and `composeStacks` with a single input, which still returns that input by identity.
  
  No in-repo producer writes `packages: null`, and `os build` and `os validate` refuse it at the schema before any reader runs. For a single-package artifact, leave the `packages` key out.

### Patch Changes

- dc9e29b: `DevPlugin`'s boot posture on a malformed stack is now written down: dev boot tolerates and reports; refusing belongs to the production doors, which are not uniform about it (#15292).
  
  Clause-②: no
  
  No behaviour changes. `DevPlugin` already degraded a stack the platform would reject, and the posture — ruled, not invented here — is that it should: the contract refuses at the production door, while the developer's inner loop tolerates incomplete input and never hides it. Metadata that is incomplete halfway through an edit is the normal state of a project under active development, so refusing at dev boot would charge the cost to the only user group this plugin exists for, for a consistency the production doors already provide. What was missing was the written posture and one load-bearing correction to it.
  
  - **The two branches are not one defect handled two ways.** `new AppPlugin(stack)` reads `manifest.id` / `manifest.name` and nothing else, so a malformed `packages[]` passes the constructor untouched and is refused one branch later: `AppPlugin.init()`'s LAST statement hands the bundle to the `manifest` service, whose `register()` calls `resolveArtifactPackageOrder` unguarded, and `DevPlugin`'s child-`init()` loop degrades that refusal to an `error` line. The lazy `collections` getter is not on that path at all — it is not read during `init()`, and its first read is in `AppPlugin.start()`, where it reaches the same refusal on the same bytes. Both in-file comments that named the constructor as the stack's parse door (*"a malformed stack throws HERE"*, and §3b's *"twenty lines above, `new AppPlugin(...)` parses the SAME object"*) overclaim for that reason, and both are corrected in this PR.
  - **The two malformations are exact complements, measured with a lit control.** An app payload with no `manifest.id` / `manifest.name` throws from the constructor (a bare `Error`, no ADR-0112 `code` / `status`) and is invisible to the package-list parse; a `packages[]` entry that is not a package entry (ADR-0130 D4) is invisible to the constructor and refused by the parse as `INVALID_ARTIFACT_PACKAGE_ENTRY` / `422`. A stack carrying neither is silent on both. So a clean boot past one branch is no evidence about the other — which is why the division is now documented rather than left to be re-derived.
  - **Tolerating is not hiding.** The posture's second half is that a boot which skipped something is never byte-identical to a healthy one: a silent degrade lets an author, or a coding agent, read "it started" as "I wrote it correctly".
  - **The production doors are not uniform, and every carrier now says so.** A malformed `packages[]` fails `ObjectStackDefinitionSchema` — `packages: z.array(ArtifactPackageSchema)`, the SAME entry schema the runtime parse uses — and both `os validate` and `os build` parse the lowered stack against it and exit 1 (`validate.ts` step 2; `compile.ts` step 3). `lowerCallables` passes a non-`{ manifest: object }` entry through untouched, so the verdict transfers to what the CLI actually parses. An app payload with no `manifest.id` parses green at BOTH: `os validate` reports it only as the structural advisory *"Missing manifest.id — required for deployment"*, which fails only under `--strict` (both exit faces read one `warnings` list — the `--json` ternary and the text face's `if (flags.strict)` block), and `os compile` "never computes them at all" in its own words, so `os build` is silent on it. The flat "`os validate` / build / publish refuse" overstated BOTH doors for that half, and `publish` is simply not a door this card measured, so it is no longer claimed.
  - **What ships**: the `DevPlugin` docblock (which reaches the published `dist/*.d.ts`), the two in-file comments named above, and `content/docs/plugins/packages.mdx`, plus a test pinning the posture, its division and the init-time path the refusal actually takes. The wording of the malformed-metadata diagnostic itself is deliberately not pinned — that text is a sibling change.
- 35e549b: `DevPlugin` now loads `@objectstack/setup` and `@objectstack/account` through literal `import('…')` specifiers, like every other declared dependency it loads, instead of one variable specifier shared by a loop (#20376).
  
  Clause-②: no
  
  - **What was wrong.** The setup / account app-package loop imported `spec[0]`. A variable specifier cannot be resolved when the file is transformed. Under vitest, every `DevPlugin.init()` in a test therefore made two round trips to the main test process, even with both packages mocked, inside every clocked test window that boots `DevPlugin`. The main process is shared by the whole run, so on a busy CI shard those round trips wait on other files' work, against this package's 5000 ms test budget.
  - **What changes.** Each loop entry carries its own literal loader. The `try` / `catch` and the absent-package report around each load are unchanged: a missing package is still logged as, for example, `✘ @objectstack/setup not installed — skipping its app`, and a present one that fails is still reported as present-but-failed.
  - **Unchanged.** Nothing an author or operator configures or sees changes. Both packages were already declared dependencies of `@objectstack/plugin-dev`, and both the ESM and the CJS build keep a native `import("…")` for each.
- 50bc9c7: Operator-facing text no longer tells an open-source install that multi-organization
  operation requires a subscription.
  
  ADR-0132 moved the `org-scoping` registrar into open core — `@objectstack/organizations`
  is Apache-2.0, carries no licence check, and declares both walled postures (`group` and
  `isolated`) as its own constant. The messages an operator actually reads had not followed:
  
  - `os serve`'s install remedy for a walled posture ended "this runtime is closed-source and
    is NOT on the public npm registry ... Without one this bullet is not followable" — it now
    says the runtime is Apache-2.0 and on the public registry, and notes that a commercial
    deployment resolves the same package name to its own private, licence-gated build.
  - The `isolated` posture hint rendered by `os serve` and `os doctor` no longer calls the
    runtime "enterprise".
  - `os verify`'s `--org-scoped` flag description drops the same word.
  - The dev stack's degraded-tenancy warning and its stage-2 mount refusal no longer describe
    the package as the enterprise runtime.
  
  Text only — no control flow, no identifiers, no behaviour change.
- Updated dependencies [863c7c4]
- Updated dependencies [0f95f43]
- Updated dependencies [825d70f]
- Updated dependencies [6057357]
- Updated dependencies [a60e04d]
- Updated dependencies [7f62536]
- Updated dependencies [abc4b83]
- Updated dependencies [7382c5d]
- Updated dependencies [ea2940d]
- Updated dependencies [7d0f911]
- Updated dependencies [48f5200]
- Updated dependencies [245f360]
- Updated dependencies [d0f1845]
- Updated dependencies [9dcdb77]
- Updated dependencies [fdeeea0]
- Updated dependencies [6175da8]
- Updated dependencies [0283cb9]
- Updated dependencies [324968e]
- Updated dependencies [3a5eaea]
- Updated dependencies [3c48234]
- Updated dependencies [7843663]
- Updated dependencies [08b213e]
- Updated dependencies [ce57857]
- Updated dependencies [2d81e39]
- Updated dependencies [744a0a3]
- Updated dependencies [c7d4825]
- Updated dependencies [4844840]
- Updated dependencies [fe71032]
- Updated dependencies [74eaab8]
- Updated dependencies [0b788da]
- Updated dependencies [f7a3495]
- Updated dependencies [97f4f8c]
- Updated dependencies [482d34d]
- Updated dependencies [7a25a3e]
- Updated dependencies [839d1b0]
- Updated dependencies [ee6fbd7]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [4f1a56b]
- Updated dependencies [f39ea95]
- Updated dependencies [6059b29]
- Updated dependencies [89a652b]
- Updated dependencies [88a072e]
- Updated dependencies [d4a1a28]
- Updated dependencies [baf9745]
- Updated dependencies [3d8779d]
- Updated dependencies [0bd7dae]
- Updated dependencies [d34f9b6]
- Updated dependencies [57343f7]
- Updated dependencies [271d6bb]
- Updated dependencies [1e20f81]
- Updated dependencies [38472ce]
- Updated dependencies [8b48903]
- Updated dependencies [2d235bc]
- Updated dependencies [4af758d]
- Updated dependencies [aaacf1d]
- Updated dependencies [6548118]
- Updated dependencies [9dacf61]
- Updated dependencies [146c291]
- Updated dependencies [4db1bf1]
- Updated dependencies [e0e4a56]
- Updated dependencies [7aae005]
- Updated dependencies [bdb247d]
- Updated dependencies [d5c91dd]
- Updated dependencies [63b6818]
- Updated dependencies [c9246fa]
- Updated dependencies [0e51278]
- Updated dependencies [48203ff]
- Updated dependencies [cea85fd]
- Updated dependencies [ada2869]
- Updated dependencies [d88a47d]
- Updated dependencies [2f1a6f6]
- Updated dependencies [23fc5d6]
- Updated dependencies [2d34f32]
- Updated dependencies [7b1e4a4]
- Updated dependencies [d7c0241]
- Updated dependencies [9e3c485]
- Updated dependencies [e1796ad]
- Updated dependencies [8271c81]
- Updated dependencies [1a25f4a]
- Updated dependencies [c9eb773]
- Updated dependencies [fbc12be]
- Updated dependencies [ec2ede0]
- Updated dependencies [4342c99]
- Updated dependencies [132dd13]
- Updated dependencies [d285bf0]
- Updated dependencies [dfeba25]
- Updated dependencies [9059a94]
- Updated dependencies [0a88a80]
- Updated dependencies [2c1011b]
- Updated dependencies [12bb672]
- Updated dependencies [97233b9]
- Updated dependencies [c199772]
- Updated dependencies [f5a7250]
- Updated dependencies [1a2bb9e]
- Updated dependencies [c54d8d6]
- Updated dependencies [eea7ccc]
- Updated dependencies [eea7ccc]
- Updated dependencies [097d268]
- Updated dependencies [182bbde]
- Updated dependencies [5ce3705]
- Updated dependencies [24d622b]
- Updated dependencies [0252320]
- Updated dependencies [2eb4724]
- Updated dependencies [e04a0af]
- Updated dependencies [6b97a20]
- Updated dependencies [e7ff9c2]
- Updated dependencies [75237a9]
- Updated dependencies [920f887]
- Updated dependencies [310760d]
- Updated dependencies [2b6a207]
- Updated dependencies [497655f]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
- Updated dependencies [2b08a72]
- Updated dependencies [758ac40]
- Updated dependencies [6d2571f]
- Updated dependencies [2bf6ef1]
- Updated dependencies [092d460]
- Updated dependencies [09e16a5]
- Updated dependencies [98bd798]
- Updated dependencies [cbcae14]
- Updated dependencies [8261ff7]
- Updated dependencies [24489f1]
- Updated dependencies [fc28c1d]
- Updated dependencies [6d64785]
- Updated dependencies [00c332b]
- Updated dependencies [b3b43b6]
- Updated dependencies [d93400f]
- Updated dependencies [b1d3945]
- Updated dependencies [134b410]
- Updated dependencies [84e6b05]
- Updated dependencies [cb1f274]
- Updated dependencies [5c28cc7]
- Updated dependencies [b0eb9a5]
- Updated dependencies [17005cc]
- Updated dependencies [e233db9]
- Updated dependencies [176b035]
- Updated dependencies [b5cbfef]
- Updated dependencies [d438b3a]
- Updated dependencies [a83dbb6]
- Updated dependencies [d3a2331]
- Updated dependencies [51297e9]
- Updated dependencies [2d892dd]
- Updated dependencies [156792e]
- Updated dependencies [5ba2ec3]
- Updated dependencies [4d2008c]
- Updated dependencies [abb01f1]
- Updated dependencies [cf39b83]
- Updated dependencies [e64ae15]
- Updated dependencies [02bdeaa]
- Updated dependencies [66abef3]
- Updated dependencies [25c9a83]
- Updated dependencies [ee5812a]
- Updated dependencies [68fea8b]
- Updated dependencies [c049e74]
- Updated dependencies [bb9794a]
- Updated dependencies [d402e32]
- Updated dependencies [63a8eb4]
- Updated dependencies [9a910c4]
- Updated dependencies [adabccf]
- Updated dependencies [340b6dc]
- Updated dependencies [fe0ae5c]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [6e4024c]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [922c755]
- Updated dependencies [74832b6]
- Updated dependencies [c17ff70]
- Updated dependencies [df1b275]
- Updated dependencies [1aa5026]
- Updated dependencies [ef67b47]
- Updated dependencies [877dc03]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [21b7c12]
- Updated dependencies [74327d3]
- Updated dependencies [627382b]
- Updated dependencies [a675ad4]
- Updated dependencies [0b31d90]
- Updated dependencies [5941246]
- Updated dependencies [4efb988]
- Updated dependencies [8015dc8]
- Updated dependencies [4b58dcf]
- Updated dependencies [c23cfb3]
- Updated dependencies [559041d]
- Updated dependencies [e0d0553]
- Updated dependencies [5100c42]
- Updated dependencies [596090e]
- Updated dependencies [5380daa]
- Updated dependencies [00b38d7]
- Updated dependencies [47a9002]
- Updated dependencies [7056ca5]
- Updated dependencies [731f020]
- Updated dependencies [5eebc9e]
- Updated dependencies [72c1640]
- Updated dependencies [5e5ec9f]
- Updated dependencies [170fd83]
- Updated dependencies [1f05ea4]
- Updated dependencies [922923b]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [e6c34f6]
- Updated dependencies [062f5cd]
- Updated dependencies [0318faf]
- Updated dependencies [ef256e6]
- Updated dependencies [5d8319f]
- Updated dependencies [43f4766]
- Updated dependencies [4fef271]
- Updated dependencies [8e8ea99]
- Updated dependencies [a484966]
- Updated dependencies [2767af8]
- Updated dependencies [021755a]
- Updated dependencies [b929e0a]
- Updated dependencies [dbd4744]
- Updated dependencies [14a762f]
- Updated dependencies [b146102]
- Updated dependencies [215840f]
- Updated dependencies [75c0dac]
- Updated dependencies [9bb059d]
- Updated dependencies [07c6f82]
- Updated dependencies [502f179]
- Updated dependencies [f20fe29]
- Updated dependencies [362035c]
- Updated dependencies [7e0bfce]
- Updated dependencies [c120dbd]
- Updated dependencies [32b5831]
- Updated dependencies [875e9ad]
- Updated dependencies [74554a3]
- Updated dependencies [e56112c]
- Updated dependencies [aeaaa44]
- Updated dependencies [43460b9]
- Updated dependencies [13d5294]
- Updated dependencies [44a2332]
- Updated dependencies [f34dda6]
- Updated dependencies [488f4f5]
- Updated dependencies [15f9284]
- Updated dependencies [a4ca69a]
- Updated dependencies [1ff3a8f]
- Updated dependencies [61dd96f]
- Updated dependencies [b971924]
- Updated dependencies [2b321a4]
- Updated dependencies [6afa59d]
- Updated dependencies [e37ea4d]
- Updated dependencies [8f6d831]
- Updated dependencies [fa29803]
- Updated dependencies [b01bdbc]
- Updated dependencies [adbdbc5]
- Updated dependencies [6cc8dcd]
- Updated dependencies [ba77509]
- Updated dependencies [c02fa12]
- Updated dependencies [408ca2e]
- Updated dependencies [ec292cf]
- Updated dependencies [dc0ab6a]
- Updated dependencies [19e58e2]
- Updated dependencies [7e1b048]
- Updated dependencies [342808c]
- Updated dependencies [b3615f1]
- Updated dependencies [0b4022b]
- Updated dependencies [a60c913]
- Updated dependencies [0862063]
- Updated dependencies [5c5b67f]
- Updated dependencies [f9977c1]
- Updated dependencies [3f9e2ea]
- Updated dependencies [77f54bf]
- Updated dependencies [ccccdcc]
- Updated dependencies [2aac821]
- Updated dependencies [48c91e9]
- Updated dependencies [2b52a5b]
- Updated dependencies [0f057b6]
- Updated dependencies [3875ae6]
- Updated dependencies [a754563]
- Updated dependencies [1c16889]
- Updated dependencies [1912237]
- Updated dependencies [fc29c74]
- Updated dependencies [95fb417]
- Updated dependencies [4ec3987]
- Updated dependencies [5b9402d]
- Updated dependencies [2cf9db7]
- Updated dependencies [3fd3a4f]
- Updated dependencies [dc1b986]
- Updated dependencies [655e8c0]
- Updated dependencies [041c8cf]
- Updated dependencies [5dba7f3]
- Updated dependencies [e3277c3]
- Updated dependencies [cc6dfd9]
- Updated dependencies [7536721]
- Updated dependencies [a5afe38]
- Updated dependencies [9df3934]
- Updated dependencies [0b83e01]
- Updated dependencies [ebc6afe]
- Updated dependencies [bc80e16]
- Updated dependencies [6696056]
- Updated dependencies [0e06f3b]
- Updated dependencies [c1dfa52]
- Updated dependencies [afc3b64]
- Updated dependencies [2548ba5]
- Updated dependencies [9282578]
- Updated dependencies [0e90a8d]
- Updated dependencies [ecf90b2]
- Updated dependencies [2bbb462]
- Updated dependencies [90ff10a]
- Updated dependencies [3bd221d]
- Updated dependencies [2bbebf5]
- Updated dependencies [369bcbe]
- Updated dependencies [3bd28e2]
- Updated dependencies [b7b6cdd]
- Updated dependencies [9347c1f]
- Updated dependencies [c164186]
- Updated dependencies [e7344f0]
- Updated dependencies [4d7e740]
- Updated dependencies [de091b5]
- Updated dependencies [8490127]
- Updated dependencies [6aa3188]
- Updated dependencies [ae7a35a]
- Updated dependencies [ae0c90c]
- Updated dependencies [cf55914]
- Updated dependencies [17bd318]
- Updated dependencies [681868c]
- Updated dependencies [a9fb83e]
- Updated dependencies [0b866bf]
- Updated dependencies [c839986]
- Updated dependencies [2274894]
- Updated dependencies [e462186]
- Updated dependencies [009da14]
- Updated dependencies [b5853da]
- Updated dependencies [4ac9319]
- Updated dependencies [560b724]
- Updated dependencies [16c5473]
- Updated dependencies [55cd8d4]
- Updated dependencies [b276d44]
- Updated dependencies [3f86dc5]
- Updated dependencies [aa04ea2]
- Updated dependencies [172b4cf]
- Updated dependencies [b9e9609]
- Updated dependencies [b81da66]
- Updated dependencies [4463966]
- Updated dependencies [67c98f6]
- Updated dependencies [b98fbc2]
- Updated dependencies [26550c6]
- Updated dependencies [8e9a425]
- Updated dependencies [e7f69db]
- Updated dependencies [b373596]
- Updated dependencies [7465eeb]
- Updated dependencies [84156c7]
- Updated dependencies [ed3546f]
- Updated dependencies [e0f17a3]
- Updated dependencies [7766b62]
- Updated dependencies [0bf85ea]
- Updated dependencies [1df29df]
- Updated dependencies [8a44ce7]
- Updated dependencies [d4c897e]
- Updated dependencies [ca753c0]
- Updated dependencies [8ecbe0f]
- Updated dependencies [6a4aec7]
- Updated dependencies [95ab93f]
- Updated dependencies [fa00ebf]
- Updated dependencies [e4471e6]
- Updated dependencies [e8fcf55]
- Updated dependencies [a08e059]
- Updated dependencies [fe677ae]
- Updated dependencies [fc646cf]
- Updated dependencies [8d1f7ab]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [949e99b]
- Updated dependencies [16c5a33]
- Updated dependencies [16c5a33]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [16c5a33]
- Updated dependencies [9401b84]
- Updated dependencies [437bb0d]
- Updated dependencies [49144fc]
- Updated dependencies [e2c4e12]
- Updated dependencies [329ea2e]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [cfe2387]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [585c9af]
- Updated dependencies [2dccb7d]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [e5cf27d]
- Updated dependencies [a91d12a]
- Updated dependencies [2bcd5cf]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [615c468]
- Updated dependencies [5f9d7d7]
- Updated dependencies [0d3ec47]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
- Updated dependencies [cc40033]
- Updated dependencies [89f87f2]
- Updated dependencies [28ad7e4]
- Updated dependencies [e6b7d8c]
- Updated dependencies [a78f731]
- Updated dependencies [3062e50]
- Updated dependencies [40b315b]
- Updated dependencies [f2c7eef]
- Updated dependencies [7e36a3c]
- Updated dependencies [5a6267f]
- Updated dependencies [0bbe400]
- Updated dependencies [a36a691]
- Updated dependencies [862b6ce]
- Updated dependencies [80153f5]
- Updated dependencies [26daf0b]
- Updated dependencies [826f327]
- Updated dependencies [7e5246d]
- Updated dependencies [c74de10]
- Updated dependencies [db74b16]
- Updated dependencies [2b24b8b]
- Updated dependencies [b810ddb]
- Updated dependencies [7dc45eb]
- Updated dependencies [95f729a]
- Updated dependencies [17e4f52]
- Updated dependencies [dcd3bce]
- Updated dependencies [c5d6b2b]
- Updated dependencies [2d91c9a]
- Updated dependencies [2f122b6]
- Updated dependencies [b285508]
- Updated dependencies [5049a3c]
- Updated dependencies [2c31070]
- Updated dependencies [7db1332]
- Updated dependencies [4a1df19]
- Updated dependencies [aeb0557]
- Updated dependencies [1c1b8c8]
- Updated dependencies [05077d4]
- Updated dependencies [ba5927f]
- Updated dependencies [75b2169]
- Updated dependencies [7fa3e3e]
- Updated dependencies [de8c973]
- Updated dependencies [9801da1]
- Updated dependencies [65352b7]
- Updated dependencies [e956924]
- Updated dependencies [5c7aa46]
- Updated dependencies [7d63088]
- Updated dependencies [87c37ae]
- Updated dependencies [2304b16]
- Updated dependencies [c7ad16f]
- Updated dependencies [48efe91]
- Updated dependencies [8e02859]
- Updated dependencies [fb38607]
- Updated dependencies [dc07593]
- Updated dependencies [397572e]
- Updated dependencies [e967cbd]
- Updated dependencies [8255a51]
- Updated dependencies [45f428d]
- Updated dependencies [9449512]
- Updated dependencies [b2b6a06]
- Updated dependencies [8538edf]
- Updated dependencies [d1c01ff]
- Updated dependencies [9e1689f]
- Updated dependencies [fb194c7]
- Updated dependencies [b057434]
- Updated dependencies [b43a814]
- Updated dependencies [1378ec7]
- Updated dependencies [f6ceddc]
- Updated dependencies [92ea760]
- Updated dependencies [4c42fd1]
- Updated dependencies [76ddab7]
- Updated dependencies [344d475]
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [bc2ec80]
- Updated dependencies [94c9302]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [f03f6c7]
- Updated dependencies [374d9d3]
- Updated dependencies [ea4d164]
- Updated dependencies [b8ec127]
- Updated dependencies [cf79182]
- Updated dependencies [efa2533]
- Updated dependencies [2c87a48]
- Updated dependencies [dd2fd20]
- Updated dependencies [e81c4e5]
- Updated dependencies [28f9277]
- Updated dependencies [929d9e3]
- Updated dependencies [8a5240a]
- Updated dependencies [c1d54db]
- Updated dependencies [c7af6bd]
- Updated dependencies [1f0b565]
- Updated dependencies [23aa83c]
- Updated dependencies [357f499]
- Updated dependencies [80aef80]
- Updated dependencies [c3ebe4a]
- Updated dependencies [b940f32]
- Updated dependencies [a900841]
- Updated dependencies [65ad77d]
- Updated dependencies [a61ae59]
- Updated dependencies [fb59fb5]
- Updated dependencies [a54ecaa]
- Updated dependencies [854639b]
- Updated dependencies [0780e88]
- Updated dependencies [44c917a]
- Updated dependencies [613d35a]
- Updated dependencies [e08c8b0]
- Updated dependencies [0ee32ed]
- Updated dependencies [2bed4c3]
- Updated dependencies [58b36fa]
- Updated dependencies [4792049]
- Updated dependencies [53ec0b1]
- Updated dependencies [71629a1]
- Updated dependencies [2266438]
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [cefe068]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [706ad0f]
- Updated dependencies [288fe9c]
- Updated dependencies [e77a23f]
- Updated dependencies [f9e16d8]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
- Updated dependencies [96684bb]
- Updated dependencies [ab56ea3]
- Updated dependencies [9ca49eb]
- Updated dependencies [a016f08]
- Updated dependencies [d414e2b]
- Updated dependencies [af98a04]
- Updated dependencies [43cbe14]
- Updated dependencies [c86d351]
- Updated dependencies [6e3462d]
- Updated dependencies [6e3e546]
- Updated dependencies [c4d1759]
- Updated dependencies [f7a9740]
- Updated dependencies [3644fad]
- Updated dependencies [96451ec]
- Updated dependencies [45c2cf9]
- Updated dependencies [555a89c]
- Updated dependencies [b90aff8]
- Updated dependencies [0f38ab0]
- Updated dependencies [dfb42c5]
- Updated dependencies [9cdffbe]
- Updated dependencies [331a1a2]
- Updated dependencies [9788f1e]
- Updated dependencies [980dc78]
- Updated dependencies [5c8f5af]
- Updated dependencies [3cf6449]
- Updated dependencies [3cf6449]
- Updated dependencies [2bd53f1]
- Updated dependencies [e6965dd]
- Updated dependencies [5f9f846]
- Updated dependencies [5a95b0e]
- Updated dependencies [ca31ff6]
- Updated dependencies [5d527f7]
- Updated dependencies [5bf2330]
- Updated dependencies [9165d5c]
- Updated dependencies [1c83ca2]
- Updated dependencies [9b9581b]
- Updated dependencies [9ca49eb]
- Updated dependencies [fb7d75f]
- Updated dependencies [d9e1587]
- Updated dependencies [07150b3]
- Updated dependencies [143c715]
- Updated dependencies [fb2bccf]
- Updated dependencies [0ced0aa]
- Updated dependencies [5b5bd36]
- Updated dependencies [2e8e118]
- Updated dependencies [d2badf7]
- Updated dependencies [2a79726]
- Updated dependencies [d64bcb6]
- Updated dependencies [d4f5232]
- Updated dependencies [396eae3]
- Updated dependencies [470746a]
- Updated dependencies [b7c792b]
- Updated dependencies [ac24458]
- Updated dependencies [7026141]
- Updated dependencies [6ff5b56]
- Updated dependencies [777d0c2]
- Updated dependencies [cf6e0a1]
- Updated dependencies [ecdfc94]
- Updated dependencies [f04be62]
- Updated dependencies [4280055]
- Updated dependencies [de1a611]
- Updated dependencies [4fba503]
- Updated dependencies [e758131]
- Updated dependencies [db76982]
- Updated dependencies [5cf58eb]
- Updated dependencies [66e266c]
- Updated dependencies [3b1dab9]
- Updated dependencies [7607076]
- Updated dependencies [1555ed4]
- Updated dependencies [776d64c]
- Updated dependencies [03b19d9]
- Updated dependencies [6154165]
- Updated dependencies [199002b]
- Updated dependencies [ab450f4]
- Updated dependencies [21ab410]
- Updated dependencies [025588a]
- Updated dependencies [a49e8ae]
- Updated dependencies [8c9bd8f]
- Updated dependencies [f3e3d59]
- Updated dependencies [9bd4344]
- Updated dependencies [51efbf1]
- Updated dependencies [9c44eed]
- Updated dependencies [bbca441]
- Updated dependencies [ab1c585]
- Updated dependencies [7cd5874]
- Updated dependencies [3cb84d0]
- Updated dependencies [119a02b]
- Updated dependencies [eea8787]
- Updated dependencies [7887077]
- Updated dependencies [29dd1a6]
  - @objectstack/spec@17.5.0
  - @objectstack/plugin-auth@17.5.0
  - @objectstack/core@17.5.0
  - @objectstack/types@17.5.0
  - @objectstack/runtime@17.5.0
  - @objectstack/rest@17.5.0
  - @objectstack/plugin-hono-server@17.5.0
  - @objectstack/objectql@17.5.0
  - @objectstack/plugin-security@17.5.0
  - @objectstack/driver-memory@17.5.0
  - @objectstack/service-i18n@17.5.0
  - @objectstack/service-realtime@17.5.0
  - @objectstack/service-storage@17.5.0
  - @objectstack/account@17.5.0
  - @objectstack/setup@17.5.0

## 17.4.0

### Patch Changes

- 88a35c2: fix(plugin-dev): the i18n auto-detect resolves `translations` from `packages[]`, not only the flattened top level (#15232)
  
  `DevPlugin.init`'s 3b block read `options.stack.translations` and nothing else.
  For a multi-package app under the ADR-0130 D4 option-B shape — where
  `packages[]` carries each definition exactly once and the flattened top-level
  copy is gone — that read returns `undefined`, the detection concludes "this app
  declared no copy", and the boot continues. Nothing throws and nothing logs.
  
  What the developer gets instead is the wrong strings. `I18nServicePlugin`
  (`@objectstack/service-i18n`) is never registered, so the `i18n` slot keeps the
  core in-memory fallback: `os dev` serves message KEYS, or last release's copy,
  for an app that declared real translations. It reads as "the translations are
  broken", not as "a collection went missing", which is why it is a reader fix
  rather than a footnote.
  
  The detection now reads the flattened top level FIRST and then each package
  body, in the order `resolveArtifactPackageOrder` (`@objectstack/core`,
  ADR-0130 D4+D5) registers them:
  
  - **Every artifact the platform emits today answers bit-identically.** The
    flattened level still answers first and short-circuits, so the `packages[]`
    pass can only supply a declaration the top level did not have. This is the
    reader half of the ruled order (readers first, emitter last, the artifact
    additive throughout), so it lands with no change to what any command emits.
  - **The caller's original expression is preserved, not re-expressed.**
    `Array.isArray(t) && t.length > 0` still decides the top level, per package
    body as well — re-expressing a gate as a resolved-and-counted traversal is
    what silently changes the verdict for a stack that declares the key empty.
  - **⛔ `stack.packages` is not iterated directly.**
    `resolveArtifactPackageOrder` is the platform's one traversal and also the
    GATE that parses each entry, so a second traversal would disagree with the
    load path about which artifacts are loadable. An artifact with no `packages`
    key is left entirely on the old path — the key's absence is checked before
    the call, because D4's second branch would otherwise hand the caller's own
    object back and read the same `translations` twice.
  - **A malformed `packages` is refused, not skipped.** A non-array `packages`,
    an entry inlined instead of wrapped under `manifest:`, or a duplicate package
    id raises the same ADR-0112 envelope (`code` + `status: 422`) that
    `ObjectQL.registerApp` raises for the same object later in the same boot.
  
  The decision — detection plus the locales it derives — is now one exported
  function, `devI18nPluginOptions`, so the #15004 option-B acceptance pin
  measures it by CALLING it rather than re-implementing the read. `DevPlugin`
  keeps the dynamic import and its degradation: those are about the optional
  package being installed, which is a different question from what the stack
  declares.
- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [429ec1e]
- Updated dependencies [f2b5e46]
- Updated dependencies [2ed6be6]
- Updated dependencies [ed7243d]
- Updated dependencies [6ba0db4]
- Updated dependencies [625b0c3]
- Updated dependencies [233222e]
- Updated dependencies [07f40e5]
- Updated dependencies [ceb4877]
- Updated dependencies [e9fcd6b]
- Updated dependencies [90e7e6d]
- Updated dependencies [98191d2]
- Updated dependencies [2bdabe6]
- Updated dependencies [ca326b5]
- Updated dependencies [f1a1028]
- Updated dependencies [8f404a5]
- Updated dependencies [7079694]
- Updated dependencies [7783738]
- Updated dependencies [a56baa2]
- Updated dependencies [d4c2cb1]
- Updated dependencies [c1eafe6]
- Updated dependencies [ac9376a]
- Updated dependencies [68437d4]
- Updated dependencies [44c849c]
- Updated dependencies [abb140c]
- Updated dependencies [2e6a2ea]
- Updated dependencies [8333a6c]
- Updated dependencies [3e3ecb0]
- Updated dependencies [3030369]
- Updated dependencies [8e500f2]
- Updated dependencies [4b3955e]
- Updated dependencies [d5d8d50]
- Updated dependencies [68f8f77]
- Updated dependencies [e08892d]
- Updated dependencies [ae05f2e]
- Updated dependencies [b548e43]
- Updated dependencies [c463d03]
- Updated dependencies [64bd6a3]
- Updated dependencies [13c48c2]
- Updated dependencies [b0529e1]
- Updated dependencies [66dc6ab]
- Updated dependencies [6f94458]
- Updated dependencies [6e67b86]
- Updated dependencies [132742f]
- Updated dependencies [85a2459]
- Updated dependencies [50dc214]
- Updated dependencies [e89fa92]
- Updated dependencies [e9fcd6b]
- Updated dependencies [8976ea1]
- Updated dependencies [56fe8c2]
- Updated dependencies [acabd24]
- Updated dependencies [ab50c8f]
- Updated dependencies [4bc9821]
- Updated dependencies [bc1c1ce]
- Updated dependencies [6491463]
- Updated dependencies [da1cffb]
- Updated dependencies [89cf4d6]
- Updated dependencies [ce8bfc9]
- Updated dependencies [21c5dcb]
- Updated dependencies [ddfbf04]
- Updated dependencies [10d05bb]
- Updated dependencies [e9fcd6b]
- Updated dependencies [2003259]
- Updated dependencies [a646120]
- Updated dependencies [6d4d5d3]
- Updated dependencies [ed5d557]
- Updated dependencies [65846bc]
- Updated dependencies [bca21f7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [316a20f]
- Updated dependencies [2025b1f]
- Updated dependencies [33388f9]
- Updated dependencies [1a7a7c9]
- Updated dependencies [e9fcd6b]
- Updated dependencies [ef3a138]
- Updated dependencies [68d5dfd]
- Updated dependencies [3e21cf0]
- Updated dependencies [4cfc93b]
- Updated dependencies [efd6b43]
- Updated dependencies [859ded3]
- Updated dependencies [fa125f3]
- Updated dependencies [74628d9]
- Updated dependencies [a646120]
- Updated dependencies [6f1ce7d]
- Updated dependencies [7778115]
- Updated dependencies [2c753fe]
- Updated dependencies [52804cd]
- Updated dependencies [3f89967]
- Updated dependencies [53cf263]
- Updated dependencies [21aabbc]
- Updated dependencies [9c270bb]
- Updated dependencies [76c8c5a]
- Updated dependencies [fa85759]
- Updated dependencies [61b4eb3]
- Updated dependencies [cfb64a6]
- Updated dependencies [5f7fa1d]
- Updated dependencies [088f761]
- Updated dependencies [a84e1ce]
- Updated dependencies [a84e1ce]
- Updated dependencies [a84e1ce]
- Updated dependencies [65846bc]
- Updated dependencies [bf1054a]
- Updated dependencies [d8d2776]
- Updated dependencies [3e7ef9c]
- Updated dependencies [222dc0f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [32c917d]
- Updated dependencies [f9a3c32]
- Updated dependencies [41cbc54]
- Updated dependencies [f502898]
- Updated dependencies [51ae731]
- Updated dependencies [3e560da]
- Updated dependencies [af7edfe]
- Updated dependencies [25a3d91]
- Updated dependencies [6615a02]
- Updated dependencies [9f39897]
- Updated dependencies [b60f48b]
- Updated dependencies [c78c918]
- Updated dependencies [142c01c]
- Updated dependencies [4ca358d]
- Updated dependencies [1cf7392]
- Updated dependencies [db4bf90]
- Updated dependencies [5f4f1f6]
- Updated dependencies [cf9bda4]
- Updated dependencies [784cb92]
- Updated dependencies [7629f4d]
- Updated dependencies [3bd9b34]
- Updated dependencies [51df9fd]
- Updated dependencies [a7da4de]
- Updated dependencies [de0bcdd]
- Updated dependencies [70f7d6d]
- Updated dependencies [d0ee598]
- Updated dependencies [e9fcd6b]
- Updated dependencies [1b6fe3f]
- Updated dependencies [48b0fcf]
- Updated dependencies [c677cda]
- Updated dependencies [6acb37e]
- Updated dependencies [f2f6684]
- Updated dependencies [554a160]
- Updated dependencies [f7da71e]
- Updated dependencies [7f745c3]
- Updated dependencies [26144c2]
- Updated dependencies [9e9f03a]
- Updated dependencies [5eb24f8]
- Updated dependencies [2a3decc]
- Updated dependencies [c64e65f]
- Updated dependencies [cc00df2]
- Updated dependencies [cc00df2]
- Updated dependencies [ac6213e]
- Updated dependencies [f4e6adf]
- Updated dependencies [d5c4022]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [06c762e]
- Updated dependencies [e0af1a8]
- Updated dependencies [11f848e]
- Updated dependencies [4771bd9]
- Updated dependencies [414c1fc]
- Updated dependencies [22c0279]
- Updated dependencies [0db2947]
- Updated dependencies [e13ede8]
- Updated dependencies [7d7ca6c]
- Updated dependencies [92b5d7f]
- Updated dependencies [613bfbd]
- Updated dependencies [abae16a]
- Updated dependencies [e6279dc]
- Updated dependencies [53cbad9]
- Updated dependencies [ec5db7b]
- Updated dependencies [9b459b7]
- Updated dependencies [f5cc78b]
- Updated dependencies [1e43386]
- Updated dependencies [7370989]
- Updated dependencies [289bb43]
- Updated dependencies [094b8fd]
- Updated dependencies [46803fa]
- Updated dependencies [c7aca0d]
- Updated dependencies [1d73d45]
- Updated dependencies [8a12067]
- Updated dependencies [de75e40]
- Updated dependencies [e9fcd6b]
- Updated dependencies [401e50a]
- Updated dependencies [b834b48]
- Updated dependencies [ee32e1c]
- Updated dependencies [4b0508e]
- Updated dependencies [b31ebfe]
- Updated dependencies [4c0b22b]
- Updated dependencies [c1d8f98]
- Updated dependencies [8744de9]
- Updated dependencies [ebb5550]
- Updated dependencies [8e0b297]
- Updated dependencies [d4f9b2a]
- Updated dependencies [5f7fa1d]
- Updated dependencies [87f0ccc]
- Updated dependencies [aedbaef]
- Updated dependencies [a727043]
- Updated dependencies [c5d6803]
- Updated dependencies [10d05bb]
- Updated dependencies [69602e5]
- Updated dependencies [c3ce76c]
- Updated dependencies [7936b29]
- Updated dependencies [46803fa]
- Updated dependencies [c2a336c]
- Updated dependencies [9f890d3]
- Updated dependencies [0bb2318]
- Updated dependencies [f7db8f4]
- Updated dependencies [1ecee3e]
- Updated dependencies [b8c82de]
- Updated dependencies [dd2184a]
- Updated dependencies [9408b7f]
- Updated dependencies [ec0a6e7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [9bcd9be]
- Updated dependencies [b398ad2]
- Updated dependencies [ce478db]
- Updated dependencies [eddd612]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
- Updated dependencies [3d3f60e]
- Updated dependencies [581d8f8]
- Updated dependencies [f81afe3]
- Updated dependencies [40a44b9]
- Updated dependencies [f89812e]
- Updated dependencies [6d7d740]
- Updated dependencies [f7ffbd6]
- Updated dependencies [7a7fb03]
- Updated dependencies [d61d6e3]
- Updated dependencies [8fd246d]
  - @objectstack/spec@17.4.0
  - @objectstack/runtime@17.4.0
  - @objectstack/core@17.4.0
  - @objectstack/objectql@17.4.0
  - @objectstack/plugin-auth@17.4.0
  - @objectstack/service-storage@17.4.0
  - @objectstack/rest@17.4.0
  - @objectstack/driver-memory@17.4.0
  - @objectstack/plugin-hono-server@17.4.0
  - @objectstack/types@17.4.0
  - @objectstack/service-i18n@17.4.0
  - @objectstack/plugin-security@17.4.0
  - @objectstack/account@17.4.0
  - @objectstack/setup@17.4.0
  - @objectstack/service-realtime@17.4.0

## 17.3.0

### Patch Changes

- ad54eb3: feat(tooling): onboard all 14 `packages/plugins/**` packages into `check:test-typecheck` (#14062)
  
  Every plugin package now has a `tsconfig.test.json` compiled by the shared
  `check:test-typecheck` gate, and its `typecheck` script names it. Before this,
  the shrink-only `test-typecheck-debt.json` ratchet said **nothing** about a
  third of the repo's runtime surface: 14 packages, 1 `tsconfig.test.json`
  (`plugin-security`, wired directly to `tsc` rather than to the instrument), and
  0 `check:test-typecheck` scripts.
  
  Onboarded as a family by the director ruling of 2026-09-01 on #14062
  (maintainer verbatim: 「同意」), which also carries the #5286 maintainer
  authority the starting ledgers need. The smaller branch triage recommended —
  declare the instrument's scope and re-site the two compile-time pins — was
  recorded as considered and not taken: an instrument silent over a third of the
  runtime surface is a hole readers generalise across, and that costs more than
  fourteen tsconfigs.
  
  **Measured, not assumed** (at `e80889095`, workspace closure built first). Four
  packages carry residue and therefore a starting ledger — plugin-approvals 324
  over 8 files, plugin-auth 94 over 10, plugin-sharing 3 over 2,
  knowledge-ragflow 3 over 1. The other ten measure **zero** and deliberately get
  no ledger file at all: the gate reads a missing ledger as `{ entries: {} }`, so
  any error there is red immediately with no entry to be added to — strictly
  stronger than a ledger holding nothing, and the call `plugin-security` had
  already recorded for itself.
  
  ⛔ **This does not repair 345 type errors.** Per ruling item 3 it makes the
  ratchet able to *see* them; paydown follows the ratchet's own shrink-only
  discipline on its own cards. No test file is edited here.
  
  Two corrections to the finding's own prose, both measured: the exclusion is
  narrower than "no plugin package compiles its tests" — 9 of the 14 already
  compiled their tests inside the `typecheck`-invoked build config, at zero
  errors — and `exec-context-annotation.pin.ts` is a `.pin.ts`, which
  `**/*.test.ts` never excluded, so its directives were already live. The pin
  this change genuinely makes real is
  `plugin-approvals/src/manager-org-screen-parity.contract.test.ts`, which no tsc
  program had ever read.
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [bd8795e]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [f19475c]
- Updated dependencies [effae80]
- Updated dependencies [efb3513]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [8064e6d]
- Updated dependencies [6dd3e69]
- Updated dependencies [1dcb995]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [655b106]
- Updated dependencies [40a93b5]
- Updated dependencies [101ad2c]
- Updated dependencies [6747718]
- Updated dependencies [340c5e5]
- Updated dependencies [d5b330d]
- Updated dependencies [39d625f]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [3171324]
- Updated dependencies [c5a9a43]
- Updated dependencies [7ef0268]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [e238c79]
- Updated dependencies [8e31083]
- Updated dependencies [cd288b4]
- Updated dependencies [4bb412b]
- Updated dependencies [a5b95ee]
- Updated dependencies [450e73b]
- Updated dependencies [2efa1e1]
- Updated dependencies [35e94c9]
- Updated dependencies [3798424]
- Updated dependencies [e27583e]
- Updated dependencies [4bd6faa]
- Updated dependencies [86cbe37]
- Updated dependencies [6a180e4]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [fe3d74f]
- Updated dependencies [266436a]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
- Updated dependencies [983edf1]
- Updated dependencies [c6c895c]
- Updated dependencies [c33f185]
- Updated dependencies [eae824e]
- Updated dependencies [9c4c431]
- Updated dependencies [f6fa22c]
- Updated dependencies [56d3c7a]
- Updated dependencies [8a483b3]
- Updated dependencies [34e8099]
- Updated dependencies [97bcd99]
- Updated dependencies [7181101]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [f75a38a]
- Updated dependencies [bbbac0f]
- Updated dependencies [a7a7390]
- Updated dependencies [7a25e7d]
- Updated dependencies [d3bee87]
- Updated dependencies [1fa05a6]
- Updated dependencies [5cb62d8]
- Updated dependencies [c85a265]
- Updated dependencies [23843d3]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [ce744bc]
- Updated dependencies [6171331]
- Updated dependencies [73ad0bb]
- Updated dependencies [dc7c226]
- Updated dependencies [d8024f0]
- Updated dependencies [8120808]
- Updated dependencies [0010797]
- Updated dependencies [776a098]
- Updated dependencies [5060877]
- Updated dependencies [5a9b7a0]
- Updated dependencies [4f6325d]
- Updated dependencies [52954c0]
- Updated dependencies [2aa8456]
- Updated dependencies [c393b56]
- Updated dependencies [0db5520]
- Updated dependencies [93809a3]
- Updated dependencies [e755295]
- Updated dependencies [7c0d0c3]
- Updated dependencies [daae7aa]
- Updated dependencies [8dc22d6]
- Updated dependencies [25b1b81]
- Updated dependencies [fa5d137]
- Updated dependencies [279431e]
- Updated dependencies [948dd6b]
- Updated dependencies [3b4c56c]
- Updated dependencies [ae8edd2]
- Updated dependencies [e25403c]
- Updated dependencies [a81aa9d]
- Updated dependencies [c54d4d3]
- Updated dependencies [1a68552]
- Updated dependencies [d2b2381]
- Updated dependencies [5c9e40a]
- Updated dependencies [0783d7b]
- Updated dependencies [a21d2a9]
- Updated dependencies [67ceb9a]
- Updated dependencies [64baa68]
- Updated dependencies [9fa70d7]
- Updated dependencies [09db64a]
- Updated dependencies [92916e7]
- Updated dependencies [a84f3ea]
- Updated dependencies [f2eaae8]
- Updated dependencies [4642f4c]
- Updated dependencies [de96cf4]
- Updated dependencies [b7f645a]
- Updated dependencies [56c093c]
- Updated dependencies [c09451b]
- Updated dependencies [93940d4]
- Updated dependencies [aa3f9ba]
- Updated dependencies [ba64877]
- Updated dependencies [e7191ce]
- Updated dependencies [6b285ec]
- Updated dependencies [35202f1]
- Updated dependencies [7345308]
- Updated dependencies [79b6a22]
- Updated dependencies [30d96ab]
- Updated dependencies [30d96ab]
- Updated dependencies [f658793]
- Updated dependencies [b1b7d60]
- Updated dependencies [0fd4899]
- Updated dependencies [836a29c]
- Updated dependencies [c95ad19]
- Updated dependencies [e58ea8b]
- Updated dependencies [9a71af3]
- Updated dependencies [4a17645]
- Updated dependencies [3795c5f]
- Updated dependencies [919beca]
- Updated dependencies [8ab926b]
- Updated dependencies [9dac1ae]
- Updated dependencies [01da105]
- Updated dependencies [7317cf2]
- Updated dependencies [e7dfb1d]
- Updated dependencies [e25e839]
- Updated dependencies [5997207]
- Updated dependencies [8b13cc8]
- Updated dependencies [4a4a35d]
- Updated dependencies [86e765a]
- Updated dependencies [1d7e76a]
- Updated dependencies [53dc739]
- Updated dependencies [fd289be]
- Updated dependencies [c3c72a4]
- Updated dependencies [03bf7b1]
- Updated dependencies [7bd6447]
- Updated dependencies [86df0c9]
- Updated dependencies [5a22dd7]
- Updated dependencies [f90e820]
- Updated dependencies [b6d3d76]
- Updated dependencies [18d816a]
- Updated dependencies [e8bd715]
- Updated dependencies [b91c351]
- Updated dependencies [a28a3c0]
- Updated dependencies [daeaaf9]
- Updated dependencies [c459da6]
- Updated dependencies [e914733]
- Updated dependencies [f887e52]
- Updated dependencies [881f8d8]
- Updated dependencies [3bfa1e6]
- Updated dependencies [0a8ebf3]
- Updated dependencies [901355c]
- Updated dependencies [1524927]
- Updated dependencies [34ce8e7]
- Updated dependencies [8542bd4]
- Updated dependencies [2af5eac]
- Updated dependencies [c34f693]
- Updated dependencies [00ff228]
- Updated dependencies [33681ea]
- Updated dependencies [bfe13c8]
- Updated dependencies [0fb3044]
- Updated dependencies [4635f3e]
- Updated dependencies [fd289be]
- Updated dependencies [ee3595c]
- Updated dependencies [c61ad20]
- Updated dependencies [30928a6]
- Updated dependencies [de47336]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [ddea371]
- Updated dependencies [b9e9227]
- Updated dependencies [6aea1f5]
- Updated dependencies [d395692]
- Updated dependencies [f074616]
- Updated dependencies [0e0bf80]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [2d5cee3]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [963e2f1]
- Updated dependencies [0c2334f]
- Updated dependencies [778c59f]
- Updated dependencies [d2619fd]
- Updated dependencies [af56546]
- Updated dependencies [bd0c5cc]
- Updated dependencies [6acb11a]
- Updated dependencies [33c5fd3]
- Updated dependencies [20b0fdb]
- Updated dependencies [905019b]
- Updated dependencies [a286411]
- Updated dependencies [98c0d33]
- Updated dependencies [368a82e]
- Updated dependencies [a3d5724]
- Updated dependencies [93ea19b]
- Updated dependencies [9ee2dcf]
- Updated dependencies [8cb96ec]
- Updated dependencies [8f10a79]
- Updated dependencies [6269a55]
- Updated dependencies [a17da05]
- Updated dependencies [a8c00e2]
- Updated dependencies [a8fac3a]
- Updated dependencies [e170b0a]
- Updated dependencies [22e5236]
- Updated dependencies [0fb8760]
- Updated dependencies [df18120]
- Updated dependencies [e5ce2ed]
- Updated dependencies [3e9c0d8]
- Updated dependencies [be21955]
- Updated dependencies [bc56e18]
- Updated dependencies [be21955]
- Updated dependencies [a9ee989]
- Updated dependencies [4d0d944]
- Updated dependencies [15d58db]
- Updated dependencies [aaa4e65]
- Updated dependencies [d63b014]
- Updated dependencies [ff37576]
- Updated dependencies [9abe4e4]
- Updated dependencies [2cc7122]
- Updated dependencies [178325b]
- Updated dependencies [a4e4d2d]
- Updated dependencies [48d8ff3]
- Updated dependencies [50d6c92]
- Updated dependencies [9e0ba21]
- Updated dependencies [b8562ff]
- Updated dependencies [311433f]
- Updated dependencies [3a86a65]
- Updated dependencies [3e5ad08]
- Updated dependencies [9abe4e4]
- Updated dependencies [4cda78c]
- Updated dependencies [b7131f3]
- Updated dependencies [e5812fa]
- Updated dependencies [7085f90]
- Updated dependencies [dee4dd4]
- Updated dependencies [ce7e497]
- Updated dependencies [c351a84]
- Updated dependencies [51ecb2f]
- Updated dependencies [9086761]
- Updated dependencies [20b79be]
- Updated dependencies [42a117b]
- Updated dependencies [1401ae7]
- Updated dependencies [4297fe7]
- Updated dependencies [e398863]
- Updated dependencies [d16df74]
- Updated dependencies [f11fc61]
- Updated dependencies [e808890]
- Updated dependencies [8f79379]
- Updated dependencies [e6ca40e]
- Updated dependencies [066dd3b]
- Updated dependencies [0c77ea4]
- Updated dependencies [52954c0]
- Updated dependencies [c5b9ccc]
- Updated dependencies [9e5cd71]
- Updated dependencies [3800e42]
- Updated dependencies [c68c670]
- Updated dependencies [1f6d047]
- Updated dependencies [89eb997]
- Updated dependencies [7131f12]
- Updated dependencies [a02540f]
- Updated dependencies [d81838c]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [7c342f4]
- Updated dependencies [159e05e]
- Updated dependencies [090f230]
- Updated dependencies [a65db76]
- Updated dependencies [56cc64d]
- Updated dependencies [2cf5a96]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
- Updated dependencies [14b1145]
- Updated dependencies [092b9da]
- Updated dependencies [9cfc1f7]
- Updated dependencies [dd999ce]
- Updated dependencies [63f3b43]
- Updated dependencies [8ce628a]
- Updated dependencies [2a6122b]
- Updated dependencies [225e769]
- Updated dependencies [5619aac]
- Updated dependencies [8af88dd]
- Updated dependencies [31bb2e7]
- Updated dependencies [502ff8b]
- Updated dependencies [fb5fbb8]
- Updated dependencies [d7b3963]
- Updated dependencies [33184fd]
- Updated dependencies [7c41693]
- Updated dependencies [db39dfc]
- Updated dependencies [3c0f3ea]
- Updated dependencies [4f65837]
- Updated dependencies [26deb31]
- Updated dependencies [b72db01]
- Updated dependencies [f64668d]
- Updated dependencies [dce5cd4]
- Updated dependencies [9688f58]
- Updated dependencies [9690d11]
- Updated dependencies [556ebc1]
- Updated dependencies [177ebdc]
- Updated dependencies [ad54eb3]
- Updated dependencies [8d237b4]
- Updated dependencies [936aa2d]
- Updated dependencies [b003cf2]
- Updated dependencies [7286dd5]
- Updated dependencies [2d2e6f0]
- Updated dependencies [2d8dd8d]
- Updated dependencies [6a571d3]
- Updated dependencies [22d573e]
- Updated dependencies [b5a2398]
- Updated dependencies [348860c]
- Updated dependencies [d48929e]
- Updated dependencies [5383fa6]
- Updated dependencies [5b3ff63]
- Updated dependencies [356bd71]
- Updated dependencies [878aa2e]
- Updated dependencies [1a6a19c]
- Updated dependencies [527e050]
- Updated dependencies [dd33bf9]
- Updated dependencies [4cb2a90]
- Updated dependencies [3f64fe6]
- Updated dependencies [f4e741b]
- Updated dependencies [fe72aa5]
- Updated dependencies [bc5156f]
- Updated dependencies [5700d83]
- Updated dependencies [df657d9]
- Updated dependencies [9c7d9d4]
- Updated dependencies [21196cf]
- Updated dependencies [74a7804]
- Updated dependencies [a548550]
- Updated dependencies [3519f8d]
- Updated dependencies [1394768]
- Updated dependencies [53d3689]
- Updated dependencies [da43fde]
- Updated dependencies [10220a7]
- Updated dependencies [a933ed7]
- Updated dependencies [ec4c4d2]
- Updated dependencies [87075b1]
- Updated dependencies [6202043]
- Updated dependencies [8519095]
- Updated dependencies [bb4ea80]
- Updated dependencies [d38ad7f]
- Updated dependencies [8965398]
- Updated dependencies [add6a1b]
- Updated dependencies [6e33394]
- Updated dependencies [b3a63d3]
- Updated dependencies [1c7adc7]
- Updated dependencies [6d178a4]
- Updated dependencies [f60ab90]
- Updated dependencies [911da5f]
- Updated dependencies [89448a5]
- Updated dependencies [7986d97]
- Updated dependencies [49f0dcf]
- Updated dependencies [033a34c]
- Updated dependencies [4d25d22]
- Updated dependencies [1ffee51]
- Updated dependencies [192b2ba]
- Updated dependencies [09b0d7b]
- Updated dependencies [5ae4303]
- Updated dependencies [ece4dad]
- Updated dependencies [469cbc9]
- Updated dependencies [e9b377e]
- Updated dependencies [e6ac0c6]
- Updated dependencies [84199cb]
- Updated dependencies [146f448]
- Updated dependencies [735f5c7]
- Updated dependencies [7303cbf]
- Updated dependencies [a7e18de]
- Updated dependencies [366f895]
- Updated dependencies [29ef1e1]
- Updated dependencies [73c8466]
- Updated dependencies [dc75ba8]
- Updated dependencies [90ff957]
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [18b53ac]
- Updated dependencies [71627f7]
- Updated dependencies [e1d773e]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [db8c288]
- Updated dependencies [0e5fe7f]
- Updated dependencies [add4360]
- Updated dependencies [6426b86]
- Updated dependencies [1e4d2eb]
- Updated dependencies [b853cf3]
- Updated dependencies [fc9ba76]
- Updated dependencies [20293d6]
- Updated dependencies [4af6c44]
- Updated dependencies [0f94cc7]
- Updated dependencies [a11c1a5]
- Updated dependencies [71f9cd1]
- Updated dependencies [ee17d86]
- Updated dependencies [cdbd920]
- Updated dependencies [18c432e]
- Updated dependencies [3c418c4]
- Updated dependencies [fa8715a]
- Updated dependencies [a933ed7]
- Updated dependencies [b3ca463]
- Updated dependencies [a933ed7]
- Updated dependencies [0d4a6a8]
- Updated dependencies [518d5e5]
- Updated dependencies [6643ba1]
- Updated dependencies [eeba2ef]
- Updated dependencies [ec4c4d2]
- Updated dependencies [424f73c]
- Updated dependencies [cccbe51]
- Updated dependencies [a8d6b1d]
- Updated dependencies [e4a7695]
- Updated dependencies [87075b1]
- Updated dependencies [fc58a99]
- Updated dependencies [14cfc00]
- Updated dependencies [1c6f7b4]
- Updated dependencies [e854a53]
- Updated dependencies [dfebfc8]
- Updated dependencies [9981f31]
- Updated dependencies [a23603e]
- Updated dependencies [dd3ea16]
- Updated dependencies [a41069b]
- Updated dependencies [c75962a]
- Updated dependencies [d028b37]
- Updated dependencies [f7b25c5]
- Updated dependencies [122ef38]
- Updated dependencies [d475838]
- Updated dependencies [c94be62]
- Updated dependencies [96940b7]
- Updated dependencies [4a37870]
- Updated dependencies [428f9b2]
- Updated dependencies [aa7ff56]
- Updated dependencies [1401ae7]
- Updated dependencies [2fd3f1c]
- Updated dependencies [ebb0822]
- Updated dependencies [c41b42e]
- Updated dependencies [e49d988]
- Updated dependencies [f087c37]
- Updated dependencies [c4db311]
- Updated dependencies [50cf294]
- Updated dependencies [750fff5]
- Updated dependencies [c19035e]
- Updated dependencies [ececf7a]
- Updated dependencies [d173125]
- Updated dependencies [8eeca27]
- Updated dependencies [8425c17]
- Updated dependencies [7cbe705]
- Updated dependencies [a5ef1d8]
- Updated dependencies [87ad30c]
- Updated dependencies [772d5de]
- Updated dependencies [ce80ec2]
- Updated dependencies [cc837db]
- Updated dependencies [9d7f725]
- Updated dependencies [2ff01cf]
- Updated dependencies [b372318]
- Updated dependencies [97a2263]
- Updated dependencies [29d0676]
- Updated dependencies [0169d49]
- Updated dependencies [6bd3231]
- Updated dependencies [d2b5ba8]
- Updated dependencies [3c1bbd2]
- Updated dependencies [b799ac5]
- Updated dependencies [8f74307]
- Updated dependencies [d23dc08]
- Updated dependencies [644ad50]
- Updated dependencies [b997272]
- Updated dependencies [c0714eb]
- Updated dependencies [9735662]
- Updated dependencies [bf8d129]
- Updated dependencies [4d5b4f8]
- Updated dependencies [e3f056f]
- Updated dependencies [5d16379]
- Updated dependencies [aa0688a]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
- Updated dependencies [cad8b42]
  - @objectstack/spec@17.3.0
  - @objectstack/runtime@17.3.0
  - @objectstack/objectql@17.3.0
  - @objectstack/plugin-security@17.3.0
  - @objectstack/core@17.3.0
  - @objectstack/plugin-auth@17.3.0
  - @objectstack/types@17.3.0
  - @objectstack/rest@17.3.0
  - @objectstack/service-storage@17.3.0
  - @objectstack/driver-memory@17.3.0
  - @objectstack/service-i18n@17.3.0
  - @objectstack/service-realtime@17.3.0
  - @objectstack/plugin-hono-server@17.3.0
  - @objectstack/account@17.3.0
  - @objectstack/setup@17.3.0

## 17.2.0

### Patch Changes

- Updated dependencies [8f04d9a]
- Updated dependencies [4d7c564]
- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [7d483e1]
- Updated dependencies [530c1df]
- Updated dependencies [da891e0]
- Updated dependencies [a38c3ff]
- Updated dependencies [163a162]
- Updated dependencies [26dea14]
- Updated dependencies [128684d]
- Updated dependencies [3b2af5e]
- Updated dependencies [5337ef1]
- Updated dependencies [7d2d112]
- Updated dependencies [03bdd14]
- Updated dependencies [5fa0d72]
- Updated dependencies [8cc8401]
- Updated dependencies [7bf3fb7]
- Updated dependencies [02b3b07]
- Updated dependencies [2570ab0]
- Updated dependencies [5886ee6]
- Updated dependencies [bbe643c]
- Updated dependencies [e634ecf]
- Updated dependencies [ec79b11]
- Updated dependencies [222d06f]
- Updated dependencies [95437e7]
- Updated dependencies [b20c8d2]
- Updated dependencies [6ce58a7]
- Updated dependencies [d806081]
- Updated dependencies [d23e3a0]
- Updated dependencies [9a1ed7a]
- Updated dependencies [f3a8134]
- Updated dependencies [98ea344]
- Updated dependencies [b03a880]
- Updated dependencies [46d34ab]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [5b0af2b]
- Updated dependencies [ee2ff45]
- Updated dependencies [5b39785]
- Updated dependencies [47cd3ec]
- Updated dependencies [1048500]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [9d7d2de]
- Updated dependencies [c815c50]
- Updated dependencies [795ea05]
- Updated dependencies [2095040]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [26f3588]
- Updated dependencies [9e04c3e]
- Updated dependencies [38cf397]
- Updated dependencies [67630c4]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [5acb58d]
- Updated dependencies [a16ff50]
- Updated dependencies [e222a53]
- Updated dependencies [acb4dbc]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
- Updated dependencies [d728325]
- Updated dependencies [504c8d5]
- Updated dependencies [a037f7c]
- Updated dependencies [c49007a]
- Updated dependencies [047ac86]
- Updated dependencies [3ee8ddf]
- Updated dependencies [16cef97]
- Updated dependencies [a79bd35]
- Updated dependencies [490879a]
- Updated dependencies [6ceaa4b]
- Updated dependencies [145ba75]
- Updated dependencies [15ea214]
- Updated dependencies [de19489]
- Updated dependencies [c684d00]
- Updated dependencies [d29e271]
- Updated dependencies [4389fe9]
- Updated dependencies [13a6cb4]
- Updated dependencies [9f483d9]
- Updated dependencies [923c424]
- Updated dependencies [b419135]
- Updated dependencies [88e32a8]
- Updated dependencies [a24b7fa]
- Updated dependencies [1ec36b7]
- Updated dependencies [9e93fc6]
- Updated dependencies [5f2e54c]
- Updated dependencies [189373b]
- Updated dependencies [af1636c]
- Updated dependencies [86a8ec9]
- Updated dependencies [d9353b9]
- Updated dependencies [35ad101]
- Updated dependencies [ceb33a9]
- Updated dependencies [73d9795]
- Updated dependencies [8012960]
- Updated dependencies [45204a5]
- Updated dependencies [9b0172d]
- Updated dependencies [f34f56b]
- Updated dependencies [24ba050]
- Updated dependencies [f399618]
- Updated dependencies [75e9301]
- Updated dependencies [2810695]
  - @objectstack/plugin-auth@17.2.0
  - @objectstack/spec@17.2.0
  - @objectstack/objectql@17.2.0
  - @objectstack/driver-memory@17.2.0
  - @objectstack/service-storage@17.2.0
  - @objectstack/runtime@17.2.0
  - @objectstack/core@17.2.0
  - @objectstack/plugin-security@17.2.0
  - @objectstack/service-i18n@17.2.0
  - @objectstack/setup@17.2.0
  - @objectstack/rest@17.2.0
  - @objectstack/plugin-hono-server@17.2.0
  - @objectstack/types@17.2.0
  - @objectstack/account@17.2.0
  - @objectstack/service-realtime@17.2.0

## 17.1.0

### Patch Changes

- 7552e03: fix(plugin-dev): ask the published `security` service — in `start()` — whether anything is enforcing, so the "RBAC/RLS/masking are NOT enforced" warning can fire in the state it describes (#10036)
  
  DevPlugin's security warning probed `security.permissions` / `security.rls` /
  `security.fieldMasker` from `init()`. Both halves were wrong, and wrong in the
  direction that is hardest to notice — silence read as health.
  
  **Wrong signal.** Those three are `SecurityPlugin.init()` registrations. The
  `ISecurityService` contract in `@objectstack/spec` names them "implementation
  internals and deliberately NOT part of this contract"; the published `security`
  service is the contract. Their presence answers "is SecurityPlugin loaded?",
  not "is anything being enforced?" — and the two answers come apart at
  `SecurityPlugin.start()`, which returns early (when `objectql`/`metadata` will
  not resolve, and when the engine cannot take middleware) **before** it publishes
  `security` and before it registers a single enforcement middleware. A stack in
  that state holds all three internal handles and enforces nothing, so the warning
  stayed silent in the one state where its own text is literally true.
  
  **Wrong phase.** `security` is registered in `SecurityPlugin.start()`, which
  DevPlugin runs in its own `start()`. Probing it from `init()` would find it
  absent on *every* stack, healthy ones included — so swapping only the service
  name turns a false negative into a permanent false positive. The check now runs
  after the child-start loop, in the boot banner an operator actually reads
  (the placement #3900 already established for the production-override brand).
  
  Observable behaviour change, both directions:
  
  - A stack whose `SecurityPlugin.start()` bailed now gets a warning that names
    that state ("LOADED but did not finish starting"), where it previously got
    silence. The internal handles keep their one honest use — telling "never
    loaded" apart from "loaded, then failed to start" — so the operator is
    pointed at the right fix.
  - The absent-plugin warning is unchanged in meaning and wording, but is now
    emitted from `start()` rather than `init()`.
  
  This is the same move #10035 made for the other consumer this signal misled
  (`plugin-hono-server`'s `/auth/me/permissions` and `/me/apps`). Two consumers,
  two packages, one misread — a property of the signal, not of either reader.
- 593c4bf: feat(spec): `storage` becomes the canonical `CoreServiceName` slot; `file-storage` stays a deprecated v17 alias (#9683)
  
  <!-- adr-0087: not-required (no-migration-prescription) A service-registry slot
  name is not authorable metadata — nothing in a stack definition spells it — so
  there is no conversion-layer entry to register. Compatibility is carried by the
  enum keeping the old member and by @objectstack/service-storage registering the
  same instance under both names; the alias retires through the standard
  retirement flow at the next major. -->
  
  Maintainer ruling, 2026-08-18, verbatim: 「9683 file-storage 可以叫 storage」.
  The `file-storage` slot was the only `CoreServiceName` member whose spelling
  diverged from its documented accessor (`services.storage`), with no recorded
  reason anywhere in the tree.
  
  - `CoreServiceName` gains `storage` as the canonical member; `file-storage`
    stays an accepted, deprecated alias within v17 (it is a published enum
    member — existing `getService('file-storage')` callers keep working).
    `CORE_SERVICE_PROVIDER` and `ServiceRequirementDef` carry both.
  - `@objectstack/service-storage` registers the **same instance** under both
    names (the `http.server` / `http-server` pattern), pinned by an
    alias-equivalence test.
  - Every internal consumer resolves `storage`: the HTTP dispatcher, the email
    plugin's attachment store, and `os migrate files-to-references`. Discovery
    reports the service under the canonical `storage` key and mirrors the row
    verbatim under the `file-storage` key for the alias's v17 lifetime, so
    existing discovery readers (e.g. the console endpoint catalog) keep
    working.
  - Docs (`kernel/runtime-services`, `kernel/contracts`) now document the
    canonical slot; a custom v17 provider for this slot should register both
    names.
- Updated dependencies [56656aa]
- Updated dependencies [c9f5950]
- Updated dependencies [d6e80b2]
- Updated dependencies [07e630e]
- Updated dependencies [2f65b1b]
- Updated dependencies [ca2e020]
- Updated dependencies [720ee95]
- Updated dependencies [e717ba1]
- Updated dependencies [f287435]
- Updated dependencies [e7bccaa]
- Updated dependencies [2782805]
- Updated dependencies [e43d63a]
- Updated dependencies [e374b4d]
- Updated dependencies [5047cb8]
- Updated dependencies [ed4ca59]
- Updated dependencies [445ae4d]
- Updated dependencies [a433122]
- Updated dependencies [bc6434b]
- Updated dependencies [96f397a]
- Updated dependencies [9aa8890]
- Updated dependencies [48032c9]
- Updated dependencies [7c9c1dd]
- Updated dependencies [03520eb]
- Updated dependencies [a751f7d]
- Updated dependencies [eccb8b2]
- Updated dependencies [650cd3d]
- Updated dependencies [b735507]
- Updated dependencies [91c6c28]
- Updated dependencies [75b7c24]
- Updated dependencies [cf0d902]
- Updated dependencies [498f4e8]
- Updated dependencies [cc5c07b]
- Updated dependencies [d5552ca]
- Updated dependencies [d9813a9]
- Updated dependencies [4c178c1]
- Updated dependencies [8640fb2]
- Updated dependencies [2420641]
- Updated dependencies [2ad91c3]
- Updated dependencies [f57fb38]
- Updated dependencies [00777a0]
- Updated dependencies [d491625]
- Updated dependencies [6a51704]
- Updated dependencies [2d0af57]
- Updated dependencies [c1731d0]
- Updated dependencies [c766ec3]
- Updated dependencies [7337f30]
- Updated dependencies [420804d]
- Updated dependencies [8656d67]
- Updated dependencies [51a46a4]
- Updated dependencies [c8e85fc]
- Updated dependencies [3d61924]
- Updated dependencies [5244fd7]
- Updated dependencies [716ac9b]
- Updated dependencies [a38408a]
- Updated dependencies [e9534a4]
- Updated dependencies [6feac91]
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
- Updated dependencies [b2789ad]
- Updated dependencies [5f5e234]
- Updated dependencies [a8189ae]
- Updated dependencies [26e70fb]
- Updated dependencies [27a567d]
- Updated dependencies [4ea921c]
- Updated dependencies [42b05af]
- Updated dependencies [0ccea4a]
- Updated dependencies [3ab2488]
- Updated dependencies [2b292ce]
- Updated dependencies [185c7bd]
- Updated dependencies [abcf853]
- Updated dependencies [8b9eba5]
- Updated dependencies [d575779]
- Updated dependencies [94f7ef8]
- Updated dependencies [c5ac5e4]
- Updated dependencies [a777944]
- Updated dependencies [66dbec4]
- Updated dependencies [6aceca9]
- Updated dependencies [dd88e1c]
- Updated dependencies [856527c]
- Updated dependencies [870f710]
- Updated dependencies [45862a5]
- Updated dependencies [79c46da]
- Updated dependencies [1e050a5]
- Updated dependencies [152bff8]
- Updated dependencies [7ff3975]
- Updated dependencies [29d055b]
- Updated dependencies [65589d6]
- Updated dependencies [2c86fe3]
- Updated dependencies [e196c6a]
- Updated dependencies [24173e9]
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
- Updated dependencies [f8eb736]
- Updated dependencies [11b779e]
- Updated dependencies [4e71ae1]
- Updated dependencies [739fe5b]
- Updated dependencies [20067c5]
- Updated dependencies [5ed8ee6]
- Updated dependencies [e783e16]
- Updated dependencies [4bfe1a5]
- Updated dependencies [b537855]
- Updated dependencies [2065e31]
- Updated dependencies [6cb88d9]
- Updated dependencies [b69d0f5]
- Updated dependencies [4dc8a61]
- Updated dependencies [4d47afe]
- Updated dependencies [4fc4a3c]
- Updated dependencies [e4e5c6e]
- Updated dependencies [4dfa369]
- Updated dependencies [9a56784]
- Updated dependencies [d00d2f6]
- Updated dependencies [df0c12d]
- Updated dependencies [d31785f]
- Updated dependencies [c308a4f]
- Updated dependencies [5e2f594]
- Updated dependencies [e2899f6]
- Updated dependencies [bbd86ed]
- Updated dependencies [b6c7690]
- Updated dependencies [2a6ebaf]
- Updated dependencies [855591f]
- Updated dependencies [17854cb]
- Updated dependencies [e6e1de4]
- Updated dependencies [6a12e5e]
- Updated dependencies [3851f87]
- Updated dependencies [09b880b]
- Updated dependencies [c73eacd]
- Updated dependencies [712e185]
- Updated dependencies [88e1bac]
- Updated dependencies [693c788]
- Updated dependencies [2a29caa]
- Updated dependencies [9e2e682]
- Updated dependencies [09a6eee]
- Updated dependencies [1a7f907]
- Updated dependencies [0425db9]
- Updated dependencies [cd455c8]
- Updated dependencies [e1bb0ca]
- Updated dependencies [326f5de]
- Updated dependencies [30d3752]
- Updated dependencies [21995d7]
- Updated dependencies [c80e7ae]
- Updated dependencies [499f55e]
- Updated dependencies [09a9a8a]
- Updated dependencies [07026cf]
- Updated dependencies [5d4f3d5]
- Updated dependencies [4d80e8b]
- Updated dependencies [6a5e6ad]
- Updated dependencies [30b1c63]
- Updated dependencies [7fc01db]
- Updated dependencies [079b457]
- Updated dependencies [e43b211]
- Updated dependencies [c86799f]
- Updated dependencies [03fa4c9]
- Updated dependencies [5989b0d]
- Updated dependencies [19db5fa]
- Updated dependencies [8f266f1]
- Updated dependencies [2b9d33a]
- Updated dependencies [ad217b1]
- Updated dependencies [f01c0ee]
- Updated dependencies [890b38f]
- Updated dependencies [8bee54b]
- Updated dependencies [b5f6b26]
- Updated dependencies [04f8fdb]
- Updated dependencies [7a537ce]
- Updated dependencies [593c4bf]
- Updated dependencies [b2a451f]
- Updated dependencies [c25b2d5]
- Updated dependencies [147eadc]
- Updated dependencies [ff08691]
- Updated dependencies [60e0f90]
- Updated dependencies [90c5285]
- Updated dependencies [402c125]
- Updated dependencies [7901b2d]
- Updated dependencies [7c2f386]
- Updated dependencies [56bca91]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [8a9e7f4]
- Updated dependencies [3d0ded8]
- Updated dependencies [44bc51d]
- Updated dependencies [bbbfcfc]
- Updated dependencies [1258dca]
- Updated dependencies [4639cec]
- Updated dependencies [91c4ff5]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
- Updated dependencies [682b86b]
- Updated dependencies [6a1b45e]
  - @objectstack/spec@17.1.0
  - @objectstack/plugin-auth@17.1.0
  - @objectstack/types@17.1.0
  - @objectstack/runtime@17.1.0
  - @objectstack/plugin-security@17.1.0
  - @objectstack/rest@17.1.0
  - @objectstack/core@17.1.0
  - @objectstack/objectql@17.1.0
  - @objectstack/plugin-hono-server@17.1.0
  - @objectstack/driver-memory@17.1.0
  - @objectstack/service-storage@17.1.0
  - @objectstack/service-i18n@17.1.0
  - @objectstack/account@17.1.0
  - @objectstack/setup@17.1.0
  - @objectstack/service-realtime@17.1.0

## 17.0.0

### Minor Changes

- 4dc14cc: Retire the three `security.*` dev stubs, and refuse to load `plugin-dev` under `NODE_ENV=production` (#4093).

  **The security stubs are gone.** When `@objectstack/plugin-security` was not installed, `plugin-dev` filled its three slots with fakes that inverted the decision each stood in for: `security.permissions.checkObjectPermission()` returned `true` for everything, `security.rls.compileFilter()` returned `null` so no row-level predicate was applied, and `security.fieldMasker.maskResults()` returned rows unmasked. ADR-0076 D12's rule — learned from the analytics shim it retired in #3891 — is that a fallback may degrade features, **never security semantics**; `packages/spec/src/contracts/security-service.ts` says the same from the other side (these three are plugin-security's internals, and access-narrowing answers must fail CLOSED). Since `plugin-dev` loads SecurityPlugin through the same optional dynamic import as everything else, the package merely being absent was enough to swap real RBAC/RLS/masking for allow-all behind a single `warn` line.

  The slots now stay empty — which is what production has without SecurityPlugin, and what every consumer already handles — and the boot log states plainly that RBAC, row-level security and field masking are not being enforced.

  **`plugin-dev` now refuses to initialize under `NODE_ENV=production`.** It is a published package that registers development fakes for every unclaimed core service slot, including ones that report success for work they never did, and it had no environment check of its own: an `objectstack.config.ts` carrying `new DevPlugin()` into a production deploy got the whole fake slate with only a boot log to say so. `init()` now throws there. Set `OS_ALLOW_DEV_PLUGIN=1` if you deliberately want the dev slate under a production `NODE_ENV` (a staging box mimicking prod, a smoke test that pins the variable).

  FROM → TO: a stack that relied on the dev security stubs was not being protected by them — it was being told everything was allowed. Install `@objectstack/plugin-security` to enforce RBAC/RLS/masking, or accept the empty slots (unchanged behaviour on every path that already handled an absent SecurityPlugin). A production process that loaded `plugin-dev` must now either drop it and install the real services, or opt in explicitly with `OS_ALLOW_DEV_PLUGIN=1`.

  Also: `plugin-hono-server`'s `/auth/me/permissions` resolves `security.permissions` and `metadata` through the same guarded lookup its three sibling lookups already used. An unregistered slot makes `getService` throw, which previously landed in the outer catch — the same fail-open response body, but logged as "/auth/me/permissions failed" on every console navigation instead of taking the deliberate `!evaluator` branch.

- 3c628ce: feat(auth)!: retire the `api.requireAuth` opt-out — anonymous access to object data is always denied (#3963)

  `api.requireAuth: false` let a deployment open its ENTIRE data plane with one
  config key. It is removed. Auth is a kernel concern, not a deployment posture:
  anonymous callers are denied on every HTTP surface that reaches object data,
  unconditionally.

  Every surface that legitimately serves a session-less caller already derives its
  own narrow authorization from a DECLARATION, so none of them needed the global
  switch:

  - control plane (`/auth/*`, `/health`, `/ready`, `/discovery`, ADR-0069
    remediation) — the auth-gate allowlist;
  - public form submission — `publicFormGrant` (ADR-0056 Option A);
  - share links — the capability token, validated then read as SYSTEM;
  - a `book.audience: 'public'` read — the ADR-0046 §6.7 audience gate (#3995);
  - MCP — an OAuth token or API key.

  **Breaking changes.**

  - `api.requireAuth` is a retired key. It is tombstoned (`retiredKey`) in both
    `RestApiConfigSchema` and the stack `api` block, so authoring it now fails with
    a fix-it message rather than being silently stripped (the ADR-0104 / #3733
    quiet-failure this whole line of work has been closing). `os migrate meta`
    drops it via the protocol-17 conversion `stack-api-require-auth-removed`.
  - `shouldDenyAnonymous` (@objectstack/core) no longer takes a `requireAuth`
    input; it denies any anonymous, non-system caller outside the control-plane
    allowlist.
  - A stack that mounts **no auth at all** now FAILS AT BOOT when it would serve a
    data API (`objectstack serve`, plugin-dev), instead of getting an explicit
    fail-open. Enable auth (the `auth` tier or AuthPlugin), or run without the data
    API. There is no anonymous-data carve-out any more — publishing a public
    surface is done by declaration (see above).

  **Migration.** Delete `api.requireAuth` from the stack config (or run
  `os migrate meta`). If you were serving data publicly with `requireAuth: false`,
  replace it with the declaration that fits: a public form view, a share link, or
  `book.audience: 'public'`. If you have an auth-less stack that intentionally
  served data, it must now mount auth or stop serving the data API.

- d0d7464: feat(plugin-dev)!: the stub table is retired — DevPlugin assembles real plugins and registers no service implementations of its own (ADR-0115, #4093, #4104).

  DevPlugin used to fill every core-service slot no real plugin occupied with a dev stub. Every one of those stubs is gone. A slot nothing fills now stays EMPTY, exactly as in production: routes answer 404/501, discovery reports `unavailable`, and in-process consumers must handle absence — which production already required of them. FROM → TO per retired slot:

  | Slot                               | The stub did                                                | Instead                                                                                                                                                                                                                                   |
  | :--------------------------------- | :---------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `security.permissions`             | allow-all `checkObjectPermission()`                         | install `@objectstack/plugin-security` (already part of the default assembly)                                                                                                                                                             |
  | `security.rls`                     | compiled no row filter                                      | same — `plugin-security`                                                                                                                                                                                                                  |
  | `security.fieldMasker`             | returned results unmasked                                   | same — `plugin-security`                                                                                                                                                                                                                  |
  | `auth`                             | `verify()` accepted everyone as admin                       | install `@objectstack/plugin-auth` (already part of the default assembly)                                                                                                                                                                 |
  | `data`                             | accepted writes, stored nothing                             | install `@objectstack/objectql` (already part of the default assembly)                                                                                                                                                                    |
  | `ui`                               | shapeless `{}` placeholder                                  | nothing consumed it; handle the absent slot                                                                                                                                                                                               |
  | `ai`                               | placeholder chat/complete answers                           | install a real AI service                                                                                                                                                                                                                 |
  | `automation`                       | `execute()` reported success without running                | install an automation engine plugin                                                                                                                                                                                                       |
  | `notification`                     | claimed "sent", delivered nothing                           | install a notification service                                                                                                                                                                                                            |
  | `file-storage`                     | in-memory files lost on restart                             | `@objectstack/service-storage` — now auto-wired by DevPlugin when installed (local-disk adapter)                                                                                                                                          |
  | `realtime`                         | in-process pub/sub copy                                     | `@objectstack/service-realtime` — now auto-wired by DevPlugin when installed (its default in-memory adapter)                                                                                                                              |
  | `search`                           | in-memory substring index                                   | no consumer resolves this slot; a future search service ships its own dev strategy                                                                                                                                                        |
  | `workflow`                         | unvalidated state transitions                               | no consumer resolves this slot; a future workflow service ships its own dev strategy                                                                                                                                                      |
  | `metadata`                         | a second hand-written copy of core's `createMemoryMetadata` | no behavior change — the kernel pre-injects core's fallback for empty core slots (`CORE_FALLBACK_FACTORIES`), and ObjectQL registers the real metadata service in the default assembly                                                    |
  | `cache` / `queue` / `job` / `i18n` | re-registered core's `createMemory*` fallbacks              | no behavior change — the kernel pre-injects the same core fallbacks automatically; install `@objectstack/service-cache` / `service-queue` / `service-job` for real engines, and i18n auto-wires from the stack's translations (unchanged) |

  Also new, from the same ADR:

  - **Production guard** (first shipped with the security-trio subset): `DevPlugin.init()` throws when `NODE_ENV === 'production'` — the assembly is built around a well-known default auth secret and a seeded dev admin. Escape hatch: `OS_ALLOW_DEV_PLUGIN=1`.
  - **Assembly auto-wire**: `@objectstack/service-storage` and `@objectstack/service-realtime` are wired as optional child plugins when installed (both ship with DevPlugin's dependencies), so dev keeps working file storage and realtime through real implementations.
  - `options.services` keys for the retired stubs are accepted and ignored; `'file-storage'` / `'realtime'` now toggle the real service wiring.

  One-line fix for an upgrading stack: if something you called in dev now throws "service not found" or 404s, that call was consuming a fabricated answer — install the real service for that slot (table above), or make the caller tolerate absence the way it already must in production.

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- 22f0daa: fix(plugin-dev): a service that IS installed and fails to construct is no longer reported as "not installed" (#7926)

  Every optional-service load in `DevPlugin.init()` ended in a bare `catch {}`
  whose only act was to warn that the package was **not installed**. So any
  failure at all — a bad config, a missing peer, a deliberate refusal, a genuine
  bug in a constructor — came out as an absent package, and the operator went off
  to install something they already had.

  The measured instance (#6915 / PR #7924): `InMemoryDriver`'s constructor refuses
  a non-`single` tenancy posture with a message naming the detected posture, both
  env knobs (`OS_TENANCY_POSTURE` / `OS_MULTI_ORG_ENABLED`) and the
  `@objectstack/driver-sql` remedy including `connection: { filename: ':memory:' }`.
  Under `OS_TENANCY_POSTURE=isolated` an operator saw none of it — only
  `✘ @objectstack/runtime or @objectstack/driver-memory not installed — skipping
driver`. A well-written refusal replaced by a false diagnosis, which is the
  shape Prime Directive #10 forbids.

  Each `catch` now binds the error and tells the two cases apart:

  - **Absent** — today's wording and today's advice, unchanged, plus the
    resolver's own message. That last part matters for the case the code alone
    cannot separate: a package that resolves but whose _own_ dependency does not
    raises the same code, and the appended message names the specifier that
    actually failed, so "install X" stays actionable.
  - **Present but failed** — a distinct line at `error` level that says the
    package **is** installed, states that installing it again will not help, and
    carries the underlying `code` and `message` verbatim.

  The classifier is the module system's own resolution verdict —
  `ERR_MODULE_NOT_FOUND` from the ESM loader, `MODULE_NOT_FOUND` from the CJS
  build's `require()`, both measured on node v22 rather than assumed — never a
  match against message text. It reads no plugin's private refusal semantics, so
  it does not compete with the "which stage threw" classifier the organizations
  block uses one screen below.

  The code is read through the error's `cause` chain, because a loader failure
  does not always arrive bare: a host that transforms modules can hand back its
  own error with the real one on `cause`. The **outermost** error carrying a
  `code` decides, so a plugin's typed refusal is never re-read as a resolution
  failure just because something deeper in its chain happens to be one.

  Fixed at all eleven optional loads (objectql, driver, app metadata, i18n,
  storage, realtime, auth, the setup/account app packages, security, REST,
  dispatcher). The REST site differed and is handled on its own terms: its `#3963`
  no-auth precondition was a `throw` _inside_ the load `try`, so DevPlugin's own
  refusal to serve a data API without auth was reported as
  `ℹ @objectstack/rest not installed` at debug level. That check now runs before
  the import and reports itself.

  Behaviour is otherwise unchanged: a failed slot stays empty and `init()` still
  returns. Whether DevPlugin should refuse to start when a driver refuses is a
  product-shape question and is deliberately not decided here.

- 2a37694: fix(plugin-dev,types): the production escape hatch stops being silent (#3900)

  `DevPlugin.init()` refuses to run under `NODE_ENV=production` (ADR-0115 D6), and
  `OS_ALLOW_DEV_PLUGIN` overrides that refusal. As shipped, the override returned
  early with **no output at all**: the process ran the development assembly while
  every log line and the ready banner read like an ordinary production start.

  That reproduces, one level up, the defect the guard exists to close. The guard's
  own precedent says so — `OS_ALLOW_DEGRADED_TENANCY` boots degraded _and brands
  it everywhere an operator looks_, and `OS_ALLOW_DRIVER_CONNECT_FAILURE`'s
  contract is "logged loudly at startup". An escape hatch that says nothing leaves
  the operator's only evidence of a degraded state in an env var they may not have
  set themselves.

  **The override now brands itself, twice.** A warning at `init()` — emitted
  before any assembly work, so it survives an assembly step that later throws —
  and a repeat on the ready banner, which is the surface an operator actually
  reads:

  ```
  ⚠ DEV ASSEMBLY UNDER NODE_ENV=production (OS_ALLOW_DEV_PLUGIN is set) — the boot
    guard was explicitly overridden. This process is running the DEVELOPMENT
    assembly, which is not hardened for production traffic (ADR-0115 D6).
      • Auth secret is the default published inside @objectstack/plugin-dev. It is
        public, so anyone can mint a session this stack accepts. Pass `authSecret`
        explicitly.
      • Data goes to the in-memory driver with persistence disabled — every record
        is lost when this process exits.
  ```

  Only hazards that are live for _that_ configuration are named: the secret line
  is suppressed when the operator passed their own `authSecret`, and the driver
  line when the `driver` toggle is off. The dev-admin seed is deliberately absent
  — `plugin-auth`'s `maybeSeedDevAdmin` is hard-gated to
  `NODE_ENV === 'development'` and cannot fire on this path, so warning about it
  would spend the attention the real hazards need.

  **New export — `resolveAllowDevPlugin()` (`@objectstack/types`).** The flag moves
  off a bare `process.env['OS_ALLOW_DEV_PLUGIN'] === '1'` and joins the
  `OS_ALLOW_*` family's shared truthy vocabulary, next to
  `resolveAllowDegradedTenancy` / `resolveAllowDriverConnectFailure`.

  FROM → TO for operators: `OS_ALLOW_DEV_PLUGIN=1` keeps working unchanged.
  `OS_ALLOW_DEV_PLUGIN=true` (and `on` / `yes`, case-insensitive, surrounding
  whitespace ignored) **now takes effect** where the strict comparison previously
  ignored it and failed the boot. That is a widening, in the direction an operator
  setting the flag already intended; falsy and unrecognised values still refuse to
  boot, and unset still means "fail fast". If you were relying on
  `OS_ALLOW_DEV_PLUGIN=true` being inert as a way to keep the guard armed, unset
  the variable instead.

  No change to the refusal path, which this issue re-verified end to end:
  `kernel.use()` only registers, `initPluginWithTimeout` does not catch,
  `bootstrap()` rethrows, and `os serve`'s outer handler prints the message and
  exits `1`. The `throw` is genuinely fatal here, so it needs none of the
  `process.exit(1)` the tenancy guard required for sitting inside a broad `catch`.

- 45dc446: Every in-memory fallback and dev stub now self-describes with the standard `__serviceInfo` descriptor, classified by what it actually is (#4058 step 1).

  ADR-0076 D12 gave services one way to say "I am not the real thing", but the producers never converged on it:

  - The kernel's own fallbacks (`createMemoryCache` / `Queue` / `Job` / `I18n` / `Metadata`) carried `_fallback: true` — a marker **no** consumer recognized, `readServiceSelfInfo` included — so both discovery builders reported them as fully `available`.
  - `plugin-dev` marked all of its implementations with the same `_dev: true`, normalized to `status: 'stub', handlerReady: false`. That declared a working in-memory search index exactly as fake as an AI stub returning invented text.

  Both now carry `__serviceInfo`, split by a rule that holds across the whole set:

  - **`degraded`** — really does the work, with reduced capability: `cache`, `queue`, `job`, `file-storage`, `search`, `i18n`, `metadata`, `workflow`, `realtime`. Its answers are true answers; the `message` names what is missing (no persistence, no scheduling timer, no state-machine validation, …).
  - **`stub`** — the answer is fabricated: `ai`, `automation`, `notification`, `data`, `auth`, `security.permissions`, `security.rls`, `security.fieldMasker`. Never to be mistaken for a capability.

  `handlerReady: false` is set independently wherever no HTTP handler serves the slot (`cache` / `queue` / `job` / `realtime`, and every `stub`).

  Discovery output changes accordingly — a kernel fallback that used to report `status: 'available'` now reports `degraded` with an explanatory message. No routing, gating, or dispatch behavior changes: every dispatcher domain still resolves services exactly as before. Consumers reading `discovery.services.*` get the truth instead of a uniform claim.

  For anything that duck-typed the old markers: `svc._fallback` / `svc._dev` → `readServiceSelfInfo(svc)` from `@objectstack/spec/api` (the legacy `_dev` key is still understood by that reader, so third-party stubs carrying it keep working).

- 0045682: feat(auth)!: membership grade is not a capability channel — the `sys_member.role`
  vocabulary is closed (ADR-0108, #3723)

  `sys_member.role` answers "what is your standing in this organization". It does
  not answer "what may you do" — that is what positions are for. One column was
  answering both.

  `resolve-authz-context` projects EVERY value stored in `sys_member.role` into
  `current_user.positions`, alongside the rows read from `sys_user_position`. So a
  business role handed out through the membership role _was_ capability — granted
  with none of the position system's controls: no `granted_by`, no ADR-0091
  validity window, no BU-subtree check, no `assignablePermissionSets` allowlist.
  That is what ADR-0057 D4 ruled out ("feed the names to better-auth **only** so
  invitations are accepted — **never as the authority for RBAC**"), what
  ADR-0090 D3's word ban restates (distribution = `position`), and what
  ADR-0095 D3 keeps out of the enforcement path.

  The vocabulary is therefore closed to the four framework-owned names:
  `owner` / `admin` / `delegated_admin` / `member`.

  **BREAKING — `additionalOrgRoles` is removed** from `AuthManagerOptions` and
  `AuthPluginOptions`, together with `plugin-auth/src/org-roles.ts` in full
  (`collectStackOrgRoles`, `collectRegisteredOrgRoles`,
  `normalizeAdditionalOrgRoles`, `membershipRoleOptions`,
  `withMembershipRoleOptions`, `membershipRoleLabel`, `orgRoleNames`,
  `MEMBERSHIP_ROLE_OBJECTS`, `OrgRoleDescriptor`, `OrgRoleInput`,
  `OrgRoleLogger`) and the `kernel:ready` derivation hook that fed them. From
  `@objectstack/spec`, `MEMBERSHIP_ROLE_NAME_PATTERN` and
  `MEMBERSHIP_ROLE_NAME_MIN_LENGTH` are removed — they existed only to validate
  app-supplied names. A TypeScript error is the intended failure: an option that
  is silently ignored is `declared ≠ enforced` one more time.

  FROM → TO:

  ```diff
  - new AuthPlugin({ additionalOrgRoles: ['sales_rep'] })
  + new AuthPlugin({ /* nothing — declare `sales_rep` as a position */ })

  - POST /organization/invite-member { email, role: 'sales_rep' }
  + POST /organization/invite-member { email, role: 'member',
  +                                    businessUnitId, positions: ['sales_rep'] }
  ```

  For an existing member, assign the position through `sys_user_position` (the
  governed write path). Invitation placement (ADR-0105 D8) is the one-step
  admission flow: issuance is authorized against the issuer's `adminScope` by
  dry-running `DelegatedAdminGate`, and acceptance writes real
  `sys_user_position` rows with a `granted_by` stamp. It reaches **further** than
  what it replaces — a delegated admin may use it within their subtree, where the
  membership-role route was open to org admins only (the invitation role cap holds
  anyone below admin grade to plain `member`).

  An invitation naming an app role now fails at better-auth's door with
  `ROLE_NOT_FOUND`, before any row is written.

  This reverses two changesets that were never consumed into a release
  (`app-org-roles-storable`, `auth-org-roles-self-derived`), so no published
  version ever offered the behaviour; both are removed rather than shipped and
  retracted in the same changelog. A pre-existing deployment could only have
  stored a custom value by direct DB write.

  Also derived rather than transcribed: `@objectstack/lint`'s `MEMBERSHIP_TIERS`
  now reads `BUILTIN_MEMBERSHIP_ROLES` from `@objectstack/spec`. The hand-kept
  copy carried `guest`, which the `sys_member.role` select has never offered — an
  approver authored as `{ type: 'org_membership_level', value: 'guest' }`
  resolved to nobody and the lint whose whole job is to catch that stayed silent.

- 7309c81: fix(driver-memory,spec): persistence is opt-in again — `new InMemoryDriver()` is pure in-memory (#4065)

  `InMemoryDriverConfig.persistence` defaulted to `'auto'`, and in Node.js `'auto'`
  means **file**. So a bare `new InMemoryDriver()` — the shape every caller in this
  repo used — silently wrote `.objectstack/data/memory-driver.json` into the process
  CWD and reloaded it on the next boot. The default is now `false`.

  **This restores the accepted design rather than replacing it.** #815, the issue
  that introduced the persistence capability, specified it as opt-in in requirement
  \#1 — "默认情况下不启用持久化（纯内存，行为不变）" — and listed
  `new InMemoryDriver()` under "纯内存" in its own config examples. The `'auto'`
  default was a drift from that spec.

  What let the drift survive is worth naming, because it is not "there was no
  test". `MemoryConfigSchema` _did_ pin the default, and asserted `'auto'`; the
  driver honoured `'auto'`; so spec and implementation agreed, and the pair looked
  verified. What nothing checked was whether the value they agreed on was the one
  #815 accepted. The driver's own `persistence.test.ts` could not have caught it
  either — every case there passes `persistence` explicitly, so the omitted-value
  path was untested on the implementation side. Both sides are now covered: three
  behavioural tests in `persistence.test.ts` (no CWD write, no cross-instance row
  carry-over, opt-in still persists) and the flipped schema assertion.

  **The symptom this fixes.** `packages/runtime/src/datasource-autoconnect.test.ts`
  seeds two rows with fixed ids and asserts the exact set. Run 1 passed and wrote
  the rows to disk; run 2 loaded them back, appended two more, and failed with four
  rows; run N had 2N. CI never saw it — every job is a fresh clone, so every CI run
  is run 1 — but `pnpm test` twice in one working tree could only ever go green
  once. The persisted file's `created_at` values, one pair per run, were the proof.

  (#4083 fixed that particular suite from the factory side, and its regression
  test is kept as-is. The blast radius was wider than one suite, though: **every**
  bare `new InMemoryDriver()` inherited the default, so any code path constructing
  one directly wrote to its working directory. Unit tests should not have write
  side effects on the CWD at all.)

  **Migrating.** Callers that want durability now ask for it:

  ```ts
  new InMemoryDriver(); // pure in-memory (new default)
  new InMemoryDriver({ persistence: "file" }); // Node.js, durable across restarts
  new InMemoryDriver({ persistence: "local" }); // browser, durable across reloads
  new InMemoryDriver({ persistence: "auto" }); // previous default behaviour
  ```

  The `'auto'` / `'file'` / `'local'` / custom-adapter paths are unchanged; only
  the value used when `persistence` is omitted moved.

  **Relationship to #4083.** That issue fixed the same hazard one consumer at a
  time, and landed first: `createDefaultDatasourceDriverFactory` now passes
  `persistence: false` for a declared `{ driver: 'memory' }` datasource and scopes
  an opted-in destination _per datasource_, and the dev sqlite step-down's
  last-resort rung passes `false` too. Both are kept exactly as #4083 wrote them.
  This change closes the half they deliberately left open — a directly-constructed
  `new InMemoryDriver()` — which is the path that still wrote into the working
  directory of whatever process happened to build one.

  The two are complementary, not redundant. #4083's per-datasource scoping is
  still the only thing that expands `'auto'`/`'file'`/`'local'` into a destination
  carrying the datasource name, so two pools that DO opt in never alias one file;
  its explicit `false` becomes belt-and-braces, which is the right posture for a
  path that must never persist.

  `DevPlugin`'s driver is now explicitly `persistence: false`, matching the cache,
  queue, job, i18n, storage and search stubs it ships beside — it was the one piece
  of that stack that quietly outlived the process.

  **One claim trimmed, no behaviour attached.** The class docstring called this a
  "production-ready implementation of the ObjectStack Driver Protocol". It stores
  no constraints at all — `create()` is a `table.push()` and `syncSchema()` only
  allocates an array — so there is no primary key, uniqueness, `NOT NULL`, foreign
  key or column typing, and `bulkCreate` lands duplicate ids where a SQL driver
  raises a violation (the second finding in #4065). The docstring now says so, and
  points test authors at in-memory SQLite. Per Prime Directive #10 the fix for
  `declared ≠ enforced` is to implement it, trim the claim, or file it; with this
  driver moving to maintenance-only the claim is what goes.

- 7e791e5: fix(plugin-dev): 请求了组织墙而企业包不可用时拒绝 init,不再只 warn 就无墙跑 (#5301)

  `DevPlugin` 请求了有墙 tenancy posture(`isolated` / `group`)却加载不到企业
  `@objectstack/organizations` 时,只打一条 `logger.warn` 就继续 boot。于是同一台机器上,
  **同一个事实**有两个相反的答案:

  | 入口                | 请求 `isolated`、企业包缺失                      | 结果                              |
  | ------------------- | ------------------------------------------------ | --------------------------------- |
  | `objectstack serve` | 拒绝启动(除非显式 `OS_ALLOW_DEGRADED_TENANCY=1`) | 安全                              |
  | `DevPlugin`(改前)   | warn 后继续                                      | **无墙服务流量**,且没人显式同意过 |

  ADR-0093 D5「请求了隔离就不得在没有隔离的情况下服务流量」是**部署**的性质,不是某一个
  入口的性质,所以 dev 装配路径欠同一个答案。#5262 让这条更容易被触发而不是更难:在它之前,
  只设 `OS_TENANCY_POSTURE` 的 dev 栈根本不进这个分支(那是 #5262 本身的缺陷),修好读数之后
  它会进分支、会加载失败,然后正好走这条 fail-open 的路。

  **改为 `throw`,不是 `process.exit(1)`。** `serve.ts` 必须 `process.exit`,因为它那道闸
  嵌在会吞异常的 AuthPlugin `try` 里;`DevPlugin` 是**库形态**的装配插件,对宿主进程没有处置权,
  嵌入方(测试、脚本、父应用)有权 catch 它。而且它的 boot 链不吞异常——`kernel.use()` 只登记、
  `initPluginWithTimeout` 不 catch、`bootstrap()` 会 rethrow——所以 `throw` 能真的中止 boot,
  与同文件 `assertNotProduction()` 的既有依据一致。

  **照 #4818 分两阶段,两种失败两种诊断:**

  - **阶段 1(import 失败 = 包缺失)**:`OS_ALLOW_DEGRADED_TENANCY` 生效。未设则拒绝 init,
    报文里点名被请求的 posture 和全部出路;设了则照旧 warn 后降级继续,而且这条 warn 仍然
    如实说明墙是 INACTIVE。判定用的是 `resolveAllowDegradedTenancy()`——和 `serve.ts`
    同一个 resolver,所以两个入口对「显式同意」的定义不可能漂移。
  - **阶段 2(construct / init 失败 = 包在、插件自己拒绝)**:hatch **不覆盖**,一律中止。
    该 hatch 的含义始终是「这个能力**缺席**,我接受降级」,而不是「替我越过插件正在执行的闸」;
    让它放行会把插件的许可证/前置条件检查降格成一个环境变量。报文原样转述插件自己的说法,
    框架不解释,并明说这**不是**缺包问题,省掉一轮「去查安装」的排查。

  阶段 2 在 `DevPlugin` 里比 `serve.ts` 多一处落点:`serve` 把插件交给 `kernel.use()`,
  其 Phase-1 循环会 rethrow init 失败;而 `DevPlugin` 自己 init 子插件,那个循环刻意是
  best-effort(记一条 error 继续,dev 栈才能在缺包时照常起)。对这一个子插件,best-effort
  默认就是同一个 fail-open,所以它现在单独例外——其余子插件的容错**完全不变**。

  **迁移。** 只影响「请求了有墙 posture 且企业包不可用」的 dev 栈——此前它静默降级,现在会
  拒绝启动。若确实要在无墙状态下继续跑,显式设 `OS_ALLOW_DEGRADED_TENANCY=1`,与
  `objectstack serve` 的做法一致。单组织(`single` posture,即默认)栈完全不受影响,
  不进这个分支,也不需要这个 hatch。

- 2ddba89: fix(tenancy): eight sites answered "is this deployment multi-org?" with the demoted `OS_MULTI_ORG_ENABLED` (#5262)

  ADR-0105 D1 made `OS_TENANCY_POSTURE` the authoritative knob and demoted
  `OS_MULTI_ORG_ENABLED` to a back-compat _input_ of `resolveTenancyPosture()`.
  A deployment configured the documented way — `OS_TENANCY_POSTURE=isolated` (or
  `group`), legacy boolean unset — therefore reads `false` from
  `resolveMultiOrgEnabled()` while running a fully mounted organization wall.
  #5233 corrected two sites in `plugin-auth`; a census found eight more, all
  written before that function's doc comment was corrected. Third recurrence of
  the shape (cloud#1020, #5233).

  Each site was judged separately for **which** posture answers its question —
  what the operator REQUESTED, or what the `tenancy` service reports is actually
  IN FORCE — rather than converted mechanically:

  - `objectql` `SchemaRegistry` — the env-derived multi-tenant default. Reads the
    REQUESTED posture (it is constructed below the kernel, with no service
    registry to ask). The `organization_id` column was always provisioned; what
    diverged is its INDEX, so a posture-only deployment ran the Layer 0 wall's
    hottest predicate unindexed while SecurityPlugin compiled that same wall.
  - `plugin-dev` — whether to load the enterprise `@objectstack/organizations`.
    REQUESTED posture, mirroring `serve.ts`: this branch is what mounts the wall,
    so asking whether the wall is up would be circular. A posture-only dev stack
    previously never loaded the package at all and served traffic unwalled. Its
    diagnostic now names the posture that was requested instead of asserting
    `OS_MULTI_ORG_ENABLED=true` at an operator who never set it.
  - `runtime` `AppPlugin` (inline seed + hot-reload seeder) — EFFECTIVE posture,
    via the `tenancy` service. These ask "will the per-org replay run instead of
    me?", and on an ADR-0093 D5 degraded boot that replay does not exist, so
    keying on the request would defer to a replay that can never happen. Walled
    deployments previously inline-seeded exactly the NULL-organization rows the
    code's own comment exists to avoid.
  - `cloud-connection` marketplace local install (install-time seed + rehydrate
    heal) — EFFECTIVE posture, same reasoning. The install path is a write path:
    a walled deployment wrote every sample row with no `organization_id`, landing
    the app's data outside the wall its own reads apply.
  - `driver-sql` `isMultiTenantMode()` — REQUESTED posture (a driver has no
    kernel to ask, and a suppressed warning is the costlier error for a
    diagnostic). It also no longer memoises into `_multiTenantMode`: that froze a
    process-level fact into a per-instance verdict on whichever write landed
    first. The gate now resolves live, which is affordable because
    `auditMissingTenant` consults it only after the `tenantId` early-out.
  - `cli` `os verify` — REQUESTED posture. This one produced a green verification
    run over an unverified property: a posture-only deployment silently skipped
    every multi-tenant proof and exited 0.

  **No configuration change is needed anywhere.** Deployments setting only
  `OS_MULTI_ORG_ENABLED=true` keep working unchanged — `resolveTenancyPosture()`
  falls back to it — and the `OS_TENANCY_POSTURE=isolated` + `OS_MULTI_ORG_ENABLED=true`
  belt-and-braces configuration stays valid. Deployments that set only
  `OS_TENANCY_POSTURE` can now drop the redundant boolean. Single-org behaviour is
  unchanged at every site; only the knob each one reads is corrected.

- a3cb9c8: Retire the dev-mode `analytics` stub, and make the dispatcher gate `/analytics` on `handlerReady` rather than on service presence (#4000).

  Retiring the degraded analytics shim (#3891) made an empty `analytics` slot the honest signal: `/api/v1/analytics/*` 404s and discovery reports `unavailable`. `plugin-dev` refilled that slot with a stub, which re-created the retired shape in dev mode — the dispatcher gated on "is a service registered", so the stub was called like a real engine and its empty result came back as a 200.

  - `plugin-dev` no longer registers an `analytics` dev stub; the slot stays empty (`NO_DEV_STUB_SERVICES`). Every other dev stub is unchanged.
  - The `/analytics` domain, its route-mount gate, and discovery's `routes`/`features` now share one predicate (`isAnalyticsServiceServeable`): a service that self-declares `handlerReady: false` (ADR-0076 D12 — `__serviceInfo`, or plugin-dev's legacy `_dev: true`) is treated as an empty slot. A `degraded` implementation that genuinely serves requests keeps serving; `discovery.services.analytics` still reports a registered stub as `status: 'stub'`, which says more than `unavailable` would.

  FROM → TO for dev setups that relied on the stub answering `POST /api/v1/analytics/query` with `{ rows: [], fields: [] }`: install the real engine — `@objectstack/service-analytics` runs an InMemory strategy and needs no database of its own. Nothing else changes; hosts that already install it (including `os serve`, where `analytics` is in `ALWAYS_ON_CAPABILITIES`) are unaffected.

- 4be9d99: fix(runtime,hono,plugin-dev): retire the dispatcher's `/storage` bridge — it never spoke the storage contract (#4087)

  `POST /api/v1/storage/upload` and `GET /api/v1/storage/file/:id` were a
  dispatcher-side bridge to the `file-storage` service slot, written against a
  service shape that does not exist:

  - **Upload** called the contract's `upload(key, data, options?)` as
    `upload(file, { request })` — the parsed file object landed in the `key`
    slot and `{ request }` in `data`. That is a `TypeError` against every
    implementation in the repo (`S3StorageAdapter`, `LocalStorageAdapter`,
    `SwappableStorageService`, plugin-dev's in-memory one), not a
    near-miss: `Buffer.from({}) → ERR_INVALID_ARG_TYPE`, or an object used as
    an S3 object key / `path.join` segment.
  - **Download** branched on `result.url` / `result.redirect` / `result.stream`
    / `result.mimeType` while the contract's `download(key)` resolves a
    `Buffer`, so every branch fell through and the route answered a
    JSON-serialized Buffer.

  Both routes are removed, along with `HttpDispatcher.handleStorage()`, the
  `/storage` domain registration, the dispatcher-plugin mounts and the two route
  ledger rows.

  **Migration.** There is nothing to migrate off in practice — neither route
  could complete a request. (They were reachable: `service-storage` mounts
  `/storage/upload/presigned`, not `/storage/upload`, so nothing shadowed them.
  They simply had no caller — no SDK method builds those URLs.)
  `/api/v1/storage` is `@objectstack/service-storage`'s surface and always was
  the working one:

  - Upload — FROM `POST /api/v1/storage/upload` TO the presigned protocol
    (`POST /storage/upload/presigned` → direct `PUT` to the returned URL →
    `POST /storage/upload/complete`), or `client.storage.upload(file)`, which
    runs all three steps.
  - Download — FROM `GET /api/v1/storage/file/:id` TO
    `GET /storage/files/:fileId/url` (`client.storage.getDownloadUrl(fileId)`)
    for a signed URL, or `GET /storage/files/:fileId` for a stable browser URL
    that 302s to it.

  Install `@objectstack/service-storage` to get those routes; without it
  `/api/v1/storage` now has no handler, which is the same answer every other
  uninstalled capability gives.

  Two follow-on corrections keep `declared === enforced`:

  - `@objectstack/hono` no longer mounts `app.all('<prefix>/storage/*')`. That
    wildcard claimed the whole `/storage` subtree for the two dead routes, so
    every other path under it — service-storage's protocol above all — got the
    bridge's own 404 rather than falling through. Storage is ordinary catch-all
    traffic now.
  - Discovery keeps gating `routes.storage` on `isServiceServeable` — the shared
    `handlerReady` predicate #4058 step 2 introduced — and plugin-dev's in-memory
    implementation now self-declares `handlerReady: false`. #4058 deliberately
    left that one serving because the `/storage` bridge was still there to serve
    it; with the bridge retired nothing routes HTTP to that slot, so `false` is
    the honest value — the position `realtime` has held since ADR-0076 D12. The
    implementation keeps working for in-process callers; it is simply no longer
    advertised as a reachable HTTP capability.

- Updated dependencies [c9c2d92]
- Updated dependencies [50616d9]
- Updated dependencies [bc35e00]
- Updated dependencies [430dcc2]
- Updated dependencies [690ccf2]
- Updated dependencies [6a67d7a]
- Updated dependencies [333a374]
- Updated dependencies [6e141bc]
- Updated dependencies [9fe9c1d]
- Updated dependencies [da5d1b4]
- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [30536e3]
- Updated dependencies [08b5a3d]
- Updated dependencies [e027b3e]
- Updated dependencies [48fcf70]
- Updated dependencies [e6ac4bd]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [d99aeb3]
- Updated dependencies [f6609e6]
- Updated dependencies [4727eb8]
- Updated dependencies [a70358a]
- Updated dependencies [0ecc656]
- Updated dependencies [a4e2684]
- Updated dependencies [06772eb]
- Updated dependencies [d4e0809]
- Updated dependencies [739f496]
- Updated dependencies [80334c7]
- Updated dependencies [f63cd09]
- Updated dependencies [97e7e3c]
- Updated dependencies [0c90ece]
- Updated dependencies [195ad76]
- Updated dependencies [c2bbd97]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [257d97a]
- Updated dependencies [5823d59]
- Updated dependencies [3140f9c]
- Updated dependencies [9500ba4]
- Updated dependencies [3ec8186]
- Updated dependencies [6169615]
- Updated dependencies [fa3d0cf]
- Updated dependencies [698cbc2]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [a749273]
- Updated dependencies [99736a0]
- Updated dependencies [134df4f]
- Updated dependencies [fe67e34]
- Updated dependencies [b1863a5]
- Updated dependencies [b1863a5]
- Updated dependencies [3d3fddf]
- Updated dependencies [fdb4f50]
- Updated dependencies [270650f]
- Updated dependencies [956e7f9]
- Updated dependencies [3aef718]
- Updated dependencies [1bd5652]
- Updated dependencies [735f850]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [8828b9e]
- Updated dependencies [ffb003c]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [a8940e4]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [bb1ce2e]
- Updated dependencies [f724f69]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [63f3b87]
- Updated dependencies [c44dd5e]
- Updated dependencies [06be54e]
- Updated dependencies [28ad90e]
- Updated dependencies [76d74ec]
- Updated dependencies [201b31f]
- Updated dependencies [e6b1b69]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [e2616e0]
- Updated dependencies [6fa1827]
- Updated dependencies [6fdc5c6]
- Updated dependencies [0e79785]
- Updated dependencies [8b9d71e]
- Updated dependencies [7e7a605]
- Updated dependencies [05154a1]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [6877e9a]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [0f12193]
- Updated dependencies [0bab8bb]
- Updated dependencies [f7df82c]
- Updated dependencies [840ee4b]
- Updated dependencies [978fed2]
- Updated dependencies [c36abfe]
- Updated dependencies [cfc293f]
- Updated dependencies [587fc91]
- Updated dependencies [d085670]
- Updated dependencies [de70b42]
- Updated dependencies [2f6516e]
- Updated dependencies [01c0bae]
- Updated dependencies [b313fde]
- Updated dependencies [9b6fe7c]
- Updated dependencies [64cd010]
- Updated dependencies [fb3d99b]
- Updated dependencies [328ccc5]
- Updated dependencies [1986594]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [3c8cfd1]
- Updated dependencies [52200b4]
- Updated dependencies [cdfbee2]
- Updated dependencies [ad4af62]
- Updated dependencies [debe2f6]
- Updated dependencies [d44dbfa]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [ad047d2]
- Updated dependencies [8c711fb]
- Updated dependencies [f1cc3a3]
- Updated dependencies [09e4547]
- Updated dependencies [97b0798]
- Updated dependencies [f92096b]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [2826d1e]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [5a84d41]
- Updated dependencies [84e7be9]
- Updated dependencies [91f4c78]
- Updated dependencies [ddc2527]
- Updated dependencies [820eff9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [59768f7]
- Updated dependencies [0f8ad09]
- Updated dependencies [ad878e7]
- Updated dependencies [553a47f]
- Updated dependencies [43a7a8d]
- Updated dependencies [116c0d9]
- Updated dependencies [a98085f]
- Updated dependencies [2e4274d]
- Updated dependencies [941dec4]
- Updated dependencies [20b1a9e]
- Updated dependencies [344a22a]
- Updated dependencies [4827e91]
- Updated dependencies [fec2f0e]
- Updated dependencies [8d895ff]
- Updated dependencies [ea24593]
- Updated dependencies [86f7a20]
- Updated dependencies [7a40b7a]
- Updated dependencies [7cf1531]
- Updated dependencies [f2eb850]
- Updated dependencies [586d6f7]
- Updated dependencies [8bd437f]
- Updated dependencies [5046afe]
- Updated dependencies [984396b]
- Updated dependencies [9f747ee]
- Updated dependencies [d0fea33]
- Updated dependencies [2d14b35]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [203a449]
- Updated dependencies [8f9689f]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [3028326]
- Updated dependencies [f6472d7]
- Updated dependencies [6dcbbc3]
- Updated dependencies [c546c89]
- Updated dependencies [57a3bb3]
- Updated dependencies [627e65a]
- Updated dependencies [4c5df00]
- Updated dependencies [b16dcb4]
- Updated dependencies [22df871]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [fe2dfa1]
- Updated dependencies [c497d26]
- Updated dependencies [6f6fec7]
- Updated dependencies [e8dc61e]
- Updated dependencies [51fb081]
- Updated dependencies [9c82146]
- Updated dependencies [5f9a987]
- Updated dependencies [5f9a987]
- Updated dependencies [744b8f5]
- Updated dependencies [9f5cc79]
- Updated dependencies [ac37fc6]
- Updated dependencies [36c2f00]
- Updated dependencies [9f060e5]
- Updated dependencies [bc17d39]
- Updated dependencies [2f3e793]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [78caf51]
- Updated dependencies [7d21581]
- Updated dependencies [bbdbf28]
- Updated dependencies [93929c2]
- Updated dependencies [37785ed]
- Updated dependencies [62a789b]
- Updated dependencies [2e284b2]
- Updated dependencies [d8e8d9c]
- Updated dependencies [789ad63]
- Updated dependencies [f2445c9]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [3905c00]
- Updated dependencies [4335497]
- Updated dependencies [fccec22]
- Updated dependencies [2af1988]
- Updated dependencies [b3a2318]
- Updated dependencies [0af50a3]
- Updated dependencies [f7d80f4]
- Updated dependencies [fce14ab]
- Updated dependencies [43ca399]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [db31402]
- Updated dependencies [a0a206f]
- Updated dependencies [6df5135]
- Updated dependencies [2e836de]
- Updated dependencies [e0f300b]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [db02d47]
- Updated dependencies [b5bdf48]
- Updated dependencies [23338c3]
- Updated dependencies [6af87d7]
- Updated dependencies [7309c81]
- Updated dependencies [d3f2ff6]
- Updated dependencies [b7550d6]
- Updated dependencies [0164f40]
- Updated dependencies [e295ad1]
- Updated dependencies [1003125]
- Updated dependencies [12a19a8]
- Updated dependencies [6e62a93]
- Updated dependencies [ecda20c]
- Updated dependencies [6e62a93]
- Updated dependencies [fc968af]
- Updated dependencies [3f86a57]
- Updated dependencies [5b843fb]
- Updated dependencies [10c4ea9]
- Updated dependencies [62b6a2f]
- Updated dependencies [7e5af5c]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [9d1d9c7]
- Updated dependencies [8140915]
- Updated dependencies [a019e52]
- Updated dependencies [e8f8f6c]
- Updated dependencies [41dcda3]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [846ed1f]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [fae74b5]
- Updated dependencies [4ff8abf]
- Updated dependencies [c931e53]
- Updated dependencies [5c04b2a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [545d931]
- Updated dependencies [e650d67]
- Updated dependencies [121852d]
- Updated dependencies [d8f65fe]
- Updated dependencies [58ffcab]
- Updated dependencies [04476e7]
- Updated dependencies [de6b7f1]
- Updated dependencies [67bf2e2]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [c6d1cb4]
- Updated dependencies [6513c17]
- Updated dependencies [462b713]
- Updated dependencies [36030ff]
- Updated dependencies [e38db3d]
- Updated dependencies [3949a43]
- Updated dependencies [a225ef5]
- Updated dependencies [0a515c8]
- Updated dependencies [79228cd]
- Updated dependencies [6117f7b]
- Updated dependencies [be25f97]
- Updated dependencies [48c110e]
- Updated dependencies [87aca93]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [63b33e6]
- Updated dependencies [2c1988c]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [366105c]
- Updated dependencies [c9d254a]
- Updated dependencies [891d345]
- Updated dependencies [c8124e5]
- Updated dependencies [9e8f04d]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [376a061]
- Updated dependencies [ff17642]
- Updated dependencies [c142ced]
- Updated dependencies [211abdb]
- Updated dependencies [b3363e9]
- Updated dependencies [c3bcb42]
- Updated dependencies [19e3e6e]
- Updated dependencies [eda599e]
- Updated dependencies [a1a4140]
- Updated dependencies [c20b875]
- Updated dependencies [7c7e246]
- Updated dependencies [89e9808]
- Updated dependencies [8e17759]
- Updated dependencies [7bf3d1c]
- Updated dependencies [f4d7f1d]
- Updated dependencies [2ef1807]
- Updated dependencies [c519533]
- Updated dependencies [f35cdc5]
- Updated dependencies [9ce0ca9]
- Updated dependencies [d03fe25]
- Updated dependencies [2a37694]
- Updated dependencies [217e2e6]
- Updated dependencies [4dc14cc]
- Updated dependencies [2672f85]
- Updated dependencies [b3de0dd]
- Updated dependencies [fec7848]
- Updated dependencies [20bc357]
- Updated dependencies [0373d52]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [4f30943]
- Updated dependencies [db9c331]
- Updated dependencies [86a71d1]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [217b791]
- Updated dependencies [bb192c4]
- Updated dependencies [fd8521f]
- Updated dependencies [35b36f2]
- Updated dependencies [86e6f6c]
- Updated dependencies [cbedd62]
- Updated dependencies [19aaf4b]
- Updated dependencies [0e4a7fb]
- Updated dependencies [98e7cc7]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [9ea2bc5]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [d4df105]
- Updated dependencies [4615a18]
- Updated dependencies [4cf7c61]
- Updated dependencies [f505689]
- Updated dependencies [76682cb]
- Updated dependencies [d9fa683]
- Updated dependencies [32d3800]
- Updated dependencies [2b63a00]
- Updated dependencies [606d577]
- Updated dependencies [4384921]
- Updated dependencies [262e40d]
- Updated dependencies [55da611]
- Updated dependencies [d367f03]
- Updated dependencies [e2798fa]
- Updated dependencies [e2798fa]
- Updated dependencies [06ba036]
- Updated dependencies [3c628ce]
- Updated dependencies [347f460]
- Updated dependencies [c2d9098]
- Updated dependencies [0fd8556]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [4c45be1]
- Updated dependencies [18b8eaa]
- Updated dependencies [ac471a0]
- Updated dependencies [6fde910]
- Updated dependencies [60ae58e]
- Updated dependencies [9c82b89]
- Updated dependencies [7f62706]
- Updated dependencies [60cbf9d]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [e906126]
- Updated dependencies [ce92674]
- Updated dependencies [08363a0]
- Updated dependencies [444de5b]
- Updated dependencies [8a341a4]
- Updated dependencies [78adc2e]
- Updated dependencies [0f17114]
- Updated dependencies [a227ed7]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [81e2744]
- Updated dependencies [277eb36]
- Updated dependencies [41e605e]
- Updated dependencies [2649ccb]
- Updated dependencies [1eb13a0]
- Updated dependencies [a70cd0a]
- Updated dependencies [c52e608]
- Updated dependencies [96d3d4d]
- Updated dependencies [9613396]
- Updated dependencies [3f7b4ff]
- Updated dependencies [74155c7]
- Updated dependencies [742a6a5]
- Updated dependencies [b5f9397]
- Updated dependencies [1b2eb1b]
- Updated dependencies [afa6aa5]
- Updated dependencies [ed77493]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [58a03d2]
- Updated dependencies [c39d713]
- Updated dependencies [b7d3be4]
- Updated dependencies [afb83d3]
- Updated dependencies [2a0d65e]
- Updated dependencies [2bacd1a]
- Updated dependencies [e47b342]
- Updated dependencies [4c54037]
- Updated dependencies [dc530b4]
- Updated dependencies [9f601e8]
- Updated dependencies [6a9dec6]
- Updated dependencies [0f7157b]
- Updated dependencies [4dc1c7d]
- Updated dependencies [d9bef45]
- Updated dependencies [f598aa8]
- Updated dependencies [4dfd002]
- Updated dependencies [f549a0d]
- Updated dependencies [51c5227]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [77be690]
- Updated dependencies [2b1e37f]
- Updated dependencies [245d1dc]
- Updated dependencies [6029cc1]
- Updated dependencies [4ed7ed4]
- Updated dependencies [d2d6e4c]
- Updated dependencies [ce1f100]
- Updated dependencies [9b9b70f]
- Updated dependencies [f0d6594]
- Updated dependencies [f5a9bc2]
- Updated dependencies [e59786e]
- Updated dependencies [2fa4ca1]
- Updated dependencies [bcf1112]
- Updated dependencies [baeb4f0]
- Updated dependencies [29488cc]
- Updated dependencies [2ad1eba]
- Updated dependencies [881a3cc]
- Updated dependencies [199ec47]
- Updated dependencies [66360f3]
- Updated dependencies [f5a2320]
- Updated dependencies [ad6317b]
- Updated dependencies [811c30c]
- Updated dependencies [a4a85c8]
- Updated dependencies [859cb83]
- Updated dependencies [07a4e26]
- Updated dependencies [9774b78]
- Updated dependencies [8a88885]
- Updated dependencies [deb538f]
- Updated dependencies [05d8a54]
- Updated dependencies [b49ccfd]
- Updated dependencies [c7406b0]
- Updated dependencies [5b89711]
- Updated dependencies [edff010]
- Updated dependencies [85d95e7]
- Updated dependencies [08cd163]
- Updated dependencies [0c8a22f]
- Updated dependencies [6f98c2d]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [763931e]
- Updated dependencies [ec975f1]
- Updated dependencies [c892829]
- Updated dependencies [2c19383]
- Updated dependencies [385c4b0]
- Updated dependencies [168f60f]
- Updated dependencies [b07d829]
- Updated dependencies [de9af8a]
- Updated dependencies [eb4204b]
- Updated dependencies [a80302a]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [474f131]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [e8d0c21]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [c4df271]
- Updated dependencies [c8d6f6e]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [d97f2a2]
- Updated dependencies [7dc1067]
- Updated dependencies [4f13be2]
- Updated dependencies [a41ba5c]
- Updated dependencies [307e0fe]
- Updated dependencies [189854c]
- Updated dependencies [d9cac60]
- Updated dependencies [5d4de37]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [edb4af0]
- Updated dependencies [f09a2e7]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
- Updated dependencies [45dc446]
- Updated dependencies [dfa8bad]
- Updated dependencies [d4720ca]
- Updated dependencies [43ff598]
- Updated dependencies [1fe436d]
- Updated dependencies [7cdbcbb]
- Updated dependencies [e5a4d26]
- Updated dependencies [839982e]
- Updated dependencies [623e555]
- Updated dependencies [0e96e46]
- Updated dependencies [7674859]
- Updated dependencies [c1d44f7]
- Updated dependencies [cb5a75e]
- Updated dependencies [84b6e58]
- Updated dependencies [f160ba4]
- Updated dependencies [59b794f]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [db59e9c]
- Updated dependencies [fc3a36a]
- Updated dependencies [ab9fb5c]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [290d944]
- Updated dependencies [042b9ee]
- Updated dependencies [55011af]
- Updated dependencies [284e7d2]
- Updated dependencies [b25a116]
- Updated dependencies [02dc076]
- Updated dependencies [f985b3f]
- Updated dependencies [795b6e1]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [175d789]
- Updated dependencies [f549a0d]
- Updated dependencies [127f091]
- Updated dependencies [427344c]
- Updated dependencies [8af76ae]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [b85cc54]
- Updated dependencies [a36db28]
- Updated dependencies [7a8476f]
- Updated dependencies [518ca7a]
- Updated dependencies [d1cabaa]
- Updated dependencies [41642b0]
- Updated dependencies [aff9e56]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9a4932a]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [9e2caf3]
- Updated dependencies [889d1b9]
- Updated dependencies [53ef057]
- Updated dependencies [4856789]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [a92b179]
- Updated dependencies [c3f4916]
- Updated dependencies [65ac468]
- Updated dependencies [ef5e72d]
- Updated dependencies [55dbbba]
- Updated dependencies [33e0385]
- Updated dependencies [dac6a08]
- Updated dependencies [72c3c86]
- Updated dependencies [9fd9ae7]
- Updated dependencies [3670cf9]
- Updated dependencies [2d8dba3]
- Updated dependencies [7f1a635]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [f9fc874]
- Updated dependencies [d62f8eb]
- Updated dependencies [d0a5ceb]
- Updated dependencies [a7586cd]
- Updated dependencies [4c5e80e]
- Updated dependencies [fce8e49]
- Updated dependencies [313d7be]
- Updated dependencies [4b5702a]
- Updated dependencies [011b386]
- Updated dependencies [5faeac6]
- Updated dependencies [e18a162]
- Updated dependencies [394b7a1]
- Updated dependencies [ce92674]
- Updated dependencies [5d3ced9]
- Updated dependencies [9fa6bab]
- Updated dependencies [0f2fdcd]
- Updated dependencies [d6d1a50]
- Updated dependencies [cf2c9b7]
- Updated dependencies [8ffa8b9]
- Updated dependencies [d127ff0]
- Updated dependencies [674ac99]
- Updated dependencies [833b512]
- Updated dependencies [9881074]
- Updated dependencies [af05400]
- Updated dependencies [61dc08e]
- Updated dependencies [8dcf607]
- Updated dependencies [ea1d916]
- Updated dependencies [b691ba9]
- Updated dependencies [465c5fc]
- Updated dependencies [36d90fc]
- Updated dependencies [1eadac0]
- Updated dependencies [7777e8f]
- Updated dependencies [c804f19]
- Updated dependencies [7c2f7dd]
- Updated dependencies [9b86cf6]
- Updated dependencies [9b26699]
- Updated dependencies [c51ffa5]
- Updated dependencies [d063a96]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [677b591]
- Updated dependencies [fa48973]
- Updated dependencies [cf7c694]
- Updated dependencies [ddd0f06]
- Updated dependencies [d77d1b7]
- Updated dependencies [0f9faa2]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [5b79a34]
- Updated dependencies [502564d]
- Updated dependencies [603cab8]
- Updated dependencies [c757854]
- Updated dependencies [471839d]
- Updated dependencies [507b92a]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [dbe92a7]
- Updated dependencies [6146b67]
- Updated dependencies [fc71b84]
- Updated dependencies [df95346]
- Updated dependencies [3dede58]
- Updated dependencies [c6b6bb4]
- Updated dependencies [e1fa8d5]
- Updated dependencies [594508e]
- Updated dependencies [07383fe]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [402f534]
- Updated dependencies [99b4392]
- Updated dependencies [591f675]
- Updated dependencies [9e9445b]
- Updated dependencies [3987a48]
- Updated dependencies [f3e26b7]
- Updated dependencies [8e0bb68]
- Updated dependencies [73dc89b]
- Updated dependencies [0045682]
- Updated dependencies [9bf4dd0]
- Updated dependencies [69fde55]
- Updated dependencies [7309c81]
- Updated dependencies [45d5bd2]
- Updated dependencies [60a7a2d]
- Updated dependencies [870f90c]
- Updated dependencies [6ceffe0]
- Updated dependencies [667192b]
- Updated dependencies [2f59da0]
- Updated dependencies [114e727]
- Updated dependencies [7372d46]
- Updated dependencies [8aacf94]
- Updated dependencies [5e247fd]
- Updated dependencies [a6cd2c1]
- Updated dependencies [fc3a819]
- Updated dependencies [83a3b1f]
- Updated dependencies [2443bb4]
- Updated dependencies [d56012f]
- Updated dependencies [1a53a02]
- Updated dependencies [75fd301]
- Updated dependencies [623d008]
- Updated dependencies [495019b]
- Updated dependencies [54adb1f]
- Updated dependencies [73648ba]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [fdca3a1]
- Updated dependencies [1507ba3]
- Updated dependencies [9051802]
- Updated dependencies [20bc1ec]
- Updated dependencies [1c625ca]
- Updated dependencies [2f8328c]
- Updated dependencies [a954634]
- Updated dependencies [2a6c279]
- Updated dependencies [9319586]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [7180ed5]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [33a5ff4]
- Updated dependencies [39eb01b]
- Updated dependencies [071d0dc]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [7bc02f4]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [bf42e76]
- Updated dependencies [edbf873]
- Updated dependencies [3208222]
- Updated dependencies [c5adfe1]
- Updated dependencies [97ace2a]
- Updated dependencies [26e1029]
- Updated dependencies [0a936ea]
- Updated dependencies [90bbf25]
- Updated dependencies [023c00b]
- Updated dependencies [eb91eba]
- Updated dependencies [8fbed3b]
- Updated dependencies [083c414]
- Updated dependencies [42da73d]
- Updated dependencies [01e124d]
- Updated dependencies [1cae606]
- Updated dependencies [4addd9d]
- Updated dependencies [ef7b5ef]
- Updated dependencies [9514767]
- Updated dependencies [8f20201]
- Updated dependencies [155507e]
- Updated dependencies [3a27c46]
- Updated dependencies [e3c8ed0]
- Updated dependencies [643b7c7]
- Updated dependencies [fa6dd59]
- Updated dependencies [018d22c]
- Updated dependencies [7bba90b]
- Updated dependencies [8813b90]
- Updated dependencies [108ba8d]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [55bbefc]
- Updated dependencies [030125b]
- Updated dependencies [7ce02eb]
- Updated dependencies [f1da948]
- Updated dependencies [b9cc17d]
- Updated dependencies [255f2d7]
- Updated dependencies [29308ba]
- Updated dependencies [759a53a]
- Updated dependencies [b4ad984]
- Updated dependencies [00e9196]
- Updated dependencies [bfe689b]
- Updated dependencies [e7a7506]
- Updated dependencies [a9f32df]
- Updated dependencies [75f82f3]
- Updated dependencies [aeb9b27]
- Updated dependencies [1203bb2]
- Updated dependencies [7d27da0]
- Updated dependencies [d0d5205]
- Updated dependencies [de113a4]
- Updated dependencies [caf144a]
- Updated dependencies [db8c285]
- Updated dependencies [8c767f5]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [0d24078]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [b4b2c7d]
- Updated dependencies [2ee1ab9]
- Updated dependencies [2934761]
- Updated dependencies [b295e4b]
- Updated dependencies [61ea810]
- Updated dependencies [a3c0865]
- Updated dependencies [2233a85]
- Updated dependencies [67452d1]
- Updated dependencies [089767f]
- Updated dependencies [a13827e]
- Updated dependencies [66d99ec]
- Updated dependencies [de43f94]
- Updated dependencies [5b8f95b]
- Updated dependencies [cb43296]
- Updated dependencies [0d9a779]
- Updated dependencies [91eddca]
- Updated dependencies [b61afc1]
- Updated dependencies [4c31321]
- Updated dependencies [2c81b92]
- Updated dependencies [79021fc]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [62dd69a]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [7dbf4c3]
- Updated dependencies [e15e679]
- Updated dependencies [2ddba89]
- Updated dependencies [2ab1257]
- Updated dependencies [4b0ebdb]
- Updated dependencies [0fc6219]
- Updated dependencies [061406d]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [be7945a]
- Updated dependencies [d586366]
- Updated dependencies [54fe9d5]
- Updated dependencies [3ac243a]
- Updated dependencies [ef7845a]
- Updated dependencies [4cc4fb7]
- Updated dependencies [9b2d720]
- Updated dependencies [95ef5c0]
- Updated dependencies [97b6658]
- Updated dependencies [28d1eb7]
- Updated dependencies [06770c0]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [27358d5]
- Updated dependencies [1c3da1f]
- Updated dependencies [c1f344b]
- Updated dependencies [1fa224a]
- Updated dependencies [db48ad5]
- Updated dependencies [3eb1b2b]
- Updated dependencies [9c93465]
- Updated dependencies [a34fd2e]
- Updated dependencies [ebb209c]
- Updated dependencies [76bcb83]
- Updated dependencies [37a8f2b]
- Updated dependencies [e50e479]
- Updated dependencies [c41828d]
- Updated dependencies [3fb42d2]
- Updated dependencies [8e08bc3]
- Updated dependencies [441d79f]
- Updated dependencies [59b85c0]
- Updated dependencies [16adb3c]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [78f0be8]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [35f7fb4]
- Updated dependencies [0410522]
- Updated dependencies [63b33e6]
- Updated dependencies [f163028]
- Updated dependencies [814db6d]
- Updated dependencies [a5302c7]
- Updated dependencies [9c5abf4]
- Updated dependencies [dc6abfd]
- Updated dependencies [82397b6]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [4df747c]
- Updated dependencies [2a44c1d]
- Updated dependencies [7084313]
- Updated dependencies [31fb03d]
- Updated dependencies [47a4e67]
- Updated dependencies [f07808c]
- Updated dependencies [91cefb8]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [62f8017]
- Updated dependencies [e98c9d3]
- Updated dependencies [32ff033]
- Updated dependencies [af5918b]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [2c2a212]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [9bc846b]
- Updated dependencies [2cb6d3c]
- Updated dependencies [39396bd]
- Updated dependencies [577cd27]
- Updated dependencies [3ba8d77]
- Updated dependencies [f690747]
- Updated dependencies [bbd902d]
- Updated dependencies [773f80a]
- Updated dependencies [5897552]
- Updated dependencies [d6f3f2f]
- Updated dependencies [6c87cc9]
- Updated dependencies [af2a095]
- Updated dependencies [bf478e1]
- Updated dependencies [dd5daac]
- Updated dependencies [5ac93d4]
- Updated dependencies [2efd2c9]
- Updated dependencies [f3f855a]
- Updated dependencies [3d5f726]
- Updated dependencies [695cfbd]
- Updated dependencies [91ec1ea]
- Updated dependencies [2d25303]
- Updated dependencies [0e043d8]
- Updated dependencies [70a1ce1]
- Updated dependencies [93f267f]
- Updated dependencies [7445149]
- Updated dependencies [ec796d5]
- Updated dependencies [30f1b74]
- Updated dependencies [071d0dc]
- Updated dependencies [0024abf]
- Updated dependencies [77fadbf]
- Updated dependencies [8dd98bf]
- Updated dependencies [4fedb11]
- Updated dependencies [a3cb9c8]
- Updated dependencies [e87fea1]
- Updated dependencies [4be9d99]
- Updated dependencies [c65e529]
- Updated dependencies [8dcc0f5]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [b03b0e1]
- Updated dependencies [dadd1ad]
- Updated dependencies [5b08389]
- Updated dependencies [acbf364]
- Updated dependencies [3ca34c1]
- Updated dependencies [7adc841]
- Updated dependencies [239c3a3]
- Updated dependencies [b8b3c64]
- Updated dependencies [2f2e63c]
- Updated dependencies [4845f85]
- Updated dependencies [486d526]
- Updated dependencies [94a0bbc]
- Updated dependencies [bf1edef]
- Updated dependencies [d6bfb3d]
- Updated dependencies [8a9c079]
- Updated dependencies [7b005b4]
- Updated dependencies [f1a8114]
- Updated dependencies [0931185]
- Updated dependencies [48d5a1c]
- Updated dependencies [cc3555e]
- Updated dependencies [f8fe47e]
- Updated dependencies [9e9445b]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [5c13368]
- Updated dependencies [3216344]
- Updated dependencies [f5bfac8]
- Updated dependencies [6163393]
- Updated dependencies [688e9df]
- Updated dependencies [8f124a7]
- Updated dependencies [21ca1d5]
- Updated dependencies [03b11e8]
- Updated dependencies [89d7b35]
- Updated dependencies [0cd08d5]
- Updated dependencies [8891f93]
- Updated dependencies [6155c3c]
- Updated dependencies [1ee48bc]
- Updated dependencies [d729a31]
- Updated dependencies [b30963d]
- Updated dependencies [cb8322e]
- Updated dependencies [94f7b6a]
- Updated dependencies [1d5dc46]
- Updated dependencies [d13f627]
- Updated dependencies [5c94f83]
- Updated dependencies [ea936f3]
- Updated dependencies [0c0fbd9]
- Updated dependencies [667b83e]
- Updated dependencies [f3141d8]
- Updated dependencies [e5fd28c]
- Updated dependencies [a841151]
- Updated dependencies [aa8b847]
- Updated dependencies [7687f7b]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [85ec26d]
- Updated dependencies [73e576f]
- Updated dependencies [f6476fc]
- Updated dependencies [69ac82c]
- Updated dependencies [4e74c18]
- Updated dependencies [8b90d68]
- Updated dependencies [4ac12ef]
- Updated dependencies [478f1fd]
- Updated dependencies [833ed84]
- Updated dependencies [a18abf3]
- Updated dependencies [86d2e5e]
- Updated dependencies [c6a4eeb]
- Updated dependencies [422e97b]
- Updated dependencies [7e04fd0]
- Updated dependencies [d318b24]
- Updated dependencies [21888ab]
- Updated dependencies [1659072]
- Updated dependencies [f450ae7]
- Updated dependencies [2680cd3]
- Updated dependencies [810a3a2]
- Updated dependencies [abceb0d]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [c5a5996]
- Updated dependencies [9981c1d]
- Updated dependencies [d60968c]
- Updated dependencies [0c302a7]
- Updated dependencies [b54aaab]
- Updated dependencies [1788e19]
- Updated dependencies [b88f5e8]
- Updated dependencies [857a6cf]
- Updated dependencies [1e38158]
- Updated dependencies [bd68f08]
- Updated dependencies [65a3a84]
- Updated dependencies [6633337]
- Updated dependencies [93be029]
- Updated dependencies [21676eb]
- Updated dependencies [3f296bf]
- Updated dependencies [b40f81c]
- Updated dependencies [e474853]
- Updated dependencies [e9cb9ab]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [0996899]
- Updated dependencies [de6daa5]
- Updated dependencies [378d8b1]
- Updated dependencies [3510e4a]
- Updated dependencies [d5749d7]
- Updated dependencies [f00d8d4]
- Updated dependencies [5326b36]
- Updated dependencies [aa4b90d]
- Updated dependencies [ccd9397]
- Updated dependencies [503be86]
- Updated dependencies [54299ca]
- Updated dependencies [1f6ed16]
- Updated dependencies [db2ea82]
- Updated dependencies [51a587d]
- Updated dependencies [ae490ef]
- Updated dependencies [e124711]
- Updated dependencies [dc61def]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [1216dcc]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [251e888]
- Updated dependencies [07f1822]
- Updated dependencies [e336549]
- Updated dependencies [3bb9340]
- Updated dependencies [1e604c4]
- Updated dependencies [04fab5e]
- Updated dependencies [183b4c4]
- Updated dependencies [7f713b6]
- Updated dependencies [d40f43a]
- Updated dependencies [2fdb36e]
- Updated dependencies [e51acd6]
- Updated dependencies [5f0852f]
- Updated dependencies [b41f51a]
- Updated dependencies [ef8b1ff]
- Updated dependencies [6f23667]
- Updated dependencies [cca11e9]
- Updated dependencies [cfb549d]
- Updated dependencies [77a77fd]
- Updated dependencies [d82f8c0]
- Updated dependencies [cde1975]
- Updated dependencies [20cb232]
- Updated dependencies [e231abb]
- Updated dependencies [1f1edc0]
- Updated dependencies [efcd68c]
- Updated dependencies [0bc685a]
- Updated dependencies [20526f5]
- Updated dependencies [718b229]
- Updated dependencies [efedd28]
- Updated dependencies [5d21a48]
- Updated dependencies [5278e11]
- Updated dependencies [c5eef1d]
- Updated dependencies [e5e7ee0]
- Updated dependencies [23dba62]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [c960170]
- Updated dependencies [19365b7]
- Updated dependencies [ba98e26]
- Updated dependencies [b7ed26d]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [9d4dfc4]
- Updated dependencies [1059965]
- Updated dependencies [def5919]
- Updated dependencies [ee264b2]
- Updated dependencies [d56bcdb]
- Updated dependencies [26bb053]
- Updated dependencies [ee3bde1]
- Updated dependencies [098b629]
- Updated dependencies [2053714]
- Updated dependencies [60b672e]
- Updated dependencies [779bab3]
- Updated dependencies [be90dea]
- Updated dependencies [d86815e]
- Updated dependencies [4f99860]
- Updated dependencies [68dea0b]
- Updated dependencies [6b441a8]
- Updated dependencies [2a18012]
- Updated dependencies [ce0cfe9]
- Updated dependencies [04f1182]
- Updated dependencies [be87153]
- Updated dependencies [dd0f681]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [c03108c]
- Updated dependencies [fc5f536]
- Updated dependencies [0a5dc29]
- Updated dependencies [e13fd91]
- Updated dependencies [5647006]
- Updated dependencies [e654bfd]
- Updated dependencies [01a7337]
- Updated dependencies [7e4783f]
- Updated dependencies [b45c71e]
- Updated dependencies [d71ff32]
- Updated dependencies [50185a8]
- Updated dependencies [7309c81]
- Updated dependencies [f8cfbb4]
- Updated dependencies [414083c]
- Updated dependencies [5aaa6fc]
- Updated dependencies [dca5bd3]
- Updated dependencies [d6bd5a1]
- Updated dependencies [6e6c872]
- Updated dependencies [c797473]
- Updated dependencies [2bd4e5e]
- Updated dependencies [2598216]
- Updated dependencies [11949fc]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb95d97]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [1363084]
- Updated dependencies [488b66c]
- Updated dependencies [148d451]
- Updated dependencies [fa5758e]
- Updated dependencies [38f7e4f]
- Updated dependencies [eb7613c]
- Updated dependencies [c57f3cf]
- Updated dependencies [ecf0bef]
- Updated dependencies [68f5ecc]
- Updated dependencies [ecc9110]
- Updated dependencies [a629074]
- Updated dependencies [e4c2dc8]
- Updated dependencies [97faca3]
- Updated dependencies [57bab76]
- Updated dependencies [43fc039]
- Updated dependencies [c89d18c]
- Updated dependencies [1bd2795]
- Updated dependencies [f7bd4e2]
- Updated dependencies [694c350]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [bd5fc38]
- Updated dependencies [3da3da5]
- Updated dependencies [6ad13bb]
- Updated dependencies [1e6ab15]
- Updated dependencies [b90086a]
- Updated dependencies [129b378]
- Updated dependencies [ec5a125]
- Updated dependencies [88f9d94]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [90fa077]
- Updated dependencies [8b50cb3]
- Updated dependencies [551f899]
- Updated dependencies [a0fdc56]
- Updated dependencies [946a131]
- Updated dependencies [909895d]
- Updated dependencies [b95577a]
- Updated dependencies [0dcbc11]
- Updated dependencies [54f479a]
- Updated dependencies [d88f3e9]
- Updated dependencies [ad5fe25]
- Updated dependencies [c183a12]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [b9f930b]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [ea90179]
- Updated dependencies [1818998]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [69a89ce]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [d19fb5c]
- Updated dependencies [0166bd5]
- Updated dependencies [8064b07]
- Updated dependencies [09ee21c]
- Updated dependencies [4a56dbd]
- Updated dependencies [289d04a]
- Updated dependencies [f549a0d]
- Updated dependencies [48fbacb]
- Updated dependencies [06df4fa]
- Updated dependencies [3fc2e48]
- Updated dependencies [c9b809f]
- Updated dependencies [e8f435c]
- Updated dependencies [89be40c]
- Updated dependencies [32386f8]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
- Updated dependencies [41610f6]
- Updated dependencies [69f1dfd]
- Updated dependencies [f46e987]
- Updated dependencies [bbe05de]
- Updated dependencies [355e951]
- Updated dependencies [e3a6f6e]
- Updated dependencies [c9bf940]
- Updated dependencies [a1dd1e4]
- Updated dependencies [a682670]
- Updated dependencies [dadb43f]
- Updated dependencies [2b52bc8]
- Updated dependencies [3556b67]
  - @objectstack/plugin-auth@17.0.0
  - @objectstack/spec@17.0.0
  - @objectstack/runtime@17.0.0
  - @objectstack/objectql@17.0.0
  - @objectstack/core@17.0.0
  - @objectstack/plugin-security@17.0.0
  - @objectstack/rest@17.0.0
  - @objectstack/service-storage@17.0.0
  - @objectstack/driver-memory@17.0.0
  - @objectstack/types@17.0.0
  - @objectstack/plugin-hono-server@17.0.0
  - @objectstack/account@17.0.0
  - @objectstack/service-i18n@17.0.0
  - @objectstack/service-realtime@17.0.0
  - @objectstack/setup@17.0.0

## 17.0.0-rc.6

### Patch Changes

- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [e027b3e]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [f6609e6]
- Updated dependencies [a70358a]
- Updated dependencies [97e7e3c]
- Updated dependencies [8828b9e]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [63f3b87]
- Updated dependencies [06be54e]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [debe2f6]
- Updated dependencies [97b0798]
- Updated dependencies [ad878e7]
- Updated dependencies [43a7a8d]
- Updated dependencies [2e4274d]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [3028326]
- Updated dependencies [4c5df00]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [fe2dfa1]
- Updated dependencies [6f6fec7]
- Updated dependencies [e8dc61e]
- Updated dependencies [2f3e793]
- Updated dependencies [d8e8d9c]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [f7d80f4]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [10c4ea9]
- Updated dependencies [62b6a2f]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [8140915]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e650d67]
- Updated dependencies [121852d]
- Updated dependencies [04476e7]
- Updated dependencies [de6b7f1]
- Updated dependencies [79228cd]
- Updated dependencies [b3363e9]
- Updated dependencies [2ef1807]
- Updated dependencies [d03fe25]
- Updated dependencies [2672f85]
- Updated dependencies [fec7848]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [86e6f6c]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [d4df105]
- Updated dependencies [262e40d]
- Updated dependencies [55da611]
- Updated dependencies [d367f03]
- Updated dependencies [e2798fa]
- Updated dependencies [e2798fa]
- Updated dependencies [0fd8556]
- Updated dependencies [6fde910]
- Updated dependencies [9c82b89]
- Updated dependencies [74155c7]
- Updated dependencies [742a6a5]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [b7d3be4]
- Updated dependencies [2a0d65e]
- Updated dependencies [4c54037]
- Updated dependencies [0f7157b]
- Updated dependencies [d9bef45]
- Updated dependencies [f549a0d]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [6029cc1]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [881a3cc]
- Updated dependencies [ad6317b]
- Updated dependencies [8a88885]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [a80302a]
- Updated dependencies [474f131]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [c8d6f6e]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [edb4af0]
- Updated dependencies [f09a2e7]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [1fe436d]
- Updated dependencies [7cdbcbb]
- Updated dependencies [59b794f]
- Updated dependencies [db59e9c]
- Updated dependencies [fc3a36a]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [55011af]
- Updated dependencies [f549a0d]
- Updated dependencies [a36db28]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [53ef057]
- Updated dependencies [4856789]
- Updated dependencies [a92b179]
- Updated dependencies [c3f4916]
- Updated dependencies [33e0385]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [d0a5ceb]
- Updated dependencies [e18a162]
- Updated dependencies [d6d1a50]
- Updated dependencies [d127ff0]
- Updated dependencies [ea1d916]
- Updated dependencies [465c5fc]
- Updated dependencies [c804f19]
- Updated dependencies [9b86cf6]
- Updated dependencies [c51ffa5]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [dbe92a7]
- Updated dependencies [6146b67]
- Updated dependencies [c6b6bb4]
- Updated dependencies [07383fe]
- Updated dependencies [9e9445b]
- Updated dependencies [f3e26b7]
- Updated dependencies [870f90c]
- Updated dependencies [2f59da0]
- Updated dependencies [114e727]
- Updated dependencies [5e247fd]
- Updated dependencies [83a3b1f]
- Updated dependencies [2443bb4]
- Updated dependencies [1a53a02]
- Updated dependencies [623d008]
- Updated dependencies [73648ba]
- Updated dependencies [1507ba3]
- Updated dependencies [a954634]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [08863dd]
- Updated dependencies [56664f5]
- Updated dependencies [31cbe90]
- Updated dependencies [bf42e76]
- Updated dependencies [90bbf25]
- Updated dependencies [eb91eba]
- Updated dependencies [8fbed3b]
- Updated dependencies [42da73d]
- Updated dependencies [643b7c7]
- Updated dependencies [bfe689b]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2934761]
- Updated dependencies [b295e4b]
- Updated dependencies [2233a85]
- Updated dependencies [de43f94]
- Updated dependencies [4c31321]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [d586366]
- Updated dependencies [54fe9d5]
- Updated dependencies [4cc4fb7]
- Updated dependencies [28d1eb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [1fa224a]
- Updated dependencies [3fb42d2]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [82397b6]
- Updated dependencies [4df747c]
- Updated dependencies [7084313]
- Updated dependencies [47a4e67]
- Updated dependencies [91cefb8]
- Updated dependencies [2c2a212]
- Updated dependencies [9bc846b]
- Updated dependencies [773f80a]
- Updated dependencies [f3f855a]
- Updated dependencies [0e043d8]
- Updated dependencies [4fedb11]
- Updated dependencies [dadd1ad]
- Updated dependencies [2f2e63c]
- Updated dependencies [486d526]
- Updated dependencies [f8fe47e]
- Updated dependencies [9e9445b]
- Updated dependencies [89d7b35]
- Updated dependencies [6155c3c]
- Updated dependencies [d13f627]
- Updated dependencies [e5fd28c]
- Updated dependencies [a841151]
- Updated dependencies [85ec26d]
- Updated dependencies [f6476fc]
- Updated dependencies [4ac12ef]
- Updated dependencies [1788e19]
- Updated dependencies [b88f5e8]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [0996899]
- Updated dependencies [378d8b1]
- Updated dependencies [3510e4a]
- Updated dependencies [aa4b90d]
- Updated dependencies [54299ca]
- Updated dependencies [1f6ed16]
- Updated dependencies [dc61def]
- Updated dependencies [251e888]
- Updated dependencies [183b4c4]
- Updated dependencies [2fdb36e]
- Updated dependencies [cca11e9]
- Updated dependencies [cfb549d]
- Updated dependencies [20526f5]
- Updated dependencies [c5eef1d]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [d86815e]
- Updated dependencies [be87153]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [e13fd91]
- Updated dependencies [2bd4e5e]
- Updated dependencies [2598216]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb7613c]
- Updated dependencies [68f5ecc]
- Updated dependencies [ecc9110]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [bd5fc38]
- Updated dependencies [129b378]
- Updated dependencies [88f9d94]
- Updated dependencies [1818998]
- Updated dependencies [d19fb5c]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
- Updated dependencies [c9bf940]
- Updated dependencies [a682670]
  - @objectstack/spec@17.0.0-rc.6
  - @objectstack/objectql@17.0.0-rc.6
  - @objectstack/plugin-security@17.0.0-rc.6
  - @objectstack/service-storage@17.0.0-rc.6
  - @objectstack/rest@17.0.0-rc.6
  - @objectstack/runtime@17.0.0-rc.6
  - @objectstack/driver-memory@17.0.0-rc.6
  - @objectstack/core@17.0.0-rc.6
  - @objectstack/plugin-hono-server@17.0.0-rc.6
  - @objectstack/plugin-auth@17.0.0-rc.6
  - @objectstack/types@17.0.0-rc.6
  - @objectstack/service-i18n@17.0.0-rc.6
  - @objectstack/account@17.0.0-rc.6
  - @objectstack/setup@17.0.0-rc.6
  - @objectstack/service-realtime@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ee3bde1]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
- Updated dependencies [148d451]
  - @objectstack/spec@17.0.0-rc.5
  - @objectstack/objectql@17.0.0-rc.5
  - @objectstack/core@17.0.0-rc.5
  - @objectstack/account@17.0.0-rc.5
  - @objectstack/setup@17.0.0-rc.5
  - @objectstack/driver-memory@17.0.0-rc.5
  - @objectstack/plugin-auth@17.0.0-rc.5
  - @objectstack/plugin-hono-server@17.0.0-rc.5
  - @objectstack/plugin-security@17.0.0-rc.5
  - @objectstack/rest@17.0.0-rc.5
  - @objectstack/runtime@17.0.0-rc.5
  - @objectstack/service-i18n@17.0.0-rc.5
  - @objectstack/service-realtime@17.0.0-rc.5
  - @objectstack/service-storage@17.0.0-rc.5
  - @objectstack/types@17.0.0-rc.5

## 17.0.0-rc.4

### Patch Changes

- 7e791e5: fix(plugin-dev): 请求了组织墙而企业包不可用时拒绝 init,不再只 warn 就无墙跑 (#5301)

  `DevPlugin` 请求了有墙 tenancy posture(`isolated` / `group`)却加载不到企业
  `@objectstack/organizations` 时,只打一条 `logger.warn` 就继续 boot。于是同一台机器上,
  **同一个事实**有两个相反的答案:

  | 入口                | 请求 `isolated`、企业包缺失                      | 结果                              |
  | ------------------- | ------------------------------------------------ | --------------------------------- |
  | `objectstack serve` | 拒绝启动(除非显式 `OS_ALLOW_DEGRADED_TENANCY=1`) | 安全                              |
  | `DevPlugin`(改前)   | warn 后继续                                      | **无墙服务流量**,且没人显式同意过 |

  ADR-0093 D5「请求了隔离就不得在没有隔离的情况下服务流量」是**部署**的性质,不是某一个
  入口的性质,所以 dev 装配路径欠同一个答案。#5262 让这条更容易被触发而不是更难:在它之前,
  只设 `OS_TENANCY_POSTURE` 的 dev 栈根本不进这个分支(那是 #5262 本身的缺陷),修好读数之后
  它会进分支、会加载失败,然后正好走这条 fail-open 的路。

  **改为 `throw`,不是 `process.exit(1)`。** `serve.ts` 必须 `process.exit`,因为它那道闸
  嵌在会吞异常的 AuthPlugin `try` 里;`DevPlugin` 是**库形态**的装配插件,对宿主进程没有处置权,
  嵌入方(测试、脚本、父应用)有权 catch 它。而且它的 boot 链不吞异常——`kernel.use()` 只登记、
  `initPluginWithTimeout` 不 catch、`bootstrap()` 会 rethrow——所以 `throw` 能真的中止 boot,
  与同文件 `assertNotProduction()` 的既有依据一致。

  **照 #4818 分两阶段,两种失败两种诊断:**

  - **阶段 1(import 失败 = 包缺失)**:`OS_ALLOW_DEGRADED_TENANCY` 生效。未设则拒绝 init,
    报文里点名被请求的 posture 和全部出路;设了则照旧 warn 后降级继续,而且这条 warn 仍然
    如实说明墙是 INACTIVE。判定用的是 `resolveAllowDegradedTenancy()`——和 `serve.ts`
    同一个 resolver,所以两个入口对「显式同意」的定义不可能漂移。
  - **阶段 2(construct / init 失败 = 包在、插件自己拒绝)**:hatch **不覆盖**,一律中止。
    该 hatch 的含义始终是「这个能力**缺席**,我接受降级」,而不是「替我越过插件正在执行的闸」;
    让它放行会把插件的许可证/前置条件检查降格成一个环境变量。报文原样转述插件自己的说法,
    框架不解释,并明说这**不是**缺包问题,省掉一轮「去查安装」的排查。

  阶段 2 在 `DevPlugin` 里比 `serve.ts` 多一处落点:`serve` 把插件交给 `kernel.use()`,
  其 Phase-1 循环会 rethrow init 失败;而 `DevPlugin` 自己 init 子插件,那个循环刻意是
  best-effort(记一条 error 继续,dev 栈才能在缺包时照常起)。对这一个子插件,best-effort
  默认就是同一个 fail-open,所以它现在单独例外——其余子插件的容错**完全不变**。

  **迁移。** 只影响「请求了有墙 posture 且企业包不可用」的 dev 栈——此前它静默降级,现在会
  拒绝启动。若确实要在无墙状态下继续跑,显式设 `OS_ALLOW_DEGRADED_TENANCY=1`,与
  `objectstack serve` 的做法一致。单组织(`single` posture,即默认)栈完全不受影响,
  不进这个分支,也不需要这个 hatch。

- 2ddba89: fix(tenancy): eight sites answered "is this deployment multi-org?" with the demoted `OS_MULTI_ORG_ENABLED` (#5262)

  ADR-0105 D1 made `OS_TENANCY_POSTURE` the authoritative knob and demoted
  `OS_MULTI_ORG_ENABLED` to a back-compat _input_ of `resolveTenancyPosture()`.
  A deployment configured the documented way — `OS_TENANCY_POSTURE=isolated` (or
  `group`), legacy boolean unset — therefore reads `false` from
  `resolveMultiOrgEnabled()` while running a fully mounted organization wall.
  #5233 corrected two sites in `plugin-auth`; a census found eight more, all
  written before that function's doc comment was corrected. Third recurrence of
  the shape (cloud#1020, #5233).

  Each site was judged separately for **which** posture answers its question —
  what the operator REQUESTED, or what the `tenancy` service reports is actually
  IN FORCE — rather than converted mechanically:

  - `objectql` `SchemaRegistry` — the env-derived multi-tenant default. Reads the
    REQUESTED posture (it is constructed below the kernel, with no service
    registry to ask). The `organization_id` column was always provisioned; what
    diverged is its INDEX, so a posture-only deployment ran the Layer 0 wall's
    hottest predicate unindexed while SecurityPlugin compiled that same wall.
  - `plugin-dev` — whether to load the enterprise `@objectstack/organizations`.
    REQUESTED posture, mirroring `serve.ts`: this branch is what mounts the wall,
    so asking whether the wall is up would be circular. A posture-only dev stack
    previously never loaded the package at all and served traffic unwalled. Its
    diagnostic now names the posture that was requested instead of asserting
    `OS_MULTI_ORG_ENABLED=true` at an operator who never set it.
  - `runtime` `AppPlugin` (inline seed + hot-reload seeder) — EFFECTIVE posture,
    via the `tenancy` service. These ask "will the per-org replay run instead of
    me?", and on an ADR-0093 D5 degraded boot that replay does not exist, so
    keying on the request would defer to a replay that can never happen. Walled
    deployments previously inline-seeded exactly the NULL-organization rows the
    code's own comment exists to avoid.
  - `cloud-connection` marketplace local install (install-time seed + rehydrate
    heal) — EFFECTIVE posture, same reasoning. The install path is a write path:
    a walled deployment wrote every sample row with no `organization_id`, landing
    the app's data outside the wall its own reads apply.
  - `driver-sql` `isMultiTenantMode()` — REQUESTED posture (a driver has no
    kernel to ask, and a suppressed warning is the costlier error for a
    diagnostic). It also no longer memoises into `_multiTenantMode`: that froze a
    process-level fact into a per-instance verdict on whichever write landed
    first. The gate now resolves live, which is affordable because
    `auditMissingTenant` consults it only after the `tenantId` early-out.
  - `cli` `os verify` — REQUESTED posture. This one produced a green verification
    run over an unverified property: a posture-only deployment silently skipped
    every multi-tenant proof and exited 0.

  **No configuration change is needed anywhere.** Deployments setting only
  `OS_MULTI_ORG_ENABLED=true` keep working unchanged — `resolveTenancyPosture()`
  falls back to it — and the `OS_TENANCY_POSTURE=isolated` + `OS_MULTI_ORG_ENABLED=true`
  belt-and-braces configuration stays valid. Deployments that set only
  `OS_TENANCY_POSTURE` can now drop the redundant boolean. Single-org behaviour is
  unchanged at every site; only the knob each one reads is corrected.

- Updated dependencies [9fe9c1d]
- Updated dependencies [da5d1b4]
- Updated dependencies [d4e0809]
- Updated dependencies [739f496]
- Updated dependencies [f724f69]
- Updated dependencies [28ad90e]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [f7df82c]
- Updated dependencies [978fed2]
- Updated dependencies [c36abfe]
- Updated dependencies [cfc293f]
- Updated dependencies [d085670]
- Updated dependencies [de70b42]
- Updated dependencies [2f6516e]
- Updated dependencies [01c0bae]
- Updated dependencies [64cd010]
- Updated dependencies [fb3d99b]
- Updated dependencies [cdfbee2]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [f1cc3a3]
- Updated dependencies [ddc2527]
- Updated dependencies [553a47f]
- Updated dependencies [7a40b7a]
- Updated dependencies [7cf1531]
- Updated dependencies [586d6f7]
- Updated dependencies [9f747ee]
- Updated dependencies [2d14b35]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [c497d26]
- Updated dependencies [bbdbf28]
- Updated dependencies [93929c2]
- Updated dependencies [2e284b2]
- Updated dependencies [3905c00]
- Updated dependencies [4335497]
- Updated dependencies [43ca399]
- Updated dependencies [1b49eaf]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [b5bdf48]
- Updated dependencies [a019e52]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [846ed1f]
- Updated dependencies [947d4f9]
- Updated dependencies [d8f65fe]
- Updated dependencies [58ffcab]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [6513c17]
- Updated dependencies [c142ced]
- Updated dependencies [eda599e]
- Updated dependencies [7bf3d1c]
- Updated dependencies [9ce0ca9]
- Updated dependencies [db9c331]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [217b791]
- Updated dependencies [fd8521f]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [4615a18]
- Updated dependencies [2b63a00]
- Updated dependencies [06ba036]
- Updated dependencies [18b8eaa]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [78adc2e]
- Updated dependencies [0f17114]
- Updated dependencies [81e2744]
- Updated dependencies [277eb36]
- Updated dependencies [41e605e]
- Updated dependencies [2649ccb]
- Updated dependencies [1eb13a0]
- Updated dependencies [a70cd0a]
- Updated dependencies [c52e608]
- Updated dependencies [96d3d4d]
- Updated dependencies [afa6aa5]
- Updated dependencies [afb83d3]
- Updated dependencies [4dfd002]
- Updated dependencies [77be690]
- Updated dependencies [811c30c]
- Updated dependencies [b49ccfd]
- Updated dependencies [c7406b0]
- Updated dependencies [85d95e7]
- Updated dependencies [168f60f]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [d97f2a2]
- Updated dependencies [d9cac60]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [dfa8bad]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [290d944]
- Updated dependencies [02dc076]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [5d3ced9]
- Updated dependencies [9fa6bab]
- Updated dependencies [0f2fdcd]
- Updated dependencies [8ffa8b9]
- Updated dependencies [674ac99]
- Updated dependencies [61dc08e]
- Updated dependencies [8dcf607]
- Updated dependencies [b691ba9]
- Updated dependencies [1eadac0]
- Updated dependencies [7c2f7dd]
- Updated dependencies [9b26699]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [594508e]
- Updated dependencies [60a7a2d]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
- Updated dependencies [c5adfe1]
- Updated dependencies [26e1029]
- Updated dependencies [1cae606]
- Updated dependencies [4addd9d]
- Updated dependencies [108ba8d]
- Updated dependencies [b9cc17d]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [75f82f3]
- Updated dependencies [aeb9b27]
- Updated dependencies [1203bb2]
- Updated dependencies [7d27da0]
- Updated dependencies [de113a4]
- Updated dependencies [caf144a]
- Updated dependencies [db8c285]
- Updated dependencies [0d24078]
- Updated dependencies [089767f]
- Updated dependencies [5b8f95b]
- Updated dependencies [2ddba89]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [ef7845a]
- Updated dependencies [1c3da1f]
- Updated dependencies [a34fd2e]
- Updated dependencies [37a8f2b]
- Updated dependencies [441d79f]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [9c5abf4]
- Updated dependencies [dc6abfd]
- Updated dependencies [39396bd]
- Updated dependencies [577cd27]
- Updated dependencies [5897552]
- Updated dependencies [91ec1ea]
- Updated dependencies [2d25303]
- Updated dependencies [7adc841]
- Updated dependencies [4845f85]
- Updated dependencies [bf1edef]
- Updated dependencies [7b005b4]
- Updated dependencies [0cd08d5]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [73e576f]
- Updated dependencies [2680cd3]
- Updated dependencies [c5a5996]
- Updated dependencies [b40f81c]
- Updated dependencies [db2ea82]
- Updated dependencies [51a587d]
- Updated dependencies [ae490ef]
- Updated dependencies [1216dcc]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [07f1822]
- Updated dependencies [04fab5e]
- Updated dependencies [ef8b1ff]
- Updated dependencies [1f1edc0]
- Updated dependencies [718b229]
- Updated dependencies [efedd28]
- Updated dependencies [5278e11]
- Updated dependencies [23dba62]
- Updated dependencies [ba98e26]
- Updated dependencies [d56bcdb]
- Updated dependencies [fc5f536]
- Updated dependencies [f8cfbb4]
- Updated dependencies [5aaa6fc]
- Updated dependencies [dca5bd3]
- Updated dependencies [488b66c]
- Updated dependencies [c89d18c]
- Updated dependencies [aac90a5]
- Updated dependencies [1e6ab15]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [90fa077]
- Updated dependencies [946a131]
- Updated dependencies [909895d]
- Updated dependencies [c183a12]
- Updated dependencies [69a89ce]
- Updated dependencies [8064b07]
- Updated dependencies [4a56dbd]
- Updated dependencies [06df4fa]
- Updated dependencies [2b52bc8]
  - @objectstack/spec@17.0.0-rc.4
  - @objectstack/runtime@17.0.0-rc.4
  - @objectstack/types@17.0.0-rc.4
  - @objectstack/driver-memory@17.0.0-rc.4
  - @objectstack/rest@17.0.0-rc.4
  - @objectstack/core@17.0.0-rc.4
  - @objectstack/plugin-hono-server@17.0.0-rc.4
  - @objectstack/plugin-auth@17.0.0-rc.4
  - @objectstack/objectql@17.0.0-rc.4
  - @objectstack/plugin-security@17.0.0-rc.4
  - @objectstack/service-storage@17.0.0-rc.4
  - @objectstack/account@17.0.0-rc.4
  - @objectstack/setup@17.0.0-rc.4
  - @objectstack/service-i18n@17.0.0-rc.4
  - @objectstack/service-realtime@17.0.0-rc.4

## 17.0.0-rc.2

### Patch Changes

- Updated dependencies [430dcc2]
- Updated dependencies [e6ac4bd]
- Updated dependencies [80334c7]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [257d97a]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [c44dd5e]
- Updated dependencies [e6b1b69]
- Updated dependencies [7e7a605]
- Updated dependencies [328ccc5]
- Updated dependencies [ad047d2]
- Updated dependencies [2826d1e]
- Updated dependencies [5a84d41]
- Updated dependencies [941dec4]
- Updated dependencies [20b1a9e]
- Updated dependencies [f2eb850]
- Updated dependencies [8bd437f]
- Updated dependencies [5046afe]
- Updated dependencies [203a449]
- Updated dependencies [6dcbbc3]
- Updated dependencies [ac37fc6]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [7d21581]
- Updated dependencies [f2445c9]
- Updated dependencies [23338c3]
- Updated dependencies [5b843fb]
- Updated dependencies [b4487aa]
- Updated dependencies [65ca83a]
- Updated dependencies [67bf2e2]
- Updated dependencies [c6d1cb4]
- Updated dependencies [462b713]
- Updated dependencies [36030ff]
- Updated dependencies [6117f7b]
- Updated dependencies [be25f97]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [63b33e6]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [ff17642]
- Updated dependencies [20bc357]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [d9fa683]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [4c45be1]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [ce92674]
- Updated dependencies [9f601e8]
- Updated dependencies [51c5227]
- Updated dependencies [a4a85c8]
- Updated dependencies [07a4e26]
- Updated dependencies [05d8a54]
- Updated dependencies [ec975f1]
- Updated dependencies [eb4204b]
- Updated dependencies [4f13be2]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [cb5a75e]
- Updated dependencies [84b6e58]
- Updated dependencies [f160ba4]
- Updated dependencies [b25a116]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [127f091]
- Updated dependencies [9fd9ae7]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [833b512]
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [8aacf94]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [071d0dc]
- Updated dependencies [0a936ea]
- Updated dependencies [023c00b]
- Updated dependencies [155507e]
- Updated dependencies [7bba90b]
- Updated dependencies [7e05d8e]
- Updated dependencies [0d9a779]
- Updated dependencies [061406d]
- Updated dependencies [c1f344b]
- Updated dependencies [9c93465]
- Updated dependencies [ebb209c]
- Updated dependencies [63b33e6]
- Updated dependencies [2a44c1d]
- Updated dependencies [695cfbd]
- Updated dependencies [7445149]
- Updated dependencies [071d0dc]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [b8b3c64]
- Updated dependencies [1ee48bc]
- Updated dependencies [0c0fbd9]
- Updated dependencies [f3141d8]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [21676eb]
- Updated dependencies [e336549]
- Updated dependencies [d40f43a]
- Updated dependencies [e5e7ee0]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [26bb053]
- Updated dependencies [be90dea]
- Updated dependencies [04f1182]
- Updated dependencies [c03108c]
- Updated dependencies [5647006]
- Updated dependencies [50185a8]
- Updated dependencies [d6bd5a1]
- Updated dependencies [38f7e4f]
- Updated dependencies [c57f3cf]
- Updated dependencies [97faca3]
- Updated dependencies [ad5fe25]
- Updated dependencies [ea90179]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [48fbacb]
- Updated dependencies [355e951]
- Updated dependencies [dadb43f]
  - @objectstack/runtime@17.0.0-rc.2
  - @objectstack/spec@17.0.0-rc.2
  - @objectstack/objectql@17.0.0-rc.2
  - @objectstack/plugin-auth@17.0.0-rc.2
  - @objectstack/plugin-security@17.0.0-rc.2
  - @objectstack/core@17.0.0-rc.2
  - @objectstack/rest@17.0.0-rc.2
  - @objectstack/service-storage@17.0.0-rc.2
  - @objectstack/driver-memory@17.0.0-rc.2
  - @objectstack/types@17.0.0-rc.2
  - @objectstack/plugin-hono-server@17.0.0-rc.2
  - @objectstack/account@17.0.0-rc.2
  - @objectstack/setup@17.0.0-rc.2
  - @objectstack/service-i18n@17.0.0-rc.2
  - @objectstack/service-realtime@17.0.0-rc.2

## 17.0.0-rc.1

### Minor Changes

- 4dc14cc: Retire the three `security.*` dev stubs, and refuse to load `plugin-dev` under `NODE_ENV=production` (#4093).

  **The security stubs are gone.** When `@objectstack/plugin-security` was not installed, `plugin-dev` filled its three slots with fakes that inverted the decision each stood in for: `security.permissions.checkObjectPermission()` returned `true` for everything, `security.rls.compileFilter()` returned `null` so no row-level predicate was applied, and `security.fieldMasker.maskResults()` returned rows unmasked. ADR-0076 D12's rule — learned from the analytics shim it retired in #3891 — is that a fallback may degrade features, **never security semantics**; `packages/spec/src/contracts/security-service.ts` says the same from the other side (these three are plugin-security's internals, and access-narrowing answers must fail CLOSED). Since `plugin-dev` loads SecurityPlugin through the same optional dynamic import as everything else, the package merely being absent was enough to swap real RBAC/RLS/masking for allow-all behind a single `warn` line.

  The slots now stay empty — which is what production has without SecurityPlugin, and what every consumer already handles — and the boot log states plainly that RBAC, row-level security and field masking are not being enforced.

  **`plugin-dev` now refuses to initialize under `NODE_ENV=production`.** It is a published package that registers development fakes for every unclaimed core service slot, including ones that report success for work they never did, and it had no environment check of its own: an `objectstack.config.ts` carrying `new DevPlugin()` into a production deploy got the whole fake slate with only a boot log to say so. `init()` now throws there. Set `OS_ALLOW_DEV_PLUGIN=1` if you deliberately want the dev slate under a production `NODE_ENV` (a staging box mimicking prod, a smoke test that pins the variable).

  FROM → TO: a stack that relied on the dev security stubs was not being protected by them — it was being told everything was allowed. Install `@objectstack/plugin-security` to enforce RBAC/RLS/masking, or accept the empty slots (unchanged behaviour on every path that already handled an absent SecurityPlugin). A production process that loaded `plugin-dev` must now either drop it and install the real services, or opt in explicitly with `OS_ALLOW_DEV_PLUGIN=1`.

  Also: `plugin-hono-server`'s `/auth/me/permissions` resolves `security.permissions` and `metadata` through the same guarded lookup its three sibling lookups already used. An unregistered slot makes `getService` throw, which previously landed in the outer catch — the same fail-open response body, but logged as "/auth/me/permissions failed" on every console navigation instead of taking the deliberate `!evaluator` branch.

- 3c628ce: feat(auth)!: retire the `api.requireAuth` opt-out — anonymous access to object data is always denied (#3963)

  `api.requireAuth: false` let a deployment open its ENTIRE data plane with one
  config key. It is removed. Auth is a kernel concern, not a deployment posture:
  anonymous callers are denied on every HTTP surface that reaches object data,
  unconditionally.

  Every surface that legitimately serves a session-less caller already derives its
  own narrow authorization from a DECLARATION, so none of them needed the global
  switch:

  - control plane (`/auth/*`, `/health`, `/ready`, `/discovery`, ADR-0069
    remediation) — the auth-gate allowlist;
  - public form submission — `publicFormGrant` (ADR-0056 Option A);
  - share links — the capability token, validated then read as SYSTEM;
  - a `book.audience: 'public'` read — the ADR-0046 §6.7 audience gate (#3995);
  - MCP — an OAuth token or API key.

  **Breaking changes.**

  - `api.requireAuth` is a retired key. It is tombstoned (`retiredKey`) in both
    `RestApiConfigSchema` and the stack `api` block, so authoring it now fails with
    a fix-it message rather than being silently stripped (the ADR-0104 / #3733
    quiet-failure this whole line of work has been closing). `os migrate meta`
    drops it via the protocol-17 conversion `stack-api-require-auth-removed`.
  - `shouldDenyAnonymous` (@objectstack/core) no longer takes a `requireAuth`
    input; it denies any anonymous, non-system caller outside the control-plane
    allowlist.
  - A stack that mounts **no auth at all** now FAILS AT BOOT when it would serve a
    data API (`objectstack serve`, plugin-dev), instead of getting an explicit
    fail-open. Enable auth (the `auth` tier or AuthPlugin), or run without the data
    API. There is no anonymous-data carve-out any more — publishing a public
    surface is done by declaration (see above).

  **Migration.** Delete `api.requireAuth` from the stack config (or run
  `os migrate meta`). If you were serving data publicly with `requireAuth: false`,
  replace it with the declaration that fits: a public form view, a share link, or
  `book.audience: 'public'`. If you have an auth-less stack that intentionally
  served data, it must now mount auth or stop serving the data API.

- d0d7464: feat(plugin-dev)!: the stub table is retired — DevPlugin assembles real plugins and registers no service implementations of its own (ADR-0115, #4093, #4104).

  DevPlugin used to fill every core-service slot no real plugin occupied with a dev stub. Every one of those stubs is gone. A slot nothing fills now stays EMPTY, exactly as in production: routes answer 404/501, discovery reports `unavailable`, and in-process consumers must handle absence — which production already required of them. FROM → TO per retired slot:

  | Slot                               | The stub did                                                | Instead                                                                                                                                                                                                                                   |
  | :--------------------------------- | :---------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `security.permissions`             | allow-all `checkObjectPermission()`                         | install `@objectstack/plugin-security` (already part of the default assembly)                                                                                                                                                             |
  | `security.rls`                     | compiled no row filter                                      | same — `plugin-security`                                                                                                                                                                                                                  |
  | `security.fieldMasker`             | returned results unmasked                                   | same — `plugin-security`                                                                                                                                                                                                                  |
  | `auth`                             | `verify()` accepted everyone as admin                       | install `@objectstack/plugin-auth` (already part of the default assembly)                                                                                                                                                                 |
  | `data`                             | accepted writes, stored nothing                             | install `@objectstack/objectql` (already part of the default assembly)                                                                                                                                                                    |
  | `ui`                               | shapeless `{}` placeholder                                  | nothing consumed it; handle the absent slot                                                                                                                                                                                               |
  | `ai`                               | placeholder chat/complete answers                           | install a real AI service                                                                                                                                                                                                                 |
  | `automation`                       | `execute()` reported success without running                | install an automation engine plugin                                                                                                                                                                                                       |
  | `notification`                     | claimed "sent", delivered nothing                           | install a notification service                                                                                                                                                                                                            |
  | `file-storage`                     | in-memory files lost on restart                             | `@objectstack/service-storage` — now auto-wired by DevPlugin when installed (local-disk adapter)                                                                                                                                          |
  | `realtime`                         | in-process pub/sub copy                                     | `@objectstack/service-realtime` — now auto-wired by DevPlugin when installed (its default in-memory adapter)                                                                                                                              |
  | `search`                           | in-memory substring index                                   | no consumer resolves this slot; a future search service ships its own dev strategy                                                                                                                                                        |
  | `workflow`                         | unvalidated state transitions                               | no consumer resolves this slot; a future workflow service ships its own dev strategy                                                                                                                                                      |
  | `metadata`                         | a second hand-written copy of core's `createMemoryMetadata` | no behavior change — the kernel pre-injects core's fallback for empty core slots (`CORE_FALLBACK_FACTORIES`), and ObjectQL registers the real metadata service in the default assembly                                                    |
  | `cache` / `queue` / `job` / `i18n` | re-registered core's `createMemory*` fallbacks              | no behavior change — the kernel pre-injects the same core fallbacks automatically; install `@objectstack/service-cache` / `service-queue` / `service-job` for real engines, and i18n auto-wires from the stack's translations (unchanged) |

  Also new, from the same ADR:

  - **Production guard** (first shipped with the security-trio subset): `DevPlugin.init()` throws when `NODE_ENV === 'production'` — the assembly is built around a well-known default auth secret and a seeded dev admin. Escape hatch: `OS_ALLOW_DEV_PLUGIN=1`.
  - **Assembly auto-wire**: `@objectstack/service-storage` and `@objectstack/service-realtime` are wired as optional child plugins when installed (both ship with DevPlugin's dependencies), so dev keeps working file storage and realtime through real implementations.
  - `options.services` keys for the retired stubs are accepted and ignored; `'file-storage'` / `'realtime'` now toggle the real service wiring.

  One-line fix for an upgrading stack: if something you called in dev now throws "service not found" or 404s, that call was consuming a fabricated answer — install the real service for that slot (table above), or make the caller tolerate absence the way it already must in production.

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- 2a37694: fix(plugin-dev,types): the production escape hatch stops being silent (#3900)

  `DevPlugin.init()` refuses to run under `NODE_ENV=production` (ADR-0115 D6), and
  `OS_ALLOW_DEV_PLUGIN` overrides that refusal. As shipped, the override returned
  early with **no output at all**: the process ran the development assembly while
  every log line and the ready banner read like an ordinary production start.

  That reproduces, one level up, the defect the guard exists to close. The guard's
  own precedent says so — `OS_ALLOW_DEGRADED_TENANCY` boots degraded _and brands
  it everywhere an operator looks_, and `OS_ALLOW_DRIVER_CONNECT_FAILURE`'s
  contract is "logged loudly at startup". An escape hatch that says nothing leaves
  the operator's only evidence of a degraded state in an env var they may not have
  set themselves.

  **The override now brands itself, twice.** A warning at `init()` — emitted
  before any assembly work, so it survives an assembly step that later throws —
  and a repeat on the ready banner, which is the surface an operator actually
  reads:

  ```
  ⚠ DEV ASSEMBLY UNDER NODE_ENV=production (OS_ALLOW_DEV_PLUGIN is set) — the boot
    guard was explicitly overridden. This process is running the DEVELOPMENT
    assembly, which is not hardened for production traffic (ADR-0115 D6).
      • Auth secret is the default published inside @objectstack/plugin-dev. It is
        public, so anyone can mint a session this stack accepts. Pass `authSecret`
        explicitly.
      • Data goes to the in-memory driver with persistence disabled — every record
        is lost when this process exits.
  ```

  Only hazards that are live for _that_ configuration are named: the secret line
  is suppressed when the operator passed their own `authSecret`, and the driver
  line when the `driver` toggle is off. The dev-admin seed is deliberately absent
  — `plugin-auth`'s `maybeSeedDevAdmin` is hard-gated to
  `NODE_ENV === 'development'` and cannot fire on this path, so warning about it
  would spend the attention the real hazards need.

  **New export — `resolveAllowDevPlugin()` (`@objectstack/types`).** The flag moves
  off a bare `process.env['OS_ALLOW_DEV_PLUGIN'] === '1'` and joins the
  `OS_ALLOW_*` family's shared truthy vocabulary, next to
  `resolveAllowDegradedTenancy` / `resolveAllowDriverConnectFailure`.

  FROM → TO for operators: `OS_ALLOW_DEV_PLUGIN=1` keeps working unchanged.
  `OS_ALLOW_DEV_PLUGIN=true` (and `on` / `yes`, case-insensitive, surrounding
  whitespace ignored) **now takes effect** where the strict comparison previously
  ignored it and failed the boot. That is a widening, in the direction an operator
  setting the flag already intended; falsy and unrecognised values still refuse to
  boot, and unset still means "fail fast". If you were relying on
  `OS_ALLOW_DEV_PLUGIN=true` being inert as a way to keep the guard armed, unset
  the variable instead.

  No change to the refusal path, which this issue re-verified end to end:
  `kernel.use()` only registers, `initPluginWithTimeout` does not catch,
  `bootstrap()` rethrows, and `os serve`'s outer handler prints the message and
  exits `1`. The `throw` is genuinely fatal here, so it needs none of the
  `process.exit(1)` the tenancy guard required for sitting inside a broad `catch`.

- 45dc446: Every in-memory fallback and dev stub now self-describes with the standard `__serviceInfo` descriptor, classified by what it actually is (#4058 step 1).

  ADR-0076 D12 gave services one way to say "I am not the real thing", but the producers never converged on it:

  - The kernel's own fallbacks (`createMemoryCache` / `Queue` / `Job` / `I18n` / `Metadata`) carried `_fallback: true` — a marker **no** consumer recognized, `readServiceSelfInfo` included — so both discovery builders reported them as fully `available`.
  - `plugin-dev` marked all of its implementations with the same `_dev: true`, normalized to `status: 'stub', handlerReady: false`. That declared a working in-memory search index exactly as fake as an AI stub returning invented text.

  Both now carry `__serviceInfo`, split by a rule that holds across the whole set:

  - **`degraded`** — really does the work, with reduced capability: `cache`, `queue`, `job`, `file-storage`, `search`, `i18n`, `metadata`, `workflow`, `realtime`. Its answers are true answers; the `message` names what is missing (no persistence, no scheduling timer, no state-machine validation, …).
  - **`stub`** — the answer is fabricated: `ai`, `automation`, `notification`, `data`, `auth`, `security.permissions`, `security.rls`, `security.fieldMasker`. Never to be mistaken for a capability.

  `handlerReady: false` is set independently wherever no HTTP handler serves the slot (`cache` / `queue` / `job` / `realtime`, and every `stub`).

  Discovery output changes accordingly — a kernel fallback that used to report `status: 'available'` now reports `degraded` with an explanatory message. No routing, gating, or dispatch behavior changes: every dispatcher domain still resolves services exactly as before. Consumers reading `discovery.services.*` get the truth instead of a uniform claim.

  For anything that duck-typed the old markers: `svc._fallback` / `svc._dev` → `readServiceSelfInfo(svc)` from `@objectstack/spec/api` (the legacy `_dev` key is still understood by that reader, so third-party stubs carrying it keep working).

- 7309c81: fix(driver-memory,spec): persistence is opt-in again — `new InMemoryDriver()` is pure in-memory (#4065)

  `InMemoryDriverConfig.persistence` defaulted to `'auto'`, and in Node.js `'auto'`
  means **file**. So a bare `new InMemoryDriver()` — the shape every caller in this
  repo used — silently wrote `.objectstack/data/memory-driver.json` into the process
  CWD and reloaded it on the next boot. The default is now `false`.

  **This restores the accepted design rather than replacing it.** #815, the issue
  that introduced the persistence capability, specified it as opt-in in requirement
  \#1 — "默认情况下不启用持久化（纯内存，行为不变）" — and listed
  `new InMemoryDriver()` under "纯内存" in its own config examples. The `'auto'`
  default was a drift from that spec.

  What let the drift survive is worth naming, because it is not "there was no
  test". `MemoryConfigSchema` _did_ pin the default, and asserted `'auto'`; the
  driver honoured `'auto'`; so spec and implementation agreed, and the pair looked
  verified. What nothing checked was whether the value they agreed on was the one
  #815 accepted. The driver's own `persistence.test.ts` could not have caught it
  either — every case there passes `persistence` explicitly, so the omitted-value
  path was untested on the implementation side. Both sides are now covered: three
  behavioural tests in `persistence.test.ts` (no CWD write, no cross-instance row
  carry-over, opt-in still persists) and the flipped schema assertion.

  **The symptom this fixes.** `packages/runtime/src/datasource-autoconnect.test.ts`
  seeds two rows with fixed ids and asserts the exact set. Run 1 passed and wrote
  the rows to disk; run 2 loaded them back, appended two more, and failed with four
  rows; run N had 2N. CI never saw it — every job is a fresh clone, so every CI run
  is run 1 — but `pnpm test` twice in one working tree could only ever go green
  once. The persisted file's `created_at` values, one pair per run, were the proof.

  (#4083 fixed that particular suite from the factory side, and its regression
  test is kept as-is. The blast radius was wider than one suite, though: **every**
  bare `new InMemoryDriver()` inherited the default, so any code path constructing
  one directly wrote to its working directory. Unit tests should not have write
  side effects on the CWD at all.)

  **Migrating.** Callers that want durability now ask for it:

  ```ts
  new InMemoryDriver(); // pure in-memory (new default)
  new InMemoryDriver({ persistence: "file" }); // Node.js, durable across restarts
  new InMemoryDriver({ persistence: "local" }); // browser, durable across reloads
  new InMemoryDriver({ persistence: "auto" }); // previous default behaviour
  ```

  The `'auto'` / `'file'` / `'local'` / custom-adapter paths are unchanged; only
  the value used when `persistence` is omitted moved.

  **Relationship to #4083.** That issue fixed the same hazard one consumer at a
  time, and landed first: `createDefaultDatasourceDriverFactory` now passes
  `persistence: false` for a declared `{ driver: 'memory' }` datasource and scopes
  an opted-in destination _per datasource_, and the dev sqlite step-down's
  last-resort rung passes `false` too. Both are kept exactly as #4083 wrote them.
  This change closes the half they deliberately left open — a directly-constructed
  `new InMemoryDriver()` — which is the path that still wrote into the working
  directory of whatever process happened to build one.

  The two are complementary, not redundant. #4083's per-datasource scoping is
  still the only thing that expands `'auto'`/`'file'`/`'local'` into a destination
  carrying the datasource name, so two pools that DO opt in never alias one file;
  its explicit `false` becomes belt-and-braces, which is the right posture for a
  path that must never persist.

  `DevPlugin`'s driver is now explicitly `persistence: false`, matching the cache,
  queue, job, i18n, storage and search stubs it ships beside — it was the one piece
  of that stack that quietly outlived the process.

  **One claim trimmed, no behaviour attached.** The class docstring called this a
  "production-ready implementation of the ObjectStack Driver Protocol". It stores
  no constraints at all — `create()` is a `table.push()` and `syncSchema()` only
  allocates an array — so there is no primary key, uniqueness, `NOT NULL`, foreign
  key or column typing, and `bulkCreate` lands duplicate ids where a SQL driver
  raises a violation (the second finding in #4065). The docstring now says so, and
  points test authors at in-memory SQLite. Per Prime Directive #10 the fix for
  `declared ≠ enforced` is to implement it, trim the claim, or file it; with this
  driver moving to maintenance-only the claim is what goes.

- a3cb9c8: Retire the dev-mode `analytics` stub, and make the dispatcher gate `/analytics` on `handlerReady` rather than on service presence (#4000).

  Retiring the degraded analytics shim (#3891) made an empty `analytics` slot the honest signal: `/api/v1/analytics/*` 404s and discovery reports `unavailable`. `plugin-dev` refilled that slot with a stub, which re-created the retired shape in dev mode — the dispatcher gated on "is a service registered", so the stub was called like a real engine and its empty result came back as a 200.

  - `plugin-dev` no longer registers an `analytics` dev stub; the slot stays empty (`NO_DEV_STUB_SERVICES`). Every other dev stub is unchanged.
  - The `/analytics` domain, its route-mount gate, and discovery's `routes`/`features` now share one predicate (`isAnalyticsServiceServeable`): a service that self-declares `handlerReady: false` (ADR-0076 D12 — `__serviceInfo`, or plugin-dev's legacy `_dev: true`) is treated as an empty slot. A `degraded` implementation that genuinely serves requests keeps serving; `discovery.services.analytics` still reports a registered stub as `status: 'stub'`, which says more than `unavailable` would.

  FROM → TO for dev setups that relied on the stub answering `POST /api/v1/analytics/query` with `{ rows: [], fields: [] }`: install the real engine — `@objectstack/service-analytics` runs an InMemory strategy and needs no database of its own. Nothing else changes; hosts that already install it (including `os serve`, where `analytics` is in `ALWAYS_ON_CAPABILITIES`) are unaffected.

- 4be9d99: fix(runtime,hono,plugin-dev): retire the dispatcher's `/storage` bridge — it never spoke the storage contract (#4087)

  `POST /api/v1/storage/upload` and `GET /api/v1/storage/file/:id` were a
  dispatcher-side bridge to the `file-storage` service slot, written against a
  service shape that does not exist:

  - **Upload** called the contract's `upload(key, data, options?)` as
    `upload(file, { request })` — the parsed file object landed in the `key`
    slot and `{ request }` in `data`. That is a `TypeError` against every
    implementation in the repo (`S3StorageAdapter`, `LocalStorageAdapter`,
    `SwappableStorageService`, plugin-dev's in-memory one), not a
    near-miss: `Buffer.from({}) → ERR_INVALID_ARG_TYPE`, or an object used as
    an S3 object key / `path.join` segment.
  - **Download** branched on `result.url` / `result.redirect` / `result.stream`
    / `result.mimeType` while the contract's `download(key)` resolves a
    `Buffer`, so every branch fell through and the route answered a
    JSON-serialized Buffer.

  Both routes are removed, along with `HttpDispatcher.handleStorage()`, the
  `/storage` domain registration, the dispatcher-plugin mounts and the two route
  ledger rows.

  **Migration.** There is nothing to migrate off in practice — neither route
  could complete a request. (They were reachable: `service-storage` mounts
  `/storage/upload/presigned`, not `/storage/upload`, so nothing shadowed them.
  They simply had no caller — no SDK method builds those URLs.)
  `/api/v1/storage` is `@objectstack/service-storage`'s surface and always was
  the working one:

  - Upload — FROM `POST /api/v1/storage/upload` TO the presigned protocol
    (`POST /storage/upload/presigned` → direct `PUT` to the returned URL →
    `POST /storage/upload/complete`), or `client.storage.upload(file)`, which
    runs all three steps.
  - Download — FROM `GET /api/v1/storage/file/:id` TO
    `GET /storage/files/:fileId/url` (`client.storage.getDownloadUrl(fileId)`)
    for a signed URL, or `GET /storage/files/:fileId` for a stable browser URL
    that 302s to it.

  Install `@objectstack/service-storage` to get those routes; without it
  `/api/v1/storage` now has no handler, which is the same answer every other
  uninstalled capability gives.

  Two follow-on corrections keep `declared === enforced`:

  - `@objectstack/hono` no longer mounts `app.all('<prefix>/storage/*')`. That
    wildcard claimed the whole `/storage` subtree for the two dead routes, so
    every other path under it — service-storage's protocol above all — got the
    bridge's own 404 rather than falling through. Storage is ordinary catch-all
    traffic now.
  - Discovery keeps gating `routes.storage` on `isServiceServeable` — the shared
    `handlerReady` predicate #4058 step 2 introduced — and plugin-dev's in-memory
    implementation now self-declares `handlerReady: false`. #4058 deliberately
    left that one serving because the `/storage` bridge was still there to serve
    it; with the bridge retired nothing routes HTTP to that slot, so `false` is
    the honest value — the position `realtime` has held since ADR-0076 D12. The
    implementation keeps working for in-process callers; it is simply no longer
    advertised as a reachable HTTP capability.

- Updated dependencies [bc35e00]
- Updated dependencies [6a67d7a]
- Updated dependencies [6e141bc]
- Updated dependencies [48fcf70]
- Updated dependencies [0ecc656]
- Updated dependencies [a4e2684]
- Updated dependencies [06772eb]
- Updated dependencies [0c90ece]
- Updated dependencies [195ad76]
- Updated dependencies [c2bbd97]
- Updated dependencies [3ec8186]
- Updated dependencies [698cbc2]
- Updated dependencies [b1863a5]
- Updated dependencies [b1863a5]
- Updated dependencies [270650f]
- Updated dependencies [956e7f9]
- Updated dependencies [3aef718]
- Updated dependencies [ffb003c]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [bb1ce2e]
- Updated dependencies [6fa1827]
- Updated dependencies [05154a1]
- Updated dependencies [0f12193]
- Updated dependencies [9b6fe7c]
- Updated dependencies [8c711fb]
- Updated dependencies [09e4547]
- Updated dependencies [91f4c78]
- Updated dependencies [820eff9]
- Updated dependencies [8d895ff]
- Updated dependencies [ea24593]
- Updated dependencies [f6472d7]
- Updated dependencies [78caf51]
- Updated dependencies [62a789b]
- Updated dependencies [789ad63]
- Updated dependencies [fccec22]
- Updated dependencies [2af1988]
- Updated dependencies [b3a2318]
- Updated dependencies [0af50a3]
- Updated dependencies [fce14ab]
- Updated dependencies [2e836de]
- Updated dependencies [7309c81]
- Updated dependencies [12a19a8]
- Updated dependencies [41dcda3]
- Updated dependencies [fae74b5]
- Updated dependencies [545d931]
- Updated dependencies [a225ef5]
- Updated dependencies [366105c]
- Updated dependencies [c9d254a]
- Updated dependencies [c8124e5]
- Updated dependencies [9e8f04d]
- Updated dependencies [c3bcb42]
- Updated dependencies [a1a4140]
- Updated dependencies [c20b875]
- Updated dependencies [f4d7f1d]
- Updated dependencies [2a37694]
- Updated dependencies [217e2e6]
- Updated dependencies [4dc14cc]
- Updated dependencies [0373d52]
- Updated dependencies [4f30943]
- Updated dependencies [86a71d1]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [bb192c4]
- Updated dependencies [98e7cc7]
- Updated dependencies [4cf7c61]
- Updated dependencies [4384921]
- Updated dependencies [3c628ce]
- Updated dependencies [347f460]
- Updated dependencies [8a341a4]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [58a03d2]
- Updated dependencies [c39d713]
- Updated dependencies [dc530b4]
- Updated dependencies [f0d6594]
- Updated dependencies [e59786e]
- Updated dependencies [bcf1112]
- Updated dependencies [9774b78]
- Updated dependencies [6f98c2d]
- Updated dependencies [385c4b0]
- Updated dependencies [b07d829]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [e8d0c21]
- Updated dependencies [45dc446]
- Updated dependencies [d4720ca]
- Updated dependencies [43ff598]
- Updated dependencies [e5a4d26]
- Updated dependencies [839982e]
- Updated dependencies [623e555]
- Updated dependencies [c1d44f7]
- Updated dependencies [ab9fb5c]
- Updated dependencies [f985b3f]
- Updated dependencies [9a4932a]
- Updated dependencies [f9fc874]
- Updated dependencies [011b386]
- Updated dependencies [9881074]
- Updated dependencies [7777e8f]
- Updated dependencies [507b92a]
- Updated dependencies [99b4392]
- Updated dependencies [7309c81]
- Updated dependencies [495019b]
- Updated dependencies [20bc1ec]
- Updated dependencies [90c2b15]
- Updated dependencies [33a5ff4]
- Updated dependencies [39eb01b]
- Updated dependencies [42eeb7d]
- Updated dependencies [01e124d]
- Updated dependencies [55bbefc]
- Updated dependencies [7ce02eb]
- Updated dependencies [a13827e]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [be7945a]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [3eb1b2b]
- Updated dependencies [59b85c0]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [62f8017]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [3ba8d77]
- Updated dependencies [6c87cc9]
- Updated dependencies [af2a095]
- Updated dependencies [bf478e1]
- Updated dependencies [dd5daac]
- Updated dependencies [ec796d5]
- Updated dependencies [77fadbf]
- Updated dependencies [a3cb9c8]
- Updated dependencies [e87fea1]
- Updated dependencies [4be9d99]
- Updated dependencies [c65e529]
- Updated dependencies [8dcc0f5]
- Updated dependencies [5b08389]
- Updated dependencies [3ca34c1]
- Updated dependencies [239c3a3]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [0931185]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [5c13368]
- Updated dependencies [1d5dc46]
- Updated dependencies [667b83e]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [857a6cf]
- Updated dependencies [1e38158]
- Updated dependencies [65a3a84]
- Updated dependencies [de6daa5]
- Updated dependencies [d5749d7]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [6f23667]
- Updated dependencies [77a77fd]
- Updated dependencies [d82f8c0]
- Updated dependencies [efcd68c]
- Updated dependencies [5d21a48]
- Updated dependencies [19365b7]
- Updated dependencies [b7ed26d]
- Updated dependencies [2053714]
- Updated dependencies [68dea0b]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [7309c81]
- Updated dependencies [eb95d97]
- Updated dependencies [e4c2dc8]
- Updated dependencies [43fc039]
- Updated dependencies [1bd2795]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [8b50cb3]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
  - @objectstack/runtime@17.0.0-rc.1
  - @objectstack/spec@17.0.0-rc.1
  - @objectstack/objectql@17.0.0-rc.1
  - @objectstack/service-storage@17.0.0-rc.1
  - @objectstack/driver-memory@17.0.0-rc.1
  - @objectstack/plugin-security@17.0.0-rc.1
  - @objectstack/rest@17.0.0-rc.1
  - @objectstack/core@17.0.0-rc.1
  - @objectstack/plugin-auth@17.0.0-rc.1
  - @objectstack/account@17.0.0-rc.1
  - @objectstack/plugin-hono-server@17.0.0-rc.1
  - @objectstack/service-i18n@17.0.0-rc.1
  - @objectstack/service-realtime@17.0.0-rc.1
  - @objectstack/setup@17.0.0-rc.1
  - @objectstack/types@17.0.0-rc.1

## 17.0.0-rc.0

### Patch Changes

- 0045682: feat(auth)!: membership grade is not a capability channel — the `sys_member.role`
  vocabulary is closed (ADR-0108, #3723)

  `sys_member.role` answers "what is your standing in this organization". It does
  not answer "what may you do" — that is what positions are for. One column was
  answering both.

  `resolve-authz-context` projects EVERY value stored in `sys_member.role` into
  `current_user.positions`, alongside the rows read from `sys_user_position`. So a
  business role handed out through the membership role _was_ capability — granted
  with none of the position system's controls: no `granted_by`, no ADR-0091
  validity window, no BU-subtree check, no `assignablePermissionSets` allowlist.
  That is what ADR-0057 D4 ruled out ("feed the names to better-auth **only** so
  invitations are accepted — **never as the authority for RBAC**"), what
  ADR-0090 D3's word ban restates (distribution = `position`), and what
  ADR-0095 D3 keeps out of the enforcement path.

  The vocabulary is therefore closed to the four framework-owned names:
  `owner` / `admin` / `delegated_admin` / `member`.

  **BREAKING — `additionalOrgRoles` is removed** from `AuthManagerOptions` and
  `AuthPluginOptions`, together with `plugin-auth/src/org-roles.ts` in full
  (`collectStackOrgRoles`, `collectRegisteredOrgRoles`,
  `normalizeAdditionalOrgRoles`, `membershipRoleOptions`,
  `withMembershipRoleOptions`, `membershipRoleLabel`, `orgRoleNames`,
  `MEMBERSHIP_ROLE_OBJECTS`, `OrgRoleDescriptor`, `OrgRoleInput`,
  `OrgRoleLogger`) and the `kernel:ready` derivation hook that fed them. From
  `@objectstack/spec`, `MEMBERSHIP_ROLE_NAME_PATTERN` and
  `MEMBERSHIP_ROLE_NAME_MIN_LENGTH` are removed — they existed only to validate
  app-supplied names. A TypeScript error is the intended failure: an option that
  is silently ignored is `declared ≠ enforced` one more time.

  FROM → TO:

  ```diff
  - new AuthPlugin({ additionalOrgRoles: ['sales_rep'] })
  + new AuthPlugin({ /* nothing — declare `sales_rep` as a position */ })

  - POST /organization/invite-member { email, role: 'sales_rep' }
  + POST /organization/invite-member { email, role: 'member',
  +                                    businessUnitId, positions: ['sales_rep'] }
  ```

  For an existing member, assign the position through `sys_user_position` (the
  governed write path). Invitation placement (ADR-0105 D8) is the one-step
  admission flow: issuance is authorized against the issuer's `adminScope` by
  dry-running `DelegatedAdminGate`, and acceptance writes real
  `sys_user_position` rows with a `granted_by` stamp. It reaches **further** than
  what it replaces — a delegated admin may use it within their subtree, where the
  membership-role route was open to org admins only (the invitation role cap holds
  anyone below admin grade to plain `member`).

  An invitation naming an app role now fails at better-auth's door with
  `ROLE_NOT_FOUND`, before any row is written.

  This reverses two changesets that were never consumed into a release
  (`app-org-roles-storable`, `auth-org-roles-self-derived`), so no published
  version ever offered the behaviour; both are removed rather than shipped and
  retracted in the same changelog. A pre-existing deployment could only have
  stored a custom value by direct DB write.

  Also derived rather than transcribed: `@objectstack/lint`'s `MEMBERSHIP_TIERS`
  now reads `BUILTIN_MEMBERSHIP_ROLES` from `@objectstack/spec`. The hand-kept
  copy carried `guest`, which the `sys_member.role` select has never offered — an
  approver authored as `{ type: 'org_membership_level', value: 'guest' }`
  resolved to nobody and the lint whose whole job is to catch that stayed silent.

- Updated dependencies [50616d9]
- Updated dependencies [08b5a3d]
- Updated dependencies [d99aeb3]
- Updated dependencies [4727eb8]
- Updated dependencies [f63cd09]
- Updated dependencies [6169615]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [a749273]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [1bd5652]
- Updated dependencies [735f850]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [201b31f]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [6877e9a]
- Updated dependencies [0bab8bb]
- Updated dependencies [840ee4b]
- Updated dependencies [587fc91]
- Updated dependencies [1986594]
- Updated dependencies [3c8cfd1]
- Updated dependencies [ad4af62]
- Updated dependencies [d44dbfa]
- Updated dependencies [f92096b]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [84e7be9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [984396b]
- Updated dependencies [d0fea33]
- Updated dependencies [8f9689f]
- Updated dependencies [57a3bb3]
- Updated dependencies [5f9a987]
- Updated dependencies [5f9a987]
- Updated dependencies [9f060e5]
- Updated dependencies [bc17d39]
- Updated dependencies [db02d47]
- Updated dependencies [d3f2ff6]
- Updated dependencies [b7550d6]
- Updated dependencies [0164f40]
- Updated dependencies [e295ad1]
- Updated dependencies [1003125]
- Updated dependencies [6e62a93]
- Updated dependencies [ecda20c]
- Updated dependencies [6e62a93]
- Updated dependencies [fc968af]
- Updated dependencies [0bfdf46]
- Updated dependencies [3949a43]
- Updated dependencies [48c110e]
- Updated dependencies [87aca93]
- Updated dependencies [376a061]
- Updated dependencies [19e3e6e]
- Updated dependencies [7c7e246]
- Updated dependencies [f35cdc5]
- Updated dependencies [cbedd62]
- Updated dependencies [9ea2bc5]
- Updated dependencies [32d3800]
- Updated dependencies [c2d9098]
- Updated dependencies [a227ed7]
- Updated dependencies [9613396]
- Updated dependencies [e47b342]
- Updated dependencies [4ed7ed4]
- Updated dependencies [ce1f100]
- Updated dependencies [2fa4ca1]
- Updated dependencies [f5a2320]
- Updated dependencies [deb538f]
- Updated dependencies [5b89711]
- Updated dependencies [0c8a22f]
- Updated dependencies [763931e]
- Updated dependencies [de9af8a]
- Updated dependencies [c4df271]
- Updated dependencies [a41ba5c]
- Updated dependencies [307e0fe]
- Updated dependencies [189854c]
- Updated dependencies [5d4de37]
- Updated dependencies [0e3a226]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [d1cabaa]
- Updated dependencies [41642b0]
- Updated dependencies [aff9e56]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9e2caf3]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [65ac468]
- Updated dependencies [ef5e72d]
- Updated dependencies [dac6a08]
- Updated dependencies [313d7be]
- Updated dependencies [5faeac6]
- Updated dependencies [394b7a1]
- Updated dependencies [677b591]
- Updated dependencies [d77d1b7]
- Updated dependencies [5b79a34]
- Updated dependencies [c757854]
- Updated dependencies [e1fa8d5]
- Updated dependencies [402f534]
- Updated dependencies [0045682]
- Updated dependencies [7180ed5]
- Updated dependencies [083c414]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [030125b]
- Updated dependencies [67452d1]
- Updated dependencies [0fc6219]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [db48ad5]
- Updated dependencies [8e08bc3]
- Updated dependencies [16adb3c]
- Updated dependencies [f163028]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [32ff033]
- Updated dependencies [bbd902d]
- Updated dependencies [5ac93d4]
- Updated dependencies [3d5f726]
- Updated dependencies [70a1ce1]
- Updated dependencies [93f267f]
- Updated dependencies [0024abf]
- Updated dependencies [acbf364]
- Updated dependencies [f1a8114]
- Updated dependencies [48d5a1c]
- Updated dependencies [3216344]
- Updated dependencies [f5bfac8]
- Updated dependencies [6163393]
- Updated dependencies [688e9df]
- Updated dependencies [8f124a7]
- Updated dependencies [21ca1d5]
- Updated dependencies [03b11e8]
- Updated dependencies [8891f93]
- Updated dependencies [d729a31]
- Updated dependencies [cb8322e]
- Updated dependencies [aa8b847]
- Updated dependencies [7687f7b]
- Updated dependencies [d318b24]
- Updated dependencies [1659072]
- Updated dependencies [810a3a2]
- Updated dependencies [abceb0d]
- Updated dependencies [9981c1d]
- Updated dependencies [d60968c]
- Updated dependencies [0c302a7]
- Updated dependencies [bd68f08]
- Updated dependencies [6633337]
- Updated dependencies [f00d8d4]
- Updated dependencies [503be86]
- Updated dependencies [5f0852f]
- Updated dependencies [cde1975]
- Updated dependencies [20cb232]
- Updated dependencies [e231abb]
- Updated dependencies [0bc685a]
- Updated dependencies [11949fc]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [a629074]
- Updated dependencies [57bab76]
- Updated dependencies [b90086a]
- Updated dependencies [b95577a]
- Updated dependencies [54f479a]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [69f1dfd]
  - @objectstack/spec@17.0.0-rc.0
  - @objectstack/objectql@17.0.0-rc.0
  - @objectstack/rest@17.0.0-rc.0
  - @objectstack/runtime@17.0.0-rc.0
  - @objectstack/plugin-auth@17.0.0-rc.0
  - @objectstack/plugin-security@17.0.0-rc.0
  - @objectstack/core@17.0.0-rc.0
  - @objectstack/types@17.0.0-rc.0
  - @objectstack/plugin-hono-server@17.0.0-rc.0
  - @objectstack/service-i18n@17.0.0-rc.0
  - @objectstack/account@17.0.0-rc.0
  - @objectstack/setup@17.0.0-rc.0
  - @objectstack/driver-memory@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
- Updated dependencies [b20201f]
- Updated dependencies [818e6a3]
  - @objectstack/spec@16.1.0
  - @objectstack/core@16.1.0
  - @objectstack/rest@16.1.0
  - @objectstack/plugin-hono-server@16.1.0
  - @objectstack/runtime@16.1.0
  - @objectstack/account@16.1.0
  - @objectstack/setup@16.1.0
  - @objectstack/plugin-auth@16.1.0
  - @objectstack/plugin-security@16.1.0
  - @objectstack/objectql@16.1.0
  - @objectstack/driver-memory@16.1.0
  - @objectstack/service-i18n@16.1.0
  - @objectstack/types@16.1.0

## 16.0.0

### Patch Changes

- Updated dependencies [b39c65d]
- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [2f3c641]
- Updated dependencies [e38da5b]
- Updated dependencies [f9b118d]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [deb7e7e]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [fdc244e]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [2ea08ee]
- Updated dependencies [d1d1c40]
- Updated dependencies [616e839]
- Updated dependencies [ee0a499]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [9d897b3]
- Updated dependencies [62a2117]
- Updated dependencies [83e8f7d]
- Updated dependencies [d2723e2]
- Updated dependencies [674457a]
- Updated dependencies [fefcd54]
- Updated dependencies [efbcfe1]
- Updated dependencies [2049b6a]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [06ff734]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [92f5f19]
- Updated dependencies [a2d6555]
- Updated dependencies [3a6310c]
- Updated dependencies [32899e6]
- Updated dependencies [515f11a]
- Updated dependencies [4174a07]
- Updated dependencies [ce468c8]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
- Updated dependencies [8ff9210]
  - @objectstack/runtime@16.0.0
  - @objectstack/spec@16.0.0
  - @objectstack/plugin-security@16.0.0
  - @objectstack/objectql@16.0.0
  - @objectstack/plugin-hono-server@16.0.0
  - @objectstack/rest@16.0.0
  - @objectstack/plugin-auth@16.0.0
  - @objectstack/core@16.0.0
  - @objectstack/types@16.0.0
  - @objectstack/account@16.0.0
  - @objectstack/setup@16.0.0
  - @objectstack/driver-memory@16.0.0
  - @objectstack/service-i18n@16.0.0

## 16.0.0-rc.1

### Patch Changes

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [ee0a499]
- Updated dependencies [9d897b3]
- Updated dependencies [62a2117]
- Updated dependencies [674457a]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1
  - @objectstack/rest@16.0.0-rc.1
  - @objectstack/plugin-hono-server@16.0.0-rc.1
  - @objectstack/runtime@16.0.0-rc.1
  - @objectstack/plugin-security@16.0.0-rc.1
  - @objectstack/objectql@16.0.0-rc.1
  - @objectstack/account@16.0.0-rc.1
  - @objectstack/setup@16.0.0-rc.1
  - @objectstack/core@16.0.0-rc.1
  - @objectstack/driver-memory@16.0.0-rc.1
  - @objectstack/plugin-auth@16.0.0-rc.1
  - @objectstack/service-i18n@16.0.0-rc.1
  - @objectstack/types@16.0.0-rc.1

## 16.0.0-rc.0

### Patch Changes

- Updated dependencies [b39c65d]
- Updated dependencies [f972574]
- Updated dependencies [2f3c641]
- Updated dependencies [e38da5b]
- Updated dependencies [f9b118d]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [deb7e7e]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [fdc244e]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [2ea08ee]
- Updated dependencies [d1d1c40]
- Updated dependencies [616e839]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [83e8f7d]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [efbcfe1]
- Updated dependencies [2049b6a]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [92f5f19]
- Updated dependencies [a2d6555]
- Updated dependencies [3a6310c]
- Updated dependencies [32899e6]
- Updated dependencies [515f11a]
- Updated dependencies [4174a07]
- Updated dependencies [ce468c8]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
  - @objectstack/runtime@16.0.0-rc.0
  - @objectstack/spec@16.0.0-rc.0
  - @objectstack/plugin-security@16.0.0-rc.0
  - @objectstack/objectql@16.0.0-rc.0
  - @objectstack/plugin-hono-server@16.0.0-rc.0
  - @objectstack/rest@16.0.0-rc.0
  - @objectstack/plugin-auth@16.0.0-rc.0
  - @objectstack/core@16.0.0-rc.0
  - @objectstack/types@16.0.0-rc.0
  - @objectstack/account@16.0.0-rc.0
  - @objectstack/setup@16.0.0-rc.0
  - @objectstack/driver-memory@16.0.0-rc.0
  - @objectstack/service-i18n@16.0.0-rc.0

## 15.1.1

### Patch Changes

- Updated dependencies [9dbb883]
- Updated dependencies [01ba3b3]
  - @objectstack/plugin-auth@15.1.1
  - @objectstack/runtime@15.1.1
  - @objectstack/spec@15.1.1
  - @objectstack/core@15.1.1
  - @objectstack/types@15.1.1
  - @objectstack/objectql@15.1.1
  - @objectstack/setup@15.1.1
  - @objectstack/rest@15.1.1
  - @objectstack/driver-memory@15.1.1
  - @objectstack/plugin-hono-server@15.1.1
  - @objectstack/plugin-security@15.1.1
  - @objectstack/service-i18n@15.1.1
  - @objectstack/account@15.1.1

## 15.1.0

### Patch Changes

- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [3fe9df1]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [4109153]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [627f225]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [d75c7ac]
- Updated dependencies [f531a26]
  - @objectstack/spec@15.1.0
  - @objectstack/runtime@15.1.0
  - @objectstack/objectql@15.1.0
  - @objectstack/rest@15.1.0
  - @objectstack/plugin-hono-server@15.1.0
  - @objectstack/core@15.1.0
  - @objectstack/plugin-security@15.1.0
  - @objectstack/plugin-auth@15.1.0
  - @objectstack/types@15.1.0
  - @objectstack/account@15.1.0
  - @objectstack/setup@15.1.0
  - @objectstack/driver-memory@15.1.0
  - @objectstack/service-i18n@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [0fcef9b]
- Updated dependencies [13749ec]
- Updated dependencies [ca2b2f6]
- Updated dependencies [2ae78c6]
- Updated dependencies [5febe3f]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [698454e]
- Updated dependencies [29a4c90]
- Updated dependencies [ef70521]
- Updated dependencies [a581a65]
- Updated dependencies [31d04d4]
- Updated dependencies [5774a75]
  - @objectstack/spec@15.0.0
  - @objectstack/plugin-security@15.0.0
  - @objectstack/core@15.0.0
  - @objectstack/runtime@15.0.0
  - @objectstack/rest@15.0.0
  - @objectstack/objectql@15.0.0
  - @objectstack/account@15.0.0
  - @objectstack/setup@15.0.0
  - @objectstack/plugin-auth@15.0.0
  - @objectstack/driver-memory@15.0.0
  - @objectstack/plugin-hono-server@15.0.0
  - @objectstack/service-i18n@15.0.0
  - @objectstack/types@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [a199626]
- Updated dependencies [607aaf4]
- Updated dependencies [e46169c]
- Updated dependencies [f0acf25]
- Updated dependencies [712328a]
- Updated dependencies [1dede32]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0
  - @objectstack/plugin-security@14.8.0
  - @objectstack/rest@14.8.0
  - @objectstack/account@14.8.0
  - @objectstack/setup@14.8.0
  - @objectstack/core@14.8.0
  - @objectstack/objectql@14.8.0
  - @objectstack/driver-memory@14.8.0
  - @objectstack/plugin-auth@14.8.0
  - @objectstack/plugin-hono-server@14.8.0
  - @objectstack/runtime@14.8.0
  - @objectstack/service-i18n@14.8.0
  - @objectstack/types@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
- Updated dependencies [da5e686]
- Updated dependencies [824a395]
  - @objectstack/spec@14.7.0
  - @objectstack/plugin-auth@14.7.0
  - @objectstack/types@14.7.0
  - @objectstack/plugin-security@14.7.0
  - @objectstack/account@14.7.0
  - @objectstack/setup@14.7.0
  - @objectstack/core@14.7.0
  - @objectstack/objectql@14.7.0
  - @objectstack/driver-memory@14.7.0
  - @objectstack/plugin-hono-server@14.7.0
  - @objectstack/rest@14.7.0
  - @objectstack/runtime@14.7.0
  - @objectstack/service-i18n@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [160d565]
- Updated dependencies [e4cf774]
- Updated dependencies [ce6d151]
- Updated dependencies [8f4a261]
- Updated dependencies [6e2b8ae]
  - @objectstack/spec@14.6.0
  - @objectstack/plugin-auth@14.6.0
  - @objectstack/objectql@14.6.0
  - @objectstack/plugin-security@14.6.0
  - @objectstack/account@14.6.0
  - @objectstack/setup@14.6.0
  - @objectstack/core@14.6.0
  - @objectstack/driver-memory@14.6.0
  - @objectstack/plugin-hono-server@14.6.0
  - @objectstack/rest@14.6.0
  - @objectstack/runtime@14.6.0
  - @objectstack/service-i18n@14.6.0
  - @objectstack/types@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [5f43f88]
- Updated dependencies [261aff5]
- Updated dependencies [f70eb2c]
- Updated dependencies [d79ca07]
- Updated dependencies [a348394]
- Updated dependencies [4d9dd7b]
- Updated dependencies [5bced2f]
- Updated dependencies [3fd87b2]
- Updated dependencies [33ebd34]
- Updated dependencies [6da03ee]
- Updated dependencies [e2c05d6]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0
  - @objectstack/runtime@14.5.0
  - @objectstack/plugin-security@14.5.0
  - @objectstack/plugin-auth@14.5.0
  - @objectstack/rest@14.5.0
  - @objectstack/objectql@14.5.0
  - @objectstack/plugin-hono-server@14.5.0
  - @objectstack/account@14.5.0
  - @objectstack/setup@14.5.0
  - @objectstack/core@14.5.0
  - @objectstack/driver-memory@14.5.0
  - @objectstack/service-i18n@14.5.0
  - @objectstack/types@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [9887465]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0
  - @objectstack/objectql@14.4.0
  - @objectstack/core@14.4.0
  - @objectstack/plugin-security@14.4.0
  - @objectstack/plugin-auth@14.4.0
  - @objectstack/account@14.4.0
  - @objectstack/setup@14.4.0
  - @objectstack/driver-memory@14.4.0
  - @objectstack/plugin-hono-server@14.4.0
  - @objectstack/rest@14.4.0
  - @objectstack/runtime@14.4.0
  - @objectstack/service-i18n@14.4.0
  - @objectstack/types@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [8f0b9df]
- Updated dependencies [ff648ad]
- Updated dependencies [c1064f1]
- Updated dependencies [bea4b92]
  - @objectstack/plugin-auth@14.3.0
  - @objectstack/rest@14.3.0
  - @objectstack/spec@14.3.0
  - @objectstack/plugin-security@14.3.0
  - @objectstack/objectql@14.3.0
  - @objectstack/runtime@14.3.0
  - @objectstack/account@14.3.0
  - @objectstack/setup@14.3.0
  - @objectstack/core@14.3.0
  - @objectstack/driver-memory@14.3.0
  - @objectstack/plugin-hono-server@14.3.0
  - @objectstack/service-i18n@14.3.0
  - @objectstack/types@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/plugin-hono-server@14.2.0
  - @objectstack/plugin-security@14.2.0
  - @objectstack/spec@14.2.0
  - @objectstack/runtime@14.2.0
  - @objectstack/account@14.2.0
  - @objectstack/setup@14.2.0
  - @objectstack/core@14.2.0
  - @objectstack/objectql@14.2.0
  - @objectstack/driver-memory@14.2.0
  - @objectstack/plugin-auth@14.2.0
  - @objectstack/rest@14.2.0
  - @objectstack/service-i18n@14.2.0
  - @objectstack/types@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0
  - @objectstack/account@14.1.0
  - @objectstack/setup@14.1.0
  - @objectstack/core@14.1.0
  - @objectstack/objectql@14.1.0
  - @objectstack/driver-memory@14.1.0
  - @objectstack/plugin-auth@14.1.0
  - @objectstack/plugin-hono-server@14.1.0
  - @objectstack/plugin-security@14.1.0
  - @objectstack/rest@14.1.0
  - @objectstack/runtime@14.1.0
  - @objectstack/service-i18n@14.1.0
  - @objectstack/types@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [57b8fe0]
- Updated dependencies [0a8e685]
- Updated dependencies [afa8115]
- Updated dependencies [80f12ca]
- Updated dependencies [e2fa074]
- Updated dependencies [ac08698]
- Updated dependencies [23c8668]
- Updated dependencies [29f017d]
- Updated dependencies [bc26360]
- Updated dependencies [afa8115]
- Updated dependencies [216fa9a]
- Updated dependencies [6c22b12]
- Updated dependencies [d0531c4]
- Updated dependencies [cff5aac]
- Updated dependencies [bd39dc5]
- Updated dependencies [1056c5f]
  - @objectstack/runtime@14.0.0
  - @objectstack/spec@14.0.0
  - @objectstack/plugin-security@14.0.0
  - @objectstack/rest@14.0.0
  - @objectstack/objectql@14.0.0
  - @objectstack/account@14.0.0
  - @objectstack/setup@14.0.0
  - @objectstack/core@14.0.0
  - @objectstack/driver-memory@14.0.0
  - @objectstack/plugin-auth@14.0.0
  - @objectstack/plugin-hono-server@14.0.0
  - @objectstack/service-i18n@14.0.0
  - @objectstack/types@14.0.0

## 13.0.0

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [799b285]
- Updated dependencies [b1081b8]
- Updated dependencies [57b89b4]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [a1766fe]
- Updated dependencies [2bee609]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0
  - @objectstack/core@13.0.0
  - @objectstack/runtime@13.0.0
  - @objectstack/objectql@13.0.0
  - @objectstack/rest@13.0.0
  - @objectstack/plugin-security@13.0.0
  - @objectstack/plugin-auth@13.0.0
  - @objectstack/plugin-hono-server@13.0.0
  - @objectstack/types@13.0.0
  - @objectstack/account@13.0.0
  - @objectstack/setup@13.0.0
  - @objectstack/driver-memory@13.0.0
  - @objectstack/service-i18n@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
- Updated dependencies [b5a87eb]
- Updated dependencies [21420d9]
  - @objectstack/spec@12.6.0
  - @objectstack/runtime@12.6.0
  - @objectstack/core@12.6.0
  - @objectstack/rest@12.6.0
  - @objectstack/account@12.6.0
  - @objectstack/setup@12.6.0
  - @objectstack/objectql@12.6.0
  - @objectstack/driver-memory@12.6.0
  - @objectstack/plugin-auth@12.6.0
  - @objectstack/plugin-hono-server@12.6.0
  - @objectstack/plugin-org-scoping@12.6.0
  - @objectstack/plugin-security@12.6.0
  - @objectstack/service-i18n@12.6.0
  - @objectstack/types@12.6.0

## 12.5.0

### Patch Changes

- 3b9fd94: `os dev` / `os start` / `os serve` no longer default-load the `@objectstack/studio` app package.

  The console ships a dedicated Studio surface at `/_console/studio/<package-id>/<pillar>`,
  so Studio no longer needs to exist as a navigable app tile in the home "Your apps" list.
  The `@objectstack/studio` package is unchanged and can still be registered explicitly;
  Setup and Account remain default-loaded (ADR-0048 one-app-per-package mechanism).

- f85635e: Drop the `@objectstack/studio` dependency from `cli` and `plugin-dev`. Since Studio is no longer default-loaded by `os dev` / `os start` / `os serve` (the console hosts it at `/_console/studio/...`), neither package imports it at runtime any more. The only remaining consumer was the ADR-0048 app-split test in `cli`, which now exercises the identical one-app-package code path via Setup + Account. The `@objectstack/studio` package itself is unchanged and still registerable explicitly.
- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0
  - @objectstack/objectql@12.5.0
  - @objectstack/account@12.5.0
  - @objectstack/setup@12.5.0
  - @objectstack/core@12.5.0
  - @objectstack/driver-memory@12.5.0
  - @objectstack/plugin-auth@12.5.0
  - @objectstack/plugin-hono-server@12.5.0
  - @objectstack/plugin-org-scoping@12.5.0
  - @objectstack/plugin-security@12.5.0
  - @objectstack/rest@12.5.0
  - @objectstack/runtime@12.5.0
  - @objectstack/service-i18n@12.5.0
  - @objectstack/types@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
- Updated dependencies [1dd5dfd]
  - @objectstack/spec@12.4.0
  - @objectstack/objectql@12.4.0
  - @objectstack/runtime@12.4.0
  - @objectstack/account@12.4.0
  - @objectstack/setup@12.4.0
  - @objectstack/studio@12.4.0
  - @objectstack/core@12.4.0
  - @objectstack/driver-memory@12.4.0
  - @objectstack/plugin-auth@12.4.0
  - @objectstack/plugin-hono-server@12.4.0
  - @objectstack/plugin-org-scoping@12.4.0
  - @objectstack/plugin-security@12.4.0
  - @objectstack/rest@12.4.0
  - @objectstack/service-i18n@12.4.0
  - @objectstack/types@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [5a0da03]
- Updated dependencies [e7eceec]
  - @objectstack/objectql@12.3.0
  - @objectstack/spec@12.3.0
  - @objectstack/rest@12.3.0
  - @objectstack/runtime@12.3.0
  - @objectstack/account@12.3.0
  - @objectstack/setup@12.3.0
  - @objectstack/studio@12.3.0
  - @objectstack/core@12.3.0
  - @objectstack/driver-memory@12.3.0
  - @objectstack/plugin-auth@12.3.0
  - @objectstack/plugin-hono-server@12.3.0
  - @objectstack/plugin-org-scoping@12.3.0
  - @objectstack/plugin-security@12.3.0
  - @objectstack/service-i18n@12.3.0
  - @objectstack/types@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
- Updated dependencies [4f5b791]
  - @objectstack/rest@12.2.0
  - @objectstack/spec@12.2.0
  - @objectstack/plugin-security@12.2.0
  - @objectstack/objectql@12.2.0
  - @objectstack/runtime@12.2.0
  - @objectstack/core@12.2.0
  - @objectstack/service-i18n@12.2.0
  - @objectstack/account@12.2.0
  - @objectstack/setup@12.2.0
  - @objectstack/studio@12.2.0
  - @objectstack/driver-memory@12.2.0
  - @objectstack/plugin-auth@12.2.0
  - @objectstack/plugin-hono-server@12.2.0
  - @objectstack/plugin-org-scoping@12.2.0
  - @objectstack/types@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [497bda8]
- Updated dependencies [93e6d02]
  - @objectstack/runtime@12.1.0
  - @objectstack/spec@12.1.0
  - @objectstack/account@12.1.0
  - @objectstack/setup@12.1.0
  - @objectstack/studio@12.1.0
  - @objectstack/core@12.1.0
  - @objectstack/objectql@12.1.0
  - @objectstack/driver-memory@12.1.0
  - @objectstack/plugin-auth@12.1.0
  - @objectstack/plugin-hono-server@12.1.0
  - @objectstack/plugin-org-scoping@12.1.0
  - @objectstack/plugin-security@12.1.0
  - @objectstack/rest@12.1.0
  - @objectstack/service-i18n@12.1.0
  - @objectstack/types@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [a8df396]
- Updated dependencies [e695fe0]
- Updated dependencies [07f055c]
- Updated dependencies [1b1b34e]
- Updated dependencies [9796e7c]
- Updated dependencies [9693a36]
- Updated dependencies [7c09621]
- Updated dependencies [2d567cb]
- Updated dependencies [e3498fb]
- Updated dependencies [24b62ee]
- Updated dependencies [7709db4]
- Updated dependencies [48ad533]
- Updated dependencies [2082109]
- Updated dependencies [7c09621]
- Updated dependencies [c2fdbf9]
- Updated dependencies [9860de4]
- Updated dependencies [069c205]
  - @objectstack/spec@12.0.0
  - @objectstack/plugin-auth@12.0.0
  - @objectstack/plugin-security@12.0.0
  - @objectstack/runtime@12.0.0
  - @objectstack/objectql@12.0.0
  - @objectstack/rest@12.0.0
  - @objectstack/account@12.0.0
  - @objectstack/setup@12.0.0
  - @objectstack/studio@12.0.0
  - @objectstack/core@12.0.0
  - @objectstack/driver-memory@12.0.0
  - @objectstack/plugin-hono-server@12.0.0
  - @objectstack/plugin-org-scoping@12.0.0
  - @objectstack/service-i18n@12.0.0
  - @objectstack/types@12.0.0

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0
  - @objectstack/plugin-security@11.10.0
  - @objectstack/account@11.10.0
  - @objectstack/setup@11.10.0
  - @objectstack/studio@11.10.0
  - @objectstack/core@11.10.0
  - @objectstack/objectql@11.10.0
  - @objectstack/driver-memory@11.10.0
  - @objectstack/plugin-auth@11.10.0
  - @objectstack/plugin-hono-server@11.10.0
  - @objectstack/plugin-org-scoping@11.10.0
  - @objectstack/rest@11.10.0
  - @objectstack/runtime@11.10.0
  - @objectstack/service-i18n@11.10.0
  - @objectstack/types@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [852bc8e]
- Updated dependencies [d3595d9]
  - @objectstack/runtime@11.9.0
  - @objectstack/spec@11.9.0
  - @objectstack/account@11.9.0
  - @objectstack/setup@11.9.0
  - @objectstack/studio@11.9.0
  - @objectstack/core@11.9.0
  - @objectstack/objectql@11.9.0
  - @objectstack/driver-memory@11.9.0
  - @objectstack/plugin-auth@11.9.0
  - @objectstack/plugin-hono-server@11.9.0
  - @objectstack/plugin-org-scoping@11.9.0
  - @objectstack/plugin-security@11.9.0
  - @objectstack/rest@11.9.0
  - @objectstack/service-i18n@11.9.0
  - @objectstack/types@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/account@11.8.0
- @objectstack/setup@11.8.0
- @objectstack/studio@11.8.0
- @objectstack/plugin-auth@11.8.0
- @objectstack/plugin-org-scoping@11.8.0
- @objectstack/plugin-security@11.8.0
- @objectstack/rest@11.8.0
- @objectstack/runtime@11.8.0
- @objectstack/spec@11.8.0
- @objectstack/core@11.8.0
- @objectstack/types@11.8.0
- @objectstack/objectql@11.8.0
- @objectstack/driver-memory@11.8.0
- @objectstack/plugin-hono-server@11.8.0
- @objectstack/service-i18n@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0
  - @objectstack/account@11.7.0
  - @objectstack/setup@11.7.0
  - @objectstack/studio@11.7.0
  - @objectstack/core@11.7.0
  - @objectstack/objectql@11.7.0
  - @objectstack/driver-memory@11.7.0
  - @objectstack/plugin-auth@11.7.0
  - @objectstack/plugin-hono-server@11.7.0
  - @objectstack/plugin-org-scoping@11.7.0
  - @objectstack/plugin-security@11.7.0
  - @objectstack/rest@11.7.0
  - @objectstack/runtime@11.7.0
  - @objectstack/service-i18n@11.7.0
  - @objectstack/types@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0
- @objectstack/core@11.6.0
- @objectstack/types@11.6.0
- @objectstack/objectql@11.6.0
- @objectstack/studio@11.6.0
- @objectstack/setup@11.6.0
- @objectstack/runtime@11.6.0
- @objectstack/rest@11.6.0
- @objectstack/driver-memory@11.6.0
- @objectstack/plugin-auth@11.6.0
- @objectstack/plugin-hono-server@11.6.0
- @objectstack/plugin-org-scoping@11.6.0
- @objectstack/plugin-security@11.6.0
- @objectstack/service-i18n@11.6.0
- @objectstack/account@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0
  - @objectstack/account@11.5.0
  - @objectstack/setup@11.5.0
  - @objectstack/studio@11.5.0
  - @objectstack/core@11.5.0
  - @objectstack/objectql@11.5.0
  - @objectstack/driver-memory@11.5.0
  - @objectstack/plugin-auth@11.5.0
  - @objectstack/plugin-hono-server@11.5.0
  - @objectstack/plugin-org-scoping@11.5.0
  - @objectstack/plugin-security@11.5.0
  - @objectstack/rest@11.5.0
  - @objectstack/runtime@11.5.0
  - @objectstack/service-i18n@11.5.0
  - @objectstack/types@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0
  - @objectstack/account@11.4.0
  - @objectstack/setup@11.4.0
  - @objectstack/studio@11.4.0
  - @objectstack/core@11.4.0
  - @objectstack/objectql@11.4.0
  - @objectstack/driver-memory@11.4.0
  - @objectstack/plugin-auth@11.4.0
  - @objectstack/plugin-hono-server@11.4.0
  - @objectstack/plugin-org-scoping@11.4.0
  - @objectstack/plugin-security@11.4.0
  - @objectstack/rest@11.4.0
  - @objectstack/runtime@11.4.0
  - @objectstack/service-i18n@11.4.0
  - @objectstack/types@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
- Updated dependencies [59576d0]
  - @objectstack/spec@11.3.0
  - @objectstack/plugin-auth@11.3.0
  - @objectstack/account@11.3.0
  - @objectstack/setup@11.3.0
  - @objectstack/studio@11.3.0
  - @objectstack/core@11.3.0
  - @objectstack/objectql@11.3.0
  - @objectstack/driver-memory@11.3.0
  - @objectstack/plugin-hono-server@11.3.0
  - @objectstack/plugin-org-scoping@11.3.0
  - @objectstack/plugin-security@11.3.0
  - @objectstack/rest@11.3.0
  - @objectstack/runtime@11.3.0
  - @objectstack/service-i18n@11.3.0
  - @objectstack/types@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0
  - @objectstack/account@11.2.0
  - @objectstack/setup@11.2.0
  - @objectstack/studio@11.2.0
  - @objectstack/core@11.2.0
  - @objectstack/objectql@11.2.0
  - @objectstack/driver-memory@11.2.0
  - @objectstack/plugin-auth@11.2.0
  - @objectstack/plugin-hono-server@11.2.0
  - @objectstack/plugin-org-scoping@11.2.0
  - @objectstack/plugin-security@11.2.0
  - @objectstack/rest@11.2.0
  - @objectstack/runtime@11.2.0
  - @objectstack/service-i18n@11.2.0
  - @objectstack/types@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [574e7a3]
- Updated dependencies [cbc8c02]
- Updated dependencies [18f9713]
- Updated dependencies [7cf81a7]
- Updated dependencies [d7a88df]
- Updated dependencies [4f8f108]
- Updated dependencies [ce0b4f6]
- Updated dependencies [90bce88]
- Updated dependencies [3209ec6]
- Updated dependencies [8c84c97]
- Updated dependencies [e011d42]
- Updated dependencies [6e5bdd5]
- Updated dependencies [13dbcf2]
- Updated dependencies [9ccfcd6]
- Updated dependencies [dc2990f]
- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [fdb41c0]
- Updated dependencies [63d5403]
- Updated dependencies [7087cfe]
- Updated dependencies [69ae136]
  - @objectstack/plugin-security@11.1.0
  - @objectstack/plugin-auth@11.1.0
  - @objectstack/core@11.1.0
  - @objectstack/rest@11.1.0
  - @objectstack/runtime@11.1.0
  - @objectstack/objectql@11.1.0
  - @objectstack/plugin-hono-server@11.1.0
  - @objectstack/spec@11.1.0
  - @objectstack/types@11.1.0
  - @objectstack/driver-memory@11.1.0
  - @objectstack/account@11.1.0
  - @objectstack/setup@11.1.0
  - @objectstack/studio@11.1.0
  - @objectstack/plugin-org-scoping@11.1.0
  - @objectstack/service-i18n@11.1.0

## 11.0.0

### Major Changes

- 638f472: Remove the deprecated `IUIService` contract (use `IMetadataService`) — 11.0.

  `IUIService` (spec `contracts/ui-service.ts`) was superseded by `IMetadataService`
  (views/dashboards are metadata: `metadata.get('view', …)` / `register(…)`). This
  removes the dead interface and its dev stub:

  - spec: delete `contracts/ui-service.ts` + its barrel export.
  - plugin-dev: drop the bespoke `ui` dev stub (`createUIStub`). `'ui'` remains a
    `CoreServiceName`, so dev mode still registers a generic stub for it via the
    fallback path; only the obsolete view/dashboard methods are gone.

  Use `IMetadataService` for view/dashboard CRUD.

### Patch Changes

- Updated dependencies [caa3ef4]
- Updated dependencies [22b32c1]
- Updated dependencies [4d99a5c]
- Updated dependencies [21b3208]
- Updated dependencies [9b5bf3d]
- Updated dependencies [cb5b393]
- Updated dependencies [ab5718a]
- Updated dependencies [61d441f]
- Updated dependencies [c224e18]
- Updated dependencies [d616e1d]
- Updated dependencies [1e8a813]
- Updated dependencies [4845c12]
- Updated dependencies [c1a754a]
- Updated dependencies [6fbe91f]
- Updated dependencies [715d667]
- Updated dependencies [5eef4cf]
- Updated dependencies [72759e1]
- Updated dependencies [6c4fbd9]
- Updated dependencies [ef3ed67]
- Updated dependencies [359c0aa]
- Updated dependencies [cd51229]
- Updated dependencies [7697a0e]
- Updated dependencies [e7e04f1]
- Updated dependencies [cfd5ac4]
- Updated dependencies [2be5c1f]
- Updated dependencies [9a810f8]
- Updated dependencies [ad143ce]
- Updated dependencies [5c4a8c8]
- Updated dependencies [3afaeed]
- Updated dependencies [a619a3a]
- Updated dependencies [795b6d1]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [c715d25]
- Updated dependencies [aa33b02]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/plugin-auth@11.0.0
  - @objectstack/objectql@11.0.0
  - @objectstack/runtime@11.0.0
  - @objectstack/spec@11.0.0
  - @objectstack/rest@11.0.0
  - @objectstack/types@11.0.0
  - @objectstack/core@11.0.0
  - @objectstack/account@11.0.0
  - @objectstack/setup@11.0.0
  - @objectstack/studio@11.0.0
  - @objectstack/plugin-org-scoping@11.0.0
  - @objectstack/plugin-security@11.0.0
  - @objectstack/driver-memory@11.0.0
  - @objectstack/plugin-hono-server@11.0.0
  - @objectstack/service-i18n@11.0.0

## 10.3.0

### Patch Changes

- Updated dependencies [211425e]
- Updated dependencies [8cf4f7c]
- Updated dependencies [f2063f3]
  - @objectstack/objectql@10.3.0
  - @objectstack/runtime@10.3.0
  - @objectstack/spec@10.3.0
  - @objectstack/core@10.3.0
  - @objectstack/types@10.3.0
  - @objectstack/studio@10.3.0
  - @objectstack/setup@10.3.0
  - @objectstack/rest@10.3.0
  - @objectstack/driver-memory@10.3.0
  - @objectstack/plugin-auth@10.3.0
  - @objectstack/plugin-hono-server@10.3.0
  - @objectstack/plugin-org-scoping@10.3.0
  - @objectstack/plugin-security@10.3.0
  - @objectstack/service-i18n@10.3.0
  - @objectstack/account@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0
  - @objectstack/account@10.2.0
  - @objectstack/setup@10.2.0
  - @objectstack/studio@10.2.0
  - @objectstack/core@10.2.0
  - @objectstack/objectql@10.2.0
  - @objectstack/driver-memory@10.2.0
  - @objectstack/plugin-auth@10.2.0
  - @objectstack/plugin-hono-server@10.2.0
  - @objectstack/plugin-org-scoping@10.2.0
  - @objectstack/plugin-security@10.2.0
  - @objectstack/rest@10.2.0
  - @objectstack/runtime@10.2.0
  - @objectstack/service-i18n@10.2.0
  - @objectstack/types@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
- Updated dependencies [94d2161]
- Updated dependencies [517dad9]
  - @objectstack/spec@10.1.0
  - @objectstack/runtime@10.1.0
  - @objectstack/rest@10.1.0
  - @objectstack/account@10.1.0
  - @objectstack/setup@10.1.0
  - @objectstack/studio@10.1.0
  - @objectstack/core@10.1.0
  - @objectstack/objectql@10.1.0
  - @objectstack/driver-memory@10.1.0
  - @objectstack/plugin-auth@10.1.0
  - @objectstack/plugin-hono-server@10.1.0
  - @objectstack/plugin-org-scoping@10.1.0
  - @objectstack/plugin-security@10.1.0
  - @objectstack/service-i18n@10.1.0
  - @objectstack/types@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [2256e93]
- Updated dependencies [e16f2a8]
- Updated dependencies [cfd86ce]
- Updated dependencies [e411a82]
- Updated dependencies [a581385]
- Updated dependencies [47d978a]
- Updated dependencies [d5f6d29]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [3754f80]
- Updated dependencies [feead7e]
- Updated dependencies [00c32f2]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0
  - @objectstack/objectql@10.0.0
  - @objectstack/rest@10.0.0
  - @objectstack/plugin-security@10.0.0
  - @objectstack/runtime@10.0.0
  - @objectstack/core@10.0.0
  - @objectstack/plugin-hono-server@10.0.0
  - @objectstack/account@10.0.0
  - @objectstack/setup@10.0.0
  - @objectstack/studio@10.0.0
  - @objectstack/driver-memory@10.0.0
  - @objectstack/plugin-auth@10.0.0
  - @objectstack/plugin-org-scoping@10.0.0
  - @objectstack/service-i18n@10.0.0
  - @objectstack/types@10.0.0

## 9.11.0

### Patch Changes

- Updated dependencies [e7f6539]
- Updated dependencies [e7f6539]
- Updated dependencies [fa8964d]
- Updated dependencies [2365d07]
- Updated dependencies [6595b53]
- Updated dependencies [fa8964d]
- Updated dependencies [751f5cf]
- Updated dependencies [5a5a9fe]
- Updated dependencies [36138c7]
- Updated dependencies [a8e4f3b]
- Updated dependencies [4c213c2]
- Updated dependencies [2afb612]
  - @objectstack/spec@9.11.0
  - @objectstack/rest@9.11.0
  - @objectstack/plugin-security@9.11.0
  - @objectstack/objectql@9.11.0
  - @objectstack/runtime@9.11.0
  - @objectstack/account@9.11.0
  - @objectstack/setup@9.11.0
  - @objectstack/studio@9.11.0
  - @objectstack/core@9.11.0
  - @objectstack/driver-memory@9.11.0
  - @objectstack/plugin-auth@9.11.0
  - @objectstack/plugin-hono-server@9.11.0
  - @objectstack/plugin-org-scoping@9.11.0
  - @objectstack/service-i18n@9.11.0
  - @objectstack/types@9.11.0

## 9.10.0

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [f169558]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
- Updated dependencies [e2b5324]
- Updated dependencies [fd07027]
  - @objectstack/spec@9.10.0
  - @objectstack/plugin-org-scoping@9.10.0
  - @objectstack/plugin-security@9.10.0
  - @objectstack/objectql@9.10.0
  - @objectstack/runtime@9.10.0
  - @objectstack/rest@9.10.0
  - @objectstack/account@9.10.0
  - @objectstack/setup@9.10.0
  - @objectstack/studio@9.10.0
  - @objectstack/core@9.10.0
  - @objectstack/driver-memory@9.10.0
  - @objectstack/plugin-auth@9.10.0
  - @objectstack/plugin-hono-server@9.10.0
  - @objectstack/service-i18n@9.10.0
  - @objectstack/types@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1
- @objectstack/core@9.9.1
- @objectstack/types@9.9.1
- @objectstack/objectql@9.9.1
- @objectstack/studio@9.9.1
- @objectstack/setup@9.9.1
- @objectstack/runtime@9.9.1
- @objectstack/rest@9.9.1
- @objectstack/driver-memory@9.9.1
- @objectstack/plugin-auth@9.9.1
- @objectstack/plugin-hono-server@9.9.1
- @objectstack/plugin-org-scoping@9.9.1
- @objectstack/plugin-security@9.9.1
- @objectstack/service-i18n@9.9.1
- @objectstack/account@9.9.1

## 9.9.0

### Patch Changes

- Updated dependencies [84249a4]
- Updated dependencies [0d4e3f3]
- Updated dependencies [44c5348]
- Updated dependencies [11af299]
- Updated dependencies [d5774b5]
- Updated dependencies [bfa3102]
- Updated dependencies [83fd318]
- Updated dependencies [134043a]
- Updated dependencies [67c29ee]
- Updated dependencies [90108e0]
- Updated dependencies [9afeb2d]
- Updated dependencies [6bec07e]
- Updated dependencies [92d75ca]
- Updated dependencies [601cc11]
- Updated dependencies [d99a75a]
- Updated dependencies [575448d]
  - @objectstack/spec@9.9.0
  - @objectstack/plugin-auth@9.9.0
  - @objectstack/objectql@9.9.0
  - @objectstack/rest@9.9.0
  - @objectstack/runtime@9.9.0
  - @objectstack/plugin-security@9.9.0
  - @objectstack/core@9.9.0
  - @objectstack/account@9.9.0
  - @objectstack/setup@9.9.0
  - @objectstack/studio@9.9.0
  - @objectstack/driver-memory@9.9.0
  - @objectstack/plugin-hono-server@9.9.0
  - @objectstack/plugin-org-scoping@9.9.0
  - @objectstack/service-i18n@9.9.0
  - @objectstack/types@9.9.0

## 9.8.0

### Patch Changes

- Updated dependencies [7fe0b91]
- Updated dependencies [76ac582]
- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
- Updated dependencies [884bf2f]
  - @objectstack/rest@9.8.0
  - @objectstack/objectql@9.8.0
  - @objectstack/spec@9.8.0
  - @objectstack/runtime@9.8.0
  - @objectstack/account@9.8.0
  - @objectstack/setup@9.8.0
  - @objectstack/studio@9.8.0
  - @objectstack/core@9.8.0
  - @objectstack/driver-memory@9.8.0
  - @objectstack/plugin-auth@9.8.0
  - @objectstack/plugin-hono-server@9.8.0
  - @objectstack/plugin-org-scoping@9.8.0
  - @objectstack/plugin-security@9.8.0
  - @objectstack/service-i18n@9.8.0
  - @objectstack/types@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/objectql@9.7.0
- @objectstack/runtime@9.7.0
- @objectstack/spec@9.7.0
- @objectstack/core@9.7.0
- @objectstack/types@9.7.0
- @objectstack/studio@9.7.0
- @objectstack/setup@9.7.0
- @objectstack/rest@9.7.0
- @objectstack/driver-memory@9.7.0
- @objectstack/plugin-auth@9.7.0
- @objectstack/plugin-hono-server@9.7.0
- @objectstack/plugin-org-scoping@9.7.0
- @objectstack/plugin-security@9.7.0
- @objectstack/service-i18n@9.7.0
- @objectstack/account@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [d1e930a]
- Updated dependencies [1b82b64]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
- Updated dependencies [b04b7e3]
- Updated dependencies [d13df3f]
  - @objectstack/spec@9.6.0
  - @objectstack/plugin-auth@9.6.0
  - @objectstack/objectql@9.6.0
  - @objectstack/rest@9.6.0
  - @objectstack/runtime@9.6.0
  - @objectstack/account@9.6.0
  - @objectstack/setup@9.6.0
  - @objectstack/studio@9.6.0
  - @objectstack/core@9.6.0
  - @objectstack/driver-memory@9.6.0
  - @objectstack/plugin-hono-server@9.6.0
  - @objectstack/plugin-org-scoping@9.6.0
  - @objectstack/plugin-security@9.6.0
  - @objectstack/service-i18n@9.6.0
  - @objectstack/types@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1
  - @objectstack/account@9.5.1
  - @objectstack/setup@9.5.1
  - @objectstack/studio@9.5.1
  - @objectstack/core@9.5.1
  - @objectstack/objectql@9.5.1
  - @objectstack/driver-memory@9.5.1
  - @objectstack/plugin-auth@9.5.1
  - @objectstack/plugin-hono-server@9.5.1
  - @objectstack/plugin-org-scoping@9.5.1
  - @objectstack/plugin-security@9.5.1
  - @objectstack/rest@9.5.1
  - @objectstack/runtime@9.5.1
  - @objectstack/service-i18n@9.5.1
  - @objectstack/types@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
- Updated dependencies [1a4f079]
- Updated dependencies [110a333]
  - @objectstack/spec@9.5.0
  - @objectstack/rest@9.5.0
  - @objectstack/setup@9.5.0
  - @objectstack/studio@9.5.0
  - @objectstack/account@9.5.0
  - @objectstack/core@9.5.0
  - @objectstack/objectql@9.5.0
  - @objectstack/driver-memory@9.5.0
  - @objectstack/plugin-auth@9.5.0
  - @objectstack/plugin-hono-server@9.5.0
  - @objectstack/plugin-org-scoping@9.5.0
  - @objectstack/plugin-security@9.5.0
  - @objectstack/runtime@9.5.0
  - @objectstack/service-i18n@9.5.0
  - @objectstack/types@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [c1dfe34]
- Updated dependencies [0856476]
- Updated dependencies [fef38ec]
- Updated dependencies [593d43b]
- Updated dependencies [593d43b]
- Updated dependencies [593d43b]
- Updated dependencies [3e675f6]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0
  - @objectstack/objectql@9.4.0
  - @objectstack/rest@9.4.0
  - @objectstack/runtime@9.4.0
  - @objectstack/account@9.4.0
  - @objectstack/setup@9.4.0
  - @objectstack/studio@9.4.0
  - @objectstack/core@9.4.0
  - @objectstack/driver-memory@9.4.0
  - @objectstack/plugin-auth@9.4.0
  - @objectstack/plugin-hono-server@9.4.0
  - @objectstack/plugin-org-scoping@9.4.0
  - @objectstack/plugin-security@9.4.0
  - @objectstack/service-i18n@9.4.0
  - @objectstack/types@9.4.0

## 9.3.0

### Patch Changes

- Updated dependencies [1ada658]
- Updated dependencies [b08d08d]
- Updated dependencies [6259882]
- Updated dependencies [3219191]
- Updated dependencies [290f631]
- Updated dependencies [50b7b47]
- Updated dependencies [f15d6f6]
- Updated dependencies [f8684ea]
- Updated dependencies [b4765be]
- Updated dependencies [b10aa78]
- Updated dependencies [2796a1f]
  - @objectstack/spec@9.3.0
  - @objectstack/objectql@9.3.0
  - @objectstack/runtime@9.3.0
  - @objectstack/rest@9.3.0
  - @objectstack/core@9.3.0
  - @objectstack/driver-memory@9.3.0
  - @objectstack/plugin-auth@9.3.0
  - @objectstack/plugin-hono-server@9.3.0
  - @objectstack/plugin-org-scoping@9.3.0
  - @objectstack/plugin-security@9.3.0
  - @objectstack/service-i18n@9.3.0
  - @objectstack/types@9.3.0

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0
  - @objectstack/core@9.2.0
  - @objectstack/objectql@9.2.0
  - @objectstack/driver-memory@9.2.0
  - @objectstack/plugin-auth@9.2.0
  - @objectstack/plugin-hono-server@9.2.0
  - @objectstack/plugin-org-scoping@9.2.0
  - @objectstack/plugin-security@9.2.0
  - @objectstack/rest@9.2.0
  - @objectstack/runtime@9.2.0
  - @objectstack/service-i18n@9.2.0
  - @objectstack/types@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0
  - @objectstack/core@9.1.0
  - @objectstack/objectql@9.1.0
  - @objectstack/driver-memory@9.1.0
  - @objectstack/plugin-auth@9.1.0
  - @objectstack/plugin-hono-server@9.1.0
  - @objectstack/plugin-org-scoping@9.1.0
  - @objectstack/plugin-security@9.1.0
  - @objectstack/rest@9.1.0
  - @objectstack/runtime@9.1.0
  - @objectstack/service-i18n@9.1.0
  - @objectstack/types@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1
  - @objectstack/core@9.0.1
  - @objectstack/objectql@9.0.1
  - @objectstack/driver-memory@9.0.1
  - @objectstack/plugin-auth@9.0.1
  - @objectstack/plugin-hono-server@9.0.1
  - @objectstack/plugin-org-scoping@9.0.1
  - @objectstack/plugin-security@9.0.1
  - @objectstack/rest@9.0.1
  - @objectstack/runtime@9.0.1
  - @objectstack/service-i18n@9.0.1
  - @objectstack/types@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0
  - @objectstack/plugin-auth@9.0.0
  - @objectstack/core@9.0.0
  - @objectstack/objectql@9.0.0
  - @objectstack/driver-memory@9.0.0
  - @objectstack/plugin-hono-server@9.0.0
  - @objectstack/plugin-org-scoping@9.0.0
  - @objectstack/plugin-security@9.0.0
  - @objectstack/rest@9.0.0
  - @objectstack/runtime@9.0.0
  - @objectstack/service-i18n@9.0.0
  - @objectstack/types@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/spec@8.0.1
- @objectstack/core@8.0.1
- @objectstack/types@8.0.1
- @objectstack/objectql@8.0.1
- @objectstack/runtime@8.0.1
- @objectstack/rest@8.0.1
- @objectstack/driver-memory@8.0.1
- @objectstack/plugin-auth@8.0.1
- @objectstack/plugin-hono-server@8.0.1
- @objectstack/plugin-org-scoping@8.0.1
- @objectstack/plugin-security@8.0.1
- @objectstack/service-i18n@8.0.1

## 8.0.0

### Patch Changes

- Updated dependencies [a46c017]
- Updated dependencies [f68be58]
- Updated dependencies [b990b89]
- Updated dependencies [99111ec]
- Updated dependencies [d5a8161]
- Updated dependencies [5cf1f1b]
- Updated dependencies [9ef89d4]
- Updated dependencies [93f97b2]
- Updated dependencies [bc0d85b]
- Updated dependencies [2537e28]
- Updated dependencies [0ec7717]
- Updated dependencies [e6374b5]
- Updated dependencies [1e8b680]
- Updated dependencies [0a6438e]
- Updated dependencies [3306d2f]
- Updated dependencies [ae7fb3f]
- Updated dependencies [c262301]
- Updated dependencies [e1478fe]
- Updated dependencies [bc44195]
- Updated dependencies [9e2e229]
- Updated dependencies [345e189]
  - @objectstack/spec@8.0.0
  - @objectstack/runtime@8.0.0
  - @objectstack/objectql@8.0.0
  - @objectstack/plugin-hono-server@8.0.0
  - @objectstack/plugin-auth@8.0.0
  - @objectstack/plugin-security@8.0.0
  - @objectstack/rest@8.0.0
  - @objectstack/core@8.0.0
  - @objectstack/driver-memory@8.0.0
  - @objectstack/plugin-org-scoping@8.0.0
  - @objectstack/service-i18n@8.0.0
  - @objectstack/types@8.0.0

## 7.9.0

### Patch Changes

- Updated dependencies [ac1fc4c]
- Updated dependencies [ac1fc4c]
- Updated dependencies [ac1fc4c]
  - @objectstack/objectql@7.9.0
  - @objectstack/rest@7.9.0
  - @objectstack/runtime@7.9.0
  - @objectstack/spec@7.9.0
  - @objectstack/core@7.9.0
  - @objectstack/types@7.9.0
  - @objectstack/driver-memory@7.9.0
  - @objectstack/plugin-auth@7.9.0
  - @objectstack/plugin-hono-server@7.9.0
  - @objectstack/plugin-org-scoping@7.9.0
  - @objectstack/plugin-security@7.9.0
  - @objectstack/service-i18n@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [06f2bbb]
- Updated dependencies [a75823a]
- Updated dependencies [4fbb86a]
- Updated dependencies [e631f1e]
- Updated dependencies [6fc2678]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0
  - @objectstack/objectql@7.8.0
  - @objectstack/rest@7.8.0
  - @objectstack/runtime@7.8.0
  - @objectstack/core@7.8.0
  - @objectstack/driver-memory@7.8.0
  - @objectstack/plugin-auth@7.8.0
  - @objectstack/plugin-hono-server@7.8.0
  - @objectstack/plugin-org-scoping@7.8.0
  - @objectstack/plugin-security@7.8.0
  - @objectstack/service-i18n@7.8.0
  - @objectstack/types@7.8.0

## 7.7.0

### Patch Changes

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
- Updated dependencies [764c747]
  - @objectstack/spec@7.7.0
  - @objectstack/objectql@7.7.0
  - @objectstack/core@7.7.0
  - @objectstack/driver-memory@7.7.0
  - @objectstack/plugin-auth@7.7.0
  - @objectstack/plugin-hono-server@7.7.0
  - @objectstack/plugin-org-scoping@7.7.0
  - @objectstack/plugin-security@7.7.0
  - @objectstack/rest@7.7.0
  - @objectstack/runtime@7.7.0
  - @objectstack/service-i18n@7.7.0
  - @objectstack/types@7.7.0

## 7.6.0

### Patch Changes

- bb04824: fix(build): don't bundle lazily-imported optional drivers (fixes build break from #1524).

  After moving optional internal `@objectstack/*` peerDependencies off `peer` (to
  stop the changesets fixed-group major cascade), tsup no longer auto-externalized
  them and began bundling the lazily `await import()`-ed driver packages — pulling
  in their optional native clients (`mysql` / `oracledb` via knex) and failing the
  build. Fix: `service-datasource` externalizes `@objectstack/driver-*` in tsup
  (kept as devDeps for tests); `plugin-dev` moves its framework packages to
  `dependencies` (auto-externalized; it's a dev-only plugin). Full build green.

- 8c01eea: fix(dev): seed the dev admin in-process and fix the port-drift seed failure.

  `os dev` (and `pnpm dev:showcase`) seeded the admin over HTTP against a
  hard-coded `localhost:3000`. In dev, `serve` auto-shifts off a busy port, so
  the seed POST hit the wrong server (or nothing) and the running instance never
  got an admin. A second, divergent seed in `plugin-dev` inserted a
  credential-less `sys_user` row that could not log in.

  Consolidate to a single in-process seed:

  - **`@objectstack/plugin-auth`** — `maybeSeedDevAdmin()` runs on `kernel:ready`
    and creates `admin@objectos.ai` / `admin123` through better-auth's real
    `signUpEmail` pipeline (hashed credential), so the account is loginable;
    `plugin-security` then promotes it to platform admin. Empty-DB only
    (excludes the system service account), idempotent, never overwrites an
    existing account. Hard-gated to `NODE_ENV=development`; opt out with
    `OS_SEED_ADMIN=0`.
  - **`@objectstack/cli`** — removed the HTTP seed; `--seed-admin` now passes
    `OS_SEED_ADMIN[_EMAIL|_PASSWORD]` to the serve child. `serve` publishes its
    actually-bound port over IPC and to a `runtime.<env>.json` state file under
    `OS_HOME`.
  - **`@objectstack/plugin-dev`** — removed the credential-less raw insert;
    `seedAdminUser` maps to the unified `OS_SEED_ADMIN` toggle.

- 3377e38: fix(release): stop the fixed-group major cascade caused by internal `@objectstack/*` peerDependencies.

  These packages declared workspace peerDependencies on other framework packages
  in the changesets `fixed` group. Inside a fixed group, changesets rewrites those
  peer ranges on every release and treats a peer-range change as breaking → major,
  which cascaded to **all 69 packages → 8.0.0** on _any_ minor changeset. Required
  internal peers are now regular `dependencies`; optional ones move to
  `devDependencies` (kept for in-workspace tests, no longer a published peer edge).
  Releases now bump correctly (patch/minor) instead of a spurious major.

- Updated dependencies [955d4c8]
- Updated dependencies [c4a4cbd]
- Updated dependencies [b046ec2]
- Updated dependencies [2170ad9]
- Updated dependencies [02d6359]
- Updated dependencies [7648242]
- Updated dependencies [8c01eea]
- Updated dependencies [8fa1e7f]
- Updated dependencies [55866f5]
- Updated dependencies [8e539cc]
- Updated dependencies [b7a4f14]
- Updated dependencies [60f9c45]
  - @objectstack/spec@7.6.0
  - @objectstack/objectql@7.6.0
  - @objectstack/plugin-auth@7.6.0
  - @objectstack/runtime@7.6.0
  - @objectstack/core@7.6.0
  - @objectstack/driver-memory@7.6.0
  - @objectstack/plugin-hono-server@7.6.0
  - @objectstack/plugin-org-scoping@7.6.0
  - @objectstack/plugin-security@7.6.0
  - @objectstack/rest@7.6.0
  - @objectstack/service-i18n@7.6.0
  - @objectstack/types@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/spec@7.5.0
- @objectstack/core@7.5.0
- @objectstack/types@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/spec@7.4.1
- @objectstack/core@7.4.1
- @objectstack/types@7.4.1

## 7.4.0

### Patch Changes

- Updated dependencies [23c7107]
- Updated dependencies [c72daad]
- Updated dependencies [f115182]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [58b450b]
- Updated dependencies [82eb6cf]
- Updated dependencies [13d8653]
- Updated dependencies [ff3d006]
- Updated dependencies [5e831de]
  - @objectstack/spec@7.4.0
  - @objectstack/core@7.4.0
  - @objectstack/types@7.4.0

## 7.3.0

### Patch Changes

- Updated dependencies [5e7c554]
  - @objectstack/spec@7.3.0
  - @objectstack/core@7.3.0
  - @objectstack/types@7.3.0

## 7.2.1

### Patch Changes

- 9096dfe: **`OS_` env-var prefix migration** (issue #1382).

  All ObjectStack-owned environment variables now use the `OS_` prefix. Legacy
  names still work for one release and emit a one-shot deprecation warning via
  the new `readEnvWithDeprecation()` helper in `@objectstack/types`.

  **Renamed (with legacy fallback):**

  | New                       | Legacy (deprecated)                                    |
  | :------------------------ | :----------------------------------------------------- |
  | `OS_AUTH_SECRET`          | `AUTH_SECRET`, `BETTER_AUTH_SECRET`                    |
  | `OS_AUTH_URL`             | `AUTH_BASE_URL`, `BETTER_AUTH_URL`, `OS_AUTH_BASE_URL` |
  | `OS_PORT`                 | `PORT`                                                 |
  | `OS_DATABASE_URL`         | `DATABASE_URL`                                         |
  | `OS_ROOT_DOMAIN`          | `ROOT_DOMAIN`                                          |
  | `OS_MULTI_ORG_ENABLED`    | `OS_MULTI_TENANT`                                      |
  | `OS_CORS_ENABLED`         | `CORS_ENABLED`                                         |
  | `OS_CORS_ORIGIN`          | `CORS_ORIGIN`                                          |
  | `OS_CORS_CREDENTIALS`     | `CORS_CREDENTIALS`                                     |
  | `OS_CORS_MAX_AGE`         | `CORS_MAX_AGE`                                         |
  | `OS_AI_MODEL`             | `AI_MODEL`                                             |
  | `OS_MCP_SERVER_ENABLED`   | `MCP_SERVER_ENABLED`                                   |
  | `OS_MCP_SERVER_NAME`      | `MCP_SERVER_NAME`                                      |
  | `OS_MCP_SERVER_TRANSPORT` | `MCP_SERVER_TRANSPORT`                                 |
  | `OS_NODE_ID`              | `OBJECTSTACK_NODE_ID`                                  |
  | `OS_METADATA_WRITABLE`    | `OBJECTSTACK_METADATA_WRITABLE`                        |
  | `OS_DEV_CRYPTO_KEY`       | `OBJECTSTACK_DEV_CRYPTO_KEY`                           |
  | `OS_HOME`                 | `OBJECTSTACK_HOME`                                     |

  **Migration:** rename in your `.env`. Legacy names continue to work this
  release and will be removed in a future major. Industry-standard names
  (`NODE_ENV`, `HOME`, `OPENAI_API_KEY`, `TURSO_*`, OAuth
  `*_CLIENT_ID/SECRET`, `RESEND_API_KEY`, `POSTMARK_TOKEN`,
  `AI_GATEWAY_*`, `SMTP_*`) are NOT renamed.

- Updated dependencies [9096dfe]
  - @objectstack/types@7.2.1
  - @objectstack/spec@7.2.1
  - @objectstack/core@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/spec@7.2.0
- @objectstack/core@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [47a92f4]
  - @objectstack/spec@7.1.0
  - @objectstack/core@7.1.0

## 7.0.0

### Patch Changes

- 3a630b6: **Split organization-scoping from `@objectstack/plugin-security` into a new `@objectstack/plugin-org-scoping` package.**

  Per ADR-0002, "tenant" in ObjectStack means _physical_ isolation (one Environment = one database, handled by `@objectstack/driver-turso`'s multi-tenant router). The row-level `organization_id` scoping that previously lived inside SecurityPlugin is a different concept — _logical_ scoping inside a single DB — and now ships as its own plugin.

  ### Breaking changes — `@objectstack/plugin-security`

  - Removed the `multiTenant` constructor option. SecurityPlugin no longer touches `organization_id` on insert and no longer registers the `sys_organization` post-create seed pipeline.
  - Wildcard `current_user.organization_id` RLS policies in the default permission sets are now stripped UNLESS the new `org-scoping` service is registered (i.e. unless `OrgScopingPlugin` is also installed).
  - Removed export `cloneTenantSeedData` (now exposed as `cloneOrgSeedData` from `@objectstack/plugin-org-scoping`).
  - `bootstrapPlatformAdmin()` no longer accepts a `multiTenant` flag and no longer auto-creates a default organization — that behavior moved to `ensureDefaultOrganization()` in the new plugin.

  ### Migration

  Single-tenant deployments — no action required.

  Multi-tenant deployments (previously `new SecurityPlugin({ multiTenant: true })`):

  ```diff
  + import { OrgScopingPlugin } from '@objectstack/plugin-org-scoping';
    import { SecurityPlugin } from '@objectstack/plugin-security';

  + await kernel.use(new OrgScopingPlugin());     // MUST be BEFORE SecurityPlugin
  - await kernel.use(new SecurityPlugin({ multiTenant: true }));
  + await kernel.use(new SecurityPlugin());
  ```

  The runtime's `OS_MULTI_TENANT` env switch — read by `@objectstack/runtime/cloud/ArtifactKernelFactory`, `@objectstack/plugin-dev`, and the `objectstack` CLI's `serve` / `dev` / `start` commands — automatically registers `OrgScopingPlugin` when set to `true`, so projects driven by the CLI need no code changes.

- Updated dependencies [74470ad]
- Updated dependencies [d29617e]
- Updated dependencies [dc72172]
- Updated dependencies [3a630b6]
- Updated dependencies [257954d]
  - @objectstack/spec@7.0.0
  - @objectstack/plugin-auth@7.0.0
  - @objectstack/runtime@7.0.0
  - @objectstack/plugin-security@7.0.0
  - @objectstack/plugin-org-scoping@7.0.0
  - @objectstack/core@7.0.0
  - @objectstack/objectql@7.0.0
  - @objectstack/driver-memory@7.0.0
  - @objectstack/plugin-hono-server@7.0.0
  - @objectstack/rest@7.0.0
  - @objectstack/service-i18n@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/spec@6.9.0
- @objectstack/core@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/spec@6.8.1
- @objectstack/core@6.8.1

## 6.8.0

### Patch Changes

- Updated dependencies [6e88f77]
- Updated dependencies [c8b9f57]
  - @objectstack/spec@6.8.0
  - @objectstack/core@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/spec@6.7.1
- @objectstack/core@6.7.1

## 6.7.0

### Patch Changes

- Updated dependencies [430067b]
- Updated dependencies [4f9e9d4]
  - @objectstack/spec@6.7.0
  - @objectstack/core@6.7.0

## 6.6.0

### Patch Changes

- Updated dependencies [a49cfc2]
  - @objectstack/spec@6.6.0
  - @objectstack/core@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/spec@6.5.1
- @objectstack/core@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/spec@6.5.0
- @objectstack/core@6.5.0

## 6.4.0

### Patch Changes

- Updated dependencies [f8651cc]
- Updated dependencies [f8651cc]
- Updated dependencies [0bf6f9a]
  - @objectstack/spec@6.4.0
  - @objectstack/core@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/spec@6.3.0
- @objectstack/core@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [b4c74a9]
  - @objectstack/spec@6.2.0
  - @objectstack/core@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/spec@6.1.1
- @objectstack/core@6.1.1

## 6.1.0

### Patch Changes

- Updated dependencies [93c0589]
  - @objectstack/spec@6.1.0
  - @objectstack/core@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [629a716]
- Updated dependencies [dbc4f7d]
- Updated dependencies [944f187]
  - @objectstack/spec@6.0.0
  - @objectstack/runtime@6.0.0
  - @objectstack/rest@6.0.0
  - @objectstack/core@6.0.0
  - @objectstack/objectql@6.0.0
  - @objectstack/driver-memory@6.0.0
  - @objectstack/plugin-auth@6.0.0
  - @objectstack/plugin-hono-server@6.0.0
  - @objectstack/plugin-security@6.0.0
  - @objectstack/service-i18n@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [bab2b20]
- Updated dependencies [fa011d8]
- Updated dependencies [b806f58]
  - @objectstack/spec@5.2.0
  - @objectstack/core@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [75f4ee6]
- Updated dependencies [823d559]
  - @objectstack/spec@5.1.0
  - @objectstack/core@5.1.0

## 5.0.0

### Patch Changes

- Updated dependencies [5e9dcb4]
- Updated dependencies [f139a24]
- Updated dependencies [4eb9f8c]
- Updated dependencies [2f7e42a]
- Updated dependencies [602cce7]
- Updated dependencies [1e625b8]
- Updated dependencies [6ee42b8]
- Updated dependencies [888a5c1]
- Updated dependencies [5cfdc85]
- Updated dependencies [09f005a]
- Updated dependencies [7825394]
- Updated dependencies [96ad4df]
- Updated dependencies [df18ae9]
- Updated dependencies [2f9073a]
  - @objectstack/objectql@5.0.0
  - @objectstack/runtime@5.0.0
  - @objectstack/rest@5.0.0
  - @objectstack/spec@5.0.0
  - @objectstack/plugin-auth@5.0.0
  - @objectstack/plugin-security@5.0.0
  - @objectstack/core@5.0.0
  - @objectstack/driver-memory@5.0.0
  - @objectstack/plugin-hono-server@5.0.0
  - @objectstack/service-i18n@5.0.0

## 4.2.0

### Patch Changes

- Updated dependencies [2869891]
  - @objectstack/spec@4.2.0
  - @objectstack/core@4.2.0

## 4.1.1

### Patch Changes

- @objectstack/spec@4.1.1
- @objectstack/core@4.1.1

## 4.1.0

### Patch Changes

- Updated dependencies [2108c30]
- Updated dependencies [23db640]
  - @objectstack/spec@4.1.0
  - @objectstack/core@4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release
- Updated dependencies [15e0df6]
  - @objectstack/spec@4.0.5
  - @objectstack/core@4.0.5

## 4.0.4

### Patch Changes

- Updated dependencies [326b66b]
  - @objectstack/spec@4.0.4
  - @objectstack/core@4.0.4
  - @objectstack/objectql@4.0.4
  - @objectstack/driver-memory@4.0.4
  - @objectstack/plugin-auth@4.0.4
  - @objectstack/plugin-hono-server@4.0.4
  - @objectstack/plugin-security@4.0.4
  - @objectstack/plugin-setup@4.0.4
  - @objectstack/rest@4.0.4
  - @objectstack/runtime@4.0.4
  - @objectstack/service-i18n@4.0.4

## 4.0.3

### Patch Changes

- @objectstack/plugin-auth@4.0.3
- @objectstack/spec@4.0.3
- @objectstack/core@4.0.3
- @objectstack/objectql@4.0.3
- @objectstack/runtime@4.0.3
- @objectstack/rest@4.0.3
- @objectstack/driver-memory@4.0.3
- @objectstack/plugin-hono-server@4.0.3
- @objectstack/plugin-security@4.0.3
- @objectstack/plugin-setup@4.0.3
- @objectstack/service-i18n@4.0.3

## 4.0.2

### Patch Changes

- Updated dependencies [5f659e9]
  - @objectstack/plugin-hono-server@4.0.2
  - @objectstack/driver-memory@4.0.2
  - @objectstack/spec@4.0.2
  - @objectstack/core@4.0.2
  - @objectstack/objectql@4.0.2
  - @objectstack/plugin-auth@4.0.2
  - @objectstack/plugin-security@4.0.2
  - @objectstack/plugin-setup@4.0.2
  - @objectstack/rest@4.0.2
  - @objectstack/runtime@4.0.2
  - @objectstack/service-i18n@4.0.2

## 4.0.0

### Patch Changes

- Updated dependencies [f08ffc3]
- Updated dependencies [e0b0a78]
  - @objectstack/spec@4.0.0
  - @objectstack/runtime@4.0.0
  - @objectstack/core@4.0.0
  - @objectstack/objectql@4.0.0
  - @objectstack/plugin-auth@4.0.0
  - @objectstack/driver-memory@4.0.0
  - @objectstack/plugin-hono-server@4.0.0
  - @objectstack/plugin-security@4.0.0
  - @objectstack/plugin-setup@4.0.0
  - @objectstack/rest@4.0.0
  - @objectstack/service-i18n@4.0.0

## 3.3.1

### Patch Changes

- Updated dependencies [772dc3f]
  - @objectstack/service-i18n@3.3.1
  - @objectstack/spec@3.3.1
  - @objectstack/core@3.3.1
  - @objectstack/objectql@3.3.1
  - @objectstack/runtime@3.3.1
  - @objectstack/rest@3.3.1
  - @objectstack/driver-memory@3.3.1
  - @objectstack/plugin-auth@3.3.1
  - @objectstack/plugin-hono-server@3.3.1
  - @objectstack/plugin-security@3.3.1

## 3.3.0

### Patch Changes

- Updated dependencies [814a6c4]
  - @objectstack/plugin-auth@3.3.0
  - @objectstack/spec@3.3.0
  - @objectstack/core@3.3.0
  - @objectstack/objectql@3.3.0
  - @objectstack/runtime@3.3.0
  - @objectstack/rest@3.3.0
  - @objectstack/driver-memory@3.3.0
  - @objectstack/plugin-hono-server@3.3.0
  - @objectstack/plugin-security@3.3.0
  - @objectstack/service-i18n@3.3.0

## 3.2.9

### Patch Changes

- Updated dependencies [0bc7b0c]
- Updated dependencies [c3065dd]
  - @objectstack/plugin-hono-server@3.2.9
  - @objectstack/objectql@3.2.9
  - @objectstack/plugin-auth@3.2.9
  - @objectstack/spec@3.2.9
  - @objectstack/core@3.2.9
  - @objectstack/runtime@3.2.9
  - @objectstack/rest@3.2.9
  - @objectstack/driver-memory@3.2.9
  - @objectstack/plugin-security@3.2.9
  - @objectstack/service-i18n@3.2.9

## 3.2.8

### Patch Changes

- Updated dependencies [1fe5612]
  - @objectstack/plugin-auth@3.2.8
  - @objectstack/spec@3.2.8
  - @objectstack/core@3.2.8
  - @objectstack/objectql@3.2.8
  - @objectstack/runtime@3.2.8
  - @objectstack/rest@3.2.8
  - @objectstack/driver-memory@3.2.8
  - @objectstack/plugin-hono-server@3.2.8
  - @objectstack/plugin-security@3.2.8
  - @objectstack/service-i18n@3.2.8

## 3.2.7

### Patch Changes

- Updated dependencies [35a1ebb]
  - @objectstack/plugin-auth@3.2.7
  - @objectstack/spec@3.2.7
  - @objectstack/core@3.2.7
  - @objectstack/objectql@3.2.7
  - @objectstack/runtime@3.2.7
  - @objectstack/rest@3.2.7
  - @objectstack/driver-memory@3.2.7
  - @objectstack/plugin-hono-server@3.2.7
  - @objectstack/plugin-security@3.2.7
  - @objectstack/service-i18n@3.2.7

## 3.2.6

### Patch Changes

- Updated dependencies [83151bc]
  - @objectstack/service-i18n@3.2.6
  - @objectstack/spec@3.2.6
  - @objectstack/core@3.2.6
  - @objectstack/objectql@3.2.6
  - @objectstack/runtime@3.2.6
  - @objectstack/rest@3.2.6
  - @objectstack/driver-memory@3.2.6
  - @objectstack/plugin-auth@3.2.6
  - @objectstack/plugin-hono-server@3.2.6
  - @objectstack/plugin-security@3.2.6

## 3.2.5

### Patch Changes

- Updated dependencies [e854538]
  - @objectstack/plugin-auth@3.2.5
  - @objectstack/spec@3.2.5
  - @objectstack/core@3.2.5
  - @objectstack/objectql@3.2.5
  - @objectstack/runtime@3.2.5
  - @objectstack/rest@3.2.5
  - @objectstack/driver-memory@3.2.5
  - @objectstack/plugin-hono-server@3.2.5
  - @objectstack/plugin-security@3.2.5

## 3.2.4

### Patch Changes

- Updated dependencies [f490991]
  - @objectstack/plugin-auth@3.2.4
  - @objectstack/spec@3.2.4
  - @objectstack/core@3.2.4
  - @objectstack/objectql@3.2.4
  - @objectstack/runtime@3.2.4
  - @objectstack/rest@3.2.4
  - @objectstack/driver-memory@3.2.4
  - @objectstack/plugin-hono-server@3.2.4
  - @objectstack/plugin-security@3.2.4

## 3.2.3

### Patch Changes

- Updated dependencies [0b1d7c9]
  - @objectstack/plugin-auth@3.2.3
  - @objectstack/spec@3.2.3
  - @objectstack/core@3.2.3
  - @objectstack/objectql@3.2.3
  - @objectstack/runtime@3.2.3
  - @objectstack/rest@3.2.3
  - @objectstack/driver-memory@3.2.3
  - @objectstack/plugin-hono-server@3.2.3
  - @objectstack/plugin-security@3.2.3

## 3.2.2

### Patch Changes

- Updated dependencies [cfaabbb]
- Updated dependencies [46defbb]
  - @objectstack/plugin-auth@3.2.2
  - @objectstack/spec@3.2.2
  - @objectstack/driver-memory@3.2.2
  - @objectstack/core@3.2.2
  - @objectstack/objectql@3.2.2
  - @objectstack/plugin-hono-server@3.2.2
  - @objectstack/plugin-security@3.2.2
  - @objectstack/rest@3.2.2
  - @objectstack/runtime@3.2.2

## 3.2.1

### Patch Changes

- Updated dependencies [850b546]
  - @objectstack/spec@3.2.1
  - @objectstack/core@3.2.1
  - @objectstack/objectql@3.2.1
  - @objectstack/driver-memory@3.2.1
  - @objectstack/plugin-auth@3.2.1
  - @objectstack/plugin-hono-server@3.2.1
  - @objectstack/plugin-security@3.2.1
  - @objectstack/rest@3.2.1
  - @objectstack/runtime@3.2.1

## 3.2.0

### Patch Changes

- Updated dependencies [5901c29]
  - @objectstack/spec@3.2.0
  - @objectstack/core@3.2.0
  - @objectstack/objectql@3.2.0
  - @objectstack/driver-memory@3.2.0
  - @objectstack/plugin-auth@3.2.0
  - @objectstack/plugin-hono-server@3.2.0
  - @objectstack/plugin-security@3.2.0
  - @objectstack/rest@3.2.0
  - @objectstack/runtime@3.2.0

## 3.1.1

### Patch Changes

- Updated dependencies [953d667]
  - @objectstack/spec@3.1.1
  - @objectstack/core@3.1.1
  - @objectstack/objectql@3.1.1
  - @objectstack/driver-memory@3.1.1
  - @objectstack/plugin-auth@3.1.1
  - @objectstack/plugin-hono-server@3.1.1
  - @objectstack/plugin-security@3.1.1
  - @objectstack/rest@3.1.1
  - @objectstack/runtime@3.1.1

## 3.1.0

### Patch Changes

- Updated dependencies [0088830]
  - @objectstack/spec@3.1.0
  - @objectstack/core@3.1.0
  - @objectstack/objectql@3.1.0
  - @objectstack/driver-memory@3.1.0
  - @objectstack/plugin-auth@3.1.0
  - @objectstack/plugin-hono-server@3.1.0
  - @objectstack/plugin-security@3.1.0
  - @objectstack/rest@3.1.0
  - @objectstack/runtime@3.1.0

## 3.0.11

### Patch Changes

- Updated dependencies [92d9d99]
  - @objectstack/spec@3.0.11
  - @objectstack/core@3.0.11
  - @objectstack/objectql@3.0.11
  - @objectstack/driver-memory@3.0.11
  - @objectstack/plugin-auth@3.0.11
  - @objectstack/plugin-hono-server@3.0.11
  - @objectstack/plugin-security@3.0.11
  - @objectstack/rest@3.0.11
  - @objectstack/runtime@3.0.11

## 3.0.10

### Patch Changes

- Updated dependencies [d1e5d31]
  - @objectstack/spec@3.0.10
  - @objectstack/core@3.0.10
  - @objectstack/objectql@3.0.10
  - @objectstack/driver-memory@3.0.10
  - @objectstack/plugin-auth@3.0.10
  - @objectstack/plugin-hono-server@3.0.10
  - @objectstack/plugin-security@3.0.10
  - @objectstack/rest@3.0.10
  - @objectstack/runtime@3.0.10

## 3.0.9

### Patch Changes

- Updated dependencies [15e0df6]
  - @objectstack/spec@3.0.9
  - @objectstack/core@3.0.9
  - @objectstack/objectql@3.0.9
  - @objectstack/driver-memory@3.0.9
  - @objectstack/plugin-auth@3.0.9
  - @objectstack/plugin-hono-server@3.0.9
  - @objectstack/plugin-security@3.0.9
  - @objectstack/rest@3.0.9
  - @objectstack/runtime@3.0.9

## 3.0.8

### Patch Changes

- Updated dependencies [5a968a2]
  - @objectstack/spec@3.0.8
  - @objectstack/core@3.0.8
  - @objectstack/objectql@3.0.8
  - @objectstack/driver-memory@3.0.8
  - @objectstack/plugin-auth@3.0.8
  - @objectstack/plugin-hono-server@3.0.8
  - @objectstack/plugin-security@3.0.8
  - @objectstack/rest@3.0.8
  - @objectstack/runtime@3.0.8

## 3.0.7

### Patch Changes

- Updated dependencies [0119bd7]
- Updated dependencies [5426bdf]
  - @objectstack/spec@3.0.7
  - @objectstack/core@3.0.7
  - @objectstack/objectql@3.0.7
  - @objectstack/driver-memory@3.0.7
  - @objectstack/plugin-auth@3.0.7
  - @objectstack/plugin-hono-server@3.0.7
  - @objectstack/plugin-security@3.0.7
  - @objectstack/rest@3.0.7
  - @objectstack/runtime@3.0.7

## 3.0.6

### Patch Changes

- Updated dependencies [5df254c]
  - @objectstack/spec@3.0.6
  - @objectstack/core@3.0.6
  - @objectstack/objectql@3.0.6
  - @objectstack/driver-memory@3.0.6
  - @objectstack/plugin-auth@3.0.6
  - @objectstack/plugin-hono-server@3.0.6
  - @objectstack/plugin-security@3.0.6
  - @objectstack/rest@3.0.6
  - @objectstack/runtime@3.0.6

## 3.0.5

### Patch Changes

- Updated dependencies [23a4a68]
  - @objectstack/spec@3.0.5
  - @objectstack/core@3.0.5
  - @objectstack/objectql@3.0.5
  - @objectstack/driver-memory@3.0.5
  - @objectstack/plugin-auth@3.0.5
  - @objectstack/plugin-hono-server@3.0.5
  - @objectstack/plugin-security@3.0.5
  - @objectstack/rest@3.0.5
  - @objectstack/runtime@3.0.5

## 3.0.4

### Patch Changes

- Updated dependencies [d738987]
- Updated dependencies [437b0b8]
  - @objectstack/spec@3.0.4
  - @objectstack/objectql@3.0.4
  - @objectstack/core@3.0.4
  - @objectstack/driver-memory@3.0.4
  - @objectstack/plugin-auth@3.0.4
  - @objectstack/plugin-hono-server@3.0.4
  - @objectstack/plugin-security@3.0.4
  - @objectstack/rest@3.0.4
  - @objectstack/runtime@3.0.4

## 3.0.3

### Patch Changes

- c7267f6: Patch release for maintenance updates and improvements.
- Updated dependencies [c7267f6]
  - @objectstack/spec@3.0.3
  - @objectstack/core@3.0.3
  - @objectstack/objectql@3.0.3
  - @objectstack/runtime@3.0.3
  - @objectstack/rest@3.0.3
  - @objectstack/driver-memory@3.0.3
  - @objectstack/plugin-auth@3.0.3
  - @objectstack/plugin-hono-server@3.0.3
  - @objectstack/plugin-security@3.0.3

## 3.0.2

### Patch Changes

- Updated dependencies [28985f5]
  - @objectstack/spec@3.0.2
  - @objectstack/core@3.0.2
  - @objectstack/objectql@3.0.2
  - @objectstack/driver-memory@3.0.2
  - @objectstack/plugin-auth@3.0.2
  - @objectstack/plugin-hono-server@3.0.2
  - @objectstack/plugin-security@3.0.2
  - @objectstack/rest@3.0.2
  - @objectstack/runtime@3.0.2

## 3.0.1

### Patch Changes

- Updated dependencies [389725a]
  - @objectstack/spec@3.0.1
  - @objectstack/core@3.0.1
  - @objectstack/objectql@3.0.1
  - @objectstack/driver-memory@3.0.1
  - @objectstack/plugin-auth@3.0.1
  - @objectstack/plugin-hono-server@3.0.1
  - @objectstack/plugin-security@3.0.1
  - @objectstack/rest@3.0.1
  - @objectstack/runtime@3.0.1

## 3.0.0

### Major Changes

- Release v3.0.0 — unified version bump for all ObjectStack packages.

### Patch Changes

- Updated dependencies
  - @objectstack/spec@3.0.0
  - @objectstack/core@3.0.0
  - @objectstack/objectql@3.0.0
  - @objectstack/runtime@3.0.0
  - @objectstack/rest@3.0.0
  - @objectstack/driver-memory@3.0.0
  - @objectstack/plugin-auth@3.0.0
  - @objectstack/plugin-hono-server@3.0.0
  - @objectstack/plugin-security@3.0.0

## 2.0.7

### Patch Changes

- Updated dependencies
  - @objectstack/spec@2.0.7
  - @objectstack/core@2.0.7
  - @objectstack/objectql@2.0.7
  - @objectstack/driver-memory@2.0.7
  - @objectstack/plugin-auth@2.0.7
  - @objectstack/plugin-hono-server@2.0.7
  - @objectstack/plugin-security@2.0.7
  - @objectstack/rest@2.0.7
  - @objectstack/runtime@2.0.7
