"use client";

import { useEffect, type ReactNode } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

/**
 * Wraps every signed-in page. On first visit it asks the server to create the
 * visitor's profile, and it holds the page back until that profile exists, so
 * pages never have to handle a half-signed-in state.
 */
export default function ProfileGate({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const ensure = useMutation(api.users.ensure);
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");

  useEffect(() => {
    if (isAuthenticated) void ensure({});
  }, [isAuthenticated, ensure]);

  if (isLoading || !isAuthenticated || me === undefined || me === null) {
    return <p className="py-16 text-center text-sm text-muted">Loading…</p>;
  }
  return <>{children}</>;
}
