import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// The worker imports the shared module by relative URL.
const maplibreDir = join(__dirname, "public/maplibre");
mkdirSync(maplibreDir, { recursive: true });
for (const file of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) {
  copyFileSync(fileURLToPath(import.meta.resolve(`maplibre-gl/dist/${file}`)), join(maplibreDir, file));
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@cavmaps/types"],
  reactStrictMode: true,
  outputFileTracingRoot: join(__dirname, "../.."),
};

export default nextConfig;
