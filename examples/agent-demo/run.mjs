// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { once } from "node:events";

const root = new URL("../../", import.meta.url);
const args = process.argv.slice(2);
if (args.length === 0) {
  console.log("Dry run. No connections or writes. --local-write starts a fresh Anvil only.");
  console.log("Poster posts 0.40 → worker claims and submits → poster accepts.");
  console.log("Poster assigns 0.60 → worker submits → advance local time → worker finalizes.");
  process.exit(0);
}
if (args.length !== 1 || args[0] !== "--local-write") {
  console.error("Expected no arguments or --local-write. No custom networks.");
  process.exit(2);
}

// Only public Anvil development accounts. No external endpoint or signer input.
const require = createRequire(new URL("sdk/package.json", root));
const { mnemonicToAccount } = require("viem/accounts");
const { bytesToHex, parseEventLogs, createPublicClient, http, formatUnits } = require("viem");
const { createSicClient, hashPayload } = await import("../../sdk/dist/client.js");
const { sicEscrowAbi } = await import("../../sdk/dist/abi.js");
function devKey(addressIndex) {
  const account = mnemonicToAccount("test ".repeat(11) + "junk", { addressIndex });
  return bytesToHex(account.getHdKey().privateKey);
}
const childEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1" };
let step = "start Anvil";
const node = spawn("anvil", ["--host","127.0.0.1","--port","0","--chain-id","31337"],
  { cwd: root, env: childEnv, stdio: ["ignore","pipe","ignore"] });
const closed = once(node, "close");
try {
  // Never forward the startup banner, which contains development keys.
  const listening = new Promise(resolve => {
    let buffer = "";
    node.stdout.on("data", chunk => {
      buffer = (buffer + chunk).slice(-4096);
      const match = buffer.match(/Listening on (127\.0\.0\.1:\d+)\s/);
      if (match) resolve("http://" + match[1]);
    });
  });
  const timeout = new Promise((_,reject) => setTimeout(reject,10000).unref());
  const rpcUrl = await Promise.race([listening, timeout, closed.then(()=>{throw Error()})]);
  const rpc = createPublicClient({ transport: http(rpcUrl), cacheTime: 0 });
  assert.equal(await rpc.getChainId(), 31337);
  step = "DeployLocal (check make deps and forge build)";
  const output = execFileSync("forge",["script","script/DeployLocal.s.sol:DeployLocal",
    "--rpc-url",rpcUrl,"--broadcast","--non-interactive"],{
    cwd:root, env:{...childEnv,PRIVATE_KEY:devKey(0)},encoding:"utf8",stdio:"pipe",timeout:120000
  });
  const escrow = output.match(/\bESCROW\s+(0x[\da-f]{40})/i)?.[1];
  const usdc = output.match(/\bUSDC\s+(0x[\da-f]{40})/i)?.[1];
  assert.ok(escrow && usdc);
  step = "connect SDK";
  const connect = i => createSicClient({rpcUrl, escrow, usdc, privateKey:devKey(i)});
  const poster = await connect(3), worker = await connect(4);
  const config = await poster.readConfig();
  assert.notEqual(poster.account, worker.account);
  assert.equal(config.chainId, 31337);
  assert.equal(config.feeBps, 50);
  console.log("Anvil 31337", config.version, "mock USDC", usdc, "escrow", escrow);
  const balances = () => Promise.all([poster.account, worker.account, config.feeRecipient, escrow]
    .map(a=>poster.balanceOf(a)));
  async function run(amount, timed) {
    const before = await balances();
    const input = timed ? [3,4,4,5,7,8] : [3,4,4];
    const spec = "Sum the following integers: " + input.join(", ");
    const result = String(input.reduce((a,b)=>a+b,0));
    const deadline = (await rpc.getBlock()).timestamp + 86400n;
    step = timed ? "postAndAssign" : "postTask";
    const post = timed ? await poster.postAndAssign(amount,deadline,spec,worker.account)
                       : await poster.postTask(amount,deadline,spec);
    const id = post.taskId;
    async function verify(tx, status) {
      const task = await poster.readTask(id);
      assert.equal(task.statusName,status);
      assert.equal(task.specHash,hashPayload(spec));
      assert.equal(task.amount,status==="Accepted" ? 0n : amount);
      if (status!=="Open") assert.equal(task.worker.toLowerCase(),worker.account.toLowerCase());
      if (status==="Submitted" || status==="Accepted") assert.equal(task.resultHash,hashPayload(result));
      console.log("#"+id, step, status, tx.hash);
      return task;
    }
    await verify(post,timed?"Assigned":"Open");
    if (!timed) {
      step = "claimTask";
      await verify(await worker.claimTask(id),"Assigned");
    }
    step = "submitResult";
    const submitted = await verify(await worker.submitResult(id,result),"Submitted");
    if (timed) {
      step = "move local clock";
      const boundary = submitted.submittedAt + config.reviewWindow;
      await rpc.request({method:"evm_setNextBlockTimestamp",params:[Number(boundary)]});
      await rpc.request({method:"evm_mine"});
      assert.equal((await rpc.getBlock()).timestamp,boundary);
      console.log("Review window elapsed. Still", (await worker.readTask(id)).statusName);
    }
    step = timed ? "finalizeTask" : "acceptTask";
    const tx = timed ? await worker.finalizeTask(id) : await poster.acceptTask(id);
    await verify(tx,"Accepted");
    const receipt = await rpc.getTransactionReceipt({hash:tx.hash});
    const eventName = timed ? "TaskFinalized" : "TaskAccepted";
    const events = parseEventLogs({abi:sicEscrowAbi,eventName,
      logs:receipt.logs.filter(l=>l.address.toLowerCase()===escrow.toLowerCase())});
    assert.equal(events.length,1);
    const {taskId,workerNet,fee} = events[0].args;
    assert.equal(taskId,id);
    assert.equal(fee,amount*50n/10000n);
    assert.equal(workerNet+fee,amount);
    const change = (await balances()).map((n,i)=>n-before[i]);
    assert.deepEqual(change,[-amount,workerNet,fee,0n]);
    assert.equal((await poster.readConfig()).totalEscrowed,0n);
    console.log(eventName,"poster / worker / treasury / escrow",change.map(n=>formatUnits(n,6)).join(" / "));
  }
  await run(400000n,false);
  await run(600000n,true);
} catch {
  console.error("Stopped at",step,"(raw subprocess and wallet errors suppressed).");
  process.exitCode = 1;
} finally {
  if (node.exitCode===null) node.kill();
  await closed.catch(()=>{});
}
