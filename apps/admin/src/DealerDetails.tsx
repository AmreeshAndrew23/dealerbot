// A dealer's business details (owner, phone, GSTIN, address, what they distribute) and the
// website sign-ups (leads) that can become dealers. Used by App.tsx.
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorText, type DealerDetail, type Invite, type Profile } from "./api";
import { t, tk, tn, locale } from "@fmcg/i18n";

type Values = Record<keyof Profile, string>;
const KEYS: Array<keyof Profile> = [
  "legal_name", "gstin", "pan", "contact_name", "contact_phone", "alt_phone", "contact_email", "address_line", "city", "district", "state", "pincode",
  "brands", "areas_served", "shop_count", "billing_software", "admin_notes",
];
const toValues = (p: Partial<Profile>): Values => Object.fromEntries(KEYS.map((k) => [k, p[k] == null ? "" : String(p[k])])) as Values;
/** Form text to API body: empty -> null, shop count -> number. */
const toBody = (v: Values) =>
  Object.fromEntries(KEYS.map((k) => [k, k === "shop_count" ? (v[k].trim() ? Number(v[k]) : null) : v[k].trim() || null]));

const SOFTWARE = ["Tally", "Busy", "Marg", "Vyapar", tk("Excel / paper"), tk("Other")];

function Field({ id, label, hint, wide, children }: { id: string; label: ReactNode; hint?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`field${wide ? " wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}
const req = <span className="req">*</span>;

/** The business-details fields, grouped. `required` marks the ones asked for on every new dealer. */
function ProfileFields({ v, set, required }: { v: Values; set: (k: keyof Profile, val: string) => void; required: boolean }) {
  const input = (k: keyof Profile, extra: Record<string, unknown> = {}) => (
    <input id={`p-${k}`} className="input" value={v[k]} onChange={(e) => set(k, e.target.value)} {...extra} />
  );
  return (
    <>
      <h4 className="form-group">{t("Owner / contact person")}</h4>
      <div className="form-grid">
        <Field id="p-contact_name" label={<>{t("Name")}{" "}{required && req}</>}>
          {input("contact_name", { required, minLength: 2, maxLength: 100, autoComplete: "off" })}
        </Field>
        <Field id="p-contact_phone" label={<>{t("Mobile (WhatsApp)")}{" "}{required && req}</>}>
          {input("contact_phone", { required, inputMode: "tel", placeholder: "98765 43210" })}
        </Field>
        <Field id="p-alt_phone" label={t("Second phone")} hint={t("Office, landline or another mobile.")}>
          {input("alt_phone", { inputMode: "tel", placeholder: "044 2345 6789" })}
        </Field>
        <Field id="p-contact_email" label={t("Contact email")} hint={t("Leave empty to use the owner's login email.")}>
          {input("contact_email", { type: "email", maxLength: 200 })}
        </Field>
      </div>

      <h4 className="form-group">{t("Business")}</h4>
      <div className="form-grid">
        <Field id="p-legal_name" label={t("Legal name (as on GST)")}>
          {input("legal_name", { maxLength: 160 })}
        </Field>
        <Field id="p-gstin" label={<>GSTIN {required && req}</>}>
          {input("gstin", { required, maxLength: 20, placeholder: "33ABCDE1234F1Z5", style: { textTransform: "uppercase" } })}
        </Field>
        <Field id="p-pan" label={t("PAN")} hint={t("Leave empty to take it from the GSTIN.")}>
          {input("pan", { maxLength: 12, placeholder: "ABCDE1234F", style: { textTransform: "uppercase" } })}
        </Field>
        <Field id="p-brands" label={t("Companies / brands they distribute")} wide>
          {input("brands", { maxLength: 300, placeholder: t("e.g. Britannia, Parle, HUL") })}
        </Field>
        <Field id="p-areas_served" label={t("Areas / beats served")} wide>
          {input("areas_served", { maxLength: 300, placeholder: t("e.g. Anna Nagar, Ambattur, Avadi") })}
        </Field>
        <Field id="p-shop_count" label={t("Number of shops (about)")}>
          {input("shop_count", { type: "number", min: 0, max: 100000, inputMode: "numeric" })}
        </Field>
        <Field id="p-billing_software" label={t("Billing software")}>
          <select id="p-billing_software" className="input" value={v.billing_software} onChange={(e) => set("billing_software", e.target.value)}>
            <option value="">{t("Not known")}</option>
            {SOFTWARE.map((s) => (
              <option key={s} value={s}>{t(s)}</option>
            ))}
            {v.billing_software && !SOFTWARE.includes(v.billing_software) && <option>{v.billing_software}</option>}
          </select>
        </Field>
      </div>

      <h4 className="form-group">{t("Address")}</h4>
      <div className="form-grid">
        <Field id="p-address_line" label={<>{t("Street address")}{" "}{required && req}</>} wide>
          {input("address_line", { required, minLength: 5, maxLength: 300, autoComplete: "off", placeholder: t("Door no., street, landmark") })}
        </Field>
        <Field id="p-city" label={<>{t("City / town")}{" "}{required && req}</>}>
          {input("city", { required, minLength: 2, maxLength: 80 })}
        </Field>
        <Field id="p-district" label={t("District")}>
          {input("district", { maxLength: 80 })}
        </Field>
        <Field id="p-state" label={t("State")}>
          {input("state", { maxLength: 80 })}
        </Field>
        <Field id="p-pincode" label={<>{t("PIN code")}{" "}{required && req}</>}>
          {input("pincode", { required, pattern: "[1-9][0-9]{2} ?[0-9]{3}", title: t("6-digit PIN code"), inputMode: "numeric", maxLength: 7, placeholder: "600040" })}
        </Field>
      </div>

      <h4 className="form-group">{t("Notes for the App admin team")}</h4>
      <Field id="p-admin_notes" label={t("Notes")} hint={t("Only App admins see this (not the dealer).")}>
        <textarea id="p-admin_notes" className="input" rows={3} maxLength={2000} value={v.admin_notes} onChange={(e) => set("admin_notes", e.target.value)} />
      </Field>
    </>
  );
}

export interface LeadPrefill {
  id: string;
  name: string;
  business: string | null;
  phone: string;
  email: string | null;
  city: string | null;
  message: string | null;
  alt_phone: string | null;
  address_line: string | null;
  pincode: string | null;
  gstin: string | null;
  pan: string | null;
}

/** Add a dealer: name, owner login email, and the business details. Returns the owner invite. */
export function AddDealerForm({
  lead,
  onAdded,
  onCancel,
  title,
}: {
  lead?: LeadPrefill;
  onAdded: (r: { dealer: { id: string; name: string }; invite: Invite }) => void;
  onCancel: () => void;
  title: ReactNode;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(lead?.business ?? "");
  const [email, setEmail] = useState(lead?.email ?? "");
  const [v, setV] = useState<Values>(() =>
    toValues({
      contact_name: lead?.name ?? null,
      contact_phone: lead?.phone ?? null,
      alt_phone: lead?.alt_phone ?? null,
      address_line: lead?.address_line ?? null,
      city: lead?.city ?? null,
      pincode: lead?.pincode ?? null,
      gstin: lead?.gstin ?? null,
      pan: lead?.pan ?? null,
      state: "Tamil Nadu",
      admin_notes: lead?.message ?? null,
    }),
  );
  const add = useMutation({
    mutationFn: () =>
      api<{ dealer: { id: string; name: string }; invite: Invite }>("/dealers", {
        method: "POST",
        body: { name, owner_email: email, ...toBody(v), ...(lead ? { lead_id: lead.id } : {}) },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["dealers"] });
      void qc.invalidateQueries({ queryKey: ["leads"] });
      onAdded(r);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };
  return (
    <form className="panel-body" onSubmit={submit}>
      {title}
      <p className="muted">
        {tn("Fields with {req} are needed. The owner gets a one-time link to choose their password; they then add their staff, products and shops.", { req })}</p>
      {lead && (
        <div className="lead-note">
          {t("From a website sign-up by")}{" "}<strong>{lead.name}</strong>{t(". Check the details with them before adding.")}</div>
      )}
      <h4 className="form-group">{t("Dealer")}</h4>
      <div className="form-grid">
        <Field id="dn" label={<>{tn("Dealer / business name {req}", { req })}</>} hint={t("What their staff and shops will see.")}>
          <input id="dn" className="input" required minLength={2} maxLength={100} placeholder={t("e.g. Sri Murugan Agencies")} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="de" label={<>{tn("Owner's login email {req}", { req })}</>} hint={t("They sign in to the staff dashboard with this email.")}>
          <input id="de" className="input" type="email" required placeholder={t("owner@example.com")} value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
      </div>
      <ProfileFields v={v} set={(k, val) => setV({ ...v, [k]: val })} required />
      {add.error && (
        <p className="error-text" role="alert">
          {errorText(add.error)}
        </p>
      )}
      <div className="actions sticky-actions">
        <button className="btn primary" disabled={add.isPending}>
          {add.isPending ? t("Adding…") : t("Add dealer")}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t("Cancel")}</button>
      </div>
    </form>
  );
}

/** The business details on a dealer's page, with Edit. */
export function BusinessDetails({ dealer, onDone }: { dealer: DealerDetail; onDone: (d: DealerDetail) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<Values>(() => toValues(dealer));
  const save = useMutation({
    mutationFn: () => api<DealerDetail>(`/dealers/${dealer.id}`, { method: "PATCH", body: toBody(v) }),
    onSuccess: (d) => {
      onDone(d);
      setEditing(false);
    },
  });
  const rows: Array<[string, ReactNode]> = [
    [t("Contact"), [dealer.contact_name, dealer.contact_phone].filter(Boolean).join(" · ") || null],
    [t("Second phone"), dealer.alt_phone],
    [t("Email"), dealer.contact_email],
    [t("Legal name"), dealer.legal_name],
    ["GSTIN", dealer.gstin],
    ["PAN", dealer.pan],
    [t("Address"), [dealer.address_line, dealer.city, dealer.district, dealer.state, dealer.pincode].filter(Boolean).join(", ") || null],
    [t("Distributes"), dealer.brands],
    [t("Areas"), dealer.areas_served],
    [t("Shops (about)"), dealer.shop_count == null ? null : String(dealer.shop_count)],
    [t("Billing software"), dealer.billing_software],
    [t("Notes"), dealer.admin_notes],
  ];
  const missing = rows.filter(([, val]) => !val).length;
  return (
    <section className="block">
      <div className="block-head">
        <h3>{t("Business details")}</h3>
        {!editing && (
          <button
            className="btn small"
            onClick={() => {
              setV(toValues(dealer));
              setEditing(true);
            }}
          >
            {missing === rows.length ? t("Add details") : t("Edit")}
          </button>
        )}
      </div>
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <ProfileFields v={v} set={(k, val) => setV({ ...v, [k]: val })} required={false} />
          {save.error && (
            <p className="error-text" role="alert">
              {errorText(save.error)}
            </p>
          )}
          <div className="actions">
            <button className="btn primary" disabled={save.isPending}>
              {save.isPending ? t("Saving…") : t("Save details")}
            </button>
            <button type="button" className="btn" onClick={() => setEditing(false)}>
              {t("Cancel")}</button>
          </div>
        </form>
      ) : (
        <>
          {missing < rows.length && (
            <dl className="details">
              {rows
                .filter(([, val]) => val)
                .map(([k, val]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{val}</dd>
                  </div>
                ))}
            </dl>
          )}
          {missing > 0 && (
            <p className="details-missing">
              <strong>{t("Not added yet:")}</strong>{" "}
              {rows
                .filter(([, val]) => !val)
                .map(([k]) => k)
                .join(", ")}
            </p>
          )}
        </>
      )}
    </section>
  );
}

// ---------- website sign-ups ----------
export interface Lead extends LeadPrefill {
  kind: "dealer" | "shop";
  status: "new" | "contacted" | "added" | "closed";
  created_at: string;
  tenant_id: string | null;
  dealer_name: string | null;
}

const STATUS_LABEL: Record<Lead["status"], string> = { new: tk("New"), contacted: tk("Contacted"), added: tk("Added as dealer"), closed: tk("Closed") };
const when = (s: string) => new Date(s).toLocaleString(locale(), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function useLeads() {
  return useQuery({ queryKey: ["leads"], queryFn: () => api<{ leads: Lead[] }>("/leads"), refetchInterval: 60_000 });
}

export function Leads({ onAddDealer, onOpenDealer, title }: { onAddDealer: (l: Lead) => void; onOpenDealer: (id: string) => void; title: ReactNode }) {
  const qc = useQueryClient();
  const q = useLeads();
  const [show, setShow] = useState<"open" | "all">("open");
  const mark = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "new" | "contacted" | "closed" }) => api(`/leads/${id}`, { method: "PATCH", body: { status } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["leads"] }),
  });
  const leads = (q.data?.leads ?? []).filter((l) => show === "all" || l.status === "new" || l.status === "contacted");
  return (
    <div className="panel-body">
      {title}
      <p className="muted">{t("People who filled in the form on the OrderHippo website. Call or WhatsApp them, then add dealers from here.")}</p>
      <div className="chips" role="group" aria-label={t("Show")}>
        <button className="chip" aria-pressed={show === "open"} onClick={() => setShow("open")}>
          {t("To follow up")}</button>
        <button className="chip" aria-pressed={show === "all"} onClick={() => setShow("all")}>
          {t("All")}</button>
      </div>
      {q.isPending && <p className="note">{t("Loading…")}</p>}
      {q.error && <p className="error-text">{errorText(q.error)}</p>}
      {q.data && leads.length === 0 && <p className="note">{show === "open" ? t("No sign-ups waiting. New ones from the website appear here.") : t("No sign-ups yet.")}</p>}
      <ul className="lead-list">
        {leads.map((l) => (
          <li key={l.id} className={`lead ${l.status}`}>
            <div className="lead-top">
              <span className={`kind ${l.kind}`}>{l.kind === "dealer" ? t("Dealer") : t("Shop")}</span>
              <strong>{l.business || l.name}</strong>
              <span className="muted small">{when(l.created_at)}</span>
              <span className={`lead-status ${l.status}`}>{t(STATUS_LABEL[l.status])}</span>
            </div>
            <div className="lead-who">
              {l.business && <span>{l.name}</span>}
              <a href={`https://wa.me/${l.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">
                {l.phone}
              </a>
              {l.email && <a href={`mailto:${l.email}`}>{l.email}</a>}
              {l.alt_phone && <span>{l.alt_phone}</span>}
              {l.city && <span>{l.city}</span>}
            </div>
            {(l.address_line || l.gstin || l.pan) && (
              <div className="lead-who">
                {l.address_line && <span>{[l.address_line, l.pincode].filter(Boolean).join(" - ")}</span>}
                {l.gstin && <span>{t("GSTIN {gstin}", { gstin: l.gstin })}</span>}
                {l.pan && <span>{t("PAN {pan}", { pan: l.pan })}</span>}
              </div>
            )}
            {l.message && <p className="lead-msg">{l.message}</p>}
            <div className="actions">
              {l.status === "added" && l.tenant_id ? (
                <button className="btn small" onClick={() => onOpenDealer(l.tenant_id!)}>
                  {t("Open {dealer_name}", { dealer_name: l.dealer_name })}
                </button>
              ) : (
                <>
                  {l.kind === "dealer" && (
                    <button className="btn small primary" onClick={() => onAddDealer(l)}>
                      {t("Add as dealer")}</button>
                  )}
                  {l.status === "new" && (
                    <button className="btn small" onClick={() => mark.mutate({ id: l.id, status: "contacted" })}>
                      {t("Mark contacted")}</button>
                  )}
                  {l.status !== "closed" ? (
                    <button className="btn small ghost" onClick={() => mark.mutate({ id: l.id, status: "closed" })}>
                      {t("Close")}</button>
                  ) : (
                    <button className="btn small ghost" onClick={() => mark.mutate({ id: l.id, status: "new" })}>
                      {t("Reopen")}</button>
                  )}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
