export const address = '0x6a156bb17046cb941b79ac7691b242163f98a472'
export const endpoints = ['https://base-rpc.publicnode.com','https://mainnet.base.org']
export const statuses = ['None','Open','Assigned','Submitted','Disputed','Accepted','Refunded','Resolved','Cancelled']
const accepted = '0x47d03e85dde0d36e332c724240e4535e12d93354a8b9d5dd8086d790405bcaeb'
const finalized = '0xa872bbf110cdadbd1aafd92f17e9d3d92608b2519a3a669259b046ee74d9ab70'
const resolved = '0xde66ed077e4f6341006bd3226d98f7762e924e96ec386f177eb4c73601969b32'
const posted = '0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96'
const hex = n => '0x'+n.toString(16)
const uint = n => n.toString(16).padStart(64,'0')
const call = (data, block) => ['eth_call',[{to:address,data:'0x'+data},block]]
const taskCall = (id,block) => call('1d65e77e'+uint(id),block)
export function money(n) {
  if(n == null) return '—'
  const digits = (n%1000000n).toString().padStart(6,'0').replace(/0+$/,'').padEnd(2,'0')
  return (n/1000000n).toLocaleString('en-US')+'.'+digits
}
export function decode(id, result) {
  if (!/^0x[0-9a-f]{704}$/i.test(result)) throw Error('Invalid task data')
  const w = result.slice(2).match(/.{64}/g)
  const status = statuses[parseInt(w[7],16)]
  const deadline = parseInt(w[3],16)
  if (!status || status==='None' || !Number.isFinite(new Date(deadline*1000).valueOf())) throw Error('Unknown task')
  return {id,poster:'0x'+w[0].slice(-40),worker:'0x'+w[1].slice(-40),
    escrow:BigInt('0x'+w[2]),postedAt:parseInt(w[4],16),deadline,status,spec:'0x'+w[8]}
}
export function settlement(task,logs) {
  for(const e of logs){
    const [topic,id,worker] = e.topics
    if(e.removed || e.address.toLowerCase()!==address || id!=='0x'+uint(task.id) ||
        !/^0x[0-9a-f]{64}$/i.test(e.transactionHash)) continue
    const dispute = topic===resolved
    if (!dispute && !(task.status==='Accepted' && [accepted,finalized].includes(topic) &&
        worker==='0x'+task.worker.slice(2).padStart(64,'0'))) continue
    if(!/^0x[0-9a-f]+$/i.test(e.data) || e.data.length!==(dispute?258:130)) continue
    const values=e.data.slice(2).match(/.{64}/g).map(v=>BigInt('0x'+v))
    if(dispute){
      // resolveDispute indexes the arbiter. A full worker award closes as Accepted.
      const [share,net,refund,fee]=values
      if(share===0n || share>10000n || net+fee===0n) continue
      if((net+fee+refund)*share/10000n!==net+fee) continue
      if(share===10000n ? task.status!=='Accepted' || refund!==0n
                        : task.status!=='Resolved' || refund===0n) continue
      return {net,fee,refund,method:'Dispute resolved',tx:e.transactionHash}
    }
    return {net:values[0],fee:values[1],refund:0n,
      method:topic===finalized?'Review window elapsed':'Poster accepted',tx:e.transactionHash}
  }
}
export async function batch(url,calls,{partialLogs=false}={}) {
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
    credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000),
    body:JSON.stringify(calls.map(([method,params],id)=>({jsonrpc:'2.0',id,method,params})))})
  if(!response.ok) throw Error('HTTP '+response.status)
  const rows=await response.json()
  if(!Array.isArray(rows)) throw Error('Batch unavailable')
  const byId=new Map(rows.map(r=>[r.id,r]))
  return calls.map((_,i)=>{
    const r=byId.get(i)
    // History is optional. A range limit on one query need not discard its siblings.
    if(partialLogs && calls[i][0]==='eth_getLogs' && (r?.error || !Array.isArray(r?.result))) return []
    if(r?.error || r?.result==null) throw Error('RPC could not complete this read',{cause:r?.error})
    return r.result
  })
}
export async function snapshot(url) {
  const [chain,block]=await batch(url,[['eth_chainId',[]],['eth_blockNumber',[]]])
  if(BigInt(chain)!==8453n) throw Error('Expected Base mainnet')
  const [v,next]=await batch(url,[call('ffa1ad74',block),call('fdc3d8d7',block)])
  const version=String.fromCharCode(...v.slice(130).match(/../g).map(h=>parseInt(h,16))).replace(/\0+$/,'')
  if(version!=='SICEscrow-0.3.0') throw Error('Unexpected escrow version')
  const count=Number(BigInt(next)-1n)
  if(!Number.isSafeInteger(count)||count<0 || count>10000) throw Error('Unexpected task count')
  const tasks=[]
  for(let end=count;end>0;end-=40){
    const ids=Array.from({length:Math.min(40,end)},(_,i)=>end-i)
    const data=await batch(url,ids.map(id=>taskCall(id,block)))
    tasks.push(...data.map((r,i)=>decode(ids[i],r)))
  }
  return {url,block,version,tasks}
}
// Use two block timestamps to estimate posting ranges. Only matching logs count.
export async function postings(snap,tasks){
  const head=Number(BigInt(snap.block))
  const [a,b]=await batch(snap.url,[head-10000,head].map(n=>['eth_getBlockByNumber',[hex(n),false]]))
  const rate=10000/(Number(b.timestamp)-Number(a.timestamp))
  if(!Number.isFinite(rate)||rate<=0)return
  const ranges=[]
  for(const t of [...tasks].reverse()){
    const mid=Math.round(head-(Number(b.timestamp)-t.postedAt)*rate)
    if(mid<0||mid>head)continue
    const end=ranges.at(-1)
    if(end&&mid-end[0]<8000) end[1]=Math.min(head,mid+100)
    else ranges.push([Math.max(0,mid-100),Math.min(head,mid+100)])
  }
  if(!ranges.length)return
  const logs=await batch(snap.url,ranges.map(([low,high])=>['eth_getLogs',[{address,fromBlock:hex(low),toBlock:hex(high),topics:[posted]}]]),{partialLogs:true})
  for(const e of logs.flat()){
    if(e.removed||e.address.toLowerCase()!==address||e.topics[0]!==posted||
      !/^0x[0-9a-f]{64}$/i.test(e.transactionHash)||!/^0x[0-9a-f]{256}$/i.test(e.data))continue
    const t=tasks.find(t=>e.topics[1]==='0x'+uint(t.id))
    if(t && e.topics[2]==='0x'+t.poster.slice(2).padStart(64,'0') && e.data.slice(130,194)===t.spec.slice(2)){
      t.posting=e.transactionHash
      t.gross=BigInt(e.data.slice(0,66))
    }
  }
}
// Public launch settlement block hints. Amounts are always decoded from fresh logs.
const hints=[0,65900698,68044572,67992074,67992082]
function events(low,high){
  return ['eth_getLogs',[{address,fromBlock:hex(low),toBlock:hex(high),topics:[[accepted,finalized,resolved]]}]]
}
export async function receipts(snap,tasks) {
  const history=tasks.filter(t=>['Accepted','Resolved'].includes(t.status))
  if(!history.length) return []
  const head=Number(BigInt(snap.block))
  const blocks=new Set(history.map(t=>hints[t.id] || 0))
  const ranges=[...blocks].map(n=>n?[n,n]:[Math.max(0,head-9999),head])
  const logs=(await batch(snap.url,ranges.map(([a,b])=>events(a,b)),{partialLogs:true})).flat()
  return history.map(t=>[t,settlement(t,logs)])
}
// Opt-in archive lookup for older tasks. Bound one search to 20 reads.
export async function findReceipt(snap,task) {
  // PublicNode serves logs but restricts old state. Base can serve the state
  // while limiting getLogs. Keep a user-specified archive provider intact.
  const [logsUrl,stateUrl]=endpoints.includes(snap.url)?endpoints:[snap.url,snap.url]
  let lo=0,hi=Number(BigInt(snap.block))
  for(let i=0;hi-lo>=512 && i<18;i++){
    const mid=Math.floor((hi+lo)/2)
    let raw
    try {
      [raw]=await batch(stateUrl,[taskCall(task.id,hex(mid))])
    } catch (error) {
      // getTask reverts with TaskNotFound(uint256) between deployment and posting.
      if(error.cause?.code!==3 || error.cause.data!=='0xad0e34ad'+uint(task.id)) throw error
      lo=mid+1
      continue
    }
    if(raw==='0x'||/^0x0+$/.test(raw)) lo=mid+1
    else if(decode(task.id,raw).status===task.status) hi=mid
    else lo=mid+1
  }
  const [logs]=await batch(logsUrl,[events(lo,hi)])
  return settlement(task,logs)
}
