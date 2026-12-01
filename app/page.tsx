"use client";

import Link from "next/link";
import { SignInButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Badge, EmptyState } from "@/components/ui";
import { useToday } from "@/lib/dates";
import { categoryLabel } from "@/lib/labels";

/** The public page: a tagline, a sign-in button and a read-only list. */
export default function Home() {
  const today = useToday();
  const tools = useQuery(api.tools.listPublic, today ? { today } : "skip");

  return (
    <div className="space-y-10">
      <section className="py-6">
        <h1 className="max-w-xl text-4xl font-semibold tracking-tight">
          Borrow what you need. Lend what you don&apos;t.
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          LendLoop is a tool-lending board for neighbors. List the drill that
          sits in your cupboard, or borrow one for the weekend.
        </p>
        <div className="mt-6">
          <Unauthenticated>
            <SignInButton mode="modal">
              <button className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">
                Sign in to lend or borrow
              </button>
            </SignInButton>
          </Unauthenticated>
          <Authenticated>
            <Link
              href="/board"
              className="inline-block rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
            >
              Go to the board
            </Link>
          </Authenticated>
        </div>
      </section>

      <section aria-labelledby="available">
        <h2 id="available" className="mb-3 text-lg font-semibold">
          Available right now
        </h2>
        {tools === undefined ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : tools.length === 0 ? (
          <EmptyState>
            Nothing is listed yet. Sign in and be the first to lend something.
          </EmptyState>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((tool) => (
              <li
                key={tool.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3"
              >
                <span className="font-medium">{tool.name}</span>
                <Badge>{categoryLabel(tool.category)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
