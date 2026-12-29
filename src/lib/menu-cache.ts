import { unstable_cache } from "next/cache";
import { prisma } from "./db";
import { isTest } from "./test-token";

/** The shared cache holds real data only: Test Mode reads its own tables every time. */
function cached<T>(load: () => Promise<T>, key: string[], opts: { tags: string[]; revalidate: number }): () => Promise<T> {
  const live = unstable_cache(load, key, opts);
  return () => (isTest() ? load() : live());
}

/** Cache tags — call revalidateTag(...) from mutations to bust these instantly. */
export const CACHE_TAGS = { menu: "menu", settings: "settings", locations: "locations", reviews: "reviews", content: "content" } as const;

/**
 * Public (available) menu, cached in the Vercel Data Cache. Served from cache on
 * every homepage hit; busted the moment an admin edits the menu (revalidateTag).
 * The 300s revalidate is just a safety fallback.
 */
export const getPublicMenu = cached(
  async () =>
    prisma.menuItem.findMany({
      where: { available: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
  ["public-menu-v1"],
  { tags: [CACHE_TAGS.menu], revalidate: 300 },
);

/** Store open/closed setting, cached; busted when admin toggles it. */
export const getStoreSetting = cached(
  async () => prisma.storeSetting.findUnique({ where: { id: 1 } }),
  ["store-setting-v4"], // bump when StoreSetting gains columns: the data cache outlives deploys
  { tags: [CACHE_TAGS.settings], revalidate: 300 },
);

/** Active delivery locations (admin-managed), cached; busted on any location change. */
export const getActiveLocations = cached(
  async () =>
    prisma.deliveryLocation.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
  ["active-locations-v1"],
  { tags: [CACHE_TAGS.locations], revalidate: 300 },
);

/** Published website testimonials, cached; busted when admin edits reviews. */
export const getPublishedReviews = cached(
  async () =>
    prisma.review.findMany({
      where: { published: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    }),
  ["published-reviews-v1"],
  { tags: [CACHE_TAGS.reviews], revalidate: 300 },
);

/** Website content (featured dish, offer banner, contact details), cached; busted on save in Admin → Website. */
export const getSiteContent = cached(
  async () => prisma.siteContent.findUnique({ where: { id: 1 } }),
  ["site-content-v1"],
  { tags: [CACHE_TAGS.content], revalidate: 300 },
);
