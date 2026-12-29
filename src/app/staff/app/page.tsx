import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { InstallApp } from "@/components/staff/InstallApp";

export const metadata: Metadata = { title: "Download The Admin App" };

/** /staff/app — where the team gets the admin app. It opens the same admin panel, so it is always up to date. */
export default function AdminAppPage() {
  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-16" style={{ background: "var(--gradient-hero)" }}>
      <Link href="/" className="absolute left-6 top-6 inline-flex items-center gap-2 text-sm text-foreground/70 hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Home
      </Link>
      <div className="w-full max-w-md rounded-3xl bg-card p-8 text-center shadow-elegant ring-1 ring-border">
        <Image src="/brand/admin-192.png" alt="" width={84} height={84} className="mx-auto" priority />
        <h1 className="mt-5 font-serif text-3xl text-foreground">Ela Admin App</h1>
        <p className="mt-2 text-sm text-muted-foreground">Dashboard, orders, accounts and customers in their own app on your phone, tablet or computer. You need a staff login to use it.</p>
        <div className="mt-7">
          <InstallApp />
        </div>
        <Link href="/staff/login" className="mt-6 inline-block text-sm text-forest underline underline-offset-4">
          Open In The Browser Instead
        </Link>
      </div>
    </main>
  );
}
