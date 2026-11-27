**TrustDesk — the verification desk for the open agentic web**

Before you let your agents transact with an unknown agentic website, send it to TrustDesk. The desk's agent network inspects the site's published artifacts, checks its claims against its own network definition, probes a linked partner live with the visitor's consent, and issues a SHA-256 hash-chained verification receipt — a verdict other agents can re-check.

**What it does**

TrustDesk fetches a target site's public artifacts (`agent-manifest.json`, its resolved network definition, and `links.json`), then runs deterministic checks: the artifacts load cross-origin and parse, the network is listed under its exact name, the named front agent really exists, every agent is well formed, every delegation resolves, a router and a peer policy are declared, no credential-shaped string sits in the public network file, the actions the manifest advertises are really registered in the site's public actions module, and symbolic peer references are bound in `links.json`. The verdict is VERIFIED, WARNINGS, or FAILED, with one evidence line per check. Issuing a receipt appends it to the on-page ledger, chained by SHA-256 to the previous receipt.

**Two ways to use it**

The desk page works with no AI key at all: paste a network URL into the check form and read the verdict. Connect a key in the assistant's AI model settings and the `trust_desk` agent network runs the same checks conversationally, delegating to its specialists (`site_inspector`, `claim_checker`, `peer_prober`, `receipt_writer`).

**Call TrustDesk from your own site**

Add its network URL to one of your agents' tools:

```json
"tools": [
  "https://ghea12.github.io/trustdesk/trustdesk"
]
```

The desk shares its three check actions (`fetch_public_artifacts`, `validate_agent_site`, `run_claim_crosscheck`) openly through its bridge, because they return only what the named target itself publishes. The receipt ledger is page state and is not shared.

**Run it locally**

```shell
node <agentify-website skill>/scripts/build_network.mjs trustdesk.hocon --manifest agent-manifest.json
node <agentify-website skill>/scripts/serve_site.mjs . --port 8080
node --test "tests/*.test.mjs"
```

**Honest limits**

Receipts verify published artifacts and claim consistency, not a site's business honesty. Everything is tab-scoped: the ledger clears when the tab closes. A live peer probe runs only for the partner network the desk links to, after the visitor agrees on the consent card. A visitor with no LLM key cannot chat with the desk's agents; the no-key check form keeps the core value usable regardless.

**Before hosting**

The partner binding is live: `trustdesk.hocon`'s `link_labels` and `peer_prober`'s tools point at the RungLab Trust & MCP Hygiene Peer (`https://agentic.runglab.dev/runglab_trust_peer`), an independent trust-verification site, and the manifest's `allowed_peers` lists its origin. The pairing was verified with `check_partner.mjs` from this site's origin on 2026-11-27 (the peer's open policy admits `https://ghea12.github.io`). During local development the binding pointed at the starter repo's Tidewhistle Guesthouse example on `http://localhost:8081`; that pairing was verified locally in both directions. The published network URL is the folder holding `agent-manifest.json`, then the network name: `https://ghea12.github.io/trustdesk/trustdesk`.
