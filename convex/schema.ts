import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const categoryValidator = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("cleaning"),
  v.literal("other"),
);

export const conditionValidator = v.union(
  v.literal("like_new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("well_used"),
);

export const roleValidator = v.union(v.literal("user"), v.literal("admin"));

export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const loanEventTypeValidator = v.union(
  v.literal("loan.requested"),
  v.literal("loan.approved"),
  v.literal("loan.declined"),
  v.literal("loan.cancelled"),
  v.literal("loan.returned"),
);

export const activityKindValidator = v.union(
  v.literal("notification"),
  v.literal("reminder"),
);

export default defineSchema({
  // One row per signed-in person. The role lives here, not in the client or
  // the auth token, so only server code can change it.
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: roleValidator,
    trustedLender: v.boolean(),
  })
    .index("by_tokenIdentifier", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
    // Listings are never hard-deleted, so loan history keeps its tool name.
    status: v.union(v.literal("active"), v.literal("removed")),
    removedBy: v.optional(v.union(v.literal("owner"), v.literal("admin"))),
  })
    .index("by_ownerId_and_status", ["ownerId", "status"])
    .index("by_status_and_category", ["status", "category"]),

  // A borrow request and the loan it may become are the same row.
  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD
    endDate: v.string(), // YYYY-MM-DD, inclusive
    status: loanStatusValidator,
  })
    .index("by_toolId_and_status", ["toolId", "status"])
    .index("by_borrowerId", ["borrowerId"])
    .index("by_ownerId", ["ownerId"])
    .index("by_status_and_endDate", ["status", "endDate"]),

  // Outbox for Convex -> n8n. A row is written in the same transaction as the
  // loan change, then delivered by an action that retries.
  notificationEvents: defineTable({
    type: loanEventTypeValidator,
    loanId: v.id("loans"),
    recipientId: v.id("users"),
    status: v.union(
      v.literal("pending"),
      v.literal("delivered"),
      v.literal("failed"),
    ),
    attempts: v.number(),
    lastError: v.optional(v.string()),
  }).index("by_status", ["status"]),

  // What automation did for a loan. `key` is the idempotency key: one row per
  // message ever sent, however many times n8n retries.
  automationActivity: defineTable({
    key: v.string(),
    loanId: v.id("loans"),
    kind: activityKindValidator,
    status: v.union(
      v.literal("claimed"),
      v.literal("sent"),
      v.literal("failed"),
    ),
    detail: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_loanId", ["loanId"]),

  // Failed automation runs, from n8n's error workflow or from Convex's own
  // delivery attempts. Shown to admins so nothing fails silently.
  automationErrors: defineTable({
    source: v.union(v.literal("n8n"), v.literal("convex")),
    workflow: v.optional(v.string()),
    message: v.string(),
    executionId: v.optional(v.string()),
  }).index("by_executionId", ["executionId"]),
});
