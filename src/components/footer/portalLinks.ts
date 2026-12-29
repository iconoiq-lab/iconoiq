import { isOn } from "@/config/features";
import type { FooterLink } from "./footerLinks";

/** Sign-in pages for people who work with the store, shown when the feature is on. */
export const PORTAL_LINKS: readonly FooterLink[] = isOn("guruPortal") ? [{ name: "Guru Academy login", to: "/guru" }] : [];
