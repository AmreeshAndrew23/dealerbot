// Many shops at once from Excel: preview first, nothing saved until Save. Matched by phone.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { fmtPhone } from "../format";
import { Icon } from "../icons";

interface ShopImport {
  applied: boolean;
  counts: { create: number; update: number; unchanged: number; skipped: number };
  items: Array<{ phone: string; name: string; action: "create" | "update" | "unchanged"; changes: Record<string, { from: unknown; to: unknown }> }>;
  errors: Array<{ line: number; message: string }>;
}

const FIELD: Record<string, string> = { shop_name: "Shop", contact_name: "Contact", phone: "Phone", area: "Area", notes: "Notes", alt_phone: "Second phone", address_line: "Address", city: "City", pincode: "PIN", gstin: "GSTIN", pan: "PAN", active: "Active" };
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "empty" : typeof v === "boolean" ? (v ? "yes" : "no") : String(v));

export function ShopUpload({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<ShopImport | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const guide = useQuery({
    queryKey: ["retailer-template-columns"],
    queryFn: () => api<{ columns: Array<{ head: string; required: boolean; help: string; example: string }> }>("/v1/retailers/template-columns"),
    staleTime: Infinity,
  });
  const run = useMutation({
    mutationFn: (dry_run: boolean) => api<ShopImport>("/v1/retailers/import", { method: "POST", body: { csv: file!.text, dry_run } }),
    onSuccess: (r) => {
      if (r.applied) onDone(`Shops saved: ${r.counts.create} new, ${r.counts.update} changed. To let a shop order in the app, open it and create an app code.`);
      else setPreview(r);
    },
  });
  const pick = async (f: File | undefined) => {
    setPreview(null);
    setReadErr(null);
    run.reset();
    if (!f) return setFile(null);
    if (f.size > 900_000) return setReadErr("This file is larger than 900 KB. Split it into smaller files.");
    const text = await f.text();
    if (text.includes("�")) setReadErr("Some characters could not be read. In Excel, save as “CSV UTF-8 (Comma delimited)” so Tamil names stay correct.");
    setFile({ name: f.name, text });
  };
  const changes = preview?.items.filter((i) => i.action !== "unchanged") ?? [];
  const total = (preview?.counts.create ?? 0) + (preview?.counts.update ?? 0);

  return (
    <div className="card card-pad panel">
      <div className="panel-head">
        <h2>Bulk upload: shops</h2>
        <button type="button" className="btn small" onClick={onClose} aria-label="Close">
          <Icon name="close" size={16} />
        </button>
      </div>
      <ol className="steps">
        <li>
          <strong>Get the sheet:</strong>{" "}
          <a href="/v1/retailers/template.csv" download>
            download the template
          </a>
          .
        </li>
        <li>
          <strong>Fill it in Excel</strong>, one row per shop. Shop name and phone are required. Rows whose shop name starts with <code>EXAMPLE</code> are skipped.
        </li>
        <li>
          <strong>Save as “CSV UTF-8 (Comma delimited)”</strong> so Tamil names stay correct.
        </li>
        <li>
          <strong>Upload it below</strong> and check the preview. Nothing is saved until you press Save.
        </li>
      </ol>
      <button type="button" className="linkbtn guide-toggle" onClick={() => setShowGuide(!showGuide)} aria-expanded={showGuide}>
        {showGuide ? "Hide" : "Show"} what each column means
      </button>
      {showGuide && guide.data && (
        <table className="table guide">
          <thead>
            <tr>
              <th>Column</th>
              <th>What to enter</th>
              <th>Example</th>
            </tr>
          </thead>
          <tbody>
            {guide.data.columns.map((c) => (
              <tr key={c.head}>
                <td>
                  <strong>{c.head}</strong>
                  {c.required && <span className="req"> required</span>}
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
        Shops are matched by <strong>phone</strong>: a new phone adds a shop, a phone you already have updates it. A shop that also buys from other dealers is fine: each dealer keeps its own record.
      </p>
      <div className="upload-row">
        <input type="file" accept=".csv,text/csv" aria-label="Shop list CSV" onChange={(e) => void pick(e.target.files?.[0])} />
      </div>
      {readErr && <p className="error-text">{readErr}</p>}
      {!preview && (
        <div className="panel-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!file || run.isPending} onClick={() => run.mutate(true)}>
            {run.isPending ? "Checking…" : "Check file"}
          </button>
        </div>
      )}
      {run.error && <p className="error-text">{run.error instanceof ApiError ? run.error.message : "Could not read the file."}</p>}
      {preview && (
        <div className="preview">
          <div className="preview-counts">
            <span className="badge ok">{preview.counts.create} new</span>
            <span className="badge bot">{preview.counts.update} changed</span>
            <span className="badge neutral">{preview.counts.unchanged} unchanged</span>
            {preview.counts.skipped > 0 && <span className="badge neutral">{preview.counts.skipped} example rows skipped</span>}
            {preview.errors.length > 0 && <span className="badge bad">{preview.errors.length} with errors</span>}
          </div>
          {preview.errors.length > 0 && (
            <div className="banner bad" role="alert">
              <div>
                <strong>Nothing has been saved.</strong> Fix these rows in the file and upload it again:
                <ul className="err-list">
                  {preview.errors.slice(0, 50).map((e, i) => (
                    <li key={i}>
                      Line {e.line}: {e.message}
                    </li>
                  ))}
                  {preview.errors.length > 50 && <li>…and {preview.errors.length - 50} more</li>}
                </ul>
              </div>
            </div>
          )}
          {changes.length > 0 && (
            <ul className="change-list">
              {changes.slice(0, 200).map((c) => (
                <li key={c.phone}>
                  <div>
                    <span className={`badge ${c.action === "create" ? "ok" : "bot"}`}>{c.action === "create" ? "New" : "Changed"}</span> <strong>{c.name}</strong>{" "}
                    <span className="cell-sub">{fmtPhone(c.phone)}</span>
                  </div>
                  {c.action === "update" && (
                    <div className="cell-sub">
                      {Object.entries(c.changes).map(([f, v]) => (
                        <div key={f}>
                          {FIELD[f] ?? f}: {show(v.from)} → <strong>{show(v.to)}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
              {changes.length > 200 && <li className="cell-sub">…and {changes.length - 200} more</li>}
            </ul>
          )}
          {preview.errors.length === 0 && total === 0 && <p className="hint">Every shop in this file is already saved as it is. Nothing to save.</p>}
          <div className="panel-actions">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" disabled={!!preview.errors.length || total === 0 || run.isPending} onClick={() => run.mutate(false)}>
              {run.isPending ? "Saving…" : `Save ${total} shop${total === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
