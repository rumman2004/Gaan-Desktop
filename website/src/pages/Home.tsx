import { useEffect, useState } from "react";
import { Navbar } from "../components/shared/Navbar";
import { Footer } from "../components/shared/Footer";

import { HeroSection } from "../components/sections/HeroSection";
import { ObjectiveSection } from "../components/sections/Objectivesection";
import { EditionsSection } from "../components/sections/EditionsSection";
import { FeaturesSection } from "../components/sections/FeaturesSection";
import { UIUXShowcase } from "../components/sections/UI-UX-Showcase";
import { PlaybackAudio } from "../components/sections/Playback&Audio";
import { DesktopExperience } from "../components/sections/DesktopExperience";
import { YourLibrary } from "../components/sections/YourLibrary";
import { TheDifference } from "../components/sections/TheDifference";
import { DownloadSection } from "../components/sections/DownloadSection";
import { GitHubStats } from "../components/features/GitHubStats";
import { FAQSection } from "../components/sections/FAQSection";
import { getDefaultEditionForPlatform } from "../components/features/DownloadCard";
import { type AppEdition } from "../data/apps";
import { type ShowcaseEdition } from "../data/screenshots";
import { type TargetPlatform } from "../data/downloads";

type Platform = "windows" | "mac" | "android" | "ios" | "other";

export function Home({ detectedOS }: { detectedOS: Platform }) {
  const downloadPlatform: TargetPlatform =
    detectedOS === "windows" || detectedOS === "mac" || detectedOS === "android" || detectedOS === "ios"
      ? detectedOS
      : "windows";

  const [showcaseEdition, setShowcaseEdition] = useState<ShowcaseEdition>(() =>
    detectedOS === "android" || detectedOS === "ios" ? "mobile" : "desktop"
  );

  const [downloadEdition, setDownloadEdition] = useState<AppEdition>(() =>
    getDefaultEditionForPlatform(downloadPlatform)
  );

  // Sync initial OS detection once ua settles on client
  useEffect(() => {
    setDownloadEdition(getDefaultEditionForPlatform(downloadPlatform));
    if (detectedOS === "android" || detectedOS === "ios") {
      setShowcaseEdition("mobile");
    } else {
      setShowcaseEdition("desktop");
    }
  }, [detectedOS, downloadPlatform]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      if ("scrollRestoration" in window.history) {
        window.history.scrollRestoration = "manual";
      }
      if (!window.location.hash) {
        window.scrollTo(0, 0);
      }
    }
  }, []);

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] antialiased selection:bg-[var(--text-primary)] selection:text-[var(--bg-primary)]">
      {/* 1. Global Navigation Bar */}
      <Navbar />

      {/* Main Content Area: Sequential Sections */}
      <main id="top" className="flex flex-col">
        {/* 1. Hero Section */}
        <HeroSection detectedOS={detectedOS} />

        {/* 2. Objective / Why Gaan */}
        <ObjectiveSection />

        {/* 3. Three Editions Selector (Desktop & Mac, Android & iOS, Native Android) */}
        <EditionsSection
          onSelectForShowcase={(ed) => setShowcaseEdition(ed)}
          onSelectForDownload={(ed) => setDownloadEdition(ed)}
        />

        {/* 4. Features Section (GSAP Filtering) */}
        <FeaturesSection />

        {/* 5. UI / UX Showcase (3-Edition Switcher) */}
        <UIUXShowcase
          edition={showcaseEdition}
          onEditionChange={setShowcaseEdition}
        />

        {/* 6. Playback & Audio */}
        <PlaybackAudio />

        {/* 7. Desktop Experience */}
        <DesktopExperience />

        {/* 8. Your Library */}
        <YourLibrary />

        {/* 9. The Difference */}
        <TheDifference />

        {/* 10. Download Section (3-Edition Switcher) */}
        <DownloadSection
          initialPlatform={downloadPlatform}
          edition={downloadEdition}
          onEditionChange={setDownloadEdition}
        />

        <GitHubStats />

        {/* 11. FAQ Section */}
        <FAQSection />
      </main>

      {/* 12. Footer */}
      <Footer />
    </div>
  );
}
