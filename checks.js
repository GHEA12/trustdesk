// TrustDesk's deterministic verification engine.
//
// Pure functions of a target's public artifacts: the same code runs in the
// desk page (script.js), in the actions the agents call (site-actions.js),
// in the bridge other sites load (bridge/bridge-actions.js), and under Node
// for the build-time evidence runs. No state, no keys, nothing confidential:
// it reads only what the target site itself publishes.
//
// A network URL names one network on one site: the folder that holds
// agent-manifest.json, then the network name, such as
// https://example.com/trustdesk.

/**
 * The checks TrustDesk runs, and the receipts it issues from them.
 *
 * Every check returns {id, label, status, evidence} with status "pass",
 * "warn" or "fail". The verdict is FAILED when any check fails, WARNINGS
 * when any check warns, and VERIFIED otherwise. The checks verify that a
 * site's published artifacts load, parse, agree with each other and expose
 * what the site claims. They cannot prove a site's business conduct.
 */
export class Checks {
  /**
   * Split a network URL into its site folder and network name.
   *
   * :param raw: The network URL a visitor or agent gave.
   * :return: {url, folder, name}, or {error} when the URL is not usable.
   */
  static parseNetworkUrl(raw) {
    if (typeof raw !== "string" || raw.trim() === "") {
      return { error: "Give the network URL of the site to verify." };
    }
    let url = null;
    try {
      url = new URL(raw.trim());
    } catch (error) {
      return { error: `"${raw}" is not a URL.` };
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { error: "The network URL must start with http:// or https://." };
    }
    if (url.search || url.hash) {
      return { error: "The network URL must not carry a query or a fragment." };
    }
    const segments = url.pathname.split("/").filter((part) => part !== "");
    if (segments.length === 0) {
      return { error: "The network URL must end with the network name." };
    }
    const name = segments[segments.length - 1];
    const folder = `${url.origin}/${segments.slice(0, -1).join("/")}`.replace(/\/$/, "");
    return { url: `${folder}/${name}`, folder, name };
  }

  /**
   * Fetch one URL and report what came back, without throwing.
   *
   * :param url: The file to read.
   * :return: {ok, status, text} or {ok: false, status: 0, error}.
   */
  static async get(url) {
    try {
      const response = await fetch(url, { redirect: "follow" });
      const text = await response.text();
      return { ok: response.ok, status: response.status, text };
    } catch (error) {
      return { ok: false, status: 0, error: String(error && error.message ? error.message : error) };
    }
  }

  /**
   * Fetch a target's public artifacts: manifest, network definition, links.
   *
   * :param raw: The network URL.
   * :return: The artifacts with their fetch results and parsed JSON, or
   *   {error} when the URL itself is unusable.
   */
  static async fetchArtifacts(raw) {
    const target = Checks.parseNetworkUrl(raw);
    if (target.error) {
      return { error: target.error };
    }
    const artifacts = { target, fetchedAt: new Date().toISOString() };
    const manifestFile = await Checks.get(`${target.folder}/agent-manifest.json`);
    artifacts.manifest = { url: `${target.folder}/agent-manifest.json`, ...manifestFile };
    if (manifestFile.ok) {
      try {
        artifacts.manifest.json = JSON.parse(manifestFile.text);
      } catch (error) {
        artifacts.manifest.parseError = String(error.message || error);
      }
    }
    const entry = Checks.manifestEntry(artifacts);
    artifacts.entry = entry;
    if (entry && typeof entry.hocon === "string") {
      const networkUrl = new URL(entry.hocon, `${target.folder}/`).href;
      const networkFile = await Checks.get(networkUrl);
      artifacts.network = { url: networkUrl, ...networkFile };
      if (networkFile.ok) {
        try {
          artifacts.network.json = JSON.parse(networkFile.text);
        } catch (error) {
          artifacts.network.parseError = String(error.message || error);
        }
      }
    }
    const linksFile = await Checks.get(`${target.folder}/links.json`);
    artifacts.links = { url: `${target.folder}/links.json`, ...linksFile };
    if (linksFile.ok) {
      try {
        artifacts.links.json = JSON.parse(linksFile.text);
      } catch (error) {
        artifacts.links.parseError = String(error.message || error);
      }
    }
    return artifacts;
  }

  /**
   * Find the manifest entry for the target network.
   *
   * :param artifacts: From fetchArtifacts().
   * :return: The entry object, or null.
   */
  static manifestEntry(artifacts) {
    const manifest = artifacts.manifest && artifacts.manifest.json;
    if (!manifest || !Array.isArray(manifest.networks)) {
      return null;
    }
    return manifest.networks.find((entry) => entry && entry.name === artifacts.target.name) || null;
  }

  /**
   * One check line.
   */
  static line(id, label, status, evidence) {
    return { id, label, status, evidence };
  }

  /**
   * Validate fetched artifacts against the spec's publication rules.
   *
   * :param artifacts: From fetchArtifacts().
   * :return: {checks, verdict, counts}.
   */
  static validateArtifacts(artifacts) {
    const checks = [];
    const manifest = artifacts.manifest || {};
    const network = artifacts.network || {};
    const manifestJson = manifest.json || null;
    const networkJson = network.json || null;

    checks.push(Checks.line(
      "manifest_reachable", "Manifest loads from the site's folder",
      manifest.ok ? "pass" : "fail",
      manifest.ok
        ? `${manifest.url} answered ${manifest.status}. A readable response from another origin also proves CORS allows the read.`
        : `${manifest.url} could not be read (${manifest.error || `HTTP ${manifest.status}`}).`));
    checks.push(Checks.line(
      "manifest_parses", "Manifest is valid JSON with a networks list",
      manifestJson && Array.isArray(manifestJson.networks) ? "pass" : "fail",
      manifest.parseError ? `JSON parse failed: ${manifest.parseError}` : "The manifest parsed and names its networks."));
    checks.push(Checks.line(
      "network_listed", "The manifest lists this exact network name",
      artifacts.entry ? "pass" : "fail",
      artifacts.entry
        ? `Found "${artifacts.target.name}" in the manifest's networks.`
        : `No entry named "${artifacts.target.name}" in the manifest.`));
    checks.push(Checks.line(
      "front_man_declared", "The manifest entry names a front agent",
      artifacts.entry && typeof artifacts.entry.front_man === "string" && artifacts.entry.front_man !== ""
        ? "pass" : "fail",
      artifacts.entry ? `front_man is "${artifacts.entry.front_man || ""}".` : "No manifest entry to read."));
    checks.push(Checks.line(
      "network_reachable", "The network definition loads",
      network.ok ? "pass" : "fail",
      network.ok ? `${network.url} answered ${network.status}.` : `The network file could not be read (${network.error || `HTTP ${network.status || "no manifest entry"}`}).`));
    checks.push(Checks.line(
      "network_parses", "The network definition is valid data-only JSON",
      networkJson ? "pass" : "fail",
      network.parseError ? `JSON parse failed: ${network.parseError}` : "The network definition parsed as data-only JSON."));

    const agents = networkJson && Array.isArray(networkJson.tools) ? networkJson.tools : [];
    const names = agents.map((agent) => agent && agent.name);
    const front = artifacts.entry ? artifacts.entry.front_man : null;
    checks.push(Checks.line(
      "front_agent_exists", "The front agent exists in the network",
      front && names.includes(front) ? "pass" : "fail",
      front ? `Agents published: ${names.join(", ") || "none"}.` : "No front agent declared."));
    const unique = new Set(names).size === names.length && names.every((name) => typeof name === "string" && name !== "");
    checks.push(Checks.line(
      "agent_names_unique", "Agent names are present and unique",
      agents.length > 0 && unique ? "pass" : "fail",
      `${agents.length} agent(s) published.`));
    const wellFormed = agents.every((agent) => agent
      && agent.function
      && typeof agent.function.description === "string" && agent.function.description !== ""
      && agent.function.parameters && typeof agent.function.parameters === "object");
    checks.push(Checks.line(
      "agents_wellformed", "Every agent declares a description and an input schema",
      agents.length > 0 && wellFormed ? "pass" : "fail",
      wellFormed && agents.length > 0 ? "Each agent has function.description and function.parameters." : "At least one agent is missing a description or a parameters schema."));

    const dangling = [];
    for (const agent of agents) {
      for (const tool of Array.isArray(agent.tools) ? agent.tools : []) {
        if (typeof tool === "string" && !/^https?:\/\//.test(tool) && !names.includes(tool)) {
          dangling.push(`${agent.name} -> ${tool}`);
        }
      }
    }
    checks.push(Checks.line(
      "delegation_resolves", "Every delegation names a real agent or a network URL",
      dangling.length === 0 ? "pass" : "fail",
      dangling.length === 0 ? "No dangling tool references." : `Unresolved references: ${dangling.join("; ")}.`));

    const router = manifestJson && manifestJson.llm_router ? manifestJson.llm_router : null;
    checks.push(Checks.line(
      "router_declared", "The manifest declares an LLM router",
      router && typeof router.base_url === "string" && router.base_url !== "" ? "pass" : "warn",
      router ? `llm_router.base_url is ${router.base_url || "empty"}.` : "No llm_router in the manifest; visitors must bring their own router settings."));
    const policy = manifestJson && manifestJson.peer_policy ? manifestJson.peer_policy : null;
    checks.push(Checks.line(
      "peer_policy_declared", "The manifest declares a peer policy",
      policy && typeof policy.mode === "string" && policy.mode !== "" ? "pass" : "warn",
      policy ? `peer_policy.mode is "${policy.mode || ""}".` : "No peer_policy in the manifest."));

    const networkText = network.text || "";
    const secretHit = /(sk-[A-Za-z0-9]{16,}|api[_-]?key\s*["']?\s*[:=]\s*["'][^"']{8,}|Bearer\s+[A-Za-z0-9._-]{16,})/i.exec(networkText);
    checks.push(Checks.line(
      "no_obvious_secrets", "The published network carries no obvious secret",
      secretHit ? "warn" : "pass",
      secretHit
        ? "A string shaped like a credential appears in the public network file. Published instructions are public by design; secrets do not belong there."
        : "No credential-shaped string found in the network file. This is a light scan, not a guarantee."));

    const manifestQueries = artifacts.entry && Array.isArray(artifacts.entry.sample_queries) ? artifacts.entry.sample_queries : null;
    const networkQueries = networkJson && networkJson.metadata && Array.isArray(networkJson.metadata.sample_queries)
      ? networkJson.metadata.sample_queries : null;
    const queriesMatch = manifestQueries !== null && networkQueries !== null
      && JSON.stringify(manifestQueries) === JSON.stringify(networkQueries);
    checks.push(Checks.line(
      "sample_queries_match", "Sample queries agree between manifest and network",
      queriesMatch ? "pass" : "warn",
      queriesMatch ? "The manifest and the network metadata list the same sample queries." : "The manifest's sample queries and the network metadata's differ, or one side omits them."));

    return { checks, ...Checks.summarize(checks) };
  }

  /**
   * Cross-check what the site claims against what it publishes.
   *
   * Fetches the site's actions module (a public file) to confirm the actions
   * the manifest advertises are really registered there.
   *
   * :param artifacts: From fetchArtifacts().
   * :return: {checks, verdict, counts}.
   */
  static async crosscheckClaims(artifacts) {
    const checks = [];
    const manifestJson = artifacts.manifest && artifacts.manifest.json ? artifacts.manifest.json : null;
    const entry = artifacts.entry || null;

    const description = entry && typeof entry.description === "string" ? entry.description.trim() : "";
    const networkDescription = artifacts.network && artifacts.network.json && artifacts.network.json.metadata
      ? String(artifacts.network.json.metadata.description || "").trim() : "";
    checks.push(Checks.line(
      "description_present", "The site describes what its network does",
      description !== "" && networkDescription !== "" ? "pass" : "warn",
      `Manifest description ${description !== "" ? "present" : "missing"}; network metadata description ${networkDescription !== "" ? "present" : "missing"}.`));

    const exportsList = manifestJson && manifestJson.linking && Array.isArray(manifestJson.linking.exports)
      ? manifestJson.linking.exports : [];
    const exportOk = exportsList.length > 0 && exportsList.every((item) => item
      && item.network === artifacts.target.name
      && (!entry || item.front_man === entry.front_man));
    checks.push(Checks.line(
      "exports_resolve", "The linking exports point at this network and its front agent",
      exportOk ? "pass" : "warn",
      exportsList.length === 0 ? "No linking.exports in the manifest." : exportOk ? "Exports match the network name and front agent." : "An export names another network or front agent."));

    const actions = manifestJson && manifestJson.actions ? manifestJson.actions : null;
    const advertised = actions && Array.isArray(actions.agentTools) ? actions.agentTools : [];
    if (!actions || advertised.length === 0) {
      checks.push(Checks.line(
        "agent_tools_registered", "Advertised actions are registered in the site's actions module",
        "warn", "The manifest advertises no actions, so the network offers no grounded capability through site actions."));
    } else if (typeof actions.module !== "string" || actions.module === "") {
      checks.push(Checks.line(
        "agent_tools_registered", "Advertised actions are registered in the site's actions module",
        "fail", "The manifest lists agentTools but names no actions module to load them from."));
    } else {
      const moduleUrl = new URL(actions.module, `${artifacts.target.folder}/`).href;
      const moduleFile = await Checks.get(moduleUrl);
      if (!moduleFile.ok) {
        checks.push(Checks.line(
          "agent_tools_registered", "Advertised actions are registered in the site's actions module",
          "fail", `The actions module ${moduleUrl} could not be read (${moduleFile.error || `HTTP ${moduleFile.status}`}).`));
      } else {
        const missing = advertised.filter((name) => !moduleFile.text.includes(`"${name}"`) && !moduleFile.text.includes(`'${name}'`));
        checks.push(Checks.line(
          "agent_tools_registered", "Advertised actions are registered in the site's actions module",
          missing.length === 0 ? "pass" : "fail",
          missing.length === 0
            ? `All ${advertised.length} advertised action name(s) appear in ${moduleUrl}.`
            : `Advertised but not found in the module: ${missing.join(", ")}.`));
      }
    }

    const symbolic = [];
    const networkJson = artifacts.network && artifacts.network.json ? artifacts.network.json : null;
    const agentNames = networkJson && Array.isArray(networkJson.tools) ? networkJson.tools.map((agent) => agent && agent.name) : [];
    if (networkJson && Array.isArray(networkJson.tools)) {
      for (const agent of networkJson.tools) {
        for (const tool of Array.isArray(agent.tools) ? agent.tools : []) {
          if (typeof tool === "string" && !/^https?:\/\//.test(tool) && !agentNames.includes(tool)) {
            symbolic.push(tool);
          }
        }
      }
    }
    const linksJson = artifacts.links && artifacts.links.json ? artifacts.links.json : null;
    const bound = linksJson && linksJson.networks && linksJson.networks[artifacts.target.name]
      ? Object.keys(linksJson.networks[artifacts.target.name]) : [];
    const unbound = symbolic.filter((name) => !bound.includes(name));
    checks.push(Checks.line(
      "peer_links_bound", "Symbolic peer references are bound in links.json",
      symbolic.length === 0 || unbound.length === 0 ? "pass" : "fail",
      symbolic.length === 0
        ? "The network references peers by full URL only, so no links.json binding is needed."
        : unbound.length === 0
          ? `All symbolic references (${symbolic.join(", ")}) are bound in links.json.`
          : `Unbound symbolic references: ${unbound.join(", ")}.`));

    return { checks, ...Checks.summarize(checks) };
  }

  /**
   * Run the full verification: fetch, validate, cross-check.
   *
   * :param raw: The network URL.
   * :return: {target, checks, verdict, counts, fetchedAt} or {error}.
   */
  static async runAll(raw) {
    const artifacts = await Checks.fetchArtifacts(raw);
    if (artifacts.error) {
      return { error: artifacts.error };
    }
    const validation = Checks.validateArtifacts(artifacts);
    const claims = await Checks.crosscheckClaims(artifacts);
    const checks = [...validation.checks, ...claims.checks];
    return {
      target: artifacts.target,
      fetchedAt: artifacts.fetchedAt,
      checks,
      ...Checks.summarize(checks),
    };
  }

  /**
   * Reduce check lines to a verdict and counts.
   */
  static summarize(checks) {
    const counts = { pass: 0, warn: 0, fail: 0 };
    for (const check of checks) {
      counts[check.status] = (counts[check.status] || 0) + 1;
    }
    const verdict = counts.fail > 0 ? "FAILED" : counts.warn > 0 ? "WARNINGS" : "VERIFIED";
    return { verdict, counts };
  }

  /**
   * SHA-256 of a text, as lowercase hex. Works in browsers and Node 18+.
   *
   * :param text: The text to hash.
   * :return: The hex digest.
   */
  static async sha256Hex(text) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * Build a receipt for one verification run and chain it to the previous.
   *
   * :param run: A runAll() result.
   * :param previous: The previous receipt, or null.
   * :return: The receipt, with id, prevHash and hash filled in.
   */
  static async makeReceipt(run, previous) {
    const body = {
      kind: "trustdesk-receipt/v1",
      target: run.target.url,
      network: run.target.name,
      verdict: run.verdict,
      counts: run.counts,
      checks: run.checks.map((check) => ({ id: check.id, status: check.status })),
      checkedAt: run.fetchedAt,
      prevHash: previous ? previous.hash : null,
    };
    const hash = await Checks.sha256Hex(JSON.stringify(body));
    return { ...body, id: `td_${hash.slice(0, 12)}`, hash };
  }

  /**
   * Re-verify a receipt ledger's hash chain.
   *
   * :param ledger: Receipts in issue order.
   * :return: {valid, checked} — valid false names the first broken receipt.
   */
  static async verifyChain(ledger) {
    let previous = null;
    for (const receipt of ledger) {
      const { id, hash, ...body } = receipt;
      if ((previous ? previous.hash : null) !== receipt.prevHash) {
        return { valid: false, checked: ledger.indexOf(receipt), brokenAt: receipt.id };
      }
      const digest = await Checks.sha256Hex(JSON.stringify(body));
      if (digest !== hash || `td_${hash.slice(0, 12)}` !== id) {
        return { valid: false, checked: ledger.indexOf(receipt), brokenAt: receipt.id };
      }
      previous = receipt;
    }
    return { valid: true, checked: ledger.length };
  }
}
