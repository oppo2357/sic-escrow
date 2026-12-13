import test from 'node:test'
import assert from 'node:assert/strict'
import {batch,decode,snapshot,money,address,settlement,findReceipt,receipts} from './chain.mjs'
const word=n=>BigInt(n).toString(16).padStart(64,'0')
const raw=status=>'0x'+[10,status===1?0:11,status===1?15000000:0,1797694408,1796484849,0,50,status,31,0,0].map(word).join('')
const task=decode(1,raw(5))
const log={address,topics:['0xa872bbf110cdadbd1aafd92f17e9d3d92608b2519a3a669259b046ee74d9ab70','0x'+word(1),'0x'+word(11),'0x'+word(12)],
  data:'0x'+word(4975000)+word(25000),transactionHash:'0x'+word(4)}
test('a denied recent log range does not hide a successful historical receipt',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const requests=JSON.parse(opts.body)
    assert.equal(requests.length,2)
    return Response.json(requests.reverse().map(({id,params:[range]})=>
      range.fromBlock===range.toBlock?{id,result:[log]}:{id,error:{code:-32005,message:'range limited'}}))
  })
  const pairs=await receipts({url:'mock',block:'0x5000000'},[decode(5,raw(5)),task])
  assert.equal(pairs[0][1],undefined)
  assert.equal(pairs[1][1].net,4975000n)
  assert.equal(mock.mock.callCount(),1)
  await assert.rejects(batch('mock',[['eth_getLogs',[{fromBlock:'0x1',toBlock:'0x2'}]],['eth_getLogs',[{}]]]),/RPC/)
})
test('open escrow keeps six decimal precision',()=>{
  const open=decode(2,raw(1))
  assert.equal(open.status,'Open')
  assert.equal(money(open.escrow),'15.00')
  assert.equal(money(1n),'0.000001')
  assert.equal(money(0n),'0.00')
  assert.equal(money(undefined),'—')
  assert.throws(()=>decode(1,raw(9)))
})
test('finalization receipt is distinct from remaining escrow',()=>{
  const paid=settlement(task,[log])
  assert.equal(money(paid.net),'4.975')
  assert.equal(paid.net+paid.fee,5000000n)
  assert.equal(task.escrow,0n)
  assert.equal(settlement({...task,id:2},[log]),undefined)
  assert.equal(settlement(task,[{...log,removed:true}]),undefined)
  assert.equal(settlement(task,[{...log,address:'0x123'}]),undefined)
})
test('dispute awards use the arbiter topic even when the full award ends Accepted',()=>{
  const award=(share,net,refund,fee)=>({...log,topics:[
    '0xde66ed077e4f6341006bd3226d98f7762e924e96ec386f177eb4c73601969b32',
    '0x'+word(1),'0x'+word(99)],data:'0x'+[share,net,refund,fee].map(word).join('')})
  const full=award(10000,4975000,0,25000)
  const half=award(5000,2487500,2500000,12500)
  const split=decode(1,raw(7))
  assert.deepEqual(settlement(task,[half,full]),{
    net:4975000n,fee:25000n,refund:0n,method:'Dispute resolved',tx:log.transactionHash})
  assert.deepEqual(settlement(split,[full,half]),{
    net:2487500n,fee:12500n,refund:2500000n,method:'Dispute resolved',tx:log.transactionHash})
  assert.equal(settlement(task,[award(0,0,5000000,0),{...full,removed:true}]),undefined)
  assert.equal(settlement(split,[award(0,0,5000000,0)]),undefined)
  assert.equal(settlement(split,[award(5000,0,1,0)]),undefined)
  assert.equal(settlement(split,[award(5000,2487501,2500000,12500)]),undefined)
  assert.equal(settlement(split,[award(5000,1,2,0)]).net,1n)
  assert.equal(settlement(task,[award(10001,4975000,0,25000)]),undefined)
})
test('RPC matches ids and rejects rate limits and the wrong network',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json([{id:1,result:'0x30'},{id:0,result:'0x1'}]))
  assert.deepEqual(await batch('mock',[['a',[]],['b',[]]]),['0x1','0x30'])
  await assert.rejects(snapshot('mock'),/Base mainnet/)
  mock.mock.mockImplementation(async()=>new Response(null,{status:429}))
  await assert.rejects(snapshot('mock'),/429/)
})
test('archive search crosses creation and finds a later settlement',async t=>{
  const snap={url:'mock',block:'0x4000000'}
  let reads=0,missing=0
  const mock=t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const [{method,params}]=JSON.parse(opts.body)
    reads++
    if(method==='eth_getLogs'){
      const {fromBlock,toBlock}=params[0]
      assert.ok(Number(fromBlock)<=62000000 && Number(toBlock)>=62000000)
      assert.ok(Number(toBlock)-Number(fromBlock)<512)
      return Response.json([{id:0,result:[log]}])
    }
    const height=Number(params[1])
    if(height<30000000)return Response.json([{id:0,result:'0x'}])
    if(height<60000000){
      missing++
      return Response.json([{id:0,error:{code:3,data:'0xad0e34ad'+word(1)}}])
    }
    return Response.json([{id:0,result:raw(height<62000000?2:5)}])
  })
  assert.equal((await findReceipt(snap,task)).net,4975000n)
  assert.ok(missing>0 && reads<=20)
  for(const error of [{code:3,data:'0xad0e34ad'+word(2)},{code:-32005,message:'Rate limited'}]){
    mock.mock.mockImplementation(async()=>Response.json([{id:0,error}]))
    await assert.rejects(findReceipt(snap,task),/RPC/)
  }
})
