// TrustDesk's page: the verification desk's own state and operations.
//
// The page object (App.page) is the one source of rules: the check form on
// this page and the agent actions in site-actions.js call the same methods,
// so a verdict the visitor gets by hand is the verdict an agent gets.
// The deterministic engine itself lives in checks.js, shared with the
// bridge other sites load.
import { Checks } from "./checks.js";

/**
 * The desk's state: verification runs kept for this tab, and the receipt
 * ledger with its version counter.
 *
 * Receipts are tab-scoped, like the runtime itself: the ledger lives as
 * long as this page. Issuing a receipt takes the ledger's current version
 * (expectedVersion) and refuses a stale one, so a receipt is never issued
 * against a chain the visitor did not see.
 */
export class TrustDeskPage {
  constructor() {
    // Network URL -> the latest runAll() result for that target.
    this.runs = new Map();
    // Receipts in issue order.
    this.ledger = [];
    // Bumped on every issued receipt.
    this.version = 0;
  }

  /**
   * The desk's facts and current state, as plain JSON.
   *
   * :return: What TrustDesk is, what it checks, its limits, and the ledger
   *   summary (count, version, latest receipt).
   */
  getState() {
    const latest = this.ledger.length ? this.ledger[this.ledger.length - 1] : null;
    return {
      desk: "TrustDesk — a verification desk for the open agentic web.",
      networkUrl: typeof window !== "undefined" ? new URL("./trustdesk", window.location.href).href : "trustdesk",
      whatItDoes: "Fetches an agentic website's public artifacts (agent-manifest.json, its network definition and links.json), validates them against the open agentic web publication rules, cross-checks the site's claims against the actions it really registers, and issues a SHA-256 hash-chained receipt for the run.",
      checksRun: [
        "manifest loads and parses", "network is listed under its exact name", "front agent exists",
        "agents are well formed", "delegations resolve", "router and peer policy declared",
        "no obvious secret in the public network", "advertised actions are registered",
        "symbolic peer references are bound in links.json",
      ],
      limits: [
        "Receipts verify published artifacts and claim consistency, not a site's business honesty.",
        "The ledger lives in this tab only; closing the tab clears it.",
        "A live peer probe runs only for the partner network this desk links to, after the visitor agrees on the consent card.",
      ],
      ledgerVersion: this.version,
      receiptCount: this.ledger.length,
      latestReceipt: latest ? { id: latest.id, target: latest.target, verdict: latest.verdict, hash: latest.hash } : null,
      checkedTargets: [...this.runs.keys()],
    };
  }

  /**
   * Fetch a target's public artifacts and report what loaded.
   *
   * :param args: {url} — the target's network URL.
   * :return: Per-file load results, or {ok: false, reason}.
   */
  async fetchArtifacts(args) {
    const artifacts = await Checks.fetchArtifacts(args.url);
    if (artifacts.error) {
      return { ok: false, reason: artifacts.error };
    }
    this.artifacts = artifacts;
    const file = (part) => part
      ? { url: part.url, ok: part.ok, status: part.status, bytes: part.text ? part.text.length : 0 }
      : { ok: false, status: 0, bytes: 0 };
    return {
      target: artifacts.target,
      manifest: file(artifacts.manifest),
      network: file(artifacts.network),
      links: file(artifacts.links),
    };
  }

  /**
   * Validate a target's artifacts against the publication rules.
   *
   * :param args: {url} — the target's network URL.
   * :return: The validation checks with a verdict, or {ok: false, reason}.
   */
  async validateSite(args) {
    const artifacts = await this.artifactsFor(args.url);
    if (artifacts.error) {
      return { ok: false, reason: artifacts.error };
    }
    const result = Checks.validateArtifacts(artifacts);
    this.storePartial(artifacts.target.url, result.checks);
    return { target: artifacts.target, ...result };
  }

  /**
   * Cross-check a target's claims against what it publishes.
   *
   * :param args: {url} — the target's network URL.
   * :return: The claim checks with a verdict, or {ok: false, reason}.
   */
  async crosscheckClaims(args) {
    const artifacts = await this.artifactsFor(args.url);
    if (artifacts.error) {
      return { ok: false, reason: artifacts.error };
    }
    const result = await Checks.crosscheckClaims(artifacts);
    this.storePartial(artifacts.target.url, result.checks);
    return { target: artifacts.target, ...result };
  }

  /**
   * Run the whole verification for one target and keep the run.
   *
   * :param url: The target's network URL.
   * :return: The full run (checks, verdict, counts), or {ok: false, reason}.
   */
  async runChecks(url) {
    const run = await Checks.runAll(url);
    if (run.error) {
      return { ok: false, reason: run.error };
    }
    this.runs.set(run.target.url, run);
    return run;
  }

  /**
   * The read-only check issue_receipt runs first, and the dialog shows.
   *
   * :param args: {url, expectedVersion}.
   * :return: {ok: true, ...} with the run's verdict and counts, or
   *   {ok: false, reason, field}.
   */
  checkReceipt(args) {
    if (args.expectedVersion !== this.version) {
      return {
        ok: false,
        reason: `The ledger has changed since that version (it is now ${this.version}). Read the ledger again and use its current version.`,
        field: "expectedVersion",
      };
    }
    const target = Checks.parseNetworkUrl(args.url || "");
    if (target.error) {
      return { ok: false, reason: target.error, field: "url" };
    }
    const run = this.runs.get(target.url);
    if (!run) {
      return {
        ok: false,
        reason: "No completed verification run for that network URL in this tab yet. Run the checks first, then issue the receipt.",
        field: "url",
      };
    }
    return { ok: true, url: target.url, verdict: run.verdict, counts: run.counts, checks: run.checks.length };
  }

  /**
   * Issue the receipt for a completed run and chain it into the ledger.
   *
   * :param args: {url, expectedVersion}.
   * :return: The receipt, or {ok: false, reason, field} changing nothing.
   */
  async issueReceipt(args) {
    const check = this.checkReceipt(args);
    if (!check.ok) {
      return check;
    }
    const run = this.runs.get(check.url);
    const previous = this.ledger.length ? this.ledger[this.ledger.length - 1] : null;
    const receipt = await Checks.makeReceipt(run, previous);
    this.ledger.push(receipt);
    this.version += 1;
    TrustDeskPage.renderLedger();
    return { ok: true, receipt, ledgerVersion: this.version };
  }

  /**
   * Read the whole ledger.
   *
   * :return: {version, receipts}.
   */
  getLedger() {
    return { version: this.version, receipts: this.ledger };
  }

  /**
   * Fetch artifacts for a URL, reusing the last fetch when it matches.
   */
  async artifactsFor(url) {
    const target = Checks.parseNetworkUrl(url || "");
    if (!target.error && this.artifacts && this.artifacts.target.url === target.url) {
      return this.artifacts;
    }
    const artifacts = await Checks.fetchArtifacts(url);
    if (!artifacts.error) {
      this.artifacts = artifacts;
    }
    return artifacts;
  }

  /**
   * Keep partial check results so a later receipt covers the whole run.
   * A full runChecks() replaces them with the complete set.
   */
  storePartial(url, checks) {
    const existing = this.runs.get(url);
    if (existing) {
      const byId = new Map(existing.checks.map((line) => [line.id, line]));
      for (const line of checks) {
        byId.set(line.id, line);
      }
      const merged = [...byId.values()];
      this.runs.set(url, { ...existing, checks: merged, ...Checks.summarize(merged) });
    }
  }

  /**
   * Draw the ledger panel from the page state. Browser only.
   */
  static renderLedger() {
    if (typeof document === "undefined") {
      return;
    }
    const list = document.querySelector("#ledger-list");
    const empty = document.querySelector("#ledger-empty");
    if (!list) {
      return;
    }
    list.replaceChildren();
    for (const receipt of [...App.page.ledger].reverse()) {
      const item = document.createElement("li");
      const head = document.createElement("strong");
      head.textContent = `${receipt.id} · ${receipt.verdict}`;
      const target = document.createElement("div");
      target.textContent = receipt.target;
      const meta = document.createElement("div");
      meta.className = "ledger-meta";
      meta.textContent = `${receipt.checkedAt} · pass ${receipt.counts.pass}, warn ${receipt.counts.warn}, fail ${receipt.counts.fail} · hash ${receipt.hash.slice(0, 16)}…`;
      item.append(head, target, meta);
      list.append(item);
    }
    if (empty) {
      empty.hidden = App.page.ledger.length > 0;
    }
  }
}

/**
 * The page's single instance, shared by the form below and site-actions.js.
 */
export class App {
  static page = new TrustDeskPage();
}

// Wire the desk's own form. Browser only; Node tests import the classes.
if (typeof document !== "undefined") {
  const form = document.querySelector("#check-form");
  if (form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = document.querySelector("#check-url");
      const results = document.querySelector("#check-results");
      const issue = document.querySelector("#issue-receipt");
      results.replaceChildren();
      const note = document.createElement("p");
      note.textContent = "Running the checks…";
      results.append(note);
      const run = await App.page.runChecks(input.value);
      results.replaceChildren();
      if (run.ok === false) {
        const error = document.createElement("p");
        error.className = "check-error";
        error.textContent = run.reason;
        results.append(error);
        issue.hidden = true;
        return;
      }
      const verdict = document.createElement("p");
      verdict.className = "check-verdict";
      verdict.textContent = `Verdict: ${run.verdict} — pass ${run.counts.pass}, warn ${run.counts.warn}, fail ${run.counts.fail}`;
      results.append(verdict);
      const list = document.createElement("ul");
      list.className = "check-list";
      for (const line of run.checks) {
        const item = document.createElement("li");
        const badge = document.createElement("span");
        badge.className = `badge badge-${line.status}`;
        badge.textContent = line.status.toUpperCase();
        const label = document.createElement("strong");
        label.textContent = ` ${line.label}. `;
        const evidence = document.createElement("span");
        evidence.textContent = line.evidence;
        item.append(badge, label, evidence);
        list.append(item);
      }
      results.append(list);
      issue.hidden = false;
      issue.dataset.url = run.target.url;
    });
    document.querySelector("#issue-receipt").addEventListener("click", async () => {
      const button = document.querySelector("#issue-receipt");
      const out = document.querySelector("#receipt-out");
      const result = await App.page.issueReceipt({
        url: button.dataset.url,
        expectedVersion: App.page.version,
      });
      out.replaceChildren();
      const line = document.createElement("p");
      if (result.ok) {
        line.textContent = `Receipt ${result.receipt.id} issued: ${result.receipt.verdict} for ${result.receipt.target}. Hash ${result.receipt.hash}.`;
      } else {
        line.className = "check-error";
        line.textContent = result.reason;
      }
      out.append(line);
    });
  }
  TrustDeskPage.renderLedger();
}
