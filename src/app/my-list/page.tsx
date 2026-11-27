import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listCatalogueForCity } from "@/lib/catalogue/service";
import { listOpenCities } from "@/lib/location/cities";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import { getSettings } from "@/lib/settings/service";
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
                Claim your link, pick your city, and build your care pack.
                You&apos;ll only sign up at the very end to publish it.
              </p>
            </div>

            <GuestOnboardingFlow
              openCities={serializedOpenCities}
              cataloguesByCitySlug={cataloguesByCitySlug}
              itemsPerListCap={settings.itemsPerList}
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
  const rawCityCatalogue =
    profile.citySlug && !profile.waitlistedCity
      ? await listCatalogueForCity(profile.citySlug)
      : [];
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
    rawTab === "details" ||
    rawTab === "link" ||
    rawTab === "cycle" ||
    rawTab === "delivery"
      ? rawTab
      : "basket";

  return (
    <MyListWorkspace
      userEmail={actor.email}
      isAdmin={actor.role === "root" || actor.role === "location_admin"}
      signOutAction={handleSignOut}
      initialSection={initialSection}
      initialProfile={profile}
      openCities={serializedOpenCities}
      initialCityCatalogue={cityCatalogue}
      itemsPerListCap={settings.itemsPerList}
      headerImageMaxSizeBytes={settings.headerImageMaxSizeBytes}
      usernameChangeLimitDays={settings.usernameChangeLimitDays}
    />
  );
}
