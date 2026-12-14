// Assemble the web extension, optionally adding a macOS host for Safari.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { clipperFiles, clipperZip } from './package.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(here, 'dist')
const files = await clipperFiles()
const { version } = JSON.parse(files['manifest.json'])
fs.rmSync(out, { recursive: true, force: true })
for (const [name, data] of Object.entries(files)) {
  const file = path.join(out, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}
if (process.argv.includes('--zip')) {
  const zip = path.join(here, `miraleaf-clipper-${version}.zip`)
  fs.writeFileSync(zip, clipperZip(files))
  console.log(zip)
}
console.log(out)

// The Xcode project uses only the allowlisted dist files above. Signing is local
// and opt-in. No provisioning changes or uploads are made by the build.
const safari = process.argv.indexOf('--safari')
if (safari >= 0) {
  const target = path.resolve(process.argv[safari + 1] ?? path.join(here, 'safari'))
  const mac = path.join(here, 'macos')
  const team = process.env.MIRALEAF_SAFARI_TEAM?.trim() || ''
  if (team && !/^[A-Z0-9]{10}$/.test(team)) throw new Error('Expected a ten-character Apple development team ID')
  const build = path.join(target, team ? 'build' : 'local-build')
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })
  const read = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
  fs.mkdirSync(target, { recursive: true })
  run('xcodebuild', ['-quiet', '-project', path.join(mac, 'MiraleafClipper.xcodeproj'), '-scheme', 'Miraleaf Clipper',
    '-configuration', 'Release', '-destination', 'generic/platform=macOS', '-derivedDataPath', build,
    'MARKETING_VERSION=' + version, 'CODE_SIGN_STYLE=Manual', 'DEVELOPMENT_TEAM=' + team,
    'CODE_SIGN_IDENTITY=' + (team ? 'Apple Development' : '-'), 'build'])

  const app = path.join(build, 'Build/Products/Release/Miraleaf Clipper.app')
  const extension = path.join(app, 'Contents/PlugIns/Miraleaf Clipper Extension.appex')
  run('codesign', ['--verify', '--deep', '--strict', app])
  for (const bundle of [app, extension]) {
    const info = key => read('plutil', ['-extract', key, 'raw', path.join(bundle, 'Contents/Info.plist')])
    if (info('CFBundleShortVersionString') !== version) throw new Error('Version mismatch in ' + bundle)
    if (team) run('codesign', ['--verify', '-R=certificate leaf[subject.OU] = "' + team + '"', bundle])
    if (bundle === app) fs.accessSync(path.join(app, 'Contents/Resources', info('CFBundleIconFile')))
    else if (info('NSExtension.NSExtensionPointIdentifier') !== 'com.apple.Safari.web-extension') throw new Error('Invalid Safari extension point')
  }
  run('diff', ['-qr', out, path.join(extension, 'Contents/Resources')])

  // WKWebExtension became public on macOS 15.4 with the 15.4 SDK.
  const [major, minor] = read('sw_vers', ['-productVersion']).split('.').map(Number)
  const sdk = parseFloat(read('xcrun', ['--sdk', 'macosx', '--show-sdk-version']))
  if ((major > 15 || (major === 15 && minor >= 4)) && sdk >= 15.4) {
    const validator = path.join(build, 'CheckExtension')
    run('xcrun', ['clang', '-fobjc-arc', '-fmodules', '-fmodules-cache-path=' + path.join(build, 'Checks'),
      '-framework', 'WebKit', '-framework', 'Foundation', path.join(mac, 'CheckExtension.m'), '-o', validator])
    run(validator, [extension, version])
  }
  const archive = path.join(target, `Miraleaf-Clipper-Safari-${version}-${team ? 'development' : 'local'}.zip`)
  run('ditto', ['-c', '-k', '--keepParent', app, archive])
  console.log(app)
  console.log(archive)
}
