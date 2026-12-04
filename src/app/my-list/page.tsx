import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { isWaitlistMode } from "@/lib/env";
import { listCatalogueForCity } from "@/lib/catalogue/service";
import { listOpenCities } from "@/lib/location/cities";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import { getSettings } from "@/lib/settings/service";
import {
  countApprovedProductsByStores,
  findApprovedStoreProductsByIds,
  type StoreProductDto,
} from "@/lib/stores/products";
import {
  findNearbyPartnerStores,
  type NearbyPartnerStoreDto,
} from "@/lib/stores/service";
import { BasketSectionClient } from "./BasketSectionClient";
import {
  GuestOnboardingFlow,
  type OwnerCatalogueItem,
} from "./GuestOnboardingFlow";
import styles from "./my-list.module.css";

export const dynamic = "force-dynamic";

const LEGACY_TAB_ROUTES: Record<string, string> = {
  pass: "/my-list/care-pass",
  details: "/my-list/details",
  link: "/my-list/link",
  cycle: "/my-list/cycle",
  delivery: "/my-list/location",
  history: "/my-list/history",
  "self-buy": "/my-list/self-buy",
};

export default async function MyListPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  if (rawTab && LEGACY_TAB_ROUTES[rawTab]) {
    redirect(LEGACY_TAB_ROUTES[rawTab]!);
  }

  const reason = Array.isArray(params.reason)
    ? params.reason[0]
    : params.reason;

  const [actor, settings] = await Promise.all([
    getAuthenticatedActor().catch(() => null),
    getSettings(),
  ]);

  if (!actor) {
    if (isWaitlistMode()) {
      redirect("/auth/signin");
    }
    const openCities = await listOpenCities();
    const serializedOpenCities = openCities.map((c) => ({
      name: c.name,
      slug: c.slug,
      countryCode: c.countryCode,
      countryName: c.countryName,
    }));

    const catalogueEntries = await Promise.all(
      serializedOpenCities.map(async (city) => {
        const items = await listCatalogueForCity(city.slug);
        const stripped: OwnerCatalogueItem[] = items.map(
          ({ id, slug, name, description, photoUrl, brands }) => ({
            id,
            slug,
            name,
            description,
            photoUrl,
            brands: brands.map((b) => ({ id: b.id, name: b.name })),
          }),
        );
        return [city.slug, stripped] as const;
      }),
    );
    const cataloguesByCitySlug: Record<string, OwnerCatalogueItem[]> =
      Object.fromEntries(catalogueEntries);

    return (
      <div className={styles.onboardingPage}>
        <header className={styles.onboardingHeader}>
          <div className={styles.onboardingHeaderInner}>
            <div className={styles.onboardingHeaderLeft}>
              <Link href="/" className={styles.onboardingNavLink}>
                ← Home
              </Link>
            </div>

            <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={98}
                height={43}
                priority
                className={styles.brandLogo}
              />
            </Link>

            <nav
              className={styles.onboardingHeaderRight}
              aria-label="Account navigation"
            >
              <Link href="/auth/signin" className={styles.onboardingNavLink}>
                Sign in
              </Link>
              <ThemeToggle variant="bg" />
            </nav>
          </div>
        </header>

        <div className={styles.onboardingCanvasBand}>
          <svg className={styles.stripePatternBg} aria-hidden="true">
            <defs>
              <pattern
                id="onboarding-blush-stripes"
                width="64"
                height="64"
                patternUnits="userSpaceOnUse"
              >
                <rect width="32" height="64" className={styles.stripeLight} />
                <rect
                  x="32"
                  width="32"
                  height="64"
                  className={styles.stripeBlush}
                />
              </pattern>
            </defs>
            <rect
              width="100%"
              height="100%"
              fill="url(#onboarding-blush-stripes)"
            />
          </svg>

          <main className={styles.onboardingMain}>
            <div className={styles.onboardingIntro}>
              <span className={styles.microLabel}>Start in two minutes</span>
              <h1 className={styles.pageTitle}>
                Create your <em>Gumdrup</em> basket
              </h1>
            </div>

            <GuestOnboardingFlow
              openCities={serializedOpenCities}
              cataloguesByCitySlug={cataloguesByCitySlug}
              itemsPerListCap={settings.itemsPerList}
              maxBasketsPerCycle={settings.maxBasketsPerCycle}
              discoveryRadiusKm={settings.storeDiscoveryRadiusKm}
              initialNotice={
                reason === "create-list-first"
                  ? "Create your list here first — you'll sign up at the final step to publish it."
                  : undefined
              }
            />
          </main>
        </div>
      </div>
    );
  }

  const profile = await getOwnerProfileSummary(actor.userId);
  const [rawCityCatalogue, nearbyResult] = await Promise.all([
    profile.citySlug && !profile.waitlistedCity
      ? listCatalogueForCity(profile.citySlug)
      : Promise.resolve([]),
    profile.location
      ? findNearbyPartnerStores({
          lat: profile.location.lat,
          lng: profile.location.lng,
        }).catch(() => ({
          radiusKm: settings.storeDiscoveryRadiusKm,
          stores: [] as NearbyPartnerStoreDto[],
        }))
      : Promise.resolve({
          radiusKm: settings.storeDiscoveryRadiusKm,
          stores: [] as NearbyPartnerStoreDto[],
        }),
  ]);

  const catalogueStoreIds = Array.from(
    new Set([
      ...nearbyResult.stores.map((s) => s.id),
      ...profile.baskets
        .map((b) => b.storeId)
        .filter((id): id is string => Boolean(id)),
    ]),
  );

  // Only load counts for store cards and metadata for items already in her baskets.
  // Full per-store catalogues load on demand (paginated + searchable) when she opens a store.
  const [productCountsByStore, selectedStoreProducts] = await Promise.all([
    catalogueStoreIds.length > 0
      ? countApprovedProductsByStores(catalogueStoreIds).catch(
          () => ({}) as Record<string, number>,
        )
      : Promise.resolve({} as Record<string, number>),
    profile.selectedProductIds.length > 0
      ? findApprovedStoreProductsByIds(profile.selectedProductIds).catch(() => [])
      : Promise.resolve([]),
  ]);

  const toOwnerCatalogueItem = (p: StoreProductDto): OwnerCatalogueItem => ({
    id: p.id,
    slug: p.id,
    name: p.brandName ? `${p.name} (${p.brandName})` : p.name,
    description: p.description,
    photoUrl: p.photoUrl,
    brands: [],
    storeId: p.storeId,
    storeName: p.storeName,
    categoryName: p.categoryName,
    priceKobo: p.priceKobo,
  });

  const extraSelectedItems: OwnerCatalogueItem[] =
    selectedStoreProducts.map(toOwnerCatalogueItem);

  const nearbyStoresWithCounts: NearbyPartnerStoreDto[] =
    nearbyResult.stores.map((s) => ({
      ...s,
      productCount: productCountsByStore[s.id] ?? 0,
    }));

  const cityCatalogue: OwnerCatalogueItem[] = rawCityCatalogue.map(
    ({ id, slug, name, description, photoUrl, brands }) => ({
      id,
      slug,
      name,
      description,
      photoUrl,
      brands: brands.map((b) => ({ id: b.id, name: b.name })),
    }),
  );

  return (
    <BasketSectionClient
      initialProfile={profile}
      initialCityCatalogue={cityCatalogue}
      initialStoreProducts={[]}
      initialExtraSelectedProducts={extraSelectedItems}
      initialNearbyStores={nearbyStoresWithCounts}
      itemsPerListCap={settings.itemsPerList}
      maxBaskets={settings.maxBasketsPerCycle}
    />
  );
}
