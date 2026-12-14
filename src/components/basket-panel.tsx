"use client";

import { useEffect, useMemo, useState } from "react";
import * as api from "@/lib/api";
import { cellKey, parseShoppingList, summarizeBasket, type BasketCompare, type BasketSettings, type BasketSettingsInput, type BasketStore, type ListItem } from "@/lib/basket";
import { money } from "@/lib/domain";
import { Icon } from "./icon";

type StoreForm = { name: string; address: string; km: string; minutes: number | null };
type Form = { homeAddress: string; costPerKm: string; stores: StoreForm[] };
type Busy = "load" | "save" | "distances" | "compare" | null;
type Message = { kind: "success" | "error" | "info"; text: string };

const parseNumber = (text: string) => Number(text.trim().replace(",", "."));
const errorText = (error: unknown) => (error instanceof api.ApiError ? error.message : "Ha ocurrido un error inesperado.");
const shortDate = (value: string) => new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(`${value}T12:00:00`));

function toForm(settings: BasketSettings): Form {
  return {
    homeAddress: settings.homeAddress ?? "",
    costPerKm: String(settings.costPerKm).replace(".", ","),
    stores: settings.stores.map((store) => ({ name: store.name, address: store.address ?? "", km: store.kmOneWay === null ? "" : String(store.kmOneWay).replace(".", ","), minutes: store.minutesOneWay }))
  };
}

function toInput(form: Form): { input: BasketSettingsInput } | { error: string } {
  const costPerKm = parseNumber(form.costPerKm);
  if (!Number.isFinite(costPerKm) || costPerKm < 0 || costPerKm > 5) return { error: "El coste por km debe estar entre 0 y 5 €." };
  const stores: BasketStore[] = [];
  for (const store of form.stores) {
    const km = store.km.trim() === "" ? null : parseNumber(store.km);
    if (km !== null && (!Number.isFinite(km) || km < 0 || km > 2000)) return { error: `Los km de ${store.name} no son válidos.` };
    stores.push({ name: store.name, address: store.address.trim() || null, kmOneWay: km === null ? null : Math.round(km * 10) / 10, minutesOneWay: store.minutes });
  }
  return { input: { homeAddress: form.homeAddress.trim() || null, costPerKm, stores } };
}

export function BasketPanel({ token, disabled }: { token: string | null; disabled: boolean }) {
  const [settings, setSettings] = useState<BasketSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [listText, setListText] = useState("");
  const [compared, setCompared] = useState<{ items: ListItem[]; result: BasketCompare } | null>(null);
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [manualText, setManualText] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Busy>(token ? "load" : null);
  const [message, setMessage] = useState<Message | null>(null);

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    api.getBasketSettings(token)
      .then((loaded) => {
        if (cancelled) return;
        setSettings(loaded);
        setForm(toForm(loaded));
        setShowSettings(loaded.stores.length === 0);
      })
      .catch((error: unknown) => { if (!cancelled) setMessage({ kind: "error", text: errorText(error) }); })
      .finally(() => { if (!cancelled) setBusy(null); });
    return () => { cancelled = true; };
  }, [token]);

  const manual = useMemo(() => {
    const cents: Record<string, number> = {};
    for (const [key, text] of Object.entries(manualText)) {
      const value = parseNumber(text);
      if (text.trim() !== "" && Number.isFinite(value) && value > 0 && value < 10000) cents[key] = Math.round(value * 100);
    }
    return cents;
  }, [manualText]);

  const summary = useMemo(() => compared && settings
    ? summarizeBasket({ items: compared.items, matches: compared.result.items, stores: settings.stores, costPerKm: settings.costPerKm, choice, manual })
    : null, [compared, settings, choice, manual]);

  async function run(kind: Exclude<Busy, null>, task: () => Promise<void>) {
    setBusy(kind);
    setMessage(null);
    try {
      await task();
    } catch (error) {
      setMessage({ kind: "error", text: errorText(error) });
    } finally {
      setBusy(null);
    }
  }

  async function persist(): Promise<BasketSettings | undefined> {
    if (!token || !form) return undefined;
    const parsed = toInput(form);
    if ("error" in parsed) {
      setMessage({ kind: "error", text: parsed.error });
      return undefined;
    }
    const saved = await api.saveBasketSettings(parsed.input, token);
    setSettings(saved);
    setForm(toForm(saved));
    return saved;
  }

  function updateStore(index: number, patch: Partial<StoreForm>) {
    setForm((current) => current && { ...current, stores: current.stores.map((store, position) => position === index ? { ...store, ...patch } : store) });
  }

  function addStore(name: string) {
    if (!name) return;
    setForm((current) => current && current.stores.length < 12 && !current.stores.some((store) => store.name === name)
      ? { ...current, stores: [...current.stores, { name, address: "", km: "", minutes: null }] }
      : current);
  }

  const saveSettings = () => void run("save", async () => {
    if (await persist()) setMessage({ kind: "success", text: "Ajustes guardados." });
  });

  const calculateDistances = () => void run("distances", async () => {
    const saved = await persist();
    if (!saved || !token) return;
    const calculated = await api.calculateBasketDistances(token);
    setSettings(calculated);
    setForm(toForm(calculated));
    setMessage(calculated.warnings.length > 0 ? { kind: "info", text: calculated.warnings.join(" · ") } : { kind: "success", text: "Distancias calculadas y guardadas." });
  });

  const compare = () => {
    const items = parseShoppingList(listText);
    if (items.length === 0) {
      setMessage({ kind: "error", text: "Escribe al menos un producto, uno por línea." });
      return;
    }
    void run("compare", async () => {
      const saved = await persist();
      if (!saved || !token) return;
      if (saved.stores.length === 0) {
        setShowSettings(true);
        setMessage({ kind: "error", text: "Añade al menos un supermercado en los ajustes de la cesta." });
        return;
      }
      const result = await api.compareBasket(items.map((item) => item.text), token);
      setCompared({ items, result });
      setChoice({});
      setManualText({});
    });
  };

  if (!token) {
    return <section className="card basket-card"><p className="field-hint">La cesta compara con los precios de vuestros tickets guardados, así que necesita el backend. Inicia sesión en modo API para usarla.</p></section>;
  }

  const available = (settings?.merchants ?? []).filter((merchant) => !form?.stores.some((store) => store.name === merchant.name));
  const working = busy !== null || disabled;

  return <section className="basket" aria-label="Cesta de la compra">
    <div className="card basket-card">
      <h2>Cesta de la compra</h2>
      <p className="field-hint">Pega tu lista y compara cuánto costaría en cada supermercado según lo que ya habéis pagado en vuestros tickets, sumando el desplazamiento en coche.</p>
      {message && <div className={`notice ${message.kind}`} role={message.kind === "error" ? "alert" : "status"}><p>{message.text}</p></div>}
      <label className="basket-list-label">Tu lista, un producto por línea
        <textarea className="basket-list" rows={7} value={listText} onChange={(event) => setListText(event.target.value)} placeholder={"leche entera 1l\n2x yogur natural\nhuevos\ntomates"} disabled={working} />
      </label>
      <p className="field-hint">Para varias unidades escribe «2x leche». Se ignoran las marcas: «leche entera 1l» encaja con la de cualquier supermercado.</p>
      <div className="basket-actions">
        <button type="button" className="button primary" onClick={compare} disabled={working || !form}><Icon name="cart" />{busy === "compare" ? "Comparando…" : "Comparar precios"}</button>
        <button type="button" className="button secondary" aria-expanded={showSettings} onClick={() => setShowSettings((open) => !open)}>Ajustes de la cesta</button>
      </div>
    </div>

    {showSettings && form && <div className="card basket-card" data-testid="basket-settings">
      <h3>Ajustes de la cesta</h3>
      <label>Punto de salida
        <input value={form.homeAddress} onChange={(event) => setForm({ ...form, homeAddress: event.target.value })} placeholder="Calle, plaza o barrio cercano, localidad" maxLength={200} disabled={working} />
      </label>
      <p className="field-hint">No hace falta tu portal: vale una calle o plaza cercana. La dirección se envía a OpenStreetMap solo al pulsar «Calcular distancias». Si prefieres no hacerlo, escribe los km a mano.</p>
      <label>Coste por km (€)
        <input inputMode="decimal" value={form.costPerKm} onChange={(event) => setForm({ ...form, costPerKm: event.target.value })} disabled={working} />
      </label>
      <p className="field-hint">Combustible y desgaste del coche. El desplazamiento se cuenta de ida y vuelta.</p>
      <h4>Supermercados</h4>
      {form.stores.length === 0 && <p className="field-hint">Todavía no has añadido ninguno. Se eligen entre los comercios de vuestros tickets.</p>}
      <div className="basket-stores">{form.stores.map((store, index) => <div className="basket-store" key={store.name}>
        <strong>{store.name}</strong>
        <input aria-label={`Dirección de ${store.name}`} value={store.address} onChange={(event) => updateStore(index, { address: event.target.value })} placeholder="Dirección de la tienda" maxLength={200} disabled={working} />
        <label className="basket-km">Km de ida<input aria-label={`Km de ida a ${store.name}`} inputMode="decimal" value={store.km} onChange={(event) => updateStore(index, { km: event.target.value, minutes: null })} disabled={working} /></label>
        {store.minutes !== null && <small className="basket-minutes">≈ {store.minutes} min</small>}
        <button type="button" className="icon-button" aria-label={`Quitar ${store.name}`} onClick={() => setForm({ ...form, stores: form.stores.filter((_, position) => position !== index) })} disabled={working}><Icon name="close" /></button>
      </div>)}</div>
      {available.length > 0 && <label>Añadir supermercado
        <select value="" onChange={(event) => addStore(event.target.value)} disabled={working || form.stores.length >= 12}>
          <option value="">Elige un comercio de tus tickets…</option>
          {available.map((merchant) => <option key={merchant.name} value={merchant.name}>{merchant.name} · {merchant.tickets} ticket{merchant.tickets === 1 ? "" : "s"}</option>)}
        </select>
      </label>}
      <div className="basket-actions">
        <button type="button" className="button secondary" onClick={saveSettings} disabled={working}>{busy === "save" ? "Guardando…" : "Guardar ajustes"}</button>
        <button type="button" className="button secondary" onClick={calculateDistances} disabled={working || !form.homeAddress.trim() || !form.stores.some((store) => store.address.trim())}>{busy === "distances" ? "Calculando…" : "Calcular distancias"}</button>
      </div>
    </div>}

    {compared && summary && <div className="basket-results">
      {summary.bestStore && (() => {
        const best = summary.stores[0];
        if (!best) return null;
        return <div className="card basket-best" data-testid="basket-best">
          <span className="basket-kicker">{summary.bestIsComplete ? "Compensa más" : "Mejor opción con los datos que hay"}</span>
          <strong>{best.store}</strong>
          <span>{money(best.totalCents, "EUR")} en total · {money(best.basketCents, "EUR")} de cesta{best.tripKnown ? ` + ${money(best.tripCents, "EUR")} de desplazamiento` : " (sin km configurados)"}</span>
          {summary.savingVsWorstPercent !== null && <p>Ahorras un {String(summary.savingVsWorstPercent).replace(".", ",")} % frente a la opción más cara.</p>}
          {!summary.bestIsComplete && <p>Ninguna tienda tiene precio de todos los productos. Completa los que faltan abajo para poder compararlas.</p>}
        </div>;
      })()}
      {summary.stores.length > 0 && <div className="card basket-card"><h3>Por supermercado</h3>
        <div className="basket-table" role="table" aria-label="Total por supermercado">
          <div className="basket-row basket-head" role="row"><span>Tienda</span><span>Cesta</span><span>Ida y vuelta</span><span>Total</span><span>Diferencia</span></div>
          {summary.stores.map((entry) => <div className={`basket-row ${entry.store === summary.bestStore ? "best" : ""}`} role="row" key={entry.store}>
            <strong>{entry.store}</strong>
            <span>{money(entry.basketCents, "EUR")}</span>
            <span>{entry.tripKnown ? money(entry.tripCents, "EUR") : "sin km"}</span>
            <span><b>{money(entry.totalCents, "EUR")}</b></span>
            <span>{entry.complete ? (entry.percentOverBest === 0 ? "la más barata" : `+${String(entry.percentOverBest).replace(".", ",")} %`) : `faltan ${entry.missing}`}</span>
          </div>)}
        </div>
        {summary.split && <p className="basket-split">Repartiendo la compra entre {summary.split.stores.join(" y ")} (cada producto donde sale más barato) saldría por {money(summary.split.totalCents, "EUR")}, {money(summary.split.savingCents, "EUR")} menos que en la mejor tienda sola, contando todos los desplazamientos.</p>}
      </div>}
      <div className="card basket-card"><h3>Producto a producto</h3>
        <p className="field-hint">Los precios son la mediana de lo que pagasteis en los últimos 12 meses. Cambia el producto equivalente si no es el correcto, o escribe un precio a mano donde falte.</p>
        <div className="basket-items">{compared.items.map((item, index) => <div className="basket-item" key={`${item.text}-${index}`}>
          <strong>{item.quantity > 1 ? `${item.quantity} × ` : ""}{item.text}</strong>
          {summary.unmatchedItems.includes(index) && <small className="basket-warn">Sin precio en ninguna tienda: no cuenta en los totales hasta que escribas uno.</small>}
          <div className="basket-cells">{(settings?.stores ?? []).map((store) => {
            const key = cellKey(index, store.name);
            const candidates = compared.result.items[index]?.stores.find((entry) => entry.store === store.name)?.candidates ?? [];
            const picked = candidates[choice[key] ?? 0];
            return <div className={`basket-cell ${summary.itemBest[index] === store.name ? "best" : ""}`} key={key}>
              <span className="basket-cell-store">{store.name}</span>
              {candidates.length > 0 && <select aria-label={`Producto de ${store.name} para ${item.text}`} value={choice[key] ?? 0} onChange={(event) => setChoice({ ...choice, [key]: Number(event.target.value) })}>
                {candidates.map((candidate, position) => <option key={`${candidate.product}-${position}`} value={position}>{money(candidate.priceCents, "EUR")} · {candidate.product}</option>)}
              </select>}
              {picked && <small>último precio {shortDate(picked.date)}</small>}
              {candidates.length === 0 && <input aria-label={`Precio a mano en ${store.name} para ${item.text}`} inputMode="decimal" placeholder="sin dato · € a mano" value={manualText[key] ?? ""} onChange={(event) => setManualText({ ...manualText, [key]: event.target.value })} />}
            </div>;
          })}</div>
        </div>)}</div>
      </div>
    </div>}
  </section>;
}
