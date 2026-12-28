import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Home,
  Video,
  MessageSquare,
  Users,
  TrendingUp,
  WifiOff,
  Sparkles,
  Lightbulb,
  Settings,
  Building2,
  BriefcaseBusiness,
  Compass,
  Banknote,
  X,
  Menu,
  Bookmark,
  ShoppingBag,
  Bot,
} from "lucide-react";
import { COLORS as THEME_COLORS } from "../theme.js";
import { useFeedTabPulse } from "../lib/feedTabRefresh.jsx";
import { prefetchTab } from "../lib/prefetchTab.js";
import { useSimpleMode } from "../lib/simpleMode.js";
import { LanguagePicker } from "./SimpleModeKit.jsx";

const FALLBACK = {
  bg: "var(--baaro-bg, #0B1220)",
  surface: "var(--baaro-surface, #111A2C)",
  surface2: "var(--baaro-surface-2, rgba(255,255,255,0.06))",
  border: "var(--baaro-border, rgba(255,255,255,0.08))",
  borderGold: "var(--baaro-border-accent, rgba(217,174,82,0.25))",
  ivory: "var(--baaro-text-primary, #F5F3EF)",
  muted: "var(--baaro-text-muted, rgba(245,243,239,0.5))",
  gold: "var(--baaro-accent, #D9AE52)",
};

const MAIN_ITEMS = [
  { id: "feed", label: "Fil", icon: Home },
  { id: "stories", label: "Stories", icon: Sparkles },
  { id: "videos", label: "Vidéos", icon: Video },
  { id: "messages", label: "Chat", icon: MessageSquare },
  { id: "debates", label: "Débats", icon: TrendingUp },
  { id: "shop", label: "Shop", icon: ShoppingBag },
];

const MORE_ITEMS = [
  { id: "community", label: "Espaces", icon: Users },
  { id: "economy", label: "Revenus", icon: Banknote },
  { id: "discover", label: "Découvrir", icon: Compass },
  { id: "saved", label: "Favoris", icon: Bookmark },
  { id: "companies", label: "Entreprises", icon: Building2 },
  { id: "pro", label: "BAARO Pro", icon: BriefcaseBusiness },
  { id: "offline", label: "Sans internet", icon: WifiOff },
  { id: "assistant", label: "Assistant", icon: Bot },
  { id: "innovation", label: "Innovation", icon: Lightbulb, badge: "NEW" },
  { id: "settings", label: "Réglages", icon: Settings },
];

// Mode simple : 3 onglets + « Autres ». Tout le reste est dans « Autres ».
const SIMPLE_MAIN_IDS = ["feed", "videos", "messages"];

// Dès que le doigt touche (ou que la souris survole) un bouton, le code de
// l'onglet commence à se télécharger : il est prêt quand le clic arrive.
const warm = (id) => ({
  onPointerEnter: () => prefetchTab(id),
  onPointerDown: () => prefetchTab(id),
});

/**
 * variant "bar"  : barre du bas, toujours visible (mobile et bureau).
 * variant "side" : colonne latérale du bureau.
 * Sans variant : ancien comportement (colonne dès md, barre en dessous de lg).
 */
export function Navigation({ activeTab, setActiveTab, unreadMessages = 0, variant }) {
  const C = { ...FALLBACK, ...(THEME_COLORS || {}) };
  const { t } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);
  const barRef = useRef(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const showSide = variant !== "bar";
  const showBar = variant !== "side";

  // Clavier ouvert : la barre s'efface, sinon elle recouvre le champ de saisie.
  useEffect(() => {
    if (!showBar) return undefined;
    const vv = window.visualViewport;
    const check = () => {
      const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || "") ||
        document.activeElement?.isContentEditable;
      setKeyboardOpen(Boolean(typing && vv && vv.height < window.innerHeight * 0.8));
    };
    vv?.addEventListener("resize", check);
    window.addEventListener("focusin", check);
    window.addEventListener("focusout", check);
    return () => {
      vv?.removeEventListener("resize", check);
      window.removeEventListener("focusin", check);
      window.removeEventListener("focusout", check);
    };
  }, [showBar]);

  // Hauteur réelle de la barre, partagée avec les écrans pour qu'elle ne cache rien.
  useEffect(() => {
    if (!showBar || variant === undefined) return undefined;
    const root = document.documentElement;
    const node = barRef.current;
    if (!node || keyboardOpen) {
      root.style.setProperty("--baaro-nav-h", "0px");
      return undefined;
    }
    const publish = () => root.style.setProperty("--baaro-nav-h", `${Math.ceil(node.getBoundingClientRect().height)}px`);
    publish();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(publish) : null;
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      root.style.setProperty("--baaro-nav-h", "0px");
    };
  }, [showBar, variant, keyboardOpen]);
  const [simple, setSimple] = useSimpleMode();

  const mainItems = simple
    ? MAIN_ITEMS.filter((i) => SIMPLE_MAIN_IDS.includes(i.id))
    : MAIN_ITEMS;
  const moreItems = simple
    ? [...MAIN_ITEMS.filter((i) => !SIMPLE_MAIN_IDS.includes(i.id)), ...MORE_ITEMS]
    : MORE_ITEMS;
  const iconSize = simple ? 28 : 19;
  const moreLabel = simple ? t("nav.others", "Autres") : t("nav.more", "Plus");

  // Animation de l'icône du Fil (double appui sur l'onglet Feed uniquement)
  const feedPulse = useFeedTabPulse();

  // Menu « Plus » : Échap le ferme, le focus y entre et revient au bouton ensuite.
  const moreButtonRef = useRef(null);
  const closeButtonRef = useRef(null);
  const dragStartY = useRef(null);
  useEffect(() => {
    if (!moreOpen) return undefined;
    const opener = document.activeElement;
    closeButtonRef.current?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [moreOpen]);

  const goTo = (id) => {
    setActiveTab(id);
    setMoreOpen(false);
  };

  return (
    <>
      {/* =========================================================
          DESKTOP (Écrans larges uniquement: lg et plus)
         ========================================================= */}
      {showSide && (
      <nav
        aria-label={t("nav.main", "Navigation principale")}
        className="hidden md:flex flex-col gap-2 p-3.5 rounded-3xl border backdrop-blur-xl shadow-xl sticky top-20"
        style={{ background: C.surface, borderColor: C.border }}
      >
        {mainItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const pulsing = item.id === "feed" && feedPulse;

          return (
            <button
              key={item.id}
              data-guide-tab={item.id}
              aria-current={isActive ? "page" : undefined}
              onClick={() => goTo(item.id)}
              {...warm(item.id)}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl transition-all duration-300 ease-out hover:scale-[1.02] active:scale-[0.98] group ${
                isActive ? "shadow-md scale-[1.02]" : "hover:bg-white/5"
              }`}
              style={{
                background: isActive ? C.goldGlow : "transparent",
                borderColor: isActive ? C.borderGold : "transparent",
                color: isActive ? C.gold : C.ivory,
                borderWidth: isActive ? "1px" : "0px",
              }}
            >
              <Icon
                size={19}
                className={`${
                  pulsing ? "baaro-tab-pulse" : "transition-transform group-hover:scale-110"
                }`}
                style={{ color: isActive ? C.gold : C.muted }}
              />

              <span className={`font-semibold text-xs tracking-wide ${isActive ? "font-bold" : ""}`}>
                {t(`nav.${item.id}`, item.label)}
              </span>

              {(item.badge || (item.id === "messages" && unreadMessages > 0)) && (
                <span
                  className="ms-auto text-[11px] px-2 py-0.5 rounded-full font-mono font-bold shadow-sm"
                  style={{
                    background: C.gold,
                    color: C.bg,
                  }}
                >
                  {item.id === "messages" ? (unreadMessages > 99 ? "99+" : unreadMessages) : item.badge}
                </span>
              )}
            </button>
          );
        })}

        <div
          className="border-t my-2"
          style={{ borderColor: C.border }}
        />

        <button
          data-guide-tab="more"
          onClick={() => setMoreOpen(true)}
          className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl transition-all duration-300 ease-out hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
          style={{ color: C.muted }}
        >
          <Menu size={19} />
          <span className="font-semibold text-xs">
            {t("nav.more", "Plus")}
          </span>
        </button>
      </nav>
      )}

      {/* =========================================================
          TABLETTES & MOBILE (Affiché en dessous de lg)
         ========================================================= */}
      {showBar && !keyboardOpen && (
      <nav
        ref={barRef}
        aria-label={t("nav.main", "Navigation principale")}
        className={`${variant === "bar" ? "" : "lg:hidden "}fixed bottom-0 left-0 end-0 border-t z-[45] backdrop-blur-2xl shadow-2xl`}
        style={{
          background: "transparent",
          borderColor: C.border,
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        <div className="flex items-center justify-around px-1 py-0.5">
          {mainItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const pulsing = item.id === "feed" && feedPulse;

            return (
              <button
                key={item.id}
                data-guide-tab={item.id}
                aria-current={isActive ? "page" : undefined}
                onClick={() => goTo(item.id)}
                {...warm(item.id)}
                className={`flex ${simple ? "min-h-12 flex-1 gap-0.5" : "min-h-9 gap-px"} min-w-11 flex-col items-center justify-center px-1 py-0.5 rounded-lg transition-all duration-300 ease-out hover:scale-[1.03] active:scale-[0.96] bg-transparent ${
                  isActive ? "scale-105" : simple ? "opacity-90" : "hover:opacity-100 opacity-70"
                }`}
                style={{
                  color: isActive ? C.gold : C.muted,
                }}
              >
                <div
                  className={`relative ${simple ? "p-1" : "p-0"} rounded-xl transition-all`}
                  style={{ background: "transparent" }}
                >
                  <span className={pulsing ? "baaro-tab-pulse" : "inline-flex"}>
                    <Icon size={simple ? 24 : 18} />
                  </span>
                  {item.id === "messages" && unreadMessages > 0 && (
                    <span className="absolute -top-1 -end-1 min-w-4 h-4 px-1 rounded-full text-[11px] font-bold flex items-center justify-center" style={{ background: C.gold, color: C.bg }}>
                      {unreadMessages > 99 ? "99+" : unreadMessages}
                    </span>
                  )}
                </div>
                <span className={`${simple ? "text-xs font-extrabold" : "text-[11px] font-semibold leading-none"} tracking-tight`}>
                  {t(`nav.${item.id}`, item.label)}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            data-guide-tab="more"
            ref={moreButtonRef}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={(e) => {
              e.stopPropagation();
              setMoreOpen(true);
            }}
            className={`flex ${simple ? "min-h-12 flex-1 gap-0.5" : "min-h-9 gap-px"} min-w-11 flex-col items-center justify-center px-1 py-0.5 rounded-lg transition-all duration-300 ease-out hover:scale-[1.03] active:scale-[0.96] cursor-pointer bg-transparent ${
              moreItems.some((m) => m.id === activeTab) || moreOpen ? "scale-105" : "opacity-70 hover:opacity-100"
            }`}
            style={{ color: moreItems.some((m) => m.id === activeTab) || moreOpen ? C.gold : C.muted }}
          >
            <div className={`${simple ? "p-1" : "p-0"} rounded-lg`} style={{ background: "transparent" }}>
              <Menu size={simple ? 24 : 18} />
            </div>
            <span className={`${simple ? "text-xs font-extrabold" : "text-[11px] font-semibold leading-none"} tracking-tight`}>
              {moreLabel}
            </span>
          </button>
        </div>
      </nav>
      )}

      {/* =========================================================
          MENU "PLUS" (MODALE UNIVERSELLE TABLETTES & MOBILE)
         ========================================================= */}
      {moreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={simple ? t("nav.others", "Autres") : t("nav.more", "Plus d'options")}
          className="fixed inset-0 z-[100] flex flex-col justify-end backdrop-blur-md animate-in fade-in duration-200"
          style={{
            background: "rgba(0,0,0,0.65)",
          }}
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="rounded-t-3xl border-t p-5 shadow-2xl backdrop-blur-2xl animate-in slide-in-from-bottom duration-300 max-w-2xl mx-auto w-full"
            style={{
              background: C.surface,
              borderColor: C.borderGold,
              paddingBottom: "calc(2rem + env(safe-area-inset-bottom))",
            }}
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => { dragStartY.current = e.touches[0].clientY; }}
            onTouchEnd={(e) => {
              // Glisser vers le bas depuis le haut de la feuille la ferme.
              const start = dragStartY.current;
              dragStartY.current = null;
              if (start !== null && e.changedTouches[0].clientY - start > 90 && start < window.innerHeight * 0.6) {
                setMoreOpen(false);
              }
            }}
          >
            <div className="mx-auto -mt-2 mb-3 h-1 w-10 rounded-full" style={{ background: C.border }} aria-hidden="true" />
            <div className="flex items-center justify-between mb-5">
              <h3
                className="font-extrabold text-base tracking-wide flex items-center gap-2"
                style={{ color: C.ivory }}
              >
                <Sparkles size={16} style={{ color: C.gold }} />
                {simple ? t("nav.others", "Autres") : t("nav.more", "Plus d'options")}
              </h3>

              <button
                type="button"
                ref={closeButtonRef}
                onClick={() => setMoreOpen(false)}
                aria-label={t("common.close", "Fermer")}
                className="p-2 rounded-full border transition cursor-pointer"
              style={{ background: C.surface2, borderColor: C.border, color: C.muted }}
              >
                <X size={20} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSimple(!simple)}
              aria-pressed={simple}
              className="w-full mb-4 min-h-14 px-4 py-3 rounded-2xl border font-extrabold text-base flex items-center justify-between active:scale-[0.98] transition"
              style={{
                background: simple ? C.tealGlow : C.surface2,
                borderColor: simple ? C.borderTeal : C.border,
                color: simple ? THEME_COLORS.teal : C.ivory,
              }}
            >
              <span>{t("simple.title", "Mode simple")}</span>
              <span className="text-sm">{simple ? t("simple.on", "OUI") : t("simple.off", "NON")}</span>
            </button>

            <div className="mb-4">
              <LanguagePicker columns={3} />
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-3.5 max-h-[45vh] overflow-y-auto">
              {moreItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => goTo(item.id)}
                    {...warm(item.id)}
                    className="relative flex flex-col items-center gap-2.5 p-3.5 rounded-2xl border transition-all duration-300 active:scale-95 group shadow-lg cursor-pointer"
                    style={{
                      background: isActive ? C.goldGlow : C.surface2,
                      borderColor: isActive ? C.borderGold : C.border,
                      color: isActive ? C.gold : C.ivory,
                    }}
                  >
                    <div className="p-2 rounded-xl group-hover:scale-110 transition-transform" style={{ background: C.surface2 }}>
                      <Icon size={22} />
                    </div>

                    <span className={`${simple ? "text-sm" : "text-[12px]"} font-bold text-center leading-tight w-full`}>
                      {t(`nav.${item.id}`, item.label)}
                    </span>

                    {item.badge && (
                      <span
                        className="absolute top-2 end-2 text-[11px] px-1.5 py-0.5 rounded-full font-mono font-bold shadow-md"
                        style={{
                          background: C.gold,
                          color: C.bg,
                        }}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
