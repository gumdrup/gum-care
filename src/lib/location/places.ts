export interface PlaceSuggestion {
  placeId: string;
  primaryText: string;
  secondaryText: string;
  description: string;
  source: "google" | "directory";
}

export interface ResolvedPlace {
  placeId: string;
  formattedAddress: string;
  area: string;
  city: string;
  citySlug: string;
  countryCode: string;
  lat: number;
  lng: number;
}

interface DirectoryPlace extends ResolvedPlace {
  primaryText: string;
  secondaryText: string;
  keywords: string[];
}

/**
 * Built-in Nigerian neighbourhood/city directory with real coordinates so
 * location autocomplete works smoothly out-of-the-box before GOOGLE_MAPS_API_KEY
 * is added (and in local dev/tests). When GOOGLE_MAPS_API_KEY is configured,
 * live Google Places API (New) results are used instead.
 */
const BUILTIN_PLACES: ReadonlyArray<DirectoryPlace> = [
  {
    placeId: "dir:abj-gwarinpa",
    primaryText: "Gwarinpa",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Gwarinpa, Abuja, Nigeria",
    area: "Gwarinpa",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.1092,
    lng: 7.4042,
    keywords: ["gwarimpa", "3rd avenue", "1st avenue", "setraco", "fct"],
  },
  {
    placeId: "dir:abj-wuse-2",
    primaryText: "Wuse II",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Wuse II, Abuja, Nigeria",
    area: "Wuse II",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.0765,
    lng: 7.4793,
    keywords: ["wuse 2", "aminu kano", "adetokunbo ademola", "banex"],
  },
  {
    placeId: "dir:abj-maitama",
    primaryText: "Maitama",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Maitama, Abuja, Nigeria",
    area: "Maitama",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.0882,
    lng: 7.4934,
    keywords: ["transcorp", "ministers hill", "ibrahim babangida"],
  },
  {
    placeId: "dir:abj-garki",
    primaryText: "Garki",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Garki, Abuja, Nigeria",
    area: "Garki",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.0331,
    lng: 7.4898,
    keywords: ["area 1", "area 11", "garki 2", "gimbiya"],
  },
  {
    placeId: "dir:abj-lokogoma",
    primaryText: "Lokogoma",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Lokogoma, Abuja, Nigeria",
    area: "Lokogoma",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 8.9726,
    lng: 7.4567,
    keywords: ["sunnyvale", "e-fab", "pentagon"],
  },
  {
    placeId: "dir:abj-asokoro",
    primaryText: "Asokoro",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Asokoro, Abuja, Nigeria",
    area: "Asokoro",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.0479,
    lng: 7.5155,
    keywords: ["yakubu gowon", "ecowas"],
  },
  {
    placeId: "dir:abj-jabi",
    primaryText: "Jabi",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Jabi, Abuja, Nigeria",
    area: "Jabi",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.0643,
    lng: 7.4237,
    keywords: ["jabi lake", "jabi mall", "utako"],
  },
  {
    placeId: "dir:abj-utako",
    primaryText: "Utako",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Utako, Abuja, Nigeria",
    area: "Utako",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.0686,
    lng: 7.4414,
    keywords: ["obafemi awolowo", "berger"],
  },
  {
    placeId: "dir:abj-life-camp",
    primaryText: "Life Camp",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Life Camp, Abuja, Nigeria",
    area: "Life Camp",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.0764,
    lng: 7.3886,
    keywords: ["lifecamp", "kado", "mbora"],
  },
  {
    placeId: "dir:abj-apo",
    primaryText: "Apo",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Apo, Abuja, Nigeria",
    area: "Apo",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 8.9896,
    lng: 7.4848,
    keywords: ["apo legislative", "apo resettlement", "gudu"],
  },
  {
    placeId: "dir:abj-lugbe",
    primaryText: "Lugbe",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Lugbe, Abuja, Nigeria",
    area: "Lugbe",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 8.9794,
    lng: 7.3728,
    keywords: ["airport road", "trademore"],
  },
  {
    placeId: "dir:abj-kubwa",
    primaryText: "Kubwa",
    secondaryText: "Abuja, FCT, Nigeria",
    formattedAddress: "Kubwa, Abuja, Nigeria",
    area: "Kubwa",
    city: "Abuja",
    citySlug: "abuja",
    countryCode: "NG",
    lat: 9.1538,
    lng: 7.322,
    keywords: ["phase 4", "gado nasko", "arab road"],
  },
  {
    placeId: "dir:lag-lekki-1",
    primaryText: "Lekki Phase 1",
    secondaryText: "Lagos, Nigeria",
    formattedAddress: "Lekki Phase 1, Lagos, Nigeria",
    area: "Lekki Phase 1",
    city: "Lagos",
    citySlug: "lagos",
    countryCode: "NG",
    lat: 6.4478,
    lng: 3.4723,
    keywords: ["admiralty way", "lekki", "marwa"],
  },
  {
    placeId: "dir:lag-vi",
    primaryText: "Victoria Island",
    secondaryText: "Lagos, Nigeria",
    formattedAddress: "Victoria Island, Lagos, Nigeria",
    area: "Victoria Island",
    city: "Lagos",
    citySlug: "lagos",
    countryCode: "NG",
    lat: 6.4281,
    lng: 3.4219,
    keywords: ["vi", "adeola odeku", "akin adesola"],
  },
  {
    placeId: "dir:lag-ikoyi",
    primaryText: "Ikoyi",
    secondaryText: "Lagos, Nigeria",
    formattedAddress: "Ikoyi, Lagos, Nigeria",
    area: "Ikoyi",
    city: "Lagos",
    citySlug: "lagos",
    countryCode: "NG",
    lat: 6.4549,
    lng: 3.4346,
    keywords: ["banana island", "awolowo road", "bourdillon"],
  },
  {
    placeId: "dir:lag-ikeja",
    primaryText: "Ikeja GRA",
    secondaryText: "Lagos, Nigeria",
    formattedAddress: "Ikeja GRA, Lagos, Nigeria",
    area: "Ikeja GRA",
    city: "Lagos",
    citySlug: "lagos",
    countryCode: "NG",
    lat: 6.5833,
    lng: 3.3569,
    keywords: ["ikeja", "allen avenue", "isaac john"],
  },
  {
    placeId: "dir:lag-yaba",
    primaryText: "Yaba",
    secondaryText: "Lagos, Nigeria",
    formattedAddress: "Yaba, Lagos, Nigeria",
    area: "Yaba",
    city: "Lagos",
    citySlug: "lagos",
    countryCode: "NG",
    lat: 6.5095,
    lng: 3.3711,
    keywords: ["sabo", "herbert macaulay", "unilag"],
  },
  {
    placeId: "dir:lag-surulere",
    primaryText: "Surulere",
    secondaryText: "Lagos, Nigeria",
    formattedAddress: "Surulere, Lagos, Nigeria",
    area: "Surulere",
    city: "Lagos",
    citySlug: "lagos",
    countryCode: "NG",
    lat: 6.4969,
    lng: 3.3566,
    keywords: ["adeniran ogunsanya", "bode thomas"],
  },
  {
    placeId: "dir:lag-ajah",
    primaryText: "Ajah",
    secondaryText: "Lagos, Nigeria",
    formattedAddress: "Ajah, Lagos, Nigeria",
    area: "Ajah",
    city: "Lagos",
    citySlug: "lagos",
    countryCode: "NG",
    lat: 6.4698,
    lng: 3.5852,
    keywords: ["sangotedo", "chevron", "vgc"],
  },
  {
    placeId: "dir:ph-gra",
    primaryText: "New GRA",
    secondaryText: "Port Harcourt, Rivers, Nigeria",
    formattedAddress: "New GRA, Port Harcourt, Nigeria",
    area: "New GRA",
    city: "Port Harcourt",
    citySlug: "port-harcourt",
    countryCode: "NG",
    lat: 4.8242,
    lng: 7.0036,
    keywords: ["gra phase 2", "tombia", "peter odili", "ph"],
  },
];

export function slugifyLocationCity(city: string): string {
  return city
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Great-circle Haversine distance in kilometres between two coordinates. */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export interface PlacesServiceDeps {
  apiKey?: string;
  fetchFn?: typeof fetch;
}

export async function autocompletePlaces(
  rawQuery: string,
  deps: PlacesServiceDeps = {},
): Promise<PlaceSuggestion[]> {
  const query = rawQuery.trim();
  if (query.length < 2) return [];

  const apiKey = deps.apiKey ?? process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (apiKey) {
    const fetchFn = deps.fetchFn ?? fetch;
    try {
      const response = await fetchFn(
        "https://places.googleapis.com/v1/places:autocomplete",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
          },
          body: JSON.stringify({
            input: query,
            includedRegionCodes: ["ng", "gh", "ke", "za", "gb", "us", "ca"],
          }),
        },
      );
      if (response.ok) {
        const json = (await response.json()) as {
          suggestions?: Array<{
            placePrediction?: {
              placeId?: string;
              text?: { text?: string };
              structuredFormat?: {
                mainText?: { text?: string };
                secondaryText?: { text?: string };
              };
            };
          }>;
        };
        const mapped: PlaceSuggestion[] = [];
        for (const item of json.suggestions ?? []) {
          const pred = item.placePrediction;
          if (!pred?.placeId) continue;
          const description = pred.text?.text?.trim() ?? "";
          const primaryText =
            pred.structuredFormat?.mainText?.text?.trim() || description;
          const secondaryText =
            pred.structuredFormat?.secondaryText?.text?.trim() || "";
          if (!description) continue;
          mapped.push({
            placeId: pred.placeId,
            primaryText,
            secondaryText,
            description,
            source: "google",
          });
        }
        if (mapped.length > 0) return mapped.slice(0, 6);
      }
    } catch {
      // Fall back gracefully to built-in directory if Google API fails transiently.
    }
  }

  const q = query.toLowerCase();
  const matches = BUILTIN_PLACES.filter(
    (entry) =>
      entry.primaryText.toLowerCase().includes(q) ||
      entry.city.toLowerCase().includes(q) ||
      entry.formattedAddress.toLowerCase().includes(q) ||
      entry.keywords.some((kw) => kw.includes(q)),
  );

  return matches.slice(0, 6).map((entry) => ({
    placeId: entry.placeId,
    primaryText: entry.primaryText,
    secondaryText: entry.secondaryText,
    description: entry.formattedAddress,
    source: "directory" as const,
  }));
}

interface GoogleAddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

export async function resolvePlaceDetails(
  placeId: string,
  deps: PlacesServiceDeps = {},
): Promise<ResolvedPlace | null> {
  const trimmed = placeId.trim();
  if (!trimmed) return null;

  const builtIn = BUILTIN_PLACES.find((entry) => entry.placeId === trimmed);
  if (builtIn) {
    return {
      placeId: builtIn.placeId,
      formattedAddress: builtIn.formattedAddress,
      area: builtIn.area,
      city: builtIn.city,
      citySlug: builtIn.citySlug,
      countryCode: builtIn.countryCode,
      lat: builtIn.lat,
      lng: builtIn.lng,
    };
  }

  const apiKey = deps.apiKey ?? process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return null;

  const fetchFn = deps.fetchFn ?? fetch;
  try {
    const response = await fetchFn(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(trimmed)}`,
      {
        method: "GET",
        headers: {
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask":
            "id,formattedAddress,location,addressComponents,displayName",
        },
      },
    );
    if (!response.ok) return null;

    const data = (await response.json()) as {
      id?: string;
      formattedAddress?: string;
      displayName?: { text?: string };
      location?: { latitude?: number; longitude?: number };
      addressComponents?: GoogleAddressComponent[];
    };

    const lat = data.location?.latitude;
    const lng = data.location?.longitude;
    const formattedAddress = data.formattedAddress?.trim();
    if (
      typeof lat !== "number" ||
      typeof lng !== "number" ||
      !formattedAddress
    ) {
      return null;
    }

    const components = data.addressComponents ?? [];
    const pick = (...types: string[]) =>
      components.find((c) => c.types?.some((t) => types.includes(t)));

    const area =
      pick("sublocality_level_1", "sublocality", "neighborhood")?.longText ||
      data.displayName?.text ||
      formattedAddress.split(",")[0]?.trim() ||
      "";
    const city =
      pick("locality", "administrative_area_level_2", "administrative_area_level_1")
        ?.longText ||
      area ||
      "Abuja";
    const countryCode =
      pick("country")?.shortText?.trim().toUpperCase() || "NG";

    return {
      placeId: data.id || trimmed,
      formattedAddress,
      area,
      city,
      citySlug: slugifyLocationCity(city),
      countryCode,
      lat,
      lng,
    };
  } catch {
    return null;
  }
}
