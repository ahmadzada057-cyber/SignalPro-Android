import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SIGNAL PRO VIP",
    short_name: "SIGNAL PRO",
    description: "Institutional trading intelligence — signals only, no auto-trading.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#05080e",
    theme_color: "#05080e",
  };
}
