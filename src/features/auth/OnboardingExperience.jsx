import { useRef, useState } from "react";
import { ArrowRight, Compass, Heart, Share2, Sparkles, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LanguagePicker } from "../../components/SimpleModeKit.jsx";

const slides = [
  {
    key: "discover",
    icon: Compass,
    accent: "from-amber-400 to-orange-500",
    art: <><span className="onboarding-orb onboarding-orb-one" /><span className="onboarding-orb onboarding-orb-two" /><Compass size={74} strokeWidth={1.5} /></>,
  },
  {
    key: "connect",
    icon: Users,
    accent: "from-teal-300 to-cyan-500",
    art: <><span className="onboarding-avatar avatar-one">A</span><span className="onboarding-avatar avatar-two">B</span><span className="onboarding-avatar avatar-three">C</span><Heart className="onboarding-heart" size={30} fill="currentColor" /></>,
  },
  {
    key: "share",
    icon: Share2,
    accent: "from-fuchsia-400 to-purple-500",
    art: <><span className="onboarding-post-card"><Sparkles size={24} /><span /></span><Share2 size={70} strokeWidth={1.5} /></>,
  },
];

export function OnboardingExperience({ onComplete }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const startX = useRef(null);
  const slide = slides[index];
  const Icon = slide.icon;

  const finish = () => {
    try { localStorage.setItem("baaro_intro_seen", "1"); } catch {}
    onComplete?.();
  };
  const next = () => index === slides.length - 1 ? finish() : setIndex((value) => value + 1);
  const onTouchStart = (event) => { startX.current = event.changedTouches?.[0]?.clientX ?? null; };
  const onTouchEnd = (event) => {
    if (startX.current == null) return;
    const delta = (event.changedTouches?.[0]?.clientX ?? startX.current) - startX.current;
    if (Math.abs(delta) > 45) setIndex((value) => Math.max(0, Math.min(slides.length - 1, value + (delta < 0 ? 1 : -1))));
    startX.current = null;
  };

  return (
    <main className="onboarding-screen" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="onboarding-topbar">
        <div className="onboarding-brand"><span>B</span> BAARO</div>
        <LanguagePicker row />
      </div>

      <div className="onboarding-panel" key={slide.key}>
        <div className={`onboarding-illustration bg-gradient-to-br ${slide.accent}`} aria-hidden="true">{slide.art}</div>
        <div className="onboarding-copy">
          <div className="onboarding-step-label"><Icon size={16} /> {index + 1} / 3</div>
          <h1>{t(`welcome.${slide.key}.title`, slide.key === "discover" ? "Découvre BAARO" : slide.key === "connect" ? "Connecte-toi au monde" : "Partage ce qui compte")}</h1>
          <p>{t(`welcome.${slide.key}.body`, slide.key === "discover" ? "Des idées, des créateurs et des opportunités proches de toi, à Bamako comme à Paris." : slide.key === "connect" ? "Échange en sécurité, rencontre ta communauté et garde le contrôle de ton espace." : "Publie, réagis et fais grandir tes projets avec une communauté qui te ressemble.")}</p>
        </div>
      </div>

      <div className="onboarding-controls">
        <div className="onboarding-dots" aria-label={t("welcome.progress", "Progression")}>{slides.map((item, dot) => <button key={item.key} type="button" aria-label={`${dot + 1}`} aria-current={dot === index} onClick={() => setIndex(dot)} />)}</div>
        <button type="button" className="onboarding-next" onClick={next}>
          <span>{index === slides.length - 1 ? t("welcome.start", "Commencer") : t("welcome.next", "Suivant")}</span>
          {index === slides.length - 1 ? <Sparkles size={19} /> : <ArrowRight size={19} />}
        </button>
        <button type="button" className="onboarding-skip" onClick={finish}>{t("welcome.skip", "Passer")}</button>
      </div>
    </main>
  );
}

export default OnboardingExperience;
