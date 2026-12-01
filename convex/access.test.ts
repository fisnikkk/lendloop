import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import { api, internal } from "./_generated/api";
import { day, drill, makeAdmin, setup, signIn } from "./testing.helpers";

// Loan changes schedule a delivery action. These tests are about permissions,
// so the scheduler is frozen and never runs it.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("public page", () => {
  test("a signed-out visitor sees name and category only", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    await ana.as.mutation(api.tools.create, drill);

    const tools = await t.query(api.tools.listPublic, { today: day(0) });

    expect(tools).toHaveLength(1);
    expect(Object.keys(tools[0]).sort()).toEqual(["category", "id", "name"]);
  });

  test("a tool that is out on loan is not listed as available", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    const ben = await signIn(t, "Ben");
    const toolId = await ana.as.mutation(api.tools.create, drill);
    const loanId = await ben.as.mutation(api.loans.request, {
      toolId,
      startDate: day(0),
      endDate: day(2),
    });
    await ana.as.mutation(api.loans.decide, { loanId, decision: "approved" });

    expect(await t.query(api.tools.listPublic, { today: day(0) })).toEqual([]);
  });

  test("everything else needs a sign-in", async () => {
    const t = setup();
    await expect(t.query(api.tools.list, { today: day(0) })).rejects.toThrow(
      /Sign in/,
    );
    await expect(t.mutation(api.tools.create, drill)).rejects.toThrow(
      /Sign in/,
    );
    await expect(t.query(api.loans.listAll, { today: day(0) })).rejects.toThrow(
      /Sign in/,
    );
  });
});

describe("listings", () => {
  test("only the owner can edit a listing, and an admin cannot either", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    const ben = await signIn(t, "Ben");
    const root = await signIn(t, "Root");
    await makeAdmin(t, root.id);
    const toolId = await ana.as.mutation(api.tools.create, drill);
    const edit = { toolId, ...drill, name: "Hijacked" };

    await expect(ben.as.mutation(api.tools.update, edit)).rejects.toThrow(
      /own listings/,
    );
    await expect(root.as.mutation(api.tools.update, edit)).rejects.toThrow(
      /own listings/,
    );
    await ana.as.mutation(api.tools.update, { ...edit, name: "Drill (18V)" });

    const [mine] = await ana.as.query(api.tools.mine, { today: day(0) });
    expect(mine.name).toBe("Drill (18V)");
  });

  test("another user cannot remove a listing, an admin can", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    const ben = await signIn(t, "Ben");
    const root = await signIn(t, "Root");
    await makeAdmin(t, root.id);
    const toolId = await ana.as.mutation(api.tools.create, drill);

    await expect(ben.as.mutation(api.tools.remove, { toolId })).rejects.toThrow(
      /own listings/,
    );
    await root.as.mutation(api.tools.remove, { toolId });

    expect(await ana.as.query(api.tools.mine, { today: day(0) })).toEqual([]);
  });

  test("removing a listing declines its open requests", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    const ben = await signIn(t, "Ben");
    const toolId = await ana.as.mutation(api.tools.create, drill);
    await ben.as.mutation(api.loans.request, {
      toolId,
      startDate: day(1),
      endDate: day(2),
    });

    await ana.as.mutation(api.tools.remove, { toolId });

    const [request] = await ben.as.query(api.loans.myRequests, {
      today: day(0),
    });
    expect(request.status).toBe("declined");
  });

  test("bad input is rejected on the server", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    await expect(
      ana.as.mutation(api.tools.create, { ...drill, name: "x" }),
    ).rejects.toThrow(/between 2 and 60/);
    await expect(
      ana.as.mutation(api.tools.create, {
        ...drill,
        description: "x".repeat(281),
      }),
    ).rejects.toThrow(/280/);
  });
});

describe("requests and loans", () => {
  async function scene() {
    const t = setup();
    const ana = await signIn(t, "Ana"); // owner
    const ben = await signIn(t, "Ben"); // borrower
    const cy = await signIn(t, "Cy"); // bystander
    const toolId = await ana.as.mutation(api.tools.create, drill);
    const loanId = await ben.as.mutation(api.loans.request, {
      toolId,
      startDate: day(1),
      endDate: day(3),
    });
    return { t, ana, ben, cy, toolId, loanId };
  }

  test("only the tool's owner can approve or decline", async () => {
    const { ana, ben, cy, loanId } = await scene();
    const approve = { loanId, decision: "approved" as const };

    await expect(ben.as.mutation(api.loans.decide, approve)).rejects.toThrow(
      /owner/,
    );
    await expect(cy.as.mutation(api.loans.decide, approve)).rejects.toThrow(
      /owner/,
    );
    await ana.as.mutation(api.loans.decide, approve);
    await expect(ana.as.mutation(api.loans.decide, approve)).rejects.toThrow(
      /already been answered/,
    );
  });

  test("an admin has no say over other people's requests", async () => {
    const { t, loanId } = await scene();
    const root = await signIn(t, "Root");
    await makeAdmin(t, root.id);

    await expect(
      root.as.mutation(api.loans.decide, { loanId, decision: "approved" }),
    ).rejects.toThrow(/owner/);
    await expect(
      root.as.mutation(api.loans.markReturned, { loanId }),
    ).rejects.toThrow(/owner/);
  });

  test("only the borrower can cancel, and only while it is open", async () => {
    const { ana, ben, cy, loanId } = await scene();

    await expect(ana.as.mutation(api.loans.cancel, { loanId })).rejects.toThrow(
      /own requests/,
    );
    await expect(cy.as.mutation(api.loans.cancel, { loanId })).rejects.toThrow(
      /own requests/,
    );
    await ben.as.mutation(api.loans.cancel, { loanId });
    await expect(ben.as.mutation(api.loans.cancel, { loanId })).rejects.toThrow(
      /open requests/,
    );
  });

  test("only the owner can mark a loan returned", async () => {
    const { ana, ben, loanId } = await scene();
    await ana.as.mutation(api.loans.decide, { loanId, decision: "approved" });

    await expect(
      ben.as.mutation(api.loans.markReturned, { loanId }),
    ).rejects.toThrow(/owner/);
    await ana.as.mutation(api.loans.markReturned, { loanId });

    const [loan] = await ana.as.query(api.loans.incoming, { today: day(0) });
    expect(loan.status).toBe("returned");
  });

  test("each person sees only their own side", async () => {
    const { ana, ben, cy } = await scene();

    expect(
      await ana.as.query(api.loans.incoming, { today: day(0) }),
    ).toHaveLength(1);
    expect(
      await ana.as.query(api.loans.myRequests, { today: day(0) }),
    ).toHaveLength(0);
    expect(
      await ben.as.query(api.loans.myRequests, { today: day(0) }),
    ).toHaveLength(1);
    expect(
      await ben.as.query(api.loans.incoming, { today: day(0) }),
    ).toHaveLength(0);
    expect(
      await cy.as.query(api.loans.myRequests, { today: day(0) }),
    ).toHaveLength(0);
    expect(
      await cy.as.query(api.loans.incoming, { today: day(0) }),
    ).toHaveLength(0);
  });

  test("you cannot borrow your own tool, book the past, or double-book", async () => {
    const { ana, ben, cy, toolId, loanId } = await scene();

    await expect(
      ana.as.mutation(api.loans.request, {
        toolId,
        startDate: day(1),
        endDate: day(2),
      }),
    ).rejects.toThrow(/your own tool/);
    await expect(
      cy.as.mutation(api.loans.request, {
        toolId,
        startDate: day(-5),
        endDate: day(2),
      }),
    ).rejects.toThrow(/in the past/);
    await expect(
      cy.as.mutation(api.loans.request, {
        toolId,
        startDate: day(1),
        endDate: day(60),
      }),
    ).rejects.toThrow(/at most 30 days/);
    await expect(
      ben.as.mutation(api.loans.request, {
        toolId,
        startDate: day(5),
        endDate: day(6),
      }),
    ).rejects.toThrow(/already have an open request/);

    await ana.as.mutation(api.loans.decide, { loanId, decision: "approved" });
    await expect(
      cy.as.mutation(api.loans.request, {
        toolId,
        startDate: day(2),
        endDate: day(4),
      }),
    ).rejects.toThrow(/already booked/);
  });
});

describe("admin", () => {
  test("only an admin can see all loans, lenders and automation errors", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    const root = await signIn(t, "Root");
    await makeAdmin(t, root.id);
    await ana.as.mutation(api.tools.create, drill);

    await expect(
      ana.as.query(api.loans.listAll, { today: day(0) }),
    ).rejects.toThrow(/Admins only/);
    await expect(ana.as.query(api.users.listLenders, {})).rejects.toThrow(
      /Admins only/,
    );
    await expect(ana.as.query(api.automation.listErrors, {})).rejects.toThrow(
      /Admins only/,
    );

    expect(await root.as.query(api.loans.listAll, { today: day(0) })).toEqual(
      [],
    );
    expect(await root.as.query(api.automation.listErrors, {})).toEqual([]);
    const lenders = await root.as.query(api.users.listLenders, {});
    expect(lenders.map((lender) => lender.name)).toEqual(["Ana"]);
    expect(lenders[0]).not.toHaveProperty("email");
  });

  test("only an admin can mark a Trusted Lender", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    const ben = await signIn(t, "Ben");
    const root = await signIn(t, "Root");
    await makeAdmin(t, root.id);

    await expect(
      ben.as.mutation(api.users.setTrustedLender, {
        userId: ben.id,
        trusted: true,
      }),
    ).rejects.toThrow(/Admins only/);
    await root.as.mutation(api.users.setTrustedLender, {
      userId: ana.id,
      trusted: true,
    });

    expect((await ana.as.query(api.users.me, {}))?.trustedLender).toBe(true);
  });

  test("a role is set by email or by id, through the internal function only", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    const ben = await signIn(t, "Ben");

    await t.mutation(internal.users.setRole, {
      email: "ana@example.com",
      role: "admin",
    });
    await t.mutation(internal.users.setRole, { userId: ben.id, role: "admin" });
    expect((await ana.as.query(api.users.me, {}))?.role).toBe("admin");
    expect((await ben.as.query(api.users.me, {}))?.role).toBe("admin");

    await expect(
      t.mutation(internal.users.setRole, {
        email: "nobody@example.com",
        role: "admin",
      }),
    ).rejects.toThrow(/No user with a verified email/);
    await expect(
      t.mutation(internal.users.setRole, { role: "admin" }),
    ).rejects.toThrow(/exactly one/);
  });

  test("signing in again never changes a role", async () => {
    const t = setup();
    const ana = await signIn(t, "Ana");
    expect((await ana.as.query(api.users.me, {}))?.role).toBe("user");
    await makeAdmin(t, ana.id);
    await ana.as.mutation(api.users.ensure, {});
    expect((await ana.as.query(api.users.me, {}))?.role).toBe("admin");
  });
});
