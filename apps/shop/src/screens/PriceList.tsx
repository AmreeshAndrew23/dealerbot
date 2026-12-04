// One dealer's price list: search, categories, MRP / the shop's rate / margin, out-of-stock tags,
// and a cart. "Send order" puts the cart into the chat; the assistant answers with the order
// summary and the order is placed only when the shop replies YES there (same rules as typing it).
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Catalogue, type CatalogueItem, type Dealer } from "../api";
import { useCart } from "../cart";
import { Icon, go, rupees, unit, unitTitle, useWide } from "../ui";
import { t, chosenLang } from "@fmcg/i18n";

const paise = (v: string) => Math.round(Number(v) * 100);
/** The shop's margin on MRP, e.g. 14 (%); null when it would mislead (no MRP, rate above MRP). */
function margin(i: CatalogueItem): number | null {
  const mrp = Number(i.mrp);
  const rate = Number(i.rate);
  if (!(mrp > 0) || !(rate > 0) || rate >= mrp) return null;
  return Math.round(((mrp - rate) / mrp) * 100);
}

export function PriceList({ dealer, openCart }: { dealer: Dealer; openCart: boolean }) {
  const wide = useWide();
  const cat = useQuery({
    queryKey: ["catalogue", dealer.id],
    queryFn: () => api<Catalogue>(`/dealers/${dealer.id}/catalogue`),
    refetchInterval: 60_000,
  });
  const cart = useCart();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [sheet, setSheet] = useState(openCart);

  const items = cat.data?.items ?? [];
  const categories = useMemo(() => [...new Set(items.map((i) => i.category))], [items]);
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => (!category || i.category === category) && words.every((w) => `${i.name} ${i.category}`.toLowerCase().includes(w)));
  }, [items, search, category]);

  const bySku = new Map(items.map((i) => [i.sku, i]));
  const lines = cart.items(dealer.id);
  const priced = lines.map((l) => {
    const item = bySku.get(l.sku);
    const pack = item?.packs.find((p) => p.unit === l.unit);
    return {
      ...l,
      item,
      pack,
      amount: pack && item?.in_stock ? paise(pack.price) * l.qty : 0,
    };
  });
  const total = priced.reduce((tv, l) => tv + l.amount, 0);
  const count = priced.filter((l) => l.pack && l.item?.in_stock).length;

  const toolbar = (
    <>
      <div className="search">
        <Icon name="search" size={18} />
        <label htmlFor="q" className="sr-only">
          {t("Search products")}</label>
        <input id="q" className="input" type="search" placeholder={t("Search {length} products", { length: items.length })} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {categories.length > 1 && (
        <div className="cats" role="group" aria-label={t("Categories")}>
          <button className={`chip small${category === null ? " on" : ""}`} onClick={() => setCategory(null)}>
            {t("All")}</button>
          {categories.map((c) => (
            <button key={c} className={`chip small${category === c ? " on" : ""}`} onClick={() => setCategory(category === c ? null : c)}>
              {c}
            </button>
          ))}
        </div>
      )}
    </>
  );
  const setQty = (sku: string, u: string, v: number) => cart.set(dealer.id, sku, u, v);

  if (cat.isPending)
    return (
      <div className="scroll">
        <div className="note">{t("Loading the price list…")}</div>
      </div>
    );
  if (!cat.data)
    return (
      <div className="scroll">
        <div className="note">{t("Could not load the price list. Check your internet.")}</div>
      </div>
    );

  if (wide) {
    return (
      <div className={`prices-wide${priced.length ? "" : " no-cart"}`}>
        <div className="scroll prices-main">
          <div className="toolbar">{toolbar}</div>
          <p className="hint list-note">{t("Your rates, before any scheme. The dealer confirms the final bill.")}</p>
          {shown.length === 0 ? (
            <div className="note">{search ? t("No product matches “{search}”.", { search: search }) : t("No products in this category.")}</div>
          ) : (
            <div className="table-wrap">
              <table className="table products-table">
                <thead>
                  <tr>
                    <th>{t("Product")}</th>
                    <th className="num">MRP</th>
                    <th className="num">{t("Your rate")}</th>
                    <th>{t("Order")}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((i) => {
                    const m = margin(i);
                    return (
                      <tr key={i.sku} className={i.in_stock ? "" : "out"}>
                        <td>
                          <strong className="product-name">{i.name}</strong>
                          <span className="muted">{i.category}</span>
                          {!i.in_stock && <span className="badge bad">{t("Out of stock")}</span>}
                        </td>
                        <td className="num">{rupees(i.mrp)}</td>
                        <td className="num">
                          {rupees(i.rate)}
                          <span className="muted">/{unit(i.base_unit)}</span>
                          {m !== null && <span className="margin rate-margin">{t("{m}% margin", { m: m })}</span>}
                        </td>

                        <td>
                          {i.in_stock ? (
                            <OrderCell item={i} qty={(u) => cart.qty(dealer.id, i.sku, u)} onChange={(u, v) => setQty(i.sku, u, v)} />
                          ) : (
                            <span className="muted">{t("Ask the dealer in the chat when it will be back.")}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {priced.length > 0 && (
          <aside className="cart-panel" aria-labelledby="cart-title">
            <CartContents dealer={dealer} priced={priced} total={total} />
          </aside>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="scroll prices">
        {toolbar}
        <p className="hint list-note">{t("Your rates, before any scheme. The dealer confirms the final bill.")}</p>
        {shown.length === 0 && <div className="note">{t("No product matches “{search}”.", { search: search })}</div>}
        <ul className="products">
          {shown.map((i) => (
            <ProductRow key={i.sku} item={i} qty={(u) => cart.qty(dealer.id, i.sku, u)} onChange={(u, v) => setQty(i.sku, u, v)} />
          ))}
        </ul>
      </div>
      {count > 0 && (
        <button className="cart-bar" onClick={() => setSheet(true)}>
          <Icon name="cart" />
          <span>
            {count} {" "}{t("item")}{count === 1 ? "" : "s"} · <strong>{rupees(total / 100)}</strong>
          </span>
          <span className="cart-go">{t("Review order")}</span>
        </button>
      )}
      {sheet && <CartSheet dealer={dealer} priced={priced} total={total} onClose={() => (setSheet(false), openCart && go(`/d/${dealer.id}/prices`, true))} />}
    </>
  );
}

/**
 * A product on a phone: name and prices, then the pack (case, box, piece) as buttons and − / +
 * right on the row. Other packs already in the cart are listed under it.
 */
function ProductRow({ item, qty, onChange }: { item: CatalogueItem; qty: (unit: string) => number; onChange: (unit: string, v: number) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const u = picked ?? item.packs.find((p) => qty(p.unit) > 0)?.unit ?? item.packs[0]!.unit;
  const pack = item.packs.find((p) => p.unit === u)!;
  const others = item.packs.filter((p) => p.unit !== u && qty(p.unit) > 0);
  const m = margin(item);
  const n = qty(u);
  return (
    <li className={`product${item.in_stock ? "" : " out"}${n > 0 || others.length ? " has" : ""}`}>
      <div className="product-top">
        <strong className="p-name">{item.name}</strong>
        {item.in_stock && <strong className="p-price">{rupees(pack.price)}</strong>}
      </div>
      <div className="product-sub">
        <span>
          {rupees(item.rate)}/{unit(item.base_unit)} {" "}{t("· MRP")}{" "}{rupees(item.mrp)}
          {m !== null && <span className="margin"> · {m}%</span>}
        </span>
        {item.in_stock && <span className="nowrap">{u !== item.base_unit ? t("per {u} of {per}", { u: unit(u), per: pack.per }) : t("per {u}", { u: unit(u) })}</span>}
      </div>
      {item.in_stock ? (
        <>
          <div className="product-ctl">
            {item.packs.length > 1 ? (
              <span className="pack-seg" role="group" aria-label={t("Pack for {name}", { name: item.name })}>
                {item.packs.map((p) => (
                  <button key={p.unit} aria-pressed={p.unit === u} onClick={() => setPicked(p.unit)}>
                    {unit(p.unit)}
                  </button>
                ))}
              </span>
            ) : (
              <span className="muted">{unitTitle(u)}</span>
            )}
            {n > 0 ? (
              <Stepper value={n} label={`${item.name}, ${unit(u)}`} onChange={(v) => onChange(u, v)} />
            ) : (
              <button className="add-btn" onClick={() => onChange(u, 1)}>
                <Icon name="plus" size={18} /> {" "}{t("Add")}</button>
            )}
          </div>
          {(n > 1 || others.length > 0) && (
            <span className="pack-line">
              {n > 1 ? `${n} ${unit(u)} = ${rupees((Math.round(Number(pack.price) * 100) * n) / 100)}` : ""}
              {n > 1 && others.length > 0 ? " · " : ""}
              {others.length > 0 ? t("also {x}", { x: others.map((p) => `${qty(p.unit)} ${unit(p.unit)}`).join(", ") }) : ""}
            </span>
          )}
        </>
      ) : (
        <p className="hint">
          <span className="badge bad">{t("Out of stock")}</span> {" "}{t("Ask the dealer in the chat when it will be back.")}</p>
      )}
    </li>
  );
}

/** One table cell: pick the pack (case, box, piece) and the quantity. Other packs already in the cart are listed under it. */
function OrderCell({ item, qty, onChange }: { item: CatalogueItem; qty: (unit: string) => number; onChange: (unit: string, v: number) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const u = picked ?? item.packs.find((p) => qty(p.unit) > 0)?.unit ?? item.packs[0]!.unit;
  const others = item.packs.filter((p) => p.unit !== u && qty(p.unit) > 0);
  return (
    <div className="order-cell">
      <div className="order-cell-row">
        <label htmlFor={`pk-${item.sku}`} className="sr-only">
          {t("Pack for {name}", { name: item.name })}
        </label>
        <select id={`pk-${item.sku}`} className="input pack-select" value={u} onChange={(e) => setPicked(e.target.value)}>
          {item.packs.map((p) => (
            <option key={p.unit} value={p.unit}>
              {unitTitle(p.unit)}
              {p.unit !== item.base_unit ? ` of ${p.per}` : ""} · {rupees(p.price)}
            </option>
          ))}
        </select>
        <Stepper value={qty(u)} label={`${item.name}, ${unit(u)}`} onChange={(v) => onChange(u, v)} />
      </div>
      {others.length > 0 && <span className="muted">{t("Also in cart: {x}", { x: others.map((p) => `${qty(p.unit)} ${unit(p.unit)}`).join(", ") })}</span>}
    </div>
  );
}

function Stepper({ value, onChange, disabled, label }: { value: number; onChange: (v: number) => void; disabled?: boolean; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="stepper">
      <button className="step" aria-label={t("One less {label}", { label: label })} disabled={disabled || value <= 0} onClick={() => onChange(value - 1)}>
        <Icon name="minus" size={18} />
      </button>
      <input
        className="step-qty"
        inputMode="numeric"
        aria-label={`Quantity, ${label}`}
        disabled={disabled}
        value={draft ?? String(value)}
        onFocus={(e) => (setDraft(value ? String(value) : ""), e.currentTarget.select())}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 5))}
        onBlur={() => {
          if (draft !== null) onChange(Number(draft || 0));
          setDraft(null);
        }}
      />
      <button className="step" aria-label={t("One more {label}", { label: label })} disabled={disabled} onClick={() => onChange(value + 1)}>
        <Icon name="plus" size={18} />
      </button>
    </span>
  );
}

type Priced = {
  sku: string;
  unit: string;
  qty: number;
  item?: CatalogueItem;
  pack?: { unit: string; per: number; price: string };
  amount: number;
};

function CartSheet({ dealer, priced, total, onClose }: { dealer: Dealer; priced: Priced[]; total: number; onClose: () => void }) {
  return (
    <div className="sheet-wrap" role="dialog" aria-modal="true" aria-labelledby="cart-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <CartContents dealer={dealer} priced={priced} total={total} onClose={onClose} />
      </div>
    </div>
  );
}

function CartContents({ dealer, priced, total, onClose }: { dealer: Dealer; priced: Priced[]; total: number; onClose?: () => void }) {
  const qc = useQueryClient();
  const cart = useCart();
  const ok = priced.filter((l) => l.pack && l.item?.in_stock);
  const gone = priced.filter((l) => !(l.pack && l.item?.in_stock));
  const body = ok.map(({ sku, unit, qty }) => ({ sku, unit, qty }));
  // Same id while the cart is unchanged: a retry after a network error is not a second order message.
  const sig = JSON.stringify(body);
  const clientId = useMemo(() => crypto.randomUUID(), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; dropped: string[] }>(`/dealers/${dealer.id}/cart`, {
        method: "POST",
        body: { client_id: clientId, items: body, lang: chosenLang() ?? undefined },
      }),
    onSuccess: () => {
      cart.clear(dealer.id);
      void qc.invalidateQueries({ queryKey: ["chat", dealer.id] });
      void qc.invalidateQueries({ queryKey: ["me"] });
      go(`/d/${dealer.id}/chat`, true);
    },
  });
  return (
    <>
      <div className="sheet-head">
        <h2 id="cart-title">{t("Your order to {name}", { name: dealer.name })}</h2>
        {onClose && (
          <button className="btn ghost" aria-label={t("Close")} onClick={onClose}>
            <Icon name="close" />
          </button>
        )}
      </div>
      {!ok.length && <p className="note">{t("Your cart is empty. Add items from the price list.")}</p>}
      {ok.length > 0 && (
        <>
          <ul className="lines cart-lines">
            {ok.map((l) => (
              <li key={`${l.sku}:${l.unit}`}>
                <span className="line-name">
                  {l.item!.name}
                  <span className="muted">
                    {rupees(l.pack!.price)} {" "}{t("per")}{" "}{unit(l.unit)}
                    {l.unit !== l.item!.base_unit ? ` (${l.pack!.per} ${unit(l.item!.base_unit)})` : ""}
                  </span>
                </span>
                <span className="cart-right">
                  <Stepper value={l.qty} label={`${l.item!.name}, ${unit(l.unit)}`} onChange={(v) => cart.set(dealer.id, l.sku, l.unit, v)} />
                  <span className="line-amount">{rupees(l.amount / 100)}</span>
                </span>
              </li>
            ))}
            <li className="total">
              <span>{t("Estimated total")}</span>
              <span className="line-amount">{rupees(total / 100)}</span>
            </li>
          </ul>
          {gone.length > 0 && (
            <p className="hint warn-text">
              {t("Not included (out of stock or no longer sold):")}{" "}{gone.map((l) => l.item?.name ?? l.sku).join(", ")}.{" "}
              <button className="link" onClick={() => gone.forEach((l) => cart.set(dealer.id, l.sku, l.unit, 0))}>
                {t("Remove")}</button>
            </p>
          )}
          <p className="hint">{t("The assistant will show you the order in the chat. It is placed only when you reply YES there.")}</p>
          {send.error && (
            <p className="error-text" role="alert">
              {send.error instanceof ApiError ? send.error.message : t("Could not send. Check your internet and try again.")}
            </p>
          )}
          <div className="sheet-actions">
            <button className="btn" onClick={() => cart.clear(dealer.id)} disabled={send.isPending}>
              <Icon name="trash" size={18} /> {" "}{t("Clear")}</button>
            <button className="btn primary grow" disabled={!ok.length || send.isPending} onClick={() => send.mutate()}>
              {send.isPending ? t("Sending…") : t("Send order to chat")}
            </button>
          </div>
        </>
      )}
    </>
  );
}
