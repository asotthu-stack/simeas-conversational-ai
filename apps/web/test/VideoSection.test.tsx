import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VideoSection, filterVideosForLocale, resolveCaptionTracks, type VideoEntry } from "../src/components/VideoSection";
import { setActiveLocale } from "../src/i18n";
import { LocaleProvider } from "../src/i18n/LocaleContext";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderWithLocale(locale: "de" | "en" | "hu") {
  return render(
    <LocaleProvider locale={locale}>
      <VideoSection />
    </LocaleProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  // LocaleProvider setzt `activeLocale` synchron im Funktionskörper (siehe dessen Kommentar) - ein
  // Modul-Singleton, der sonst über diese Datei hinaus in andere Testdateien hinein "de" überschreibt.
  setActiveLocale("de");
});

const DE_VIDEO: VideoEntry = {
  id: "demo-90s-de",
  language: "de",
  title: "Rundgang durch die Demo",
  description: "Kurzer Überblick über die Demo.",
  src: "/media/video/demo-90s.de.mp4",
  poster: "/media/video/demo-90s.de.jpg",
  captions: "/media/video/demo-90s.de.vtt",
};

const EN_VIDEO: VideoEntry = {
  id: "demo-90s-en",
  language: "en",
  title: "Demo walkthrough",
  description: "Short overview of the demo.",
  src: "/media/video/demo-90s.en.mp4",
  poster: "/media/video/demo-90s.en.jpg",
  captions: [{ src: "/media/video/demo-90s.en.vtt", srcLang: "en", label: "English" }],
};

describe("VideoSection (Auftrag E9-04 §C, erweitert um E12-02 §2)", () => {
  it("bleibt verborgen, wenn videos.json leer ist", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const { container } = renderWithLocale("de");

    await waitFor(() => expect(screen.queryByText("Lädt...")).not.toBeInTheDocument());
    expect(container).toBeEmptyDOMElement();
  });

  it("bleibt verborgen, wenn die Datei fehlt (404)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 404)));
    const { container } = renderWithLocale("de");

    await waitFor(() => expect(container.querySelector("section")).not.toBeInTheDocument());
  });

  it("zeigt nur den Eintrag der aktuellen Seitensprache (DE), EN bleibt ausgeblendet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([DE_VIDEO, EN_VIDEO])));

    renderWithLocale("de");

    await waitFor(() => expect(screen.getByRole("heading", { name: "Rundgang durch die Demo" })).toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: "Demo walkthrough" })).not.toBeInTheDocument();
    const video = document.querySelector("video");
    expect(video).toHaveAttribute("poster", "/media/video/demo-90s.de.jpg");
    expect(video).toHaveAttribute("preload", "none");
    expect(video).toHaveAttribute("aria-label", "Rundgang durch die Demo");
    expect(video?.hasAttribute("autoplay")).toBe(false);
  });

  it("bleibt verborgen, wenn kein Eintrag zur Seitensprache passt (kein Rückfall auf eine andere Sprache)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([EN_VIDEO])));

    const { container } = renderWithLocale("hu");

    await waitFor(() => expect(container.querySelector("section")).not.toBeInTheDocument());
  });

  it("zeigt den Eintrag mit neuer captions-Liste (HU)", async () => {
    const huVideo: VideoEntry = {
      ...EN_VIDEO,
      id: "demo-90s-hu",
      language: "hu",
      title: "Demóbemutató",
      captions: [{ src: "/media/video/demo-90s.hu.vtt", srcLang: "hu", label: "Magyar" }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([huVideo])));

    renderWithLocale("hu");

    await waitFor(() => expect(screen.getByRole("heading", { name: "Demóbemutató" })).toBeInTheDocument());
    expect(document.querySelector("track[kind='captions']")).toHaveAttribute("src", "/media/video/demo-90s.hu.vtt");
  });
});

describe("filterVideosForLocale (Auftrag E12-02 §2)", () => {
  it("lässt nur Einträge der angegebenen Sprache durch", () => {
    expect(filterVideosForLocale([DE_VIDEO, EN_VIDEO], "en")).toEqual([EN_VIDEO]);
    expect(filterVideosForLocale([DE_VIDEO, EN_VIDEO], "hu")).toEqual([]);
  });
});

describe("resolveCaptionTracks (Auftrag E12-02 §2, Rückwärtskompatibilität)", () => {
  it("wandelt das alte Einzelfeld `captions` (String) in eine Liste um", () => {
    const tracks = resolveCaptionTracks(DE_VIDEO, "de");
    expect(tracks).toEqual([{ src: "/media/video/demo-90s.de.vtt", srcLang: "de", label: "Deutsch", default: false }]);
  });

  it("übernimmt die neue captions-Liste unverändert bis auf `default`", () => {
    const tracks = resolveCaptionTracks(EN_VIDEO, "en");
    expect(tracks).toEqual([{ src: "/media/video/demo-90s.en.vtt", srcLang: "en", label: "English", default: false }]);
  });

  it("ohne captions-Feld ergibt sich eine leere Liste", () => {
    expect(resolveCaptionTracks({ ...DE_VIDEO, captions: undefined }, "de")).toEqual([]);
  });

  it("setzt `default` nur, wenn Seitensprache von Videosprache abweicht (im Normalfall nicht erreichbar, da vorher gefiltert)", () => {
    const videoWithGermanSubtitles: VideoEntry = { ...EN_VIDEO, captions: [{ src: "/media/video/demo-90s.de.vtt", srcLang: "de", label: "Deutsch" }] };
    expect(resolveCaptionTracks(videoWithGermanSubtitles, "de")[0]?.default).toBe(true);
    expect(resolveCaptionTracks(videoWithGermanSubtitles, "en")[0]?.default).toBe(false);
  });
});
