"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import LoanRow from "@/components/LoanRow";
import { Button, EmptyState, ErrorNote, PageTitle } from "@/components/ui";
import { useToday } from "@/lib/dates";
import { useAction } from "@/lib/useAction";

type Request = FunctionReturnType<typeof api.loans.myRequests>[number];

export default function RequestsPage() {
  const today = useToday();
  const requests = useQuery(api.loans.myRequests, today ? { today } : "skip");

  return (
    <>
      <PageTitle title="My requests" hint="Tools you have asked to borrow." />
      {requests === undefined || today === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : requests.length === 0 ? (
        <EmptyState>You have not asked to borrow anything yet.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {requests.map((request) => (
            <li key={request.id}>
              <RequestRow request={request} today={today} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function RequestRow({ request, today }: { request: Request; today: string }) {
  const cancel = useMutation(api.loans.cancel);
  const { busy, error, run } = useAction();
  return (
    <div className="space-y-2">
      <LoanRow loan={request} today={today}>
        {request.status === "pending" ? (
          <Button
            disabled={busy}
            onClick={() => void run(() => cancel({ loanId: request.id }))}
          >
            Cancel request
          </Button>
        ) : null}
      </LoanRow>
      <ErrorNote message={error} />
    </div>
  );
}
