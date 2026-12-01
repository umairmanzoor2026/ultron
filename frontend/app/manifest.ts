import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ULTRON",
    short_name: "Ultron",
    description: "Your personal voice AI assistant.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#000000",
    theme_color: "#000000",
    categories: ["productivity", "utilities"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Morning brief", url: "/brief?go=1", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Meeting mode", url: "/meeting", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
