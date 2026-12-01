"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import LoanRow from "@/components/LoanRow";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  PageTitle,
} from "@/components/ui";
import { daysAgo, useToday } from "@/lib/dates";
import { useAction } from "@/lib/useAction";

/**
 * The admin screen. Hiding it from other users is a courtesy: each query and
 * mutation used here checks the admin role on the server and refuses anyone else.
 */
export default function AdminPage() {
  const me = useQuery(api.users.me, {});
  if (me === undefined) return <p className="text-sm text-muted">Loading…</p>;
  if (me === null || me.role !== "admin") {
    return <EmptyState>This page is for admins.</EmptyState>;
  }
  return <AdminContent />;
}

function AdminContent() {
  const today = useToday();
  const loans = useQuery(api.loans.listAll, today ? { today } : "skip");
  const lenders = useQuery(api.users.listLenders, {});
  const errors = useQuery(api.automation.listErrors, {});
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { busy, error, run } = useAction();

  return (
    <div className="space-y-10">
      <PageTitle
        title="Admin"
        hint="All loans, Trusted Lender badges and automation health. Listings can be removed from the Board."
      />

      <section aria-labelledby="lenders">
        <h2 id="lenders" className="mb-3 text-lg font-semibold">
          Lenders
        </h2>
        <ErrorNote message={error} />
        {lenders === undefined ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : lenders.length === 0 ? (
          <EmptyState>Nobody has listed a tool yet.</EmptyState>
        ) : (
          <ul className="space-y-2">
            {lenders.map((lender) => (
              <li key={lender.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3">
                  <p>
                    <span className="font-medium">{lender.name}</span>
                    <span className="ml-2 text-sm text-muted">
                      {lender.listings}{" "}
                      {lender.listings === 1 ? "listing" : "listings"}
                    </span>
                    {lender.trustedLender ? (
                      <span className="ml-2">
                        <Badge tone="good">Trusted Lender</Badge>
                      </span>
                    ) : null}
                  </p>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        setTrusted({
                          userId: lender.id,
                          trusted: !lender.trustedLender,
                        }),
                      )
                    }
                  >
                    {lender.trustedLender
                      ? "Remove badge"
                      : "Mark as Trusted Lender"}
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="all-loans">
        <h2 id="all-loans" className="mb-3 text-lg font-semibold">
          All loans
        </h2>
        {loans === undefined || today === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : loans.length === 0 ? (
          <EmptyState>No loans yet.</EmptyState>
        ) : (
          <ul className="space-y-3">
            {loans.map((loan) => (
              <li key={loan.id}>
                <LoanRow loan={loan} today={today} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="automation">
        <h2 id="automation" className="mb-3 text-lg font-semibold">
          Automation problems
        </h2>
        {errors === undefined || today === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : errors.length === 0 ? (
          <EmptyState>
            No failed runs. Notifications and reminders are going out.
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {errors.map((problem) => (
              <li key={problem.id}>
                <Card>
                  <p className="text-sm">{problem.message}</p>
                  <p className="mt-1 text-xs text-muted">
                    {problem.workflow ?? "Automation"} · reported by{" "}
                    {problem.source === "n8n" ? "n8n" : "Convex"} ·{" "}
                    {daysAgo(problem.at, today)}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
