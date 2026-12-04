import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Invitation, type Member, type Role } from "../api";
import { useMe } from "../auth";
import { fmtFull, fmtRelativeDay } from "../format";
import { t, tk } from "@fmcg/i18n";

const ROLES: Array<{ value: Role; label: string; help: string }> = [
  { value: "OWNER", label: tk("Owner"), help: tk("Everything, including users and settings") },
  { value: "OPERATOR", label: tk("Operator"), help: tk("Review, approve and reply") },
  { value: "VIEWER", label: tk("Viewer"), help: tk("Read only") },
];

export function UsersPage() {
  const me = useMe();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: Member[]; invitations: Invitation[] }>("/v1/users") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["users"] });

  const update = useMutation({
    mutationFn: (v: { id: string; role?: Role; active?: boolean }) => api(`/v1/users/${v.id}`, { method: "PATCH", body: { role: v.role, active: v.active } }),
    onSettled: refresh,
  });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/v1/users/invitations/${id}`, { method: "DELETE" }), onSettled: refresh });

  return (
    <div className="page">
      <h1>{t("Staff")}</h1>
      <p className="sub">{t("People who can use the dashboard for {name}.", { name: me.tenant?.name })}</p>

      <InviteForm onInvited={refresh} />

      {update.error && (
        <p className="error-text" role="alert">
          {update.error instanceof ApiError ? update.error.message : t("Could not save the change.")}
        </p>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <table className="table stack">
          <colgroup>
            <col style={{ width: "38%" }} />
            <col style={{ width: "20%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "24%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>{t("Person")}</th>
              <th>{t("Role")}</th>
              <th>{t("Last active")}</th>
              <th style={{ textAlign: "right" }}>{t("Access")}</th>
            </tr>
          </thead>
          <tbody>
            {data.isPending && (
              <tr>
                <td colSpan={4}>{t("Loading…")}</td>
              </tr>
            )}
            {data.data?.users.map((u) => {
              const self = u.id === me.user.id;
              return (
                <tr key={u.id} style={u.active ? undefined : { opacity: 0.6 }}>
                  <td>
                    <div style={{ fontWeight: 600 }}>
                      {u.display_name}
                      {self ? t(" (you)") : ""}
                    </div>
                    <div className="cell-sub">{u.email}</div>
                  </td>
                  <td>
                    <label style={{ position: "absolute", left: -9999 }} htmlFor={`role-${u.id}`}>
                      {t("Role for {display_name}", { display_name: u.display_name })}
                    </label>
                    <select
                      id={`role-${u.id}`}
                      className="select"
                      value={u.role}
                      disabled={!u.active || update.isPending}
                      onChange={(e) => update.mutate({ id: u.id, role: e.target.value as Role })}
                    >
                      {ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {t(r.label)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="cell-sub">{u.last_seen_at ? <span title={fmtFull(u.last_seen_at)}>{fmtRelativeDay(u.last_seen_at)}</span> : t("Never")}</td>
                  <td>
                    <div className="row-actions">
                      {u.active ? <span className="badge ok">{t("Active")}</span> : <span className="badge neutral">{t("Removed")}</span>}
                      {!self &&
                        (u.active ? (
                          <button className="btn small danger" disabled={update.isPending} onClick={() => update.mutate({ id: u.id, active: false })}>
                            {t("Remove")}</button>
                        ) : (
                          <button className="btn small" disabled={update.isPending} onClick={() => update.mutate({ id: u.id, active: true })}>
                            {t("Restore")}</button>
                        ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {data.data && data.data.invitations.length > 0 && (
        <>
          <h2 className="section-title">{t("Pending invitations")}</h2>
          <div className="card">
            <table className="table stack">
              <colgroup>
                <col style={{ width: "38%" }} />
                <col style={{ width: "20%" }} />
                <col style={{ width: "18%" }} />
                <col style={{ width: "24%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th>{t("Email")}</th>
                  <th>{t("Role")}</th>
                  <th>{t("Link expires")}</th>
                  <th>
                    <span className="sr-only">{t("Actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.data.invitations.map((i) => (
                  <tr key={i.id}>
                    <td>{i.email}</td>
                    <td>{t(ROLES.find((r) => r.value === i.role)?.label ?? i.role)}</td>
                    <td className="cell-sub">{t("Expires {expires_at}", { expires_at: fmtFull(i.expires_at) })}</td>
                    <td>
                      <div className="row-actions">
                        <button className="btn small danger" onClick={() => revoke.mutate(i.id)}>
                          {t("Revoke")}</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function InviteForm({ onInvited }: { onInvited: () => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("OPERATOR");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const invite = useMutation({
    mutationFn: () => api<{ accept_path: string }>("/v1/users/invitations", { method: "POST", body: { email, role } }),
    onSuccess: (r) => {
      setLink(window.location.origin + r.accept_path);
      setEmail("");
      setCopied(false);
      onInvited();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    invite.mutate();
  };
  return (
    <form className="card card-pad" onSubmit={submit}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div className="field" style={{ flex: "2 1 220px", margin: 0 }}>
          <label htmlFor="inv-email">{t("Invite by email")}</label>
          <input id="inv-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("name@distributor.in")} />
        </div>
        <div className="field" style={{ flex: "1 1 160px", margin: 0 }}>
          <label htmlFor="inv-role">{t("Role")}</label>
          <select id="inv-role" className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r.value} value={r.value}>
                {t(r.label)}: {t(r.help)}
              </option>
            ))}
          </select>
        </div>
        <button className="btn primary" disabled={invite.isPending}>
          {t("Create invitation")}</button>
      </div>
      {invite.error && <p className="error-text">{invite.error instanceof ApiError ? invite.error.message : t("Could not create the invitation.")}</p>}
      {link && (
        <>
          <div className="copybox">
            <input className="input" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label={t("Invitation link")} />
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(link).then(() => setCopied(true));
              }}
            >
              {copied ? t("Copied") : t("Copy link")}
            </button>
          </div>
          <p className="hint">{t("Send this link to the person (for example on WhatsApp). It works once and expires in 7 days. It is not shown again.")}</p>
        </>
      )}
    </form>
  );
}
