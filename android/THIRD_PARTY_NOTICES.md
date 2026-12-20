# Third-party components

`uu_unlock.js` bundles the JavaScript runtime portions of these npm packages:

- **frida-java-bridge 7.1.0** — LGPL-2.0 WITH WxWindows-exception-3.1; upstream: https://github.com/frida-packages/frida-java-bridge
- **buffer 5.7.1** — MIT; upstream: https://github.com/feross/buffer (dependency of the Java bridge bundle)
- **base64-js 1.5.1** — MIT; upstream: https://github.com/beatgammit/base64-js (dependency of buffer)
- **ieee754 1.2.1** — BSD-3-Clause; upstream: https://github.com/feross/ieee754 (dependency of buffer)
- **esbuild 0.28.2** output runtime helpers (if any) — MIT; upstream: https://github.com/evanw/esbuild

The Python launcher imports **frida 17.32.1** as a separately installed dependency; it is not included in this package. Frida's own license and notices apply to that dependency and to frida-server.

The modified experimental APK bundles the official UU Remote 4.52.0 application with Frida Gadget 17.32.1 (Android ARM64). UU Remote and its binaries remain the property of their respective owners; Frida's license and notices apply to the bundled Gadget. The modified APK is for local testing and is not distributed in the source repository.
