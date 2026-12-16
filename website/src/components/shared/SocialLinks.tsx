import { Github, Smartphone, Layers } from "@/components/ui/animated-icons";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/IconButton";

export interface SocialLinksProps {
  className?: string;
  size?: "sm" | "md" | "lg";
}

export function SocialLinks({ className, size = "md" }: SocialLinksProps) {
  const links = [
    {
      label: "Gaan Desktop on GitHub (Electron + React)",
      href: "https://github.com/rumman2004/Gaan-Desktop",
      icon: <Github className="size-4" />,
    },
    {
      label: "Gaan Mobile on GitHub (React Native + Expo · Android & iOS)",
      href: "https://github.com/rumman2004/Gaan-Rebuild",
      icon: <Layers className="size-4" />,
    },
    {
      label: "Gaan on GitHub (Native Android · Kotlin)",
      href: "https://github.com/rumman2004/Gaan",
      icon: <Smartphone className="size-4" />,
    },
  ];

  return (
    <div className={cn("flex items-center gap-2", className)}>
      {links.map((link) => (
        <a
          key={link.label}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          aria-label={link.label}
        >
          <IconButton
            icon={link.icon}
            aria-label={link.label}
            tooltip={link.label}
            size={size}
            className="hover:border-[var(--text-primary)]"
          />
        </a>
      ))}
    </div>
  );
}
