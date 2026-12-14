// Assemble only the public files. Never publish the Xcode build tree, development
// signatures, keychain material, personal settings or any unrelated server code.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { clipperFiles, clipperZip } from '../extension/package.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const stage = path.resolve(process.argv[2])
const dist = path.join(stage, 'clipper')
const read = name => fs.readFileSync(path.join(root, name))
const files = await clipperFiles()
const { version } = JSON.parse(files['manifest.json'])
const web = Buffer.from(clipperZip(files))
if (!web.equals(read(`extension/miraleaf-clipper-${version}.zip`))) throw Error('Rebuild and test the web ZIP first')
const source = { LICENSE: files.LICENSE }
for (const name of Object.keys(files)) {
  if (name !== 'LICENSE') source['extension/' + name] = read('extension/' + name)
}
for (const name of ['extension/clip.js', 'extension/package.mjs', 'extension/build.mjs', 'shared/capture.js', 'shared/surnames.js']) source[name] = read(name)
const versions = JSON.parse(read('package-lock.json')).packages
source['package.json'] = Buffer.from(JSON.stringify({
  name: 'miraleaf-clipper', version, private: true, type: 'module', license: 'AGPL-3.0-only',
  scripts: { build: 'node extension/build.mjs --zip' },
  devDependencies: Object.fromEntries(['vite', 'fflate'].map(p => [p, versions['node_modules/' + p].version])),
}, null, 2))
source['README.md'] = Buffer.from('# Miraleaf Clipper\n\nUse Node 24. Run `npm install`, then `npm run build`. Load `extension/dist` unpacked.\n')
const artifacts = { 'miraleaf-clipper.zip': web }
const mac = process.argv[3]
if (mac) {
  const team = process.env.MIRALEAF_SAFARI_TEAM ?? ''
  if (!/^[A-Z0-9]{10}$/.test(team)) throw Error('Missing Apple team ID')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-clipper-'))
  try {
    const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' })
    run('ditto', '-x', '-k', path.resolve(mac), tmp)
    const app = path.join(tmp, 'Miraleaf Clipper.app')
    const ext = path.join(app, 'Contents/PlugIns/Miraleaf Clipper Extension.appex')
    if (fs.readdirSync(tmp).length !== 1) throw Error('Unexpected archive contents')
    for (const bundle of [app, ext]) {
      const id = 'com.lunemira.miraleaf.clipper' + (bundle === ext ? '.Extension' : '')
      run('codesign', '--verify', '--strict', '--deep', '-R=anchor apple generic and identifier "' + id + '" and certificate leaf[subject.OU] = "' + team + '" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists', bundle)
      if (run('plutil', '-extract', 'CFBundleShortVersionString', 'raw', path.join(bundle, 'Contents/Info.plist')).trim() !== version) {
        throw Error('Safari version does not match the web release')
      }
    }
    run('xcrun', 'stapler', 'validate', app)
    run('spctl', '--assess', '--type', 'execute', app)
    const expected = path.join(tmp, 'expected')
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(expected, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, bytes)
    }
    run('diff', '-qr', expected, path.join(ext, 'Contents/Resources'))
    for (const file of ['App-Info.plist', 'Clipper.entitlements', 'CheckExtension.m', 'ClipperApp.swift','Extension-Info.plist', 'SafariWebExtensionHandler.swift', 'MiraleafClipper.xcodeproj/project.pbxproj']) {
      const name = 'extension/macos/' + file
      source[name] = read(name)
    }
    source['desktop/resources/icon.icns'] = read('desktop/resources/icon.icns')
    source['README.md'] = Buffer.concat([source['README.md'], Buffer.from('\nOn macOS with Xcode, use `node extension/build.mjs --safari extension/safari` for a local build.\n')])
    artifacts['Miraleaf-Clipper-Safari.zip'] = fs.readFileSync(mac)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
artifacts['source.zip'] = clipperZip(source)
artifacts['release.json'] = Buffer.from(JSON.stringify({
  version, bytes: web.length, notarizedMac: !!mac, macBytes: artifacts['Miraleaf-Clipper-Safari.zip']?.length,
}) + '\n')
fs.mkdirSync(dist)
const sums = []
for (const [name, content] of Object.entries(artifacts)) {
  fs.writeFileSync(path.join(dist, name), content)
  sums.push(createHash('sha256').update(content).digest('hex') + '  ' + name)
}
fs.writeFileSync(path.join(dist, 'SHA256SUMS'), sums.join('\n') + '\n')
fs.copyFileSync(path.join(root, 'deploy/download/index.html'), path.join(stage, 'index.html'))
console.log(sums.join('\n'))
