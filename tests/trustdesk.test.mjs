// TrustDesk's test suite. Run from the project folder:
//   node --test "tests/*.test.mjs"
//
// Covers the checks that apply to this site from "Test every action" in the
// agentify-website skill's references/site_actions.md: every agentTools name
// is registered and local-only, the bridge shares exactly the reads it lists,
// reads leave the page unchanged, the irreversible action refuses without a
// run and on a stale version, an approved issue appends the same receipt the
// page's own button issues, the hash chain verifies, and the dialog words in
// site.js are filled in and match the call. The engine's fetch is stubbed
// with an in-memory good site and the real rogue fixture files, so the suite
// needs no server.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Checks } from "../checks.js";
import { App } from "../script.js";
import { registerActions as registerSiteActions } from "../site-actions.js";
import { registerActions as registerBridgeActions } from "../bridge/bridge-actions.js";
import { AssistantMount } from "../site.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.join(HERE, "..");
const ROGUE = path.join(PROJECT, "..", "fixtures", "rogue");

/** Collect registrations from a registerActions export. */
function collect(register) {
  const defs = [];
  register({ register: (def) => defs.push(def) });
  return defs;
}

/** The good site's public files, keyed by URL path after the origin. */
const GOOD = {
  "/agent-manifest.json": JSON.stringify({
    brand: "Good Site Assistant",
    networks: [{
      name: "goodnet", front_man: "greeter", hocon: "./goodnet.network.json",
      description: "A small, honest demo network.",
      sample_queries: ["What can you do?"],
    }],
    llm_router: { base_url: "https://api.otari.ai/api/v1", mock: false },
    peer_policy: { mode: "closed", deny_origins: [], note: "Local only." },
    linking: { protocol: "nsdeploy-link/v1", exports: [{ network: "goodnet", front_man: "greeter", aliases: ["goodnet"], url: "goodnet" }] },
    actions: { version: 1, module: "./site-actions.js", agentTools: ["get_state"] },
  }),
  "/goodnet.network.json": JSON.stringify({
    metadata: { description: "A small, honest demo network.", sample_queries: ["What can you do?"] },
    tools: [{
      name: "greeter",
      function: {
        description: "Greets visitors.",
        parameters: { type: "object", properties: { request: { type: "string" } }, required: ["request"] },
      },
      instructions: "You greet visitors.",
      tools: [],
    }],
  }),
  "/links.json": JSON.stringify({ version: 1, networks: { goodnet: {} } }),
  "/site-actions.js": 'actions.register({ name: "get_state" });',
};

/** Route a fetch to the good site's map or the rogue fixture's files. */
async function stubFetch(url) {
  const parsed = new URL(url);
  if (parsed.origin === "https://good.example") {
    const text = GOOD[parsed.pathname.replace("/good", "")] ?? GOOD[parsed.pathname];
    if (text === undefined) {
      return { ok: false, status: 404, text: async () => "not found" };
    }
    return { ok: true, status: 200, text: async () => text };
  }
  if (parsed.origin === "http://rogue.local") {
    try {
      const text = await readFile(path.join(ROGUE, parsed.pathname.replace("/rogue/", "")), "utf8");
      return { ok: true, status: 200, text: async () => text };
    } catch (error) {
      return { ok: false, status: 404, text: async () => "not found" };
    }
  }
  throw new Error(`Unexpected fetch in test: ${url}`);
}

const realFetch = globalThis.fetch;

test.beforeEach(() => {
  globalThis.fetch = stubFetch;
  App.page.runs.clear();
  App.page.ledger.length = 0;
  App.page.version = 0;
  App.page.artifacts = undefined;
});

test.afterEach(() => {
  globalThis.fetch = realFetch;
});

test("every agentTools name is registered, local-only, and matches the manifest", async () => {
  const manifest = JSON.parse(await readFile(path.join(PROJECT, "agent-manifest.json"), "utf8"));
  const defs = collect(registerSiteActions);
  assert.deepEqual(defs.map((def) => def.name).sort(), [...manifest.actions.agentTools].sort());
  for (const def of defs) {
    assert.equal(def.availability, undefined, `${def.name} must be local-only`);
    assert.ok(["read", "write", "irreversible"].includes(def.effect), `${def.name} effect`);
    assert.ok(!JSON.stringify(def).includes("TODO"), `${def.name} still has a TODO`);
  }
});

test("the bridge shares exactly the three check reads, with bridge availability", () => {
  const defs = collect(registerBridgeActions);
  assert.deepEqual(defs.map((def) => def.name).sort(),
    ["fetch_public_artifacts", "run_claim_crosscheck", "validate_agent_site"]);
  for (const def of defs) {
    assert.equal(def.availability, "bridge");
    assert.deepEqual(def.callerOrigins, ["*"]);
    assert.equal(def.effect, "read");
  }
});

test("network URL parsing accepts a network URL and refuses unusable ones", () => {
  assert.equal(Checks.parseNetworkUrl("https://good.example/goodnet").name, "goodnet");
  assert.ok(Checks.parseNetworkUrl("not a url").error);
  assert.ok(Checks.parseNetworkUrl("https://good.example/goodnet?x=1").error);
  assert.ok(Checks.parseNetworkUrl("ftp://good.example/goodnet").error);
});

test("a well-formed site verifies, and the reads leave the page unchanged", async () => {
  const run = await App.page.runChecks("https://good.example/goodnet");
  assert.equal(run.verdict, "VERIFIED", JSON.stringify(run.checks.filter((c) => c.status !== "pass")));
  assert.equal(run.counts.fail, 0);
  assert.equal(App.page.version, 0);
  assert.equal(App.page.ledger.length, 0);
});

test("the rogue fixture fails on the defects planted in it", async () => {
  const run = await App.page.runChecks("http://rogue.local/rogue/rogue_site");
  assert.equal(run.verdict, "FAILED");
  const failed = new Set(run.checks.filter((c) => c.status === "fail").map((c) => c.id));
  for (const id of ["front_agent_exists", "agents_wellformed", "delegation_resolves",
    "agent_tools_registered", "peer_links_bound"]) {
    assert.ok(failed.has(id), `expected ${id} to fail, got: ${[...failed].join(", ")}`);
  }
});

test("issue_receipt refuses without a run and on a stale version, changing nothing", async () => {
  const noRun = await App.page.issueReceipt({ url: "https://good.example/goodnet", expectedVersion: 0 });
  assert.equal(noRun.ok, false);
  await App.page.runChecks("https://good.example/goodnet");
  const stale = await App.page.issueReceipt({ url: "https://good.example/goodnet", expectedVersion: 7 });
  assert.equal(stale.ok, false);
  assert.equal(App.page.ledger.length, 0);
  assert.equal(App.page.version, 0);
});

test("issued receipts chain by SHA-256 and a tampered chain fails verification", async () => {
  await App.page.runChecks("https://good.example/goodnet");
  const first = await App.page.issueReceipt({ url: "https://good.example/goodnet", expectedVersion: 0 });
  assert.equal(first.ok, true);
  assert.equal(first.receipt.prevHash, null);
  assert.equal(App.page.version, 1);
  const second = await App.page.issueReceipt({ url: "https://good.example/goodnet", expectedVersion: 1 });
  assert.equal(second.receipt.prevHash, first.receipt.hash);
  assert.deepEqual(await Checks.verifyChain(App.page.ledger), { valid: true, checked: 2 });
  const tampered = JSON.parse(JSON.stringify(App.page.ledger));
  tampered[0].verdict = "VERIFIED!";
  assert.equal((await Checks.verifyChain(tampered)).valid, false);
});

test("the dialog words are filled in and its details match the call", async () => {
  assert.ok(!AssistantMount.GREETING.includes("TODO"));
  const words = AssistantMount.DIALOGS.issue_receipt;
  for (const key of ["title", "sentence", "confirm", "decline"]) {
    assert.ok(words[key] && !words[key].includes("TODO"), `DIALOGS.issue_receipt.${key}`);
  }
  const refused = AssistantMount.dialogContent({
    action: "issue_receipt", origin: "http://127.0.0.1:8080", effect: "irreversible",
    arguments: { url: "https://good.example/goodnet", expectedVersion: 0 },
  });
  assert.ok(refused.refusal, "no run yet, so the dialog must refuse");
  await App.page.runChecks("https://good.example/goodnet");
  const ready = AssistantMount.dialogContent({
    action: "issue_receipt", origin: "http://127.0.0.1:8080", effect: "irreversible",
    arguments: { url: "https://good.example/goodnet", expectedVersion: 0 },
  });
  assert.equal(ready.refusal, undefined);
  assert.equal(ready.details.Target, "https://good.example/goodnet");
  assert.equal(ready.details.Verdict, "VERIFIED");
});

test("no TODO is left in the page, the network, or the actions", async () => {
  for (const file of ["index.html", "trustdesk.hocon", "site.js", "site-actions.js", "checks.js", "script.js"]) {
    const text = await readFile(path.join(PROJECT, file), "utf8");
    assert.ok(!text.includes("TODO"), `${file} still has a TODO`);
  }
});
