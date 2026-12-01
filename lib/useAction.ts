"use client";

import { useCallback, useState } from "react";
import { errorMessage } from "./errors";

/**
 * Runs one server call at a time and keeps its error for display. Every
 * button in the app goes through this so failures are never silent.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (call: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await call();
        return true;
      } catch (cause) {
        setError(errorMessage(cause));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  return { busy, error, run };
}
