import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { toDateString } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/signing";

/**
 * The endpoints n8n calls. Every one of them checks the request signature
 * before it reads anything, and answers with as little as it can on failure.
 */

const http = httpRouter();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Wraps a handler so it only runs for a correctly signed, fresh request. */
function signed(
  path: string,
  handler: (ctx: ActionCtx, body: string) => Promise<Response>,
) {
  return httpAction(async (ctx, request) => {
    const body = await request.text();
    const result = await verify({
      secret: env.LENDLOOP_CALLBACK_SECRET,
      timestamp: request.headers.get(TIMESTAMP_HEADER),
      signature: request.headers.get(SIGNATURE_HEADER),
      target: path,
      body,
      nowMs: Date.now(),
    });
    if (!result.ok) {
      // The reason goes to the server log only, never back to the caller.
      console.warn(`Rejected ${path}: ${result.reason}`);
      return json({ error: "unauthorized" }, 401);
    }
    return await handler(ctx, body);
  });
}

function parseObject(body: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const OVERDUE_PATH = "/automation/overdue-loans";
http.route({
  path: OVERDUE_PATH,
  method: "GET",
  handler: signed(OVERDUE_PATH, async (ctx) => {
    const nowMs = Date.now();
    const today = toDateString(nowMs);
    const loans = await ctx.runQuery(internal.automation.overdueLoans, {
      today,
      nowMs,
    });
    return json({ date: today, loans });
  }),
});

const CLAIM_PATH = "/automation/claim";
http.route({
  path: CLAIM_PATH,
  method: "POST",
  handler: signed(CLAIM_PATH, async (ctx, body) => {
    const input = parseObject(body);
    if (
      input === null ||
      typeof input.key !== "string" ||
      typeof input.loanId !== "string" ||
      (input.kind !== "reminder" && input.kind !== "notification")
    ) {
      return json({ error: "expected { key, loanId, kind }" }, 400);
    }
    const result = await ctx.runMutation(internal.automation.claim, {
      key: input.key,
      loanId: input.loanId,
      kind: input.kind,
    });
    if (!result.ok) return json({ error: result.reason }, 400);
    return json(result);
  }),
});

const RESULT_PATH = "/automation/result";
http.route({
  path: RESULT_PATH,
  method: "POST",
  handler: signed(RESULT_PATH, async (ctx, body) => {
    const input = parseObject(body);
    if (
      input === null ||
      typeof input.key !== "string" ||
      (input.status !== "sent" && input.status !== "failed") ||
      (input.detail !== undefined && typeof input.detail !== "string")
    ) {
      return json({ error: "expected { key, status, detail? }" }, 400);
    }
    const result = await ctx.runMutation(internal.automation.recordResult, {
      key: input.key,
      status: input.status,
      detail: input.detail,
    });
    if (!result.ok) return json({ error: result.reason }, 404);
    return json(result);
  }),
});

const ERROR_PATH = "/automation/error";
http.route({
  path: ERROR_PATH,
  method: "POST",
  handler: signed(ERROR_PATH, async (ctx, body) => {
    const input = parseObject(body);
    if (
      input === null ||
      typeof input.workflow !== "string" ||
      typeof input.message !== "string" ||
      (input.executionId !== undefined && typeof input.executionId !== "string")
    ) {
      return json(
        { error: "expected { workflow, message, executionId? }" },
        400,
      );
    }
    const result = await ctx.runMutation(internal.automation.recordError, {
      workflow: input.workflow,
      message: input.message,
      executionId: input.executionId,
    });
    return json(result);
  }),
});

export default http;
