import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // مخرجات مستقلة لتشغيل خفيف داخل Docker
  output: "standalone",
  cacheComponents: true,
  experimental: {
    // السيرة الذاتية حتى 5 ميغابايت ترفع مع نموذج التقديم
    serverActions: { bodySizeLimit: "6mb" },
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
