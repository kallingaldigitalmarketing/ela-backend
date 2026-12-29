"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, Download, ExternalLink, Globe, Loader2, LogOut, Menu as MenuIcon, X } from "lucide-react";
import { useAuth, type Role } from "@/lib/auth-client";
import { inApp } from "@/components/staff/InstallApp";
import { BrandLogo } from "@/components/site/BrandLogo";
import { PillGlider } from "@/components/staff/PillGlider";
import { ADMIN_NAV, findActive, KITCHEN_NAV, PHONE_TABS, type NavGroup, type NavItem } from "@/components/staff/nav";

/**
 * Counts that need an admin's eye, shown on the nav: WhatsApp chats waiting for
 * a person, CRM follow-ups due, and WhatsApp order updates that failed in the last day.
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
          "/admin/crm": chat?.followUps ?? 0,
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
  const name = user.name || user.username || "Staff";
  const role = user.role === "admin" ? "Administrator" : "Kitchen Staff";
  // An account simply named "Administrator" shows its login name instead of saying it twice.
  const detail = name.toLowerCase() === role.toLowerCase() && user.username ? `Login: ${user.username}` : role;
  const side = <Sidebar groups={groups} pathname={pathname} badges={badges} name={name} detail={detail} panel={user.role === "admin" ? "Admin Panel" : "Kitchen Panel"} onSignOut={signOut} />;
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

function Sidebar({ groups, pathname, badges, name, detail, panel, onSignOut }: { groups: NavGroup[]; pathname: string; badges: Record<string, number>; name: string; detail: string; panel: string; onSignOut: () => void }) {
  const { item: active, parent } = findActive(groups, pathname);
  const scroller = useRef<HTMLElement>(null);
  const [installed, setInstalled] = useState(true);
  useEffect(() => setInstalled(inApp()), []);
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
          <div className="text-xs text-white/65">{panel}</div>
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
      <div className="space-y-2 border-t border-white/10 p-3">
        <Link href="/" target="_blank" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/75 transition-colors hover:bg-white/10 hover:text-white">
          <Globe className="h-4 w-4 shrink-0" /> View Website <ExternalLink className="ml-auto h-3.5 w-3.5 text-white/50" />
        </Link>
        {!installed && (
          <Link href="/staff/app" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/75 transition-colors hover:bg-white/10 hover:text-white">
            <Download className="h-4 w-4 shrink-0" /> Download App
          </Link>
        )}
        <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.07] p-2.5">
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gold-soft text-sm font-semibold text-forest-deep">
            {initials(name)}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-sm font-medium text-white">{name}</div>
            <div className="mt-0.5 truncate text-xs text-white/65">{detail}</div>
          </div>
          <button onClick={onSignOut} aria-label="Log Out" title="Log Out" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white/70 transition-colors hover:bg-white/15 hover:text-white">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** "Anjali Menon" → "AM", "Administrator" → "A" */
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
