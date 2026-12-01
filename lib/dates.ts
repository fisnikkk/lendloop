"use client";

import { useSyncExternalStore } from "react";

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

/** The visitor's calendar day as YYYY-MM-DD, in their own time zone. */
export function localDay(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(day: string, amount: number): string {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return localDay(date);
}

const subscribe = () => () => {};

/**
 * Today's date, or null while the page is still rendering on the server.
 * Queries wait for it, so server and browser never disagree about the day.
 */
export function useToday(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => localDay(),
    () => null,
  );
}

const dayFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
});

export function formatDay(day: string): string {
  return dayFormat.format(new Date(`${day}T12:00:00`));
}

export function formatRange(startDate: string, endDate: string): string {
  return startDate === endDate
    ? formatDay(startDate)
    : `${formatDay(startDate)} to ${formatDay(endDate)}`;
}

/** "today", "yesterday" or "3 days ago", measured in calendar days. */
export function daysAgo(timestamp: number, today: string): string {
  const then = new Date(`${localDay(new Date(timestamp))}T12:00:00`).getTime();
  const now = new Date(`${today}T12:00:00`).getTime();
  const days = Math.max(0, Math.round((now - then) / 86_400_000));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}
