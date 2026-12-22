import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

/**
 * Our own night map, drawn from OpenStreetMap vector tiles (OpenFreeMap, OpenMapTiles schema).
 * Warm asphalt tones with few labels, so the lime route is the brightest thing on screen.
 */
const ink = {
  ground: "#1A1912",
  built: "#201F17",
  green: "#1F2417",
  water: "#0C0E0A",
  shore: "#2B2F22",
  lane: "#2E2C21",
  street: "#3D3A2C",
  road: "#524E3B",
  highway: "#6B654A",
  rail: "#333125",
  label: "#A39C82",
  labelDim: "#7E785F",
};

type Filter = ExpressionSpecification;
const classIs = (...names: string[]): Filter => ["match", ["get", "class"], names, true, false];
const notTunnel: Filter = ["!=", ["get", "brunnel"], "tunnel"];
const widthAt = (z10: number, z14: number, z18: number): ExpressionSpecification => ["interpolate", ["exponential", 1.5], ["zoom"], 10, z10, 14, z14, 18, z18];

const line = (id: string, classes: string[], color: string, width: ExpressionSpecification, minzoom = 0): LayerSpecification => ({
  id, type: "line", source: "osm", "source-layer": "transportation", minzoom,
  filter: ["all", classIs(...classes), notTunnel],
  layout: { "line-cap": "round", "line-join": "round" },
  paint: { "line-color": color, "line-width": width },
});

const name: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name"]];
const font = ["Noto Sans Regular"];

export const NIGHT_MAP: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    osm: {
      type: "vector",
      url: "https://tiles.openfreemap.org/planet",
      attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    },
  },
  layers: [
    { id: "ground", type: "background", paint: { "background-color": ink.ground } },
    { id: "built", type: "fill", source: "osm", "source-layer": "landuse", filter: classIs("residential", "commercial", "retail", "industrial"), paint: { "fill-color": ink.built } },
    { id: "wood", type: "fill", source: "osm", "source-layer": "landcover", filter: classIs("wood", "grass"), paint: { "fill-color": ink.green, "fill-opacity": 0.7 } },
    { id: "park", type: "fill", source: "osm", "source-layer": "park", paint: { "fill-color": ink.green } },
    { id: "water", type: "fill", source: "osm", "source-layer": "water", paint: { "fill-color": ink.water, "fill-outline-color": ink.shore } },
    { id: "river", type: "line", source: "osm", "source-layer": "waterway", paint: { "line-color": ink.water, "line-width": widthAt(0.6, 1.6, 6) } },
    { id: "building", type: "fill", source: "osm", "source-layer": "building", minzoom: 14, paint: { "fill-color": "#27251B" } },
    line("rail", ["rail", "transit"], ink.rail, widthAt(0.5, 1, 2), 11),
    line("lane", ["service", "track", "path"], ink.lane, widthAt(0.2, 0.8, 6), 14),
    line("street", ["minor"], ink.street, widthAt(0.3, 1.8, 14), 12),
    line("road", ["tertiary", "secondary"], ink.road, widthAt(0.7, 3, 18), 9),
    line("main-road", ["primary", "trunk"], ink.road, widthAt(1.2, 4.2, 22)),
    line("highway", ["motorway"], ink.highway, widthAt(1.6, 5, 24)),
    {
      id: "street-name", type: "symbol", source: "osm", "source-layer": "transportation_name", minzoom: 14,
      layout: { "symbol-placement": "line", "text-field": name, "text-font": font, "text-size": 11 },
      paint: { "text-color": ink.labelDim, "text-halo-color": ink.ground, "text-halo-width": 1.4 },
    },
    {
      id: "water-name", type: "symbol", source: "osm", "source-layer": "water_name",
      layout: { "text-field": name, "text-font": font, "text-size": 11, "text-max-width": 7 },
      paint: { "text-color": "#5F6450", "text-halo-color": ink.water, "text-halo-width": 1 },
    },
    {
      id: "area-name", type: "symbol", source: "osm", "source-layer": "place", minzoom: 11,
      filter: classIs("suburb", "neighbourhood", "village", "hamlet"),
      layout: { "text-field": name, "text-font": font, "text-size": 11.5, "text-max-width": 7 },
      paint: { "text-color": ink.labelDim, "text-halo-color": ink.ground, "text-halo-width": 1.4 },
    },
    {
      id: "city-name", type: "symbol", source: "osm", "source-layer": "place", filter: classIs("city", "town"),
      layout: { "text-field": name, "text-font": font, "text-size": ["interpolate", ["linear"], ["zoom"], 5, 11, 12, 16], "text-max-width": 8 },
      paint: { "text-color": ink.label, "text-halo-color": ink.ground, "text-halo-width": 1.6 },
    },
  ],
};

/**
 * With Google data there is no map underneath: Google's terms (sections 15.2 and 20.2 of the
 * service terms) do not allow Places or Routes results on a non-Google map, but do allow them
 * with no map at all (15.1 and 20.1).
 */
export const PLAIN_CHART: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "ground", type: "background", paint: { "background-color": ink.ground } }],
};
