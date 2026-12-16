export interface FooterLink {
  label: string;
  href: string;
  isExternal?: boolean;
}

export interface FooterColumn {
  title: string;
  links: FooterLink[];
}

export const FOOTER_COLUMNS: FooterColumn[] = [
  {
    title: "Product",
    links: [
      { label: "Editions Overview", href: "#editions" },
      { label: "Features", href: "#features" },
      { label: "UI Showcase", href: "#showcase" },
      { label: "Desktop & Mac", href: "#desktop" },
      { label: "Downloads", href: "#downloads" },
    ],
  },
  {
    title: "Apps & Releases",
    links: [
      { label: "Desktop & Mac (Electron + React)", href: "https://github.com/rumman2004/Gaan-Desktop/releases/latest", isExternal: true },
      { label: "Android & iOS (React Native + Expo)", href: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest", isExternal: true },
      { label: "Native Android (Kotlin)", href: "https://github.com/rumman2004/Gaan/releases/latest", isExternal: true },
      { label: "Install Guide", href: "#downloads" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Source Code",
    links: [
      { label: "Desktop & Mac Repository", href: "https://github.com/rumman2004/Gaan-Desktop", isExternal: true },
      { label: "Mobile (Android & iOS) Repository", href: "https://github.com/rumman2004/Gaan-Rebuild", isExternal: true },
      { label: "Native Android (Kotlin) Repository", href: "https://github.com/rumman2004/Gaan", isExternal: true },
      { label: "Report an Issue", href: "https://github.com/rumman2004/Gaan-Desktop/issues", isExternal: true },
    ],
  },
  {
    title: "Licensing",
    links: [
      { label: "Desktop License (GPL-3.0)", href: "https://github.com/rumman2004/Gaan-Desktop/blob/main/LICENSE", isExternal: true },
      { label: "Mobile License (GPL-3.0)", href: "https://github.com/rumman2004/Gaan-Rebuild/blob/main/LICENSE", isExternal: true },
      { label: "Android License (GPL-3.0)", href: "https://github.com/rumman2004/Gaan/blob/main/LICENSE", isExternal: true },
    ],
  },
];
