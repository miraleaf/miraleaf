import assert from 'node:assert/strict'
import test from 'node:test'
import { newTextFile } from '../shared/project-file.js'
import { checkFile } from '../lib/model.mjs'
import { boot, client } from './helpers.mjs'

test('文本新建只为无后缀的文件补齐 .tex，区分同名文件、目录和二进制上传',()=>{
  const files=[{path:'Main.tex'},{path:'é/café.tex'},{path:'tables.tex/q.txt'}]
  for (const [input,expected] of [['section','section.tex'],['rev.2/附录','rev.2/附录.tex'],['refs.BIB','refs.BIB'],['appendix.py','appendix.py']]) {
    const draft=newTextFile(input,files)
    assert.equal(draft.path,expected)
    assert.equal(checkFile(draft.path,Buffer.alloc(0)).type,'text')
  }
  for (const [input,issue] of [['main','duplicate'],['MAIN.TEX','duplicate'],['é/cafe\u0301','duplicate'],
    ['tables','conflict'],['main.tex/intro','conflict'],['dir/','invalid'],['/root','invalid'],['../a','invalid'],
    ['a:b','invalid'],['.tex','invalid'],['a'.repeat(237),'invalid'],['demo.docx','unsupported'],['plot.PNG','upload']]) {
    assert.equal(newTextFile(input,files).issue,issue,input)
  }
})

test('协作者抢先创建文件时，带条件的新建请求不能清空对方内容',async t=>{
  const app=await boot()
  t.after(()=>app.stop())
  const api=client(app.base)
  const owner=await api.register('estuary@example.test')
  const p=app.projects.create(owner,{name:'Quiet bay',files:[{path:'main.tex',type:'text',text:'saved text'}]})
  const base='/api/projects/'+p
  const headers={'if-none-match':'*'}
  const result=await api.call('POST',base+'/files',{path:'main.tex',content:''},headers)
  assert.equal(result.status,412)
  const file=(await api.get(base)).data.files.find(f=>f.path==='main.tex')
  assert.equal((await api.get(base+'/files/'+file.id+'/raw')).data.toString(),'saved text')
  assert.equal((await api.call('POST',base+'/files',{path:'other.tex',content:''},headers)).status,201)
})
