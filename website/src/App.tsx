import { useEffect, useState } from "react";
import { Home } from "./pages/Home";
import { ThemeProvider } from "./context/theme-context";
import { AnimatedIconObserver } from "./components/ui/AnimatedIconObserver";

export type Platform = "windows" | "mac" | "android" | "ios" | "other";

export default function App() {
  const [detectedOS, setDetectedOS] = useState<Platform>("windows");

  useEffect(() => {
    const ua = window.navigator.userAgent.toLowerCase();
    const isIpadOS = ua.includes("mac") && navigator.maxTouchPoints > 1;
    setDetectedOS(
      ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod") || isIpadOS
        ? "ios"
        : ua.includes("android")
        ? "android"
        : ua.includes("mac")
        ? "mac"
        : ua.includes("win")
        ? "windows"
        : "other"
    );
  }, []);

  return (
    <ThemeProvider>
      <AnimatedIconObserver />
      <Home detectedOS={detectedOS} />
    </ThemeProvider>
  );
}
