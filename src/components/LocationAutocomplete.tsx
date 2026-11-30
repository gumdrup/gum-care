"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PlaceSuggestion, ResolvedPlace } from "@/lib/location/places";
import styles from "./location-autocomplete.module.css";

interface LocationAutocompleteProps {
  label?: string;
  placeholder?: string;
  hint?: string;
  mode?: "location" | "store";
  biasLat?: number | null;
  biasLng?: number | null;
  value: ResolvedPlace | null;
  onSelect: (place: ResolvedPlace | null) => void;
}

export function LocationAutocomplete({
  label = "Enter your location to see partner stores around you",
  placeholder = "Search your street, estate, or area (e.g. Gwarinpa, Wuse II, Lekki)...",
  hint,
  mode = "location",
  biasLat = null,
  biasLng = null,
  value,
  onSelect,
}: LocationAutocompleteProps) {
  const inputId = useId();
  const listboxId = useId();
  const displayValue =
    mode === "store" && value?.name
      ? `${value.name} — ${value.area}`
      : (value?.formattedAddress ?? "");
  const [query, setQuery] = useState(displayValue);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hadValueRef = useRef(Boolean(value));

  useEffect(() => {
    if (value) {
      setQuery(
        mode === "store" && value.name
          ? `${value.name} — ${value.area}`
          : value.formattedAddress,
      );
      hadValueRef.current = true;
    } else if (hadValueRef.current) {
      setQuery("");
      setSuggestions([]);
      hadValueRef.current = false;
    }
  }, [mode, value]);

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
    if (trimmed.length < 2 || (value && trimmed === displayValue)) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: trimmed });
        if (mode === "store") params.set("mode", "store");
        if (typeof biasLat === "number" && Number.isFinite(biasLat)) {
          params.set("lat", String(biasLat));
        }
        if (typeof biasLng === "number" && Number.isFinite(biasLng)) {
          params.set("lng", String(biasLng));
        }
        const res = await fetch(
          `/api/places/autocomplete?${params.toString()}`,
          {
            signal: controller.signal,
          },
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
  }, [biasLat, biasLng, displayValue, mode, query, value]);

  async function handleChoose(suggestion: PlaceSuggestion) {
    setOpen(false);
    setResolving(true);
    setError(null);
    setQuery(suggestion.primaryText || suggestion.description);
    try {
      const res = await fetch(
        `/api/places/details?placeId=${encodeURIComponent(suggestion.placeId)}`,
      );
      const payload = (await res.json()) as {
        place?: ResolvedPlace;
        error?: string;
      };
      if (!res.ok || !payload.place) {
        setError(payload.error ?? "Could not load details for that place.");
        return;
      }
      const enriched: ResolvedPlace = {
        ...payload.place,
        name: payload.place.name || suggestion.primaryText,
      };
      setQuery(
        mode === "store" && enriched.name
          ? `${enriched.name} — ${enriched.area}`
          : enriched.formattedAddress,
      );
      onSelect(enriched);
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
            if (value && e.target.value !== displayValue) {
              hadValueRef.current = false;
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
            Selected:{" "}
            <strong>
              {mode === "store" && value.name ? value.name : value.area}
            </strong>{" "}
            ·{" "}
            {mode === "store" && value.name
              ? `${value.area}, ${value.city}`
              : value.city}
          </span>
          <button
            type="button"
            className={styles.clearBtn}
            onClick={() => {
              setQuery("");
              setSuggestions([]);
              hadValueRef.current = false;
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
