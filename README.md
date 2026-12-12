# SIC task ledger

Serve this directory with `python -m http.server 8080` and open http://localhost:8080/.
To publish, copy index.html, style.css, chain.mjs, board.mjs and LICENSE into the publishing folder of a GitHub Pages branch. Select that branch under Settings → Pages. No build, API key, backend or wallet is needed.

The page reads Base on load or refresh. RPC settings accept a CORS-enabled HTTPS provider. Failed snapshots fall back to PublicNode and Base. A failed refresh leaves the previous block labeled. There is no polling. Providers receive the browser IP and public chain queries.

## Reading the ledger

Refresh uses the last applied endpoint. Editing the field alone does not switch providers. Default restores the public endpoint immediately. Relative deadlines use your device clock and update every 15 seconds while visible. Status and amounts stay pinned to the displayed block until the next successful refresh.

Expand a row to see the full addresses, spec hash, UTC deadline and explorer links. Escrow is the amount still held. Paid is the worker's net transfer. A dash means no confirmed amount. The totals cover the entire snapshot, independent of the status filter.

A snapshot checks chain 8453 and SICEscrow-0.3.0 and reads up to 10,000 tasks in batches of 40 pinned to one block. For the newest 20 tasks, posting links use TaskPosted logs near the estimated posting block and require matching id, poster and spec hash. Timing changes or provider history limits can hide a link. In that case open the contract and enter the task id in getTask.

The first four settlement blocks are lookup hints only. All amounts come from RPC. Newer settlements use a recent 10,000-block window. If a receipt is missing, expand that row and choose **Search archive**. This binary search needs historical eth_call support. A provider without history can still serve current state. Use a different endpoint if needed.

Archive searches on the built-in endpoints use Base for historical state and PublicNode for the final log lookup. A custom archive endpoint handles both reads when it supplied the snapshot. A missing task before its posting block is expected. Provider failures leave the receipt unavailable.

## Check

For a manual check, edit the endpoint without applying it and click Refresh. The original provider should still be used. Expand a row near its deadline and leave it open. The time label should change without another RPC request or closing the row.

Run `node --test test.mjs` with Node 22+. For a live check, expand #1 and compare its BaseScan receipt (0.995 USDC paid, 0.005 fee) with the zero remaining escrow. Tasks #2–4 each show 4.975 USDC paid through finalization. Filter by Open, then restore All tasks. Test a failing provider and confirm the fallback hostname appears.

MIT license.
