# Vendored AAC-LC encoder (WebAssembly)

`vo-aac.mjs` is a self-contained (wasm embedded via emscripten `SINGLE_FILE`)
build of the **VisualOn AAC encoder** (`vo-aacenc`), used server-side to encode
TTS PCM → AAC-LC for fragmented-MP4 audio that streams on iOS (ManagedMediaSource)
and Android (MSE) alike. Pure WASM — **no native binary**, no ffmpeg.

## Why this encoder

iOS Safari's MSE/MMS only streams **AAC** (not MP3/Opus/FLAC), so AAC is required
for low-latency iOS playback. `vo-aacenc` is **Apache-2.0** licensed (ship-safe,
unlike Fraunhofer FDK-AAC), small, and AAC-LC only — exactly what we need for
24 kHz mono speech.

> Note: the AAC *format* itself was historically patent-encumbered; the core
> AAC-LC patents have largely expired. The Apache-2.0 license covers this code.

## Provenance / reproducible build

- Source: https://github.com/mstorsjo/vo-aacenc @ `a277487e051e92e99a532294eed3c673f4d879f2`
- Wrapper: `vo-aac-wrapper.c` (in this dir) — handle-based API (`vo_aac_open` →
  opaque handle, `vo_aac_encode`, `vo_aac_close`); handles are independent so
  concurrent encoders in one serverless instance don't clobber each other.
- Toolchain: emscripten (emsdk `latest`).
- Build command:

  ```sh
  emcc -O3 -D__unused= \
    -I<src>/aacenc/inc -I<src>/aacenc/basic_op -I<src>/common/include \
    <src>/common/cmnMemory.c <src>/aacenc/basic_op/basicop2.c \
    <src>/aacenc/basic_op/oper_32b.c <src>/aacenc/src/*.c vo-aac-wrapper.c \
    -s MODULARIZE=1 -s EXPORT_ES6=1 -s SINGLE_FILE=1 -s ALLOW_MEMORY_GROWTH=1 \
    -s ENVIRONMENT=web \
    -s EXPORTED_FUNCTIONS='["_vo_aac_open","_vo_aac_encode","_vo_aac_close","_malloc","_free"]' \
    -s EXPORTED_RUNTIME_METHODS='["cwrap","HEAPU8","HEAP16"]' \
    -o vo-aac.mjs
  ```

  `ENVIRONMENT=web` is deliberate: the default node glue calls
  `createRequire(import.meta.url)`, which Next.js/webpack stubs out in the
  serverless bundle (`createRequire is not a function` at runtime). The web glue
  has no node `require`; with `SINGLE_FILE` the wasm is embedded (base64), so
  there's nothing to file-load and it runs fine under the Node serverless
  runtime too.

## License

vo-aacenc © 2003–2010 VisualOn, Inc. — Apache License 2.0. See the upstream
`NOTICE`/`COPYING`. This wrapper is part of this repository.
