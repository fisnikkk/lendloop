"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

const LINKS = [
  { href: "/board", label: "Board" },
  { href: "/listings", label: "My listings" },
  { href: "/requests", label: "My requests" },
  { href: "/incoming", label: "Incoming requests" },
];

export default function Header() {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link
          href="/"
          className="text-lg font-semibold tracking-tight text-accent"
        >
          LendLoop
        </Link>
        <Authenticated>
          <SignedInNav />
          <div className="ml-auto">
            <UserButton />
          </div>
        </Authenticated>
        <Unauthenticated>
          <div className="ml-auto">
            <SignInButton mode="modal">
              <button className="rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-background">
                Sign in
              </button>
            </SignInButton>
          </div>
        </Unauthenticated>
      </div>
    </header>
  );
}

function SignedInNav() {
  const pathname = usePathname();
  const me = useQuery(api.users.me, {});
  // The Admin link is a convenience only: the admin functions check the role themselves.
  const links =
    me?.role === "admin"
      ? [...LINKS, { href: "/admin", label: "Admin" }]
      : LINKS;
  return (
    <nav className="order-3 flex w-full flex-wrap gap-x-4 gap-y-1 text-sm sm:order-none sm:w-auto">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={pathname === link.href ? "page" : undefined}
          className={
            pathname === link.href
              ? "font-medium text-foreground"
              : "text-muted hover:text-foreground"
          }
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
