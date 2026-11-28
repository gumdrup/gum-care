import { describe, expect, it } from "vitest";
import {
  autocompletePlaces,
  haversineDistanceKm,
  resolvePlaceDetails,
  slugifyLocationCity,
} from "./places";

describe("location/places", () => {
  it("computes accurate haversine distances between Nigerian neighbourhoods", () => {
    // Gwarinpa (9.1086, 7.4052) <-> Wuse II (9.0765, 7.4828) ~ 9.2 km
    const gwarinpaToWuse = haversineDistanceKm(9.1086, 7.4052, 9.0765, 7.4828);
    expect(gwarinpaToWuse).toBeGreaterThan(8);
    expect(gwarinpaToWuse).toBeLessThan(11);

    // Gwarinpa <-> Lokogoma (8.9721, 7.4567) ~ 16 km
    const gwarinpaToLokogoma = haversineDistanceKm(
      9.1086,
      7.4052,
      8.9721,
      7.4567,
    );
    expect(gwarinpaToLokogoma).toBeGreaterThan(14);
    expect(gwarinpaToLokogoma).toBeLessThan(18);

    // Same coordinates -> 0 km
    expect(haversineDistanceKm(6.4478, 3.4723, 6.4478, 3.4723)).toBe(0);
  });

  it("slugifies city names cleanly", () => {
    expect(slugifyLocationCity("Port Harcourt")).toBe("port-harcourt");
    expect(slugifyLocationCity("  Abuja FCT  ")).toBe("abuja-fct");
  });

  it("uses built-in Nigerian neighbourhood fallback when GOOGLE_MAPS_API_KEY is unset", async () => {
    const suggestions = await autocompletePlaces("Wuse", { apiKey: "" });
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions[0]?.primaryText.toLowerCase()).toContain("wuse");

    const details = await resolvePlaceDetails(suggestions[0]!.placeId, {
      apiKey: "",
    });
    expect(details).not.toBeNull();
    expect(details?.city).toBe("Abuja");
    expect(details?.citySlug).toBe("abuja");
    expect(details?.lat).toBeGreaterThan(8.5);
    expect(details?.lng).toBeGreaterThan(7);
  });

  it("parses Google Places API (New) autocomplete and details responses", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("places:autocomplete")) {
        return new Response(
          JSON.stringify({
            suggestions: [
              {
                placePrediction: {
                  placeId: "ChIJ_test_gwarinpa",
                  text: { text: "3rd Avenue, Gwarinpa, Abuja, Nigeria" },
                  structuredFormat: {
                    mainText: { text: "3rd Avenue, Gwarinpa" },
                    secondaryText: { text: "Abuja, Nigeria" },
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          id: "ChIJ_test_gwarinpa",
          formattedAddress: "3rd Avenue, Gwarinpa, Abuja, Nigeria",
          location: { latitude: 9.1086, longitude: 7.4052 },
          addressComponents: [
            { longText: "Gwarinpa", shortText: "Gwarinpa", types: ["sublocality"] },
            { longText: "Abuja", shortText: "Abuja", types: ["locality"] },
            { longText: "Nigeria", shortText: "NG", types: ["country"] },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const suggestions = await autocompletePlaces("3rd Avenue Gwarinpa", {
      apiKey: "test-key",
      fetchFn: mockFetch,
    });
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]?.placeId).toBe("ChIJ_test_gwarinpa");

    const resolved = await resolvePlaceDetails("ChIJ_test_gwarinpa", {
      apiKey: "test-key",
      fetchFn: mockFetch,
    });
    expect(resolved).toEqual({
      placeId: "ChIJ_test_gwarinpa",
      formattedAddress: "3rd Avenue, Gwarinpa, Abuja, Nigeria",
      area: "Gwarinpa",
      city: "Abuja",
      citySlug: "abuja",
      countryCode: "NG",
      lat: 9.1086,
      lng: 7.4052,
    });
  });

  it("supports store mode autocomplete and resolves store name and placeId", async () => {
    const storeSuggestions = await autocompletePlaces("H-Medix", {
      apiKey: "",
      mode: "store",
    });
    expect(storeSuggestions.length).toBeGreaterThan(0);

    const storeDetails = await resolvePlaceDetails(
      storeSuggestions[0]!.placeId,
      { apiKey: "" },
    );
    expect(storeDetails?.name).toBe("H-Medix Pharmacy");
    expect(storeDetails?.placeId).toBe(storeSuggestions[0]!.placeId);
  });
});
