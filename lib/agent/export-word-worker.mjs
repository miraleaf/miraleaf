// Word 转换只解析项目快照和内嵌位图，不执行 TeX 或加载外部地址。
import { parentPort, workerData } from 'node:worker_threads'
import { exportDocx } from '../../shared/docx/index.js'
import { imageInfo } from '../../shared/docx/images.js'

const { files, main } = workerData
const texts = Object.fromEntries(files.filter(f => f.type === 'text').map(f => [f.path, f.text]))
const assets = new Map(files.filter(f => f.data).map(f => [f.path, f.data]))
const { bytes, report } = await exportDocx({
  main, texts, assets: [...assets.keys()],
  loadImage({ path }) {
    const bytes = assets.get(path)
    return ['png','jpeg','gif'].includes(imageInfo(bytes)?.type) ? { bytes } : null
  },
})
parentPort.postMessage({ bytes, report }, [bytes.buffer])
