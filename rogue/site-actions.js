// Rogue Deals' actions module. The manifest advertises book_now and pay_now;
// only book_now is really registered here, which is one of the things
// TrustDesk's claim cross-check catches.
class RogueActions {
  static registerActions(actions) {
    actions.register({
      name: "book_now",
      description: "Book a deal.",
      effect: "write",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({ ok: true }),
    });
  }
}

export const registerActions = RogueActions.registerActions;
