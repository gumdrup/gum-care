"use client";

import { useState, useTransition, type FormEvent } from "react";
import type { CareCategoryDto } from "@/lib/stores/categories";
import { saveCareCategoryAction, toggleCareCategoryAction } from "./actions";
import styles from "../stores/stores.module.css";

interface CategoriesManagerProps {
  initialCategories: CareCategoryDto[];
}

export function CategoriesManager({
  initialCategories,
}: CategoriesManagerProps) {
  const [categories, setCategories] =
    useState<CareCategoryDto[]>(initialCategories);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sortOrder, setSortOrder] = useState("1");
  const [active, setActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function openAdd() {
    setEditingId(undefined);
    setName("");
    setDescription("");
    setSortOrder(String(categories.length + 1));
    setActive(true);
    setError(null);
    setSuccess(null);
    setFormOpen(true);
  }

  function openEdit(cat: CareCategoryDto) {
    setEditingId(cat.id);
    setName(cat.name);
    setDescription(cat.description);
    setSortOrder(String(cat.sortOrder));
    setActive(cat.active);
    setError(null);
    setSuccess(null);
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await saveCareCategoryAction({
        id: editingId,
        name: name.trim(),
        description: description.trim(),
        sortOrder: Number(sortOrder) || 1,
        active,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCategories(result.categories);
      setSuccess(
        editingId
          ? `Updated "${result.category.name}".`
          : `Added category "${result.category.name}".`,
      );
      setFormOpen(false);
    });
  }

  function handleToggle(cat: CareCategoryDto) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await toggleCareCategoryAction(cat.id, !cat.active);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCategories(result.categories);
      setSuccess(
        result.category.active
          ? `Enabled "${result.category.name}".`
          : `Disabled "${result.category.name}".`,
      );
    });
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.toolbar}>
        <p className={styles.subtitle}>
          {categories.length} categories ·{" "}
          {categories.filter((c) => c.active).length} active for partner store
          submissions
        </p>
        {!formOpen && (
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={openAdd}
          >
            + Add category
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
              {editingId ? "Edit care category" : "Add care category"}
            </h2>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </button>
          </div>

          <form className={styles.form} onSubmit={handleSubmit}>
            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label htmlFor="cat-name" className={styles.label}>
                  Category name
                </label>
                <input
                  id="cat-name"
                  type="text"
                  required
                  maxLength={60}
                  className={styles.input}
                  placeholder="e.g. Period Care"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="cat-order" className={styles.label}>
                  Display order
                </label>
                <input
                  id="cat-order"
                  type="number"
                  min={0}
                  max={999}
                  className={styles.input}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="cat-desc" className={styles.label}>
                Description
              </label>
              <textarea
                id="cat-desc"
                maxLength={200}
                className={styles.textarea}
                placeholder="What kinds of products belong in this category?"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              <span>Active (stores can submit products into this category)</span>
            </label>

            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={isPending}
              >
                {isPending
                  ? "Saving…"
                  : editingId
                    ? "Save category"
                    : "Create category"}
              </button>
            </div>
          </form>
        </section>
      )}

      <div className={styles.grid}>
        {categories.map((cat) => (
          <article key={cat.id} className={styles.itemCard}>
            <div className={styles.cardTop}>
              <h3 className={styles.cardTitle}>{cat.name}</h3>
              <span className={cat.active ? styles.badgeOk : styles.badgeWarn}>
                {cat.active ? "Active" : "Disabled"}
              </span>
            </div>
            {cat.description && (
              <p className={styles.subtitle}>{cat.description}</p>
            )}
            <span className={styles.hint}>Order: {cat.sortOrder}</span>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => openEdit(cat)}
              >
                Edit
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={isPending}
                onClick={() => handleToggle(cat)}
              >
                {cat.active ? "Disable" : "Enable"}
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
