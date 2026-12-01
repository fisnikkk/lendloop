import { daysAgo } from "@/lib/dates";

type Entry = {
  kind: "notification" | "reminder";
  status: "claimed" | "sent" | "failed";
  detail: string | null;
  at: number;
};

function describe(entry: Entry, today: string): string {
  const what = entry.kind === "reminder" ? "Reminder" : "Notification";
  if (entry.status === "sent") {
    // `detail` is the subject line of the message that went out.
    const subject = entry.detail ? `: "${entry.detail}"` : "";
    return `${what} sent ${daysAgo(entry.at, today)}${subject}`;
  }
  if (entry.status === "failed")
    return `${what} failed ${daysAgo(entry.at, today)}`;
  return `${what} being sent`;
}

/**
 * What automation last did for a loan, e.g. "Reminder sent 2 days ago".
 * Entries arrive newest first; only the latest of each kind is shown.
 */
export default function Activity({
  entries,
  today,
}: {
  entries: Entry[];
  today: string;
}) {
  const latest = (["reminder", "notification"] as const)
    .map((kind) => entries.find((entry) => entry.kind === kind))
    .filter((entry) => entry !== undefined);
  if (latest.length === 0) return null;
  return (
    <ul className="mt-2 space-y-0.5 text-xs text-muted">
      {latest.map((entry) => (
        <li key={entry.kind}>{describe(entry, today)}</li>
      ))}
    </ul>
  );
}
