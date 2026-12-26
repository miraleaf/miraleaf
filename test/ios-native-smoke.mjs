// node test/ios-native-smoke.mjs (macOS, Xcode). Runs outside the simulator.
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { unzipSync } from 'fflate'
import { boot } from './helpers.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-swift-'))
let server
try {
  const exe = path.join(dir, 'NativeSmoke')
  execFileSync(process.execPath, ['ios/build-core.mjs', dir, '--legacy-capture'])
  const tools = execFileSync('xcode-select', ['-p'], { encoding: 'utf8' }).trim()
  const macros = path.join(tools, 'Toolchains/XcodeDefault.xctoolchain/usr/lib/swift/host/plugins/libObservationMacros.dylib')
  execFileSync('xcrun', ['swiftc', ...(fs.existsSync(macros) ? ['-load-plugin-library', macros] : []), '-swift-version', '5', '-module-cache-path', path.join(dir, 'modules'),
    ...['Models', 'API', 'TexCore', 'Collab', 'Capture', 'CaptureSync', 'JSON', 'Research', 'Events', 'LibraryPDFs', 'ProjectOperations'].map(name => `ios/Miraleaf/Core/${name}.swift`),
    'ios/checks/NativeSmoke.swift', '-o', exe], { stdio: 'inherit' })
  server = await boot()
  let link
  server.server.on('upgrade', (req, socket) => {
    if (req.url.startsWith('/collab/')) link = { socket, id: req.url.split('/')[2] }
  })
  const child = spawn(exe, [server.base, dir], {
    env: { ...process.env, HOME: dir, CFFIXED_USER_HOME: dir },
    stdio: ['ignore', 'pipe', 'inherit'], timeout: 90000,
  })
  const finished = new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal })))
  for await (const line of createInterface({ input: child.stdout })) {
    if (line === 'disconnect') {
      link.socket.destroy()
      server.docs.replace(link.id, server.docs.text(link.id) + '% remote\n')
    } else console.log(line)
  }
  const { code, signal } = await finished
  if (code !== 0) throw new Error(`Swift smoke failed (${signal ?? code})`)
  const word = unzipSync(fs.readFileSync(path.join(dir, 'Paper.docx')))
  assert.match(Buffer.from(word['word/document.xml']).toString(), /Folded wings fly/)
  // 直接让桌面桥读取 Swift 导出的目录，覆盖命名、清单、分段时间点和回传文件。
  const mcp = new Client({name:'swift-inbox-test', version:'1'})
  await mcp.connect(new StdioClientTransport({command:process.execPath, args:[path.resolve('sdk/miraleaf.mjs'),'mcp','--captures-only','--dir',dir]}))
  try {
    const call = async (name,args={}) => {
      const result = await mcp.callTool({name,arguments:args})
      assert.ok(!result.isError,result.content[0].text)
      return JSON.parse(result.content[0].text)
    }
    const captures = await call('capture_list')
    assert.equal(captures.length,2)
    for (const {id,kind,suffix,parts} of captures) {
      assert.equal(parts,0)
      const {text} = await call('capture_read',{id,format:'draft'})
      assert.ok(text.includes(kind==='audio' ? '[1:01:50] 小林负责记录。' : '\\frac{1}{2}'))
      await call('capture_result',{id,content:text})
      assert.equal(fs.readFileSync(path.join(dir,id,'result.'+suffix),'utf8'),text)
    }
    console.log('Swift → stdio MCP → TeX and Markdown files passed')
  } finally { await mcp.close() }
} finally {
  await server?.stop()
  fs.rmSync(dir, { recursive: true, force: true })
}
