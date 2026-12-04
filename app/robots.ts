import type { MetadataRoute } from "next";

// Only the landing page (and its link-preview image) is meant for search
// engines. The app pages carry real training data; proxy.ts also marks them
// noindex for visitors of the public view.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/$", "/opengraph-image.png"],
      disallow: "/",
    },
  };
}
