import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getViewer, notFound, requireAdmin } from "./lib/auth";
import { roleValidator } from "./schema";

/**
 * Called by the client right after sign-in. Creates the profile row on first
 * visit and keeps name and email in step with the auth provider afterwards.
 * It never touches `role` or `trustedLender`.
 */
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) return null;

    const name = (
      identity.givenName ??
      identity.name ??
      identity.nickname ??
      "Neighbor"
    ).slice(0, 60);
    // Only keep an address the provider has verified: it is where reminders go.
    const email = identity.emailVerified ? identity.email : undefined;

    const existing = await getViewer(ctx);
    if (existing === null) {
      return await ctx.db.insert("users", {
        tokenIdentifier: identity.tokenIdentifier,
        name,
        email,
        role: "user",
        trustedLender: false,
      });
    }
    if (existing.name !== name || existing.email !== email) {
      await ctx.db.patch("users", existing._id, { name, email });
    }
    return existing._id;
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getViewer(ctx);
    if (user === null) return null;
    return {
      id: user._id,
      name: user.name,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

/** Admin: people who have listed at least one tool, with their badge state. */
export const listLenders = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_status_and_category", (q) => q.eq("status", "active"))
      .take(500);
    const listingCounts = new Map<Id<"users">, number>();
    for (const tool of tools) {
      listingCounts.set(
        tool.ownerId,
        (listingCounts.get(tool.ownerId) ?? 0) + 1,
      );
    }
    const lenders = [];
    for (const [ownerId, listings] of listingCounts) {
      const owner = await ctx.db.get("users", ownerId);
      if (owner === null) continue;
      // No email here: the admin screen does not need it.
      lenders.push({
        id: owner._id,
        name: owner.name,
        trustedLender: owner.trustedLender,
        listings,
      });
    }
    return lenders.sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get("users", args.userId);
    if (target === null) throw notFound("That person no longer exists.");
    await ctx.db.patch("users", args.userId, { trustedLender: args.trusted });
    return null;
  },
});

/**
 * The only way to change a role. It is an internal function, so it cannot be
 * called from a browser: run it from the Convex dashboard or the CLI.
 *
 *   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 *   npx convex run users:setRole '{"userId":"<id from the users table>","role":"admin"}'
 */
export const setRole = internalMutation({
  args: {
    email: v.optional(v.string()),
    userId: v.optional(v.id("users")),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    if ((args.email === undefined) === (args.userId === undefined)) {
      throw new Error("Pass exactly one of email or userId.");
    }
    let user: Doc<"users"> | null;
    if (args.userId !== undefined) {
      user = await ctx.db.get("users", args.userId);
      if (user === null) throw new Error(`No user with id ${args.userId}.`);
    } else {
      const matches = await ctx.db
        .query("users")
        .withIndex("by_email", (q) => q.eq("email", args.email))
        .take(2);
      if (matches.length === 0) {
        throw new Error(
          `No user with a verified email of ${args.email}. They must sign in once first; if their sign-in has no verified email, pass userId instead.`,
        );
      }
      if (matches.length > 1) {
        throw new Error(
          `More than one user has the email ${args.email}; pass userId instead.`,
        );
      }
      user = matches[0];
    }
    await ctx.db.patch("users", user._id, { role: args.role });
    return { userId: user._id, role: args.role };
  },
});
