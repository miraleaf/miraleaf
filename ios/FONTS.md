# Fonts bundled with the iOS app

`Miraleaf/Resources/Fonts/` holds the fonts the web and desktop client uses, so the app looks like it:

- **Instrument Sans** (interface) and **Instrument Serif** (titles): SIL Open Font License 1.1, © The Instrument Sans / Instrument Serif Project Authors. Static cuts (400, 500, 600, 700) of the variable font in `@fontsource-variable/instrument-sans`, and the two faces of `@fontsource/instrument-serif`, converted from WOFF2 to TrueType with fontTools.
- **KaTeX_Main** and **KaTeX_Typewriter** (the paper's own text, as on the Visual page): from `katex/dist/fonts`, SIL Open Font License 1.1 (KaTeX itself is MIT).

The icons in `Miraleaf/Assets.xcassets/Icons` are [lucide](https://lucide.dev)'s (ISC licence), written by `node ios/build-icons.mjs` from `lucide-react`.

The licence texts of these, of the packages bundled into `core.js` (Yjs, y-protocols, lib0) and of SwiftMath travel inside the app as `Miraleaf/Resources/Licenses.txt`, written by `node ios/build-notices.mjs` (run it again after any of them changes; CI checks it).
