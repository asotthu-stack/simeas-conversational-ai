import { Badge } from "../components/Badge";
import { Card } from "../components/Card";
import { Container } from "../components/Container";
import { LinkButton } from "../components/LinkButton";
import { Paragraphs } from "../components/Paragraphs";
import { ResponsiveImage } from "../components/ResponsiveImage";
import { ScenarioCard } from "../components/ScenarioCard";
import { SoundRibbon } from "../components/SoundRibbon";
import { scenarios } from "../content/scenarios";
import { visibleScenarios } from "../content/scenarioAvailability";
import { useModeInfo } from "../demo/session/useModeInfo";
import { t, type TranslationKey } from "../i18n";
import { useLocale, useLocalizedPath } from "../i18n/LocaleContext";
import { useDocumentMeta } from "../useDocumentMeta";
import { VideoSection } from "../components/VideoSection";
import styles from "./Home.module.css";

const CARD_IMAGE_SIZES = "(min-width: 1200px) 22vw, (min-width: 768px) 46vw, 90vw";
/** Auftrag E15-07d: fünf Karten stehen ab 1200 px zu dritt (Container max. 1200 px). */
const CARD_IMAGE_SIZES_FIVE = "(min-width: 1200px) 360px, (min-width: 768px) 46vw, 90vw";

const steps: Array<{ titleKey: TranslationKey; bodyKey: TranslationKey }> = [
  { titleKey: "home.howItWorks.step1.title", bodyKey: "home.howItWorks.step1.body" },
  { titleKey: "home.howItWorks.step2.title", bodyKey: "home.howItWorks.step2.body" },
  { titleKey: "home.howItWorks.step3.title", bodyKey: "home.howItWorks.step3.body" },
  { titleKey: "home.howItWorks.step4.title", bodyKey: "home.howItWorks.step4.body" },
];

const competencies: Array<{ titleKey: TranslationKey; bodyKey: TranslationKey; image: string }> = [
  { titleKey: "home.competencies.elevenlabs.title", bodyKey: "home.competencies.elevenlabs.body", image: "elevenlabs-sprachagenten" },
  { titleKey: "home.competencies.n8n.title", bodyKey: "home.competencies.n8n.body", image: "n8n-orchestrierung" },
  { titleKey: "home.competencies.react.title", bodyKey: "home.competencies.react.body", image: "react-typescript" },
  { titleKey: "home.competencies.backend.title", bodyKey: "home.competencies.backend.body", image: "sichere-backend-vertraege" },
];

export function Home() {
  useDocumentMeta(t("meta.home.title"), t("meta.home.description"));
  const path = useLocalizedPath();
  const locale = useLocale();
  // Auftrag E15-07d (Entscheidung Andreas 15.10.): die Patientenservice-Karte erscheint genau dann,
  // wenn sie in der Seitensprache startbar ist - dieselbe Regel wie auf `/demo`.
  const shownScenarios = visibleScenarios(scenarios, useModeInfo().modeInfo, locale);
  return (
    <>
      <section className={styles.hero}>
        <Container className={styles.heroInner}>
          <p className={styles.eyebrow}>{t("home.hero.eyebrow")}</p>
          <h1 className={styles.headline}>
            {t("home.hero.headlineStart")}
            <span className={styles.accent}>{t("home.hero.headlineAccent")}</span>
          </h1>
          <p className={styles.subtitle}>{t("home.hero.subtitle")}</p>
          <p className={styles.role}>{t("home.hero.role")}</p>
          <div className={styles.heroActions}>
            <LinkButton to={path("demo")} size="lg">
              {t("home.hero.cta")}
            </LinkButton>
            <p className={styles.ctaHint}>{t("home.hero.ctaHint")}</p>
          </div>
        </Container>
        <SoundRibbon className={styles.ribbon} />
      </section>

      <VideoSection />

      <section className={styles.section} aria-labelledby="preview-heading">
        <Container>
          <p className={styles.eyebrow}>{t("home.preview.eyebrow")}</p>
          <div className={styles.previewHeader}>
            <h2 id="preview-heading">{t("home.preview.heading")}</h2>
            <Badge status="neutral">{t("home.preview.badge")}</Badge>
          </div>
          <Card className={styles.previewCard}>
            <ul className={styles.transcript}>
              <li className={styles.transcriptAgent}>{t("home.preview.lineAgent1")}</li>
              <li className={styles.transcriptVisitor}>{t("home.preview.lineVisitor1")}</li>
              <li className={styles.transcriptAgent}>{t("home.preview.lineAgent2")}</li>
            </ul>
            <div className={styles.previewStatus}>
              <Badge status="neutral">{t("home.preview.statusRequested")}</Badge>
              <Badge status="warn">{t("home.preview.statusInProgress")}</Badge>
              <Badge status="ok">{t("home.preview.statusDone")}</Badge>
            </div>
            <p className={styles.previewNote}>{t("home.preview.note")}</p>
          </Card>
        </Container>
      </section>

      <section className={styles.section} aria-labelledby="scenarios-heading">
        <Container>
          <p className={styles.eyebrow}>{t("home.scenarios.eyebrow")}</p>
          <h2 id="scenarios-heading">{t("home.scenarios.heading")}</h2>
          <div className={[styles.scenarioGrid, shownScenarios.length === 5 ? styles.scenarioGridFive : ""].filter(Boolean).join(" ")}>
            {shownScenarios.map((scenario) => (
              <ScenarioCard
                key={scenario.id}
                icon={scenario.icon}
                title={t(scenario.titleKey)}
                task={t(scenario.taskKey)}
                result={scenario.resultKey ? t(scenario.resultKey) : undefined}
                subtitle={scenario.subtitleKey ? t(scenario.subtitleKey) : undefined}
                badge={scenario.labelKey ? <Badge status="neutral">{t(scenario.labelKey)}</Badge> : undefined}
                image={
                  <ResponsiveImage
                    group="scenario-cards"
                    name={scenario.image ?? ""}
                    widths={[320, 640, 960]}
                    sizes={shownScenarios.length === 5 ? CARD_IMAGE_SIZES_FIVE : CARD_IMAGE_SIZES}
                    width={960}
                    height={960}
                    alt=""
                  />
                }
              />
            ))}
          </div>
        </Container>
      </section>

      <section className={styles.section} aria-labelledby="how-it-works-heading">
        <Container>
          <p className={styles.eyebrow}>{t("home.howItWorks.eyebrow")}</p>
          <h2 id="how-it-works-heading">{t("home.howItWorks.heading")}</h2>
          <ol className={styles.stepList}>
            {steps.map((step, index) => (
              <li key={step.titleKey} className={styles.step}>
                <span className={styles.stepNumber} aria-hidden="true">
                  {index + 1}
                </span>
                <h3>{t(step.titleKey)}</h3>
                <p>{t(step.bodyKey)}</p>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <section className={styles.section} aria-labelledby="competencies-heading">
        <Container>
          <p className={styles.eyebrow}>{t("home.competencies.eyebrow")}</p>
          <h2 id="competencies-heading">{t("home.competencies.heading")}</h2>
          <div className={styles.competencyGrid}>
            {competencies.map((competency) => (
              <Card key={competency.titleKey} as="article">
                <div className={styles.competencyImageWrap}>
                  <ResponsiveImage
                    group="competency-cards"
                    name={competency.image}
                    widths={[320, 640, 960]}
                    sizes={CARD_IMAGE_SIZES}
                    width={960}
                    height={960}
                    alt=""
                  />
                </div>
                <h3>{t(competency.titleKey)}</h3>
                <p className={styles.competencyBody}>{t(competency.bodyKey)}</p>
              </Card>
            ))}
          </div>
        </Container>
      </section>

      <section className={styles.section} aria-labelledby="profile-heading">
        <Container narrow className={styles.profileInner}>
          <ResponsiveImage
            group="about"
            name="about"
            widths={[480, 960]}
            sizes="(min-width: 768px) 480px, 60vw"
            width={960}
            height={549}
            alt={t("home.profile.imageAlt")}
            className={styles.profileImage}
          />
          <p className={styles.eyebrow}>{t("home.profile.eyebrow")}</p>
          <h2 id="profile-heading">{t("home.profile.heading")}</h2>
          <Paragraphs text={t("home.profile.body")} />
          <LinkButton to={path("about")} variant="secondary" className={styles.profileLink}>
            {t("home.profile.link")}
          </LinkButton>
        </Container>
      </section>

      <section className={styles.closing} aria-labelledby="closing-heading">
        <Container className={styles.closingInner}>
          <h2 id="closing-heading">{t("home.closing.heading")}</h2>
          <p>{t("home.closing.body")}</p>
          <div className={styles.closingActions}>
            <LinkButton to={path("demo")} size="lg">
              {t("home.closing.cta")}
            </LinkButton>
            <a className={styles.contactLink} href="mailto:info@simeas.org">
              {t("home.closing.contactLabel")}: {t("home.closing.contactEmail")}
            </a>
          </div>
        </Container>
      </section>
    </>
  );
}
