import type { ReactNode } from "react";
import ProfileGate from "@/components/ProfileGate";

export default function SignedInLayout({ children }: { children: ReactNode }) {
  return <ProfileGate>{children}</ProfileGate>;
}
