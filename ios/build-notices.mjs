#!/usr/bin/env node
// The licences of what the iOS app carries from others, as one text file inside the app:
//   node ios/build-notices.mjs        → ios/Miraleaf/Resources/Licenses.txt
// Run it after a font, the icons or one of the packages below changes (CI checks it: --check).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const modules = path.join(here, '../node_modules')
const licence = name => fs.readFileSync(path.join(modules, name, 'LICENSE'), 'utf8').trim()
const version = name => JSON.parse(fs.readFileSync(path.join(modules, name, 'package.json'), 'utf8')).version

const MIT = holder => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

// What it is, where it is in the app, and its licence as its package ships it.
const parts = [
  ['Marked', 'Markdown parser in Resources/core.js (marked ' + version('marked') + ').', licence('marked')],
  ['Instrument Sans', 'Resources/Fonts/InstrumentSans-*.ttf: static cuts of the variable font, converted to TrueType.', licence('@fontsource-variable/instrument-sans')],
  ['Instrument Serif', 'Resources/Fonts/InstrumentSerif-*.ttf, converted to TrueType.', licence('@fontsource/instrument-serif')],
  ['KaTeX fonts', `Resources/Fonts/KaTeX_Main-*.ttf and KaTeX_Typewriter-Regular.ttf, from KaTeX ${version('katex')}. The fonts are under the SIL Open Font License 1.1, whose text stands under Instrument Sans above; KaTeX itself is under:`, licence('katex')],
  ['Lucide icons', `Assets.xcassets/Icons, drawn from lucide-react ${version('lucide-react')}.`, licence('lucide-react')],
  ['Yjs', `Part of Resources/core.js (yjs ${version('yjs')}).`, licence('yjs')],
  ['y-protocols', `Part of Resources/core.js (y-protocols ${version('y-protocols')}).`, licence('y-protocols')],
  ['lib0', `Part of Resources/core.js (lib0 ${version('lib0')}).`, licence('lib0')],
  ['SwiftMath', 'The Swift package that draws formulas (https://github.com/mgriebling/SwiftMath), after iosMath. Its math fonts keep their own licences inside its bundle (mathFonts.bundle: OFL.txt, GUST-FONT-LICENSE.txt).', `${MIT('2023 Computer Inspirations')}\n\n${MIT('2013 MathChat').replace('MIT License', 'The MIT License (MIT), for the parts from iosMath')}`],
]

const text = [
  'Miraleaf for iOS is distributed under the GNU AGPL v3.0 only. It carries the work of others listed here, each under its own licence.',
  'Written by `node ios/build-notices.mjs`; do not edit by hand.',
  ...parts.map(([name, where, body]) => `${'='.repeat(72)}\n${name}\n${where}\n${'='.repeat(72)}\n\n${body}`),
].join('\n\n') + '\n'

export { text }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = path.join(here, 'Miraleaf/Resources/Licenses.txt')
  if (process.argv.includes('--check')) {
    if ((fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '') !== text) { console.error('ios/Miraleaf/Resources/Licenses.txt is out of date: run node ios/build-notices.mjs'); process.exit(1) }
    console.log('ios/Miraleaf/Resources/Licenses.txt is up to date')
  } else {
    fs.writeFileSync(file, text)
    console.log(`ios/Miraleaf/Resources/Licenses.txt: ${parts.length} parts`)
  }
}
