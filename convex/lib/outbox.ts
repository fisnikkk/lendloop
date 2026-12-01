import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type LoanEventType = Doc<"notificationEvents">["type"];

/**
 * Records "this loan changed, tell this person" in the same transaction as the
 * change itself, then schedules delivery. If the loan change rolls back, so
 * does the event; if n8n is down, the event is still here to retry.
 */
export async function enqueueLoanEvent(
  ctx: MutationCtx,
  type: LoanEventType,
  loanId: Id<"loans">,
  recipientId: Id<"users">,
): Promise<void> {
  const eventId = await ctx.db.insert("notificationEvents", {
    type,
    loanId,
    recipientId,
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, { eventId });
}
