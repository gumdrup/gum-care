import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  BrandSuggestionDocument,
  CatalogueProductDocument,
} from "@/lib/db/collections";
import {
  formatProductWithBrand,
  makeBrandSupplyKey,
  parseBrandSupplyKey,
} from "./brands";
import {
  listOpenBrandSuggestionsGrouped,
  resolveBrandSuggestionGroup,
  submitBrandSuggestion,
  type BrandSuggestionStore,
} from "./brand-suggestions";
import {
  listCatalogueForCity,
  saveCatalogueProduct,
  type CatalogueStore,
} from "./service";

describe("Catalogue brand options, per-brand pricing & vendor supply gating", () => {
  it("builds and parses brand supply keys and formatted display names", () => {
    expect(makeBrandSupplyKey("prod1", null)).toBe("prod1");
    expect(makeBrandSupplyKey("prod1", "molped")).toBe("prod1::molped");
    expect(parseBrandSupplyKey("prod1")).toEqual({
      productId: "prod1",
      brandId: null,
    });
    expect(parseBrandSupplyKey("prod1::molped")).toEqual({
      productId: "prod1",
      brandId: "molped",
    });
    expect(formatProductWithBrand("Cotton pads", "Molped")).toBe(
      "Cotton pads — Molped",
    );
    expect(formatProductWithBrand("Heat patches", null)).toBe("Heat patches");
  });

  it("saves per-brand city prices and gates visible brands by active city vendor supply", async () => {
    const docs: CatalogueProductDocument[] = [];
    const suppliedKeysByCity = new Map<string, Set<string>>();

    const store: CatalogueStore = {
      async listAll() {
        return docs;
      },
      async listSuppliedProductIdsForCity(citySlug) {
        return suppliedKeysByCity.get(citySlug) ?? new Set<string>();
      },
      async seedIfEmpty() {},
      async upsert(input) {
        const existingIdx = docs.findIndex((d) => d.slug === input.slug);
        const doc: CatalogueProductDocument = {
          _id: existingIdx >= 0 ? docs[existingIdx]!._id : new ObjectId(),
          slug: input.slug,
          name: input.name,
          description: input.description,
          photoUrl: input.photoUrl,
          active: input.active,
          cityPricesKobo: input.cityPricesKobo,
          brands: input.brands ?? [],
          createdAt: input.now,
          updatedAt: input.now,
        };
        if (existingIdx >= 0) {
          docs[existingIdx] = doc;
        } else {
          docs.push(doc);
        }
        return doc;
      },
    };

    const pads = await saveCatalogueProduct(
      {
        name: "Sanitary pads",
        description: "Day & night protection",
        photoUrl: "",
        active: true,
        cityPricesKobo: {},
        brands: [
          {
            name: "Always Ultra",
            active: true,
            cityPricesKobo: { abuja: 420_000, lagos: 450_000 },
          },
          {
            name: "Molped",
            active: true,
            cityPricesKobo: { abuja: 280_000 },
          },
          {
            name: "Kotex",
            active: false,
            cityPricesKobo: { abuja: 360_000 },
          },
        ],
      },
      { store },
    );

    expect(pads.brands).toHaveLength(3);
    // Parent fallback price uses lowest active brand price per city
    expect(pads.cityPricesKobo.abuja).toBe(280_000);
    expect(pads.cityPricesKobo.lagos).toBe(450_000);

    // No vendor stocks any brand in Abuja yet -> hidden in Abuja
    expect(await listCatalogueForCity("abuja", { store })).toHaveLength(0);

    // Vendor ticks ONLY Molped in Abuja -> only Molped shows up, at Molped's price!
    suppliedKeysByCity.set(
      "abuja",
      new Set([makeBrandSupplyKey(pads.id, "molped")]),
    );
    const abujaItems = await listCatalogueForCity("abuja", { store });
    expect(abujaItems).toHaveLength(1);
    expect(abujaItems[0]!.brands).toEqual([
      { id: "molped", name: "Molped", priceKobo: 280_000 },
    ]);

    // Vendor adds Always Ultra in Abuja too -> both active supplied brands show (Kotex is inactive)
    suppliedKeysByCity.set(
      "abuja",
      new Set([
        makeBrandSupplyKey(pads.id, "molped"),
        makeBrandSupplyKey(pads.id, "always-ultra"),
        makeBrandSupplyKey(pads.id, "kotex"),
      ]),
    );
    const abujaBoth = await listCatalogueForCity("abuja", { store });
    expect(abujaBoth[0]!.brands).toEqual([
      { id: "always-ultra", name: "Always Ultra", priceKobo: 420_000 },
      { id: "molped", name: "Molped", priceKobo: 280_000 },
    ]);
  });

  it("collects, groups, and resolves user brand suggestions", async () => {
    const records: BrandSuggestionDocument[] = [];
    const store: BrandSuggestionStore = {
      async insert(doc) {
        records.push(doc);
      },
      async listOpen() {
        return records.filter((r) => r.status === "open");
      },
      async resolveGroup(params) {
        let count = 0;
        for (const r of records) {
          if (
            r.status === "open" &&
            r.productId === params.productId &&
            r.suggestedBrandNormalized === params.suggestedBrandNormalized &&
            (!params.citySlug || r.citySlug === params.citySlug)
          ) {
            r.status = params.status;
            r.resolvedAt = params.now;
            count += 1;
          }
        }
        return count;
      },
    };

    await submitBrandSuggestion(
      {
        productId: "p-pads",
        productName: "Sanitary pads",
        cityName: "Abuja",
        suggestedBrand: "Ladycare",
      },
      "u1",
      { store },
    );
    await submitBrandSuggestion(
      {
        productId: "p-pads",
        productName: "Sanitary pads",
        cityName: "Abuja",
        suggestedBrand: "ladycare",
      },
      null,
      { store },
    );

    const grouped = await listOpenBrandSuggestionsGrouped({ store });
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.requestCount).toBe(2);
    expect(grouped[0]!.suggestedBrandNormalized).toBe("ladycare");

    await resolveBrandSuggestionGroup(
      {
        productId: "p-pads",
        suggestedBrandNormalized: "ladycare",
        citySlug: "abuja",
        status: "added",
      },
      { store },
    );
    expect(await listOpenBrandSuggestionsGrouped({ store })).toHaveLength(0);
  });
});
