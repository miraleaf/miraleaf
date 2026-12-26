// Stage the app for electron-builder with the repository layout preserved
// (desktop/*.mjs import ../shared/latex.js), without the server's dependencies.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.dirname(desktop)
const out = path.join(desktop, 'build', 'app')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(path.join(out, 'desktop'), { recursive: true })
for (const name of fs.readdirSync(desktop)) {
  if (/\.(mjs|cjs|html|js)$/.test(name)) fs.copyFileSync(path.join(desktop, name), path.join(out, 'desktop', name))
}
fs.cpSync(path.join(repo, 'shared'), path.join(out, 'shared'), { recursive: true })
// 采集任务调用与命令行相同的本机 MCP 服务。
fs.mkdirSync(path.join(out, 'sdk'), { recursive: true })
for (const name of ['miraleaf.mjs', 'LICENSE']) fs.copyFileSync(path.join(repo,'sdk',name),path.join(out,'sdk',name))
// The licence travels with the app.
fs.copyFileSync(path.join(repo, 'LICENSE'), path.join(out, 'LICENSE'))
const pkg = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'))
const { devDependencies, scripts, ...rest } = pkg
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({ ...rest, main: 'desktop/main.mjs' }, null, 2))
console.log(`staged ${out}`)
