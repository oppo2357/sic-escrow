import test from 'node:test'
import assert from 'node:assert/strict'
import {batch,decode,snapshot,money,address,settlement} from './chain.mjs'
const word=n=>BigInt(n).toString(16).padStart(64,'0')
const raw=status=>'0x'+[10,status===1?0:11,status===1?15000000:0,1797694408,1796484849,0,50,status,31,0,0].map(word).join('')
const task=decode(1,raw(5))
const log={address,topics:['0xa872bbf110cdadbd1aafd92f17e9d3d92608b2519a3a669259b046ee74d9ab70','0x'+word(1),'0x'+word(11),'0x'+word(12)],
  data:'0x'+word(4975000)+word(25000),transactionHash:'0x'+word(4)}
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
test('RPC matches ids and rejects rate limits and the wrong network',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json([{id:1,result:'0x30'},{id:0,result:'0x1'}]))
  assert.deepEqual(await batch('mock',[['a',[]],['b',[]]]),['0x1','0x30'])
  await assert.rejects(snapshot('mock'),/Base mainnet/)
  mock.mock.mockImplementation(async()=>new Response(null,{status:429}))
  await assert.rejects(snapshot('mock'),/429/)
})
