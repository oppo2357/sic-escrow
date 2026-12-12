import {address,endpoints,statuses,snapshot,receipts,findReceipt,money,postings} from './chain.mjs'
const $=s=>document.querySelector(s)
let snap,epoch=0
const endpoint=$('input'), filter=$('#status')
let provider=endpoints[0]
endpoint.value=provider
for(const s of statuses.slice(1)) filter.add(new Option(s,s))
const scan='https://basescan.org/'
$('#contract').href=scan+'address/'+address+'#readContract'
$('#contract').textContent=address+' ↗'
const short=a=>a.slice(0,6)+'…'+a.slice(-4)
const link=(path,text)=>'<a target="_blank" rel="noopener" href="'+scan+path+'">'+text+' ↗</a>'
const person=a=>/^0x0+$/.test(a)?'Unassigned':link('address/'+a,a)
function relative(deadline){
  const d=deadline-Date.now()/1000
  if(Math.abs(d)<60)return d>0?'In under 1 min':'Under 1 min ago'
  const [size,unit]=Math.abs(d)>=86400?[86400,'day']:Math.abs(d)>=3600?[3600,'hour']:[60,'minute']
  return new Intl.RelativeTimeFormat('en',{style:'short'}).format(Math.round(d/size),unit)
}
function tick(){
  if(document.hidden)return
  for(const label of document.querySelectorAll('#board [data-deadline]')){
    const next=relative(Number(label.dataset.deadline))
    if(label.textContent!==next)label.textContent=next
  }
}
setInterval(tick,15000)
document.addEventListener('visibilitychange',tick)
function details(t){
  const p=t.paid
  return '<div><label>Poster</label>'+person(t.poster)+'</div><div><label>Worker</label>'+person(t.worker)+'</div>'+
    '<div><label>Spec hash</label><code>'+t.spec+'</code></div>'+
    '<div><label>Deadline</label>'+new Date(t.deadline*1000).toISOString().replace('T',' ').replace('.000Z',' UTC')+'</div>'+
    '<div>'+(t.posting?link('tx/'+t.posting,'Posted '+money(t.gross)+' USDC'):link('address/'+address+'#readContract','BaseScan · enter '+t.id+' in getTask'))+'</div>'+
    (p?'<div>'+link('tx/'+p.tx,p.method)+' · Fee '+money(p.fee)+' USDC · Worker '+money(p.net)+' USDC'+
    (p.refund?' · Refunded '+money(p.refund)+' USDC':'')+'</div>':
    t.closed?'<div><button>Search archive for receipt</button> <small>Up to 20 reads</small></div>':'')
}
function row(t){
  const node=document.createElement('article')
  if(t.status==='Open')node.className='open'
  const dt=new Date(t.deadline*1000).toISOString()
  node.innerHTML='<details><summary class="grid"><b>#'+t.id+'</b><span><em>'+t.status+'</em></span>'+
    '<span><i>Escrow · USDC</i>'+money(t.escrow)+'</span><b><i>Net paid · USDC</i>'+money(t.paid?.net)+'</b>'+
    '<span><i>UTC</i>'+dt.slice(0,10)+' '+dt.slice(11,16)+'<small data-deadline="'+t.deadline+'">'+relative(t.deadline)+'</small></span>'+
    '<span>'+short(t.poster)+'<small>'+(/^0x0+$/.test(t.worker)?'Unassigned':short(t.worker))+'</small></span></summary>'+
    '<div class="info">'+details(t)+'</div></details>'
  const button=node.querySelector('button')
  if(button) button.onclick=async()=>{
    button.disabled=true
    button.textContent='Looking up settlement…'
    try{
      t.paid=await findReceipt(snap,t)
      if(t.paid){
        node.querySelector('.info').innerHTML=details(t)
        node.querySelector('summary b:nth-child(4)').lastChild.textContent=money(t.paid.net)
        stats()
        return
      }
    }catch{}
    button.textContent='History unavailable · Retry'
    button.disabled=false
  }
  return node
}
function stats(){
  const tasks=snap.tasks
  const amount=tasks.reduce((s,t)=>s+t.escrow,0n)
  const paid=tasks.reduce((s,t)=>s+(t.paid?.net??0n),0n)
  const pending=tasks.filter(t=>t.closed&&!t.paid).length
  $('#stats').innerHTML=[['Open tasks',tasks.filter(t=>t.status==='Open').length],['Still held · USDC',money(amount)],
    ['Paid to workers · USDC',pending?'Unavailable':money(paid)]].map(([k,v])=>'<div>'+k+'<strong>'+v+'</strong></div>').join('')
  $('#note').textContent=pending?pending+' missing receipt(s). Expand a settled task to search historical blocks.':''
}
function render(){
  if(!snap)return
  const tasks=snap.tasks.filter(t=>!filter.value||filter.value===t.status)
  $('#count').textContent=tasks.length+' of '+snap.tasks.length+' tasks'
  $('#board').innerHTML='<div class="grid heading"><span>Task</span><span>Status</span><span>Escrow · USDC</span><span>Net paid · USDC</span><span>Deadline · UTC</span><span>Poster / worker</span></div>'
  $('#board').append(...tasks.map(row))
  if(!tasks.length)$('#board').append('No matching tasks at this block.')
}
async function refresh(){
  const run=++epoch
  $('#reload').disabled=true
  $('#block').textContent='Reading Base…'
  $('#note').textContent=''
  for(const url of new Set([provider,...endpoints])){
    if(run!==epoch)return
    try{
      const result=await snapshot(url)
      result.tasks.forEach(t=>t.closed=['Accepted','Resolved'].includes(t.status))
      await Promise.allSettled([postings(result,result.tasks.slice(0,20)),receipts(result,result.tasks).then(pairs=>{
        for(const [t,value] of pairs)t.paid=value
      })])
      if(run!==epoch)return
      snap=result
      $('#version').textContent=snap.version
      $('#block').textContent='Block '+Number(BigInt(snap.block)).toLocaleString('en-US')+' · '+new URL(url).hostname+(url!==provider?' (fallback)':'')
      stats()
      render()
      $('#reload').disabled=false
      return
    }catch{}
  }
  if(run!==epoch)return
  $('#reload').disabled=false
  $('#block').textContent='Base RPC unavailable. Retry or change provider.'+(snap?' Showing previous block '+BigInt(snap.block):'')
}
filter.onchange=render
$('#reload').onclick=refresh
$('form').onsubmit=e=>{
  e.preventDefault()
  const u=new URL(endpoint.value)
  if(u.protocol!=='https:'||u.username||u.password){$('#note').textContent='Use an HTTPS URL without embedded credentials.';return}
  provider=endpoint.value
  refresh()
}
$('form').onreset=e=>{e.preventDefault();provider=endpoint.value=endpoints[0];refresh()}
refresh()
