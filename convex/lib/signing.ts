/**
 * Request signing shared by both directions of the n8n integration.
 *
 *   signature = hex( HMAC-SHA256( secret, `${timestamp}.${target}.${body}` ) )
 *
 * - `timestamp` (unix seconds) bounds how long a captured request can be replayed.
 * - `target` names the endpoint, so a signature for one endpoint is useless on another.
 * - `body` is the exact bytes sent, so nothing can be changed in transit.
 *
 * Uses Web Crypto, which is available in the Convex runtime (no Node needed).
 */

export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const MAX_SKEW_SECONDS = 5 * 60;

const encoder = new TextEncoder();

export function signatureBase(
  timestamp: string,
  target: string,
  body: string,
): string {
  return `${timestamp}.${target}.${body}`;
}

export async function hmacSha256Hex(
  secret: string,
  message: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(mac))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Compares without stopping at the first different character. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function sign(
  secret: string,
  target: string,
  body: string,
  nowMs: number,
): Promise<{ timestamp: string; signature: string }> {
  const timestamp = Math.floor(nowMs / 1000).toString();
  const signature = await hmacSha256Hex(
    secret,
    signatureBase(timestamp, target, body),
  );
  return { timestamp, signature };
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verify(args: {
  secret: string | undefined;
  timestamp: string | null;
  signature: string | null;
  target: string;
  body: string;
  nowMs: number;
}): Promise<VerifyResult> {
  // Fail closed: a missing secret must never mean "accept everything".
  if (!args.secret) return { ok: false, reason: "signing secret is not set" };
  if (!args.timestamp || !args.signature) {
    return { ok: false, reason: "missing signature headers" };
  }
  if (!/^\d{1,12}$/.test(args.timestamp)) {
    return { ok: false, reason: "malformed timestamp" };
  }
  const ageSeconds = Math.abs(args.nowMs / 1000 - Number(args.timestamp));
  if (ageSeconds > MAX_SKEW_SECONDS) {
    return { ok: false, reason: "timestamp outside the allowed window" };
  }
  const expected = await hmacSha256Hex(
    args.secret,
    signatureBase(args.timestamp, args.target, args.body),
  );
  if (!constantTimeEqual(expected, args.signature.toLowerCase())) {
    return { ok: false, reason: "signature mismatch" };
  }
  return { ok: true };
}
