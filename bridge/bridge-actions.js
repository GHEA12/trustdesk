// The actions TrustDesk shares with other agent sites, through its action bridge.
// The build names this file in bridge/agent-manifest.json. When another site's
// assistant calls TrustDesk, the bridge loads this module in a hidden frame on
// this site's origin, which has no page.
//
// It shares only the three deterministic reads. Each is a pure function of a
// target's public artifacts (checks.js), needs no page state, and returns
// facts about a third site the caller names — nothing about this site's
// visitors. The receipt ledger is page state and is not shared: a partner
// cannot read or write it.
import { Checks } from "../checks.js";

/**
 * Shares TrustDesk's verification reads with every calling site.
 *
 * A partner's agent calls them from the partner's page; each read runs here,
 * in a hidden frame on this site's origin, with this site's own code.
 */
class BridgeActions {
  /**
   * Every site on the web. These reads return only what the named target
   * itself publishes, computed from public files, so the desk shares them
   * openly; the caller chooses the target.
   */
  static EVERY_SITE = ["*"];

  /**
   * The target argument, matching site-actions.js.
   */
  static urlProperty() {
    return {
      type: "string",
      minLength: 1,
      maxLength: 500,
      description: "The target's network URL: the folder that holds its agent-manifest.json, then the network name, such as https://example.com/trustdesk.",
    };
  }

  /**
   * Register the shared reads with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.fetchArtifactsAction());
    actions.register(BridgeActions.validateSiteAction());
    actions.register(BridgeActions.crosscheckClaimsAction());
  }

  /**
   * The shared artifact fetch, with the page action's name and input.
   */
  static fetchArtifactsAction() {
    return {
      name: "fetch_public_artifacts",
      description: "Fetch an agentic website's public artifacts (agent-manifest.json, its network definition and links.json) and report which loaded, with HTTP status and size. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: { url: BridgeActions.urlProperty() },
      },
      execute: async (args) => {
        const artifacts = await Checks.fetchArtifacts(args.url);
        if (artifacts.error) {
          return { ok: false, reason: artifacts.error };
        }
        const file = (part) => part
          ? { url: part.url, ok: part.ok, status: part.status, bytes: part.text ? part.text.length : 0 }
          : { ok: false, status: 0, bytes: 0 };
        return {
          target: artifacts.target,
          manifest: file(artifacts.manifest),
          network: file(artifacts.network),
          links: file(artifacts.links),
        };
      },
    };
  }

  /**
   * The shared artifact validation, with the page action's name and input.
   */
  static validateSiteAction() {
    return {
      name: "validate_agent_site",
      description: "Validate an agentic website's published artifacts against the open agentic web publication rules: manifest and network load and parse, the network is listed under its exact name, the front agent exists, agents are well formed, delegations resolve, router and peer policy are declared, no obvious secret sits in the public network. Returns one pass, warn or fail line per check with evidence, and a verdict. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: { url: BridgeActions.urlProperty() },
      },
      execute: async (args) => {
        const artifacts = await Checks.fetchArtifacts(args.url);
        if (artifacts.error) {
          return { ok: false, reason: artifacts.error };
        }
        const result = Checks.validateArtifacts(artifacts);
        return { target: artifacts.target, ...result };
      },
    };
  }

  /**
   * The shared claim cross-check, with the page action's name and input.
   */
  static crosscheckClaimsAction() {
    return {
      name: "run_claim_crosscheck",
      description: "Cross-check what an agentic website claims against what it publishes: its descriptions are present, its linking exports point at its own network and front agent, every action its manifest advertises is really registered in its public actions module, and symbolic peer references are bound in links.json. Returns one pass, warn or fail line per check with evidence, and a verdict. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: { url: BridgeActions.urlProperty() },
      },
      execute: async (args) => {
        const artifacts = await Checks.fetchArtifacts(args.url);
        if (artifacts.error) {
          return { ok: false, reason: artifacts.error };
        }
        const result = await Checks.crosscheckClaims(artifacts);
        return { target: artifacts.target, ...result };
      },
    };
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
