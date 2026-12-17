---
'@objectstack/runtime': patch
---

perf(runtime): sandboxed hooks and actions compile the QuickJS WebAssembly once per process instead of once per run

Clause-②: no
Metadata-protocol: none

Every sandboxed run still gets its own WebAssembly instance with its own linear memory, so runs stay isolated from each other as before (ADR-0102). What changes is that the engine's `.wasm` is read and compiled once, and each run only instantiates it (ADR-0102 D3). Before, each run read and compiled the file again, and each compiled module added to V8's external-memory accounting, which started full garbage collections whose cost grows with the size of the server's heap. On a server with a few hundred MB of live heap, a save that fires hundreds of hooks spent most of its time in those collections.

Measured with the new `quickjs-runner.heap.bench.ts` (one small hook, mean per run): about 16 ms before and 3.7 ms after with no extra heap, 32 ms and 6 ms with 100 MB more live heap, 80 ms and 19 ms with 400 MB more. Each run still allocates a 16 MB linear memory, so some cost still grows with the heap.

If the compiled module cannot be prepared (the `.wasm` file cannot be found next to `quickjs-emscripten`), the runner says so once with a warning and compiles per run, as before. Nothing an author or operator configures changes.
