import { Link } from "react-router-dom";
import { useMe } from "../auth";
import { PHONE_TABS, ROLE_LABEL, useSignOut } from "../App";
import { t, LanguageSelect } from "@fmcg/i18n";
import { Icon } from "../icons";
import { ThemeSwitch } from "../theme";

interface NavItem {
  to: string;
  label: string;
  icon: string;
  soon?: boolean;
  perm?: string;
}

/** Phone-only menu for everything that is not in the bottom tab bar. */
export function MorePage({ nav }: { nav: NavItem[] }) {
  const me = useMe();
  const signOut = useSignOut();
  const items = nav.filter((n) => !PHONE_TABS.includes(n.to) && (!n.perm || me.permissions.includes(n.perm)));
  return (
    <div className="page">
      <div className="card card-pad account">
        <span className="avatar" aria-hidden="true">
          {me.user.display_name.slice(0, 1).toUpperCase()}
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700 }}>{me.user.display_name}</div>
          <div className="cell-sub">
            {t(ROLE_LABEL[me.role])} · {me.tenant?.name}
          </div>
          <div className="cell-sub">{me.user.email}</div>
        </div>
      </div>
      <div className="card card-pad theme-row">
        <span>{t("Colours")}</span>
        <ThemeSwitch />
      </div>
      <div className="card card-pad theme-row">
        <span>{t("Language")}</span>
        <LanguageSelect className="select lang-select" id="more-language" />
      </div>
      <div className="card menu-list">
        {items.map((n) => (
          <Link key={n.to} to={n.to}>
            <Icon name={n.icon} />
            <span>{t(n.label)}</span>
            {n.soon && <span className="badge neutral">{t("soon")}</span>}
            <span className="chev" aria-hidden="true">
              <Icon name="chevron" size={16} />
            </span>
          </Link>
        ))}
        <button type="button" onClick={() => signOut.mutate()}>
          <Icon name="logout" />
          <span>{t("Sign out")}</span>
        </button>
      </div>
    </div>
  );
}
