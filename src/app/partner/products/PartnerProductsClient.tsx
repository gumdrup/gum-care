"use client";

import {
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { formatKobo } from "@/lib/money";
import type { CareCategoryDto } from "@/lib/stores/categories";
import type { StoreProductDto } from "@/lib/stores/products";
import {
  deactivatePartnerProductAction,
  submitPartnerProductAction,
  updatePartnerProductPriceAction,
} from "../actions";
import styles from "../partner.module.css";

interface PartnerProductsClientProps {
  storeId: string;
  isManager: boolean;
  slotLimit: number;
  categories: CareCategoryDto[];
  initialProducts: StoreProductDto[];
}

export function PartnerProductsClient({
  storeId,
  isManager,
  slotLimit,
  categories,
  initialProducts,
}: PartnerProductsClientProps) {
  const router = useRouter();
  const [products, setProducts] = useState<StoreProductDto[]>(initialProducts);
  const [prodName, setProdName] = useState("");
  const [prodBrand, setProdBrand] = useState("");
  const [prodCategoryId, setProdCategoryId] = useState(categories[0]?.id ?? "");
  const [prodDesc, setProdDesc] = useState("");
  const [prodPriceNaira, setProdPriceNaira] = useState("");
  const [prodPhotoUrl, setProdPhotoUrl] = useState("");
  const [importUrlDraft, setImportUrlDraft] = useState("");
  const [showUrlImport, setShowUrlImport] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [isDragOverPhoto, setIsDragOverPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceId, setReplaceId] = useState("");
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [prodError, setProdError] = useState<string | null>(null);
  const [prodSuccess, setProdSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const activeSlotsUsed = products.filter(
    (p) =>
      p.active &&
      (p.approvalStatus === "approved" || p.approvalStatus === "pending"),
  ).length;
  const slotsFull = activeSlotsUsed >= slotLimit;

  async function uploadProductImageFile(file: File) {
    setProdError(null);
    setProdSuccess(null);
    setUploadingPhoto(true);
    try {
      const formData = new FormData();
      formData.set("storeId", storeId);
      formData.set("file", file);
      const res = await fetch("/api/partner/products/image", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setProdError(data.error ?? "Could not upload product photo.");
        return;
      }
      setProdPhotoUrl(data.url);
      setImportUrlDraft("");
      setShowUrlImport(false);
      setProdSuccess("Photo saved to Gumdrup.");
    } catch {
      setProdError("Network error uploading photo.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleProductFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await uploadProductImageFile(file);
  }

  function handleProductDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!uploadingPhoto && !isPending) setIsDragOverPhoto(true);
  }

  function handleProductDragLeave(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOverPhoto(false);
  }

  async function handleProductDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOverPhoto(false);
    if (uploadingPhoto || isPending) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    await uploadProductImageFile(file);
  }

  async function handleImportProductImageUrl() {
    const raw = importUrlDraft.trim();
    if (!raw) return;
    setProdError(null);
    setProdSuccess(null);
    setUploadingPhoto(true);
    try {
      const res = await fetch("/api/partner/products/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, imageUrl: raw }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setProdError(data.error ?? "Could not import image from URL.");
        return;
      }
      setProdPhotoUrl(data.url);
      setImportUrlDraft("");
      setShowUrlImport(false);
      setProdSuccess("Image imported and saved to Gumdrup.");
    } catch {
      setProdError("Network error importing URL.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  function handleSubmitProduct(event: FormEvent) {
    event.preventDefault();
    setProdError(null);
    setProdSuccess(null);
    const naira = Number(prodPriceNaira);
    if (!Number.isFinite(naira) || naira <= 0) {
      setProdError("Enter a valid shelf price in Naira.");
      return;
    }

    startTransition(async () => {
      const res = await submitPartnerProductAction({
        storeId,
        categoryId: prodCategoryId,
        name: prodName.trim(),
        brandName: prodBrand.trim() || null,
        description: prodDesc.trim(),
        photoUrl: prodPhotoUrl.trim() || importUrlDraft.trim(),
        priceKobo: Math.round(naira * 100),
        replaceProductId: slotsFull ? replaceId : undefined,
      });
      if (!res.ok) {
        setProdError(res.error);
        return;
      }
      setProducts(res.products);
      setProdName("");
      setProdBrand("");
      setProdDesc("");
      setProdPriceNaira("");
      setProdPhotoUrl("");
      setImportUrlDraft("");
      setShowUrlImport(false);
      setReplaceId("");
      setProdSuccess(res.message);
      router.refresh();
    });
  }

  function handleUpdatePrice(product: StoreProductDto) {
    setProdError(null);
    setProdSuccess(null);
    const naira = Number(priceDrafts[product.id]);
    if (!Number.isFinite(naira) || naira <= 0) {
      setProdError("Enter a valid shelf price in Naira.");
      return;
    }

    startTransition(async () => {
      const res = await updatePartnerProductPriceAction({
        storeId,
        productId: product.id,
        priceKobo: Math.round(naira * 100),
      });
      if (!res.ok) {
        setProdError(res.error);
        return;
      }
      setProducts(res.products);
      setProdSuccess(res.message);
      router.refresh();
    });
  }

  function handleDeactivate(productId: string) {
    setProdError(null);
    setProdSuccess(null);
    startTransition(async () => {
      const res = await deactivatePartnerProductAction({ storeId, productId });
      if (!res.ok) {
        setProdError(res.error);
        return;
      }
      setProducts(res.products);
      setProdSuccess(res.message);
      router.refresh();
    });
  }

  return (
    <div className={styles.stack}>
      {prodError && (
        <p className={styles.bannerWarn} role="alert">
          {prodError}
        </p>
      )}
      {prodSuccess && (
        <p className={styles.bannerOk} role="status">
          {prodSuccess}
        </p>
      )}

      {!isManager ? (
        <p className={styles.bannerInfo} role="note">
          <strong>View-only:</strong> Ask your store manager to add products or
          update prices.
        </p>
      ) : (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>Add a product</h2>
            <span className={slotsFull ? styles.badgeWarn : styles.badgeOk}>
              {activeSlotsUsed} / {slotLimit} slots
            </span>
          </div>

          <form className={styles.form} onSubmit={handleSubmitProduct}>
            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="p-name" className={styles.label}>
                  Product name
                </label>
                <input
                  id="p-name"
                  type="text"
                  required
                  className={styles.input}
                  placeholder="e.g. Always Ultra Night Pads"
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="p-cat" className={styles.label}>
                  Category
                </label>
                <select
                  id="p-cat"
                  className={styles.input}
                  value={prodCategoryId}
                  onChange={(e) => setProdCategoryId(e.target.value)}
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="p-brand" className={styles.label}>
                  Brand (optional)
                </label>
                <input
                  id="p-brand"
                  type="text"
                  className={styles.input}
                  placeholder="e.g. Always, Kotex"
                  value={prodBrand}
                  onChange={(e) => setProdBrand(e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="p-price" className={styles.label}>
                  Shelf price (₦)
                </label>
                <input
                  id="p-price"
                  type="number"
                  min={1}
                  required
                  className={styles.input}
                  placeholder="e.g. 2500"
                  value={prodPriceNaira}
                  onChange={(e) => setProdPriceNaira(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="p-desc" className={styles.label}>
                  Short description (optional)
                </label>
                <input
                  id="p-desc"
                  type="text"
                  maxLength={240}
                  className={styles.input}
                  placeholder="Pack of 8, cotton-soft"
                  value={prodDesc}
                  onChange={(e) => setProdDesc(e.target.value)}
                />
              </div>

              <div className={styles.field}>
                <span className={styles.label}>Product photo (max 5 MB)</span>
                <input
                  ref={photoInputRef}
                  id="p-photo-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploadingPhoto || isPending}
                  className={styles.srOnlyInput}
                  onChange={handleProductFileUpload}
                />

                {prodPhotoUrl ? (
                  <div className={styles.uploadPreviewCard}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={prodPhotoUrl}
                      alt="Uploaded product preview"
                      className={styles.uploadThumb}
                    />
                    <div className={styles.uploadMeta}>
                      <span className={styles.badgeOk}>Saved on Gumdrup</span>
                      <div className={styles.uploadActionsRow}>
                        <button
                          type="button"
                          className={styles.linkBtn}
                          disabled={uploadingPhoto || isPending}
                          onClick={() => photoInputRef.current?.click()}
                        >
                          Replace
                        </button>
                        <span className={styles.storeMeta}>·</span>
                        <button
                          type="button"
                          className={styles.linkBtn}
                          disabled={uploadingPhoto || isPending}
                          onClick={() => setProdPhotoUrl("")}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className={styles.uploadBox}>
                    <label
                      htmlFor="p-photo-file"
                      className={
                        isDragOverPhoto
                          ? `${styles.dropzone} ${styles.dropzoneActive}`
                          : styles.dropzone
                      }
                      onDragEnter={handleProductDragOver}
                      onDragOver={handleProductDragOver}
                      onDragLeave={handleProductDragLeave}
                      onDrop={handleProductDrop}
                    >
                      <span className={styles.dropzoneIcon} aria-hidden="true">
                        <svg
                          width="22"
                          height="22"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="17 8 12 3 7 8" />
                          <line x1="12" y1="3" x2="12" y2="15" />
                        </svg>
                      </span>
                      <span className={styles.dropzoneTitle}>
                        {uploadingPhoto
                          ? "Uploading…"
                          : isDragOverPhoto
                            ? "Drop to upload"
                            : "Drop a photo here, or tap to browse"}
                      </span>
                      <span className={styles.dropzoneHint}>
                        JPG, PNG, or WebP
                      </span>
                    </label>

                    <div className={styles.uploadFooter}>
                      <button
                        type="button"
                        className={styles.linkBtn}
                        onClick={() => setShowUrlImport((v) => !v)}
                      >
                        {showUrlImport
                          ? "Hide URL import"
                          : "Or import from URL"}
                      </button>
                    </div>

                    {showUrlImport && (
                      <div className={styles.priceEditRow}>
                        <input
                          type="url"
                          className={styles.input}
                          placeholder="https://…"
                          value={importUrlDraft}
                          onChange={(e) => setImportUrlDraft(e.target.value)}
                        />
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={uploadingPhoto || !importUrlDraft.trim()}
                          onClick={handleImportProductImageUrl}
                        >
                          {uploadingPhoto ? "Importing…" : "Import"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {slotsFull && (
              <div className={styles.field}>
                <label htmlFor="p-replace" className={styles.label}>
                  Slots full — pick an item to replace
                </label>
                <select
                  id="p-replace"
                  required
                  className={styles.input}
                  value={replaceId}
                  onChange={(e) => setReplaceId(e.target.value)}
                >
                  <option value="">Choose product to deactivate…</option>
                  {products
                    .filter(
                      (p) =>
                        p.active &&
                        (p.approvalStatus === "approved" ||
                          p.approvalStatus === "pending"),
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatKobo(p.priceKobo)})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={
                  isPending || uploadingPhoto || categories.length === 0
                }
              >
                {uploadingPhoto
                  ? "Uploading photo…"
                  : isPending
                    ? "Submitting…"
                    : slotsFull
                      ? "Replace & submit"
                      : "Submit for review"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className={styles.card}>
        <div className={styles.cardTop}>
          <h2 className={styles.cardTitle}>Catalogue ({products.length})</h2>
          {!isManager && (
            <span className={styles.badgeNeutral}>View only</span>
          )}
        </div>

        {products.length === 0 ? (
          <p className={styles.subtitle}>
            {isManager
              ? "No products yet. Add your first item above."
              : "No products listed for this branch yet."}
          </p>
        ) : (
          <div className={styles.list}>
            {products.map((product) => (
              <div key={product.id} className={styles.listRow}>
                <div className={styles.productRowInfo}>
                  {product.photoUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={product.photoUrl}
                      alt={product.name}
                      className={styles.catalogThumb}
                    />
                  ) : (
                    <div
                      className={styles.catalogThumbPlaceholder}
                      aria-hidden="true"
                    >
                      {product.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <strong>{product.name}</strong>{" "}
                    <span
                      className={
                        !product.active
                          ? styles.badgeNeutral
                          : product.approvalStatus === "approved"
                            ? styles.badgeOk
                            : styles.badgeWarn
                      }
                    >
                      {!product.active ? "Inactive" : product.approvalStatus}
                    </span>
                    <div className={styles.storeMeta}>
                      {product.categoryName} ·{" "}
                      <strong>{formatKobo(product.priceKobo)}</strong>
                      {product.rejectionReason
                        ? ` · ${product.rejectionReason}`
                        : ""}
                    </div>
                  </div>
                </div>

                {isManager && product.active && (
                  <div className={styles.priceEditRow}>
                    <input
                      type="number"
                      min={1}
                      aria-label={`New price in Naira for ${product.name}`}
                      className={styles.priceInputSmall}
                      placeholder={String(Math.round(product.priceKobo / 100))}
                      value={priceDrafts[product.id] ?? ""}
                      onChange={(e) =>
                        setPriceDrafts((prev) => ({
                          ...prev,
                          [product.id]: e.target.value,
                        }))
                      }
                    />
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={isPending || !priceDrafts[product.id]}
                      onClick={() => handleUpdatePrice(product)}
                    >
                      Update ₦
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={isPending}
                      onClick={() => handleDeactivate(product.id)}
                    >
                      Deactivate
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
