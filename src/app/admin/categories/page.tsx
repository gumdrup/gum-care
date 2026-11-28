import { forbidden, redirect } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import { listCareCategories } from "@/lib/stores/categories";
import { CategoriesManager } from "./CategoriesManager";
import styles from "../stores/stores.module.css";

export const dynamic = "force-dynamic";

export default async function AdminCategoriesPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch (error) {
    if (isAuthorizationError(error)) {
      if (error.status === 401) {
        redirect("/auth/signin?callbackUrl=/admin/categories");
      }
      forbidden();
    }
    throw error;
  }

  const categories = await listCareCategories();

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Care categories</h1>
        <p className={styles.subtitle}>
          Gumdrup owns these curated categories to keep the brand focused.
          Partner stores submit products into active categories for your review.
        </p>
      </header>
      <CategoriesManager initialCategories={categories} />
    </div>
  );
}
