import { build, defineConfig, normalizePath } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import { clipperFiles, clipperZip } from './extension/package.mjs'
import { officialSubscriptionsPath, subscriptionDirectoryPath } from './shared/public-pages.js'

// 部分 XeTeX 中文字体没有内嵌 ToUnicode，PDF.js 必须能按需读取对应字形映射。
const cmaps = {
  name: 'pdf-cmaps',
  generateBundle() {
    for (const name of fs.readdirSync(cmapDir)) {
      if (name.endsWith('.bcmap') || name.startsWith('LICENSE')) {
        this.emitFile({type:'asset',fileName:'pdf-cmaps/'+name,source:fs.readFileSync(new URL(name,cmapDir))})
      }
    }
  },
  configureServer(server) {
    server.middlewares.use('/pdf-cmaps', (req,res,next) => {
      if (!/^\/[\w-]+\.bcmap$/.test(req.url)) return next()
      const file = new URL(req.url.slice(1),cmapDir)
      if (!fs.existsSync(file)) return next()
      res.setHeader('Content-Type','application/octet-stream')
      fs.createReadStream(file).pipe(res)
    })
  },
}
const cmapDir = new URL('./node_modules/pdfjs-dist/cmaps/',import.meta.url)

const clipper = {
  name: 'library-clipper',
  async generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'miraleaf-clipper.zip', source: clipperZip(await clipperFiles()) })
  },
  configureServer(server) {
    server.middlewares.use('/miraleaf-clipper.zip', async (_req, res, next) => {
      try {
        const zip = clipperZip(await clipperFiles())
        res.setHeader('Content-Type', 'application/zip')
        res.end(zip)
      } catch (error) { next(error) }
    })
  },
}

const backend = process.env.MIRALEAF_BACKEND || 'http://localhost:3000'

// The licences of the packages the bundle is made of (bin/third-party-notices.mjs), served at /third-party-notices.txt.
const notices = {
  name: 'third-party-notices',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'third-party-notices.txt', source: fs.readFileSync(new URL('./docs/THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8') })
  },
}

// 两种首屏字体直接随样式表交付，避免慢网下系统字体先排版、品牌字体再换行。
const brandFaces = [
  ['Instrument Serif', '400', '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2'],
  ['Instrument Sans', '400 700', '@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2'],
]
function inlineBrandFont(file) {
  // 其余资源交给 Vite 默认的内联阈值处理。
  if (brandFaces.some(([, , source]) => normalizePath(file).endsWith(source))) return true
}
const siteFonts = {
  name: 'site-fonts',
  apply: 'build',
  enforce: 'pre',
  transform(css, id) {
    if (!/\/(@fontsource\/instrument-serif|@fontsource-variable\/instrument-sans)\/index\.css$/.test(normalizePath(id))) return
    // 只等样式表内的字形解码，扩展字符仍按字体包默认方式加载。
    return css.replace(/@font-face\s*\{[^}]+\}/g, face =>
      face.includes('-latin-ext-') ? face : face.replace('font-display: swap', 'font-display: block'))
  },
  generateBundle() {
    const faces = brandFaces.map(([family, weight, source]) => {
      const data = fs.readFileSync(new URL('./node_modules/' + source, import.meta.url)).toString('base64')
      return `@font-face{font-family:"${family}";font-weight:${weight};font-display:block;src:url("data:font/woff2;base64,${data}") format("woff2")}`
    })
    this.emitFile({ type: 'asset', fileName: 'site-fonts.css', source: faces.join('\n') })
  },
}

const resolve = { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } }

// 首屏与交互页面共用组件。服务端入口放在静态文件服务不公开的点目录中。
const publicRenderer = {
  name: 'public-renderer',
  apply: 'build',
  async closeBundle() {
    await build({
      configFile: false, root: 'web', resolve, plugins: [react()],
      build: {
        ssr: 'src/first-paint.jsx', outDir: '../dist/.server', emptyOutDir: true, copyPublicDir: false,
        rolldownOptions: { output: { entryFileNames: 'first-paint.mjs' } },
      },
    })
    // 私有界面分块与首屏渲染器一起存放，静态文件服务不能直接返回这些文件。
    const assets = new URL('./dist/assets/', import.meta.url)
    for (const file of fs.readdirSync(assets)) {
      if (/\.private-[\w-]+\.(?:js|css)$/.test(file)) {
        fs.renameSync(new URL(file, assets), new URL('../.server/' + file, assets))
      }
    }
  },
}

export default defineConfig({
  root: 'web',
  plugins: [react(), notices, clipper, cmaps, siteFonts, publicRenderer],
  resolve,
  build: { outDir: '../dist', assetsInlineLimit: inlineBrandFont, emptyOutDir: true, chunkSizeWarningLimit: 4000, sourcemap: false },
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      [`^${officialSubscriptionsPath}(?:[/?]|$)`]: backend,
      [`^${subscriptionDirectoryPath}(?:[/?]|$)`]: backend,
      '/collab': { target: backend.replace(/^http/, 'ws'), ws: true },
      '/events': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
})
