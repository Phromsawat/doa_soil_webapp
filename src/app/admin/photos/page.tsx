"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import * as Dialog from "@radix-ui/react-dialog"
import { Check, ChevronLeft, ChevronRight, Download, ImageOff, Images, Loader2, X } from "lucide-react"
import {
  adminListPhotoRefs,
  adminListPhotos,
  adminPhotoStorage,
  type PhotoCard,
  type PhotoFilters,
} from "@/lib/supabase/photoLibrary"
import type { PhotoStorageState } from "@/lib/supabase/photoStorage"
import { downloadPhoto, downloadPhotosZip } from "@/lib/export/photosZip"

// คลังรูปแผ่นทดสอบที่ทำนายสำเร็จ ทั้งผู้ที่ล็อกอินและไม่ล็อกอิน — ดูและดาวน์โหลดเท่านั้น (ยังไม่มีปุ่มลบ)
// เลือกรูปข้ามหน้าได้ "เลือกทั้งหมด" = ทุกรูปที่ตรงตัวกรอง (ไม่เกิน 1,000) ไม่ใช่แค่หน้าที่เห็น
// แสดงจากสำเนาย่อ ส่วนที่ดาวน์โหลดเป็นต้นฉบับ (รูปที่ไม่มีต้นฉบับได้สำเนาย่อแทน)

const PAGE_SIZE = 24
const NUTRIENT_TABS = [
  { key: "all", label: "ทั้งหมด" },
  { key: "OM", label: "OM" },
  { key: "P", label: "P" },
  { key: "K", label: "K" },
] as const
const UNIT: Record<string, string> = { OM: "%", P: "mg/kg", K: "mg/kg" }
const MB = 1024 * 1024

const fmtSize = (bytes: number) => {
  const gb = bytes / MB / 1024
  return gb >= 1
    ? `${gb.toLocaleString("th-TH", { maximumFractionDigits: 1 })} GB`
    : `${(bytes / MB).toLocaleString("th-TH", { maximumFractionDigits: bytes < 10 * MB ? 1 : 0 })} MB`
}
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("th-TH", { day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" })
const fmtValue = (p: PhotoCard) =>
  p.value == null ? "-" : `${p.value.toLocaleString("th-TH", { maximumFractionDigits: 2 })} ${UNIT[p.nutrient_code]}`
const fmtArea = (p: PhotoCard) => [p.district, p.amphur, p.province].filter(Boolean).join(" ") || "-"
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

const DATE_INPUT =
  "h-10 rounded-full border border-gray-100 bg-gray-50 px-4 text-sm focus:border-[#1A4D2E] focus:outline-none focus:ring-2 focus:ring-[#1A4D2E]/20"

type Loaded = { key: string; photos: PhotoCard[]; total: number; error: string | null }

export default function AdminPhotosPage() {
  const [filters, setFilters] = useState<PhotoFilters>({ nutrient: "all", dateFrom: "", dateTo: "" })
  const [page, setPage] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [storage, setStorage] = useState<PhotoStorageState | null>(null)
  // id → ขนาดต้นฉบับ (ไบต์) ของรูปที่เลือกไว้ทุกหน้า
  const [selected, setSelected] = useState<Map<string, number>>(new Map())
  const [selectingAll, setSelectingAll] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [zoom, setZoom] = useState<PhotoCard | null>(null)

  const key = JSON.stringify([filters, page])
  const loading = loaded?.key !== key

  useEffect(() => {
    let cancelled = false
    adminListPhotos(filters, page, PAGE_SIZE)
      .then((r) => !cancelled && setLoaded({ key, ...r, error: null }))
      .catch((e) => !cancelled && setLoaded({ key, photos: [], total: 0, error: message(e) }))
    return () => { cancelled = true }
  }, [key, filters, page])

  useEffect(() => {
    adminPhotoStorage().then(setStorage).catch(() => setStorage(null))
  }, [])

  const photos = loading ? [] : loaded.photos
  const total = loaded?.total ?? 0
  const totalPages = Math.ceil(total / PAGE_SIZE)
  const selectedBytes = [...selected.values()].reduce((a, b) => a + b, 0)

  const changeFilter = (next: Partial<PhotoFilters>) => {
    setFilters((f) => ({ ...f, ...next }))
    setPage(0)
    setSelected(new Map()) // ไม่ให้เหลือรูปที่เลือกไว้แต่มองไม่เห็นตามตัวกรองใหม่
    setNotice(null)
  }

  const toggle = (p: PhotoCard) =>
    setSelected((prev) => {
      const next = new Map(prev)
      if (!next.delete(p.id)) next.set(p.id, p.hasOriginal ? (p.file_size_bytes ?? 0) : 0)
      return next
    })

  const selectAll = async () => {
    setSelectingAll(true)
    setNotice(null)
    try {
      const refs = await adminListPhotoRefs(filters)
      setSelected(new Map(refs.map((r) => [r.id, r.bytes])))
      if (refs.length < total) setNotice(`เลือกได้ครั้งละ ${refs.length.toLocaleString()} รูป — ใช้ตัวกรองวันที่เพื่อโหลดส่วนที่เหลือ`)
    } catch (e) {
      setNotice(message(e))
    } finally {
      setSelectingAll(false)
    }
  }

  const downloadZip = async () => {
    const ids = [...selected.keys()]
    setProgress({ done: 0, total: ids.length })
    setNotice(null)
    try {
      const missing = await downloadPhotosZip(ids, (done) => setProgress({ done, total: ids.length }))
      if (missing > 0) setNotice(`ไม่พบไฟล์ ${missing.toLocaleString()} รูป — ไม่ได้อยู่ใน ZIP`)
    } catch (e) {
      setNotice(`ดาวน์โหลดไม่สำเร็จ: ${message(e)}`)
    } finally {
      setProgress(null)
    }
  }

  const downloadOne = async (id: string) => {
    setBusyId(id)
    setNotice(null)
    try {
      await downloadPhoto(id)
    } catch (e) {
      setNotice(`ดาวน์โหลดไม่สำเร็จ: ${message(e)}`)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
            <Images className="h-6 w-6 text-[#1A4D2E]" />
            คลังรูป
          </h1>
          <p className="mt-1 text-sm text-gray-500">ทั้งหมด {total.toLocaleString()} รูป</p>
        </div>
        {storage && <StorageMeter state={storage} />}
      </div>

      {/* ตัวกรอง */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="flex gap-2">
          {NUTRIENT_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={filters.nutrient === t.key}
              onClick={() => changeFilter({ nutrient: t.key })}
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition-colors ${
                filters.nutrient === t.key
                  ? "bg-[#1A4D2E] text-white"
                  : "border border-gray-100 bg-gray-50 text-gray-600 hover:bg-gray-100"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="ตั้งแต่วันที่"
            value={filters.dateFrom}
            max={filters.dateTo || undefined}
            onChange={(e) => changeFilter({ dateFrom: e.target.value })}
            className={DATE_INPUT}
          />
          <span className="text-gray-400">–</span>
          <input
            type="date"
            aria-label="ถึงวันที่"
            value={filters.dateTo}
            min={filters.dateFrom || undefined}
            onChange={(e) => changeFilter({ dateTo: e.target.value })}
            className={DATE_INPUT}
          />
          {(filters.dateFrom || filters.dateTo) && (
            <button
              type="button"
              onClick={() => changeFilter({ dateFrom: "", dateTo: "" })}
              aria-label="ล้างวันที่"
              className="rounded-full p-2 text-gray-400 hover:bg-gray-100"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* เลือก + ดาวน์โหลด */}
      <div className="sticky top-16 z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-gray-100 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
        <button
          type="button"
          onClick={selectAll}
          disabled={selectingAll || loading || total === 0 || !!progress}
          className="flex items-center gap-1.5 text-sm font-medium text-[#1A4D2E] hover:underline disabled:opacity-40"
        >
          {selectingAll && <Loader2 className="h-3.5 w-3.5 animate-spin" />} เลือกทั้งหมด
        </button>
        {selected.size > 0 && (
          <>
            <button
              type="button"
              onClick={() => setSelected(new Map())}
              disabled={!!progress}
              className="text-sm text-gray-500 hover:underline disabled:opacity-40"
            >
              ล้างที่เลือก
            </button>
            <span className="text-sm text-gray-600">
              {selected.size.toLocaleString()} รูป{selectedBytes > 0 && ` · ${fmtSize(selectedBytes)}`}
            </span>
          </>
        )}
        <button
          type="button"
          onClick={downloadZip}
          disabled={selected.size === 0 || !!progress}
          className="ml-auto flex items-center gap-2 rounded-full bg-[#1A4D2E] px-5 py-2 text-sm font-medium text-white hover:bg-[#143a22] disabled:opacity-40"
        >
          {progress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {progress ? `${progress.done}/${progress.total}` : "ดาวน์โหลด ZIP"}
        </button>
      </div>

      {notice && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{notice}</p>}

      {loading ? (
        <div className="flex justify-center p-16"><Loader2 className="h-6 w-6 animate-spin text-[#1A4D2E]" /></div>
      ) : loaded.error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{loaded.error}</p>
      ) : photos.length === 0 ? (
        <p className="rounded-2xl border border-gray-100 bg-white p-16 text-center text-sm text-gray-500">ไม่พบรูป</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {photos.map((p) => {
            const on = selected.has(p.id)
            return (
              <div
                key={p.id}
                className={`overflow-hidden rounded-xl border bg-white shadow-sm ${on ? "border-[#1A4D2E] ring-2 ring-[#1A4D2E]" : "border-gray-100"}`}
              >
                <div className="relative aspect-square bg-gray-100">
                  <button type="button" onClick={() => setZoom(p)} aria-label={`ดูรูป ${p.nutrient_code}`} className="block h-full w-full">
                    {p.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.thumbUrl} alt={`แผ่นทดสอบ ${p.nutrient_code}`} loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full items-center justify-center text-gray-300"><ImageOff className="h-6 w-6" /></span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`เลือกรูป ${p.nutrient_code}`}
                    onClick={() => toggle(p)}
                    disabled={!!progress}
                    className={`absolute left-2 top-2 flex h-7 w-7 items-center justify-center rounded-md border-2 ${
                      on ? "border-[#1A4D2E] bg-[#1A4D2E] text-white" : "border-white bg-black/30 text-transparent hover:bg-black/50"
                    }`}
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadOne(p.id)}
                    disabled={busyId !== null}
                    aria-label={`ดาวน์โหลดรูป ${p.nutrient_code}`}
                    className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md bg-black/40 text-white hover:bg-black/60"
                  >
                    {busyId === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  </button>
                </div>
                <div className="space-y-0.5 p-2.5">
                  <p className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-bold text-[#1A4D2E]">{p.nutrient_code}</span>
                    <span className="font-medium text-gray-800">{fmtValue(p)}</span>
                  </p>
                  <p className="truncate text-[11px] text-gray-500" title={fmtArea(p)}>{fmtArea(p)}</p>
                  <p className="text-[11px] text-gray-400">{fmtDate(p.created_at)}</p>
                  <p className="text-[11px] text-gray-400">
                    {p.hasOriginal ? `ต้นฉบับ${p.file_size_bytes ? ` ${fmtSize(p.file_size_bytes)}` : ""}` : "สำเนาย่อ"}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button
            type="button" aria-label="หน้าก่อน" disabled={page === 0} onClick={() => setPage((n) => n - 1)}
            className="rounded-full p-2 hover:bg-gray-100 disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="font-medium text-gray-700">หน้า {page + 1} จาก {totalPages}</span>
          <button
            type="button" aria-label="หน้าถัดไป" disabled={page >= totalPages - 1} onClick={() => setPage((n) => n + 1)}
            className="rounded-full p-2 hover:bg-gray-100 disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      <Dialog.Root open={zoom !== null} onOpenChange={(open) => { if (!open) setZoom(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[101] w-[95vw] max-w-3xl -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-4 shadow-2xl">
            {zoom && (
              <>
                <div className="flex items-start justify-between gap-3 pb-3">
                  <div>
                    <Dialog.Title className="text-sm font-bold text-gray-800">{zoom.nutrient_code} · {fmtValue(zoom)}</Dialog.Title>
                    <Dialog.Description className="text-xs text-gray-500">
                      {fmtDate(zoom.created_at)} · {fmtArea(zoom)} · {zoom.source === "member" ? "ล็อกอิน" : "ไม่ล็อกอิน"}
                    </Dialog.Description>
                  </div>
                  <Dialog.Close aria-label="ปิด" className="rounded-full p-1 text-gray-500 hover:bg-gray-100">
                    <X className="h-5 w-5" />
                  </Dialog.Close>
                </div>
                {zoom.thumbUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={zoom.thumbUrl} alt={`แผ่นทดสอบ ${zoom.nutrient_code}`} className="mx-auto block max-h-[70vh] w-auto max-w-full rounded-lg object-contain" />
                )}
                <div className="flex items-center justify-end gap-4 pt-3">
                  {zoom.analysis_id && (
                    <Link href={`/admin/analyses/${zoom.analysis_id}`} className="text-sm font-medium text-[#1A4D2E] hover:underline">
                      ดูผลวิเคราะห์
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => downloadOne(zoom.id)}
                    disabled={busyId !== null}
                    className="flex items-center gap-2 rounded-full bg-[#1A4D2E] px-5 py-2 text-sm font-medium text-white hover:bg-[#143a22] disabled:opacity-50"
                  >
                    {busyId === zoom.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} ดาวน์โหลด
                  </button>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}

/** พื้นที่ที่ใช้ไปเทียบเพดาน — เหลืองเมื่อถึง 80%, แดงเมื่อถึงเพดาน (หยุดเก็บต้นฉบับแล้ว) */
function StorageMeter({ state }: { state: PhotoStorageState }) {
  const ratio = state.limitBytes > 0 ? state.usedBytes / state.limitBytes : 1
  const full = ratio >= 1
  const near = ratio >= 0.8
  return (
    <div className="w-full sm:w-72">
      <div className="mb-1 flex justify-between text-xs text-gray-600">
        <span>พื้นที่ที่ใช้ไป</span>
        <span className="font-medium">{fmtSize(state.usedBytes)} / {fmtSize(state.limitBytes)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-gray-200">
        <div
          className={`h-full rounded-full ${full ? "bg-red-500" : near ? "bg-amber-500" : "bg-[#1A4D2E]"}`}
          style={{ width: `${Math.max(1, Math.min(100, ratio * 100))}%` }}
        />
      </div>
      {near && (
        <p className={`mt-1 text-xs ${full ? "text-red-600" : "text-amber-700"}`}>
          {full ? "ถึงเพดานแล้ว — หยุดเก็บต้นฉบับ เก็บแค่สำเนาย่อ" : "ใกล้ถึงเพดาน"}
        </p>
      )}
    </div>
  )
}
