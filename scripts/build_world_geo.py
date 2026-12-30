"""Converts public-domain Natural Earth TopoJSON (world-atlas@2/countries-110m.json)
into a compact offline-ready GeoJSON bundle for ECharts at docs/dashboard/data/world_geo.js.

No external TopoJSON npm packages required; decoding is implemented in pure Python.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from countries_config import load_countries  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_JS = REPO_ROOT / "docs" / "dashboard" / "data" / "world_geo.js"
TOPO_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json"

# Extra ISO numeric -> ISO-2 codes for common non-tracked countries (helps clean tooltips on hover)
EXTRA_NUMERIC_TO_NAME: dict[str, str] = {
    "012": "DZ", "024": "AO", "050": "BD", "100": "BG", "112": "BY", "152": "CL",
    "188": "CR", "191": "HR", "192": "CU", "203": "CZ", "208": "DK", "218": "EC",
    "231": "ET", "246": "FI", "268": "GE", "288": "GH", "300": "GR", "320": "GT",
    "344": "HK", "364": "IR", "368": "IQ", "372": "IE", "400": "JO", "404": "KE",
    "422": "LB", "434": "LY", "458": "MY", "504": "MA", "512": "OM", "524": "NP",
    "554": "NZ", "586": "PK", "591": "PA", "600": "PY", "620": "PT", "634": "QA",
    "642": "RO", "682": "SA", "688": "RS", "703": "SK", "705": "SI", "729": "SD",
    "756": "CH", "760": "SY", "764": "TH", "784": "AE", "788": "TN", "858": "UY",
    "862": "VE", "887": "YE",
}


def decode_arc(arc: list[list[int]], scale: tuple[float, float], translate: tuple[float, float]) -> list[list[float]]:
    sx, sy = scale
    tx, ty = translate
    x = 0
    y = 0
    coords: list[list[float]] = []
    for dx, dy in arc:
        x += dx
        y += dy
        lon = round(x * sx + tx, 3)
        lat = round(y * sy + ty, 3)
        coords.append([lon, lat])
    return coords


def decode_ring(arc_indices: list[int], decoded_arcs: list[list[list[float]]]) -> list[list[float]]:
    ring: list[list[float]] = []
    for idx in arc_indices:
        pts = decoded_arcs[idx] if idx >= 0 else list(reversed(decoded_arcs[~idx]))
        if not ring:
            ring.extend(pts)
        else:
            ring.extend(pts[1:])
    return ring


def _split_antimeridian_ring(ring: list[list[float]]) -> list[list[float]]:
    """Prevents ECharts horizontal streak artifacts across the ±180° antimeridian (e.g., Russia/Chukotka)."""
    # Keep western-most antimeridian outlier longitudes clipped cleanly to +180° / -180°
    if not ring:
        return ring
    lons = [p[0] for p in ring]
    if max(lons) - min(lons) > 300:
        # Chukotka peninsula wraps from +179° to -170° in Natural Earth 110m data; clamp the small negative tail
        neg_cnt = sum(1 for x in lons if x < 0)
        pos_cnt = sum(1 for x in lons if x >= 0)
        if neg_cnt < pos_cnt:
            return [[179.999 if p[0] < 0 else p[0], p[1]] for p in ring]
        return [[-179.999 if p[0] > 0 else p[0], p[1]] for p in ring]
    return ring


def topojson_to_geojson(topo: dict, num_to_iso2: dict[str, str]) -> dict:
    transform = topo["transform"]
    scale = (float(transform["scale"][0]), float(transform["scale"][1]))
    translate = (float(transform["translate"][0]), float(transform["translate"][1]))
    decoded_arcs = [decode_arc(arc, scale, translate) for arc in topo["arcs"]]

    geometries = topo["objects"]["countries"]["geometries"]
    features: list[dict] = []

    for geom in geometries:
        raw_id = str(geom.get("id", "")).zfill(3)
        # Skip Antarctica (010) to keep the map projection crisp and focused on inhabited nations
        if raw_id == "010":
            continue
        props = geom.get("properties") or {}
        fallback_name = str(props.get("name", f"ISO-{raw_id}")).strip()
        iso2 = num_to_iso2.get(raw_id) or EXTRA_NUMERIC_TO_NAME.get(raw_id) or fallback_name
        gtype = geom.get("type")
        if gtype == "Polygon":
            coords = [_split_antimeridian_ring(decode_ring(r, decoded_arcs)) for r in geom["arcs"]]
        elif gtype == "MultiPolygon":
            coords = [[_split_antimeridian_ring(decode_ring(r, decoded_arcs)) for r in poly] for poly in geom["arcs"]]
        else:
            continue

        # In ECharts GeoJSON maps, `properties.name` is the join key matched by series data `name`.
        features.append(
            {
                "type": "Feature",
                "id": iso2,
                "properties": {
                    "name": iso2,
                    "displayName": fallback_name,
                    "isoNumeric": raw_id,
                },
                "geometry": {
                    "type": gtype,
                    "coordinates": coords,
                },
            }
        )

    return {"type": "FeatureCollection", "features": features}


def main() -> int:
    countries = load_countries()
    num_to_iso2 = {c.iso_numeric: c.country_code for c in countries}

    print(f"[world_geo] Downloading Natural Earth TopoJSON from {TOPO_URL} ...", flush=True)
    resp = requests.get(
        TOPO_URL,
        headers={"User-Agent": "chess-com-data-analysis/1.0 (geo-build)"},
        timeout=30,
    )
    resp.raise_for_status()
    topo = resp.json()

    geojson = topojson_to_geojson(topo, num_to_iso2)
    present_iso2 = {f["properties"]["name"] for f in geojson["features"]}
    missing = sorted(set(num_to_iso2.values()) - present_iso2)
    if missing:
        raise RuntimeError(f"Missing tracked countries in generated GeoJSON: {missing}")

    OUT_JS.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(geojson, separators=(",", ":"), ensure_ascii=False)
    OUT_JS.write_text(f"window.WORLD_GEOJSON = {payload};\n", encoding="utf-8")
    size_kb = OUT_JS.stat().st_size / 1024.0
    print(
        f"[world_geo] Wrote {OUT_JS} ({len(geojson['features'])} features, all {len(countries)} tracked countries verified, {size_kb:.1f} KB)",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
