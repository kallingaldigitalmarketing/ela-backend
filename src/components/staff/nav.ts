import {
  BarChart3, BookOpen, CalendarClock, ChefHat, ClipboardList, Contact, Crown, FileText, Globe, GraduationCap, HandCoins, Landmark, LayoutDashboard, LifeBuoy, ListTree, MapPin,
  Megaphone, MessageCircle, MessagesSquare, PieChart, Receipt, ScrollText, Settings, SlidersHorizontal, Star, Store, TicketPercent, Users, UtensilsCrossed, Wallet, type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; children?: NavItem[] };
export type NavGroup = { label: string; items: NavItem[] };

export const ACCOUNTING_NAV: NavItem[] = [
  { href: "/admin/accounts", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/accounts/invoices", label: "Invoices", icon: FileText },
  { href: "/admin/accounts/payments", label: "Payments Received", icon: HandCoins },
  { href: "/admin/accounts/customers", label: "Customer Balances", icon: Contact },
  { href: "/admin/accounts/expenses", label: "Expenses", icon: Receipt },
  { href: "/admin/accounts/bills", label: "Bills", icon: ScrollText },
  { href: "/admin/accounts/vendors", label: "Vendors", icon: Store },
  { href: "/admin/accounts/banking", label: "Banking", icon: Landmark },
  { href: "/admin/accounts/journals", label: "Manual Journals", icon: BookOpen },
  { href: "/admin/accounts/chart", label: "Chart Of Accounts", icon: ListTree },
  { href: "/admin/accounts/reports", label: "Reports", icon: PieChart },
  { href: "/admin/accounts/settings", label: "Accounting Settings", icon: SlidersHorizontal },
];

export const ADMIN_NAV: NavGroup[] = [
  { label: "Overview", items: [{ href: "/admin", label: "Dashboard", icon: LayoutDashboard }] },
  {
    label: "Operations",
    items: [
      { href: "/admin/orders", label: "Orders", icon: ClipboardList },
      { href: "/admin/menu", label: "Menu", icon: UtensilsCrossed },
      { href: "/admin/schedule", label: "Schedule", icon: CalendarClock },
      { href: "/admin/locations", label: "Locations", icon: MapPin },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/admin/accounts", label: "Accounting", icon: Wallet, children: ACCOUNTING_NAV },
      { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
    ],
  },
  {
    label: "Customers",
    items: [
      { href: "/admin/crm", label: "CRM", icon: Contact },
      { href: "/admin/whatsapp", label: "WhatsApp", icon: MessagesSquare },
      { href: "/admin/ai-training", label: "AI Training", icon: GraduationCap },
      { href: "/admin/campaigns", label: "Bulk WhatsApp", icon: Megaphone },
      { href: "/admin/notifications", label: "WhatsApp Log", icon: MessageCircle },
      { href: "/admin/complaints", label: "Support", icon: LifeBuoy },
      { href: "/admin/reviews", label: "Reviews", icon: Star },
    ],
  },
  {
    label: "Marketing",
    items: [
      { href: "/admin/coupons", label: "Coupons", icon: TicketPercent },
      { href: "/admin/memberships", label: "Memberships", icon: Crown },
      { href: "/admin/website", label: "Website", icon: Globe },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/admin/staff", label: "Kitchen Staff", icon: Users },
      { href: "/admin/audit", label: "Audit", icon: ScrollText },
      { href: "/admin/settings", label: "Settings", icon: Settings },
    ],
  },
];
export const KITCHEN_NAV: NavGroup[] = [{ label: "Kitchen", items: [{ href: "/kitchen", label: "Kitchen Board", icon: ChefHat }] }];

/** The four sections kept one tap away on phones. */
export const PHONE_TABS = ["/admin", "/admin/orders", "/admin/accounts", "/admin/whatsapp"];

/** The nav item a page belongs to (the longest matching address), with its parent. */
export function findActive(groups: NavGroup[], pathname: string): { item: NavItem | null; parent: NavItem | null } {
  let best: { item: NavItem | null; parent: NavItem | null } = { item: null, parent: null };
  const consider = (item: NavItem, parent: NavItem | null) => {
    const hit = pathname === item.href || (pathname.startsWith(`${item.href}/`) && item.href !== "/admin");
    if (hit && item.href.length >= (best.item?.href.length ?? 0)) best = { item, parent };
  };
  for (const g of groups)
    for (const i of g.items) {
      consider(i, null);
      for (const c of i.children ?? []) consider(c, i);
    }
  return best;
}
