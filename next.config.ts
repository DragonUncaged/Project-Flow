import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image.
  output: "standalone",
  // Native SQLite driver stays a normal Node module, not bundled.
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
