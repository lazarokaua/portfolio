import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { useLanguage } from "../../Utils/LanguageContext";
import { translations } from "../../Utils/Translation";
import StickerPeeling from "./StickerPeeling";
import {
  buildTechStickerCanvas,
  GSAP_INLINE_SVG,
  TechStickerSpec,
} from "./stickerTexture";

gsap.registerPlugin(ScrollTrigger);

const DEVICON_BASE =
  "https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons";

interface StackCategory {
  category: string;
  accentColor: string;
  badgeClass: string;
  items: TechStickerSpec[];
}

const STACKS: StackCategory[] = [
  {
    category: "Front-end",
    accentColor: "#818cf8",
    badgeClass: "text-accent",
    items: [
      {
        name: "React",
        iconUrl: `${DEVICON_BASE}/react/react-original.svg`,
        accentColor: "#818cf8",
        backColor: "#c7d2fe",
        curlRotation: 230,
      },
      {
        name: "Next.js",
        iconUrl: `${DEVICON_BASE}/nextjs/nextjs-original.svg`,
        accentColor: "#818cf8",
        backColor: "#cbd5e1",
        curlRotation: 245,
      },
      {
        name: "TypeScript",
        shortLabel: "TypeScript",
        iconUrl: `${DEVICON_BASE}/typescript/typescript-original.svg`,
        accentColor: "#818cf8",
        backColor: "#bfdbfe",
        curlRotation: 220,
      },
      {
        name: "TailwindCSS",
        shortLabel: "Tailwind",
        iconUrl: `${DEVICON_BASE}/tailwindcss/tailwindcss-original.svg`,
        accentColor: "#818cf8",
        backColor: "#bae6fd",
        curlRotation: 240,
      },
      {
        name: "GSAP",
        iconUrl: GSAP_INLINE_SVG,
        accentColor: "#818cf8",
        backColor: "#bbf7d0",
        curlRotation: 225,
      },
    ],
  },
  {
    category: "Back-end",
    accentColor: "#f472b6",
    badgeClass: "text-accent-hot",
    items: [
      {
        name: "Java",
        iconUrl: `${DEVICON_BASE}/java/java-original.svg`,
        accentColor: "#f472b6",
        backColor: "#fbcfe8",
        curlRotation: 235,
      },
      {
        name: "Python",
        iconUrl: `${DEVICON_BASE}/python/python-original.svg`,
        accentColor: "#f472b6",
        backColor: "#fde68a",
        curlRotation: 220,
      },
      {
        name: "Spring Boot",
        shortLabel: "Spring",
        iconUrl: `${DEVICON_BASE}/spring/spring-original.svg`,
        accentColor: "#f472b6",
        backColor: "#bbf7d0",
        curlRotation: 245,
      },
      {
        name: "Go Lang",
        shortLabel: "Go",
        iconUrl: `${DEVICON_BASE}/go/go-original-wordmark.svg`,
        accentColor: "#f472b6",
        backColor: "#a5f3fc",
        curlRotation: 230,
      },
      {
        name: "PostgreSQL",
        shortLabel: "Postgres",
        iconUrl: `${DEVICON_BASE}/postgresql/postgresql-original.svg`,
        accentColor: "#f472b6",
        backColor: "#c7d2fe",
        curlRotation: 240,
      },
    ],
  },
  {
    category: "Dev & Ops",
    accentColor: "#34d399",
    badgeClass: "text-emerald-400",
    items: [
      {
        name: "Docker",
        iconUrl: `${DEVICON_BASE}/docker/docker-original.svg`,
        accentColor: "#34d399",
        backColor: "#bae6fd",
        curlRotation: 225,
      },
      {
        name: "AWS",
        iconUrl: `${DEVICON_BASE}/amazonwebservices/amazonwebservices-original.svg`,
        accentColor: "#34d399",
        backColor: "#fed7aa",
        curlRotation: 240,
      },
      {
        name: "Git",
        iconUrl: `${DEVICON_BASE}/git/git-original.svg`,
        accentColor: "#34d399",
        backColor: "#fecaca",
        curlRotation: 230,
      },
      {
        name: "Figma",
        iconUrl: `${DEVICON_BASE}/figma/figma-original.svg`,
        accentColor: "#34d399",
        backColor: "#e9d5ff",
        curlRotation: 245,
      },
      {
        name: "Linux",
        iconUrl: `${DEVICON_BASE}/linux/linux-original.svg`,
        accentColor: "#34d399",
        backColor: "#e2e8f0",
        curlRotation: 220,
      },
    ],
  },
];

const ALL_TECH_ITEMS = STACKS.flatMap((s) => s.items);
const ALL_TECH_NAMES = ALL_TECH_ITEMS.map((i) => i.name);

const STICKER_SIZE = 104;

export function TechScene() {
  const containerRef = useRef<HTMLElement>(null);
  const { language } = useLanguage();
  const texts = translations[language].tech;

  const [stickerCanvases, setStickerCanvases] = useState<
    Record<string, HTMLCanvasElement>
  >({});
  const [isPaused, setIsPaused] = useState(false);

  // Build die-cut vinyl sticker textures once on mount
  useEffect(() => {
    let active = true;
    Promise.all(
      ALL_TECH_ITEMS.map(async (item) => {
        const canvas = await buildTechStickerCanvas(item);
        return [item.name, canvas] as const;
      })
    ).then((entries) => {
      if (!active) return;
      setStickerCanvases(Object.fromEntries(entries));
    });

    return () => {
      active = false;
    };
  }, []);

  // Pause WebGL blits & tweens when off-screen via content-visibility (with IntersectionObserver fallback)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const supportsContentVisibility =
      "contentVisibility" in document.documentElement.style;

    if (supportsContentVisibility) {
      const handleStateChange = (event: Event) => {
        const skipped = (event as Event & { skipped?: boolean }).skipped;
        if (typeof skipped === "boolean") {
          setIsPaused(skipped);
        }
      };
      el.addEventListener("contentvisibilityautostatechange", handleStateChange);
      return () => {
        el.removeEventListener(
          "contentvisibilityautostatechange",
          handleStateChange
        );
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setIsPaused(!entry.isIntersecting);
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useGSAP(
    () => {
      if (!containerRef.current) return;

      const elements = containerRef.current.querySelectorAll(".stagger-reveal");
      gsap.fromTo(
        elements,
        { opacity: 0, y: 30 },
        {
          opacity: 1,
          y: 0,
          duration: 0.8,
          stagger: 0.1,
          ease: "power3.out",
          scrollTrigger: {
            trigger: containerRef.current,
            start: "top 80%",
          },
        }
      );
    },
    { scope: containerRef }
  );

  return (
    <section
      id="tech"
      ref={containerRef}
      style={{
        contentVisibility: "auto",
        containIntrinsicSize: "auto none auto 720px",
      }}
      className="relative w-full py-24 md:py-32 px-6 md:px-12 bg-base"
    >
      {/* Marquee Background (isolated overflow-hidden so stickers outside aren't clipped) */}
      <div className="absolute inset-0 flex flex-col justify-center gap-8 pointer-events-none opacity-[0.03] select-none overflow-hidden">
        <div className="flex whitespace-nowrap animate-marquee-left">
          {[...ALL_TECH_NAMES, ...ALL_TECH_NAMES, ...ALL_TECH_NAMES].map(
            (name, i) => (
              <span
                key={i}
                className="font-display text-[8rem] md:text-[12rem] uppercase tracking-tighter mx-8 font-bold"
              >
                {name}
              </span>
            )
          )}
        </div>
      </div>

      <div className="relative max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10">
        {/* Section Title */}
        <div className="lg:col-span-4 stagger-reveal">
          <h2 className="font-display text-4xl md:text-6xl lg:text-7xl uppercase tracking-tighter gradient-text">
            {texts.title}
          </h2>
          <p className="mt-4 font-body text-secondary text-sm max-w-xs leading-relaxed">
            {language === "en"
              ? "The core architecture and tools I use to build robust, scalable applications."
              : "A arquitetura central e ferramentas que utilizo para construir aplicações robustas e escaláveis."}
          </p>

          {/* Interactive peel hint pill */}
          <div className="mt-6 inline-flex items-center gap-2.5 px-3.5 py-2 rounded-full bg-surface/80 border border-white/10 text-xs font-body text-secondary">
            <span className="w-2 h-2 rounded-full bg-accent animate-pulse" />
            <span>
              {language === "en"
                ? "Hover or press stickers to peel in 3D"
                : "Passe o mouse ou pressione os adesivos"}
            </span>
          </div>
        </div>

        {/* Interactive 3D Sticker Wall by Category */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          {STACKS.map((stack) => (
            <div
              key={stack.category}
              className="stagger-reveal glass rounded-2xl p-6 md:p-7 flex flex-col gap-5 overflow-visible hover:border-accent/20 transition-colors duration-500"
            >
              <div className="flex items-center justify-between">
                <h3
                  className={`font-body text-xs font-bold tracking-widest uppercase ${stack.badgeClass}`}
                >
                  {stack.category}
                </h3>
                <span className="font-body text-[11px] text-muted">
                  {stack.items.length}{" "}
                  {language === "en" ? "stickers" : "adesivos"}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4 md:gap-5 justify-items-center overflow-visible">
                {stack.items.map((item) => {
                  const stickerCanvas = stickerCanvases[item.name];
                  return (
                    <div
                      key={item.name}
                      className="relative flex items-center justify-center overflow-visible hover:z-30 focus-within:z-30 transition-transform"
                      style={{ width: STICKER_SIZE, height: STICKER_SIZE }}
                    >
                      {/* Recessed "peeled slot" revealed underneath when the sticker curls */}
                      <div
                        aria-hidden="true"
                        className="absolute inset-1.5 rounded-[18px] border border-dashed border-white/15 bg-base/70 flex flex-col items-center justify-center gap-1 pointer-events-none select-none"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full opacity-70"
                          style={{ backgroundColor: item.accentColor }}
                        />
                        <span className="font-display text-[10px] uppercase tracking-wider text-muted text-center px-1 leading-tight">
                          {item.shortLabel || item.name}
                        </span>
                      </div>

                      {stickerCanvas ? (
                        <StickerPeeling
                          image={stickerCanvas}
                          imageWidth={STICKER_SIZE}
                          imageHeight={STICKER_SIZE}
                          curlRotation={item.curlRotation}
                          hoverPeel={45}
                          pressPeel={64}
                          backColor={item.backColor}
                          shadowEnabled
                          shadow={{
                            opacity: 45,
                            color: "#000000",
                            x: -200,
                            y: 130,
                          }}
                          transition={{
                            duration: 0.55,
                            ease: "power2.inOut",
                          }}
                          label={`${item.name} (${stack.category})`}
                          paused={isPaused}
                        />
                      ) : (
                        <div className="w-full h-full rounded-[20px] bg-white/5 animate-pulse" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
