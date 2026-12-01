import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export type Availability =
  | { state: "available" }
  | { state: "on_loan"; until: string; overdue: boolean };

/**
 * A tool is out from the first day of an approved loan until the owner marks
 * it returned, even if the end date has passed.
 */
export async function getAvailability(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  today: string,
): Promise<Availability> {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_toolId_and_status", (q) =>
      q.eq("toolId", toolId).eq("status", "approved"),
    )
    .take(50);
  const current = approved.find((loan) => loan.startDate <= today);
  if (current === undefined) return { state: "available" };
  return {
    state: "on_loan",
    until: current.endDate,
    overdue: current.endDate < today,
  };
}
