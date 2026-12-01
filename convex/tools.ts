import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { getAvailability } from "./lib/availability";
import {
  forbidden,
  getViewer,
  invalid,
  notFound,
  requireUser,
} from "./lib/auth";
import { assertDate } from "./lib/dates";
import { enqueueLoanEvent } from "./lib/outbox";
import { categoryValidator, conditionValidator } from "./schema";

const LIST_LIMIT = 200;

function cleanListing(input: { name: string; description: string }) {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 2 || name.length > 60) {
    throw invalid("Name must be between 2 and 60 characters.");
  }
  if (description.length > 280) {
    throw invalid("Description must be 280 characters or fewer.");
  }
  return { name, description };
}

/**
 * The only function a signed-out visitor can call. It returns the tool's
 * name and category and nothing else: no owner, no description, no condition.
 */
export const listPublic = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    assertDate(args.today, "today");
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_status_and_category", (q) => q.eq("status", "active"))
      .take(LIST_LIMIT);
    const available = [];
    for (const tool of tools) {
      const availability = await getAvailability(ctx, tool._id, args.today);
      if (availability.state === "available") {
        available.push({
          id: tool._id,
          name: tool.name,
          category: tool.category,
        });
      }
    }
    return available;
  },
});

/** Signed-in board: every active tool with its availability. */
export const list = query({
  args: { today: v.string(), category: v.optional(categoryValidator) },
  handler: async (ctx, args) => {
    assertDate(args.today, "today");
    const viewer = await requireUser(ctx);
    const category = args.category;
    const tools =
      category === undefined
        ? await ctx.db
            .query("tools")
            .withIndex("by_status_and_category", (q) =>
              q.eq("status", "active"),
            )
            .take(LIST_LIMIT)
        : await ctx.db
            .query("tools")
            .withIndex("by_status_and_category", (q) =>
              q.eq("status", "active").eq("category", category),
            )
            .take(LIST_LIMIT);

    const owners = new Map<string, Doc<"users"> | null>();
    const rows = [];
    for (const tool of tools) {
      if (!owners.has(tool.ownerId)) {
        owners.set(tool.ownerId, await ctx.db.get("users", tool.ownerId));
      }
      const owner = owners.get(tool.ownerId) ?? null;
      const pending = await ctx.db
        .query("loans")
        .withIndex("by_toolId_and_status", (q) =>
          q.eq("toolId", tool._id).eq("status", "pending"),
        )
        .take(50);
      rows.push({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        // First name and badge only. Email and ids of other people stay server-side.
        ownerName: owner?.name ?? "A neighbor",
        ownerTrusted: owner?.trustedLender ?? false,
        isMine: tool.ownerId === viewer._id,
        requestedByMe: pending.some((loan) => loan.borrowerId === viewer._id),
        availability: await getAvailability(ctx, tool._id, args.today),
      });
    }
    return rows;
  },
});

export const mine = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    assertDate(args.today, "today");
    const viewer = await getViewer(ctx);
    if (viewer === null) return [];
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_ownerId_and_status", (q) =>
        q.eq("ownerId", viewer._id).eq("status", "active"),
      )
      .take(LIST_LIMIT);
    const rows = [];
    for (const tool of tools) {
      rows.push({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        availability: await getAvailability(ctx, tool._id, args.today),
      });
    }
    return rows;
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const { name, description } = cleanListing(args);
    return await ctx.db.insert("tools", {
      ownerId: viewer._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
      status: "active",
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const tool = await ctx.db.get("tools", args.toolId);
    if (tool === null || tool.status !== "active") {
      throw notFound("That listing no longer exists.");
    }
    // Editing is for the owner only. Admins can remove a listing, not rewrite it.
    if (tool.ownerId !== viewer._id) {
      throw forbidden("You can only edit your own listings.");
    }
    const { name, description } = cleanListing(args);
    await ctx.db.patch("tools", tool._id, {
      name,
      category: args.category,
      condition: args.condition,
      description,
    });
    return null;
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const tool = await ctx.db.get("tools", args.toolId);
    if (tool === null || tool.status !== "active") {
      throw notFound("That listing no longer exists.");
    }
    const isOwner = tool.ownerId === viewer._id;
    if (!isOwner && viewer.role !== "admin") {
      throw forbidden("You can only remove your own listings.");
    }

    await ctx.db.patch("tools", tool._id, {
      status: "removed",
      removedBy: isOwner ? "owner" : "admin",
    });

    // Open requests can no longer be fulfilled, so close them and say so.
    // A loan that is already out stays as it is until it is marked returned.
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_toolId_and_status", (q) =>
        q.eq("toolId", tool._id).eq("status", "pending"),
      )
      .take(200);
    for (const loan of pending) {
      await ctx.db.patch("loans", loan._id, { status: "declined" });
      await enqueueLoanEvent(ctx, "loan.declined", loan._id, loan.borrowerId);
    }
    return null;
  },
});
