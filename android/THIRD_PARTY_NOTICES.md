# Third-party components

`uu_unlock.js` and `uu_agent_standalone.js` bundle the JavaScript runtime portions of these npm packages:

- **frida-java-bridge 7.1.0** — LGPL-2.0 WITH WxWindows-exception-3.1; upstream: https://github.com/frida-packages/frida-java-bridge
- **buffer 5.7.1** — MIT; upstream: https://github.com/feross/buffer (dependency of the Java bridge bundle)
- **base64-js 1.5.1** — MIT; upstream: https://github.com/beatgammit/base64-js (dependency of buffer)
- **ieee754 1.2.1** — BSD-3-Clause; upstream: https://github.com/feross/ieee754 (dependency of buffer)
- **esbuild 0.28.2** output runtime helpers (if any) — MIT; upstream: https://github.com/evanw/esbuild

The Python launcher imports **frida 17.32.1** as a separately installed dependency; it is not included in this package. Frida's own license and notices apply to that dependency.

The standalone bundle is embedded in the maintainer's own local test APK as `lib/arm64-v8a/libuuagent.so` and loaded by Frida Gadget in `script` interaction mode. The modified experimental APKs bundle the official UU Remote 4.52.0 application with Frida Gadget 17.32.1 (Android ARM64). UU Remote and its binaries remain the property of their respective owners; Frida's license and notices apply to the bundled Gadget. The modified APKs are for local testing and are not distributed in the source repository.
