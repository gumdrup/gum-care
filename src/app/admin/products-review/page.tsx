import { forbidden, redirect } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import { listActiveCareCategories } from "@/lib/stores/categories";
import { listStoreProductsForReview } from "@/lib/stores/products";
import { listPartnerStores } from "@/lib/stores/service";
import { ProductReviewClient } from "./ProductReviewClient";
import styles from "../stores/stores.module.css";

export const dynamic = "force-dynamic";

export default async function AdminProductsReviewPage() {
  try {
    await requireActor({ allowedRoles: ["root", "location_admin"] });
  } catch (error) {
    if (isAuthorizationError(error)) {
      if (error.status === 401) {
        redirect("/auth/signin?callbackUrl=/admin/products-review");
      }
      forbidden();
    }
    throw error;
  }

  const [products, stores, categories] = await Promise.all([
    listStoreProductsForReview(),
    listPartnerStores(),
    listActiveCareCategories(),
  ]);

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Store product review</h1>
        <p className={styles.subtitle}>
          Review products submitted by partner stores before women see them.
          Once approved, stores can adjust shelf prices freely within their slot
          cap.
        </p>
      </header>
      <ProductReviewClient
        initialProducts={products}
        stores={stores}
        categories={categories}
      />
    </div>
  );
}
