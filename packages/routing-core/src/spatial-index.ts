import type { GraphNode, RoutingGraph } from "./index.js";
import { haversineMeters } from "./index.js";

/** Simple geographic grid for nearest-node queries on campus graphs. */
export class NodeSpatialIndex {
  private cells = new Map<string, GraphNode[]>();
  private cellSizeDeg: number;

  constructor(cellSizeMeters = 40) {
    // ~111_320 m per degree latitude
    this.cellSizeDeg = cellSizeMeters / 111_320;
  }

  static fromGraph(graph: RoutingGraph, cellSizeMeters = 40): NodeSpatialIndex {
    const index = new NodeSpatialIndex(cellSizeMeters);
    for (const node of graph.nodes.values()) {
      index.insert(node);
    }
    return index;
  }

  insert(node: GraphNode): void {
    const key = this.key(node.lon, node.lat);
    const list = this.cells.get(key);
    if (list) list.push(node);
    else this.cells.set(key, [node]);
  }

  /** Exact radius filter for vehicle access, including longitude cells at UVA's latitude. */
  within(lon: number, lat: number, meters: number) {
    const latitudeSpan = meters / 111_000;
    const longitudeSpan = latitudeSpan / Math.cos((Math.abs(lat) + latitudeSpan) * Math.PI / 180);
    const matches: { node: GraphNode; distance: number }[] = [];
    const check = (nodes: GraphNode[]) => {
      for (const node of nodes) {
        const distance = haversineMeters(lon, lat, node.lon, node.lat);
        if (distance <= meters) matches.push({ node, distance });
      }
    };
    if (Math.abs(lat) + latitudeSpan >= 89 || Math.abs(lon) + longitudeSpan >= 180) {
      for (const nodes of this.cells.values()) check(nodes);
    } else {
      const cell = (x: number) => Math.floor(x / this.cellSizeDeg);
      for (let x = cell(lon - longitudeSpan); x <= cell(lon + longitudeSpan); x++) {
        for (let y = cell(lat - latitudeSpan); y <= cell(lat + latitudeSpan); y++) {
          const nodes = this.cells.get(`${x}:${y}`);
          if (nodes) check(nodes);
        }
      }
    }
    return matches;
  }

  nearest(lon: number, lat: number, maxMeters = 250): GraphNode | null {
    const radiusCells = Math.ceil(maxMeters / (this.cellSizeDeg * 111_320)) + 1;
    const cx = Math.floor(lon / this.cellSizeDeg);
    const cy = Math.floor(lat / this.cellSizeDeg);
    let best: GraphNode | null = null;
    let bestD = maxMeters;

    for (let dx = -radiusCells; dx <= radiusCells; dx++) {
      for (let dy = -radiusCells; dy <= radiusCells; dy++) {
        const list = this.cells.get(`${cx + dx}:${cy + dy}`);
        if (!list) continue;
        for (const node of list) {
          const d = haversineMeters(lon, lat, node.lon, node.lat);
          if (d < bestD) {
            bestD = d;
            best = node;
          }
        }
      }
    }
    return best;
  }

  private key(lon: number, lat: number): string {
    return `${Math.floor(lon / this.cellSizeDeg)}:${Math.floor(lat / this.cellSizeDeg)}`;
  }
}
