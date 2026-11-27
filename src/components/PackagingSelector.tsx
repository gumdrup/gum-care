"use client";

import { useEffect, useState } from "react";
import { formatKobo } from "@/lib/money";
import type { ActivePackagingOptionDto } from "@/lib/packaging/service";
import styles from "./packaging-selector.module.css";

interface PackagingSelectorProps {
  options: ActivePackagingOptionDto[];
  selectedId: string | null;
  onSelect: (optionId: string) => void;
  title?: string;
}

export function PackagingSelector({
  options,
  selectedId,
  onSelect,
  title = "Choose gift packaging",
}: PackagingSelectorProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [lightboxOption, setLightboxOption] =
    useState<ActivePackagingOptionDto | null>(null);

  useEffect(() => {
    if (!lightboxOption) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setLightboxOption(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOption]);

  if (options.length === 0) return null;

  const activeDetailsOption = expandedId
    ? (options.find((o) => o.id === expandedId) ?? null)
    : null;

  function handleCardClick(option: ActivePackagingOptionDto) {
    onSelect(option.id);
    setExpandedId(option.id);
  }

  return (
    <section className={styles.section} aria-labelledby="packaging-picker-title">
      <div className={styles.header}>
        <h3 id="packaging-picker-title" className={styles.heading}>
          {title}
        </h3>
        <span className={styles.hint}>Tap a card for details</span>
      </div>

      <div className={styles.grid} role="radiogroup" aria-label={title}>
        {options.map((option) => {
          const isSelected = option.id === selectedId;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={isSelected ? styles.cardSelected : styles.card}
              onClick={() => handleCardClick(option)}
            >
              <div className={styles.media}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={option.imageUrl}
                  alt={option.name}
                  className={styles.photo}
                />
                {isSelected && (
                  <span className={styles.checkDot} aria-hidden="true">
                    ✓
                  </span>
                )}
              </div>

              <div className={styles.cardBody}>
                <span className={styles.name}>{option.name}</span>
                <span className={styles.price}>
                  {formatKobo(option.priceKobo)}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {activeDetailsOption && (
        <div className={styles.detailsPanel} role="region" aria-live="polite">
          <div className={styles.detailsTop}>
            <div className={styles.detailsTitleRow}>
              <strong className={styles.detailsName}>
                {activeDetailsOption.name}
              </strong>
              <span className={styles.detailsPrice}>
                {formatKobo(activeDetailsOption.priceKobo)}
              </span>
            </div>
            <button
              type="button"
              className={styles.hideBtn}
              onClick={() => setExpandedId(null)}
              aria-label="Hide packaging details"
            >
              Hide
            </button>
          </div>
          <p className={styles.detailsDesc}>{activeDetailsOption.description}</p>
          <button
            type="button"
            className={styles.previewLink}
            onClick={() => setLightboxOption(activeDetailsOption)}
          >
            View larger photo
          </button>
        </div>
      )}

      {lightboxOption && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pkg-preview-heading"
          onClick={() => setLightboxOption(null)}
        >
          <div
            className={styles.modalCard}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalTop}>
              <span className={styles.modalEyebrow}>Packaging preview</span>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setLightboxOption(null)}
                aria-label="Close packaging preview"
              >
                Close
              </button>
            </div>

            <div className={styles.modalMedia}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxOption.imageUrl}
                alt={lightboxOption.name}
                className={styles.modalPhoto}
              />
            </div>

            <div className={styles.modalContent}>
              <div className={styles.detailsTitleRow}>
                <h4 id="pkg-preview-heading" className={styles.modalTitle}>
                  {lightboxOption.name}
                </h4>
                <strong className={styles.modalPrice}>
                  {formatKobo(lightboxOption.priceKobo)}
                </strong>
              </div>
              <p className={styles.modalDesc}>{lightboxOption.description}</p>
              <button
                type="button"
                className={styles.confirmBtn}
                onClick={() => {
                  onSelect(lightboxOption.id);
                  setLightboxOption(null);
                }}
              >
                {lightboxOption.id === selectedId
                  ? "Selected"
                  : `Select ${lightboxOption.name}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
