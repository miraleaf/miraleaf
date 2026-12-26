import test from 'node:test'
import assert from 'node:assert/strict'
import { arxivEntries, createDiscovery } from '../lib/discovery.mjs'
import { institutionNames, htmlInstitutions, pdfInstitutions } from '../lib/subscription-institutions.mjs'

const item={title:'Tracing the motion of folded ribbons',authors:['Rill Brook','May Strand'],ids:{arxiv:'2602.98617'}}
test('structured institutions are deduplicated, preserve company names, and ignore correspondence',()=>{
  const [row]=arxivEntries('<feed><entry><id>https://arxiv.org/abs/2602.98617v2</id><title>Tracing the motion of folded ribbons</title>'+
    '<author><name>Rill Brook</name><arxiv:affiliation xmlns:arxiv="urn:mock">Elm &amp; Leaf Lab</arxiv:affiliation></author>'+
    '<author><name>May Strand</name><arxiv:affiliation>ELM &amp; Leaf Lab</arxiv:affiliation></author>'+
    '<published>2026-02-08T04:00:00Z</published><updated>2026-02-10T06:00:00Z</updated><summary>Paper ribbon motions.</summary></entry></feed>')
  assert.deepEqual(row.institutions,['Elm & Leaf Lab'])
  assert.deepEqual(institutionNames(['Trellis Logic','Forester University, Pine Town, USA','mail@cedar.example','',undefined,'云溪实验室']),['Trellis Logic','Forester University','云溪实验室'])
})
test('arXiv headers, explicitly numbered groups and PMC metadata ignore names, funding and later citations',()=>{
  const html='<article><p>[1]Clover University<span class="ltx_ERROR">bad macro</span> [2]Canoe AI</p>'+
    '<h1>Tracing the motion of folded ribbons</h1><div class="ltx_authors">'+
    '<span class="ltx_personname">Rill Brook<sup>1,2</sup>May Strand<sup>1</sup></span>'+
    '<span class="ltx_contact ltx_role_affiliation"><sup>1</sup>Clover University<br><sup>3</sup>Brook Robotics</span>'+
    '<span class="ltx_contact ltx_role_affiliation">Project Leader</span></div>'+
    '<div class="ltx_abstract">Abstract</div>Funding by Palm University<section>1 Paper University</section>'
  assert.deepEqual(htmlInstitutions(html,item),['Clover University','Canoe AI','Brook Robotics'])
  assert.deepEqual(htmlInstitutions('<meta name="citation_author_institution" content="North &amp; West Institute"/><section>Other University</section>',item),['North & West Institute'])
  assert.deepEqual(htmlInstitutions('<article><div class="ltx_authors">Rill Brook, May Strand</div><p>Supported by Sandstone University</p><section>1 Arbor University</section>',item),[])
})
test('a PDF header must match an author and only explicit affiliation notes may follow the abstract',()=>{
  const page='Journal of Water Robotics\nTracing the motion of folded ribbons\nRill Brook and May Strand\nAbstract\nA study by Pine University.\n'+
    '1Department of Physics, Shoreline Univer-\nsity, Shoreline, USA\n2Bay Robotics\nSupported by East University.\n'
  assert.deepEqual(pdfInstitutions(page,item),['Shoreline University','Bay Robotics'])
  assert.deepEqual(pdfInstitutions(page,{...item,authors:['Oak Wave']}),[])
  assert.deepEqual(pdfInstitutions('Rill Brook\nAbstract\nAll authors are with the Motion\nLaboratory, Redwood Institute of Technology,\nDelta, UK. {Rill.Brook,\nMay.Strand} @redwood.example',item),['Redwood Institute of Technology'])
  assert.deepEqual(pdfInstitutions('Rill Brook\nAbstract\nThis work is supported by Hill University.\n',item),[])
})
test('an article without a usable figure still gets its affiliations from its versioned HTML',async()=>{
  const seen=[]
  const service=createDiscovery(async url=>{
    seen.push(url)
    if(url.endsWith('/html/2602.98617v2'))return new Response('<article><span class="ltx_role_affiliation">Pond Institute</span></article>')
    return new Response('',{status:404})
  },{gap:0})
  const row={item,version:2,institutions:[]}
  assert.equal(await service.figure(row),null)
  assert.deepEqual(row.institutions,['Pond Institute'])
  assert.equal(row.institutionSource,'html')
  assert.deepEqual(seen,['https://arxiv.org/html/2602.98617v2','https://arxiv.org/pdf/2602.98617v2'])
})
