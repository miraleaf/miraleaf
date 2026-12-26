// macOS + Xcode + Electron. Run npm run build before the test. Only synthetic material enters the temporary server.
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { boot, client, waitFor, textPdf } from './helpers.mjs'

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'miraleaf-relay-'))
let app,local
try {
  const exe=path.join(dir,'RelayCheck')
  const tools=execFileSync('xcode-select',['-p'],{encoding:'utf8'}).trim()
  const macros=path.join(tools,'Toolchains/XcodeDefault.xctoolchain/usr/lib/swift/host/plugins/libObservationMacros.dylib')
  execFileSync('xcrun',['swiftc',...(fs.existsSync(macros)?['-load-plugin-library',macros]:[]),'-swift-version','5','-module-cache-path',path.join(dir,'modules'),
    ...['API','Models','JSON','Capture','CaptureSync'].map(name=>'ios/Miraleaf/Core/'+name+'.swift'),'ios/checks/RelayCheck.swift','-o',exe],{stdio:'inherit'})
  local=await boot()
  const author=client(local.base)
  const email='flight-relay@example.test',password=randomUUID()
  await author.register(email,'Relay',password)
  const executablePath=createRequire(new URL('../desktop/package.json',import.meta.url))('electron')
  const profile=path.join(dir,'desktop')
  fs.mkdirSync(profile)
  app=await electron.launch({executablePath,args:[path.resolve('desktop/main.mjs')],
    env:{...process.env,MIRALEAF_SERVER:local.base,MIRALEAF_DESKTOP_DATA:profile},timeout:50000})
  const page=await app.firstWindow({timeout:35000})
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.locator('form button.primary').click()
  await page.locator('.dashboard').waitFor()
  const peer=await waitFor(async()=>(await author.get('/api/captures/desktops')).data[0],20000,350)
  console.log('Registered desktop processors',peer.kinds)
  assert.ok(peer.kinds.includes('pdf'))
  const pdf=textPdf([['Paper airplane','Wind experiment'],['Paper glider','Second flight']])
  fs.writeFileSync(path.join(dir,'paper.pdf'),pdf)
  const voice=peer.kinds.includes('audio')
  if (voice) {
    execFileSync('say',['-v','Samantha','-r','145','-o',path.join(dir,'speech.aiff'),'We decided to fly a paper airplane. Please record the wind. What makes the airplane fly?'])
    execFileSync('ffmpeg',['-nostdin','-v','error','-i',path.join(dir,'speech.aiff'),'-ac','1','-ar','24000','-c:a','aac',path.join(dir,'audio.m4a')])
    execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','anullsrc=r=24000:cl=mono','-t','4','-c:a','aac',path.join(dir,'quiet.m4a')])
  }
  const swift=spawn(exe,[local.base,dir],{env:{...process.env,HOME:dir,CFFIXED_USER_HOME:dir,TEST_FLIGHT_PASS:password,TEST_VOICE:voice?'yes':'no'},stdio:'inherit',timeout:120000})
  const exit=await new Promise(resolve=>swift.once('close',(code,signal)=>resolve(signal||code)))
  assert.equal(exit,0)
  assert.equal(local.sql.get('SELECT count(*) n FROM capture_jobs').n,0)
  assert.equal(local.sql.get('SELECT count(*) n FROM capture_parts').n,0)
  console.log('Relay emptied after mobile acknowledgement')
} finally {
  await app?.close()
  await local?.stop()
  fs.rmSync(dir,{recursive:true,force:true})
}
