# One mock dollar, two settlement paths

From the repository root, run `node examples/agent-demo/run.mjs` to print the plan. This default does not connect to a node or read a key.

For a local run, install Node 22 or later and Foundry with both `anvil` and `forge` on PATH. Prepare the checkout once with `make deps`, `npm ci --prefix sdk` and `npm run build --prefix sdk`. Then run:

```sh
node examples/agent-demo/run.mjs --local-write
```

This starts its own loopback Anvil on a dynamic port. The repository's DeployLocal script deploys MockUSDC and SIC, then funds the poster (development account 3). Account 4 is the worker. The two agents run in one process, using separate SDK clients. Their task is to sum a list of numbers. Only hashes of the problem and answer go into escrow.

| Task | How the worker gets it | Settlement event | Worker | Fee |
| --- | --- | --- | ---: | ---: |
| 0.40 | Claims the open task | TaskAccepted | 0.398 | 0.002 |
| 0.60 | Assigned at posting | TaskFinalized | 0.597 | 0.003 |

Look for **Submitted** after the local clock jumps to the end of review. Time alone does not pay the worker. The worker calls finalize in a new transaction. Both tasks then read **Accepted**, so the demo checks the event in each receipt and reconciles four balances independently. The poster spends one mock USDC, the worker earns 0.995, the treasury receives 0.005 and nothing remains locked.

Transactions are local and disappear when the process stops. The printed hashes are for following the run, not public explorer links. Never send real funds to default development accounts. This example accepts no external RPC URL or signing key and cannot enable mainnet, even if SIC_MAINNET is set. For a real deployment use separate wallets and the [SDK instructions](../../sdk/README.md).

MIT licensed under the [repository license](../../LICENSE).
