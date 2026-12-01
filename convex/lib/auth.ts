import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Every permission check in the app goes through this file. Functions never
 * take a user id as an argument to decide what the caller may do: the caller
 * is always derived from the verified auth token.
 */

export async function getViewer(
  ctx: QueryCtx | MutationCtx,
): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_tokenIdentifier", (q) =>
      q.eq("tokenIdentifier", identity.tokenIdentifier),
    )
    .unique();
}

export async function requireUser(
  ctx: QueryCtx | MutationCtx,
): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    throw new ConvexError({
      code: "UNAUTHENTICATED",
      message: "Sign in first.",
    });
  }
  const user = await getViewer(ctx);
  if (user === null) {
    throw new ConvexError({
      code: "NO_PROFILE",
      message: "Your profile is still being set up. Try again in a moment.",
    });
  }
  return user;
}

export async function requireAdmin(
  ctx: QueryCtx | MutationCtx,
): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") {
    throw new ConvexError({ code: "FORBIDDEN", message: "Admins only." });
  }
  return user;
}

export function forbidden(message: string): ConvexError<{
  code: string;
  message: string;
}> {
  return new ConvexError({ code: "FORBIDDEN", message });
}

export function invalid(message: string): ConvexError<{
  code: string;
  message: string;
}> {
  return new ConvexError({ code: "INVALID", message });
}

export function notFound(message: string): ConvexError<{
  code: string;
  message: string;
}> {
  return new ConvexError({ code: "NOT_FOUND", message });
}
