"use client";

import {
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { formatKobo, koboToNaira, nairaToKobo } from "@/lib/money";
import type { GroupedBrandSuggestionDto } from "@/lib/catalogue/brand-suggestions";
import type { SerializedCatalogueProduct } from "@/lib/catalogue/service";
import type { OpenCityOption } from "@/lib/location/cities";
import { saveCatalogueProductAction } from "./actions";
import styles from "./catalogue.module.css";

interface CatalogueManagerProps {
  initialProducts: SerializedCatalogueProduct[];
  initialSuggestions: GroupedBrandSuggestionDto[];
  openCities: OpenCityOption[];
}

interface CityPriceRow {
  countryCode: string;
  citySlug: string;
  priceNaira: string;
}

interface BrandFormRow {
  id?: string;
  name: string;
  active: boolean;
  /** Map of citySlug -> Naira string input */
  pricesByCity: Record<string, string>;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function CatalogueManager({
  initialProducts,
  initialSuggestions,
  openCities,
}: CatalogueManagerProps) {
  const [products, setProducts] =
    useState<SerializedCatalogueProduct[]>(initialProducts);
  const [suggestions, setSuggestions] =
    useState<GroupedBrandSuggestionDto[]>(initialSuggestions);
  const [pendingResolveSuggestion, setPendingResolveSuggestion] = useState<{
    productId: string;
    suggestedBrandNormalized: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();
  const [uploadingImage, setUploadingImage] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const countries = useMemo(() => {
    const map = new Map<string, string>();
    for (const city of openCities) {
      map.set(city.countryCode, city.countryName);
    }
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [openCities]);

  const cityBySlug = useMemo(
    () => new Map(openCities.map((c) => [c.slug, c])),
    [openCities],
  );

  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [existingPhotoUrl, setExistingPhotoUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [active, setActive] = useState(true);
  const [hasBrands, setHasBrands] = useState(false);
  const [cityPriceRows, setCityPriceRows] = useState<CityPriceRow[]>([]);
  const [brandRows, setBrandRows] = useState<BrandFormRow[]>([]);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    };
  }, [localPreviewUrl]);

  function clearSelectedFile() {
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
    }
    setSelectedFile(null);
    setLocalPreviewUrl(null);
  }

  function makeDefaultRow(): CityPriceRow[] {
    const first = openCities[0];
    if (!first) return [];
    return [
      {
        countryCode: first.countryCode,
        citySlug: first.slug,
        priceNaira: "",
      },
    ];
  }

  function makeEmptyBrandRow(prefillName = ""): BrandFormRow {
    const pricesByCity: Record<string, string> = {};
    for (const city of openCities) {
      pricesByCity[city.slug] = "";
    }
    return { name: prefillName, active: true, pricesByCity };
  }

  function loadIntoForm(
    product: SerializedCatalogueProduct,
    extraBrandName?: string,
  ) {
    clearSelectedFile();
    setEditingId(product.id);
    setName(product.name);
    setDescription(product.description);
    setExistingPhotoUrl(product.photoUrl);
    setActive(product.active);

    const rows: CityPriceRow[] = [];
    for (const [slug, kobo] of Object.entries(product.cityPricesKobo)) {
      const city = cityBySlug.get(slug);
      if (city && typeof kobo === "number") {
        rows.push({
          countryCode: city.countryCode,
          citySlug: city.slug,
          priceNaira: String(koboToNaira(kobo)),
        });
      }
    }
    setCityPriceRows(rows.length > 0 ? rows : makeDefaultRow());

    const existingBrands: BrandFormRow[] = (product.brands ?? []).map((b) => {
      const pricesByCity: Record<string, string> = {};
      for (const city of openCities) {
        const kobo = b.cityPricesKobo[city.slug];
        pricesByCity[city.slug] =
          typeof kobo === "number" ? String(koboToNaira(kobo)) : "";
      }
      return {
        id: b.id,
        name: b.name,
        active: b.active,
        pricesByCity,
      };
    });

    if (extraBrandName) {
      const alreadyExists = existingBrands.some(
        (b) => b.name.trim().toLowerCase() === extraBrandName.trim().toLowerCase(),
      );
      if (!alreadyExists) {
        existingBrands.push(makeEmptyBrandRow(extraBrandName));
      }
      setHasBrands(true);
      setBrandRows(existingBrands);
    } else {
      const useBrands = existingBrands.length > 0;
      setHasBrands(useBrands);
      setBrandRows(useBrands ? existingBrands : [makeEmptyBrandRow()]);
    }

    setErrorMessage(null);
    setSuccessMessage(null);
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetForm() {
    clearSelectedFile();
    setEditingId(undefined);
    setName("");
    setDescription("");
    setExistingPhotoUrl("");
    setActive(true);
    setHasBrands(false);
    setCityPriceRows([]);
    setBrandRows([]);
    setPendingResolveSuggestion(null);
    setFormOpen(false);
  }

  function openAddForm() {
    clearSelectedFile();
    setEditingId(undefined);
    setName("");
    setDescription("");
    setExistingPhotoUrl("");
    setActive(true);
    setHasBrands(false);
    setCityPriceRows(makeDefaultRow());
    setBrandRows([makeEmptyBrandRow()]);
    setPendingResolveSuggestion(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    setFormOpen(true);
  }

  function addBrandRow() {
    setBrandRows((prev) => [...prev, makeEmptyBrandRow()]);
  }

  function removeBrandRow(index: number) {
    setBrandRows((prev) => prev.filter((_, i) => i !== index));
  }

  function updateBrandName(index: number, nextName: string) {
    setBrandRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, name: nextName } : row)),
    );
  }

  function updateBrandActive(index: number, nextActive: boolean) {
    setBrandRows((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, active: nextActive } : row,
      ),
    );
  }

  function updateBrandCityPrice(index: number, citySlug: string, value: string) {
    setBrandRows((prev) =>
      prev.map((row, i) =>
        i === index
          ? {
              ...row,
              pricesByCity: { ...row.pricesByCity, [citySlug]: value },
            }
          : row,
      ),
    );
  }

  async function resolveSuggestion(
    item: { productId: string; suggestedBrandNormalized: string; citySlug?: string },
    status: "added" | "dismissed",
  ) {
    try {
      const res = await fetch("/api/admin/brand-suggestions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: item.productId,
          suggestedBrandNormalized: item.suggestedBrandNormalized,
          citySlug: item.citySlug,
          status,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          suggestions?: GroupedBrandSuggestionDto[];
        };
        if (data.suggestions) setSuggestions(data.suggestions);
      }
    } catch {
      // Non-fatal
    }
  }

  function addCityRow() {
    const usedSlugs = new Set(cityPriceRows.map((r) => r.citySlug));
    const nextCity = openCities.find((c) => !usedSlugs.has(c.slug));
    if (!nextCity) return;
    setCityPriceRows((prev) => [
      ...prev,
      {
        countryCode: nextCity.countryCode,
        citySlug: nextCity.slug,
        priceNaira: "",
      },
    ]);
  }

  function removeCityRow(index: number) {
    setCityPriceRows((prev) => prev.filter((_, i) => i !== index));
  }

  function updateRowCountry(index: number, nextCountryCode: string) {
    const usedSlugs = new Set(
      cityPriceRows.filter((_, i) => i !== index).map((r) => r.citySlug),
    );
    const matchingCities = openCities.filter(
      (c) => c.countryCode === nextCountryCode,
    );
    const firstAvailable =
      matchingCities.find((c) => !usedSlugs.has(c.slug)) ?? matchingCities[0];
    if (!firstAvailable) return;

    setCityPriceRows((prev) =>
      prev.map((row, i) =>
        i === index
          ? {
              ...row,
              countryCode: nextCountryCode,
              citySlug: firstAvailable.slug,
            }
          : row,
      ),
    );
  }

  function updateRowCity(index: number, nextCitySlug: string) {
    setCityPriceRows((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, citySlug: nextCitySlug } : row,
      ),
    );
  }

  function updateRowPrice(index: number, priceNaira: string) {
    setCityPriceRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, priceNaira } : row)),
    );
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setErrorMessage("Please pick a JPG, PNG, or WebP image.");
      event.target.value = "";
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setErrorMessage("Product image must be 5 MB or smaller.");
      event.target.value = "";
      return;
    }

    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
    }
    setSelectedFile(file);
    setLocalPreviewUrl(URL.createObjectURL(file));
    event.target.value = "";
  }

  async function uploadFileToR2(file: File): Promise<string> {
    const signRes = await fetch("/api/admin/catalogue/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contentType: file.type,
        sizeBytes: file.size,
      }),
    });

    const signData = (await signRes.json()) as {
      uploadUrl?: string;
      publicUrl?: string;
      error?: string;
    };

    if (!signRes.ok || !signData.uploadUrl || !signData.publicUrl) {
      throw new Error(signData.error ?? "Could not get signed upload URL.");
    }

    const putRes = await fetch(signData.uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": file.type,
      },
      body: file,
    });

    if (!putRes.ok) {
      throw new Error(
        "Direct upload to R2 failed. Check your R2 bucket CORS rule allows PUT from this origin.",
      );
    }

    return signData.publicUrl;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const cityPricesKobo: Record<string, number> = {};
    const brandsPayload: Array<{
      id?: string;
      name: string;
      active: boolean;
      cityPricesKobo: Record<string, number>;
    }> = [];

    if (hasBrands) {
      if (brandRows.length === 0) {
        setErrorMessage("Add at least one brand option or turn off brand options.");
        return;
      }
      for (const bRow of brandRows) {
        if (bRow.name.trim().length < 2) {
          setErrorMessage("Each brand name must be at least 2 characters.");
          return;
        }
        const bCityPrices: Record<string, number> = {};
        for (const [citySlug, rawPrice] of Object.entries(bRow.pricesByCity)) {
          const trimmed = rawPrice.trim();
          if (!trimmed) continue;
          const naira = Number(trimmed);
          if (!Number.isFinite(naira) || naira <= 0) {
            setErrorMessage(
              `Enter a valid Naira price for ${bRow.name} (${cityBySlug.get(citySlug)?.name ?? citySlug}).`,
            );
            return;
          }
          bCityPrices[citySlug] = nairaToKobo(naira);
        }
        if (Object.keys(bCityPrices).length === 0) {
          setErrorMessage(
            `Set at least one city price for brand "${bRow.name.trim()}".`,
          );
          return;
        }
        brandsPayload.push({
          id: bRow.id,
          name: bRow.name.trim(),
          active: bRow.active,
          cityPricesKobo: bCityPrices,
        });
      }
    } else {
      if (cityPriceRows.length === 0) {
        setErrorMessage("Add at least one city price for this product.");
        return;
      }

      for (const row of cityPriceRows) {
        const city = cityBySlug.get(row.citySlug);
        const naira = Number(row.priceNaira.trim());
        if (!Number.isFinite(naira) || naira <= 0) {
          setErrorMessage(
            `Enter a valid Naira price for ${city?.name ?? row.citySlug}.`,
          );
          return;
        }
        cityPricesKobo[row.citySlug] = nairaToKobo(naira);
      }
    }

    let finalPhotoUrl = existingPhotoUrl;

    if (selectedFile) {
      setUploadingImage(true);
      try {
        finalPhotoUrl = await uploadFileToR2(selectedFile);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Could not upload product image.",
        );
        setUploadingImage(false);
        return;
      }
      setUploadingImage(false);
    }

    startTransition(async () => {
      const res = await saveCatalogueProductAction({
        id: editingId,
        name,
        description,
        photoUrl: finalPhotoUrl,
        active,
        cityPricesKobo,
        brands: brandsPayload,
      });

      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }

      if (pendingResolveSuggestion) {
        await resolveSuggestion(pendingResolveSuggestion, "added");
      }

      setProducts(res.products);
      setSuccessMessage(editingId ? "Product updated." : "Product added.");
      resetForm();
    });
  }

  const previewUrl = localPreviewUrl ?? (existingPhotoUrl || null);
  const busy = isPending || uploadingImage;
  const canAddMoreCities = cityPriceRows.length < openCities.length;

  return (
    <div className={styles.layout}>
      {errorMessage && (
        <div role="alert" className={styles.bannerWarning}>
          {errorMessage}
        </div>
      )}
      {successMessage && (
        <div role="status" className={styles.bannerSuccess}>
          {successMessage}
        </div>
      )}

      {formOpen && (
        <section
          className={styles.card}
          aria-labelledby="catalogue-form-heading"
        >
          <div className={styles.productHeader}>
            <h2 id="catalogue-form-heading" className={styles.cardTitle}>
              {editingId ? "Edit product" : "Add product"}
            </h2>
            <button
              type="button"
              className={styles.ghostButton}
              disabled={busy}
              onClick={resetForm}
            >
              Close
            </button>
          </div>

          <form onSubmit={handleSubmit} className={styles.form}>
            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="prod-name" className={styles.label}>
                  Product name
                </label>
                <input
                  id="prod-name"
                  type="text"
                  required
                  className={styles.input}
                  placeholder="Dark chocolate"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="prod-desc" className={styles.label}>
                  Short description
                </label>
                <input
                  id="prod-desc"
                  type="text"
                  className={styles.input}
                  placeholder="Rich 70% dark chocolate bar"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>
                Product photo (optional, JPG/PNG/WebP up to 5 MB)
              </span>
              <div className={styles.imagePickerRow}>
                {previewUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={previewUrl}
                    alt={name || "Product preview"}
                    className={styles.previewThumb}
                  />
                )}

                <div className={styles.imagePickerControls}>
                  <label className={styles.secondaryButton}>
                    {previewUrl ? "Choose another image" : "Choose image"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      disabled={busy}
                      onChange={handleFileChange}
                    />
                  </label>

                  {previewUrl && (
                    <button
                      type="button"
                      className={styles.ghostButton}
                      disabled={busy}
                      onClick={() => {
                        clearSelectedFile();
                        setExistingPhotoUrl("");
                      }}
                    >
                      Remove photo
                    </button>
                  )}

                  {selectedFile && (
                    <span className={styles.hint}>
                      Ready to upload directly to R2 on save ({selectedFile.name}
                      )
                    </span>
                  )}
                </div>
              </div>
            </div>

            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={hasBrands}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setHasBrands(checked);
                  if (checked && brandRows.length === 0) {
                    setBrandRows([makeEmptyBrandRow()]);
                  }
                }}
              />
              <span>
                This item has brand options (e.g. Always, Molped, Kotex) with
                per-brand pricing
              </span>
            </label>

            {hasBrands ? (
              <div className={styles.field}>
                <div className={styles.productHeader}>
                  <span className={styles.label}>
                    Brand options &amp; per-city prices (₦)
                  </span>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={addBrandRow}
                    disabled={busy}
                  >
                    + Add brand
                  </button>
                </div>

                <div className={styles.cityRowsStack}>
                  {brandRows.map((bRow, index) => (
                    <div key={bRow.id ?? `new-${index}`} className={styles.brandBox}>
                      <div className={styles.brandTopRow}>
                        <input
                          type="text"
                          required
                          className={styles.input}
                          placeholder="Brand name (e.g. Molped)"
                          value={bRow.name}
                          onChange={(e) =>
                            updateBrandName(index, e.target.value)
                          }
                        />
                        <label className={styles.toggleRow}>
                          <input
                            type="checkbox"
                            className={styles.checkbox}
                            checked={bRow.active}
                            onChange={(e) =>
                              updateBrandActive(index, e.target.checked)
                            }
                          />
                          <span>Active</span>
                        </label>
                        <button
                          type="button"
                          className={styles.ghostButton}
                          onClick={() => removeBrandRow(index)}
                          disabled={busy || brandRows.length <= 1}
                        >
                          Remove
                        </button>
                      </div>

                      <div className={styles.brandCityGrid}>
                        {openCities.map((city) => (
                          <label
                            key={city.slug}
                            className={styles.brandCityField}
                          >
                            <span className={styles.hint}>{city.name}</span>
                            <input
                              type="number"
                              min={50}
                              step={50}
                              placeholder="₦ price"
                              className={styles.input}
                              value={bRow.pricesByCity[city.slug] ?? ""}
                              onChange={(e) =>
                                updateBrandCityPrice(
                                  index,
                                  city.slug,
                                  e.target.value,
                                )
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              /* Dynamic per-city pricing for unbranded item */
              <div className={styles.field}>
                <div className={styles.productHeader}>
                  <span className={styles.label}>
                    City availability &amp; prices
                  </span>
                  {canAddMoreCities && (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={addCityRow}
                      disabled={busy}
                    >
                      + Add city
                    </button>
                  )}
                </div>

                <div className={styles.cityRowsStack}>
                  {cityPriceRows.map((row, index) => {
                    const usedElsewhere = new Set(
                      cityPriceRows
                        .filter((_, i) => i !== index)
                        .map((r) => r.citySlug),
                    );
                    const citiesForCountry = openCities.filter(
                      (c) => c.countryCode === row.countryCode,
                    );

                    return (
                      <div
                        key={`${row.citySlug}-${index}`}
                        className={styles.cityPriceRow}
                      >
                        <select
                          aria-label="Country"
                          className={styles.input}
                          value={row.countryCode}
                          onChange={(e) =>
                            updateRowCountry(index, e.target.value)
                          }
                        >
                          {countries.map((country) => (
                            <option key={country.code} value={country.code}>
                              {country.name}
                            </option>
                          ))}
                        </select>

                        <select
                          aria-label="City"
                          className={styles.input}
                          value={row.citySlug}
                          onChange={(e) => updateRowCity(index, e.target.value)}
                        >
                          {citiesForCountry.map((city) => (
                            <option
                              key={city.slug}
                              value={city.slug}
                              disabled={usedElsewhere.has(city.slug)}
                            >
                              {city.name}
                            </option>
                          ))}
                        </select>

                        <input
                          aria-label="Price in Naira"
                          type="number"
                          min={50}
                          step={50}
                          required
                          className={styles.input}
                          placeholder="Price (₦)"
                          value={row.priceNaira}
                          onChange={(e) =>
                            updateRowPrice(index, e.target.value)
                          }
                        />

                        <button
                          type="button"
                          className={styles.ghostButton}
                          onClick={() => removeCityRow(index)}
                          disabled={busy || cityPriceRows.length <= 1}
                          aria-label="Remove city price"
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              <span>Active in catalogue</span>
            </label>

            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy}
              >
                {uploadingImage
                  ? "Uploading photo to R2..."
                  : isPending
                    ? "Saving..."
                    : editingId
                      ? "Update product"
                      : "Save product"}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={busy}
                onClick={resetForm}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      <section className={styles.card} aria-labelledby="catalogue-list-heading">
        <div className={styles.productHeader}>
          <h2 id="catalogue-list-heading" className={styles.cardTitle}>
            Catalogue ({products.length})
          </h2>
          {!formOpen && (
            <button
              type="button"
              className={styles.primaryButton}
              onClick={openAddForm}
            >
              + Add product
            </button>
          )}
        </div>

        {/* Desktop table (>= 768px) */}
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Product</th>
                <th>Cities &amp; prices</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const pricedCities = Object.entries(product.cityPricesKobo).map(
                  ([slug, kobo]) => ({
                    slug,
                    label: cityBySlug.get(slug)?.name ?? slug,
                    kobo,
                  }),
                );

                return (
                  <tr key={product.id}>
                    <td>
                      <div className={styles.productCell}>
                        {product.photoUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={product.photoUrl}
                            alt={product.name}
                            className={styles.rowThumb}
                          />
                        ) : (
                          <div
                            className={styles.rowThumbEmpty}
                            aria-hidden="true"
                          />
                        )}
                        <div className={styles.productMeta}>
                          <strong>{product.name}</strong>
                          {product.description && (
                            <span className={styles.rowDesc}>
                              {product.description}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      {product.brands.length > 0 ? (
                        <div className={styles.mobilePrices}>
                          {product.brands.map((brand) => (
                            <span
                              key={brand.id}
                              className={styles.mobilePriceChip}
                            >
                              <strong>{brand.name}</strong>
                              {Object.entries(brand.cityPricesKobo).map(
                                ([slug, kobo]) =>
                                  ` · ${cityBySlug.get(slug)?.name ?? slug} ${formatKobo(kobo)}`,
                              )}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className={styles.mobilePrices}>
                          {pricedCities.map((entry) => (
                            <span
                              key={entry.slug}
                              className={styles.mobilePriceChip}
                            >
                              {entry.label} ·{" "}
                              <strong>{formatKobo(entry.kobo)}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={
                          product.active
                            ? styles.badgeSuccess
                            : styles.badgeWarning
                        }
                      >
                        {product.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className={styles.actionCell}>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => loadIntoForm(product)}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile stacked list (< 768px) */}
        <ul className={styles.mobileRows}>
          {products.map((product) => {
            const pricedCities = Object.entries(product.cityPricesKobo).map(
              ([slug, kobo]) => ({
                slug,
                label: cityBySlug.get(slug)?.name ?? slug,
                kobo,
              }),
            );

            return (
              <li key={product.id} className={styles.mobileRow}>
                <div className={styles.mobileRowTop}>
                  <div className={styles.productCell}>
                    {product.photoUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={product.photoUrl}
                        alt={product.name}
                        className={styles.rowThumb}
                      />
                    ) : (
                      <div
                        className={styles.rowThumbEmpty}
                        aria-hidden="true"
                      />
                    )}
                    <div className={styles.productMeta}>
                      <strong>{product.name}</strong>
                      {product.description && (
                        <span className={styles.rowDesc}>
                          {product.description}
                        </span>
                      )}
                    </div>
                  </div>
                  <span
                    className={
                      product.active ? styles.badgeSuccess : styles.badgeWarning
                    }
                  >
                    {product.active ? "Active" : "Inactive"}
                  </span>
                </div>

                <div className={styles.mobilePrices}>
                  {product.brands.length > 0
                    ? product.brands.map((brand) => (
                        <span key={brand.id} className={styles.mobilePriceChip}>
                          <strong>{brand.name}</strong>
                          {Object.entries(brand.cityPricesKobo).map(
                            ([slug, kobo]) =>
                              ` · ${cityBySlug.get(slug)?.name ?? slug} ${formatKobo(kobo)}`,
                          )}
                        </span>
                      ))
                    : pricedCities.map((entry) => (
                        <span
                          key={entry.slug}
                          className={styles.mobilePriceChip}
                        >
                          {entry.label} ·{" "}
                          <strong>{formatKobo(entry.kobo)}</strong>
                        </span>
                      ))}
                </div>

                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => loadIntoForm(product)}
                >
                  Edit
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* User brand suggestions review queue */}
      <section
        className={styles.card}
        aria-labelledby="brand-suggestions-heading"
      >
        <div className={styles.productHeader}>
          <div>
            <h2 id="brand-suggestions-heading" className={styles.cardTitle}>
              Brand suggestions ({suggestions.length})
            </h2>
            <p className={styles.hint}>
              Brands requested by women while building their basket. Add popular
              requests to a product once a local vendor can stock them.
            </p>
          </div>
        </div>

        {suggestions.length === 0 ? (
          <p className={styles.hint}>No open brand requests right now.</p>
        ) : (
          <ul className={styles.suggestionList}>
            {suggestions.map((item) => {
              const targetProduct = products.find(
                (p) => p.id === item.productId,
              );
              return (
                <li key={item.groupKey} className={styles.suggestionRow}>
                  <div className={styles.productMeta}>
                    <strong>
                      {item.suggestedBrand} — {item.productName}
                    </strong>
                    <span className={styles.hint}>
                      {item.cityName} · {item.requestCount}{" "}
                      {item.requestCount === 1 ? "request" : "requests"}
                    </span>
                  </div>
                  <div className={styles.actions}>
                    {targetProduct && (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => {
                          setPendingResolveSuggestion({
                            productId: item.productId,
                            suggestedBrandNormalized:
                              item.suggestedBrandNormalized,
                          });
                          loadIntoForm(targetProduct, item.suggestedBrand);
                        }}
                      >
                        Add to product
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.ghostButton}
                      onClick={() =>
                        resolveSuggestion(
                          {
                            productId: item.productId,
                            suggestedBrandNormalized:
                              item.suggestedBrandNormalized,
                            citySlug: item.citySlug,
                          },
                          "dismissed",
                        )
                      }
                    >
                      Dismiss
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
