import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  getActiveRequestForRecipient,
  getCarePassSummaryForOwner,
} from "@/lib/care-pass/service";
import { listCatalogueForCity } from "@/lib/catalogue/service";
import { listOpenCities } from "@/lib/location/cities";
import { getRecipientPersonalShopperSummary } from "@/lib/personal-shopper/service";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import {
  getOwnerHistory,
  getSelfBuyCheckoutView,
} from "@/lib/records/service";
import { getSettings } from "@/lib/settings/service";
import { listApprovedProductsForStores } from "@/lib/stores/products";
import {
  findNearbyPartnerStores,
  type NearbyPartnerStoreDto,
} from "@/lib/stores/service";
import {
  GuestOnboardingFlow,
  type OwnerCatalogueItem,
} from "./GuestOnboardingFlow";
import { MyListWorkspace } from "./MyListWorkspace";
import styles from "./my-list.module.css";

export const dynamic = "force-dynamic";

export default async function MyListPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const reason = Array.isArray(params.reason)
    ? params.reason[0]
    : params.reason;

  const [actor, openCities, settings] = await Promise.all([
    getAuthenticatedActor().catch(() => null),
    listOpenCities(),
    getSettings(),
  ]);

  const serializedOpenCities = openCities.map((c) => ({
    name: c.name,
    slug: c.slug,
    countryCode: c.countryCode,
    countryName: c.countryName,
  }));

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  if (!actor) {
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
              <p className={styles.pageSubtitle}>
                Claim your link, enter your location and build your care
                basket..
              </p>
            </div>

            <GuestOnboardingFlow
              openCities={serializedOpenCities}
              cataloguesByCitySlug={cataloguesByCitySlug}
              itemsPerListCap={settings.itemsPerList}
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

  const [
    profile,
    initialCarePass,
    initialActiveRedemption,
    initialPersonalShopper,
    initialHistory,
    initialSelfBuyView,
  ] = await Promise.all([
    getOwnerProfileSummary(actor.userId),
    getCarePassSummaryForOwner(actor.userId),
    getActiveRequestForRecipient(actor.userId),
    getRecipientPersonalShopperSummary(actor.userId),
    getOwnerHistory(actor.userId),
    getSelfBuyCheckoutView({
      ownerUserId: actor.userId,
      ownerEmail: actor.email,
    }),
  ]);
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

  const approvedStoreProducts =
    nearbyResult.stores.length > 0
      ? await listApprovedProductsForStores(
          nearbyResult.stores.map((s) => s.id),
        ).catch(() => [])
      : [];

  const storeCatalogueItems: OwnerCatalogueItem[] = approvedStoreProducts.map(
    (p) => ({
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
    }),
  );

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

  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const initialSection =
    rawTab === "basket" ||
    rawTab === "pass" ||
    rawTab === "details" ||
    rawTab === "link" ||
    rawTab === "cycle" ||
    rawTab === "delivery" ||
    rawTab === "history" ||
    rawTab === "self-buy"
      ? rawTab
      : "basket";

  return (
    <MyListWorkspace
      userEmail={actor.email}
      isAdmin={actor.role === "root" || actor.role === "location_admin"}
      signOutAction={handleSignOut}
      initialSection={initialSection}
      initialProfile={profile}
      initialCarePass={initialCarePass}
      initialActiveRedemption={initialActiveRedemption}
      initialPersonalShopper={initialPersonalShopper}
      initialHistory={initialHistory}
      initialSelfBuyView={initialSelfBuyView}
      openCities={serializedOpenCities}
      initialCityCatalogue={cityCatalogue}
      initialNearbyStores={nearbyResult.stores}
      initialStoreProducts={storeCatalogueItems}
      discoveryRadiusKm={nearbyResult.radiusKm}
      itemsPerListCap={settings.itemsPerList}
      headerImageMaxSizeBytes={settings.headerImageMaxSizeBytes}
      usernameChangeLimitDays={settings.usernameChangeLimitDays}
    />
  );
}
