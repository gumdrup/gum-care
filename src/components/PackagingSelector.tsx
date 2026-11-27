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
  const [previewOption, setPreviewOption] =
    useState<ActivePackagingOptionDto | null>(null);

  useEffect(() => {
    if (!previewOption) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPreviewOption(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewOption]);

  if (options.length === 0) return null;

  return (
    <section className={styles.section} aria-labelledby="packaging-picker-title">
      <div className={styles.header}>
        <h3 id="packaging-picker-title" className={styles.heading}>
          {title}
        </h3>
        <span className={styles.hint}>Charged once per basket</span>
      </div>

      <div className={styles.grid} role="radiogroup" aria-label={title}>
        {options.map((option) => {
          const isSelected = option.id === selectedId;
          return (
            <div
              key={option.id}
              className={isSelected ? styles.cardSelected : styles.card}
            >
              <button
                type="button"
                role="radio"
                aria-checked={isSelected}
                className={styles.selectButton}
                onClick={() => onSelect(option.id)}
              >
                <div className={styles.media}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={option.imageUrl}
                    alt={option.name}
                    className={styles.photo}
                  />
                  {isSelected && (
                    <span className={styles.selectedPill}>Selected</span>
                  )}
                </div>

                <div className={styles.body}>
                  <div className={styles.titleRow}>
                    <span className={styles.name}>{option.name}</span>
                    <span className={styles.price}>
                      {formatKobo(option.priceKobo)}
                    </span>
                  </div>
                  <p className={styles.desc}>{option.description}</p>
                </div>
              </button>

              <div className={styles.cardFooter}>
                <button
                  type="button"
                  className={styles.previewButton}
                  onClick={() => setPreviewOption(option)}
                >
                  Preview packaging
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {previewOption && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pkg-preview-heading"
          onClick={() => setPreviewOption(null)}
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
                onClick={() => setPreviewOption(null)}
                aria-label="Close packaging preview"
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

            <div className={styles.modalContent}>
              <div className={styles.titleRow}>
                <h4 id="pkg-preview-heading" className={styles.modalTitle}>
                  {previewOption.name}
                </h4>
                <strong className={styles.modalPrice}>
                  {formatKobo(previewOption.priceKobo)}
                </strong>
              </div>
              <p className={styles.modalDesc}>{previewOption.description}</p>
              <button
                type="button"
                className={styles.confirmBtn}
                onClick={() => {
                  onSelect(previewOption.id);
                  setPreviewOption(null);
                }}
              >
                {previewOption.id === selectedId
                  ? "Keep this packaging"
                  : `Select ${previewOption.name}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
