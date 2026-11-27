import Image from "next/image";
import Link from "next/link";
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
          ({ id, slug, name, description, photoUrl }) => ({
            id,
            slug,
            name,
            description,
            photoUrl,
          }),
        );
        return [city.slug, stripped] as const;
      }),
    );
    const cataloguesByCitySlug: Record<string, OwnerCatalogueItem[]> =
      Object.fromEntries(catalogueEntries);

    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.headerInner}>
            <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={96}
                height={42}
                priority
                className={styles.brandLogo}
              />
            </Link>

            <nav className={styles.nav} aria-label="Account navigation">
              <Link href="/auth/signin" className={styles.ghostButton}>
                Sign in
              </Link>
            </nav>
          </div>
        </header>

        <main className={styles.onboardingMain}>
          <div className={styles.intro}>
            <h1 className={styles.pageTitle}>Create your Gumdrup list</h1>
            <p className={styles.pageSubtitle}>
              Claim your link, pick your city, and build your care bucket.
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
    );
  }

  const profile = await getOwnerProfileSummary(actor.userId);
  const rawCityCatalogue =
    profile.citySlug && !profile.waitlistedCity
      ? await listCatalogueForCity(profile.citySlug)
      : [];
  const cityCatalogue: OwnerCatalogueItem[] = rawCityCatalogue.map(
    ({ id, slug, name, description, photoUrl }) => ({
      id,
      slug,
      name,
      description,
      photoUrl,
    }),
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
            <Image
              src="/brand/logo-mark-sm.png"
              alt="Gumdrup"
              width={96}
              height={42}
              priority
              className={styles.brandLogo}
            />
          </Link>

          <nav className={styles.nav} aria-label="Account navigation">
            <Link href="/my-list/history" className={styles.ghostButton}>
              History &amp; Top Carer
            </Link>
            {(actor.role === "root" || actor.role === "location_admin") && (
              <Link href="/admin" className={styles.ghostButton}>
                Admin
              </Link>
            )}
            <form action={handleSignOut} className={styles.inlineForm}>
              <button type="submit" className={styles.ghostButton}>
                Sign out
              </button>
            </form>
          </nav>
        </div>
      </header>

      <main className={styles.main}>
        <div className={styles.intro}>
          <h1 className={styles.pageTitle}>Your Gumdrup list</h1>
          <p className={styles.pageSubtitle}>
            Manage your link, private cycle dates, delivery address, header
            image, and care items.
          </p>
        </div>

        <MyListWorkspace
          userEmail={actor.email}
          initialProfile={profile}
          openCities={serializedOpenCities}
          initialCityCatalogue={cityCatalogue}
          itemsPerListCap={settings.itemsPerList}
          headerImageMaxSizeBytes={settings.headerImageMaxSizeBytes}
          usernameChangeLimitDays={settings.usernameChangeLimitDays}
        />
      </main>
    </div>
  );
}
