"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmDialog";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import { RequestStoreBox } from "@/components/RequestStoreBox";
import type { ResolvedPlace } from "@/lib/location/places";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import { saveCityAddressAction } from "../actions";
import styles from "../my-list.module.css";

interface LocationSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
  initialNearbyStores: NearbyPartnerStoreDto[];
  discoveryRadiusKm: number;
}

export function LocationSectionClient({
  initialProfile,
  initialNearbyStores,
  discoveryRadiusKm,
}: LocationSectionClientProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [selectedLocation, setSelectedLocation] =
    useState<ResolvedPlace | null>(() =>
      initialProfile.location
        ? {
            placeId: "saved",
            formattedAddress: initialProfile.location.formattedAddress,
            area: initialProfile.location.area,
            city: initialProfile.location.city,
            citySlug: initialProfile.location.citySlug,
            countryCode: initialProfile.location.countryCode,
            lat: initialProfile.location.lat,
            lng: initialProfile.location.lng,
          }
        : null,
    );
  const [nearbyStores, setNearbyStores] =
    useState<NearbyPartnerStoreDto[]>(initialNearbyStores);
  const [activeRadiusKm, setActiveRadiusKm] = useState(discoveryRadiusKm);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [landmark, setLandmark] = useState(
    initialProfile.address?.landmark ?? "",
  );
  const [deliveryNote, setDeliveryNote] = useState(
    initialProfile.address?.deliveryNote ?? "",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setProfile(initialProfile);
    setNearbyStores(initialNearbyStores);
  }, [initialProfile, initialNearbyStores]);

  async function handleLocationSelect(place: ResolvedPlace | null) {
    setSelectedLocation(place);
    setErrorMessage(null);
    setSuccessMessage(null);
    if (!place) {
      setNearbyStores([]);
      return;
    }

    setLoadingNearby(true);
    try {
      const res = await fetch(
        `/api/stores/nearby?lat=${encodeURIComponent(String(place.lat))}&lng=${encodeURIComponent(String(place.lng))}`,
      );
      if (!res.ok) {
        setNearbyStores([]);
        return;
      }
      const data = (await res.json()) as {
        radiusKm?: number;
        stores?: NearbyPartnerStoreDto[];
      };
      setActiveRadiusKm(data.radiusKm ?? discoveryRadiusKm);
      setNearbyStores(data.stores ?? []);
    } catch {
      setNearbyStores([]);
    } finally {
      setLoadingNearby(false);
    }
  }

  async function handleSaveCityAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    if (!selectedLocation) {
      setErrorMessage(
        "Select your location from the suggestions before saving.",
      );
      return;
    }

    const locationChanged =
      Boolean(profile.city) &&
      (selectedLocation.formattedAddress !== profile.location?.formattedAddress ||
        selectedLocation.city !== profile.city);
    if (locationChanged) {
      const ok = await confirm({
        title: "Update your delivery location?",
        description: `Save ${selectedLocation.formattedAddress} as your delivery location? Nearby partner stores and delivery estimates will update to match.`,
        confirmLabel: "Update location",
        tone: "primary",
      });
      if (!ok) return;
    }

    startTransition(async () => {
      const res = await saveCityAddressAction({
        city: selectedLocation.city,
        street: selectedLocation.formattedAddress,
        area: selectedLocation.area,
        landmark: landmark.trim() || undefined,
        deliveryNote: deliveryNote.trim() || undefined,
        location: {
          formattedAddress: selectedLocation.formattedAddress,
          area: selectedLocation.area,
          city: selectedLocation.city,
          citySlug: selectedLocation.citySlug,
          countryCode: selectedLocation.countryCode,
          lat: selectedLocation.lat,
          lng: selectedLocation.lng,
        },
      });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setSuccessMessage(
        "Saved your location privately. Your address and area are never shown on your public gifting page.",
      );
      router.refresh();
    });
  }

  return (
    <div className={styles.stack}>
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

      <section className={styles.card} aria-labelledby="address-step">
        <h2 id="address-step" className={styles.cardTitle}>
          Enter your location to see partner beauty stores around you
        </h2>
        <p className={styles.hint}>
          Your exact address and area stay strictly private and are only shared
          with a store concierge if Personal Shopper &amp; Delivery is booked.
        </p>

        <form onSubmit={handleSaveCityAddress} className={styles.form}>
          <LocationAutocomplete
            label="Your street, estate, or neighbourhood"
            value={selectedLocation}
            onSelect={handleLocationSelect}
            hint={`Showing active partner beauty stores within ${activeRadiusKm} km.`}
          />

          <div className={styles.grid}>
            <div className={styles.field}>
              <label htmlFor="addr-landmark" className={styles.label}>
                Nearest landmark (optional, private)
              </label>
              <input
                id="addr-landmark"
                type="text"
                className={styles.input}
                placeholder="Near..."
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="addr-note" className={styles.label}>
                Delivery note (optional, private)
              </label>
              <input
                id="addr-note"
                type="text"
                className={styles.input}
                placeholder="Call on arrival"
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
              />
            </div>
          </div>

          <button
            type="submit"
            className={styles.primaryButton}
            disabled={isPending || !selectedLocation}
          >
            Save private location
          </button>
        </form>
      </section>

      <section className={styles.card} aria-labelledby="nearby-stores-heading">
        <div className={styles.nearbyHeadingRow}>
          <h2 id="nearby-stores-heading" className={styles.cardTitle}>
            Partner beauty stores around{" "}
            {selectedLocation?.area ?? profile.zone ?? "you"}
          </h2>
        </div>

        {loadingNearby ? (
          <div
            className={styles.nearbyLoadingBox}
            role="status"
            aria-live="polite"
          >
            <span className={styles.nearbySpinner} aria-hidden="true" />
            <span>
              Finding partner beauty stores around{" "}
              {selectedLocation?.area ?? profile.zone ?? "you"}…
            </span>
          </div>
        ) : nearbyStores.length > 0 ? (
          <div className={styles.nearbyList}>
            {nearbyStores.map((store) => (
              <div key={store.id} className={styles.nearbyStoreCard}>
                <div className={styles.nearbyStoreInfo}>
                  <span className={styles.nearbyStoreName}>
                    {store.displayName}
                  </span>
                  <span className={styles.nearbyStoreMeta}>
                    {store.hideDistance
                      ? store.acceptsWalkIns === false
                        ? store.nationwide
                          ? "Delivery only · Delivers nationwide"
                          : "Delivery only"
                        : store.nationwide
                          ? "Delivers nationwide"
                          : store.cityState || store.city
                      : store.acceptsWalkIns === false
                        ? store.nationwide
                          ? `Delivery only · ${store.city} · Delivers nationwide`
                          : `Delivery only · ${store.city}`
                        : store.nationwide
                          ? `${store.area}, ${store.city} · Delivers nationwide`
                          : `${store.area}, ${store.city}`}
                  </span>
                </div>
                <span className={styles.distanceTag}>
                  {store.hideDistance
                    ? store.cityState || store.city
                    : `${store.distanceKm.toFixed(1)} km`}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.hint}>
            {selectedLocation
              ? `No active partner beauty stores within ${activeRadiusKm} km of ${selectedLocation.area} yet.`
              : "Enter your location above to see partner beauty stores around you."}
          </p>
        )}

        <RequestStoreBox
          defaultArea={selectedLocation?.area ?? profile.address?.area ?? ""}
          defaultCity={selectedLocation?.city ?? profile.city ?? ""}
          lat={selectedLocation?.lat ?? profile.location?.lat ?? null}
          lng={selectedLocation?.lng ?? profile.location?.lng ?? null}
          hasNearbyStores={nearbyStores.length > 0}
        />
      </section>
    </div>
  );
}
