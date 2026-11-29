import { useEffect, useState } from "react";
import type { ReleasedWebLanguage } from "@simeas/shared";
import { t } from "../i18n";
import { useLocale } from "../i18n/LocaleContext";
import { Container } from "./Container";
import styles from "./VideoSection.module.css";

const CAPTION_LABEL_BY_LANGUAGE: Record<ReleasedWebLanguage, string> = { de: "Deutsch", en: "English", hu: "Magyar" };

export interface CaptionTrack {
  src: string;
  srcLang: string;
  label: string;
  default?: boolean;
}

export interface VideoEntry {
  id: string;
  language: ReleasedWebLanguage;
  title: string;
  description: string;
  src: string;
  poster: string;
  /** Rückwärtskompatibel zu Auftrag E9-04 §C (einzelner Pfad); neue Einträge liefern eine Liste. */
  captions?: string | CaptionTrack[];
}

/** Auftrag E12-02 §2: nur Einträge der aktuellen Seitensprache, kein Rückfall auf eine andere Sprache. */
export function filterVideosForLocale(videos: VideoEntry[], locale: ReleasedWebLanguage): VideoEntry[] {
  return videos.filter((video) => video.language === locale);
}

/**
 * Normalisiert `captions` auf die neue Listenform und setzt `default` nur, wenn die Seitensprache
 * von der Videosprache abweicht (Auftrag E12-02 §2) - durch die Filterung in `filterVideosForLocale`
 * sind beide im Normalfall gleich, der Zweig greift also praktisch nicht (Untertitel bleiben aus).
 */
export function resolveCaptionTracks(video: VideoEntry, pageLocale: ReleasedWebLanguage): CaptionTrack[] {
  const tracks: CaptionTrack[] =
    typeof video.captions === "string"
      ? [{ src: video.captions, srcLang: video.language, label: CAPTION_LABEL_BY_LANGUAGE[video.language] }]
      : (video.captions ?? []);
  return tracks.map((track) => ({ ...track, default: track.srcLang === pageLocale && pageLocale !== video.language }));
}

export function VideoSection() {
  const locale = useLocale();
  const [videos, setVideos] = useState<VideoEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/media/video/videos.json")
      .then((response) => (response.ok ? (response.json() as Promise<unknown>) : []))
      .then((data) => {
        if (!cancelled) {
          setVideos(Array.isArray(data) ? (data as VideoEntry[]) : []);
        }
      })
      .catch(() => {
        if (!cancelled) setVideos([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const localized = videos ? filterVideosForLocale(videos, locale) : [];

  if (localized.length === 0) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby="videos-heading">
      <Container>
        <h2 id="videos-heading">{t("home.videos.heading")}</h2>
        <div className={styles.grid}>
          {localized.map((video) => (
            <figure key={video.id} className={styles.item}>
              <video controls preload="none" playsInline poster={video.poster} aria-label={video.title} title={video.title} className={styles.video}>
                <source src={video.src} />
                {resolveCaptionTracks(video, locale).map((track) => (
                  <track key={track.src} kind="captions" src={track.src} srcLang={track.srcLang} label={track.label} default={track.default} />
                ))}
              </video>
              <figcaption className={styles.caption}>
                <h3>{video.title}</h3>
                <p>{video.description}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </Container>
    </section>
  );
}
