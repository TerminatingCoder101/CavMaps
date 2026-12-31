import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PROCESSED } from "./paths.js";
import { ingestOsm, refreshLandmarks } from "./osm.js";
import { ingestGtfs } from "./gtfs.js";
import { buildSearchIndex } from "./search-index.js";

const cmd = process.argv[2] ?? "all";

mkdirSync(PROCESSED, { recursive: true });

async function main() {
  if (cmd === "landmarks") {
    await refreshLandmarks(process.argv.includes("--refresh"));
    return buildSearchIndex();
  }
  if (cmd === "osm" || cmd === "all") {
    console.log("Ingesting OSM campus layers…");
    await ingestOsm();
  }
  if (cmd === "gtfs" || cmd === "all") {
    console.log("Ingesting UVA GTFS…");
    await ingestGtfs();
  }
  if (cmd === "all" || cmd === "search" || cmd === "gtfs") {
    console.log("Building search index…");
    buildSearchIndex();
  }
  writeFileSync(
    resolve(PROCESSED, "manifest.json"),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        sources: {
          osm: "OpenStreetMap Overpass (ODbL)",
          gtfs: "UVA TransLoc GTFS (https://uva.transloc.com/Secure/Admin/Reports/GTFSDownload.aspx)",
        },
        note: "Indoor rooms/entrances are scaffolded for later authoritative UVA GES data.",
      },
      null,
      2,
    ),
  );
  console.log("Done. Processed data → data/processed/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
