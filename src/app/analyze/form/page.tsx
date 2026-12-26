"use client"

import { useEffect, useState } from "react"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import * as Dialog from "@radix-ui/react-dialog"
import { Loader2, Sprout, Check, History, Calculator, ChevronDown, MapPin, ScanLine, FileDown } from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/Button"
import { getAnalysis, saveManualAnalysis } from "@/lib/supabase/analyses"
import {
  calculateFertilizer,
  calculateAndSave,
  getCropBands,
  listCrops,
  type CropOption,
  type FertilizerResult,
} from "@/lib/supabase/fertilizer"
import {
  listFertilizerFormulas,
  type FertilizerFormulaRow,
} from "@/lib/supabase/fertilizerFormulas"
import { resolveSlots, slotsFromSaved, splitSlots } from "@/lib/fertilizer/customFormula"
import { useUser } from "@/lib/supabase/useUser"
import { useExtraNutrients } from "@/lib/supabase/useSettings"
import {
  EXTRA_NUTRIENT_GROUPS,
  EXTRA_NUTRIENTS,
  extraFromInputs,
  extraInputProblem,
  extraLabel,
  extraToInputs,
  type ExtraNutrientInputs,
} from "@/lib/soil/extraNutrients"
import { readGuestSoil, saveGuestReport, type GuestSoil } from "@/lib/analysis/guestSession"
import { classify, LEVEL_COLORS, LEVEL_LABEL_TH } from "@/lib/soil/grid"
import { bandLevel, type CropBands } from "@/lib/fertilizer/soilBands"
import { blendFertilizer, type BlendResult } from "@/lib/fertilizer/blend"
import { unitTh } from "@/lib/fertilizer/unit"
import type { PlanTab } from "@/lib/fertilizer/chemicalPlan"
import CropPicker from "@/components/fertilizer/CropPicker"
import FertilizerPicker from "@/components/fertilizer/FertilizerPicker"
import BlendResultCard from "@/components/fertilizer/BlendResultCard"
import FertilizerPlanTable from "@/components/fertilizer/FertilizerPlanTable"
import CropNote from "@/components/fertilizer/CropNote"
import LeafStandardTable from "@/components/fertilizer/LeafStandardTable"
import SoilRecommendationTable from "@/components/fertilizer/SoilRecommendationTable"
import ImportPanel, { type FilledRow } from "@/components/analyze/ImportPanel"
import { getNearestSoil } from "@/lib/supabase/soilPoints"
import { lookupThaiArea } from "@/lib/soil/thaiArea"
import FitNumber from "@/components/ui/FitNumber"
import type { PickedArea } from "@/app/analyze/map/MapPicker"

// Leaflet ใช้ได้เฉพาะฝั่งเบราว์เซอร์ — โหลดตอนเปิดหน้าต่างแผนที่เท่านั้น
const MapPicker = dynamic(() => import("@/app/analyze/map/MapPicker"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[60vh] items-center justify-center">
      <Loader2 className="h-8 w-8 animate-spin text-[#1A4D2E]" />
    </div>
  ),
})

/** ค่าดินที่ดึงจากแผนที่ + จุดที่ปัก (ใช้แจ้งผู้ใช้ และบันทึกตำแหน่งไปกับผล) */
interface MapPick {
  lat: number
  lng: number
  area: PickedArea | null
  values: { om: string; p: string; k: string }
  /** ระยะถึงจุดตัวอย่างที่ใช้ (กม.) — แต่ละธาตุอาจมาจากคนละจุด จึงเป็นช่วง ใกล้สุด–ไกลสุด */
  km: { min: number; max: number } | null
}

/** "4.2 กม." หรือ "4.2–12.0 กม." ถ้าแต่ละธาตุมาจากจุดที่ระยะต่างกัน */
const fmtKm = (km: MapPick["km"]) =>
  !km ? "" : km.min.toFixed(1) === km.max.toFixed(1) ? `${km.min.toFixed(1)} กม.` : `${km.min.toFixed(1)}–${km.max.toFixed(1)} กม.`

// ค่าดินเป็นทศนิยมยาว — ตัดเหลือ 2 ตำแหน่ง (เหมือนหน้าแผนที่)
const fmtSoil = (v: number | null) => (v == null ? "" : String(Number(v.toFixed(2))))

/** ช่องกรอกตัวเลข + ป้ายระดับ (ต่ำ/ปานกลาง/สูง) */
function NutrientInput({
  label,
  unit,
  value,
  onChange,
  level,
  placeholder,
}: {
  label: string
  unit: string
  value: string
  onChange: (v: string) => void
  level?: ReturnType<typeof classify>
  placeholder?: string
}) {
  return (
    <div>
      <label className="text-xs text-gray-500">
        {label} <span className="text-gray-400">— {unit}</span>
      </label>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-2.5 text-sm focus:border-[#1A4D2E] focus:bg-white focus:outline-none"
      />
      {level && (
        <span
          className="mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold text-gray-800"
          style={{ background: LEVEL_COLORS[level] }}
        >
          {LEVEL_LABEL_TH[level]}
        </span>
      )}
    </div>
  )
}

function StepHeader({ n, title, hint, action }: { n: number; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-start gap-2">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1A4D2E] text-xs font-bold text-white">
        {n}
      </span>
      <div className="mr-auto">
        <h2 className="text-sm font-bold text-gray-800">{title}</h2>
        {hint && <p className="text-xs text-gray-500">{hint}</p>}
      </div>
      {action}
    </div>
  )
}

/**
 * ขั้นที่เป็นตารางอ้างอิง — ซ่อนไว้ก่อนเป็นค่าเริ่มต้น ให้ช่องกรอกอยู่ใกล้ปุ่มคำนวณ
 * ตารางจะ mount (และโหลดข้อมูล) ตอนกดเปิดเท่านั้น
 */
function CollapsibleStep({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-6 border-t border-gray-100 pt-5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start gap-2 text-left"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1A4D2E] text-xs font-bold text-white">
          {n}
        </span>
        <div className="mr-auto">
          <h2 className="text-sm font-bold text-gray-800">{title}</h2>
          {hint && <p className="text-xs text-gray-500">{hint}</p>}
        </div>
        <span className="flex shrink-0 items-center gap-1 rounded-full border border-gray-200 px-3 py-1 text-xs font-medium text-[#1A4D2E] hover:bg-gray-50">
          {open ? "ซ่อนตาราง" : "แสดงตาราง"}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open && <div className="mt-3">{children}</div>}
    </div>
  )
}

export default function AnalyzeForm() {
  const [crops, setCrops] = useState<CropOption[]>([])
  const [cropsLoading, setCropsLoading] = useState(true)

  const [cropId, setCropId] = useState("")
  const [om, setOm] = useState("")
  const [p, setP] = useState("")
  const [k, setK] = useState("")
  const [ph, setPh] = useState("") // เก็บลง DB เฉยๆ ยังไม่นำมาคำนวณ
  // ธาตุอาหารอื่น (Ca, Mg, Fe, ...) — มีช่องเฉพาะธาตุที่แอดมินเปิด เก็บลง DB เฉยๆ เหมือน pH
  const enabledExtra = useExtraNutrients()
  const [extra, setExtra] = useState<ExtraNutrientInputs>({})

  const [formulas, setFormulas] = useState<FertilizerFormulaRow[]>([])
  const [formulasLoading, setFormulasLoading] = useState(true)
  // สูตรปุ๋ยที่เลือก (สูงสุด 3) — แต่ละช่องเป็น id ในรายการ หรือ "custom:N-P-K" ที่กรอกเอง
  const [picked, setPicked] = useState<string[]>([""])

  const [calc, setCalc] = useState<FertilizerResult | null>(null)
  // แถบแผนปุ๋ยที่เลือกอยู่ — บันทึกไปกับผล หน้าผล/รายงาน PDF จะเปิดแถบนี้
  const [planTab, setPlanTab] = useState<PlanTab>("chemical")
  const [blendResult, setBlendResult] = useState<BlendResult | null>(null)
  const [calcLoading, setCalcLoading] = useState(false)

  const [saving, setSaving] = useState(false)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // ดึงค่าดินจากแผนที่ (ค่าประมาณจาก soil_grid ความละเอียด 0.05° ≈ 5 กม.)
  const [mapOpen, setMapOpen] = useState(false)
  const [mapLoading, setMapLoading] = useState(false)
  const [mapError, setMapError] = useState<string | null>(null)
  const [mapPick, setMapPick] = useState<MapPick | null>(null)

  // มาจากหน้าอัปโหลดรูป (/analyze/form?from=<id>) — ค่าดินจากแบบจำลองวิเคราะห์ภาพ
  // บันทึกแล้วจะเขียนทับรายการนั้น (พืช/ปุ๋ย/ค่าที่แก้) แทนการสร้างรายการใหม่
  const [fromImage, setFromImage] = useState<{ id: string; notes: string | null } | null>(null)
  // ผู้ที่ไม่ได้ล็อกอินมาจากหน้าอัปโหลดรูป (?from=guest) — ค่าที่ทำนาย + พื้นที่อยู่ใน sessionStorage ไม่มีรายการใน DB
  const [guestSoil, setGuestSoil] = useState<GuestSoil | null>(null)

  // บันทึกได้เฉพาะคน login จริง (ไม่ใช่ anonymous) — ผู้ไม่ล็อกอินคำนวณและพิมพ์ PDF ได้ แต่ไม่เก็บข้อมูล
  const { isAuthenticated, loading: userLoading } = useUser()
  const router = useRouter()

  // ช่วงค่าดินของพืชที่เลือก — ผูกกับ cropId ที่โหลดมา กันช่วงของพืชก่อนหน้าค้างตอนเปลี่ยนพืช
  const [bandsOf, setBandsOf] = useState<{ cropId: string; bands: CropBands | null } | null>(null)
  const cropBands = bandsOf && bandsOf.cropId === cropId ? bandsOf.bands : null
  useEffect(() => {
    if (!cropId) return
    let alive = true
    getCropBands(cropId)
      .then((bands) => { if (alive) setBandsOf({ cropId, bands }) })
      .catch(() => {})
    return () => { alive = false }
  }, [cropId])

  useEffect(() => {
    listCrops()
      .then(setCrops)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setCropsLoading(false))
    listFertilizerFormulas()
      .then(setFormulas)
      .catch(() => {})
      .finally(() => setFormulasLoading(false))

    // อ่านจาก URL ตรง ๆ แทน useSearchParams (ไม่ต้องห่อ Suspense ทั้งหน้า)
    const from = new URLSearchParams(window.location.search).get("from")
    if (from === "guest") {
      const g = readGuestSoil()
      if (g) {
        setOm(fmtSoil(g.om_value))
        setP(fmtSoil(g.p_value))
        setK(fmtSoil(g.k_value))
        setGuestSoil(g)
      }
    } else if (from) {
      getAnalysis(from)
        .then((rec) => {
          if (!rec || rec.input_mode !== "image_upload") return
          setOm(fmtSoil(rec.om_value))
          setP(fmtSoil(rec.p_value))
          setK(fmtSoil(rec.k_value))
          if (rec.ph_value != null) setPh(String(rec.ph_value))
          setExtra(extraToInputs(rec.extra_nutrients))
          if (rec.crop_id) setCropId(rec.crop_id)
          const saved = slotsFromSaved(rec.blend_formula_ids, rec.blend_custom)
          if (saved.length) setPicked(saved)
          setFromImage({ id: rec.id, notes: rec.notes })
        })
        .catch(() => setError("เปิดผลวิเคราะห์ภาพไม่สำเร็จ — กรอกค่าดินเองได้"))
    }
  }, [])

  const num = (s: string) => (s.trim() === "" ? null : Number(s))
  const omN = num(om)
  const pN = num(p)
  const kN = num(k)

  // ระดับใต้ช่องกรอก — ใช้ช่วงของพืชที่เลือก (ตามตารางการใช้ปุ๋ยตามค่าวิเคราะห์ดินของพืชนั้น)
  // ยังไม่เลือกพืช / พืชไม่มีตารางคำแนะนำ -> เกณฑ์ทั่วไป
  const omLevel = bandLevel(cropBands?.om, omN) ?? classify("om", omN)
  const pLevel = bandLevel(cropBands?.p, pN) ?? classify("p", pN)
  const kLevel = bandLevel(cropBands?.k, kN) ?? classify("k", kN)

  // ชื่อพืชที่เลือก — ใช้เปิดตารางอ้างอิงในขั้นที่ 4-5 (ตารางผูกกับชื่อพืช ไม่ใช่ id)
  const cropName = crops.find((c) => c.id === cropId)?.name ?? ""

  // สูตรของปุ๋ยที่เลือก — แผนใส่ปุ๋ยใช้ตัดสินว่าจะยึดตารางแม่ปุ๋ยของกรมฯ หรือไม่
  // (สูตรที่กรอกเองมี grade รูปแบบเดียวกับรายการ เช่น "16-8-8" จึงเทียบกับตารางได้เหมือนกัน)
  const pickedFormulas = resolveSlots(picked, formulas)
  const pickedGrades = pickedFormulas.map((f) => f.grade ?? "").filter(Boolean)

  // ยังใช้ค่าจากแผนที่อยู่ไหม (แก้ครบทุกช่องแล้ว = ไม่ใช่ค่าจากแผนที่แล้ว) — ใช้ระบุในหมายเหตุตอนบันทึก
  const usingMapValues =
    !!mapPick && (om === mapPick.values.om || p === mapPick.values.p || k === mapPick.values.k)

  const hasSoil = omN != null || pN != null || kN != null
  const ready = !!cropId && hasSoil

  // กดปุ่ม "คำนวณ" ก่อน ถึงจะแสดงผล (ไม่คำนวณอัตโนมัติทันทีที่กรอก)
  // ล้างผลเก่าทิ้งก่อนเสมอ แล้วคำนวณใหม่ทั้งชุด (ธาตุอาหาร + ปริมาณปุ๋ย) กันค่าตกค้าง
  async function handleCalculate() {
    if (!ready) return
    setError(null)
    setCalc(null)
    setBlendResult(null)
    setCalcLoading(true)
    try {
      const r = await calculateFertilizer({
        crop_id: cropId,
        om_value: omN,
        p_value: pN,
        k_value: kN,
      })
      setCalc(r)

      // คำนวณปริมาณปุ๋ยจากสูตรที่เลือก (ถ้ามีเป้าหมาย + เลือกปุ๋ยไว้)
      const target = {
        n: r.target_n ?? 0,
        p2o5: r.target_p2o5 ?? 0,
        k2o: r.target_k2o ?? 0,
      }
      const selected = pickedFormulas
      const hasTarget = target.n > 0 || target.p2o5 > 0 || target.k2o > 0
      setBlendResult(
        hasTarget && selected.length > 0 ? blendFertilizer(target, selected) : null
      )
    } catch (e) {
      setCalc(null)
      setBlendResult(null)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCalcLoading(false)
    }
  }

  // เปลี่ยนพืช/ค่าดิน/ปุ๋ย = ผลคำนวณ+ผลที่บันทึกไว้ไม่ตรงแล้ว -> ล้าง ให้กดคำนวณใหม่
  function invalidate() {
    setCalc(null)
    setBlendResult(null)
    setSavedId(null)
  }

  async function handleSave() {
    const problem = extraInputProblem(extra)
    if (problem) return setError(problem)
    setError(null)
    setSaving(true)
    try {
      const crop = crops.find((c) => c.id === cropId)
      // ค่าดินจากแผนที่เป็นค่าประมาณ — ระบุไว้ในหมายเหตุ ไม่ให้ปนกับผลตรวจดินจริงตอนวิเคราะห์ข้อมูล
      const notes = [
        fromImage?.notes ?? null, // รหัสตัวอย่าง/เบอร์โทรจากหน้าอัปโหลดรูป
        crop ? `พืช: ${crop.name}` : null,
        usingMapValues && mapPick
          ? `ค่าดินจากจุดตัวอย่างที่ใกล้ที่สุด${mapPick.km ? ` (ห่าง ${fmtKm(mapPick.km)})` : ""} ณ ${mapPick.lat.toFixed(5)}, ${mapPick.lng.toFixed(5)}`
          : null,
      ].filter(Boolean).join(" · ")
      const analysisId = await saveManualAnalysis({
        crop_id: cropId,
        om_value: omN,
        p_value: pN,
        k_value: kN,
        ph_value: num(ph),
        // แอดมินไม่ได้เปิดธาตุไหนและรายการเดิมไม่มีค่า = ไม่ส่ง
        extra_nutrients:
          enabledExtra.length > 0 || Object.keys(extra).length > 0 ? extraFromInputs(extra) : undefined,
        province: mapPick?.area?.province ?? null,
        amphur: mapPick?.area?.amphur ?? null,
        district: mapPick?.area?.district ?? null,
        latitude: mapPick?.lat ?? null,
        longitude: mapPick?.lng ?? null,
        notes: notes || null,
        blend_formula_ids: splitSlots(picked).ids,   // ปุ๋ยที่เลือกในขั้นที่ 3
        blend_custom: splitSlots(picked).custom,     // สูตรที่กรอกเอง เช่น "16-8-8"
        plan_tab: planTab,
        analysis_id: fromImage?.id ?? null,
      })
      try {
        await calculateAndSave({
          analysis_id: analysisId,
          crop_id: cropId,
          om_value: omN,
          p_value: pN,
          k_value: kN,
        })
      } catch (e) {
        console.warn("calculateAndSave failed:", e)
      }
      setSavedId(analysisId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  // ผู้ที่ไม่ได้ล็อกอิน: ไม่มีรายการให้หน้ารายงานอ่าน — ส่งค่าทั้งหมดไปทาง sessionStorage แทน
  function handleGuestPdf() {
    if (!ready || !calc) return
    const problem = extraInputProblem(extra)
    if (problem) return setError(problem)
    setError(null)
    // พื้นที่: จุดที่ปักตอนดึงค่าจากแผนที่ก่อน ไม่มีก็ใช้พื้นที่ที่กรอกตอนอัปโหลดรูป
    const place = mapPick
      ? {
          province: mapPick.area?.province ?? null,
          amphur: mapPick.area?.amphur ?? null,
          district: mapPick.area?.district ?? null,
          latitude: mapPick.lat,
          longitude: mapPick.lng,
        }
      : {
          province: guestSoil?.province ?? null,
          amphur: guestSoil?.amphur ?? null,
          district: guestSoil?.district ?? null,
          latitude: guestSoil?.latitude ?? null,
          longitude: guestSoil?.longitude ?? null,
        }
    saveGuestReport({
      crop_id: cropId,
      om_value: omN,
      p_value: pN,
      k_value: kN,
      ph_value: num(ph),
      extra_nutrients: extraFromInputs(extra),
      ...place,
      blend_formula_ids: splitSlots(picked).ids,
      blend_custom: splitSlots(picked).custom,
      plan_tab: planTab,
      created_at: new Date().toISOString(),
    })
    router.push(`/analyze/result/print?guest=1&use=${planTab}`)
  }

  // เติมค่าจากไฟล์ที่นำเข้า (กรณีไฟล์มีแถวเดียว) — ผู้ใช้ยังต้องกดคำนวณเอง
  function applyImportedRow(row: FilledRow) {
    setCropId(row.cropId)
    setOm(row.om)
    setP(row.p)
    setK(row.k)
    setPh(row.ph)
    setExtra({}) // ค่าที่กรอกไว้ก่อนหน้าเป็นของตัวอย่างอื่น
    setPicked(row.formulaIds.length > 0 ? row.formulaIds : [""])
    setMapPick(null)
    invalidate()
  }

  // ปักหมุดแล้ว -> ดึง OM/P/K จากจุดตัวอย่างดิน (รายตำบล) ที่ใกล้ที่สุด แยกทีละธาตุ ไม่จำกัดระยะ
  // มาเติมในช่อง (ผู้ใช้แก้ต่อได้) — หมุดนอกประเทศไทยไม่ดึงค่า
  async function handleMapConfirm(lat: number, lng: number, area?: PickedArea) {
    setMapOpen(false)
    setMapError(null)
    setMapLoading(true)
    try {
      // MapPicker หาชื่อพื้นที่แบบหน่วงเวลา — ถ้ากดยืนยันเร็วกว่านั้น area จะยังว่าง จึงถามซ้ำที่นี่
      const [soil, place] = await Promise.all([
        getNearestSoil(lat, lng),
        area ? Promise.resolve({ status: "inside" as const, area }) : lookupThaiArea(lat, lng),
      ])
      if (place.status === "outside") {
        setMapError("จุดนี้อยู่นอกพื้นที่ประเทศไทย — ปักหมุดในประเทศไทย หรือกรอกค่าเองได้")
        return
      }
      area = place.status === "inside" ? place.area : undefined
      if (!soil || (soil.om == null && soil.p == null && soil.k == null)) {
        setMapError("ยังไม่มีข้อมูลจุดตัวอย่างดิน — กรอกค่าเองได้")
        return
      }
      const missing = ([["OM", soil.om], ["P", soil.p], ["K", soil.k]] as const)
        .filter(([, v]) => v == null)
        .map(([name]) => name)
      if (missing.length) {
        setMapError(`ไม่มีข้อมูล ${missing.join(", ")} — กรอกค่าเองได้`)
      }
      const dists = [soil.sources.om, soil.sources.p, soil.sources.k]
        .filter((s): s is NonNullable<typeof s> => !!s)
        .map((s) => s.distanceKm)
      const values = { om: fmtSoil(soil.om), p: fmtSoil(soil.p), k: fmtSoil(soil.k) }
      setOm(values.om)
      setP(values.p)
      setK(values.k)
      setMapPick({
        lat,
        lng,
        area: area ?? null,
        values,
        km: dists.length ? { min: Math.min(...dists), max: Math.max(...dists) } : null,
      })
      invalidate()
    } catch {
      setMapError("ดึงค่าจากแผนที่ไม่สำเร็จ ลองใหม่อีกครั้ง")
    } finally {
      setMapLoading(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[46rem] px-4 py-6">
      <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <h1 className="mb-5 text-center text-lg font-bold text-gray-800">
          คำนวณปุ๋ยตามค่าวิเคราะห์ดิน
        </h1>

        {/* นำเข้าไฟล์ — แถวเดียวเติมลงฟอร์ม หลายแถวคำนวณและบันทึกรวดเดียว */}
        <div className="mb-6">
          <ImportPanel crops={crops} formulas={formulas} onFillForm={applyImportedRow} />
        </div>

        {/* ① เลือกพืช */}
        <StepHeader n={1} title="เลือกพืชที่ปลูก" hint="เลือกประเภท แล้วเลือกพืช" />
        {cropsLoading ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลดรายการพืช…
          </div>
        ) : (
          <CropPicker crops={crops} value={cropId} onChange={(id) => { setCropId(id); invalidate() }} />
        )}

        {/* ② ค่าวิเคราะห์ดิน — ช่องกรอกอยู่ต่อจากเลือกพืชทันที */}
        <div className="mt-6 border-t border-gray-100 pt-5">
          <StepHeader
            n={2}
            title="ค่าวิเคราะห์ดิน"
            hint="กรอกค่าจากชุดตรวจดินหรือผลแล็บ"
            action={
              // ทางลัดรอง — สีจางกว่าช่องกรอก เพราะค่าจากแผนที่เป็นแค่ค่าประมาณ
              <button
                type="button"
                onClick={() => setMapOpen(true)}
                disabled={mapLoading}
                className="flex shrink-0 items-center gap-1 rounded-full border border-gray-200 px-3 py-1 text-xs text-gray-500 transition hover:border-[#1A4D2E]/40 hover:text-[#1A4D2E] disabled:opacity-50"
              >
                {mapLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}
                ดึงค่าจากแผนที่
              </button>
            }
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <NutrientInput label="อินทรียวัตถุ (OM)" unit="%" value={om} onChange={(v) => { setOm(v); invalidate() }} level={omLevel} placeholder="เช่น 1.5" />
            <NutrientInput label="ฟอสฟอรัส (P)" unit="mg/kg" value={p} onChange={(v) => { setP(v); invalidate() }} level={pLevel} placeholder="เช่น 20" />
            <NutrientInput label="โพแทสเซียม (K)" unit="mg/kg" value={k} onChange={(v) => { setK(v); invalidate() }} level={kLevel} placeholder="เช่น 80" />
          </div>

          {(fromImage || guestSoil) && (
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-[#F1F7F2] px-3 py-2 text-xs leading-relaxed text-[#1A4D2E]">
              <ScanLine className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>ค่าจากการวิเคราะห์ภาพแผ่นทดสอบ (แบบจำลอง AI) — ตรวจและแก้ไขได้ก่อนกดคำนวณ</span>
            </p>
          )}

          {/* ยังใช้ค่าจากแผนที่อยู่ — บอกว่าจุดตัวอย่างที่ใช้อยู่ห่างแค่ไหน */}
          {usingMapValues && mapPick?.km && (
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>ค่าจากจุดตัวอย่างที่ใกล้ที่สุด ห่าง {fmtKm(mapPick.km)}</span>
            </p>
          )}

          {mapError && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-700">{mapError}</p>
          )}

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <NutrientInput label="ความเป็นกรด-ด่าง (pH)" unit="0–14" value={ph} onChange={(v) => { setPh(v); setSavedId(null) }} placeholder="เช่น 6.5" />
          </div>

          {/* ธาตุอาหารอื่น — เฉพาะที่แอดมินเปิดใน /admin/settings (ปิดหมด = ไม่แสดงอะไร) */}
          {enabledExtra.length > 0 && (
            <div className="mt-5 space-y-4">
              {EXTRA_NUTRIENT_GROUPS.map((g) => {
                const items = EXTRA_NUTRIENTS.filter((n) => n.group === g.key && enabledExtra.includes(n.code))
                return items.length === 0 ? null : (
                  <div key={g.key}>
                    <h3 className="mb-2 text-xs font-semibold text-gray-600">{g.title}</h3>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      {items.map((n) => (
                        <NutrientInput
                          key={n.code}
                          label={extraLabel(n)}
                          unit="mg/kg"
                          value={extra[n.code] ?? ""}
                          onChange={(v) => { setExtra((prev) => ({ ...prev, [n.code]: v })); setSavedId(null) }}
                        />
                      ))}
                    </div>
                  </div>
                )
              })}
              <p className="text-xs text-gray-400">เก็บเป็นข้อมูล ไม่นำไปคำนวณปุ๋ย</p>
            </div>
          )}

        </div>

        {/* ③ เลือกปุ๋ยที่จะใช้ (input ก่อนกดคำนวณ) */}
        <div className="mt-6 border-t border-gray-100 pt-5">
          <StepHeader
            n={3}
            title="เลือกปุ๋ยที่จะใช้"
            hint="เลือกจากรายการหรือกรอกสูตรเอง 1–3 สูตร"
          />
          <FertilizerPicker
            formulas={formulas}
            loading={formulasLoading}
            picked={picked}
            onChange={(p) => { setPicked(p); invalidate() }}
          />
        </div>

        {/* ④⑤ ตารางอ้างอิงของพืชที่เลือก — ซ่อนไว้ก่อน กดปุ่มเพื่อเปิดดู */}
        <CollapsibleStep n={4} title="ค่ามาตรฐานความเข้มข้นของธาตุอาหาร">
          <LeafStandardTable cropName={cropName} />
        </CollapsibleStep>
        <CollapsibleStep n={5} title="การใช้ปุ๋ยตามค่าวิเคราะห์ดิน">
          <SoilRecommendationTable cropId={cropId} cropName={cropName} />
        </CollapsibleStep>

        {/* ปุ่มคำนวณ — ต้องกดก่อนถึงจะแสดงผล */}
        <div className="mt-6 border-t border-gray-100 pt-5">
          <Button
            onClick={handleCalculate}
            disabled={!ready || calcLoading}
            className="h-12 w-full rounded-full bg-[#1A4D2E] font-medium text-white hover:bg-[#143a22] disabled:opacity-50"
          >
            {calcLoading ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> กำลังคำนวณ…
              </span>
            ) : (
              <span className="flex items-center justify-center gap-2">
                <Calculator className="h-4 w-4" /> {calc ? "คำนวณใหม่" : "คำนวณ"}
              </span>
            )}
          </Button>
          {!ready && (
            <p className="mt-2 text-center text-xs text-gray-400">
              เลือกพืชและกรอกค่าดินอย่างน้อย 1 ค่า แล้วกดคำนวณ
            </p>
          )}
        </div>

        {/* ⑥ ธาตุอาหารที่ต้องการ — แสดงหลังกดคำนวณ */}
        {calc && (
          <div className="mt-6 border-t border-gray-100 pt-5">
            <StepHeader n={6} title="ธาตุอาหารที่พืชต้องการ" hint={`จากค่าดิน + ${cropName || "ชนิดพืช"}`} />
            <div className="rounded-xl bg-[#1A2F2A] p-4 text-white">
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {[
                  ["N (ไนโตรเจน)", calc.target_n],
                  ["P₂O₅ (ฟอสฟอรัส)", calc.target_p2o5],
                  ["K₂O (โพแทสเซียม)", calc.target_k2o],
                ].map(([label, v], _, all) => (
                  <div key={label as string} className="text-center">
                    <p className="mb-1 text-[11px] text-white/60">{label as string}</p>
                    <FitNumber
                      text={String(v ?? "—")}
                      group={all.map(([, x]) => String(x ?? "—"))}
                      className="font-medium text-accent"
                    />
                  </div>
                ))}
              </div>
              <p className="mt-2 border-t border-white/10 pt-2 text-center text-xs text-white/70">
                หน่วย: <span className="font-medium text-white">{unitTh(calc.unit)}</span>
              </p>
              {calc.notes.length > 0 && (
                <div className="mt-2 border-t border-white/10 pt-2">
                  {calc.notes.map((n, i) => (
                    <p key={i} className="text-[11px] italic text-orange-200">⚠ {n}</p>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ⑦ แผนใส่ปุ๋ยตามระยะ (คำแนะนำกรมฯ ตายตัว) — ตัวหลัก */}
        {calc && (
          <div className="mt-6 border-t border-gray-100 pt-5">
            <StepHeader
              n={7}
              title="แผนการใส่ปุ๋ยตามระยะ"
            />
            <FertilizerPlanTable
              cropId={cropId}
              om={omN}
              p={pN}
              k={kN}
              blend={blendResult}
              pickedGrades={pickedGrades}
              unit={calc.unit}
              initialTab={planTab}
              onTabChange={(t) => { setPlanTab(t); setSavedId(null) }}
            />
          </div>
        )}

        {/* ⑧ ทางเลือก: เลือกปุ๋ยเอง (solver) — จากสูตรที่เลือกไว้ในขั้นที่ 3 */}
        {calc && blendResult && (
          <div className="mt-6 border-t border-gray-100 pt-5">
            <StepHeader n={8} title="ทางเลือก : ปริมาณปุ๋ยที่ต้องใช้" />
            <BlendResultCard result={blendResult} unit={calc.unit} />
          </div>
        )}

        {/* หมายเหตุ (คำแนะนำเพิ่มเติมของกรมฯ) — ต่อจากขั้นที่ 8 ไม่มีเลขขั้น */}
        {calc && <CropNote cropId={cropId} />}

        {/* บันทึก */}
        {error && (
          <p className="mt-4 rounded-xl bg-red-50 px-4 py-2 text-sm text-red-600">{error}</p>
        )}

        {/* บันทึก — เฉพาะผู้ล็อกอินจริง (ไม่ใช่ anonymous) */}
        {!userLoading && isAuthenticated && (
          <div className="mt-6 border-t border-gray-100 pt-5">
            {savedId ? (
              <div className="flex flex-col items-center gap-3 rounded-xl bg-emerald-50 p-4">
                <p className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                  <Check className="h-4 w-4" /> บันทึกลงประวัติแล้ว
                </p>
                <div className="flex gap-2">
                  <Link
                    href="/history"
                    className="flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-4 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50"
                  >
                    <History className="h-4 w-4" /> ดูประวัติ
                  </Link>
                  <Link
                    href={`/analyze/result?id=${savedId}`}
                    className="rounded-full bg-[#1A4D2E] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                  >
                    เปิดผลที่บันทึก
                  </Link>
                </div>
              </div>
            ) : (
              <Button
                onClick={handleSave}
                disabled={!ready || !calc || saving}
                className="h-12 w-full rounded-full bg-[#1A4D2E] font-medium text-white hover:bg-[#143a22] disabled:opacity-50"
              >
                {saving ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> กำลังบันทึก…
                  </span>
                ) : (
                  <span className="flex items-center justify-center gap-2">
                    <Sprout className="h-4 w-4" /> บันทึกลงประวัติ
                  </span>
                )}
              </Button>
            )}
          </div>
        )}

        {/* ผู้ไม่ล็อกอิน: คำนวณดูผลและพิมพ์ PDF ได้ ไม่เก็บข้อมูล/ไม่บันทึก */}
        {!userLoading && !isAuthenticated && calc && (
          <div className="mt-6 border-t border-gray-100 pt-5 text-center">
            <Button
              onClick={handleGuestPdf}
              disabled={!ready}
              className="h-12 w-full rounded-full bg-[#1A4D2E] font-medium text-white hover:bg-[#143a22] disabled:opacity-50"
            >
              <span className="flex items-center justify-center gap-2">
                <FileDown className="h-4 w-4" /> บันทึก PDF
              </span>
            </Button>
            <p className="mt-2 text-xs text-gray-400">
              ผลนี้ไม่ถูกบันทึก ·{" "}
              <Link href="/login" className="font-medium text-[#1A4D2E] hover:underline">
                เข้าสู่ระบบ
              </Link>{" "}
              เพื่อบันทึกผลลงประวัติ
            </p>
          </div>
        )}
      </div>

      {/* หน้าต่างเลือกจุดบนแผนที่ — ไม่เปลี่ยนหน้า ค่าที่กรอกไว้จึงไม่หาย */}
      <Dialog.Root open={mapOpen} onOpenChange={setMapOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/50" />
          <Dialog.Content className="fixed inset-x-0 top-1/2 z-[101] mx-auto w-[95vw] max-w-3xl -translate-y-1/2 overflow-hidden rounded-2xl bg-white shadow-2xl">
            <Dialog.Title className="sr-only">ดึงค่าวิเคราะห์ดินจากแผนที่</Dialog.Title>
            <Dialog.Description className="sr-only">
              ปักหมุดตำแหน่งแปลง แล้วกดยืนยันเพื่อดึงค่า OM, P, K ของจุดนั้น
            </Dialog.Description>
            {mapOpen && (
              <MapPicker
                onConfirm={handleMapConfirm}
                onCancel={() => setMapOpen(false)}
                initialLat={mapPick?.lat}
                initialLng={mapPick?.lng}
              />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
