import { forbidden, redirect } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import { listCatalogueProducts } from "@/lib/catalogue/service";
import { listOpenCities } from "@/lib/location/cities";
import { CatalogueManager } from "./CatalogueManager";
import styles from "./catalogue.module.css";

export const dynamic = "force-dynamic";

export default async function AdminCataloguePage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch (error) {
    if (isAuthorizationError(error)) {
      if (error.status === 401) {
        redirect("/auth/signin?callbackUrl=/admin/catalogue");
      }
      forbidden();
    }
    throw error;
  }

  const [products, openCities] = await Promise.all([
    listCatalogueProducts(),
    listOpenCities(),
  ]);

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Master catalogue</h1>
        <p className={styles.subtitle}>
          Add products and set per-city prices in Naira (stored as integer
          kobo). Women see only active items enabled for their city.
        </p>
      </header>

      <CatalogueManager
        initialProducts={products}
        openCities={openCities.map((c) => ({
          name: c.name,
          slug: c.slug,
          countryCode: c.countryCode,
          countryName: c.countryName,
        }))}
      />
    </div>
  );
}
