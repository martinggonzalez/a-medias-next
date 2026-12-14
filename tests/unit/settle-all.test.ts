import { describe, expect, it } from "vitest";
import { createDemoExpense, setDemoSettlements } from "../../src/lib/demo";
import { defaultParticipants, type CoupleMemberId } from "../../src/lib/domain";
import { canSettleAll, isOtherPersonsItem, netSettlement, pendingDebtTickets, summarizeLedger } from "../../src/lib/ledger";

function ticket(paidById: CoupleMemberId, amountCents: number, extra: { ownerId?: CoupleMemberId | null } = {}) {
  return createDemoExpense({
    merchant: "Compra", date: "2026-11-20", currency: "EUR", participants: defaultParticipants(), splitMode: "equal",
    items: [{ id: "linea", name: "Producto", amountCents, selected: true, ownerId: extra.ownerId ?? null }],
    registeredById: paidById, paidById
  });
}

describe("liquidar todo el saldo", () => {
  it("solo incluye tickets con deuda, sin liquidar y de la moneda elegida", () => {
    const pendingA = ticket("adela", 2000);
    const pendingB = ticket("martin", 1000);
    const settled = setDemoSettlements([ticket("adela", 4000)], [])[0];
    const [done] = setDemoSettlements([settled], [settled.id]);
    const noDebt = ticket("adela", 2000, { ownerId: "adela" });
    const list = pendingDebtTickets([pendingA, pendingB, done, noDebt], "EUR");
    expect(list.map((item) => item.id).sort()).toEqual([pendingA.id, pendingB.id].sort());
    expect(pendingDebtTickets([pendingA], "USD")).toEqual([]);
  });

  it("calcula el saldo neto que queda al compensar varios tickets", () => {
    const tickets = [ticket("adela", 2000), ticket("adela", 3000), ticket("martin", 1000)];
    const net = netSettlement(tickets, "EUR");
    expect(net).toMatchObject({ count: 3, netCents: 1000 + 1500 - 500, debtor: "martin", creditor: "adela" });
    const cancelled = netSettlement([ticket("adela", 2000), ticket("martin", 2000)], "EUR");
    expect(cancelled).toMatchObject({ netCents: 0, debtor: null, creditor: null });
  });

  it("deja a cero el saldo pendiente tras liquidarlos todos", () => {
    const tickets = [ticket("adela", 2000), ticket("martin", 800), ticket("adela", 1200)];
    const after = setDemoSettlements(tickets, tickets.map((item) => item.id));
    expect(after.every((item) => Boolean(item.settledAt))).toBe(true);
    const ledger = summarizeLedger(after, "EUR");
    expect(ledger.pendingCount).toBe(0);
    expect(ledger.people.every((person) => person.pendingBalanceCents === 0)).toBe(true);
    // el gasto real no cambia
    expect(after.map((item) => item.totalCents)).toEqual(tickets.map((item) => item.totalCents));
  });

  it("no cambia la fecha de un ticket que ya estaba liquidado", () => {
    const [first] = setDemoSettlements([ticket("adela", 2000)], []);
    const [once] = setDemoSettlements([first], [first.id]);
    const [twice] = setDemoSettlements([once], [once.id]);
    expect(twice.settledAt).toBe(once.settledAt);
  });
});

describe("productos de la otra persona", () => {
  it("tacha lo cargado a la otra persona y deja lo compartido y lo propio", () => {
    expect(isOtherPersonsItem({ ownerId: "adela" }, "martin")).toBe(true);
    expect(isOtherPersonsItem({ ownerId: "martin" }, "martin")).toBe(false);
    expect(isOtherPersonsItem({ ownerId: null }, "martin")).toBe(false);
    expect(isOtherPersonsItem({ ownerId: "desconocido" }, "martin")).toBe(false);
    expect(isOtherPersonsItem({ ownerId: "adela" }, null)).toBe(false);
  });
});

describe("quién puede liquidar todo", () => {
  const tickets = [ticket("adela", 2000), ticket("adela", 3000), ticket("martin", 1000)]; // Martín debe 20,00 € en total

  it("solo quien debe en el saldo total ve la opción", () => {
    expect(canSettleAll(tickets, "EUR", "martin")).toBe(true);
    expect(canSettleAll(tickets, "EUR", "adela")).toBe(false);
  });

  it("si las deudas se compensan, pueden los dos", () => {
    const even = [ticket("adela", 2000), ticket("martin", 2000)];
    expect(canSettleAll(even, "EUR", "adela")).toBe(true);
    expect(canSettleAll(even, "EUR", "martin")).toBe(true);
  });

  it("sin pendientes no hay nada que liquidar, y sin identidad conocida se permite", () => {
    expect(canSettleAll([], "EUR", "martin")).toBe(false);
    expect(canSettleAll(tickets, "EUR", null)).toBe(true);
  });
});
