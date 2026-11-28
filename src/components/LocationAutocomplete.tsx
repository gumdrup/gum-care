"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PlaceSuggestion, ResolvedPlace } from "@/lib/location/places";
import styles from "./location-autocomplete.module.css";

interface LocationAutocompleteProps {
  label?: string;
  placeholder?: string;
  hint?: string;
  value: ResolvedPlace | null;
  onSelect: (place: ResolvedPlace | null) => void;
}

export function LocationAutocomplete({
  label = "Enter your location to see partner stores near you",
  placeholder = "Search your street, estate, or area (e.g. Gwarinpa, Wuse II, Lekki)...",
  hint,
  value,
  onSelect,
}: LocationAutocompleteProps) {
  const inputId = useId();
  const listboxId = useId();
  const [query, setQuery] = useState(value?.formattedAddress ?? "");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (value?.formattedAddress) {
      setQuery(value.formattedAddress);
    }
  }, [value?.formattedAddress]);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || trimmed === value?.formattedAddress) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/places/autocomplete?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal },
        );
        if (!res.ok) {
          setSuggestions([]);
          return;
        }
        const payload = (await res.json()) as {
          suggestions?: PlaceSuggestion[];
        };
        setSuggestions(payload.suggestions ?? []);
        setOpen(true);
      } catch (err) {
        if (err instanceof Error && err.name !== "AbortError") {
          setError("Could not search locations right now.");
        }
      } finally {
        setLoading(false);
      }
    }, 220);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, value?.formattedAddress]);

  async function handleChoose(suggestion: PlaceSuggestion) {
    setOpen(false);
    setResolving(true);
    setError(null);
    setQuery(suggestion.description);
    try {
      const res = await fetch(
        `/api/places/details?placeId=${encodeURIComponent(suggestion.placeId)}`,
      );
      const payload = (await res.json()) as {
        place?: ResolvedPlace;
        error?: string;
      };
      if (!res.ok || !payload.place) {
        setError(payload.error ?? "Could not load coordinates for that place.");
        return;
      }
      setQuery(payload.place.formattedAddress);
      onSelect(payload.place);
    } catch {
      setError("Network error while confirming location.");
    } finally {
      setResolving(false);
    }
  }

  return (
    <div className={styles.wrap} ref={containerRef}>
      <label htmlFor={inputId} className={styles.label}>
        {label}
      </label>

      <div className={styles.inputRow}>
        <input
          id={inputId}
          type="text"
          autoComplete="off"
          role="combobox"
          aria-controls={listboxId}
          aria-expanded={open && suggestions.length > 0}
          aria-autocomplete="list"
          className={styles.input}
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (value && e.target.value !== value.formattedAddress) {
              onSelect(null);
            }
          }}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
        />
        {(loading || resolving) && (
          <span className={styles.statusTag}>
            {resolving ? "Confirming…" : "Searching…"}
          </span>
        )}
      </div>

      {open && suggestions.length > 0 && (
        <ul id={listboxId} className={styles.dropdown} role="listbox">
          {suggestions.map((item) => (
            <li key={item.placeId} role="option" aria-selected={false}>
              <button
                type="button"
                className={styles.optionBtn}
                onClick={() => handleChoose(item)}
              >
                <span className={styles.primaryText}>{item.primaryText}</span>
                {item.secondaryText && (
                  <span className={styles.secondaryText}>
                    {item.secondaryText}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {value && (
        <div className={styles.selectedSummary}>
          <span>
            Selected: <strong>{value.area}</strong> · {value.city}
          </span>
          <button
            type="button"
            className={styles.clearBtn}
            onClick={() => {
              setQuery("");
              setSuggestions([]);
              onSelect(null);
            }}
          >
            Change
          </button>
        </div>
      )}

      {hint && <p className={styles.hint}>{hint}</p>}
      {error && (
        <p className={styles.errorText} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
