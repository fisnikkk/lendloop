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
import { formatDay, useToday } from "@/lib/dates";
import {
  CATEGORIES,
  CONDITIONS,
  categoryLabel,
  conditionLabel,
  type Category,
  type Condition,
} from "@/lib/labels";
import { useAction } from "@/lib/useAction";

type Listing = FunctionReturnType<typeof api.tools.mine>[number];
type Draft = {
  name: string;
  category: Category;
  condition: Condition;
  description: string;
};

const EMPTY: Draft = {
  name: "",
  category: "power_tools",
  condition: "good",
  description: "",
};

export default function ListingsPage() {
  const today = useToday();
  const listings = useQuery(api.tools.mine, today ? { today } : "skip");
  const create = useMutation(api.tools.create);
  const { busy, error, run } = useAction();
  const [formKey, setFormKey] = useState(0);

  return (
    <>
      <PageTitle title="My listings" hint="Tools you are willing to lend." />
      <Card className="mb-6">
        <h2 className="mb-3 font-semibold">List a tool</h2>
        <ListingForm
          key={formKey}
          initial={EMPTY}
          submitLabel="Add listing"
          busy={busy}
          onSubmit={(draft) =>
            void run(() => create(draft)).then(
              (ok) => ok && setFormKey((key) => key + 1),
            )
          }
        />
        <div className="mt-2">
          <ErrorNote message={error} />
        </div>
      </Card>

      {listings === undefined || today === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : listings.length === 0 ? (
        <EmptyState>You have not listed anything yet.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {listings.map((listing) => (
            <li key={listing.id}>
              <ListingRow listing={listing} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ListingRow({ listing }: { listing: Listing }) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const { busy, error, run } = useAction();
  const [editing, setEditing] = useState(false);

  return (
    <Card>
      {editing ? (
        <ListingForm
          initial={listing}
          submitLabel="Save changes"
          busy={busy}
          onCancel={() => setEditing(false)}
          onSubmit={(draft) =>
            void run(() => update({ toolId: listing.id, ...draft })).then(
              (ok) => ok && setEditing(false),
            )
          }
        />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">{listing.name}</h2>
            <p className="text-sm text-muted">
              {categoryLabel(listing.category)} ·{" "}
              {conditionLabel(listing.condition)}
            </p>
            {listing.description ? (
              <p className="mt-1 text-sm">{listing.description}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {listing.availability.state === "available" ? (
              <Badge tone="good">Available</Badge>
            ) : (
              <Badge tone={listing.availability.overdue ? "danger" : "warn"}>
                {listing.availability.overdue
                  ? "Overdue since"
                  : "On loan until"}{" "}
                {formatDay(listing.availability.until)}
              </Badge>
            )}
            <Button onClick={() => setEditing(true)}>Edit</Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void run(() => remove({ toolId: listing.id }))}
            >
              Delete
            </Button>
          </div>
        </div>
      )}
      <div className="mt-2">
        <ErrorNote message={error} />
      </div>
    </Card>
  );
}

function ListingForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  submitLabel: string;
  busy: boolean;
  onSubmit: (draft: Draft) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>({
    name: initial.name,
    category: initial.category,
    condition: initial.condition,
    description: initial.description,
  });

  return (
    <form
      className="grid gap-3 sm:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
    >
      <label className="text-sm sm:col-span-2">
        Name
        <input
          required
          minLength={2}
          maxLength={60}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          className={inputClass}
        />
      </label>
      <label className="text-sm">
        Category
        <select
          value={draft.category}
          onChange={(event) =>
            setDraft({ ...draft, category: event.target.value as Category })
          }
          className={inputClass}
        >
          {CATEGORIES.map((category) => (
            <option key={category.value} value={category.value}>
              {category.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        Condition
        <select
          value={draft.condition}
          onChange={(event) =>
            setDraft({ ...draft, condition: event.target.value as Condition })
          }
          className={inputClass}
        >
          {CONDITIONS.map((condition) => (
            <option key={condition.value} value={condition.value}>
              {condition.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm sm:col-span-4">
        Short description
        <textarea
          rows={2}
          maxLength={280}
          value={draft.description}
          onChange={(event) =>
            setDraft({ ...draft, description: event.target.value })
          }
          className={inputClass}
        />
      </label>
      <div className="flex gap-2 sm:col-span-4">
        <Button type="submit" variant="primary" disabled={busy}>
          {submitLabel}
        </Button>
        {onCancel ? <Button onClick={onCancel}>Cancel</Button> : null}
      </div>
    </form>
  );
}
