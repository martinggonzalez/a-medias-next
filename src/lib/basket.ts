import { z } from "zod";

export const basketStoreSchema = z.object({
  name: z.string().min(1).max(120),
  address: z.string().max(200).nullable(),
  kmOneWay: z.number().min(0).max(2000).nullable(),
  minutesOneWay: z.number().int().min(0).max(600).nullable()
});

export const basketSettingsSchema = z.object({
  homeAddress: z.string().max(200).nullable(),
  costPerKm: z.number().min(0).max(5),
  stores: z.array(basketStoreSchema).max(12),
  merchants: z.array(z.object({ name: z.string(), tickets: z.number().int().min(0) })).max(30),
  warnings: z.array(z.string())
});

export const basketCompareSchema = z.object({
  items: z.array(z.object({
    text: z.string(),
    stores: z.array(z.object({
      store: z.string(),
      candidates: z.array(z.object({ product: z.string(), priceCents: z.number().int().min(1), date: z.iso.date(), score: z.number() })).max(5)
    }))
  })).max(60)
});

export type BasketStore = z.infer<typeof basketStoreSchema>;
export type BasketSettings = z.infer<typeof basketSettingsSchema>;
export type BasketCompare = z.infer<typeof basketCompareSchema>;
export type BasketSettingsInput = { homeAddress: string | null; costPerKm: number; stores: BasketStore[] };
export type ListItem = { text: string; quantity: number };

/** Una línea por producto. Cantidad solo si se escribe explícita: «2x leche» o «2 uds leche» («6 huevos» no se toca). */
export function parseShoppingList(raw: string): ListItem[] {
  const items: ListItem[] = [];
  for (const line of raw.split(/\r?\n/)) {
    let text = line.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, "").trim();
    if (!text) continue;
    let quantity = 1;
    const match = text.match(/^(\d{1,2})\s*[x×]\s*(.+)$/i) ?? text.match(/^(\d{1,2})\s+(?:uds?|unidades?)\.?\s+(.+)$/i);
    if (match) {
      quantity = Math.max(1, Number(match[1]));
      text = match[2].trim();
    }
    items.push({ text: text.slice(0, 120), quantity });
  }
  return items.slice(0, 60);
}

export type StoreTotals = {
  store: string;
  basketCents: number;
  covered: number;
  missing: number;
  complete: boolean;
  tripCents: number;
  tripKnown: boolean;
  totalCents: number;
  percentOverBest: number | null;
};

export type BasketSummary = {
  stores: StoreTotals[];
  comparableItems: number;
  unmatchedItems: number[];
  bestStore: string | null;
  bestIsComplete: boolean;
  savingVsWorstPercent: number | null;
  itemBest: (string | null)[];
  split: { totalCents: number; stores: string[]; savingCents: number } | null;
};

export const cellKey = (itemIndex: number, store: string) => `${itemIndex}|${store}`;

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Totales por supermercado. Precio de cada producto = el candidato elegido (por defecto el mejor emparejado) o el
 * precio escrito a mano; se multiplica por la cantidad. Un producto sin precio en ninguna tienda no cuenta para nadie.
 * Solo se comparan por porcentaje las tiendas que tienen precio de todos los productos comparables.
 */
export function summarizeBasket(input: {
  items: ListItem[];
  matches: BasketCompare["items"];
  stores: BasketStore[];
  costPerKm: number;
  choice: Record<string, number>;
  manual: Record<string, number>;
}): BasketSummary {
  const { items, matches, stores, costPerKm, choice, manual } = input;
  const unitPrice = (index: number, store: string): number | null => {
    const key = cellKey(index, store);
    if (manual[key] !== undefined) return manual[key];
    const candidates = matches[index]?.stores.find((entry) => entry.store === store)?.candidates ?? [];
    return candidates[choice[key] ?? 0]?.priceCents ?? null;
  };
  const linePrice = (index: number, store: string): number | null => {
    const unit = unitPrice(index, store);
    return unit === null ? null : unit * (items[index]?.quantity ?? 1);
  };

  const comparable: number[] = [];
  const unmatched: number[] = [];
  items.forEach((_, index) => (stores.some((store) => linePrice(index, store.name) !== null) ? comparable : unmatched).push(index));

  const tripFor = (store: BasketStore) => (store.kmOneWay === null ? 0 : Math.round(2 * store.kmOneWay * costPerKm * 100));

  const totals: StoreTotals[] = stores.map((store) => {
    let basket = 0;
    let covered = 0;
    for (const index of comparable) {
      const price = linePrice(index, store.name);
      if (price !== null) {
        basket += price;
        covered += 1;
      }
    }
    const trip = tripFor(store);
    return {
      store: store.name, basketCents: basket, covered, missing: comparable.length - covered, complete: comparable.length > 0 && covered === comparable.length,
      tripCents: trip, tripKnown: store.kmOneWay !== null, totalCents: basket + trip, percentOverBest: null
    };
  }).filter((entry) => entry.covered > 0);

  totals.sort((a, b) => Number(b.complete) - Number(a.complete) || a.missing - b.missing || a.totalCents - b.totalCents);
  const best = totals[0] ?? null;
  const completes = totals.filter((entry) => entry.complete);
  if (best?.complete) {
    for (const entry of completes) entry.percentOverBest = round1(((entry.totalCents - best.totalCents) / best.totalCents) * 100);
  }
  const worst = completes.length > 1 ? completes[completes.length - 1] : null;
  const savingVsWorstPercent = best?.complete && worst && worst.totalCents > 0 ? round1(((worst.totalCents - best.totalCents) / worst.totalCents) * 100) : null;

  const itemBest = items.map((_, index) => {
    let winner: string | null = null;
    let lowest = Infinity;
    for (const store of stores) {
      const price = linePrice(index, store.name);
      if (price !== null && price < lowest) {
        lowest = price;
        winner = store.name;
      }
    }
    return winner;
  });

  let split: BasketSummary["split"] = null;
  const used = [...new Set(comparable.map((index) => itemBest[index]).filter((name): name is string => name !== null))];
  if (comparable.length > 0 && used.length >= 2 && best?.complete) {
    const goods = comparable.reduce((sum, index) => sum + (linePrice(index, itemBest[index] as string) ?? 0), 0);
    const trips = used.reduce((sum, name) => sum + tripFor(stores.find((store) => store.name === name) as BasketStore), 0);
    if (goods + trips < best.totalCents) split = { totalCents: goods + trips, stores: used, savingCents: best.totalCents - (goods + trips) };
  }

  return { stores: totals, comparableItems: comparable.length, unmatchedItems: unmatched, bestStore: best?.store ?? null, bestIsComplete: best?.complete ?? false, savingVsWorstPercent, itemBest, split };
}
