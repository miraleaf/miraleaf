import test from 'node:test'
import assert from 'node:assert/strict'
import { createVerifier, paperRoles } from '../lib/subscription-verification.mjs'
import { approxTokens, subscriptionCost, quotaShare, monthlyRuns } from '../shared/subscription-cost.js'

const item = {title:'Paper ferries and artificial ponds',authors:['Vera Plume','Arlo Reed'],ids:{arxiv:'2607.99831'}}
const sites = [
  {kind:'company',name:'Paper Bay',url:'https://bay.example.test/about'},
  {kind:'directory',name:'Paper Bay',url:'https://bay.example.test/staff'},
  {kind:'accepted',name:'Ferry 2026',url:'https://ferry.example.test/program'},
]
const page = [item.title,'Vera Plume1,* Arlo Reed2,†','1 Paper Bay 2 Paper Bay',
  '* Equal contribution. † Project lead.','Abstract. Small boats.','Corresponding author: Vera Plume'].join('\n')
const published = {title:[item.title],author:[{family:'Reed',given:'Arlo'}],type:'proceedings-article',
  'container-title':['Ferry 2026'],DOI:'10.99887/pond.445'}
async function verify({rows=[],program='',paper=page,staff='Arlo Reed Assistant Professor',failure,about='Paper Bay',extra=[]}={}) {
  const seen = new Set()
  const fetch = async(url,options)=>{
    seen.add(url)
    assert.equal(options.redirect,'error')
    if (url.startsWith('https://api.crossref.org/')) return failure ? new Response('',{status:502}) : Response.json({message:{items:rows}})
    if (url==='https://arxiv.org/pdf/2607.99831v1') return new Response('%PDF-test')
    if (url===sites[0].url) return new Response(about)
    if (url===sites[1].url) return new Response(staff)
    if (url===sites[2].url) return new Response(program)
    if (extra.some(s=>s.url===url)) return new Response('<title>Arlo Reed</title>Tech Lead at Paper Bay')
    throw Error('Unexpected lookup')
  }
  const article = {item:{...item,url:'https://untrusted.example.test/'},version:1,links:['https://untrusted.example.test/']}
  await createVerifier(fetch,{sites:[...sites,...extra],clock:()=>220,extract:()=>paper})([article],AbortSignal.timeout(2500))
  assert.ok(![...seen].some(s=>s.includes('untrusted.example')))
  return article.verification
}

test('checks each paper role, affiliation, public appointment and meeting publication separately',async()=>{
  const record = await verify({rows:[published]})
  assert.equal(record.checkedAt,220)
  assert.equal(record.venue.status,'published')
  assert.equal(record.companies[0].work,false)
  assert.equal(record.people[0].person,'Arlo Reed')
  assert.equal(record.people[0].role,'lead')
  assert.equal(record.people[0].bio.quote,'Arlo Reed Assistant Professor')
  assert.equal(record.people[1].role,'corresponding')
  assert.equal(record.people[1].bio,undefined)
  assert.deepEqual(paperRoles('Vera Plume, Arlo Reed, † Corresponding author',item.authors),[])
  const profile = await verify({staff:'',extra:[{kind:'profile',url:'https://profile.example.test/',name:'Paper Bay'}]})
  assert.equal(profile.people[0].bio.self,true)
  assert.equal(profile.people[1].bio,undefined)
})

test('rejects ambiguous records, unrelated affiliations, withdrawn papers, and incomplete lookups',async()=>{
  const rows = [{...published,author:[{family:'Other'}]},{...published,type:'posted-content'},{...published,DOI:'10.48550/arxiv.2607.99831'},
    {...published,'container-title':['Workshop on ferries']},{...published,title:[item.title+' revised']}]
  const program='<tr><td>'+item.title+'</td></tr><tr>Arlo Reed</tr><li>Withdrawn '+item.title+' Arlo Reed</li>'
  const record=await verify({rows,program,staff:'Vera Plume researcher',about:'Unrelated page'})
  assert.equal(record.venue,undefined)
  assert.deepEqual(record.companies,[])
  assert.equal(record.people[0].bio,undefined)
  const insufficient=await verify({failure:true,paper:'Another title, Paper Bay, Project lead: Vera Plume'})
  assert.deepEqual(insufficient.people,[])
  assert.deepEqual(insufficient.companies,[])
  assert.ok(insufficient.failed.includes('Crossref'))
  const listed = await verify({program:'<tr><td>'+item.title+'</td><td>Arlo Reed</td></tr>'})
  assert.equal(listed.venue.status,'accepted')
  assert.deepEqual(listed.venueSources.map(s=>s.name),['Crossref','Ferry 2026'])
})

test('full-month estimates follow the local calendar, candidate budget and separate reading step',()=>{
  const now=Date.parse('2026-12-01T01:30:00Z')
  const config={semantic:true,research:{},limit:5,ai:false,weekday:-2,timeZone:'America/Los_Angeles'}
  const cost=patch=>subscriptionCost({...config,...patch},now)
  assert.equal(cost({}).runs,21)
  assert.equal(cost({timeZone:'Asia/Tokyo'}).runs,23)
  assert.equal(monthlyRuns({...config,weekday:1},now),5)
  assert.equal(cost({weekday:-1}).runs,30)
  assert.deepEqual(cost({semantic:false}).monthly,[0,0])
  assert.ok(cost({ai:true}).perRun[0]>cost({}).perRun[0])
  assert.ok(cost({ai:true,limit:10}).perRun[0]>cost({ai:true}).perRun[0])
  assert.ok(cost({candidateLimit:15}).perRun[1]<cost({candidateLimit:30}).perRun[1])
  assert.ok(cost({candidateLimit:30}).perRun[0]<cost({}).perRun[0])
  assert.equal(quotaShare(54000,2000000),'2.7%')
  assert.equal(quotaShare(60000,50000),'120%')
  assert.equal(quotaShare(120,null),'')
  assert.equal(quotaShare(120,Infinity),'')
  assert.equal(approxTokens(54631,'zh'),'5.5 万')
})
