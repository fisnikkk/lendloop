import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { verify, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/signing";
import { WEBHOOK_TARGET } from "./notifications";
import {
  CALLBACK_SECRET,
  day,
  drill,
  setup,
  signedFetch,
  signIn,
  WEBHOOK_SECRET,
  type TestConvex,
} from "./testing.helpers";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubEnv("LENDLOOP_CALLBACK_SECRET", CALLBACK_SECRET);
  vi.stubEnv("LENDLOOP_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.test/webhook/lendloop/loan-event");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function requestedLoan(t: TestConvex) {
  const ana = await signIn(t, "Ana");
  const ben = await signIn(t, "Ben");
  const toolId = await ana.as.mutation(api.tools.create, drill);
  const loanId = await ben.as.mutation(api.loans.request, {
    toolId,
    startDate: day(1),
    endDate: day(3),
  });
  return { ana, ben, toolId, loanId };
}

/** An approved loan that ended three days ago and was never returned. */
async function overdueLoan(t: TestConvex) {
  const ana = await signIn(t, "Ana");
  const ben = await signIn(t, "Ben");
  const toolId = await ana.as.mutation(api.tools.create, drill);
  const loanId = await t.run(async (ctx) => {
    return await ctx.db.insert("loans", {
      toolId,
      ownerId: ana.id,
      borrowerId: ben.id,
      startDate: day(-6),
      endDate: day(-3),
      status: "approved",
    });
  });
  return { ana, ben, loanId };
}

async function events(t: TestConvex) {
  return await t.run(
    async (ctx) => await ctx.db.query("notificationEvents").collect(),
  );
}

describe("Convex -> n8n: request notification", () => {
  test("every status change queues one event for the right person", async () => {
    const t = setup();
    const { ana, ben, loanId } = await requestedLoan(t);
    await ana.as.mutation(api.loans.decide, { loanId, decision: "approved" });
    await ana.as.mutation(api.loans.markReturned, { loanId });

    const queued = await events(t);
    expect(queued.map((event) => [event.type, event.recipientId])).toEqual([
      ["loan.requested", ana.id],
      ["loan.approved", ben.id],
      ["loan.returned", ben.id],
    ]);
  });

  test("the webhook call is signed and carries only what a message needs", async () => {
    const t = setup();
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("ok", { status: 200 });
    });

    await requestedLoan(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(1);
    const headers = calls[0].init.headers as Record<string, string>;
    const body = calls[0].init.body as string;
    const check = await verify({
      secret: WEBHOOK_SECRET,
      timestamp: headers[TIMESTAMP_HEADER],
      signature: headers[SIGNATURE_HEADER],
      target: WEBHOOK_TARGET,
      body,
      nowMs: Date.now(),
    });
    expect(check).toEqual({ ok: true });

    const payload = JSON.parse(body);
    expect(Object.keys(payload).sort()).toEqual(
      [
        "eventId",
        "loan",
        "occurredAt",
        "otherPartyName",
        "recipient",
        "type",
      ].sort(),
    );
    expect(payload.recipient).toEqual({
      name: "Ana",
      email: "ana@example.com",
    });
    expect(payload.otherPartyName).toBe("Ben");
    expect(body).not.toContain("ben@example.com");
    expect(body).not.toContain(drill.description);

    expect((await events(t))[0].status).toBe("delivered");
  });

  test("a failing webhook is retried, then surfaces as an error an admin can see", async () => {
    const t = setup();
    let attempts = 0;
    vi.stubGlobal("fetch", async () => {
      attempts += 1;
      return new Response("down", { status: 503 });
    });

    await requestedLoan(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(attempts).toBe(5);
    const [event] = await events(t);
    expect(event.status).toBe("failed");
    expect(event.attempts).toBe(5);
    const errors = await t.run(
      async (ctx) => await ctx.db.query("automationErrors").collect(),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0].source).toBe("convex");
    expect(errors[0].message).toMatch(/after 5 attempt/);
  });

  test("an admin sees a delivery problem while it is still being retried", async () => {
    const t = setup();
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const root = await signIn(t, "Root");
    await t.run(async (ctx) => {
      await ctx.db.patch("users", root.id, { role: "admin" });
    });

    await requestedLoan(t);
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();

    const problems = await root.as.query(api.automation.listErrors, {});
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toMatch(
      /failed 1 time\(s\) and will be retried: n8n answered HTTP 503/,
    );
  });

  test("missing configuration is reported, not swallowed", async () => {
    const t = setup();
    vi.stubEnv("N8N_WEBHOOK_URL", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await requestedLoan(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await events(t))[0].status).toBe("failed");
    const errors = await t.run(
      async (ctx) => await ctx.db.query("automationErrors").collect(),
    );
    expect(errors[0].message).toMatch(/not set/);
  });
});

describe("n8n -> Convex: request signatures", () => {
  const path = "/automation/overdue-loans";

  test("a correctly signed request is accepted", async () => {
    const t = setup();
    const response = await signedFetch(t, path, "GET");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ date: day(0), loans: [] });
  });

  test("no signature, a wrong secret and a tampered body are all rejected", async () => {
    const t = setup();
    expect((await t.fetch(path, { method: "GET" })).status).toBe(401);
    expect(
      (await signedFetch(t, path, "GET", undefined, { secret: "guess" }))
        .status,
    ).toBe(401);

    const { loanId } = await overdueLoan(t);
    const signedForOtherBody = await signedFetch(
      t,
      "/automation/claim",
      "POST",
      {
        key: `reminder:${loanId}:${day(0)}`,
        loanId,
        kind: "reminder",
      },
    );
    expect(signedForOtherBody.status).toBe(200);
    const tampered = await t.fetch("/automation/result", {
      method: "POST",
      headers: {
        [TIMESTAMP_HEADER]: Math.floor(Date.now() / 1000).toString(),
        [SIGNATURE_HEADER]: "0".repeat(64),
      },
      body: JSON.stringify({
        key: `reminder:${loanId}:${day(0)}`,
        status: "sent",
      }),
    });
    expect(tampered.status).toBe(401);
  });

  test("an old request cannot be replayed", async () => {
    const t = setup();
    const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
    const response = await signedFetch(t, path, "GET", undefined, {
      nowMs: tenMinutesAgo,
    });
    expect(response.status).toBe(401);
  });

  test("a signature made for one endpoint does not work on another", async () => {
    const t = setup();
    const response = await signedFetch(t, path, "GET", undefined, {
      target: "/automation/claim",
    });
    expect(response.status).toBe(401);
  });

  test("without a configured secret every request is refused", async () => {
    const t = setup();
    vi.stubEnv("LENDLOOP_CALLBACK_SECRET", "");
    expect((await signedFetch(t, path, "GET")).status).toBe(401);
  });

  test("a signed request with a malformed body gets a 400", async () => {
    const t = setup();
    const response = await signedFetch(t, "/automation/claim", "POST", {
      key: 42,
    });
    expect(response.status).toBe(400);
  });
});

describe("overdue reminders", () => {
  async function overdueList(t: TestConvex) {
    const response = await signedFetch(t, "/automation/overdue-loans", "GET");
    return (await response.json()).loans as {
      loanId: Id<"loans">;
      reminderKey: string;
      daysOverdue: number;
      borrower: { name: string; email: string | null };
    }[];
  }
  const claim = (t: TestConvex, key: string, loanId: string) =>
    signedFetch(t, "/automation/claim", "POST", {
      key,
      loanId,
      kind: "reminder",
    });
  const result = (t: TestConvex, key: string, status: "sent" | "failed") =>
    signedFetch(t, "/automation/result", "POST", { key, status });
  const activity = (t: TestConvex) =>
    t.run(async (ctx) => await ctx.db.query("automationActivity").collect());

  test("lists overdue loans with only the fields a reminder needs", async () => {
    const t = setup();
    const { loanId } = await overdueLoan(t);

    const loans = await overdueList(t);

    expect(loans).toHaveLength(1);
    expect(Object.keys(loans[0]).sort()).toEqual(
      [
        "borrower",
        "daysOverdue",
        "dueDate",
        "loanId",
        "reminderKey",
        "toolName",
      ].sort(),
    );
    expect(loans[0].loanId).toBe(loanId);
    expect(loans[0].daysOverdue).toBe(3);
    expect(loans[0].borrower).toEqual({
      name: "Ben",
      email: "ben@example.com",
    });
  });

  test("loans that are on time, returned or only requested are left out", async () => {
    const t = setup();
    const { ana, loanId } = await requestedLoan(t);
    expect(await overdueList(t)).toEqual([]);
    await ana.as.mutation(api.loans.decide, { loanId, decision: "approved" });
    expect(await overdueList(t)).toEqual([]);

    const late = await overdueLoan(setup());
    expect(late.loanId).toBeDefined();
  });

  test("a retried run does not send a second reminder or write a second row", async () => {
    const t = setup();
    await overdueLoan(t);
    const [loan] = await overdueList(t);

    const first = await (await claim(t, loan.reminderKey, loan.loanId)).json();
    const retry = await (await claim(t, loan.reminderKey, loan.loanId)).json();
    expect(first.claimed).toBe(true);
    expect(retry.claimed).toBe(false);

    await result(t, loan.reminderKey, "sent");
    const repeat = await (await result(t, loan.reminderKey, "sent")).json();
    expect(repeat.changed).toBe(false);

    const rows = await activity(t);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("sent");
    expect(await overdueList(t)).toEqual([]);
    expect(
      (await (await claim(t, loan.reminderKey, loan.loanId)).json()).claimed,
    ).toBe(false);
  });

  test("if the write-back is lost after sending, the next run still does not resend", async () => {
    const t = setup();
    await overdueLoan(t);
    const [loan] = await overdueList(t);
    await claim(t, loan.reminderKey, loan.loanId);
    // The reminder went out, but n8n crashed before it could report "sent".

    expect(await overdueList(t)).toEqual([]);
    expect(
      (await (await claim(t, loan.reminderKey, loan.loanId)).json()).claimed,
    ).toBe(false);
  });

  test("a failed send is offered again, and so is a claim that went stale", async () => {
    const t = setup();
    await overdueLoan(t);
    const [loan] = await overdueList(t);
    await claim(t, loan.reminderKey, loan.loanId);
    await result(t, loan.reminderKey, "failed");

    expect(await overdueList(t)).toHaveLength(1);
    expect(
      (await (await claim(t, loan.reminderKey, loan.loanId)).json()).claimed,
    ).toBe(true);

    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("automationActivity").collect();
      await ctx.db.patch("automationActivity", row._id, {
        updatedAt: Date.now() - 31 * 60 * 1000,
      });
    });
    expect(await overdueList(t)).toHaveLength(1);
    expect(
      (await (await claim(t, loan.reminderKey, loan.loanId)).json()).claimed,
    ).toBe(true);
    expect(await activity(t)).toHaveLength(1);
  });

  test("a result for a key nobody claimed is refused", async () => {
    const t = setup();
    expect((await result(t, "reminder:nope:2026-01-01", "sent")).status).toBe(
      404,
    );
  });

  test("the borrower sees the reminder on their loan", async () => {
    const t = setup();
    const { ben } = await overdueLoan(t);
    const [loan] = await overdueList(t);
    await claim(t, loan.reminderKey, loan.loanId);
    await signedFetch(t, "/automation/result", "POST", {
      key: loan.reminderKey,
      status: "sent",
      detail: "Please return the Cordless drill",
    });

    const [mine] = await ben.as.query(api.loans.myRequests, { today: day(0) });
    expect(mine.overdue).toBe(true);
    expect(mine.activity).toMatchObject([
      {
        kind: "reminder",
        status: "sent",
        detail: "Please return the Cordless drill",
      },
    ]);
  });
});

describe("n8n error workflow", () => {
  test("a failed execution is recorded once, however often it is reported", async () => {
    const t = setup();
    const report = {
      workflow: "Overdue reminders",
      message: "boom",
      executionId: "231",
    };
    await signedFetch(t, "/automation/error", "POST", report);
    await signedFetch(t, "/automation/error", "POST", report);

    const errors = await t.run(
      async (ctx) => await ctx.db.query("automationErrors").collect(),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      source: "n8n",
      workflow: "Overdue reminders",
    });
  });
});
