"use client";

import {
  useEffect,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { formatKobo, koboToNaira, nairaToKobo } from "@/lib/money";
import type { PackagingOptionDto } from "@/lib/packaging/service";
import {
  savePackagingOptionAction,
  togglePackagingOptionAction,
} from "./actions";
import styles from "./packaging.module.css";

interface PackagingManagerProps {
  initialOptions: PackagingOptionDto[];
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const STUDIO_PRESET_IMAGES = [
  {
    label: "Classic Care Box",
    url: "/images/packaging/classic-care-box.webp",
  },
  {
    label: "Premium Gift Box",
    url: "/images/packaging/premium-gift-box.webp",
  },
  {
    label: "Care Pouch",
    url: "/images/packaging/care-pouch.webp",
  },
];

export function PackagingManager({ initialOptions }: PackagingManagerProps) {
  const [options, setOptions] = useState<PackagingOptionDto[]>(initialOptions);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priceNaira, setPriceNaira] = useState("2000");
  const [existingImageUrl, setExistingImageUrl] = useState(
    STUDIO_PRESET_IMAGES[0]!.url,
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [active, setActive] = useState(true);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [busyToggleId, setBusyToggleId] = useState<string | null>(null);
  const [previewOption, setPreviewOption] =
    useState<PackagingOptionDto | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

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

  function openAddForm() {
    clearSelectedFile();
    setEditingId(undefined);
    setName("");
    setDescription("");
    setPriceNaira("2000");
    setExistingImageUrl(STUDIO_PRESET_IMAGES[0]!.url);
    setActive(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setFormOpen(true);
  }

  function loadIntoForm(option: PackagingOptionDto) {
    clearSelectedFile();
    setEditingId(option.id);
    setName(option.name);
    setDescription(option.description);
    setPriceNaira(String(koboToNaira(option.priceKobo)));
    setExistingImageUrl(option.imageUrl);
    setActive(option.active);
    setErrorMessage(null);
    setSuccessMessage(null);
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeForm() {
    clearSelectedFile();
    setEditingId(undefined);
    setFormOpen(false);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setErrorMessage(null);
    if (!file) {
      clearSelectedFile();
      return;
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setErrorMessage("Packaging image must be a JPG, PNG, or WebP file.");
      event.target.value = "";
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setErrorMessage("Packaging image must be 5 MB or smaller.");
      event.target.value = "";
      return;
    }
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
    }
    setSelectedFile(file);
    setLocalPreviewUrl(URL.createObjectURL(file));
  }

  async function uploadSelectedFile(file: File): Promise<string> {
    const presignRes = await fetch("/api/admin/packaging/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contentType: file.type,
        sizeBytes: file.size,
      }),
    });
    const presignPayload = await presignRes.json();
    if (!presignRes.ok || typeof presignPayload.uploadUrl !== "string") {
      throw new Error(
        presignPayload.error ??
          "Could not prepare image upload. Check R2 storage configuration.",
      );
    }

    const putRes = await fetch(presignPayload.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error("Could not upload packaging image to storage.");
    }
    return presignPayload.publicUrl as string;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const parsedNaira = Number(priceNaira);
    if (!Number.isFinite(parsedNaira) || parsedNaira < 0) {
      setErrorMessage("Enter a valid non-negative price in Naira.");
      return;
    }

    let finalImageUrl = existingImageUrl.trim();
    if (selectedFile) {
      setUploadingImage(true);
      try {
        finalImageUrl = await uploadSelectedFile(selectedFile);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Image upload failed.",
        );
        setUploadingImage(false);
        return;
      } finally {
        setUploadingImage(false);
      }
    }

    if (!finalImageUrl) {
      setErrorMessage("Upload a packaging image or pick a studio preset.");
      return;
    }

    startTransition(async () => {
      const result = await savePackagingOptionAction({
        id: editingId,
        name: name.trim(),
        description: description.trim(),
        priceKobo: nairaToKobo(parsedNaira),
        imageUrl: finalImageUrl,
        active,
      });

      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }

      setOptions(result.options);
      setSuccessMessage(
        editingId
          ? `Updated "${result.option.name}".`
          : `Added "${result.option.name}".`,
      );
      closeForm();
    });
  }

  function handleToggleActive(option: PackagingOptionDto) {
    setErrorMessage(null);
    setSuccessMessage(null);
    setBusyToggleId(option.id);
    startTransition(async () => {
      const result = await togglePackagingOptionAction(
        option.id,
        !option.active,
      );
      setBusyToggleId(null);
      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }
      setOptions(result.options);
      setSuccessMessage(
        result.option.active
          ? `Enabled "${result.option.name}" for checkout.`
          : `Disabled "${result.option.name}" for new checkouts.`,
      );
    });
  }

  const activeCount = options.filter((o) => o.active).length;
  const previewPriceNumber = Number(priceNaira);
  const previewPriceKobo =
    Number.isFinite(previewPriceNumber) && previewPriceNumber >= 0
      ? nairaToKobo(previewPriceNumber)
      : 0;
  const livePreviewImage = localPreviewUrl ?? existingImageUrl;

  return (
    <div className={styles.layout}>
      <div className={styles.toolbar}>
        <p className={styles.toolbarMeta}>
          {options.length} {options.length === 1 ? "option" : "options"} ·{" "}
          {activeCount} active in checkout
        </p>
        {!formOpen && (
          <button
            type="button"
            className={styles.primaryButton}
            onClick={openAddForm}
          >
            + Add packaging option
          </button>
        )}
      </div>

      {errorMessage && (
        <p className={styles.bannerWarning} role="alert">
          {errorMessage}
        </p>
      )}
      {successMessage && (
        <p className={styles.bannerSuccess} role="status">
          {successMessage}
        </p>
      )}

      {formOpen && (
        <section className={styles.card} aria-labelledby="packaging-form-title">
          <div className={styles.formHeader}>
            <h2 id="packaging-form-title" className={styles.cardTitle}>
              {editingId ? "Edit packaging option" : "Add packaging option"}
            </h2>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={closeForm}
            >
              Cancel
            </button>
          </div>

          <div className={styles.editorGrid}>
            <form className={styles.form} onSubmit={handleSubmit} noValidate>
              <div className={styles.field}>
                <label htmlFor="pkg-name" className={styles.label}>
                  Packaging name
                </label>
                <input
                  id="pkg-name"
                  type="text"
                  maxLength={80}
                  required
                  placeholder="e.g. Classic Care Box"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={styles.input}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="pkg-desc" className={styles.label}>
                  Short description
                </label>
                <textarea
                  id="pkg-desc"
                  rows={3}
                  maxLength={240}
                  required
                  placeholder="Describe the materials, ribbon, or presentation style."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className={styles.textarea}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="pkg-price" className={styles.label}>
                  Price (₦)
                </label>
                <input
                  id="pkg-price"
                  type="number"
                  min="0"
                  step="50"
                  required
                  value={priceNaira}
                  onChange={(e) => setPriceNaira(e.target.value)}
                  className={styles.input}
                />
                <span className={styles.hint}>
                  Charged once per basket to the first contributor. Existing
                  paid orders keep their original price.
                </span>
              </div>

              <div className={styles.field}>
                <span className={styles.label}>Packaging image</span>
                <div className={styles.presetRow}>
                  {STUDIO_PRESET_IMAGES.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      className={
                        !selectedFile && existingImageUrl === preset.url
                          ? styles.presetBtnActive
                          : styles.presetBtn
                      }
                      onClick={() => {
                        clearSelectedFile();
                        setExistingImageUrl(preset.url);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <label htmlFor="pkg-file" className={styles.uploadLabel}>
                  <input
                    id="pkg-file"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className={styles.fileInput}
                  />
                  <span>
                    {selectedFile
                      ? `Selected: ${selectedFile.name}`
                      : "Or upload a custom photo (JPG, PNG, WebP · max 5 MB)"}
                  </span>
                </label>
              </div>

              <label className={styles.toggleRow}>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className={styles.checkbox}
                />
                <span>Active (visible to first contributors at checkout)</span>
              </label>

              <div className={styles.actions}>
                <button
                  type="submit"
                  className={styles.primaryButton}
                  disabled={isPending || uploadingImage}
                >
                  {uploadingImage
                    ? "Uploading photo…"
                    : isPending
                      ? "Saving…"
                      : editingId
                        ? "Save changes"
                        : "Create packaging option"}
                </button>
              </div>
            </form>

            <aside className={styles.livePreviewCol} aria-label="Customer preview">
              <span className={styles.previewEyebrow}>
                Live customer checkout preview
              </span>
              <div className={styles.customerCardPreview}>
                <div className={styles.customerCardMedia}>
                  {livePreviewImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={livePreviewImage}
                      alt={name || "Packaging preview"}
                      className={styles.customerCardPhoto}
                    />
                  ) : (
                    <div className={styles.mediaFallback}>No image</div>
                  )}
                </div>
                <div className={styles.customerCardBody}>
                  <div className={styles.customerCardTop}>
                    <strong className={styles.customerCardName}>
                      {name.trim() || "Packaging name"}
                    </strong>
                    <span className={styles.customerCardPrice}>
                      {formatKobo(previewPriceKobo)}
                    </span>
                  </div>
                  <p className={styles.customerCardDesc}>
                    {description.trim() ||
                      "Short description shown to customers when comparing packaging."}
                  </p>
                  <span className={styles.selectedPreviewBadge}>Selected</span>
                </div>
              </div>
            </aside>
          </div>
        </section>
      )}

      <section className={styles.grid} aria-label="Configured packaging options">
        {options.map((option) => {
          const isToggling = busyToggleId === option.id;
          return (
            <article key={option.id} className={styles.optionCard}>
              <div className={styles.optionMedia}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={option.imageUrl}
                  alt={option.name}
                  className={styles.optionPhoto}
                />
              </div>
              <div className={styles.optionBody}>
                <div className={styles.optionHeader}>
                  <div>
                    <h3 className={styles.optionName}>{option.name}</h3>
                    <span className={styles.optionPrice}>
                      {formatKobo(option.priceKobo)}
                    </span>
                  </div>
                  <span
                    className={
                      option.active ? styles.badgeSuccess : styles.badgeWarning
                    }
                  >
                    {option.active ? "Active" : "Disabled"}
                  </span>
                </div>

                <p className={styles.optionDesc}>{option.description}</p>

                <div className={styles.optionActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => loadIntoForm(option)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setPreviewOption(option)}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={isToggling || isPending}
                    onClick={() => handleToggleActive(option)}
                  >
                    {isToggling
                      ? "Updating…"
                      : option.active
                        ? "Disable"
                        : "Enable"}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      {previewOption && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="preview-modal-title"
          onClick={() => setPreviewOption(null)}
        >
          <div
            className={styles.modalCard}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <span className={styles.previewEyebrow}>
                Customer preview
              </span>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setPreviewOption(null)}
                aria-label="Close preview"
              >
                Close
              </button>
            </div>
            <div className={styles.modalMedia}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewOption.imageUrl}
                alt={previewOption.name}
                className={styles.modalPhoto}
              />
            </div>
            <div className={styles.modalBody}>
              <div className={styles.customerCardTop}>
                <h3 id="preview-modal-title" className={styles.modalTitle}>
                  {previewOption.name}
                </h3>
                <strong className={styles.modalPrice}>
                  {formatKobo(previewOption.priceKobo)}
                </strong>
              </div>
              <p className={styles.optionDesc}>{previewOption.description}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
