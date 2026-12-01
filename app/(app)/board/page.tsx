"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  PageTitle,
  inputClass,
} from "@/components/ui";
import { addDays, formatDay, useToday } from "@/lib/dates";
import {
  CATEGORIES,
  categoryLabel,
  conditionLabel,
  type Category,
} from "@/lib/labels";
import { useAction } from "@/lib/useAction";

type Tool = FunctionReturnType<typeof api.tools.list>[number];

export default function BoardPage() {
  const today = useToday();
  const [category, setCategory] = useState<Category | "all">("all");
  const me = useQuery(api.users.me, {});
  const tools = useQuery(
    api.tools.list,
    today
      ? { today, category: category === "all" ? undefined : category }
      : "skip",
  );

  return (
    <>
      <PageTitle title="Board" hint="Every tool your neighbors are lending." />
      <div
        className="mb-4 flex flex-wrap gap-2"
        role="group"
        aria-label="Filter by category"
      >
        {[{ value: "all" as const, label: "All" }, ...CATEGORIES].map(
          (option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={category === option.value}
              onClick={() => setCategory(option.value)}
              className={`rounded-full border px-3 py-1 text-sm ${
                category === option.value
                  ? "border-accent bg-accent-soft font-medium text-accent"
                  : "border-line bg-surface text-muted hover:text-foreground"
              }`}
            >
              {option.label}
            </button>
          ),
        )}
      </div>

      {tools === undefined || today === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : tools.length === 0 ? (
        <EmptyState>No tools in this category yet.</EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool.id}>
              <ToolCard
                tool={tool}
                today={today}
                isAdmin={me?.role === "admin"}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ToolCard({
  tool,
  today,
  isAdmin,
}: {
  tool: Tool;
  today: string;
  isAdmin: boolean;
}) {
  const request = useMutation(api.loans.request);
  const remove = useMutation(api.tools.remove);
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(addDays(today, 2));

  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{tool.name}</h2>
          <p className="text-sm text-muted">
            {categoryLabel(tool.category)} · {conditionLabel(tool.condition)}
          </p>
        </div>
        {tool.availability.state === "available" ? (
          <Badge tone="good">Available</Badge>
        ) : (
          <Badge tone={tool.availability.overdue ? "danger" : "warn"}>
            {tool.availability.overdue
              ? `Overdue since ${formatDay(tool.availability.until)}`
              : `On loan until ${formatDay(tool.availability.until)}`}
          </Badge>
        )}
      </div>
      {tool.description ? <p className="text-sm">{tool.description}</p> : null}
      <p className="text-sm text-muted">
        {tool.isMine ? "Your listing" : `Lent by ${tool.ownerName}`}
        {tool.ownerTrusted ? (
          <span className="ml-2">
            <Badge tone="good">Trusted Lender</Badge>
          </span>
        ) : null}
      </p>

      <div className="mt-auto space-y-2">
        {tool.isMine ? null : tool.requestedByMe ? (
          <p className="text-sm text-muted">You have asked to borrow this.</p>
        ) : open ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() =>
                request({ toolId: tool.id, startDate, endDate }),
              ).then((ok) => ok && setOpen(false));
            }}
          >
            <label className="text-xs text-muted">
              From
              <input
                type="date"
                required
                min={today}
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="text-xs text-muted">
              To
              <input
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className={inputClass}
              />
            </label>
            <Button type="submit" variant="primary" disabled={busy}>
              Send request
            </Button>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
          </form>
        ) : (
          <Button variant="primary" onClick={() => setOpen(true)}>
            Ask to borrow
          </Button>
        )}
        {isAdmin && !tool.isMine ? (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => void run(() => remove({ toolId: tool.id }))}
          >
            Remove listing (admin)
          </Button>
        ) : null}
        <ErrorNote message={error} />
      </div>
    </Card>
  );
}
