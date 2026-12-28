import { readFileSync } from 'node:fs'
import { releaseNotes } from './release-notes.mjs'

// 官方构建可只嵌入公钥，安装包验收后在发布机签署更新清单。
const publicKey = process.env.MIRALEAF_UPDATE_PUBLIC_KEY?.trim()
const signedFeed = publicKey || process.env.ELECTRON_BUILDER_UPDATE_SIGN_KEY || process.env.ELECTRON_BUILDER_UPDATE_SIGN_KEY_FILE
const notes = signedFeed && releaseNotes(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)

export default {
  extends: './electron-builder.yml',
  ...(signedFeed && {
    ...(publicKey && { updateManifest: { publicKey } }),
    ...(notes && { releaseInfo: { releaseNotes: JSON.stringify(notes) } }),
    publish: { provider: 'generic', url: 'https://miraleaf.org/download/' },
    mac: { artifactName: 'Miraleaf-${version}-mac-${arch}.${ext}' },
    // 未使用 Authenticode 的 NSIS 包仍须通过更新清单签名及文件摘要校验。
    ...(!process.env.CSC_LINK && !process.env.WIN_CSC_LINK && { win: { verifyUpdateCodeSignature: false } }),
  }),
}
