import { describe, expect, it } from "vitest";
import {
  duplicateFields,
  missingRequiredFields,
  parseInStock,
  parsePriceKobo,
  parseRows,
  planImport,
  suggestMapping,
  type ExistingProduct,
} from "./plan";

const categories = [
  { id: "c-skin", slug: "skincare", name: "Skincare" },
  { id: "c-hair", slug: "hair-care", name: "Hair care" },
  { id: "c-body", slug: "body-care", name: "Body care" },
];

describe("suggestMapping (header row only)", () => {
  it("matches common header names and ignores the rest", () => {
    const mapping = suggestMapping(["Item", "Brand", "Selling Price (₦)", "Qty", "Image URL", "Category", "Supplier"]);
    expect(mapping).toEqual({
      Item: "name",
      Brand: "brand",
      "Selling Price (₦)": "price",
      Qty: "inStock",
      "Image URL": "imageUrl",
      Category: "category",
      Supplier: "ignore",
    });
    expect(suggestMapping(["Product", "Amount"])).toEqual({ Product: "name", Amount: "price" });
    expect(suggestMapping(["Name", "Price"])).toEqual({ Name: "name", Price: "price" });
  });

  it("uses the store's saved mapping first, and each field once", () => {
    const mapping = suggestMapping(["Desc", "Retail", "Price"], { desc: "name", retail: "price" });
    expect(mapping).toEqual({ Desc: "name", Retail: "price", Price: "ignore" });
  });

  it("reports missing name/price and fields mapped twice", () => {
    expect(missingRequiredFields({ A: "name" })).toEqual(["price"]);
    expect(missingRequiredFields({ A: "brand" })).toEqual(["name", "price"]);
    expect(duplicateFields({ A: "price", B: "price", C: "name" })).toEqual(["price"]);
  });
});

describe("values", () => {
  it.each([
    ["12500", 1_250_000],
    ["₦12,500", 1_250_000],
    ["NGN 12,500.5", 1_250_050],
    ["N 3,000", 300_000],
    ["12 500.25", 1_250_025],
  ])("price %s", (raw, kobo) => expect(parsePriceKobo(raw)).toBe(kobo));

  it.each(["", "free", "-5", "12.345", "1e5"])("not a price: %s", (raw) => expect(parsePriceKobo(raw)).toBeNull());

  it("reads stock words and quantities", () => {
    expect(parseInStock("Yes")).toBe(true);
    expect(parseInStock("out of stock")).toBe(false);
    expect(parseInStock("0")).toBe(false);
    expect(parseInStock("14")).toBe(true);
    expect(parseInStock("")).toBe(true);
    expect(parseInStock("maybe")).toBeNull();
  });
});

describe("parseRows", () => {
  const headers = ["Name", "Brand", "Category", "Price", "In stock", "Image", "SKU"];
  const mapping = suggestMapping(headers);

  it("copies mapped columns, reports bad rows, and doesn't block the rest", () => {
    const result = parseRows({
      headers,
      mapping,
      categories,
      rows: [
        ["Retinol Serum", "The Ordinary", "Skincare", "₦9,500", "yes", "https://cdn.example.com/r.jpg", "TO-RET"],
        ["Shea Butter", "", "body care", "4000", "0", "http://localhost/x.png", ""],
        ["", "", "", "", "", "", ""],
        ["No Price Lotion", "", "Body care", "", "yes", "", ""],
        ["Mystery", "", "Perfume", "5000", "yes", "", ""],
        ["Retinol Serum", "The Ordinary", "Skincare", "9500", "yes", "", "TO-RET"],
      ],
    });
    expect(result.rows.map((r) => r.name)).toEqual(["Retinol Serum", "Shea Butter"]);
    expect(result.rows[0]).toMatchObject({
      row: 2, categoryId: "c-skin", priceKobo: 950_000, inStock: true, sku: "TO-RET", imageUrl: "https://cdn.example.com/r.jpg",
    });
    expect(result.rows[1]).toMatchObject({ categoryId: "c-body", inStock: false, imageUrl: null });
    expect(result.imageProblems).toEqual([{ row: 3, name: "Shea Butter", reason: expect.stringMatching(/private/) }]);
    expect(result.errors.map((e) => e.row)).toEqual([5, 7]);
    expect(result.unmatchedCategories).toEqual(["Perfume"]);
  });

  it("uses the store's category choice or default for unmatched values", () => {
    const rows = [["Oud Mist", "", "Perfume", "5000", "", "", ""]];
    expect(parseRows({ headers, mapping, categories, rows, categoryChoices: { perfume: "c-body" } }).rows[0]?.categoryId).toBe("c-body");
    expect(parseRows({ headers, mapping, categories, rows, defaultCategoryId: "c-skin" }).rows[0]?.categoryId).toBe("c-skin");
  });
});

describe("planImport (update, don't duplicate)", () => {
  const product = (over: Partial<ExistingProduct>): ExistingProduct => ({
    id: "p1", name: "Retinol Serum", brandName: "The Ordinary", categoryId: "c-skin", priceKobo: 950_000, inStock: true,
    sku: null, description: "", active: true, hasPhoto: true, photoSourceHash: null, ...over,
  });
  const parse = (rows: string[][]) =>
    parseRows({ headers: ["Name", "Brand", "Category", "Price", "SKU"], mapping: { Name: "name", Brand: "brand", Category: "category", Price: "price", SKU: "sku" }, categories, rows }).rows;

  it("re-uploading the same file creates nothing new", () => {
    const rows = parse([["Retinol Serum", "The Ordinary", "Skincare", "9500", ""]]);
    const plan = planImport(rows, [product({})]);
    expect(plan.counts).toMatchObject({ new: 0, unchanged: 1, priceChanges: 0, notInFile: 0 });
    expect(plan.changes[0]).toMatchObject({ kind: "update", productId: "p1" });
  });

  it("matches by name + brand ignoring case and punctuation, by SKU first, and counts changes", () => {
    const rows = parse([
      ["retinol serum!", "the ordinary", "Skincare", "10000", ""],
      ["Renamed Shampoo", "Brand X", "Hair care", "3000", "SKU-9"],
      ["Brand New Toner", "", "Skincare", "7000", ""],
    ]);
    const plan = planImport(rows, [
      product({}),
      product({ id: "p2", name: "Shampoo", brandName: "Brand X", categoryId: "c-hair", priceKobo: 300_000, sku: "SKU-9" }),
      product({ id: "p3", name: "Old Lotion", brandName: null }),
      product({ id: "p4", name: "Hidden Cream", brandName: null, active: false }),
    ]);
    expect(plan.counts).toEqual({ new: 1, priceChanges: 1, otherChanges: 1, unchanged: 0, restored: 0, notInFile: 1 });
    expect(plan.notInFile).toEqual([{ id: "p3", name: "Old Lotion" }]);
  });

  it("brings back a hidden product instead of duplicating it", () => {
    const plan = planImport(parse([["Retinol Serum", "The Ordinary", "Skincare", "9500", ""]]), [product({ active: false })]);
    expect(plan.counts).toMatchObject({ new: 0, restored: 1 });
  });
});
