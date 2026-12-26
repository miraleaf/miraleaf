// 本机处理器。保留每个原始文件的相对位置，回听时使用整场录音的绝对时间。
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { minutesRequests, minutesResponse } from '../shared/meeting-outline.js'

const run = promisify(execFile)
const offline = (cwd,timeout=90000)=>({
  cwd,timeout,encoding:'utf8',maxBuffer:1024*1024,windowsHide:true,
  env:{PATH:process.env.PATH,LANG:'en_US.UTF-8',...(process.env.SystemRoot && {SystemRoot:process.env.SystemRoot})}
})
const stamp = t => [Math.floor(t/3600),Math.floor(t/60)%60,Math.floor(t)%60].map(n=>String(n).padStart(2,'0')).join(':')

// 和 iOS 同一份 SenseVoice 识别器。子进程只接收模型文件夹与音频路径。
export function chineseSpeech(program,folder) {
  return async source=>{
    const {stdout}=await run(program,[folder,source],offline(path.dirname(source),180000))
    return JSON.parse(stdout)
  }
}

export async function transcribeCapture(count,read,check) {
  const segments=[], lines=[]
  let elapsed=0, part=1, second=0
  while (part<=count) {
    check()
    const batch=await read({part,second,partCount:Math.min(count-part+1,5),format:'transcribe'})
    if (!batch.clips?.length || !(batch.seconds>0)) throw new Error('audio')
    for (const clip of batch.clips) {
      segments[clip.part-1] ??= {start:elapsed+clip.start,text:'',complete:true,cues:[]}
    }
    const rows=batch.rows ?? batch.text.split(/\r?\n/).flatMap(line=>{
      const m=line.match(/^\s*\[(\d+):(\d+):([\d.]+) --> [\d:.]+\]\s*(.+)$/)
      return m ? [{start:+m[1]*3600 + +m[2]*60 + +m[3],text:m[4].trim()}] : []
    })
    for (const {start:t,text} of rows) {
      if (!text || !Number.isFinite(t) || t>=batch.seconds || /^\[(?:blank_audio|silence|music)\]$/i.test(text)) continue
      const clip=batch.clips.findLast(c=>c.start<=t)
      if (!clip) continue
      const time=elapsed+t
      segments[clip.part-1].cues.push({start:time,text})
      lines.push('['+stamp(time)+'] '+text)
    }
    elapsed+=batch.seconds
    if (batch.nextPart==null) break
    if (!(batch.nextPart>part || batch.nextPart===part && batch.nextSecond>second)) throw new Error('audio')
    part=batch.nextPart
    second=batch.nextSecond
  }
  if (!lines.length) throw new Error('empty')
  if (segments.length!==count) throw new Error('audio')
  for (const s of segments) s.text=s.cues.map(c=>c.text).join(' ')
  return {segments,lines}
}

// 只把已授权的音频片段送入同一服务器的纪要 API。网络失败仍保留可回听的提取稿。
export async function organizeRecording(transcript,draft,language,request,check) {
  if (!request) return draft
  const answers=[]
  for (const body of minutesRequests(transcript,language)) {
    check()
    try {
      const result=await request(body)
      if (!result?.answer) return draft
      answers.push(result.answer)
    } catch { return draft }
  }
  check()
  return minutesResponse(transcript,draft,language,answers)
}
