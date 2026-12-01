import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  forbidden,
  getViewer,
  invalid,
  notFound,
  requireAdmin,
  requireUser,
} from "./lib/auth";
import {
  assertDate,
  DAY_IN_MS,
  daysBetween,
  rangesOverlap,
  toDateString,
} from "./lib/dates";
import { enqueueLoanEvent } from "./lib/outbox";

const MAX_LOAN_DAYS = 30;
const LIST_LIMIT = 200;

async function hasApprovedOverlap(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  range: { startDate: string; endDate: string },
  ignoreLoanId?: Id<"loans">,
): Promise<boolean> {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_toolId_and_status", (q) =>
      q.eq("toolId", toolId).eq("status", "approved"),
    )
    .take(100);
  return approved.some(
    (loan) => loan._id !== ignoreLoanId && rangesOverlap(loan, range),
  );
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    assertDate(args.startDate, "Start date");
    assertDate(args.endDate, "End date");
    if (args.endDate < args.startDate) {
      throw invalid("The end date must be on or after the start date.");
    }
    // The server works in UTC days; one day of slack covers every time zone.
    const earliest = toDateString(Date.now() - DAY_IN_MS);
    if (args.startDate < earliest) {
      throw invalid("The start date cannot be in the past.");
    }
    if (daysBetween(args.startDate, args.endDate) + 1 > MAX_LOAN_DAYS) {
      throw invalid(`A loan can be at most ${MAX_LOAN_DAYS} days.`);
    }

    const tool = await ctx.db.get("tools", args.toolId);
    if (tool === null || tool.status !== "active") {
      throw notFound("That tool is no longer listed.");
    }
    if (tool.ownerId === viewer._id) {
      throw invalid("You cannot borrow your own tool.");
    }

    const pending = await ctx.db
      .query("loans")
      .withIndex("by_toolId_and_status", (q) =>
        q.eq("toolId", tool._id).eq("status", "pending"),
      )
      .take(100);
    if (pending.some((loan) => loan.borrowerId === viewer._id)) {
      throw invalid("You already have an open request for this tool.");
    }
    if (await hasApprovedOverlap(ctx, tool._id, args)) {
      throw invalid("The tool is already booked for some of those days.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: viewer._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
    });
    await enqueueLoanEvent(ctx, "loan.requested", loanId, tool.ownerId);
    return loanId;
  },
});

/** The owner of the tool approves or declines an open request. */
export const decide = mutation({
  args: {
    loanId: v.id("loans"),
    decision: v.union(v.literal("approved"), v.literal("declined")),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const loan = await ctx.db.get("loans", args.loanId);
    if (loan === null) throw notFound("That request no longer exists.");
    if (loan.ownerId !== viewer._id) {
      throw forbidden("Only the tool's owner can answer this request.");
    }
    if (loan.status !== "pending") {
      throw invalid("This request has already been answered.");
    }
    if (
      args.decision === "approved" &&
      (await hasApprovedOverlap(ctx, loan.toolId, loan, loan._id))
    ) {
      throw invalid("Another approved loan already covers some of those days.");
    }
    await ctx.db.patch("loans", loan._id, { status: args.decision });
    await enqueueLoanEvent(
      ctx,
      args.decision === "approved" ? "loan.approved" : "loan.declined",
      loan._id,
      loan.borrowerId,
    );
    return null;
  },
});

/** The borrower withdraws a request that has not been answered yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const loan = await ctx.db.get("loans", args.loanId);
    if (loan === null) throw notFound("That request no longer exists.");
    if (loan.borrowerId !== viewer._id) {
      throw forbidden("You can only cancel your own requests.");
    }
    if (loan.status !== "pending") {
      throw invalid("Only open requests can be cancelled.");
    }
    await ctx.db.patch("loans", loan._id, { status: "cancelled" });
    await enqueueLoanEvent(ctx, "loan.cancelled", loan._id, loan.ownerId);
    return null;
  },
});

/** The owner confirms the tool is back. The borrower cannot mark it themselves. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const loan = await ctx.db.get("loans", args.loanId);
    if (loan === null) throw notFound("That loan no longer exists.");
    if (loan.ownerId !== viewer._id) {
      throw forbidden("Only the tool's owner can mark it returned.");
    }
    if (loan.status !== "approved") {
      throw invalid("Only an approved loan can be marked returned.");
    }
    await ctx.db.patch("loans", loan._id, { status: "returned" });
    await enqueueLoanEvent(ctx, "loan.returned", loan._id, loan.borrowerId);
    return null;
  },
});

async function describeLoan(
  ctx: QueryCtx,
  loan: Doc<"loans">,
  today: string,
  show: { owner: boolean; borrower: boolean },
) {
  const tool = await ctx.db.get("tools", loan.toolId);
  const owner = show.owner ? await ctx.db.get("users", loan.ownerId) : null;
  const borrower = show.borrower
    ? await ctx.db.get("users", loan.borrowerId)
    : null;
  const activity = await ctx.db
    .query("automationActivity")
    .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
    .order("desc")
    .take(3);
  return {
    id: loan._id,
    toolName: tool?.name ?? "Removed tool",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.endDate < today,
    ownerName: owner?.name ?? null,
    borrowerName: borrower?.name ?? null,
    // The bonus: what automation last did for this loan.
    activity: activity.map((entry) => ({
      kind: entry.kind,
      status: entry.status,
      detail: entry.detail ?? null,
      at: entry.updatedAt,
    })),
  };
}

export const myRequests = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    assertDate(args.today, "today");
    const viewer = await getViewer(ctx);
    if (viewer === null) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrowerId", (q) => q.eq("borrowerId", viewer._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(
      loans.map((loan) =>
        describeLoan(ctx, loan, args.today, { owner: true, borrower: false }),
      ),
    );
  },
});

export const incoming = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    assertDate(args.today, "today");
    const viewer = await getViewer(ctx);
    if (viewer === null) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(
      loans.map((loan) =>
        describeLoan(ctx, loan, args.today, { owner: false, borrower: true }),
      ),
    );
  },
});

/** Admin: every loan on the board. */
export const listAll = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    assertDate(args.today, "today");
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(LIST_LIMIT);
    return await Promise.all(
      loans.map((loan) =>
        describeLoan(ctx, loan, args.today, { owner: true, borrower: true }),
      ),
    );
  },
});
