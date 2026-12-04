import { useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type ImportResult, type Learning, type Product, type ProductDraft, type StockMovement } from "../api";
import { fmtFull } from "../format";
import { useMe } from "../auth";
import { Icon } from "../icons";
import { t, tk } from "@fmcg/i18n";

const rupees = (v: string) => `₹${v}`;
const packText = (p: Record<string, number>, base: string) =>
  Object.entries(p)
    .filter(([u]) => u !== base)
    .map(([u, n]) => `${u.toLowerCase()} = ${n} ${base.toLowerCase()}`)
    .join(" · ") || t("sold per {x}", { x: base.toLowerCase() });

type Filter = "active" | "hidden" | "all";
type Panel = { kind: "add" } | { kind: "edit"; product: Product } | { kind: "stock"; product: Product } | { kind: "import" } | null;

const unitName = (u: string) => u.toLowerCase();
/** Packs largest first, e.g. [["CASE",144],["BOX",12],["PCS",1]]. */
const packsDesc = (p: Product) => Object.entries(p.pack_units).sort((a, b) => b[1] - a[1]);
/** 308 pcs -> "2 case · 1 box · 8 pcs" (what a person counts on the shelf). */
function stockBreakdown(p: Product, qty: number): string {
  if (qty <= 0) return "0";
  let left = qty;
  const parts: string[] = [];
  for (const [u, n] of packsDesc(p)) {
    const k = Math.floor(left / n);
    if (k > 0) {
      parts.push(`${k} ${unitName(u)}`);
      left -= k * n;
    }
  }
  return parts.join(" · ");
}

export function CataloguePage() {
  const me = useMe();
  const canEdit = me.permissions.includes("catalogue.edit");
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["catalogue"], queryFn: () => api<{ products: Product[] }>("/v1/catalogue/products") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["catalogue"] });

  const [panel, setPanel] = useState<Panel>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [notice, setNotice] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const open = (p: Panel) => {
    setPanel(p);
    setNotice(null);
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const toggle = useMutation({
    mutationFn: (p: Product) => api<Product>(`/v1/catalogue/products/${p.id}`, { method: "PATCH", body: { active: !p.active } }),
    onSuccess: (p) => setNotice(`${p.name} is ${p.active ? "back in the catalogue" : t("hidden. Shops will not be offered it")}.`),
    onSettled: refresh,
  });

  const products = list.data?.products ?? [];
  const counts = { active: products.filter((p) => p.active).length, hidden: products.filter((p) => !p.active).length, all: products.length };
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return products.filter((p) => {
      if (filter === "active" && !p.active) return false;
      if (filter === "hidden" && p.active) return false;
      const hay = [p.sku, p.name, p.category, ...p.aliases].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [products, q, filter]);

  return (
    <div className="page" ref={top}>
      <div className="page-head">
        <div>
          <h1>{t("Products")}</h1>
          <p className="sub">{t("The assistant uses these product names, pack sizes and prices in the app and on WhatsApp. Changes apply to the next message.")}</p>
        </div>
        <div className="head-actions">
          <a className="btn" href="/v1/catalogue/export.csv" download title={t("Your current items, prices and stock, ready to edit and upload back")}>
            <Icon name="download" size={16} /> {" "}{t("Download list")}</a>
          {canEdit && (
            <>
              <button className="btn" onClick={() => open({ kind: "import" })} title={t("Add or change many products from an Excel or CSV sheet. The template is in there.")}>
                <Icon name="upload" size={16} /> {" "}{t("Bulk upload")}</button>
              <button className="btn primary" onClick={() => open({ kind: "add" })}>
                <Icon name="plus" size={16} /> {" "}{t("Add product")}</button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="banner info" role="status" style={{ marginBottom: 12 }}>
          {notice}
        </div>
      )}
      {toggle.error && <p className="error-text">{toggle.error instanceof ApiError ? toggle.error.message : t("Could not save the change.")}</p>}

      {panel?.kind === "add" && (
        <ProductForm
          onClose={() => setPanel(null)}
          onSaved={(p) => {
            setPanel(null);
            setNotice(`${p.name} added.`);
            refresh();
          }}
        />
      )}
      {panel?.kind === "edit" && (
        <ProductForm
          key={panel.product.id}
          product={panel.product}
          onClose={() => setPanel(null)}
          onSaved={(p) => {
            setPanel(null);
            setNotice(`${p.name} saved.`);
            refresh();
          }}
        />
      )}
      {panel?.kind === "stock" && (
        <StockPanel
          key={panel.product.id}
          product={panel.product}
          onClose={() => setPanel(null)}
          onSaved={(p) => {
            setNotice(`Stock of ${p.name} saved: ${p.stock === null ? "not tracked" : `${Number(p.stock)} ${unitName(p.base_unit)}`}.`);
            refresh();
          }}
        />
      )}
      {panel?.kind === "import" && (
        <ImportPanel
          onClose={() => setPanel(null)}
          onDone={(msg) => {
            setPanel(null);
            setNotice(msg);
            refresh();
          }}
        />
      )}

      {canEdit && <ReviewPanel products={products} onChanged={refresh} onNotice={setNotice} />}

      <div className="toolbar">
        <div className="search">
          <Icon name="search" size={16} />
          <input className="input" type="search" placeholder={t("Search name, SKU or what shops call it")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Search products")} />
        </div>
        <div className="seg" role="group" aria-label={t("Show")}>
          {(["active", "hidden", "all"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === "active" ? t("Active") : f === "hidden" ? t("Hidden") : t("All")} {counts[f]}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <table className="table stack">
          <colgroup>
            <col />
            <col style={{ width: "15%" }} />
            <col style={{ width: "17%" }} />
            <col style={{ width: "9%" }} />
            <col style={{ width: "11%" }} />
            <col style={{ width: canEdit ? "21%" : "0" }} />
          </colgroup>
          <thead>
            <tr>
              <th>{t("Product")}</th>
              <th>{t("Pack sizes")}</th>
              <th>{t("In stock")}</th>
              <th className="num">MRP</th>
              <th className="num" title={t("What shops pay. Below it: your purchase rate and margin")}>
                {t("Selling rate")}</th>
              <th>{canEdit ? <span className="sr-only">{t("Actions")}</span> : null}</th>
            </tr>
          </thead>
          <tbody>
            {list.isPending && (
              <tr>
                <td colSpan={6}>{t("Loading…")}</td>
              </tr>
            )}
            {list.error && (
              <tr>
                <td colSpan={6} className="error-text">
                  {t("Could not load the catalogue.")}</td>
              </tr>
            )}
            {list.data && shown.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <div className="empty">
                    {products.length === 0
                      ? canEdit
                        ? t("No products yet. Add one, or upload your price list as a CSV.")
                        : t("No products yet.")
                      : t("No products match.")}
                  </div>
                </td>
              </tr>
            )}
            {shown.map((p) => (
              <tr
                key={p.id}
                className={`${p.active ? "" : "row-hidden"}${canEdit ? " clickable" : ""}`}
                onClick={canEdit ? () => open({ kind: "edit", product: p }) : undefined}
                title={canEdit ? t("Click to edit") : undefined}
              >
                <td>
                  <div style={{ fontWeight: 600 }}>
                    {p.name} {!p.active && <span className="badge neutral">{t("Hidden")}</span>}
                  </div>
                  <div className="cell-sub">
                    {p.sku}
                    {p.category ? ` · ${p.category}` : ""}
                  </div>
                  {p.aliases.length > 0 && (
                    <div className="cell-sub aliases" title={p.aliases.join(", ")}>
                      {t("Also: {x}", { x: p.aliases.join(", ") })}
                    </div>
                  )}
                </td>
                <td>
                  <span className="stack-label">{t("Packs")}{" "}</span>
                  <span className="pack-list">
                    {Object.entries(p.pack_units)
                      .filter(([u]) => u !== p.base_unit)
                      .sort((a, b) => a[1] - b[1])
                      .map(([u, n]) => (
                        <span key={u} className="pack-chip">
                          {u.toLowerCase()} <b>{n}</b>
                        </span>
                      ))}
                    {Object.keys(p.pack_units).every((u) => u === p.base_unit) && <span className="cell-sub">{t("per {x}", { x: p.base_unit.toLowerCase() })}</span>}
                  </span>
                </td>
                <td>
                  <span className="stack-label">{t("In stock")}{" "}</span>
                  {p.stock === null ? (
                    <span className="cell-sub">{t("Not tracked")}</span>
                  ) : Number(p.stock) <= 0 ? (
                    <span className="badge bad">{t("Out of stock")}</span>
                  ) : (
                    <>
                      <strong>{stockBreakdown(p, Number(p.stock))}</strong>
                      <div className="cell-sub">
                        {Number(p.stock)} {unitName(p.base_unit)}
                      </div>
                    </>
                  )}
                </td>
                <td className="num">
                  <span className="stack-label">MRP </span>
                  {rupees(p.mrp)}
                </td>
                <td className="num">
                  <span className="stack-label">{t("Selling rate")}{" "}</span>
                  <strong>{rupees(p.dealer_price)}</strong>
                  {p.purchase_rate !== null && <Margin cost={p.purchase_rate} sell={p.dealer_price} />}
                </td>
                <td>
                  {canEdit && (
                    <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <button className="btn small primary" onClick={() => open({ kind: "stock", product: p })}>
                        {t("Stock")}</button>
                      <button className="btn small" onClick={() => open({ kind: "edit", product: p })}>
                        {t("Edit")}</button>
                      <button className={`btn small${p.active ? " danger" : ""}`} disabled={toggle.isPending} onClick={() => toggle.mutate(p)}>
                        {p.active ? t("Hide") : t("Restore")}
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---- Add / edit -------------------------------------------------------------------------------

/** "Cost ₹7.90 · margin ₹0.70 (8.1%)"; red when selling below cost. */
function Margin({ cost, sell }: { cost: string; sell: string }) {
  const c = Number(cost);
  const s = Number(sell);
  if (!Number.isFinite(c) || !Number.isFinite(s) || c <= 0) return null;
  const m = s - c;
  return (
    <div className={`cell-sub margin${m < 0 ? " loss" : ""}`}>
      {t("cost {x} · margin {x2} ({x3}%)", { x: rupees(c.toFixed(2)), x2: rupees(m.toFixed(2)), x3: ((m / c) * 100).toFixed(1) })}</div>
  );
}

interface PackRow {
  unit: string;
  n: string;
}

function ProductForm({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (p: Product) => void }) {
  const [sku, setSku] = useState(product?.sku ?? "");
  const [name, setName] = useState(product?.name ?? "");
  const [category, setCategory] = useState(product?.category ?? "");
  const [baseUnit, setBaseUnit] = useState(product?.base_unit ?? "PCS");
  const [packs, setPacks] = useState<PackRow[]>(() => {
    const rows = Object.entries(product?.pack_units ?? { BOX: 12, CASE: 144 })
      .filter(([u]) => u !== (product?.base_unit ?? "PCS"))
      .map(([unit, n]) => ({ unit, n: String(n) }));
    return rows.length ? rows : [{ unit: "", n: "" }];
  });
  const [mrp, setMrp] = useState(product?.mrp ?? "");
  const [price, setPrice] = useState(product?.dealer_price ?? "");
  const [cost, setCost] = useState(product?.purchase_rate ?? "");
  const [aliases, setAliases] = useState((product?.aliases ?? []).join("\n"));
  // Stock, in pieces (base unit) when editing; any pack when adding.
  const startStock = product?.stock == null ? "" : String(Number(product.stock));
  const [stockQty, setStockQty] = useState(startStock);
  const [stockUnit, setStockUnit] = useState(product ? product.base_unit : "CASE");
  const base = baseUnit.trim().toUpperCase() || "PCS";
  const packChoices = [base, ...packs.map((r) => r.unit.trim().toUpperCase()).filter((u) => u && u !== base)];

  const save = useMutation({
    mutationFn: async () => {
      const pack_units: Record<string, number> = { [base]: 1 };
      for (const r of packs) if (r.unit.trim() || r.n.trim()) pack_units[r.unit.trim().toUpperCase() || "?"] = Number(r.n);
      const body: Partial<ProductDraft> = {
        sku,
        name,
        category,
        base_unit: base,
        pack_units,
        mrp,
        purchase_rate: cost.trim() ? cost.trim() : null,
        dealer_price: price,
        aliases: aliases.split(/[\n;]/).map((a) => a.trim()).filter(Boolean),
      };
      if (!product) {
        const unit = packChoices.includes(stockUnit) ? stockUnit : base;
        const stock = stockQty.trim() ? { stock_qty: Number(stockQty), stock_unit: unit } : {};
        return api<Product>("/v1/catalogue/products", { method: "POST", body: { ...body, ...stock, active: true } });
      }
      let saved = await api<Product>(`/v1/catalogue/products/${product.id}`, { method: "PATCH", body });
      // Stock is a ledger: a changed count is recorded as a correction (or tracking stops if cleared).
      if (stockQty.trim() !== startStock || stockUnit !== product.base_unit) {
        const stockBody = stockQty.trim() ? { mode: "set", quantity: Number(stockQty), unit: stockUnit, note: t("Edited in product form") } : { mode: "untrack" };
        if (stockQty.trim() || product.stock !== null) {
          const { history: _h, ...p } = await api<Product & { history: unknown }>(`/v1/catalogue/products/${product.id}/stock`, { method: "POST", body: stockBody });
          saved = p;
        }
      }
      return saved;
    },
    onSuccess: onSaved,
  });

  const fieldErr = (f: string) => {
    const e = save.error;
    if (!(e instanceof ApiError)) return null;
    if (e.code === "SKU_EXISTS" && f === "sku") return e.message;
    const hit = (e.details.fields as Array<{ path: string; message: string }> | undefined)?.find((x) => x.path.split(".")[0] === f);
    return hit ? hit.message : null;
  };
  const anyFieldErr = ["sku", "name", "category", "base_unit", "pack_units", "mrp", "purchase_rate", "dealer_price", "aliases", "stock_qty", "stock_unit", "quantity", "unit"].some((f) => fieldErr(f));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const Err = ({ f }: { f: string }) => {
    const m = fieldErr(f);
    return m ? <span className="error-text">{m}</span> : null;
  };

  return (
    <form className="card card-pad panel" onSubmit={submit} aria-label={product ? `Edit ${product.name}` : t("Add product")}>
      <div className="panel-head">
        <h2>{product ? `Edit ${product.name}` : t("Add product")}</h2>
        <button type="button" className="btn small" onClick={onClose} aria-label={t("Close")}>
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="form-grid">
        <div className="field span-2">
          <label htmlFor="p-name">{t("Product name")}</label>
          <input id="p-name" className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Good Day Cashew Cookies Rs10")} />
          <Err f="name" />
        </div>
        <div className="field">
          <label htmlFor="p-sku">{t("SKU / item code")}</label>
          <input id="p-sku" className="input" required value={sku} onChange={(e) => setSku(e.target.value)} placeholder={t("BR-GD-CASH-10")} autoCapitalize="characters" />
          <Err f="sku" />
        </div>
        <div className="field">
          <label htmlFor="p-cat">{t("Category")}</label>
          <input id="p-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value)} placeholder={t("Biscuits")} />
        </div>

        <div className="field">
          <label htmlFor="p-base">{t("Sold per (base unit)")}</label>
          <input id="p-base" className="input" value={baseUnit} onChange={(e) => setBaseUnit(e.target.value)} placeholder={t("PCS")} autoCapitalize="characters" />
          <Err f="base_unit" />
        </div>
        <div className="field">
          <label htmlFor="p-mrp">{t("MRP per")}{" "}{baseUnit.toUpperCase() || "PCS"} (₹)</label>
          <input id="p-mrp" className="input" required inputMode="decimal" value={mrp} onChange={(e) => setMrp(e.target.value)} placeholder="10.00" />
          <Err f="mrp" />
        </div>
        <div className="field">
          <label htmlFor="p-cost">{t("Purchase rate per {base} (₹)", { base: base })}</label>
          <input id="p-cost" className="input" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder={t("7.90 (our cost)")} />
          <Err f="purchase_rate" />
        </div>
        <div className="field">
          <label htmlFor="p-price">{t("Selling rate to shops per {base} (₹)", { base: base })}</label>
          <input id="p-price" className="input" required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="8.60" />
          <Err f="dealer_price" />
          {cost.trim() && price.trim() && <Margin cost={cost} sell={price} />}
        </div>
        <div className="field span-2">
          <label htmlFor="p-stock">{product ? t("Stock available now") : t("Opening stock")}</label>
          <div className="stock-inline">
            <input
              id="p-stock"
              className="input"
              inputMode="numeric"
              value={stockQty}
              onChange={(e) => setStockQty(e.target.value)}
              placeholder={product ? t("empty = not tracked") : "e.g. 5"}
            />
            <select className="select" value={packChoices.includes(stockUnit) ? stockUnit : base} onChange={(e) => setStockUnit(e.target.value)} aria-label={t("Stock unit")}>
              {packChoices.map((u) => (
                <option key={u} value={u}>
                  {u.toLowerCase()}
                </option>
              ))}
            </select>
          </div>
          <span className="hint">
            {product
              ? t("Changing it records a stock correction. For goods received, use the Stock button (adds to the count).")
              : t("Leave empty to not track stock. Shops can't order more than the stock.")}
          </span>
          <Err f="stock_qty" />
          <Err f="quantity" />
        </div>

        <fieldset className="field span-2 packs">
          <legend>{t("Pack sizes")}</legend>
          {packs.map((r, i) => (
            <div className="pack-row" key={i}>
              <input
                className="input"
                aria-label={t("Pack {x} unit", { x: i + 1 })}
                placeholder={t("BOX")}
                value={r.unit}
                onChange={(e) => setPacks(packs.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))}
              />
              <span className="cell-sub">=</span>
              <input
                className="input"
                aria-label={t("Pack {x} quantity", { x: i + 1 })}
                inputMode="numeric"
                placeholder="12"
                value={r.n}
                onChange={(e) => setPacks(packs.map((x, j) => (j === i ? { ...x, n: e.target.value } : x)))}
              />
              <span className="cell-sub">{baseUnit.toUpperCase() || "PCS"}</span>
              <button type="button" className="btn small" aria-label={t("Remove pack {x}", { x: i + 1 })} onClick={() => setPacks(packs.filter((_, j) => j !== i))}>
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
          <button type="button" className="btn small" onClick={() => setPacks([...packs, { unit: "", n: "" }])}>
            <Icon name="plus" size={14} /> {" "}{t("Add pack size")}</button>
          <Err f="pack_units" />
        </fieldset>

        <div className="field span-2">
          <label htmlFor="p-alias">{t("Names shops use")}</label>
          <textarea
            id="p-alias"
            className="textarea"
            rows={4}
            style={{ maxHeight: "none", resize: "vertical" }}
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder={t("good day cashew\ngudday cashew\nகுட் டே முந்திரி")}
          />
          <span className="hint">{t("One per line. Spellings in English letters or in Tamil, Telugu, Hindi or Malayalam help the assistant understand orders.")}</span>
          <Err f="aliases" />
        </div>
      </div>

      {save.error && !anyFieldErr && <p className="error-text">{save.error instanceof ApiError ? save.error.message : t("Could not save the product.")}</p>}
      <div className="panel-actions">
        <button type="button" className="btn" onClick={onClose}>
          {t("Cancel")}</button>
        <button className="btn primary" disabled={save.isPending}>
          {save.isPending ? t("Saving…") : product ? t("Save changes") : t("Add product")}
        </button>
      </div>
    </form>
  );
}

// ---- CSV upload -------------------------------------------------------------------------------

const FIELD_LABEL: Record<string, string> = {
  name: tk("Name"),
  category: tk("Category"),
  base_unit: tk("Base unit"),
  pack_units: tk("Packs"),
  mrp: "MRP",
  purchase_rate: tk("Purchase rate"),
  dealer_price: tk("Selling rate"),
  aliases: tk("Shop names for it"),
  active: tk("Active"),
  stock: tk("Stock (pcs)"),
};

function showValue(f: string, v: unknown): string {
  if (f === "purchase_rate" && (v === null || v === undefined)) return "none";
  if (f === "mrp" || f === "dealer_price" || f === "purchase_rate") return rupees(String(v));
  if (f === "pack_units") return Object.entries(v as Record<string, number>).map(([u, n]) => `${u} ${n}`).join(" · ");
  if (f === "aliases") return (v as string[]).join(", ") || "none";
  if (f === "active") return v ? "yes" : "no";
  if (f === "stock") return v === null || v === undefined ? "not tracked" : String(v);
  return String(v) || "empty";
}

function ImportPanel({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [hideMissing, setHideMissing] = useState(false);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const guide = useQuery({
    queryKey: ["catalogue-template-columns"],
    queryFn: () => api<{ columns: Array<{ head: string; required: boolean; help: string; example: string }> }>("/v1/catalogue/template-columns"),
    staleTime: Infinity,
  });

  const run = useMutation({
    mutationFn: (dry_run: boolean) => api<ImportResult>("/v1/catalogue/import", { method: "POST", body: { csv: file!.text, dry_run, hide_missing: hideMissing } }),
    onSuccess: (r) => {
      if (r.applied) {
        const c = r.counts;
        onDone(`Upload saved: ${c.create} new, ${c.update} changed${c.hide ? `, ${c.hide} hidden` : ""}.`);
      } else setPreview(r);
    },
  });

  const pick = async (f: File | undefined) => {
    setPreview(null);
    setReadErr(null);
    run.reset();
    if (!f) return setFile(null);
    if (f.size > 900_000) return setReadErr(t("This file is larger than 900 KB. Split it into smaller files."));
    const text = await f.text();
    if (text.includes("�")) setReadErr(t("Some characters could not be read. In Excel, save as “CSV UTF-8 (Comma delimited)” so names in Tamil and other languages stay correct."));
    setFile({ name: f.name, text });
  };

  const changes = preview?.items.filter((i) => i.action !== "unchanged") ?? [];
  const total = (preview?.counts.create ?? 0) + (preview?.counts.update ?? 0) + (preview?.counts.hide ?? 0);

  return (
    <div className="card card-pad panel">
      <div className="panel-head">
        <h2>{t("Bulk upload: items, rates and stock")}</h2>
        <button type="button" className="btn small" onClick={onClose} aria-label={t("Close")}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <ol className="steps">
        <li>
          <strong>{t("Get the sheet.")}</strong> {" "}{t("New list:")}{" "}<a href="/v1/catalogue/template.csv" download>{t("download the template")}</a>{t(". Changing your items:")}{" "}
          <a href="/v1/catalogue/export.csv" download>{t("download your current list")}</a>.
        </li>
        <li>
          <strong>{t("Fill it in Excel")}</strong>{t(", one row per item: MRP, purchase rate, selling rate, stock. Rows with code")}{" "}<code>EXAMPLE-…</code> {" "}{t("are skipped.")}</li>
        <li>
          <strong>{t("Save as “CSV UTF-8 (Comma delimited)”")}</strong> {" "}{t("so names in Tamil and other languages stay correct.")}</li>
        <li>
          <strong>{t("Upload it below")}</strong> {" "}{t("and check the preview. Nothing is saved until you press Save.")}</li>
      </ol>
      <button type="button" className="linkbtn guide-toggle" onClick={() => setShowGuide(!showGuide)} aria-expanded={showGuide}>
        {showGuide ? t("Hide") : t("Show")} {" "}{t("what each column means")}</button>
      {showGuide && guide.data && (
        <table className="table guide">
          <colgroup>
            <col style={{ width: "22%" }} />
            <col />
            <col style={{ width: "26%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>{t("Column")}</th>
              <th>{t("What to enter")}</th>
              <th>{t("Example")}</th>
            </tr>
          </thead>
          <tbody>
            {guide.data.columns.map((c) => (
              <tr key={c.head}>
                <td>
                  <strong>{c.head}</strong>
                  {c.required && <span className="req"> {" "}{t("required")}</span>}
                </td>
                <td>{c.help}</td>
                <td>
                  <code>{c.example}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="hint">
        {t("Items are matched by")}{" "}<strong>{t("Item Code")}</strong>{t(": new codes are added, existing ones are updated. Empty")}{" "}<strong>{t("Stock Qty")}</strong> {" "}{t("keeps the current stock.")}</p>

      <div className="upload-row">
        <input id="csv-file" type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} />
        <label className="check">
          <input
            type="checkbox"
            checked={hideMissing}
            onChange={(e) => {
              setHideMissing(e.target.checked);
              setPreview(null);
            }}
          />
          {t("Hide products that are not in this file (use when the file is your full price list)")}</label>
      </div>
      {readErr && <p className="error-text">{readErr}</p>}

      {!preview && (
        <div className="panel-actions">
          <button type="button" className="btn" onClick={onClose}>
            {t("Cancel")}</button>
          <button className="btn primary" disabled={!file || run.isPending} onClick={() => run.mutate(true)}>
            {run.isPending ? t("Checking…") : t("Check file")}
          </button>
        </div>
      )}
      {run.error && <p className="error-text">{run.error instanceof ApiError ? run.error.message : t("Could not read the file.")}</p>}

      {preview && (
        <div className="preview">
          <div className="preview-counts">
            <span className="badge ok">{t("{create} new", { create: preview.counts.create })}</span>
            <span className="badge bot">{t("{update} changed", { update: preview.counts.update })}</span>
            <span className="badge neutral">{t("{unchanged} unchanged", { unchanged: preview.counts.unchanged })}</span>
            {preview.counts.skipped > 0 && <span className="badge neutral">{t("{skipped} example rows skipped", { skipped: preview.counts.skipped })}</span>}
            {preview.counts.hide > 0 && <span className="badge human">{t("{hide} to hide", { hide: preview.counts.hide })}</span>}
            {preview.errors.length > 0 && <span className="badge bad">{t("{length} with errors", { length: preview.errors.length })}</span>}
          </div>

          {preview.errors.length > 0 && (
            <div className="banner bad" role="alert">
              <div>
                <strong>{t("Nothing has been saved.")}</strong> {" "}{t("Fix these rows in the file and upload it again:")}<ul className="err-list">
                  {preview.errors.slice(0, 50).map((e, i) => (
                    <li key={i}>
                      {t("Line {line}: {message}", { line: e.line, message: e.message })}
                    </li>
                  ))}
                  {preview.errors.length > 50 && <li>{t("…and {x} more", { x: preview.errors.length - 50 })}</li>}
                </ul>
              </div>
            </div>
          )}

          {changes.length > 0 && (
            <ul className="change-list">
              {changes.slice(0, 200).map((c) => (
                <li key={c.sku}>
                  <div>
                    <span className={`badge ${c.action === "create" ? "ok" : "bot"}`}>{c.action === "create" ? t("New") : t("Changed")}</span> <strong>{c.name}</strong>{" "}
                    <span className="cell-sub">{c.sku}</span>
                  </div>
                  {c.action === "update" && (
                    <div className="cell-sub">
                      {Object.entries(c.changes).map(([f, v]) => (
                        <div key={f}>
                          {FIELD_LABEL[f] ? t(FIELD_LABEL[f]) : f}: {showValue(f, v.from)} → <strong>{showValue(f, v.to)}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
              {preview.hide.map((h) => (
                <li key={h.sku}>
                  <span className="badge human">{t("Hide")}</span> <strong>{h.name}</strong> <span className="cell-sub">{h.sku}</span>
                </li>
              ))}
              {changes.length > 200 && <li className="cell-sub">{t("…and {x} more", { x: changes.length - 200 })}</li>}
            </ul>
          )}
          {preview.errors.length === 0 && total === 0 && <p className="hint">{t("Everything in this file already matches the catalogue. Nothing to save.")}</p>}

          <div className="panel-actions">
            <button type="button" className="btn" onClick={onClose}>
              {t("Cancel")}</button>
            {preview.errors.length === 0 && total > 0 && (
              <button className="btn primary" disabled={run.isPending} onClick={() => run.mutate(false)}>
                {run.isPending ? t("Saving…") : `Save ${total} change${total === 1 ? "" : "s"}`}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Learned from chats -----------------------------------------------------------------------

/**
 * What retailers actually typed. The assistant never learns on its own: a suggestion only starts
 * matching after someone approves it here (architecture 8.3, approved aliases).
 */
function ReviewPanel({ products, onChanged, onNotice }: { products: Product[]; onChanged: () => void; onNotice: (m: string) => void }) {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["catalogue-learning"], queryFn: () => api<Learning>("/v1/catalogue/learning") });
  const [linkTo, setLinkTo] = useState<Record<string, string>>({});
  const done = (msg: string) => {
    onNotice(msg);
    void qc.invalidateQueries({ queryKey: ["catalogue-learning"] });
    onChanged();
  };
  // One product's words at a time: "Approve 3" or "Not right" decides the whole group.
  const review = useMutation({
    mutationFn: async (v: { ids: string[]; decision: "approve" | "reject"; aliases: string[]; product: string }) => {
      for (const id of v.ids) await api(`/v1/catalogue/aliases/${id}/${v.decision}`, { method: "POST", body: {} });
    },
    onSuccess: (_r, v) => {
      const words = v.aliases.map((a) => `"${a}"`).join(", ");
      done(v.decision === "approve" ? `${words} now mean${v.aliases.length === 1 ? "s" : ""} ${v.product}.` : t("{words} will not be suggested for {product} again.", { words: words, product: v.product }));
    },
  });
  const link = useMutation({
    mutationFn: (v: { id: string; sku_id: string; phrase: string; product: string }) => api(`/v1/catalogue/unmatched/${v.id}/link`, { method: "POST", body: { sku_id: v.sku_id } }),
    onSuccess: (_r, v) => done(t("\"{phrase}\" now means {product}.", { phrase: v.phrase, product: v.product })),
  });
  const ignore = useMutation({
    mutationFn: (v: { id: string; phrase: string }) => api(`/v1/catalogue/unmatched/${v.id}/ignore`, { method: "POST", body: {} }),
    onSuccess: (_r, v) => done(`"${v.phrase}" ignored.`),
  });
  const [open, setOpen] = useState(false);

  const s = data.data?.suggestions ?? [];
  const u = data.data?.unmatched ?? [];
  if (!s.length && !u.length) return null;
  const busy = review.isPending || link.isPending || ignore.isPending;
  const active = products.filter((p) => p.active);
  const err = review.error ?? link.error ?? ignore.error;
  const groups = [...s.reduce((m, x) => m.set(x.sku_id, [...(m.get(x.sku_id) ?? []), x]), new Map<string, typeof s>()).values()];
  const n = s.length + u.length;

  return (
    <div className="card card-pad panel review">
      <div className="panel-head review-head-row">
        <h2>
          {t("Words shops used")}{" "}<span className="badge human">{t("{n} to check", { n: n })}</span>
        </h2>
        <button className="btn small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t("Hide") : t("Review now")}
        </button>
      </div>
      {!open && (
        <p className="hint" style={{ margin: 0 }}>
          {groups.length > 0 ? `${groups.length} product${groups.length === 1 ? "" : "s"}, for example "${s[0]!.alias}" → ${s[0]!.product_name}. ` : ""}
          {t("Approve the right ones and the assistant understands them next time without asking.")}</p>
      )}
      {open && err && <p className="error-text">{err instanceof ApiError ? err.message : t("Could not save.")}</p>}

      {open && groups.length > 0 && (
        <>
          <h3>{t("Shops picked a product for these words")}</h3>
          <ul className="review-list">
            {groups.map((g) => (
              <li key={g[0]!.sku_id}>
                <div className="review-text">
                  <strong>{g[0]!.product_name}</strong>
                  <span className="alias-chips">
                    {g.map((x) => (
                      <span key={x.id} className="alias-chip" title={x.times_seen === 1 ? t("Seen once") : t("Seen {times_seen} times", { times_seen: x.times_seen })}>
                        "{x.alias}"
                        {g.length > 1 && (
                          <button
                            aria-label={t("Not right: {alias}", { alias: x.alias })}
                            disabled={busy}
                            onClick={() => review.mutate({ ids: [x.id], decision: "reject", aliases: [x.alias], product: x.product_name })}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </span>
                </div>
                <div className="row-actions">
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() => review.mutate({ ids: g.map((x) => x.id), decision: "reject", aliases: g.map((x) => x.alias), product: g[0]!.product_name })}
                  >
                    {t("Not right")}</button>
                  <button
                    className="btn small primary"
                    disabled={busy}
                    onClick={() => review.mutate({ ids: g.map((x) => x.id), decision: "approve", aliases: g.map((x) => x.alias), product: g[0]!.product_name })}
                  >
                    {g.length === 1 ? t("Approve") : `Approve ${g.length}`}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {open && u.length > 0 && (
        <>
          <h3>{t("Names the assistant could not find")}</h3>
          <ul className="review-list">
            {u.map((x) => {
              const chosen = linkTo[x.id] ?? "";
              const product = active.find((p) => p.id === chosen);
              return (
                <li key={x.id}>
                  <div className="review-text">
                    <strong>"{x.example}"</strong>
                    <span className="cell-sub"> · {x.times_seen === 1 ? "once" : `${x.times_seen} times`}</span>
                  </div>
                  <div className="row-actions">
                    <select className="select link-select" value={chosen} onChange={(e) => setLinkTo({ ...linkTo, [x.id]: e.target.value })} aria-label={t("Product for {example}", { example: x.example })}>
                      <option value="">{t("Choose product…")}</option>
                      {active.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn small primary"
                      disabled={busy || !product}
                      onClick={() => product && link.mutate({ id: x.id, sku_id: product.id, phrase: x.example, product: product.name })}
                    >
                      {t("Link")}</button>
                    <button className="btn small" disabled={busy} onClick={() => ignore.mutate({ id: x.id, phrase: x.example })}>
                      {t("Ignore")}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

// ---- Stock --------------------------------------------------------------------------------------

const MOVE_TEXT: Record<StockMovement["kind"], string> = {
  SET: tk("Count set"),
  RECEIVE: tk("Stock received"),
  ORDER: tk("Ordered on chat"),
  RELEASE: tk("Returned (order rejected/cancelled)"),
  UNTRACK: tk("Stopped tracking"),
};

/**
 * What we have to sell. Retailers cannot order more than this; a confirmed order takes its stock
 * straight away and a rejected or cancelled order gives it back.
 */
function StockPanel({ product, onClose, onSaved }: { product: Product; onClose: () => void; onSaved: (p: Product) => void }) {
  const qc = useQueryClient();
  const [p, setP] = useState(product);
  const tracked = p.stock !== null;
  const [mode, setMode] = useState<"set" | "add">(tracked ? "add" : "set");
  const units = packsDesc(p);
  const [unit, setUnit] = useState(units[0]?.[0] ?? p.base_unit);
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const history = useQuery({ queryKey: ["stock", p.id], queryFn: () => api<{ history: StockMovement[] }>(`/v1/catalogue/products/${p.id}/stock`) });

  const per = p.pack_units[unit] ?? 1;
  const n = Number(qty);
  const valid = qty.trim() !== "" && Number.isFinite(n) && n >= 0 && (mode === "set" || n > 0) && Number.isInteger(n * per);
  const pieces = valid ? n * per : 0;
  const current = tracked ? Number(p.stock) : 0;
  const after = mode === "set" ? pieces : current + pieces;

  const save = useMutation({
    mutationFn: (body: { mode: "set" | "add" | "untrack"; quantity?: number; unit?: string; note?: string }) =>
      api<Product & { history: StockMovement[] }>(`/v1/catalogue/products/${p.id}/stock`, { method: "POST", body }),
    onSuccess: (r) => {
      const { history: _h, ...next } = r;
      setP(next);
      setQty("");
      setNote("");
      setMode(next.stock === null ? "set" : "add");
      void qc.invalidateQueries({ queryKey: ["stock", p.id] });
      onSaved(next);
    },
  });

  return (
    <div className="card card-pad panel">
      <div className="panel-head">
        <h2>{t("Stock: {name}", { name: p.name })}</h2>
        <button type="button" className="btn small" onClick={onClose} aria-label={t("Close")}>
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="stock-now">
        <div>
          <div className="cell-sub">{t("Available to sell now")}</div>
          {tracked ? (
            <div className="stock-big">
              {current <= 0 ? <span className="badge bad">{t("Out of stock")}</span> : stockBreakdown(p, current)}
              <span className="cell-sub">
                {" "}
                = {current} {unitName(p.base_unit)}
              </span>
            </div>
          ) : (
            <div className="stock-big">
              {t("Not tracked")}{" "}<span className="cell-sub">{t("(shops can order any quantity)")}</span>
            </div>
          )}
        </div>
        <div className="cell-sub">{packText(p.pack_units, p.base_unit)}</div>
      </div>

      <form
        className="stock-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate({ mode, quantity: n, unit, note: note.trim() || undefined });
        }}
      >
        <div className="seg" role="group" aria-label={t("Stock change")}>
          <button type="button" aria-pressed={mode === "add"} onClick={() => setMode("add")} disabled={!tracked}>
            {t("Add received stock")}</button>
          <button type="button" aria-pressed={mode === "set"} onClick={() => setMode("set")}>
            {tracked ? t("Correct the count") : t("Start tracking")}
          </button>
        </div>
        <div className="stock-row">
          <label className="field" style={{ margin: 0 }}>
            <span>{mode === "add" ? t("Received") : t("Available now")}</span>
            <input className="input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" autoFocus />
          </label>
          <label className="field" style={{ margin: 0 }}>
            <span>{t("Pack")}</span>
            <select className="select" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {units.map(([u, k]) => (
                <option key={u} value={u}>
                  {unitName(u)}
                  {u !== p.base_unit ? ` (${k} ${unitName(p.base_unit)})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ margin: 0, flex: "2 1 200px" }}>
            <span>{t("Note (optional)")}</span>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === "add" ? t("e.g. Invoice 4521 from Britannia") : t("e.g. Shelf count 12 Nov")} />
          </label>
        </div>
        {valid && (
          <p className="hint">
            {mode === "add" ? `+${pieces} ${unitName(p.base_unit)}. ` : ""}{t("New stock:")}{" "}<strong>{after} {unitName(p.base_unit)}</strong>
            {after > 0 ? ` (${stockBreakdown(p, after)})` : t(" (out of stock: shops cannot order it)")}
          </p>
        )}
        {qty.trim() !== "" && !valid && <p className="error-text">{t("Enter a whole number")}{per > 1 ? ` of ${unitName(unit)}` : ""}.</p>}
        {save.error && <p className="error-text">{save.error instanceof ApiError ? save.error.message : t("Could not save.")}</p>}
        <div className="panel-actions" style={{ justifyContent: "space-between" }}>
          {tracked ? (
            <button type="button" className="linkbtn muted" onClick={() => save.mutate({ mode: "untrack" })} disabled={save.isPending}>
              {t("Stop tracking stock for this product")}</button>
          ) : (
            <span />
          )}
          <button className="btn primary" disabled={!valid || save.isPending}>
            {save.isPending ? t("Saving…") : mode === "add" ? t("Add stock") : t("Save count")}
          </button>
        </div>
      </form>

      <h3 className="section-title" style={{ marginTop: 14 }}>
        {t("Recent stock changes")}</h3>
      {history.data && history.data.history.length === 0 && <p className="hint">{t("No changes yet.")}</p>}
      {history.data && history.data.history.length > 0 && (
        <ul className="change-list">
          {history.data.history.map((h, i) => {
            const q = Number(h.quantity);
            return (
              <li key={i}>
                <div>
                  <strong>{t(MOVE_TEXT[h.kind])}</strong>
                  {h.kind === "SET" ? ` to ${q}` : h.kind !== "UNTRACK" ? ` ${q > 0 ? "+" : ""}${q}` : ""} {h.kind !== "UNTRACK" ? unitName(p.base_unit) : ""}
                  {h.order_number ? ` · ORD-${h.order_number.padStart(6, "0")}` : ""}
                  {h.balance_after !== null ? <span className="cell-sub"> {" "}{t("→ {balance_after} left", { balance_after: Number(h.balance_after) })}</span> : null}
                </div>
                <div className="cell-sub">
                  {fmtFull(h.at)}
                  {h.by ? ` · ${h.by}` : ""}
                  {h.note ? ` · ${h.note}` : ""}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
