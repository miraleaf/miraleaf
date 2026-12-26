const zh = navigator.language.startsWith('zh')
const text = zh ? {
  intro: '协同编辑在服务器上进行；编译、PDF 和预览都在这台电脑上完成。', server: '服务器地址', tex: '本地 TeX', texBin: 'TeX 可执行文件目录（留空自动检测）',
  detect: '重新检测', install: '安装 TinyTeX（下载约 100 MB，缺少的宏包会自动补装）', save: '保存并连接', shellEscape: '允许 shell-escape（minted 等需要；只对信任的项目开启）',
  compress: '压缩共享给项目成员的 PDF（文字保持矢量，超过 450 dpi 的图片降到 300 dpi，不引入有损编码；本机的 PDF 不受影响）', noGs: '（未找到 Ghostscript，将上传原始 PDF）',
  none: '没有找到 TeX 发行版。请安装 MacTeX / TeX Live / MiKTeX，或者一键安装 TinyTeX。', noLatexmk: '（没有可用的 latexmk，将直接调用引擎）', noSynctex: '（没有 synctex，无法双向定位）',
  downloaded: size => `已下载 ${size}`, steps: { extracting: '正在解压…', packages: '正在安装宏包…', ctan: 'GitHub 连接不上，改从 CTAN 镜像安装…', installer: '正在运行 TeX Live 安装器…' },
} : {
  intro: 'Collaboration happens on the server; compiling, PDFs and previews happen on this computer.', server: 'Server address', tex: 'Local TeX', texBin: 'Folder with TeX binaries (empty = detect automatically)',
  detect: 'Detect again', install: 'Install TinyTeX (~100 MB; missing packages are added on demand)', save: 'Save and connect', shellEscape: 'Allow shell-escape (needed by minted etc.; only for projects you trust)',
  compress: 'Compress the PDF shared with project members (text stays vector, images above 450 dpi are resampled to 300 dpi, no lossy codec; your local PDF is untouched)', noGs: ' (Ghostscript not found: the original PDF is uploaded)',
  none: 'No TeX distribution found. Install MacTeX / TeX Live / MiKTeX, or install TinyTeX with one click.', noLatexmk: ' (no usable latexmk; the engine is run directly)', noSynctex: ' (no synctex: PDF ↔ source jumps unavailable)',
  downloaded: size => `${size} downloaded`, steps: { extracting: 'Unpacking…', packages: 'Installing packages…', ctan: 'GitHub cannot be reached; installing from a CTAN mirror instead…', installer: 'Running the TeX Live installer…' },
}
const $ = id => document.getElementById(id)
$('intro').textContent = text.intro
$('serverLabel').textContent = text.server
$('texTitle').textContent = text.tex
$('texBinLabel').textContent = text.texBin
$('detect').textContent = text.detect
$('install').textContent = text.install
$('save').textContent = text.save
$('shellEscapeLabel').textContent = text.shellEscape
const initialError = new URLSearchParams(location.search).get('error')
if (initialError) $('error').textContent = initialError

function showTex(tex) {
  const box = $('texStatus')
  box.replaceChildren()
  const line = document.createElement('div')
  if (!tex.found) { line.className = 'bad'; line.textContent = text.none } else {
    line.className = 'ok'
    line.textContent = `✓ ${tex.kind} — ${tex.binDir}${tex.latexmk ? '' : text.noLatexmk}${tex.synctex ? '' : text.noSynctex}`
  }
  box.append(line)
  $('install').hidden = tex.found && tex.managed
  $('compressLabel').textContent = text.compress + (tex.ghostscript ? '' : text.noGs)
}

window.settingsApi.get().then(({ settings, captureKinds, speechModel, account, tex, defaultServer }) => {
  $('captureTitle').textContent = zh ? '手机采集' : 'Mobile captures'
  $('captureLabel').textContent = zh ? '用本机 MCP 自动接收同一账号的解析任务' : 'Process captures from my account with local MCP'
  $('captureSync').checked = settings.captureSync !== false
  const features = zh ? { photo:'照片',pdf:'PDF',audio:'录音' } : { photo:'Photos',pdf:'PDF',audio:'Audio' }
  const missing = []
  if (!captureKinds.includes('photo')) missing.push('Tesseract')
  if (!captureKinds.includes('pdf')) missing.push('pdftoppm')
  if (!captureKinds.includes('audio')) missing.push('FFmpeg + whisper-cli + MIRALEAF_WHISPER_MODEL')
  $('captureStatus').textContent = [captureKinds.map(k=>'✓ '+features[k]).join('  '),
    missing.length ? (zh?'待配置 ':'Needs ')+missing.join(', ') : ''].filter(Boolean).join(' · ')
  if (captureKinds.includes('audio')) {
    const asr = speechModel.replace(/^ggml-/, 'Whisper ').replace(/\.bin$/, '')
    $('captureModels').textContent = (zh?'本机转写 · ':'Local speech · ')+asr
  }
  $('minutesLabel').textContent = zh ? '用服务器的 AI 整理会议纪要' : 'Use server AI for meeting minutes'
  $('minutesPrivacy').textContent = zh ? '仅适用于当前登录账号。服务器和模型服务商会收到逐字稿，不发送音频或手写笔记。' : 'For the signed-in account. The server and model provider receive the transcript. Audio and personal notes stay local.'
  $('minutesAI').disabled = !account
  $('minutesAI').checked = !!account && settings.minutesAccount===account
  $('minutesAI').value = account || ''
  $('server').value = settings.serverUrl || defaultServer
  $('texBin').value = settings.texBin || ''
  $('shellEscape').checked = Boolean(settings.shellEscape)
  $('compressSharedPdf').checked = settings.compressSharedPdf !== false
  showTex(tex)
})
window.settingsApi.onError(message => { $('error').textContent = message })
window.settingsApi.onProgress(({ fraction, message }) => {
  $('progress').hidden = false
  $('progress').value = fraction
  // The installer reports a size while downloading, then the name of a step.
  $('progressText').textContent = text.steps[message] ?? text.downloaded(message)
})

$('pick').onclick = async () => { const dir = await window.settingsApi.pickTex(); if (dir) { $('texBin').value = dir; showTex(await window.settingsApi.detect(dir)) } }
$('detect').onclick = async () => showTex(await window.settingsApi.detect($('texBin').value))
$('install').onclick = async () => {
  $('install').disabled = true
  $('error').textContent = ''
  try { $('texBin').value = ''; showTex(await window.settingsApi.installTex()) } catch (error) { $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') } finally {
    $('install').disabled = false
    $('progress').hidden = true
    $('progressText').textContent = ''
  }
}
$('save').onclick = async () => {
  $('error').textContent = ''
  try { await window.settingsApi.save({ serverUrl: $('server').value, minutesAccount:$('minutesAI').checked?$('minutesAI').value:null, captureSync:$('captureSync').checked, texBin: $('texBin').value, shellEscape: $('shellEscape').checked, compressSharedPdf: $('compressSharedPdf').checked }) } catch (error) { $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }
}
