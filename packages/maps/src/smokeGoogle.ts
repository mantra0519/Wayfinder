import { GoogleMapsProvider } from "./google/googleMapsProvider.ts";
import { ResilientMapsProvider } from "./resilientMapsProvider.ts";

const apiKey = process.env.GOOGLE_MAPS_API_KEY;
if (!apiKey) {
  console.error("GOOGLE_MAPS_API_KEY is not set. Put it in .env at the repository root.");
  process.exit(1);
}

const maps = new ResilientMapsProvider(new GoogleMapsProvider({ apiKey }));
const downtown = { lat: 47.5615, lng: -52.7126 };

try {
  console.log("1. Places text search: 'Avalon Mall' near downtown St. John's");
  const malls = await maps.searchPlaces({ text: "Avalon Mall St. John's", near: downtown, maxResults: 3 });
  for (const place of malls) {
    console.log(`   - ${place.name} | ${place.address ?? "no address"} | accessible parking: ${place.accessibleParking}`);
  }
  const mall = malls[0];
  if (!mall) throw new Error("No place found");

  console.log("2. Route: downtown to the first result (traffic-unaware, Essentials SKU)");
  const route = await maps.computeRoute({ origin: downtown, destination: mall.location });
  console.log(`   ${(route.distanceMeters / 1000).toFixed(1)} km, ${Math.round(route.durationSeconds / 60)} min, ${route.polyline.length} polyline points, source=${route.source}`);

  console.log("3. Travel-time matrix: the same two points (4 pairs), used to order stops");
  const points = [downtown, mall.location];
  const matrix = await maps.computeRouteMatrix(points, points);
  console.log(`   ${matrix.cells.filter((c) => c.durationSeconds !== null).length} of ${matrix.cells.length} pairs have a time`);

  console.log("OK: places, routes and the travel-time matrix all work with this key.");
} catch (error) {
  const kind = (error as { kind?: string }).kind ?? "unknown";
  console.error(`FAILED (${kind}): ${(error as Error).message}`);
  if (kind === "unauthorized") {
    console.error("Check that Places API (New) and Routes API are enabled for this key in Google Cloud Console.");
  }
  process.exitCode = 1;
}
