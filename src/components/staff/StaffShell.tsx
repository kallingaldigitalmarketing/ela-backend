"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, ExternalLink, Loader2, LogOut, Menu as MenuIcon, X } from "lucide-react";
import { useAuth, type Role } from "@/lib/auth-client";
import { BrandLogo } from "@/components/site/BrandLogo";
import { PillGlider } from "@/components/staff/PillGlider";
import { ADMIN_NAV, findActive, KITCHEN_NAV, PHONE_TABS, type NavGroup, type NavItem } from "@/components/staff/nav";

/**
 * Counts that need an admin's eye, shown on the nav: WhatsApp chats waiting for
 * a person, and WhatsApp order updates that failed in the last day.
 */
function useNavBadges(enabled: boolean): Record<string, number> {
  const [badges, setBadges] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    async function load() {
      try {
        const [chat, notes] = await Promise.all([
          fetch("/api/admin/whatsapp/summary", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
          fetch("/api/admin/notifications?status=FAILED&limit=1", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
        ]);
        if (!alive) return;
        setBadges({
          "/admin/whatsapp": (chat?.attention ?? 0) + (chat?.waitingOnStaff ?? 0),
          "/admin/notifications": notes?.failed24h ?? 0,
        });
      } catch {}
    }
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [enabled]);
  return badges;
}

function NavBadge({ n }: { n?: number }) {
  if (!n) return null;
  return <span className="ml-auto inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white">{n > 99 ? "99+" : n}</span>;
}


const InsideFrame = createContext(false);

/**
 * The staff web app's frame: a sidebar on large screens; on tablets and phones a
 * top bar with a slide-out menu, plus a tab bar on phones. It lives in the
 * section layout, so it stays put while pages change.
 */
export function StaffFrame({ allow, children }: { allow: Role[]; children: ReactNode }) {
  const pathname = usePathname();
  // Printable reports are bare pages.
  if (pathname.startsWith("/admin/reports/")) return <>{children}</>;
  return (
    <Frame allow={allow}>
      <InsideFrame.Provider value={true}>{children}</InsideFrame.Provider>
    </Frame>
  );
}

/** Used by each page; inside the layout's frame it adds nothing of its own. */
export function StaffShell({ allow, children }: { allow: Role[]; children: ReactNode }) {
  const inside = useContext(InsideFrame);
  return inside ? <>{children}</> : <Frame allow={allow}>{children}</Frame>;
}

function Frame({ allow, children }: { allow: Role[]; children: ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const allowed = !loading && !!user && allow.includes(user.role);
  const badges = useNavBadges(allowed && user?.role === "admin");
  const [drawer, setDrawer] = useState(false);
  const [going, setGoing] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !allowed) router.replace("/staff/login");
  }, [loading, allowed, router]);

  useEffect(() => {
    setDrawer(false);
    setGoing(null);
  }, [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [drawer]);

  if (!allowed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const admin = user.role === "admin" && allow.includes("admin") && !pathname.startsWith("/kitchen");
  const groups = admin ? ADMIN_NAV : KITCHEN_NAV;
  const { item, parent } = findActive(groups, pathname);
  const signOut = async () => {
    await logout();
    router.push("/staff/login");
  };
  const side = <Sidebar groups={groups} pathname={pathname} badges={badges} name={user.name || user.username || "Staff"} role={user.role === "admin" ? "Administrator" : "Kitchen"} onSignOut={signOut} />;
  const tabs = admin ? ADMIN_NAV.flatMap((g) => g.items).filter((i) => PHONE_TABS.includes(i.href)) : [];
  // The pill sets off as soon as a tab is tapped, not when the page has loaded.
  const here = going ?? (parent ?? item)?.href ?? "";
  const moreBadge = Object.entries(badges).reduce((n, [href, c]) => n + (PHONE_TABS.includes(href) ? 0 : c), 0);

  return (
    <div className={`min-h-screen bg-background print:bg-white print:pl-0 ${admin ? "lg:pl-64" : ""}`}>
      {admin && <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 lg:block print:hidden">{side}</aside>}

      <header className={`sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-card/90 px-3 backdrop-blur print:hidden ${admin ? "lg:hidden" : ""}`}>
        <button onClick={() => setDrawer(true)} className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-muted" aria-label="Open Menu">
          <MenuIcon className="h-5 w-5" />
        </button>
        <BrandLogo size={30} priority />
        <div className="min-w-0 truncate text-sm font-semibold text-foreground">
          {parent && <span className="font-normal text-muted-foreground">{parent.label} / </span>}
          {item?.label ?? "Ela & Co."}
        </div>
      </header>

      {drawer && (
        <div className="fixed inset-0 z-50 print:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/45" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-elegant">{side}</div>
          <button onClick={() => setDrawer(false)} className="absolute left-[min(18.5rem,calc(85vw+0.5rem))] top-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-card text-foreground" aria-label="Close Menu">
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      <main className={`mx-auto w-full max-w-[90rem] px-4 py-6 sm:px-6 lg:px-8 lg:py-8 print:max-w-none print:p-0 ${tabs.length ? "pb-28 sm:pb-8" : ""}`}>{children}</main>

      {tabs.length > 0 && (
        <PillGlider as="nav" label="Quick Navigation" className="fixed! inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 grid grid-cols-5 border border-border bg-card shadow-elegant sm:hidden print:hidden">
          {tabs.map(({ href, label, icon: Icon }) => {
            const active = !drawer && here === href;
            return (
              <Link key={href} href={href} onClick={() => setGoing(href)} data-on={active} aria-current={active ? "page" : undefined} className={tabItem(active)}>
                <Icon className="h-5 w-5" /> {label}
                {badges[href] ? <span className="absolute right-[24%] top-1 h-2 w-2 rounded-full bg-destructive" /> : null}
              </Link>
            );
          })}
          <button onClick={() => setDrawer(true)} data-on={drawer || !PHONE_TABS.includes(here)} className={tabItem(drawer || !PHONE_TABS.includes(here))}>
            <MenuIcon className="h-5 w-5" /> More
            {moreBadge > 0 && <span className="absolute right-[24%] top-1 h-2 w-2 rounded-full bg-destructive" />}
          </button>
        </PillGlider>
      )}
    </div>
  );
}

const tabItem = (on: boolean) => `relative z-10 flex min-w-0 flex-col items-center gap-0.5 rounded-full py-1.5 text-[10.5px] font-medium transition-colors duration-300 ${on ? "text-primary-foreground" : "text-muted-foreground"}`;

function Sidebar({ groups, pathname, badges, name, role, onSignOut }: { groups: NavGroup[]; pathname: string; badges: Record<string, number>; name: string; role: string; onSignOut: () => void }) {
  const { item: active, parent } = findActive(groups, pathname);
  const scroller = useRef<HTMLElement>(null);
  useEffect(() => {
    scroller.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  const link = (i: NavItem, on: boolean, nested = false) => (
    <Link
      key={i.href}
      href={i.href}
      aria-current={on ? "page" : undefined}
      className={`flex items-center gap-3 rounded-lg px-3 text-sm transition-colors ${nested ? "py-1.5 text-[13px]" : "py-2"} ${on ? "bg-white/15 font-medium text-white" : "text-white/75 hover:bg-white/10 hover:text-white"}`}
    >
      {!nested && <i.icon className={`h-4 w-4 shrink-0 ${on ? "text-gold-soft" : ""}`} />}
      <span className="truncate">{i.label}</span>
      <NavBadge n={badges[i.href]} />
      {i.children && <ChevronDown className={`ml-auto h-4 w-4 shrink-0 transition-transform ${parent?.href === i.href ? "" : "-rotate-90"}`} />}
    </Link>
  );

  return (
    <div className="flex h-full flex-col bg-forest-deep text-white">
      <div className="flex items-center gap-3 px-5 pb-4 pt-5">
        <span className="rounded-xl bg-ivory p-1">
          <BrandLogo size={34} priority />
        </span>
        <div className="leading-tight">
          <div className="font-serif text-xl">Ela &amp; Co.</div>
          <div className="text-xs text-white/65">{role}</div>
        </div>
      </div>
      <nav ref={scroller} className="flex-1 space-y-5 overflow-y-auto px-3 pb-4 [scrollbar-color:rgb(255_255_255/0.25)_transparent] [scrollbar-width:thin]" aria-label="Main">
        {groups.map((g) => (
          <div key={g.label}>
            <div className="px-3 pb-1.5 text-xs font-medium text-white/50">{g.label}</div>
            <div className="space-y-0.5">
              {g.items.map((i) => (
                <div key={i.href}>
                  {link(i, active?.href === i.href && !parent)}
                  {i.children && parent?.href === i.href && <div className="ml-5 mt-1 space-y-0.5 border-l border-white/15 pl-2">{i.children.map((c) => link(c, active?.href === c.href, true))}</div>}
                </div>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <Link href="/" target="_blank" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/75 hover:bg-white/10 hover:text-white">
          <ExternalLink className="h-4 w-4" /> View Website
        </Link>
        <button onClick={onSignOut} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-white/75 hover:bg-white/10 hover:text-white">
          <LogOut className="h-4 w-4" /> Log Out <span className="ml-auto max-w-[7rem] truncate text-xs text-white/50">{name}</span>
        </button>
      </div>
    </div>
  );
}
