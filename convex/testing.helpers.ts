/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { Id } from "./_generated/dataModel";
import { api } from "./_generated/api";
import schema from "./schema";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/signing";

export const modules = import.meta.glob("./**/*.ts");

export const CALLBACK_SECRET = "test-callback-secret";
export const WEBHOOK_SECRET = "test-webhook-secret";

export function setup() {
  return convexTest(schema, modules);
}

export type TestConvex = ReturnType<typeof setup>;

/** Signs someone in and creates their profile, the way the app does on first visit. */
export async function signIn(t: TestConvex, name: string) {
  const person = t.withIdentity({
    subject: `user_${name.toLowerCase()}`,
    issuer: "https://clerk.test",
    givenName: name,
    email: `${name.toLowerCase()}@example.com`,
    emailVerified: true,
  });
  const id = (await person.mutation(api.users.ensure, {})) as Id<"users">;
  return { as: person, id };
}

export async function makeAdmin(t: TestConvex, userId: Id<"users">) {
  await t.run(async (ctx) => {
    await ctx.db.patch("users", userId, { role: "admin" });
  });
}

export function day(offset: number): string {
  return new Date(Date.now() + offset * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export const drill = {
  name: "Cordless drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "18V, two batteries.",
};

/** Calls one of the n8n-facing endpoints with a valid signature. */
export async function signedFetch(
  t: TestConvex,
  path: string,
  method: "GET" | "POST",
  payload?: unknown,
  overrides: { secret?: string; target?: string; nowMs?: number } = {},
) {
  const body = payload === undefined ? "" : JSON.stringify(payload);
  const { timestamp, signature } = await sign(
    overrides.secret ?? CALLBACK_SECRET,
    overrides.target ?? path,
    body,
    overrides.nowMs ?? Date.now(),
  );
  return await t.fetch(path, {
    method,
    headers: { [TIMESTAMP_HEADER]: timestamp, [SIGNATURE_HEADER]: signature },
    body: method === "GET" ? undefined : body,
  });
}
