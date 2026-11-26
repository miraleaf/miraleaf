// Assemble the clipper into extension/dist (load it unpacked from there, or convert it for Safari).
// `--zip` also writes extension/miraleaf-clipper-<version>.zip for the Chrome Web Store.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { zipSync } from 'fflate'

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(here, 'dist')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out)
const skip = new Set(['dist', 'build.mjs', 'README.md', 'node_modules'])
for (const entry of fs.readdirSync(here)) {
  if (skip.has(entry) || entry.startsWith('.') || entry.endsWith('.zip')) continue
  fs.cpSync(path.join(here, entry), path.join(out, entry), { recursive: true })
}
// One page-to-item parser for the clipper, the web app and the server.
// (and what it imports: family names for citation keys).
for (const shared of ['capture.js', 'surnames.js']) fs.copyFileSync(path.join(here, '..', 'shared', shared), path.join(out, shared))
// The licence travels with the extension.
fs.copyFileSync(path.join(here, '..', 'LICENSE'), path.join(out, 'LICENSE'))

if (process.argv.includes('--zip')) {
  const files = {}
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else files[path.relative(out, full).split(path.sep).join('/')] = fs.readFileSync(full)
    }
  }
  walk(out)
  const { version } = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'))
  const zip = path.join(here, `miraleaf-clipper-${version}.zip`)
  fs.writeFileSync(zip, zipSync(files, { level: 9 }))
  console.log(zip)
}
console.log(out)

// `--safari <dir>`: the Safari app (macOS) with Apple's converter, then an unsigned build to check it compiles.
// Signing and the App Store go through Xcode with the team's Apple developer account.
const safari = process.argv.indexOf('--safari')
if (safari >= 0) {
  const target = path.resolve(process.argv[safari + 1] ?? path.join(here, 'safari'))
  const bundle = 'com.lunemira.miraleaf.clipper'
  execFileSync('xcrun', ['safari-web-extension-converter', out, '--project-location', target, '--app-name', 'Miraleaf Clipper', '--bundle-identifier', bundle,
    '--macos-only', '--copy-resources', '--no-open', '--no-prompt', '--force'], { stdio: 'inherit' })
  const project = path.join(target, 'Miraleaf Clipper', 'Miraleaf Clipper.xcodeproj')
  // The converter names the app after --app-name but the extension after --bundle-identifier; Xcode refuses the mismatch.
  for (const file of fs.readdirSync(project).filter(name => /\.(pbxproj|xcproj)$/.test(name))) {
    const full = path.join(project, file)
    fs.writeFileSync(full, fs.readFileSync(full, 'utf8').replaceAll('com.lunemira.miraleaf.Miraleaf-Clipper"', `${bundle}"`).replaceAll('com.lunemira.miraleaf.Miraleaf-Clipper;', `${bundle};`))
  }
  execFileSync('xcodebuild', ['-project', project, '-scheme', 'Miraleaf Clipper', '-configuration', 'Release', '-derivedDataPath', path.join(target, 'build'),
    'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGN_IDENTITY=', 'build'], { stdio: ['ignore', 'ignore', 'inherit'] })
  console.log(path.join(target, 'build', 'Build', 'Products', 'Release', 'Miraleaf Clipper.app'))
}
