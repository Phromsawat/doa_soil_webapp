"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Marker,
  useMap,
  useMapEvents,
} from "react-leaflet"
import type { FeatureCollection, Feature } from "geojson"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { Plus, Minus, Map, Layers, X } from "lucide-react"
import SearchBar, { type SearchEntry } from "./SearchBar"

// --- Base Map Definitions ---
// Preview tiles show Thailand area (tile x=24,y=14 at z=5)
const BASE_MAPS = [
  {
    id: "google_road",
    label: "Google Maps",
    url: "https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}",
    subdomains: "0123",
    attribution: "© Google",
    preview: "https://mt0.google.com/vt/lyrs=m&x=24&y=14&z=5",
  },
  {
    id: "google_satellite",
    label: "Google Satellite",
    url: "https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}",
    subdomains: "0123",
    attribution: "© Google",
    preview: "https://mt0.google.com/vt/lyrs=s&x=24&y=14&z=5",
  },
  {
    id: "bing",
    label: "Bing Map",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
    subdomains: undefined,
    attribution: "© Esri",
    preview: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/5/14/24",
  },
  {
    id: "osm",
    label: "OpenStreetMap",
    url: "/api/map-tiles/{z}/{x}/{y}",
    subdomains: undefined,
    attribution: "© OpenStreetMap contributors",
    preview: "https://tile.openstreetmap.org/5/24/14.png",
  },
] as const

type BaseMapId = typeof BASE_MAPS[number]["id"]

import {
  NUTRIENTS,
  LAYERS,
  NUTRIENT_META,
  LEVEL_COLORS,
  LEVEL_LABEL_TH,
  SOIL_BOUNDS,
  classify,
  soilScore,
  haversineKm,
  type Layer,
  type SoilLevel,
} from "@/lib/soil/grid"
import { lookupThaiArea } from "@/lib/soil/thaiArea"
// แผนที่แสดงเป็นจุดรายตำบล — raster เดิม (soil_grid / public/soil-maps) ยังเก็บไว้แต่ไม่แสดงแล้ว
// กดที่จุด = ดูค่าของจุดนั้น, กดที่อื่น / ตำแหน่งของฉัน = ดูค่าของจุดที่ใกล้ที่สุด
// (ไม่จำกัดระยะ แต่กดนอกประเทศไทยไม่ขึ้นค่า)
import { listSoilPoints, type SoilPoint } from "@/lib/supabase/soilPoints"
import { createClient } from "@/lib/supabase/client"
import FitNumber from "@/components/ui/FitNumber"

type BoundaryId = "provinces" | "districts" | "subdistricts"
const BOUNDARY_LAYERS: Array<{
  id: BoundaryId
  label: string
  staticFile: string
  color: string
  weight: number
}> = [
  { id: "provinces", label: "จังหวัด", staticFile: "provinces", color: "#111111", weight: 2.5 },
  { id: "districts", label: "อำเภอ", staticFile: "amphoe", color: "#111111", weight: 2.5 },
  { id: "subdistricts", label: "ตำบล", staticFile: "subdistrict", color: "#111111", weight: 2.5 },
]


const pinIcon = L.icon({
  iconUrl: "/img/three.svg",
  iconSize: [36, 42],
  iconAnchor: [18, 38],
})

function ClickHandler({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng)
    },
  })
  return null
}

const FILE_TO_BOUNDARY_ID: Record<string, BoundaryId> = {
  provinces: "provinces",
  amphoe: "districts",
  subdistrict: "subdistricts",
}

type SearchBoundaryConfig = {
  file: "amphoe" | "subdistrict"
  boundaryId: BoundaryId
  matches: (feature: Feature) => boolean
}

type BoundarySegment = {
  start: [number, number]
  end: [number, number]
  count: number
}

// Show only shared edges between child areas. The selected parent area supplies
// the outer edge, so two sources can never draw slightly different outer lines.
function getInternalBoundaryLines(features: Feature[]): FeatureCollection {
  const segments = new globalThis.Map<string, BoundarySegment>()

  function coordinateKey([lng, lat]: [number, number]) {
    return `${lng.toFixed(7)},${lat.toFixed(7)}`
  }

  for (const feature of features) {
    const geometry = feature.geometry
    const rings = geometry?.type === "Polygon"
      ? geometry.coordinates
      : geometry?.type === "MultiPolygon"
        ? geometry.coordinates.flat()
        : []

    for (const ring of rings) {
      for (let index = 1; index < ring.length; index += 1) {
        const previous = ring[index - 1]
        const current = ring[index]
        const start: [number, number] = [previous[0], previous[1]]
        const end: [number, number] = [current[0], current[1]]
        const startKey = coordinateKey(start)
        const endKey = coordinateKey(end)
        const key = startKey < endKey ? `${startKey}|${endKey}` : `${endKey}|${startKey}`
        const segment = segments.get(key)

        if (segment) {
          segment.count += 1
        } else {
          segments.set(key, { start, end, count: 1 })
        }
      }
    }
  }

  return {
    type: "FeatureCollection",
    features: Array.from(segments.values())
      .filter((segment) => segment.count > 1)
      .map((segment) => ({
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: [segment.start, segment.end] },
      })),
  }
}

function HighlightLayer({ feature }: { feature: Feature }) {
  const map = useMap()
  useEffect(() => {
    const layer = L.geoJSON(feature, {
      // ไม่รับคลิก — ให้คลิกทะลุไปถึงจุดค่าดินที่อยู่ใต้กรอบ
      interactive: false,
      style: {
        color: "#3b82f6",
        weight: 3,
        opacity: 1,
        fillColor: "#3b82f6",
        fillOpacity: 0.22,
      },
    })
    layer.addTo(map)
    return () => { map.removeLayer(layer) }
  }, [map, feature])
  return null
}

function BoundaryLayer({ data, color, weight, opacity, labelProperty, smoothFactor = 1 }: {
  data: FeatureCollection
  color: string
  weight: number
  opacity: number
  labelProperty?: string
  smoothFactor?: number
}) {
  const map = useMap()
  const layerRef = useRef<L.GeoJSON | null>(null)

  useEffect(() => {
    const labeledNames = new Set<string>()
    const layer = L.geoJSON(data, {
      interactive: false, // เส้นขอบเขตไม่รับคลิก — คลิกจุดค่าดินที่อยู่ใต้เส้นได้ (ป้ายชื่อยังแสดง)
      style: {
        color,
        weight,
        opacity,
        fillOpacity: 0,
        lineCap: "round",
        lineJoin: "round",
      },
      onEachFeature(feature, featureLayer) {
        if (featureLayer instanceof L.Polyline) {
          featureLayer.options.smoothFactor = smoothFactor
        }
        const label = labelProperty ? feature.properties?.[labelProperty] : null
        if (typeof label === "string" && label && !labeledNames.has(label)) {
          labeledNames.add(label)
          featureLayer.bindTooltip(label, {
            permanent: true,
            direction: "center",
            className: "boundary-name-label",
          })
        }
      },
    })
    layer.addTo(map)
    layerRef.current = layer
    return () => { map.removeLayer(layer) }
  }, [map, data, color, weight, opacity, labelProperty, smoothFactor])

  useEffect(() => {
    layerRef.current?.setStyle({ color, weight, opacity, fillOpacity: 0 })
  }, [color, weight, opacity])

  return null
}

function MapRef({ onReady }: { onReady: (map: L.Map) => void }) {
  const map = useMap()
  useEffect(() => { onReady(map) }, [map, onReady])
  return null
}

// Safari changes the visual viewport as its address bar appears or collapses.
// Leaflet otherwise keeps the dimensions captured at mount and leaves blank tiles.
function MapSizeInvalidator() {
  const map = useMap()

  useEffect(() => {
    let frame = 0
    const invalidate = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        map.invalidateSize({ pan: false, debounceMoveend: true })
      })
    }

    const containerObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(invalidate)
    containerObserver?.observe(map.getContainer())
    const viewport = window.visualViewport
    viewport?.addEventListener("resize", invalidate)
    window.addEventListener("orientationchange", invalidate)

    invalidate()
    const initialTimer = window.setTimeout(invalidate, 250)

    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(initialTimer)
      containerObserver?.disconnect()
      viewport?.removeEventListener("resize", invalidate)
      window.removeEventListener("orientationchange", invalidate)
    }
  }, [map])

  return null
}

// จัดกรอบให้เห็นทั้งประเทศไทยตอนโหลด
function FitThailand() {
  const map = useMap()
  useEffect(() => {
    map.fitBounds(SOIL_BOUNDS, { padding: [20, 20] })
  }, [map])
  return null
}

function LevelBadge({ level }: { level: SoilLevel | null }) {
  if (!level) return <span className="text-gray-400">—</span>
  return (
    <span
      className="inline-block rounded-full px-2 py-0.5 text-xs font-semibold text-gray-800"
      style={{ background: LEVEL_COLORS[level] }}
    >
      {LEVEL_LABEL_TH[level]}
    </span>
  )
}

// เส้นขอบจุด — เข้มกว่าสีพื้น (พาสเทล) ให้เห็นชัดบนแผนที่ฐานสีอ่อน
const POINT_STROKE: Record<SoilLevel, string> = {
  low: "#C9574C",
  medium: "#D4913A",
  high: "#5E9E57",
}

function pointLevel(pt: SoilPoint, layer: Layer): SoilLevel | null {
  if (layer === "sum") {
    const score = soilScore(pt.om, pt.p, pt.k)
    return score == null ? null : classify("sum", score)
  }
  return classify(layer, pt[layer])
}

export default function SoilMaps() {
  const [active, setActive] = useState<Layer | null>("om")
  // จุดที่กดเลือก (การ์ดข้อมูลด้านล่าง) และตำแหน่งของฉัน (หมุด)
  const [selected, setSelected] = useState<SoilPoint | null>(null)
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null)
  // ตำแหน่งที่ใช้หาจุดใกล้สุด (กดบนแผนที่ / ตำแหน่งของฉัน) — km = ระยะถึงจุดที่เลือก
  // outside = อยู่นอกประเทศไทย (ไม่ขึ้นค่า)
  const [origin, setOrigin] = useState<{
    lat: number
    lng: number
    fromMe: boolean
    km: number | null
    outside: boolean
  } | null>(null)
  // กดหลายครั้งติดกัน — ใช้ผลของครั้งล่าสุดเท่านั้น (ตรวจพื้นที่ผ่าน API ช้ากว่าการกด)
  const pickRequestRef = useRef(0)
  const [points, setPoints] = useState<SoilPoint[]>([])
  // จุด 700+ จุด วาดบน canvas เร็วกว่า SVG มาก
  const pointRenderer = useMemo(() => L.canvas({ padding: 0.5 }), [])
  const [mapInstance, setMapInstance] = useState<L.Map | null>(null)
  const [activeBase, setActiveBase] = useState<BaseMapId>("osm")
  const [showBasePanel, setShowBasePanel] = useState(false)
  const [showLayerPanel, setShowLayerPanel] = useState(false)
  const [compassHeading, setCompassHeading] = useState(0)
  const [activeBoundaries, setActiveBoundaries] = useState<Set<BoundaryId>>(new Set())
  const [boundaryOpacity, setBoundaryOpacity] = useState(0.7)
  const [soilOpacity, setSoilOpacity] = useState(0.85)
  const [boundaryData, setBoundaryData] = useState<Partial<Record<BoundaryId, FeatureCollection>>>({})
  const [boundaryLoading, setBoundaryLoading] = useState<Set<BoundaryId>>(new Set())
  const [highlightFeature, setHighlightFeature] = useState<Feature | null>(null)
  const [searchBoundaryData, setSearchBoundaryData] = useState<FeatureCollection | null>(null)
  const [searchBoundaryLines, setSearchBoundaryLines] = useState<FeatureCollection | null>(null)
  const [searchBoundaryLabelProperty, setSearchBoundaryLabelProperty] = useState<string | null>(null)
  const boundaryRefs = useRef<Partial<Record<BoundaryId, L.GeoJSON>>>({})
  const mapRef = useRef<L.Map | null>(null)
  const searchRequestRef = useRef(0)
  const handleMapReady = useCallback((map: L.Map) => { setMapInstance(map); mapRef.current = map }, [])

  useEffect(() => {
    listSoilPoints().then(setPoints).catch(() => setPoints([]))
  }, [])

  function getBoundaryOpacity(_id: BoundaryId) { return boundaryOpacity }
  function updateBoundaryOpacity(val: number) {
    setBoundaryOpacity(val)
    BOUNDARY_LAYERS.forEach(({ id, color, weight }) => {
      const ref = boundaryRefs.current[id]
      if (ref) ref.setStyle({ color, weight, opacity: val, fillOpacity: 0 })
    })
  }

  useEffect(() => {
    function handleOrientation(e: DeviceOrientationEvent) {
      if (e.alpha != null) setCompassHeading(e.alpha)
    }
    window.addEventListener("deviceorientation", handleOrientation, true)
    return () => window.removeEventListener("deviceorientation", handleOrientation, true)
  }, [])

  async function toggleBoundary(id: BoundaryId) {
    const next = new Set(activeBoundaries)
    if (next.has(id)) {
      next.delete(id)
      setActiveBoundaries(next)
      return
    }
    if (!boundaryData[id]) {
      setBoundaryLoading(prev => { const s = new Set(prev); s.add(id); return s })
      const layer = BOUNDARY_LAYERS.find(l => l.id === id)!
      try {
        // โหลดจากไฟล์ static (ความละเอียดสูง + topology สะอาด ไม่มีเส้นเหลื่อม)
        const res = await fetch(`/boundaries/${layer.staticFile}.geojson`)
        if (!res.ok) throw new Error(`โหลด ${layer.staticFile}.geojson ไม่สำเร็จ (${res.status})`)
        const data = (await res.json()) as FeatureCollection
        setBoundaryData(prev => ({ ...prev, [id]: data }))
      } catch (err) {
        console.error("Error loading boundary:", err)
      }
      setBoundaryLoading(prev => { const s = new Set(prev); s.delete(id); return s })
    }
    next.add(id)
    setActiveBoundaries(next)
  }

  function resetNorth() {
    if (!mapInstance) return
    mapInstance.fitBounds(SOIL_BOUNDS, { padding: [20, 20] })
  }

  async function handleSearchSelect(entry: SearchEntry) {
    const requestId = ++searchRequestRef.current
    const [minLng, minLat, maxLng, maxLat] = entry.b
    mapRef.current?.fitBounds([[minLat, minLng], [maxLat, maxLng]], { padding: [40, 40], maxZoom: 14 })

    // ค้นหาตำบล → ตำบลที่มีจุดข้อมูลเลือกจุดนั้น ไม่มีก็ใช้จุดที่ใกล้กลางตำบลที่สุด
    // (ค้นอำเภอ/จังหวัดกว้างเกินจะเลือกจุดเดียว จึงไม่เลือก)
    const own = entry.t === "sub"
      ? points.find((pt) => pt.subdistrict === entry.nth && pt.district === entry.dth && pt.province === entry.pth)
      : undefined
    // ตำบลจากผลค้นหาอยู่ในไทยแน่นอน ไม่ต้องตรวจพื้นที่ (กลางกรอบของตำบลริมทะเลอาจตกทะเล)
    pickRequestRef.current++
    if (own) {
      setSelected(own)
      setOrigin(null)
    } else if (entry.t === "sub") {
      const lat = (minLat + maxLat) / 2
      const lng = (minLng + maxLng) / 2
      const near = nearestPoint(lat, lng)
      setSelected(near?.pt ?? null)
      setOrigin({ lat, lng, fromMe: false, km: near?.km ?? null, outside: false })
    } else {
      setSelected(null)
      setOrigin(null)
    }

    const boundaryId = FILE_TO_BOUNDARY_ID[entry.f]
    let geojson = boundaryData[boundaryId]

    if (!geojson) {
      try {
        const res = await fetch(`/boundaries/${entry.f}.geojson`)
        if (res.ok) {
          geojson = (await res.json()) as FeatureCollection
          setBoundaryData((prev) => ({ ...prev, [boundaryId]: geojson! }))
        }
      } catch { /* ignore */ }
    }

    if (entry.i >= 0) {
      const feat = geojson?.features[entry.i]
      setHighlightFeature(feat ?? null)
    } else {
      setHighlightFeature(null)
    }

    const childBoundary: SearchBoundaryConfig | null = entry.t === "prov"
      ? {
          file: "amphoe",
          boundaryId: "districts",
          matches: (feature) => feature.properties?.P_NAME_T === entry.nth,
        }
      : entry.t === "dist" && entry.pth
        ? {
            file: "subdistrict",
            boundaryId: "subdistricts",
            matches: (feature) =>
              feature.properties?.P_NAME_T === entry.pth &&
              feature.properties?.A_NAME_T === entry.nth,
          }
        : null

    setSearchBoundaryData(null)
    setSearchBoundaryLines(null)
    setSearchBoundaryLabelProperty(null)
    if (!childBoundary) return

    let childGeojson = boundaryData[childBoundary.boundaryId]
    if (!childGeojson) {
      try {
        const res = await fetch(`/boundaries/${childBoundary.file}.geojson`)
        if (res.ok) {
          childGeojson = (await res.json()) as FeatureCollection
          setBoundaryData((prev) => ({ ...prev, [childBoundary.boundaryId]: childGeojson! }))
        }
      } catch {
        return
      }
    }

    // Ignore a slow prior search after the user has selected a different area.
    if (requestId !== searchRequestRef.current || !childGeojson) return
    const childFeatures = childGeojson.features.filter(childBoundary.matches)
    setSearchBoundaryData({
      type: "FeatureCollection",
      features: childFeatures,
    })
    setSearchBoundaryLines(getInternalBoundaryLines(childFeatures))
    setSearchBoundaryLabelProperty(
      entry.t === "prov" ? "A_NAME_T" : entry.t === "dist" ? "T_NAME_T" : null
    )
  }

  function clearSearchBoundaries() {
    searchRequestRef.current += 1
    setHighlightFeature(null)
    setSearchBoundaryData(null)
    setSearchBoundaryLines(null)
    setSearchBoundaryLabelProperty(null)
  }

  const currentBase = BASE_MAPS.find((b) => b.id === activeBase)!

  const meta = active ? NUTRIENT_META[active] : null
  const score = selected ? soilScore(selected.om, selected.p, selected.k) : null
  const sumLevel = score != null ? classify("sum", score) : null

  // จุดตัวอย่างที่ใกล้ที่สุด (ไม่จำกัดระยะ) — นับเฉพาะจุดที่แสดงอยู่ในชั้นข้อมูลที่เปิด
  // ผู้ใช้จึงเห็นว่าค่ามาจากจุดไหน
  function nearestPoint(lat: number, lng: number): { pt: SoilPoint; km: number } | null {
    let best: { pt: SoilPoint; km: number } | null = null
    for (const pt of points) {
      if (active && !pointLevel(pt, active)) continue
      const km = haversineKm(lat, lng, pt.lat, pt.lng)
      if (!best || km < best.km) best = { pt, km }
    }
    return best
  }

  // กดบนแผนที่ / ตำแหน่งของฉัน — นอกประเทศไทย (ทะเล, ประเทศเพื่อนบ้าน) ไม่ขึ้นค่า
  async function selectNearest(lat: number, lng: number, fromMe: boolean) {
    const req = ++pickRequestRef.current
    const place = await lookupThaiArea(lat, lng)
    if (req !== pickRequestRef.current) return
    // ตรวจพื้นที่ไม่ได้ (เครือข่าย) — ยังให้ค่าจุดใกล้สุด ดีกว่าไม่ขึ้นอะไรเลย
    if (place.status === "outside") {
      setSelected(null)
      setOrigin({ lat, lng, fromMe, km: null, outside: true })
      return
    }
    const near = nearestPoint(lat, lng)
    setSelected(near?.pt ?? null)
    setOrigin({ lat, lng, fromMe, km: near?.km ?? null, outside: false })
  }

  function goToMyLocation() {
    if (!navigator.geolocation || !mapInstance) return
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords
        mapInstance.setView([lat, lng], 12)
        setMyLocation({ lat, lng })
        selectNearest(lat, lng, true)
      },
      () => {}
    )
  }

  return (
    <div className="relative h-[calc(100dvh-4rem)] w-full overflow-hidden">
      <style>{`
        .leaflet-tooltip.boundary-name-label{
          background:transparent;
          border:0;
          box-shadow:none;
          color:#4b5563;
          font-family:var(--font-thai),sans-serif;
          font-size:12px;
          font-weight:700;
          text-shadow:1px 1px 0 #fff,-1px -1px 0 #fff,1px -1px 0 #fff,-1px 1px 0 #fff;
          white-space:nowrap;
        }
        .leaflet-tooltip.boundary-name-label::before{display:none}
      `}</style>

      <MapContainer
        center={[13.2, 101]}
        zoom={6}
        zoomControl={false}
        scrollWheelZoom
        className="absolute inset-0 h-full w-full"
      >
        <TileLayer
          key={activeBase}
          attribution={currentBase.attribution}
          url={currentBase.url}
          {...(currentBase.subdomains ? { subdomains: currentBase.subdomains } : {})}
        />
        {active &&
          points.map((pt) => {
            const lv = pointLevel(pt, active)
            if (!lv) return null // ตำบลนี้ไม่มีข้อมูลของชั้นที่เลือก
            return (
              <CircleMarker
                key={`${active}-${pt.id}`}
                center={[pt.lat, pt.lng]}
                radius={6}
                renderer={pointRenderer}
                bubblingMouseEvents={false}
                pathOptions={{
                  color: POINT_STROKE[lv],
                  weight: 1,
                  opacity: Math.min(1, soilOpacity + 0.15),
                  fillColor: LEVEL_COLORS[lv],
                  fillOpacity: soilOpacity,
                }}
                eventHandlers={{
                  click: () => {
                    pickRequestRef.current++
                    setSelected(pt)
                    setOrigin(null)
                  },
                }}
              />
            )
          })}
        {selected && (
          <CircleMarker
            key={`selected-${selected.id}`}
            center={[selected.lat, selected.lng]}
            radius={10}
            interactive={false}
            pathOptions={{ color: "#1A4D2E", weight: 2.5, fill: false }}
          />
        )}
        {highlightFeature && <HighlightLayer key={JSON.stringify(highlightFeature.id ?? highlightFeature.properties)} feature={highlightFeature} />}
        {searchBoundaryData && (
          <BoundaryLayer
            key={`search-${searchBoundaryData.features.length}`}
            data={searchBoundaryData}
            color="#3b82f6"
            weight={0}
            opacity={0}
            labelProperty={searchBoundaryLabelProperty ?? undefined}
          />
        )}
        {searchBoundaryLines && (
          <BoundaryLayer
            key={`search-lines-${searchBoundaryLines.features.length}`}
            data={searchBoundaryLines}
            color="#3b82f6"
            weight={3}
            opacity={1}
            smoothFactor={1.25}
          />
        )}
        {BOUNDARY_LAYERS.map(({ id, color, weight }) => {
          const data = boundaryData[id]
          if (!activeBoundaries.has(id) || !data) return null
          return (
            <BoundaryLayer
              key={id}
              data={data}
              color={color}
              weight={weight}
              opacity={getBoundaryOpacity(id)}
            />
          )
        })}
        <Marker position={[13.0, 101.5]} icon={L.divIcon({
          className: "",
          html: `<span style="color:#6b7280;font-size:11px;font-weight:700;letter-spacing:0.12em;text-shadow:1px 1px 0 white,-1px -1px 0 white,1px -1px 0 white,-1px 1px 0 white;white-space:nowrap;pointer-events:none;user-select:none;">THAILAND</span>`,
          iconSize: [80, 14],
          iconAnchor: [40, 7],
        })} interactive={false} />
        {/* ตำแหน่งที่กดบนแผนที่ (ตำแหน่งของฉันมีหมุดของตัวเองอยู่แล้ว) */}
        {origin && !origin.fromMe && (
          <CircleMarker
            key={`origin-${origin.lat}-${origin.lng}`}
            center={[origin.lat, origin.lng]}
            radius={4}
            interactive={false}
            pathOptions={{ color: "#ffffff", weight: 2, fillColor: "#1A4D2E", fillOpacity: 1 }}
          />
        )}
        {myLocation && <Marker position={[myLocation.lat, myLocation.lng]} icon={pinIcon} />}
        {/* กดที่ว่างบนแผนที่ = ดูค่าของจุดตัวอย่างที่ใกล้ที่สุด */}
        <ClickHandler onPick={(lat, lng) => selectNearest(lat, lng, false)} />
        <FitThailand />
        <MapRef onReady={handleMapReady} />
        <MapSizeInvalidator />
      </MapContainer>

      {/* Zoom + Location + Base Map */}
      <div className="absolute right-3 top-44 lg:top-1/2 lg:-translate-y-1/2 z-[1000] flex flex-col gap-3 items-center">

        {/* Base Map Switcher Button */}
        <div className="group relative">
          {!showBasePanel && <span className="pointer-events-none absolute right-full mr-2 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-gray-800/75 px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity z-[1003]">แผนที่ฐาน</span>}
          <button
            onClick={() => { setShowBasePanel((v) => !v); setShowLayerPanel(false) }}
            aria-label="เปลี่ยนแผนที่ฐาน"
            className={`w-10 h-10 bg-white shadow-md border rounded-full flex items-center justify-center transition-colors ${
              showBasePanel ? "border-[#1A4D2E] text-[#1A4D2E] bg-green-50" : "border-gray-100 text-gray-700 hover:bg-gray-50"
            }`}
          >
            <Map className="w-5 h-5" strokeWidth={1.5} />
          </button>

          {/* Base Map Panel */}
          {showBasePanel && (
            <div className="absolute right-12 top-0 bg-white shadow-2xl ring-1 ring-black/8 rounded-2xl p-3 z-[1002] w-[168px]">
              <div className="relative flex items-center justify-center mb-2.5">
                <p className="font-semibold text-[13px] text-[#1A1A1A] leading-tight">แผนที่ฐาน</p>
                <button
                  onClick={() => setShowBasePanel(false)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                  aria-label="ปิด"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {BASE_MAPS.map((bm) => (
                  <button
                    key={bm.id}
                    onClick={() => { setActiveBase(bm.id); setShowBasePanel(false) }}
                    className="flex flex-col items-center gap-1.5 group"
                  >
                    <div
                      className={`w-[68px] h-[68px] rounded-xl overflow-hidden transition-all duration-150 flex-shrink-0 ${
                        activeBase === bm.id
                          ? "ring-[2.5px] ring-[#1A4D2E] ring-offset-[1.5px] shadow-md"
                          : "ring-1 ring-black/10 group-hover:ring-2 group-hover:ring-[#1A4D2E]/50 group-hover:shadow-sm"
                      }`}
                    >
                      <img
                        src={bm.preview}
                        alt={bm.label}
                        className="w-full h-full object-cover"
                        draggable={false}
                      />
                    </div>
                    <span className={`text-[10px] leading-tight text-center w-[68px] truncate ${
                      activeBase === bm.id
                        ? "text-gray-700 font-semibold"
                        : "text-gray-500 font-medium group-hover:text-gray-700"
                    }`}>
                      {bm.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>


        {/* Soil Layer Switcher */}
        <div className="group relative">
          {!showLayerPanel && <span className="pointer-events-none absolute right-full mr-2 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-gray-800/75 px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity z-[1003]">ชั้นข้อมูลดิน</span>}
          <button
            onClick={() => { setShowLayerPanel((v) => !v); setShowBasePanel(false) }}
            aria-label="เลือกชั้นข้อมูลดิน"
            className={`w-10 h-10 bg-white shadow-md border rounded-full flex items-center justify-center transition-colors ${
              showLayerPanel ? "border-[#1A4D2E] text-[#1A4D2E] bg-green-50" : "border-gray-100 text-gray-700 hover:bg-gray-50"
            }`}
          >
            <Layers className="w-5 h-5" strokeWidth={1.5} />
          </button>

          {showLayerPanel && (
            <div className="absolute right-12 top-1/2 -translate-y-1/2 bg-white shadow-2xl ring-1 ring-black/8 rounded-2xl p-3 z-[1002] w-[200px] max-h-[calc(100dvh-8rem)] overflow-y-auto lg:top-0 lg:translate-y-0 lg:max-h-[70vh]">
              <div className="relative flex items-center justify-center mb-2.5">
                <p className="font-semibold text-[13px] text-[#1A1A1A] leading-tight">ชั้นข้อมูล</p>
                <button
                  onClick={() => setShowLayerPanel(false)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                  aria-label="ปิด"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* ชั้นดิน */}
              <p className="text-[10px] text-gray-400 font-medium mb-1.5 uppercase tracking-wide">ชั้นดิน</p>
              <div className="grid grid-cols-3 gap-1.5 mb-2">
                {LAYERS.map((n) => {
                  const m = NUTRIENT_META[n]
                  const on = n === active
                  return (
                    <button
                      key={n}
                      onClick={() => setActive(on ? null : n)}
                      className="flex flex-col items-center gap-1 group"
                    >
                      <div className={`relative w-[54px] h-[54px] rounded-xl overflow-hidden transition-all duration-150 flex-shrink-0 ${
                        on
                          ? "ring-[2.5px] ring-[#1A4D2E] ring-offset-[1.5px] shadow-md"
                          : "ring-1 ring-black/10 opacity-50 group-hover:opacity-80 group-hover:ring-2 group-hover:ring-[#1A4D2E]/50 group-hover:shadow-sm"
                      }`}>
                        <img src={m.preview} alt={m.label} className="w-full h-full object-cover" draggable={false} />
                        {on && (
                          <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#1A4D2E] flex items-center justify-center shadow">
                            <svg width="7" height="7" viewBox="0 0 8 8" fill="none"><path d="M1.5 4L3.2 5.8L6.5 2" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                          </span>
                        )}
                      </div>
                      <span className={`text-[10px] leading-tight text-center w-[54px] truncate ${
                        on ? "text-gray-700 font-semibold" : "text-gray-400 font-medium group-hover:text-gray-600"
                      }`}>
                        {m.short}
                      </span>
                    </button>
                  )
                })}
              </div>
              {active && (
                <div className="mb-3 px-1">
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="text-[10px] text-gray-400">ความโปร่งแสง</span>
                    <span className="text-[10px] text-gray-500 font-medium">{Math.round(soilOpacity * 100)}%</span>
                  </div>
                  <input type="range" min="0.1" max="1" step="0.05" value={soilOpacity}
                    onChange={e => setSoilOpacity(Number(e.target.value))}
                    className="w-full h-1 accent-[#1A4D2E] cursor-pointer" />
                </div>
              )}

              {/* ขอบเขต */}
              <div className="border-t border-gray-100 pt-2.5 mb-2">
                <p className="text-[10px] text-gray-400 font-medium mb-1.5 uppercase tracking-wide">ขอบเขต</p>
                <div className="flex flex-col gap-1">
                  {BOUNDARY_LAYERS.map(({ id, label, color }) => {
                    const on = activeBoundaries.has(id)
                    const isLoading = boundaryLoading.has(id)
                    const op = getBoundaryOpacity(id)
                    return (
                      <div key={id}>
                        <button
                          onClick={() => toggleBoundary(id)}
                          disabled={isLoading}
                          className={`flex items-center gap-2 w-full px-2 py-1.5 rounded-xl transition-colors text-left ${
                            on ? "bg-gray-50" : "hover:bg-gray-50"
                          }`}
                        >
                          <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: color }} />
                          <span className="text-[12px] text-gray-700 flex-1">{label}</span>
                          {isLoading ? (
                            <span className="w-3.5 h-3.5 border-[1.5px] border-gray-200 border-t-[#1A4D2E] rounded-full animate-spin flex-shrink-0" />
                          ) : on ? (
                            <svg width="14" height="14" viewBox="0 0 8 8" fill="none" className="flex-shrink-0"><path d="M1.5 4L3.2 5.8L6.5 2" stroke="#1A4D2E" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                          ) : null}
                        </button>
                      </div>
                    )
                  })}
                </div>
                {activeBoundaries.size > 0 && (
                  <div className="mt-2 px-1">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="text-[10px] text-gray-400">ความโปร่งแสง</span>
                      <span className="text-[10px] text-gray-500 font-medium">{Math.round(boundaryOpacity * 100)}%</span>
                    </div>
                    <input type="range" min="0.1" max="1" step="0.05" value={boundaryOpacity}
                      onChange={e => updateBoundaryOpacity(Number(e.target.value))}
                      className="w-full h-1 accent-[#1A4D2E] cursor-pointer" />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Zoom Controls */}
        <div className="group relative">
          <span className="pointer-events-none absolute right-full mr-2 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-gray-800/75 px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity z-[1003]">ซูม</span>
          <div className="bg-white shadow-md border border-gray-100 rounded-full flex flex-col items-center overflow-hidden">
            <button onClick={() => mapInstance?.zoomIn()} aria-label="ซูมเข้า"
              className="w-10 h-11 flex items-center justify-center text-gray-700 hover:bg-gray-50 active:bg-gray-100 transition-colors">
              <Plus className="w-5 h-5" strokeWidth={1.5} />
            </button>
            <div className="w-6 h-px bg-gray-200" />
            <button onClick={() => mapInstance?.zoomOut()} aria-label="ซูมออก"
              className="w-10 h-11 flex items-center justify-center text-gray-700 hover:bg-gray-50 active:bg-gray-100 transition-colors">
              <Minus className="w-5 h-5" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* My Location */}
        <div className="group relative">
          <span className="pointer-events-none absolute right-full mr-2 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-gray-800/75 px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity z-[1003]">ตำแหน่งของฉัน</span>
          <button onClick={goToMyLocation} aria-label="ตำแหน่งของฉัน"
            className="w-10 h-10 bg-white shadow-md border border-gray-100 rounded-full flex items-center justify-center hover:bg-gray-50 active:bg-gray-100 transition-colors">
            <img src="/precision.png" alt="" className="w-5 h-5" />
          </button>
        </div>

        {/* Compass */}
        <div className="group relative">
        <span className="pointer-events-none absolute right-full mr-2 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-gray-800/75 px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity z-[1003]">รีเซ็ตมุมมอง</span>
        <button
          onClick={resetNorth}
          aria-label="รีเซ็ตมุมมองแผนที่"
          className="w-10 h-10 bg-white shadow-md border border-gray-100 rounded-full flex items-center justify-center text-gray-700 hover:bg-gray-50 active:bg-gray-100 transition-colors"
        >
          <svg
            width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg"
            style={{ transform: `rotate(${-compassHeading}deg)`, transition: "transform 0.3s ease" }}
          >
            <path d="M14 4 L11 15 L14 12 L17 15 Z" fill="currentColor" />
            <text x="14" y="25" textAnchor="middle" fontSize="7" fontWeight="400" fill="currentColor" fontFamily="system-ui,sans-serif">N</text>
          </svg>
        </button>
        </div>
      </div>


      {/* Search bar — top left */}
      <SearchBar onSelect={handleSearchSelect} onClear={clearSearchBoundaries} />

      {/* legend — ซ้ายบน แสดงเฉพาะเมื่อมี layer เปิดอยู่ */}
      {meta && (
        <div className="absolute left-3 top-16 z-[1000] rounded-2xl bg-white/85 px-3 py-2 text-xs shadow-lg ring-1 ring-black/5 backdrop-blur">
          <div className="mb-1 text-center">
            <div className="font-semibold text-gray-700">ระดับ ({meta.short})</div>
            <div className="font-semibold text-gray-700">{meta.label}</div>
          </div>
          {(["high", "medium", "low"] as SoilLevel[]).map((lv) => (
            <div key={lv} className="flex items-center gap-2 py-0.5">
              <span className="inline-block h-3 w-3 rounded-full" style={{ background: LEVEL_COLORS[lv] }} />
              <span className="text-gray-600">{LEVEL_LABEL_TH[lv]}</span>
            </div>
          ))}
        </div>
      )}

      {/* กดนอกประเทศไทย (ทะเล / ประเทศเพื่อนบ้าน) หรือยังโหลดจุดตัวอย่างไม่ได้ */}
      {!selected && origin && (
      <div className="pointer-events-none absolute inset-x-0 bottom-[58px] z-[1001] flex justify-center px-3 lg:bottom-4">
        <div className="pointer-events-auto relative w-full max-w-[26rem] rounded-2xl bg-white/90 px-9 py-3 text-center text-xs text-gray-500 shadow-xl ring-1 ring-black/5 backdrop-blur">
          {origin.outside
            ? `${origin.fromMe ? "ตำแหน่งของคุณ" : "จุดนี้"}อยู่นอกพื้นที่ประเทศไทย`
            : "ยังไม่มีข้อมูลจุดตัวอย่างดิน"}
          <button
            onClick={() => setOrigin(null)}
            className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            aria-label="ปิด"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      )}

      {/* การ์ดข้อมูลจุดที่เลือก — bottom sheet ลอย (มือถือ: ยกเหนือ BottomNav) */}
      {selected && (
      <div className="pointer-events-none absolute inset-x-0 bottom-[58px] z-[1001] flex justify-center px-3 lg:bottom-4">
        <div className="pointer-events-auto w-full max-w-[26rem] rounded-2xl bg-white/90 p-3 shadow-xl ring-1 ring-black/5 backdrop-blur">
              <div className="relative mb-2 px-6 text-center text-xs text-gray-500">
                <div>ต.{selected.subdistrict} อ.{selected.district} จ.{selected.province}</div>
                {/* ข้อมูลเดิมไม่มีพิกัดจริง — จุดวางที่กลางตำบล */}
                <div className="text-[11px] text-gray-400">
                  พิกัด {selected.lat.toFixed(5)}, {selected.lng.toFixed(5)}
                </div>
                {/* เลือกจากจุดใกล้สุด — บอกระยะ (กดตรงจุดพอดีไม่ต้องบอก) */}
                {origin?.km != null && origin.km >= 0.05 && (
                  <div className="text-[11px] text-gray-400">
                    {origin.fromMe ? "ห่างจากตำแหน่งของคุณ" : "ห่างจากจุดที่เลือก"} {origin.km.toFixed(1)} กม.
                  </div>
                )}
                <button
                  onClick={() => { setSelected(null); setOrigin(null) }}
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                  aria-label="ปิด"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-0">
                  <div
                    className={`mb-2 flex items-center justify-between rounded-xl border px-3 py-2 ${
                      active === "sum" ? "border-[#1A4D2E] bg-white/60" : "border-gray-100 bg-white/60"
                    }`}
                  >
                    <span className="text-xs text-gray-600">ความอุดมสมบูรณ์รวม</span>
                    <LevelBadge level={sumLevel} />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                  {NUTRIENTS.map((n) => {
                    const m = NUTRIENT_META[n]
                    const val = selected[n]
                    const lv = classify(n, val)
                    return (
                      <div
                        key={n}
                        className={`rounded-xl border p-2 text-center transition ${
                          n === active
                            ? "border-[#1A4D2E] bg-white/60"
                            : "border-gray-100 bg-white/60"
                        }`}
                      >
                        <div className="text-[11px] text-gray-500">
                          {m.short} ({m.unit})
                        </div>
                        <FitNumber
                          text={val == null ? "—" : val.toFixed(2)}
                          group={NUTRIENTS.map((x) => selected[x]?.toFixed(2) ?? "—")}
                          size={18}
                          className="my-0.5 font-bold text-gray-800"
                        />
                        <LevelBadge level={lv} />
                      </div>
                    )
                  })}
                  </div>
              </div>
        </div>
      </div>
      )}
    </div>
  )
}
