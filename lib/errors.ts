import { ConvexError } from "convex/values";

/** Turns a failed call into a sentence that is safe to show. */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (
      typeof data === "object" &&
      data !== null &&
      "message" in data &&
      typeof data.message === "string"
    ) {
      return data.message;
    }
  }
  return "Something went wrong. Please try again.";
}
