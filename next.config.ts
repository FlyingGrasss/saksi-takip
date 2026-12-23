import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
  // This app is a live dashboard: every route reads request-time sensor data.
  // Cache Components would force blocking/Suspense boundaries on each route
  // without adding a single cached payload, so it stays disabled.
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
