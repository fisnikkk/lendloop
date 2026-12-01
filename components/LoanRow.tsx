import type { ReactNode } from "react";
import Activity from "@/components/Activity";
import { Badge, Card } from "@/components/ui";
import { formatRange } from "@/lib/dates";
import { LOAN_STATUS_LABEL } from "@/lib/labels";

export type Loan = {
  toolName: string;
  startDate: string;
  endDate: string;
  status: keyof typeof LOAN_STATUS_LABEL;
  overdue: boolean;
  ownerName: string | null;
  borrowerName: string | null;
  activity: {
    kind: "notification" | "reminder";
    status: "claimed" | "sent" | "failed";
    detail: string | null;
    at: number;
  }[];
};

const TONE = {
  pending: "warn",
  approved: "good",
  declined: "neutral",
  cancelled: "neutral",
  returned: "neutral",
} as const;

/** One loan or request, as shown on My requests, Incoming requests and Admin. */
export default function LoanRow({
  loan,
  today,
  children,
}: {
  loan: Loan;
  today: string;
  children?: ReactNode;
}) {
  const people = [
    loan.ownerName ? `Lent by ${loan.ownerName}` : null,
    loan.borrowerName ? `Borrower: ${loan.borrowerName}` : null,
  ].filter(Boolean);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{loan.toolName}</h2>
          <p className="text-sm text-muted">
            {formatRange(loan.startDate, loan.endDate)}
            {people.length > 0 ? ` · ${people.join(" · ")}` : ""}
          </p>
          <Activity entries={loan.activity} today={today} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {loan.overdue ? (
            <Badge tone="danger">Overdue</Badge>
          ) : (
            <Badge tone={TONE[loan.status]}>
              {LOAN_STATUS_LABEL[loan.status]}
            </Badge>
          )}
          {children}
        </div>
      </div>
    </Card>
  );
}
