// Registers TrustDesk's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the
// names in "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps a method on App.page, the page object script.js exports,
// so the assistant and the desk's own check form share one set of rules.
// This module imports script.js by the same URL index.html loads it from,
// so both use the same page state.
import { App } from "./script.js";

/**
 * Describes the desk's operations as actions the agents can call.
 *
 * The runtime validates arguments against inputSchema before execute runs,
 * and asks the visitor to confirm "irreversible" actions first. Operations
 * refuse bad input by returning {ok: false, reason, field} and change
 * nothing then.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getDeskStateAction());
    actions.register(SiteActions.fetchArtifactsAction());
    actions.register(SiteActions.validateSiteAction());
    actions.register(SiteActions.crosscheckClaimsAction());
    actions.register(SiteActions.issueReceiptAction());
    actions.register(SiteActions.getLedgerAction());
  }

  /**
   * The target argument every check action takes.
   */
  static urlProperty() {
    return {
      type: "string",
      minLength: 1,
      maxLength: 500,
      description: "The target's network URL: the folder that holds its agent-manifest.json, then the network name, such as https://example.com/trustdesk. The visitor gives it, or it comes from website_get_desk_state.",
    };
  }

  /**
   * Describe the desk state read.
   */
  static getDeskStateAction() {
    return {
      name: "get_desk_state",
      description: "Read what TrustDesk is and does: the checks it runs, its limits, its own network URL, the ledger's version and count, the latest receipt, and the targets already checked in this tab. Call it before answering about the desk itself or its ledger, and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => App.page.getState(),
    };
  }

  /**
   * Describe the artifact fetch.
   */
  static fetchArtifactsAction() {
    return {
      name: "fetch_public_artifacts",
      description: "Fetch an agentic website's public artifacts (agent-manifest.json, its network definition and links.json) and report which loaded, with HTTP status and size. Changes nothing. Call it first when verifying a site, before website_validate_agent_site.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: { url: SiteActions.urlProperty() },
      },
      execute: (args) => App.page.fetchArtifacts(args),
    };
  }

  /**
   * Describe the artifact validation.
   */
  static validateSiteAction() {
    return {
      name: "validate_agent_site",
      description: "Validate an agentic website's published artifacts against the open agentic web publication rules: manifest and network load and parse, the network is listed under its exact name, the front agent exists, agents are well formed, delegations resolve, router and peer policy are declared, no obvious secret sits in the public network. Returns one pass, warn or fail line per check with evidence, and a verdict. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: { url: SiteActions.urlProperty() },
      },
      execute: (args) => App.page.validateSite(args),
    };
  }

  /**
   * Describe the claim cross-check.
   */
  static crosscheckClaimsAction() {
    return {
      name: "run_claim_crosscheck",
      description: "Cross-check what an agentic website claims against what it publishes: its descriptions are present, its linking exports point at its own network and front agent, every action its manifest advertises is really registered in its public actions module, and symbolic peer references are bound in links.json. Returns one pass, warn or fail line per check with evidence, and a verdict. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: { url: SiteActions.urlProperty() },
      },
      execute: (args) => App.page.crosscheckClaims(args),
    };
  }

  /**
   * Describe the receipt issuance, the desk's one irreversible action.
   */
  static issueReceiptAction() {
    return {
      name: "issue_receipt",
      description: "Issue the hash-chained verification receipt for a target whose checks already ran in this tab, and append it to the receipt ledger on this page. First call website_get_receipt_ledger in the same turn and pass its version as expectedVersion: the desk refuses a stale version. The checks for the target must have run first (website_validate_agent_site and website_run_claim_crosscheck, or the desk's check form). The browser asks the visitor to confirm. Returns the receipt with its id and SHA-256 hash, chained to the previous receipt.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url", "expectedVersion"],
        properties: {
          url: SiteActions.urlProperty(),
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "The ledger's current version in this turn, from website_get_receipt_ledger.",
          },
        },
      },
      execute: (args) => App.page.issueReceipt(args),
    };
  }

  /**
   * Describe the ledger read.
   */
  static getLedgerAction() {
    return {
      name: "get_receipt_ledger",
      description: "Read the receipt ledger on this page: its version and every receipt issued in this tab, in order, each with target, verdict, per-check outcomes and its SHA-256 hash chained to the previous receipt. Call it before website_issue_receipt to get the current version, and to answer what the desk has verified. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => App.page.getLedger(),
    };
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
