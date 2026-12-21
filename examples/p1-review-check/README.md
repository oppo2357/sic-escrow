# A valid hash can still commit to the wrong answer

Local poster-side experiment for [SIC #111](https://github.com/siccfo/sic-escrow/issues/111).
The one-cent-short result has a valid SIC digest of its own. It still fails
because the poster recomputes the total from its original CSV using BigInt.
Only an exact match reaches the review callback. The callback counts calls.
It has no signer, RPC client, model key, or payment capability.

From this directory with Node 24 and npm:

    npm ci --ignore-scripts --no-audit --no-fund
    npm test

Seven tests exercise a LangGraph conditional edge and the published
sic-escrow-mcp hashPayload helper. Six negative cases must reach zero callbacks.
The fixture uses a single cents column, a fixed JSON field order and exact
UTF-8 bytes. In a full integration the submitted digest would come from
the contract read. Here it is synthetic. No transaction path is implemented.
