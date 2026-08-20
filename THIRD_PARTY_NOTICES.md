# Third-party notices

## mp4box.js

- Package: `mp4box@0.5.4`
- Upstream: <https://github.com/gpac/mp4box.js>
- Browser artifact: `extension/vendor/mp4box.all.js`
- npm artifact: `node_modules/mp4box/dist/mp4box.all.js`
- SHA-256: `42de3103f2356438054c4760018ba433584f1fbf6cb8a7db39c6569cc8a3294a`
- npm lock integrity: `sha512-GcCH0fySxBurJtvr0dfhz0IxHZjc1RP+F+I8xw+LIwkU1a+7HJx8NCDiww1I5u4Hz6g4eR1JlGADEGJ9r4lSfA==`
- License: BSD-3-Clause; the complete notice is in
  [`extension/vendor/mp4box.LICENSE.txt`](extension/vendor/mp4box.LICENSE.txt).

The browser artifact is an exact copy of the package's `dist/mp4box.all.js`.
Automated manifest/provenance tests protect its required path and checksum.

## Test-only dependencies

`linkedom@0.18.13` supplies an offline DOM implementation for content-script
fixtures. It is a development dependency and is not included in the unpacked
extension. Its transitive dependency versions and license metadata are locked in
`package-lock.json`.

