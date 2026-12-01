import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { daysBetween } from "./lib/dates";
import { activityKindValidator } from "./schema";

/**
 * n8n -> Convex. These are internal functions: the only way in is through the
 * signed HTTP endpoints in http.ts.
 */

// A claim that never got a result (n8n died mid-run) may be taken again after this long.
const STALE_CLAIM_MS = 30 * 60 * 1000;
const KEY_RE = /^(reminder|notification):[A-Za-z0-9:_-]{1,150}$/;

export function reminderKey(loanId: string, day: string): string {
  return `reminder:${loanId}:${day}`;
}

/** Approved loans whose end date has passed and that still need today's reminder. */
export const overdueLoans = internalQuery({
  args: { today: v.string(), nowMs: v.number() },
  handler: async (ctx, args) => {
    const overdue = await ctx.db
      .query("loans")
      .withIndex("by_status_and_endDate", (q) =>
        q.eq("status", "approved").lt("endDate", args.today),
      )
      .take(200);

    const due = [];
    for (const loan of overdue) {
      const key = reminderKey(loan._id, args.today);
      const existing = await ctx.db
        .query("automationActivity")
        .withIndex("by_key", (q) => q.eq("key", key))
        .unique();
      const alreadyHandled =
        existing !== null &&
        (existing.status === "sent" ||
          (existing.status === "claimed" &&
            args.nowMs - existing.updatedAt < STALE_CLAIM_MS));
      if (alreadyHandled) continue;

      const borrower = await ctx.db.get("users", loan.borrowerId);
      const tool = await ctx.db.get("tools", loan.toolId);
      if (borrower === null) continue;
      // Only what a reminder needs: who to tell, which tool, how late.
      due.push({
        loanId: loan._id,
        reminderKey: key,
        toolName: tool?.name ?? "a tool",
        dueDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, args.today),
        borrower: { name: borrower.name, email: borrower.email ?? null },
      });
    }
    return due;
  },
});

/**
 * "I am about to send this message." The first caller with a given key wins;
 * a retry of the same run finds the claim and skips, so nobody is told twice.
 */
export const claim = internalMutation({
  args: { key: v.string(), loanId: v.string(), kind: activityKindValidator },
  handler: async (ctx, args) => {
    if (!KEY_RE.test(args.key) || !args.key.startsWith(`${args.kind}:`)) {
      return { ok: false as const, reason: "malformed key" };
    }
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    const loan = loanId === null ? null : await ctx.db.get("loans", loanId);
    if (loan === null) return { ok: false as const, reason: "unknown loan" };

    const now = Date.now();
    const existing = await ctx.db
      .query("automationActivity")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (existing === null) {
      await ctx.db.insert("automationActivity", {
        key: args.key,
        loanId: loan._id,
        kind: args.kind,
        status: "claimed",
        updatedAt: now,
      });
      return { ok: true as const, claimed: true };
    }
    const retryable =
      existing.status === "failed" ||
      (existing.status === "claimed" &&
        now - existing.updatedAt >= STALE_CLAIM_MS);
    if (retryable) {
      await ctx.db.patch("automationActivity", existing._id, {
        status: "claimed",
        detail: undefined,
        updatedAt: now,
      });
      return { ok: true as const, claimed: true };
    }
    return { ok: true as const, claimed: false, status: existing.status };
  },
});

/** Write-back after sending. Safe to repeat: the key decides the row. */
export const recordResult = internalMutation({
  args: {
    key: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationActivity")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();
    if (existing === null) return { ok: false as const, reason: "unknown key" };
    // "sent" is final. A late or repeated write-back never changes it.
    if (existing.status === "sent")
      return { ok: true as const, changed: false };
    await ctx.db.patch("automationActivity", existing._id, {
      status: args.status,
      detail: args.detail?.slice(0, 300),
      updatedAt: Date.now(),
    });
    return { ok: true as const, changed: true };
  },
});

/** Called by n8n's error workflow. One row per failed execution. */
export const recordError = internalMutation({
  args: {
    workflow: v.string(),
    message: v.string(),
    executionId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.executionId !== undefined) {
      const seen = await ctx.db
        .query("automationErrors")
        .withIndex("by_executionId", (q) =>
          q.eq("executionId", args.executionId),
        )
        .first();
      if (seen !== null) return { ok: true as const, changed: false };
    }
    await ctx.db.insert("automationErrors", {
      source: "n8n",
      workflow: args.workflow.slice(0, 100),
      message: args.message.slice(0, 500),
      executionId: args.executionId?.slice(0, 100),
    });
    return { ok: true as const, changed: true };
  },
});

/** Admin: the latest automation failures, from n8n or from Convex itself. */
export const listErrors = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const errors = await ctx.db
      .query("automationErrors")
      .order("desc")
      .take(20);
    const failures = errors.map((error) => ({
      id: error._id as string,
      source: error.source,
      workflow: error.workflow ?? null,
      message: error.message,
      at: error._creationTime,
    }));

    // Deliveries that have failed at least once and are waiting for their next
    // try. Shown too, so a problem is visible before the last retry gives up.
    const pending = await ctx.db
      .query("notificationEvents")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(50);
    const retrying = pending
      .filter((event) => event.attempts > 0)
      .map((event) => ({
        id: event._id as string,
        source: "convex" as const,
        workflow: "request-notification",
        message: `Delivery of ${event.type} failed ${event.attempts} time(s) and will be retried: ${event.lastError ?? "unknown error"}`,
        at: event._creationTime,
      }));

    return [...retrying, ...failures];
  },
});
