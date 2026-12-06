import { useTranslation } from "react-i18next";
import { LanguagePicker } from "./SimpleModeKit.jsx";

const links = [
  ["/privacy", "footer.privacy", "Confidentialité"],
  ["/terms", "footer.terms", "Conditions"],
  ["/community-guidelines", "footer.community", "Communauté"],
  ["/creator-terms", "footer.creator", "Créateurs"],
  ["/merchant-terms", "footer.merchant", "Marchands"],
  ["/refund-policy", "footer.refunds", "Remboursements"],
  ["/cookies", "footer.cookies", "Cookies"],
];

export function LegalFooter() {
  const { t } = useTranslation();
  return (
    <footer className="baaro-footer" aria-label={t("footer.label", "Informations légales")}>
      <div className="baaro-footer-brand"><span>B</span><strong>BAARO</strong><small>{t("footer.tagline", "Échange. Crée. Avance.")}</small></div>
      <nav className="baaro-footer-links">
        {links.map(([href, key, fallback]) => <a key={href} href={href}>{t(key, fallback)}</a>)}
      </nav>
      <div className="baaro-footer-tools"><LanguagePicker row /><span>© {new Date().getFullYear()} BAARO</span></div>
    </footer>
  );
}

export default LegalFooter;
