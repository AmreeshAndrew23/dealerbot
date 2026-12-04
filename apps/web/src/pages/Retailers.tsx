import { useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Retailer, type RetailerDraft, type UnknownSender } from "../api";
import { fmtAgo, fmtFull, fmtPhone } from "../format";
import { useMe } from "../auth";
import { Icon } from "../icons";
import { ShopUpload } from "./ShopUpload";
import { t } from "@fmcg/i18n";

type Filter = "active" | "missing" | "inactive" | "all";

/** A connected shop without the details every new shop now gives (owner, address, city, PIN, GSTIN, PAN). */
export const detailsMissing = (r: Retailer) => r.active && (!r.contact_name || !r.address_line || !r.city || !r.pincode || !r.gstin || !r.pan);
type Panel = { kind: "add"; phone?: string; contact?: string } | { kind: "edit"; retailer: Retailer } | { kind: "upload" } | null;

/**
 * The shops this distributor serves and the phone number each orders from. Only an active number
 * listed here gets the price list and the order assistant; any other number is told it is not connected.
 * Editing a retailer also gives them access to the customer app (an access code, shown once).
 */
export function RetailersPage() {
  const me = useMe();
  const canEdit = me.permissions.includes("contacts.authorise");
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["retailers"], queryFn: () => api<{ retailers: Retailer[] }>("/v1/retailers") });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["retailers"] });
    qc.invalidateQueries({ queryKey: ["unknown-senders"] });
  };

  const [panel, setPanel] = useState<Panel>(null);
  const [q, setQ] = useState("");
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<Filter>(params.get("show") === "missing" ? "missing" : "active");
  // "Quiet longest" puts the shops that stopped ordering first (never ordered last).
  const [sort, setSort] = useState<"name" | "quiet">("name");
  const [notice, setNotice] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const open = (p: Panel) => {
    setPanel(p);
    setNotice(null);
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const toggle = useMutation({
    mutationFn: (r: Retailer) => api<Retailer>(`/v1/retailers/${r.id}`, { method: "PATCH", body: { active: !r.active } }),
    onSuccess: (r) => setNotice(r.active ? t("{shop_name} is connected again.", { shop_name: r.shop_name }) : t("{shop_name} is disconnected. {phone} will be told it is not connected.", { shop_name: r.shop_name, phone: fmtPhone(r.phone) })),
    onSettled: refresh,
  });

  const retailers = list.data?.retailers ?? [];
  const counts = {
    active: retailers.filter((r) => r.active).length,
    missing: retailers.filter(detailsMissing).length,
    inactive: retailers.filter((r) => !r.active).length,
    all: retailers.length,
  };
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const digits = q.replace(/\D/g, "");
    const found = retailers.filter((r) => {
      if (filter === "active" && !r.active) return false;
      if (filter === "inactive" && r.active) return false;
      if (filter === "missing" && !detailsMissing(r)) return false;
      if (digits.length >= 4 && r.phone.replace(/\D/g, "").includes(digits)) return true;
      const hay = [r.shop_name, r.contact_name ?? "", r.area ?? "", r.phone].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    if (sort === "name") return found;
    const tv = (r: Retailer) => (r.last_order_at ? Date.parse(r.last_order_at) : Infinity);
    return [...found].sort((a, b) => tv(a) - tv(b));
  }, [retailers, q, filter, sort]);

  return (
    <div className="page" ref={top}>
      <div className="page-head">
        <div>
          <h1>{t("Shops")}</h1>
          <p className="sub">
            {t("Only these numbers get your price list and can order. To let a shop order in the customer app, open it here and create an access code.")}</p>
        </div>
        <div className="head-actions">
          {canEdit && (
            <button className="btn" onClick={() => open({ kind: "upload" })}>
              <Icon name="upload" size={16} /> {" "}{t("Bulk upload")}</button>
          )}
          {canEdit && (
            <button className="btn primary" onClick={() => open({ kind: "add" })}>
              <Icon name="plus" size={16} /> {" "}{t("Add shop")}</button>
          )}
        </div>
      </div>

      {notice && (
        <div className="banner info" role="status" style={{ marginBottom: 12 }}>
          {notice}
        </div>
      )}
      {toggle.error && <p className="error-text">{toggle.error instanceof ApiError ? toggle.error.message : t("Could not save the change.")}</p>}

      {panel?.kind === "upload" && (
        <ShopUpload
          onClose={() => setPanel(null)}
          onDone={(m) => {
            setPanel(null);
            setNotice(m);
            refresh();
          }}
        />
      )}
      {panel?.kind === "add" && (
        <RetailerForm
          key={panel.phone ?? "new"}
          prefill={{ phone: panel.phone, contact: panel.contact }}
          onClose={() => setPanel(null)}
          onSaved={(r) => {
            setPanel(null);
            setNotice(t("{shop_name} added. {phone} can now order. Send them an app code to order in the app.", { shop_name: r.shop_name, phone: fmtPhone(r.phone) }));
            refresh();
          }}
        />
      )}
      {panel?.kind === "edit" && (
        <RetailerForm
          key={panel.retailer.id}
          retailer={panel.retailer}
          onChanged={refresh}
          onDisconnect={
            panel.retailer.active
              ? () => {
                  setPanel(null);
                  toggle.mutate(panel.retailer);
                }
              : undefined
          }
          onClose={() => setPanel(null)}
          onSaved={(r) => {
            setPanel(null);
            setNotice(`${r.shop_name} saved.`);
            refresh();
          }}
        />
      )}

      <UnknownSenders canEdit={canEdit} onAdd={(u) => open({ kind: "add", phone: u.phone, contact: u.profile_name ?? undefined })} onNotice={setNotice} />

      <div className="toolbar">
        <div className="search">
          <Icon name="search" size={16} />
          <input className="input" type="search" placeholder={t("Search shop, person, area or number")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Search shops")} />
        </div>
        <label className="sort">
          <span className="sr-only">{t("Sort")}</span>
          <select className="select" value={sort} onChange={(e) => setSort(e.target.value as "name" | "quiet")}>
            <option value="name">{t("Sort: name")}</option>
            <option value="quiet">{t("Sort: quiet longest")}</option>
          </select>
        </label>
        <div className="seg" role="group" aria-label={t("Show")}>
          {(["active", "missing", "inactive", "all"] as const)
            .filter((f) => f !== "missing" || counts.missing > 0 || filter === "missing")
            .map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === "active" ? t("Connected") : f === "missing" ? t("Details missing") : f === "inactive" ? t("Disconnected") : t("All")} <span className="seg-n">{counts[f]}</span>
              </button>
            ))}
        </div>
      </div>

      <div className="card">
        <table className="table stack">
          <thead>
            <tr>
              <th>{t("Shop")}</th>
              <th>{t("Phone")}</th>
              <th>{t("Area")}</th>
              <th>{t("Status")}</th>
              <th className="num">{t("Last order")}</th>
              <th>{canEdit ? <span className="sr-only">{t("Actions")}</span> : null}</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={6} className="cell-sub">
                  {t("Loading…")}</td>
              </tr>
            )}
            {list.error && (
              <tr>
                <td colSpan={6} className="error-text">
                  {t("Could not load shops.")}</td>
              </tr>
            )}
            {list.data && !shown.length && (
              <tr>
                <td colSpan={6}>
                  <div className="empty">
                    {retailers.length
                      ? t("No shop matches.")
                      : canEdit
                        ? t("No shops yet. Add each shop with the phone number it orders from.")
                        : t("No shops yet. An owner or operator can add them.")}
                  </div>
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.id} className={`${r.active ? "" : "row-hidden"}${canEdit ? " clickable" : ""}`} onClick={canEdit ? () => open({ kind: "edit", retailer: r }) : undefined}>
                <td>
                  <div className="cell-title">{r.shop_name}</div>
                  {r.contact_name && <div className="cell-sub">{r.contact_name}</div>}
                  {r.address_line && <div className="cell-sub one-line">{[r.address_line, r.pincode].filter(Boolean).join(", ")}</div>}
                  {r.notes && <div className="cell-sub">{r.notes}</div>}
                </td>
                <td>
                  <span className="stack-label">{t("Phone")}{" "}</span>
                  {fmtPhone(r.phone)}
                </td>
                <td>
                  <span className="stack-label">{t("Area")}{" "}</span>
                  {r.area || r.city ? [r.area, r.city].filter(Boolean).join(", ") : <span className="cell-sub">-</span>}
                </td>
                <td>
                  <span className="stack-label">{t("Status")}{" "}</span>
                  <div className="badge-stack">
                    {!r.active ? (
                      <span className="badge neutral">{t("Disconnected")}</span>
                    ) : r.app_access ? (
                      <span className="badge bot">{t("On the app")}</span>
                    ) : (
                      <span className="badge neutral">{t("No app code yet")}</span>
                    )}
                    {detailsMissing(r) && (
                      <span className="badge warn" title={t("Owner, address, city, PIN, GSTIN or PAN missing. Edit to add them.")}>
                        {t("Details missing")}</span>
                    )}
                  </div>
                </td>
                <td className="num">
                  <span className="stack-label">{t("Last order")}{" "}</span>
                  {r.last_order_at ? (
                    <span className={quiet(r.last_order_at) ? "quiet" : ""} title={fmtFull(r.last_order_at)}>
                      {fmtAgo(r.last_order_at)}
                    </span>
                  ) : (
                    <span className="cell-sub">{t("never")}</span>
                  )}
                  <div className="cell-sub">
                    {r.orders} {" "}{t("order")}{r.orders === 1 ? "" : "s"}
                  </div>
                </td>
                <td>
                  {canEdit && (
                    <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                      {r.active && !r.app_access && (
                        <button className="btn small primary" onClick={() => open({ kind: "edit", retailer: r })} title={t("Make an access code for the customer app and send it on WhatsApp")}>
                          {t("App code")}</button>
                      )}
                      {!r.active && (
                        <button className="btn small primary" disabled={toggle.isPending} onClick={() => toggle.mutate(r)}>
                          {t("Connect")}</button>
                      )}
                      <button className="btn small" onClick={() => open({ kind: "edit", retailer: r })}>
                        {t("Edit")}</button>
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

/** No order for 7 days or more. */
const quiet = (iso: string) => Date.now() - Date.parse(iso) >= 7 * 86_400_000;

/** Customer app access for one retailer: create a code (shown once, with a message to pass on) or remove access. */
function AppAccess({ retailer, onChanged }: { retailer: Retailer; onChanged?: () => void }) {
  const me = useMe();
  const [access, setAccess] = useState({ on: retailer.app_access, at: retailer.app_code_set_at });
  const [issued, setIssued] = useState<{ code: string; app_url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useMutation({
    mutationFn: () => api<{ code: string; app_url: string; retailer: Retailer }>(`/v1/retailers/${retailer.id}/app-code`, { method: "POST", body: {} }),
    onSuccess: (r) => {
      setIssued({ code: r.code, app_url: r.app_url });
      setAccess({ on: true, at: r.retailer.app_code_set_at });
      setCopied(false);
      onChanged?.();
    },
  });
  const remove = useMutation({
    mutationFn: () => api<Retailer>(`/v1/retailers/${retailer.id}/app-code`, { method: "DELETE" }),
    onSuccess: () => {
      setIssued(null);
      setAccess({ on: false, at: null });
      onChanged?.();
    },
  });
  const message = issued
    ? `Order from ${me.tenant?.name ?? "us"} in our app:\n${issued.app_url}\nPhone number: ${fmtPhone(retailer.phone)}\nAccess code: ${issued.code}`
    : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const err = create.error ?? remove.error;
  return (
    <div className="app-access">
      <div className="app-access-head">
        <div>
          <strong>{t("Customer app")}</strong>
          <div className="hint">
            {access.on
              ? `Can sign in with ${fmtPhone(retailer.phone)} and the access code${access.at ? ` created ${fmtFull(access.at)}` : ""}.`
              : t("No access yet. Create a code so this shop can chat and order in the app.")}
            {!retailer.active && t(" This shop is disconnected, so it cannot sign in until you connect it again.")}
          </div>
        </div>
        <div className="row-actions">
          <button type="button" className="btn small" disabled={create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? t("Creating…") : access.on ? t("Create new code") : t("Create access code")}
          </button>
          {access.on && (
            <button type="button" className="btn small danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t("Remove access")}</button>
          )}
        </div>
      </div>
      {issued && (
        <div className="banner info app-access-code" role="status">
          <div>
            {t("Access code")}{" "}<strong className="code">{issued.code}</strong>{t(". It is shown only now: send it to the shop. A new code signs out phones that used the old one.")}</div>
          <textarea className="textarea" readOnly rows={4} value={message} aria-label={t("Message to send to the shop")} onFocus={(e) => e.currentTarget.select()} />
          <div>
            <button type="button" className="btn small" onClick={copy}>
              {copied ? t("Copied") : t("Copy message")}
            </button>
          </div>
        </div>
      )}
      {err && <p className="error-text">{err instanceof ApiError ? err.message : t("Could not change app access.")}</p>}
    </div>
  );
}

function RetailerForm({
  retailer,
  prefill,
  onClose,
  onSaved,
  onChanged,
  onDisconnect,
}: {
  retailer?: Retailer;
  onDisconnect?: () => void;
  prefill?: { phone?: string; contact?: string };
  onClose: () => void;
  onSaved: (r: Retailer) => void;
  onChanged?: () => void;
}) {
  const [shop, setShop] = useState(retailer?.shop_name ?? "");
  const [contact, setContact] = useState(retailer?.contact_name ?? prefill?.contact ?? "");
  const [phone, setPhone] = useState(retailer?.phone ?? prefill?.phone ?? "");
  const [area, setArea] = useState(retailer?.area ?? "");
  const [notes, setNotes] = useState(retailer?.notes ?? "");
  const [altPhone, setAltPhone] = useState(retailer?.alt_phone ?? "");
  const [address, setAddress] = useState(retailer?.address_line ?? "");
  const [pincode, setPincode] = useState(retailer?.pincode ?? "");
  const [gstin, setGstin] = useState(retailer?.gstin ?? "");
  const [city, setCity] = useState(retailer?.city ?? "");
  const [pan, setPan] = useState(retailer?.pan ?? "");
  // New shops need owner, address, city, PIN and GSTIN (PAN comes from the GSTIN); older shops are filled in when edited.
  const isNew = !retailer;

  const save = useMutation({
    mutationFn: () => {
      const body: RetailerDraft = { shop_name: shop, contact_name: contact, phone, area, notes, alt_phone: altPhone, address_line: address, city, pincode, gstin, pan };
      return retailer
        ? api<Retailer>(`/v1/retailers/${retailer.id}`, { method: "PATCH", body })
        : api<Retailer>("/v1/retailers", { method: "POST", body: { ...body, active: true } });
    },
    onSuccess: onSaved,
  });

  const fieldErr = (f: string) => {
    const e = save.error;
    if (!(e instanceof ApiError)) return null;
    if (e.code === "PHONE_EXISTS" && f === "phone") return e.message;
    const hit = (e.details.fields as Array<{ path: string; message: string }> | undefined)?.find((x) => x.path.split(".")[0] === f);
    return hit ? hit.message : null;
  };
  const anyFieldErr = ["shop_name", "contact_name", "phone", "area", "notes", "alt_phone", "address_line", "city", "pincode", "gstin", "pan"].some((f) => fieldErr(f));
  const Err = ({ f }: { f: string }) => {
    const m = fieldErr(f);
    return m ? <span className="error-text">{m}</span> : null;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <form className="card card-pad panel" onSubmit={submit} aria-label={retailer ? `Edit ${retailer.shop_name}` : t("Add shop")}>
      <div className="panel-head">
        <h2>{retailer ? `Edit ${retailer.shop_name}` : t("Add shop")}</h2>
        <button type="button" className="btn small" onClick={onClose} aria-label={t("Close")}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="form-grid">
        <h3 className="form-section span-2">{t("Shop and contact")}</h3>
        <div className="field">
          <label htmlFor="r-shop">{t("Shop name")}</label>
          <input id="r-shop" className="input" required value={shop} onChange={(e) => setShop(e.target.value)} placeholder={t("Murugan Stores")} />
          <span className="hint">{t("Printed on the shop's order copy.")}</span>
          <Err f="shop_name" />
        </div>
        <div className="field">
          <label htmlFor="r-phone">{t("Phone number")}</label>
          <input id="r-phone" className="input" required inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" />
          <span className="hint">{t("The number they order from (WhatsApp and app sign-in). 10-digit Indian mobile, or with country code (+1…).")}</span>
          <Err f="phone" />
        </div>
        <div className="field">
          <label htmlFor="r-contact">{t("Owner / contact person")}{isNew ? "" : t(" (optional)")}</label>
          <input id="r-contact" className="input" required={isNew} minLength={2} value={contact} onChange={(e) => setContact(e.target.value)} placeholder={t("Murugan anna")} />
          <span className="hint">{t("The assistant greets them by this name.")}</span>
          <Err f="contact_name" />
        </div>
        <div className="field">
          <label htmlFor="r-alt">{t("Second phone (optional)")}</label>
          <input id="r-alt" className="input" inputMode="tel" value={altPhone} onChange={(e) => setAltPhone(e.target.value)} placeholder={t("Another mobile or landline")} />
          <span className="hint">{t("For calls only. Orders come from the phone number above.")}</span>
          <Err f="alt_phone" />
        </div>
        <h3 className="form-section span-2">{t("Address")}</h3>
        <div className="field span-2">
          <label htmlFor="r-address">{t("Shop address")}{isNew ? "" : t(" (optional)")}</label>
          <input id="r-address" className="input" required={isNew} minLength={5} maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t("Door no., street, landmark")} />
          <Err f="address_line" />
        </div>
        <div className="field">
          <label htmlFor="r-city">{t("City / town")}{isNew ? "" : t(" (optional)")}</label>
          <input id="r-city" className="input" required={isNew} minLength={2} maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} placeholder={t("Chennai")} />
          <Err f="city" />
        </div>
        <div className="field">
          <label htmlFor="r-pin">{t("PIN code")}{isNew ? "" : t(" (optional)")}</label>
          <input id="r-pin" className="input" required={isNew} pattern="[1-9][0-9]{2} ?[0-9]{3}" title={t("6-digit PIN code")} inputMode="numeric" maxLength={7} value={pincode} onChange={(e) => setPincode(e.target.value)} placeholder="600017" />
          <Err f="pincode" />
        </div>
        <div className="field span-2">
          <label htmlFor="r-area">{t("Area / route (optional)")}</label>
          <input id="r-area" className="input" value={area} onChange={(e) => setArea(e.target.value)} placeholder={t("T Nagar")} />
          <Err f="area" />
        </div>
        <h3 className="form-section span-2">{t("Tax details")}</h3>
        <div className="field">
          <label htmlFor="r-gstin">GSTIN{isNew ? "" : t(" (optional)")}</label>
          <input id="r-gstin" className="input" required={isNew} maxLength={20} style={{ textTransform: "uppercase" }} value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder={t("33ABCDE1234F1Z5")} />
          <Err f="gstin" />
        </div>
        <div className="field">
          <label htmlFor="r-pan">{t("PAN")}</label>
          <input id="r-pan" className="input" maxLength={12} style={{ textTransform: "uppercase" }} value={pan} onChange={(e) => setPan(e.target.value)} placeholder={t("ABCDE1234F")} />
          <span className="hint">{t("Leave empty to take it from the GSTIN.")}</span>
          <Err f="pan" />
        </div>
        <h3 className="form-section span-2">{t("For your staff")}</h3>
        <div className="field span-2">
          <label htmlFor="r-notes">{t("Notes (optional, staff only)")}</label>
          <input id="r-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("Credit 7 days, delivery Tuesday")} />
          <Err f="notes" />
        </div>
      </div>
      {retailer && <AppAccess retailer={retailer} onChanged={onChanged} />}
      {save.error && !anyFieldErr && <p className="error-text">{save.error instanceof ApiError ? save.error.message : t("Could not save the shop.")}</p>}
      <div className="panel-actions">
        {onDisconnect && (
          <button
            type="button"
            className="btn danger push-left"
            title={t("The shop stops getting your price list and cannot order. Nothing is deleted; connect it again any time.")}
            onClick={() => {
              if (window.confirm(t("Disconnect {shop_name}? They cannot order until you connect them again.", { shop_name: retailer?.shop_name }))) onDisconnect();
            }}
          >
            {t("Disconnect shop")}</button>
        )}
        <button type="button" className="btn" onClick={onClose}>
          {t("Cancel")}</button>
        <button className="btn primary" disabled={save.isPending}>
          {save.isPending ? t("Saving…") : retailer ? t("Save") : t("Add shop")}
        </button>
      </div>
    </form>
  );
}

/** Numbers that messaged but are not connected: they only got "not connected", so staff may want to add them. */
function UnknownSenders({ canEdit, onAdd, onNotice }: { canEdit: boolean; onAdd: (u: UnknownSender) => void; onNotice: (m: string) => void }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["unknown-senders"], queryFn: () => api<{ senders: UnknownSender[] }>("/v1/retailers/unknown-senders"), refetchInterval: 30_000 });
  const dismiss = useMutation({
    mutationFn: (u: UnknownSender) => api(`/v1/retailers/unknown-senders/${encodeURIComponent(u.phone)}`, { method: "DELETE" }),
    onSuccess: (_r, u) => onNotice(t("{phone} removed from the list.", { phone: fmtPhone(u.phone) })),
    onSettled: () => qc.invalidateQueries({ queryKey: ["unknown-senders"] }),
  });
  const senders = list.data?.senders ?? [];
  if (!senders.length) return null;
  return (
    <section className="card" style={{ marginBottom: 16 }} aria-label={t("Numbers that tried to order")}>
      <div className="card-pad" style={{ paddingBottom: 8 }}>
        <h2 style={{ margin: 0, fontSize: 15 }}>{t("Tried to order ({length})", { length: senders.length })}</h2>
        <p className="cell-sub" style={{ margin: "4px 0 0" }}>{t("These numbers messaged but are not connected, so they only got \"this number is not connected\".")}</p>
      </div>
      <div className="unknown-list">
        {senders.map((u) => (
          <div className="unknown-row" key={u.phone}>
            <div className="who">
              <div style={{ fontWeight: 600 }}>
                {fmtPhone(u.phone)}
                {u.profile_name ? <span className="cell-sub"> · {u.profile_name}</span> : null}
              </div>
              {u.last_text && <div className="said">"{u.last_text}"</div>}
              <div className="cell-sub">
                {u.reason === "retailer_inactive" ? `Disconnected retailer ${u.shop_name ?? ""} · ` : ""}
                {u.attempts} {" "}{t("message")}{u.attempts === 1 ? "" : "s"} {" "}{t("· last")}{" "}{fmtFull(u.last_at)}
              </div>
            </div>
            {canEdit && (
              <div className="row-actions">
                {u.reason === "not_a_retailer" ? (
                  <button className="btn small primary" onClick={() => onAdd(u)}>
                    {t("Add as retailer")}</button>
                ) : (
                  <span className="cell-sub">{t("Connect it from the Disconnected list below")}</span>
                )}
                <button className="btn small" disabled={dismiss.isPending} onClick={() => dismiss.mutate(u)}>
                  {t("Dismiss")}</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
