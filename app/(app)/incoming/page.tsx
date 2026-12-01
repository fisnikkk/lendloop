"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import LoanRow from "@/components/LoanRow";
import { Button, EmptyState, ErrorNote, PageTitle } from "@/components/ui";
import { useToday } from "@/lib/dates";
import { useAction } from "@/lib/useAction";

type Incoming = FunctionReturnType<typeof api.loans.incoming>[number];

export default function IncomingPage() {
  const today = useToday();
  const loans = useQuery(api.loans.incoming, today ? { today } : "skip");

  return (
    <>
      <PageTitle
        title="Incoming requests"
        hint="Requests and loans for the tools you have listed."
      />
      {loans === undefined || today === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : loans.length === 0 ? (
        <EmptyState>Nobody has asked to borrow your tools yet.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {loans.map((loan) => (
            <li key={loan.id}>
              <IncomingRow loan={loan} today={today} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function IncomingRow({ loan, today }: { loan: Incoming; today: string }) {
  const decide = useMutation(api.loans.decide);
  const markReturned = useMutation(api.loans.markReturned);
  const { busy, error, run } = useAction();
  return (
    <div className="space-y-2">
      <LoanRow loan={loan} today={today}>
        {loan.status === "pending" ? (
          <>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  decide({ loanId: loan.id, decision: "approved" }),
                )
              }
            >
              Approve
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void run(() =>
                  decide({ loanId: loan.id, decision: "declined" }),
                )
              }
            >
              Decline
            </Button>
          </>
        ) : null}
        {loan.status === "approved" ? (
          <Button
            disabled={busy}
            onClick={() => void run(() => markReturned({ loanId: loan.id }))}
          >
            Mark returned
          </Button>
        ) : null}
      </LoanRow>
      <ErrorNote message={error} />
    </div>
  );
}
