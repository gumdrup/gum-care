"use client";

import { useState, useTransition, type FormEvent } from "react";
import { formatKobo, nairaToKobo } from "@/lib/money";
import type { CareCategoryDto } from "@/lib/stores/categories";
import type { StoreProductDto } from "@/lib/stores/products";
import type { PartnerStoreAdminDto } from "@/lib/stores/service";
import { reviewStoreProductAction, rootAddStoreProductAction } from "./actions";
import styles from "../stores/stores.module.css";

interface ProductReviewClientProps {
  initialProducts: StoreProductDto[];
  stores: PartnerStoreAdminDto[];
  categories: CareCategoryDto[];
}

type StatusFilter = "pending" | "approved" | "rejected" | "all";

export function ProductReviewClient({
  initialProducts,
  stores,
  categories,
}: ProductReviewClientProps) {
  const [products, setProducts] = useState<StoreProductDto[]>(initialProducts);
  const [filter, setFilter] = useState<StatusFilter>("pending");
  const [formOpen, setFormOpen] = useState(false);

  const [storeId, setStoreId] = useState(stores[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [name, setName] = useState("");
  const [brandName, setBrandName] = useState("");
  const [description, setDescription] = useState("");
  const [priceNaira, setPriceNaira] = useState("3500");
  const [photoUrl, setPhotoUrl] = useState("");

  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const visible =
    filter === "all"
      ? products
      : products.filter((p) => p.approvalStatus === filter);

  const pendingCount = products.filter(
    (p) => p.approvalStatus === "pending",
  ).length;

  function handleReview(productId: string, decision: "approved" | "rejected") {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await reviewStoreProductAction(
        productId,
        decision,
        rejectReasons[productId],
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setProducts(result.products);
      setSuccess(
        decision === "approved"
          ? "Product approved and live for women around that store."
          : "Product rejected.",
      );
    });
  }

  function handleAddForStore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const parsedNaira = Number(priceNaira);
    if (!Number.isFinite(parsedNaira) || parsedNaira <= 0) {
      setError("Enter a valid shelf price in Naira.");
      return;
    }

    startTransition(async () => {
      const result = await rootAddStoreProductAction({
        storeId,
        categoryId,
        name: name.trim(),
        brandName: brandName.trim() || null,
        description: description.trim(),
        photoUrl: photoUrl.trim(),
        priceKobo: nairaToKobo(parsedNaira),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setProducts(result.products);
      setSuccess(`Added "${name.trim()}" directly as approved.`);
      setName("");
      setBrandName("");
      setDescription("");
      setPhotoUrl("");
      setFormOpen(false);
    });
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.toolbar}>
        <div className={styles.filterRow} role="tablist">
          {(["pending", "approved", "rejected", "all"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={filter === tab}
              className={
                filter === tab ? styles.filterBtnActive : styles.filterBtn
              }
              onClick={() => setFilter(tab)}
            >
              {tab === "pending"
                ? `Pending (${pendingCount})`
                : tab === "all"
                  ? `All (${products.length})`
                  : `${tab[0]!.toUpperCase()}${tab.slice(1)} (${products.filter((p) => p.approvalStatus === tab).length})`}
            </button>
          ))}
        </div>

        {stores.length > 0 && categories.length > 0 && !formOpen && (
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => setFormOpen(true)}
          >
            + Add store product
          </button>
        )}
      </div>

      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.bannerOk} role="status">
          {success}
        </p>
      )}

      {formOpen && (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>
              Add product for a partner store
            </h2>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </button>
          </div>
          <form className={styles.form} onSubmit={handleAddForStore}>
            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="sp-store" className={styles.label}>
                  Partner store
                </label>
                <select
                  id="sp-store"
                  className={styles.input}
                  value={storeId}
                  onChange={(e) => setStoreId(e.target.value)}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName} ({s.city})
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label htmlFor="sp-cat" className={styles.label}>
                  Care category
                </label>
                <select
                  id="sp-cat"
                  className={styles.input}
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="sp-name" className={styles.label}>
                  Product name
                </label>
                <input
                  id="sp-name"
                  type="text"
                  required
                  className={styles.input}
                  placeholder="e.g. Always Ultra Thin Pads (10s)"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="sp-price" className={styles.label}>
                  Shelf price (₦)
                </label>
                <input
                  id="sp-price"
                  type="number"
                  min={1}
                  step={50}
                  required
                  className={styles.input}
                  value={priceNaira}
                  onChange={(e) => setPriceNaira(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="sp-brand" className={styles.label}>
                  Brand (optional)
                </label>
                <input
                  id="sp-brand"
                  type="text"
                  className={styles.input}
                  placeholder="e.g. Always"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="sp-photo" className={styles.label}>
                  Photo URL (optional)
                </label>
                <input
                  id="sp-photo"
                  type="url"
                  className={styles.input}
                  placeholder="https://..."
                  value={photoUrl}
                  onChange={(e) => setPhotoUrl(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="sp-desc" className={styles.label}>
                Short description
              </label>
              <textarea
                id="sp-desc"
                className={styles.textarea}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={isPending}
              >
                {isPending ? "Saving…" : "Add & approve product"}
              </button>
            </div>
          </form>
        </section>
      )}

      {visible.length === 0 ? (
        <section className={styles.card}>
          <p className={styles.subtitle}>
            No store products in this review filter right now.
          </p>
        </section>
      ) : (
        <div className={styles.grid}>
          {visible.map((item) => (
            <article key={item.id} className={styles.itemCard}>
              {item.photoUrl && (
                <div className={styles.itemMedia}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.photoUrl}
                    alt={item.name}
                    className={styles.itemPhoto}
                  />
                </div>
              )}

              <div className={styles.cardTop}>
                <div>
                  <h3 className={styles.cardTitle}>{item.name}</h3>
                  <strong>{formatKobo(item.priceKobo)}</strong>
                </div>
                <span
                  className={
                    item.approvalStatus === "approved"
                      ? styles.badgeOk
                      : item.approvalStatus === "rejected"
                        ? styles.badgeWarn
                        : styles.badgeNeutral
                  }
                >
                  {item.approvalStatus}
                </span>
              </div>

              <div className={styles.metaList}>
                <span>
                  {item.storeName} · {item.categoryName}
                </span>
                {item.brandName && <span>Brand: {item.brandName}</span>}
                {item.description && <span>{item.description}</span>}
                {item.rejectionReason && (
                  <span>Reason: {item.rejectionReason}</span>
                )}
              </div>

              {item.approvalStatus === "pending" && (
                <div className={styles.form}>
                  <input
                    type="text"
                    className={styles.input}
                    placeholder="Optional rejection reason"
                    value={rejectReasons[item.id] ?? ""}
                    onChange={(e) =>
                      setRejectReasons((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                  />
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={isPending}
                      onClick={() => handleReview(item.id, "approved")}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={isPending}
                      onClick={() => handleReview(item.id, "rejected")}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
