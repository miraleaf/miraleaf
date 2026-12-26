// 普通开发包不接入更新源。正式构建由 electron-builder 从签名密钥派生公钥，
// 写进 app-update.yml，客户端只信任打包时指定的发布方。
const signedFeed = process.env.ELECTRON_BUILDER_UPDATE_SIGN_KEY || process.env.ELECTRON_BUILDER_UPDATE_SIGN_KEY_FILE

export default {
  extends: './electron-builder.yml',
  ...(signedFeed && {
    publish: { provider: 'generic', url: 'https://miraleaf.org/download/' },
    mac: { artifactName: 'Miraleaf-${version}-mac-${arch}.${ext}' },
    // 未使用 Authenticode 的 NSIS 包仍须通过更新清单签名及文件摘要校验。
    ...(!process.env.CSC_LINK && !process.env.WIN_CSC_LINK && { win: { verifyUpdateCodeSignature: false } }),
  }),
}
