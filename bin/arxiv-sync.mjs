#!/usr/bin/env node
import { mkdirSync } from 'node:fs'
import { loadDotEnv, readConfig } from '../lib/config.mjs'
import { outboundFetch } from '../lib/net.mjs'
import { createArxivApi } from '../lib/arxiv-api.mjs'
import { createArxivMirror } from '../lib/arxiv-mirror.mjs'
import { parseArgs } from 'node:util'

loadDotEnv()
const {dataDir,proxy,arxivDays}=readConfig()
const {values}=parseArgs({options:{status:{type:'boolean'},pages:{type:'string',default:'1'}}})
const pages=Number(values.pages)
if (!Number.isSafeInteger(pages)||pages<1) throw Error('--pages must be a positive integer')
mkdirSync(dataDir,{recursive:true,mode:0o700})
const mirror=createArxivMirror({dataDir,arxivApi:createArxivApi(outboundFetch(proxy)),days:arxivDays})
process.once('SIGINT',()=>{ process.exitCode=130; void mirror.close() })
try {
  if (!values.status) for (let i=0;i<pages;i++) {
    const [result]=await mirror.sync()
    if (!result) break
    console.log(JSON.stringify(result))
    if (result.error && result.error!=='stopped') process.exitCode=1
    if (result.complete || result.error) break
  }
  if (process.exitCode!==130) {
    const status=await mirror.status()
    console.log(JSON.stringify({...status,through:status.through && new Date(status.through),retryAt:status.retryAt && new Date(status.retryAt)}))
  }
} finally { await mirror.close() }
