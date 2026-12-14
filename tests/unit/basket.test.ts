import { describe, expect, it } from "vitest";
import { cellKey, parseShoppingList, summarizeBasket, type BasketCompare, type BasketStore } from "../../src/lib/basket";

const stores: BasketStore[] = [
  { name: "GADIS", address: null, kmOneWay: 2, minutesOneWay: 5 },
  { name: "FROIZ", address: null, kmOneWay: 10, minutesOneWay: 15 },
  { name: "MERCADONA", address: null, kmOneWay: null, minutesOneWay: null }
];

const candidate = (priceCents: number) => ({ product: "Producto", priceCents, date: "2026-11-20", score: 0.9 });

describe("lista de la compra", () => {
  it("separa por líneas, quita viñetas y entiende cantidades explícitas", () => {
    expect(parseShoppingList("- leche entera 1l\n2x yogur natural\n3 uds pan\n\n6 huevos\n1. tomates")).toEqual([
      { text: "leche entera 1l", quantity: 1 },
      { text: "yogur natural", quantity: 2 },
      { text: "pan", quantity: 3 },
      { text: "6 huevos", quantity: 1 },
      { text: "tomates", quantity: 1 }
    ]);
  });
});

describe("comparación de la cesta", () => {
  const items = [{ text: "leche", quantity: 2 }, { text: "pan", quantity: 1 }, { text: "caviar", quantity: 1 }];
  const matches: BasketCompare["items"] = [
    { text: "leche", stores: [{ store: "FROIZ", candidates: [candidate(70)] }, { store: "GADIS", candidates: [candidate(80)] }, { store: "MERCADONA", candidates: [candidate(60)] }] },
    { text: "pan", stores: [{ store: "FROIZ", candidates: [candidate(100)] }, { store: "GADIS", candidates: [candidate(90)] }, { store: "MERCADONA", candidates: [] }] },
    { text: "caviar", stores: [{ store: "FROIZ", candidates: [] }, { store: "GADIS", candidates: [] }, { store: "MERCADONA", candidates: [] }] }
  ];
  const base = { items, matches, stores, costPerKm: 0.12, choice: {}, manual: {} };

  it("multiplica por la cantidad, suma el desplazamiento de ida y vuelta y deja fuera lo que no tiene precio en ninguna tienda", () => {
    const summary = summarizeBasket(base);
    expect(summary.comparableItems).toBe(2);
    expect(summary.unmatchedItems).toEqual([2]);
    const gadis = summary.stores.find((entry) => entry.store === "GADIS")!;
    expect(gadis).toMatchObject({ basketCents: 80 * 2 + 90, tripCents: Math.round(2 * 2 * 0.12 * 100), complete: true });
    const froiz = summary.stores.find((entry) => entry.store === "FROIZ")!;
    expect(froiz).toMatchObject({ basketCents: 70 * 2 + 100, tripCents: Math.round(2 * 10 * 0.12 * 100) });
  });

  it("ordena por coste total, calcula el porcentaje sobre la mejor y no compara las tiendas incompletas", () => {
    const summary = summarizeBasket(base);
    expect(summary.stores[0].store).toBe("GADIS"); // 250 + 48 = 298 frente a 240 + 240 = 480
    expect(summary.bestStore).toBe("GADIS");
    expect(summary.stores[0].percentOverBest).toBe(0);
    expect(summary.stores[1]).toMatchObject({ store: "FROIZ", percentOverBest: Math.round(((480 - 298) / 298) * 1000) / 10 });
    const mercadona = summary.stores.find((entry) => entry.store === "MERCADONA")!;
    expect(mercadona).toMatchObject({ complete: false, missing: 1, percentOverBest: null, tripKnown: false, tripCents: 0 });
    expect(summary.savingVsWorstPercent).toBe(Math.round(((480 - 298) / 480) * 1000) / 10);
  });

  it("un precio escrito a mano completa una tienda, y elegir otro candidato cambia el precio", () => {
    const manual = { [cellKey(1, "MERCADONA")]: 50 };
    const summary = summarizeBasket({ ...base, manual });
    const mercadona = summary.stores.find((entry) => entry.store === "MERCADONA")!;
    expect(mercadona).toMatchObject({ complete: true, basketCents: 60 * 2 + 50, tripCents: 0 });
    expect(summary.stores[0].store).toBe("MERCADONA"); // 170 sin desplazamiento conocido
    const withChoice = summarizeBasket({ ...base, matches: [{ ...matches[0], stores: matches[0].stores.map((entry) => entry.store === "GADIS" ? { ...entry, candidates: [candidate(80), candidate(30)] } : entry) }, matches[1], matches[2]], choice: { [cellKey(0, "GADIS")]: 1 } });
    expect(withChoice.stores.find((entry) => entry.store === "GADIS")!.basketCents).toBe(30 * 2 + 90);
  });

  it("propone repartir la compra solo si compensa incluso con los desplazamientos", () => {
    const cheapFar = { ...base, stores: [{ name: "GADIS", address: null, kmOneWay: 1, minutesOneWay: 3 }, { name: "FROIZ", address: null, kmOneWay: 1, minutesOneWay: 3 }], matches: [
      { text: "a", stores: [{ store: "GADIS", candidates: [candidate(100)] }, { store: "FROIZ", candidates: [candidate(500)] }] },
      { text: "b", stores: [{ store: "GADIS", candidates: [candidate(900)] }, { store: "FROIZ", candidates: [candidate(100)] }] }
    ], items: [{ text: "a", quantity: 1 }, { text: "b", quantity: 1 }] };
    const summary = summarizeBasket(cheapFar);
    // todo en FROIZ: 500 + 100 + 24 = 624 (la mejor tienda sola) | repartido: 100 + 100 + 24 + 24 = 248
    expect(summary.bestStore).toBe("FROIZ");
    expect(summary.split).toMatchObject({ totalCents: 248, savingCents: 624 - 248 });
    const noSplit = summarizeBasket({ ...cheapFar, stores: cheapFar.stores.map((store) => ({ ...store, kmOneWay: 400 })) });
    expect(noSplit.split).toBeNull();
  });
});
