import { describe, expect, it } from "vitest";
import { createDemoExpense, setDemoSettlements } from "../../src/lib/demo";
import { defaultParticipants, type CoupleMemberId } from "../../src/lib/domain";
import { monthOptions, pendingCountByMonth } from "../../src/lib/ledger";

function ticket(date: string, paidById: CoupleMemberId = "adela", amountCents = 2000) {
  return createDemoExpense({
    merchant: "Compra", date, currency: "EUR", participants: defaultParticipants(), splitMode: "equal",
    items: [{ id: "linea", name: "Producto", amountCents, selected: true, ownerId: null }],
    registeredById: paidById, paidById
  });
}

describe("tickets pendientes por mes", () => {
  it("cuenta solo los pendientes con deuda y los agrupa por mes", () => {
    const tickets = [ticket("2026-12-01"), ticket("2026-11-20"), ticket("2026-11-05", "martin"), ticket("2026-10-10")];
    const [settled] = setDemoSettlements([tickets[3]], [tickets[3].id]);
    expect(pendingCountByMonth([...tickets.slice(0, 3), settled], "EUR")).toEqual({ "2026-12": 1, "2026-11": 2 });
  });

  it("ignora otras monedas y tickets sin importe que compensar", () => {
    const personal = createDemoExpense({
      merchant: "Solo mío", date: "2026-11-02", currency: "EUR", participants: defaultParticipants(), splitMode: "equal",
      items: [{ id: "x", name: "Algo", amountCents: 500, selected: true, ownerId: "adela" }], registeredById: "adela", paidById: "adela"
    });
    expect(pendingCountByMonth([personal], "EUR")).toEqual({});
    expect(pendingCountByMonth([ticket("2026-11-20")], "USD")).toEqual({});
  });

  it("ofrece del mes más reciente al más antiguo, con el actual y el seleccionado aunque no tengan tickets", () => {
    const list = monthOptions([ticket("2026-09-03"), ticket("2026-11-20"), ticket("2026-11-21")], "EUR", "2026-05", "2026-12");
    expect(list).toEqual(["2026-12", "2026-11", "2026-09", "2026-05"]);
  });
});
