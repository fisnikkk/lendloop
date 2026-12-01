import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/signing";

/** Convex -> n8n: tells the "request notification" workflow a loan changed. */

export const WEBHOOK_TARGET = "loan-event";
const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

/**
 * Builds the payload. This is the data-minimization boundary: n8n receives
 * what it needs to write one message to one person and nothing else. No user
 * ids, no descriptions, no contact details of the other party.
 */
export const payloadFor = internalQuery({
  args: { eventId: v.id("notificationEvents") },
  handler: async (ctx, args) => {
    const event = await ctx.db.get("notificationEvents", args.eventId);
    if (event === null || event.status !== "pending") return null;
    const loan = await ctx.db.get("loans", event.loanId);
    const recipient = await ctx.db.get("users", event.recipientId);
    if (loan === null || recipient === null) return null;
    const tool = await ctx.db.get("tools", loan.toolId);
    const otherPartyId =
      event.recipientId === loan.ownerId ? loan.borrowerId : loan.ownerId;
    const otherParty = await ctx.db.get("users", otherPartyId);
    return {
      eventId: event._id,
      type: event.type,
      occurredAt: event._creationTime,
      loan: {
        id: loan._id,
        toolName: tool?.name ?? "a tool",
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
      },
      recipient: {
        name: recipient.name,
        email: recipient.email ?? null,
      },
      otherPartyName: otherParty?.name ?? "A neighbor",
    };
  },
});

export const deliver = internalAction({
  args: { eventId: v.id("notificationEvents") },
  handler: async (ctx, args) => {
    const payload = await ctx.runQuery(internal.notifications.payloadFor, {
      eventId: args.eventId,
    });
    if (payload === null) return null;

    const url = env.N8N_WEBHOOK_URL;
    const secret = env.LENDLOOP_WEBHOOK_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.notifications.recordAttempt, {
        eventId: args.eventId,
        error:
          "N8N_WEBHOOK_URL or LENDLOOP_WEBHOOK_SECRET is not set in Convex.",
        retry: false,
      });
      return null;
    }

    const body = JSON.stringify(payload);
    const { timestamp, signature } = await sign(
      secret,
      WEBHOOK_TARGET,
      body,
      Date.now(),
    );

    let error: string | undefined;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) error = `n8n answered HTTP ${response.status}.`;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The request failed.";
    }

    await ctx.runMutation(internal.notifications.recordAttempt, {
      eventId: args.eventId,
      error,
      retry: true,
    });
    return null;
  },
});

/**
 * Stores the outcome of one delivery attempt. On failure it either schedules
 * the next try (with a growing wait) or, once attempts run out, marks the
 * event failed and writes a row admins can see.
 */
export const recordAttempt = internalMutation({
  args: {
    eventId: v.id("notificationEvents"),
    error: v.optional(v.string()),
    retry: v.boolean(),
  },
  handler: async (ctx, args) => {
    const event = await ctx.db.get("notificationEvents", args.eventId);
    if (event === null || event.status !== "pending") return null;
    const attempts = event.attempts + 1;

    if (args.error === undefined) {
      await ctx.db.patch("notificationEvents", event._id, {
        status: "delivered",
        attempts,
      });
      return null;
    }

    const error = args.error.slice(0, 300);
    if (args.retry && attempts < MAX_ATTEMPTS) {
      await ctx.db.patch("notificationEvents", event._id, {
        attempts,
        lastError: error,
      });
      await ctx.scheduler.runAfter(
        BACKOFF_MS[attempts - 1],
        internal.notifications.deliver,
        { eventId: event._id },
      );
      return null;
    }

    await ctx.db.patch("notificationEvents", event._id, {
      status: "failed",
      attempts,
      lastError: error,
    });
    await ctx.db.insert("automationErrors", {
      source: "convex",
      workflow: "request-notification",
      message: `Could not deliver ${event.type} after ${attempts} attempt(s): ${error}`,
    });
    return null;
  },
});
