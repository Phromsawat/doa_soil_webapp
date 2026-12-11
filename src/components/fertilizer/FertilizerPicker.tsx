"use client"

import { Fragment, useEffect, useRef, useState } from "react"
import { Plus, X, Loader2, ChevronDown, Search, PencilLine, List } from "lucide-react"
import type { FertilizerFormulaRow } from "@/lib/supabase/fertilizerFormulas"
import {
  customGrade,
  customParts,
  customProblem,
  customSlot,
  EMPTY_CUSTOM_SLOT,
  isCustomSlot,
  MAX_FORMULAS,
  parseGradeText,
} from "@/lib/fertilizer/customFormula"

function fmtLabel(f: FertilizerFormulaRow) {
  return `${f.name}${f.grade ? ` (${f.grade})` : ""}`
}

/** ช่องเลือกปุ๋ยแบบพิมพ์ค้นหาได้ (combobox) — ท้ายรายการมีทางไปกรอกสูตรเอง */
function FertilizerCombobox({
  value,
  options,
  onSelect,
  onCustom,
}: {
  value: string
  options: FertilizerFormulaRow[]
  onSelect: (id: string) => void
  /** เปลี่ยนช่องนี้เป็นกรอกสูตรเอง — ส่งสูตรมาด้วยถ้าผู้ใช้พิมพ์สูตรไว้ในช่องค้นหาแล้ว */
  onCustom: (parts?: [string, string, string]) => void
}) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  const selected = options.find((f) => f.id === value) ?? null
  const q = query.trim().toLowerCase()
  const filtered = q ? options.filter((f) => fmtLabel(f).toLowerCase().includes(q)) : options

  // พิมพ์สูตรมาเลย (เช่น 16-8-8) แต่ไม่มีสูตรนี้ในรายการ → เสนอให้ใช้เป็นสูตรกรอกเอง
  const typed = parseGradeText(query)
  const typedGrade = typed ? typed.map(Number).join("-") : null
  const typedInList = !!typedGrade && options.some((f) => f.grade === typedGrade)

  // ปิด dropdown เมื่อคลิกนอกกล่อง
  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
        setQuery("")
      }
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])

  const close = () => {
    setOpen(false)
    setQuery("")
  }

  return (
    <div ref={wrapRef} className="relative w-full">
      <div className="relative">
        {open && (
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        )}
        <input
          type="text"
          value={open ? query : selected ? fmtLabel(selected) : ""}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onFocus={() => {
            setQuery("")
            setOpen(true)
          }}
          placeholder="ค้นหา / เลือกปุ๋ย…"
          className={`w-full rounded-lg border border-gray-200 py-2 pr-9 text-sm focus:border-[#1A4D2E] focus:outline-none ${
            open ? "pl-9" : "pl-3"
          }`}
        />
        <ChevronDown
          className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 transition ${
            open ? "rotate-180" : ""
          }`}
        />
      </div>

      {open && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
          <div className="max-h-60 overflow-auto py-1">
            {typed && !typedInList && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onCustom(typed)
                  close()
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-[#1A4D2E] hover:bg-[#F1F7F2]"
              >
                <PencilLine className="h-4 w-4 shrink-0" />
                ใช้สูตร {typedGrade} (กรอกเอง)
              </button>
            )}
            {filtered.length === 0 ? (
              !typed && <div className="px-3 py-2 text-sm text-gray-400">ไม่พบปุ๋ยที่ค้นหา</div>
            ) : (
              filtered.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onSelect(f.id)
                    close()
                  }}
                  className={`block w-full px-3 py-2 text-left text-sm hover:bg-[#F1F7F2] ${
                    f.id === value ? "bg-[#F1F7F2] font-medium text-[#1A4D2E]" : "text-gray-700"
                  }`}
                >
                  {f.name}
                  {f.grade ? <span className="text-gray-400"> ({f.grade})</span> : null}
                </button>
              ))
            )}
          </div>
          {/* ไม่มีสูตรที่ต้องการในรายการ → กรอกสัดส่วนเอง (อยู่นอกส่วนที่เลื่อน ให้เห็นตลอด) */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onCustom()
              close()
            }}
            className="flex w-full items-center gap-2 border-t border-gray-100 bg-gray-50/70 px-3 py-2 text-left text-sm font-medium text-[#1A4D2E] hover:bg-[#F1F7F2]"
          >
            <PencilLine className="h-4 w-4 shrink-0" />
            ไม่มีในรายการ? กรอกสูตรปุ๋ยเอง
          </button>
        </div>
      )}
    </div>
  )
}

const NUTRIENT_FIELDS = [
  { label: "N", full: "ไนโตรเจน" },
  { label: "P₂O₅", full: "ฟอสฟอรัส" },
  { label: "K₂O", full: "โพแทสเซียม" },
] as const

/** ช่องกรอกสูตรปุ๋ยเอง: % N - P₂O₅ - K₂O ตามที่พิมพ์บนกระสอบ */
function CustomFormulaInput({
  slot,
  onChange,
  onBackToList,
}: {
  slot: string
  onChange: (slot: string) => void
  onBackToList: () => void
}) {
  const parts = customParts(slot)
  const problem = customProblem(slot)
  const grade = customGrade(slot)
  const sum = grade ? grade.split("-").reduce((s, x) => s + Number(x), 0) : 0

  const setPart = (i: number, raw: string) => {
    // วางสูตรทั้งชุด (เช่น "16-8-8") ลงช่องไหนก็ได้ → กระจายให้ครบ 3 ช่อง
    const whole = parseGradeText(raw)
    if (whole) return onChange(customSlot(whole))
    const next: [string, string, string] = [...parts]
    next[i] = raw.replace(/[^\d.]/g, "").slice(0, 6)
    onChange(customSlot(next))
  }

  return (
    <div className="w-full rounded-lg border border-[#1A4D2E]/25 bg-[#F7FAF8] px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-[#1A4D2E]">
          <PencilLine className="h-3.5 w-3.5 shrink-0" /> กรอกสูตรปุ๋ยเอง
        </span>
        <button
          type="button"
          onClick={onBackToList}
          className="flex shrink-0 items-center gap-1 text-xs text-gray-500 hover:text-[#1A4D2E]"
        >
          <List className="h-3.5 w-3.5" /> เลือกจากรายการ
        </button>
      </div>

      <div className="flex items-end gap-1.5">
        {NUTRIENT_FIELDS.map((f, i) => (
          <Fragment key={f.label}>
            {i > 0 && <span className="pb-2 text-gray-400">-</span>}
            <label className="min-w-0 flex-1">
              <span className="mb-0.5 block truncate text-[11px] text-gray-500">
                {f.label} <span className="hidden text-gray-400 sm:inline">{f.full}</span>
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={parts[i]}
                onChange={(e) => setPart(i, e.target.value)}
                placeholder="0"
                // เพิ่งกดเปลี่ยนเป็นกรอกเอง → พร้อมพิมพ์ช่อง N ทันที
                autoFocus={i === 0 && slot === EMPTY_CUSTOM_SLOT}
                aria-label={`${f.full} (${f.label}) %`}
                className={`w-full rounded-md border bg-white px-2 py-1.5 text-center text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1A4D2E]/15 ${
                  problem?.error ? "border-red-300 focus:border-red-400" : "border-gray-200 focus:border-[#1A4D2E]"
                }`}
              />
            </label>
          </Fragment>
        ))}
      </div>

      {problem?.error ? (
        <p className="mt-1.5 text-xs text-red-600">{problem.error}</p>
      ) : problem?.incomplete ? (
        <p className="mt-1.5 text-xs text-gray-400">กรอกให้ครบ 3 ช่อง — ธาตุที่ไม่มีให้ใส่ 0</p>
      ) : (
        <p className="mt-1.5 text-xs text-gray-500">
          สูตร <span className="font-medium text-gray-700">{grade}</span> · ธาตุอาหารรวม{" "}
          {sum.toLocaleString("th-TH", { maximumFractionDigits: 2 })}%
        </p>
      )}
    </div>
  )
}

/**
 * ตัวเลือกสูตรปุ๋ย 1-3 สูตร (controlled) — เป็น input ล้วน ๆ ไม่คำนวณอะไร
 * ผู้เรียกถือ state `picked` และเป็นคนคำนวณ blend ตอนกดปุ่ม
 * แต่ละช่องเป็นสูตรในรายการ (id) หรือสูตรที่กรอกเอง ("custom:N-P-K") — ดู lib/fertilizer/customFormula.ts
 */
export default function FertilizerPicker({
  formulas,
  loading,
  picked,
  onChange,
}: {
  formulas: FertilizerFormulaRow[]
  loading: boolean
  picked: string[]
  onChange: (picked: string[]) => void
}) {
  const optionsFor = (currentId: string) =>
    formulas.filter((f) => f.id === currentId || !picked.includes(f.id))

  const setSlot = (i: number, value: string) =>
    onChange(picked.map((v, idx) => (idx === i ? value : v)))
  const addSlot = () => picked.length < MAX_FORMULAS && onChange([...picked, ""])
  const removeSlot = (i: number) =>
    picked.length > 1 && onChange(picked.filter((_, idx) => idx !== i))
  // กรอกสูตรเอง: ใช้ช่องว่างที่มีอยู่ก่อน ไม่มีค่อยเพิ่มช่องใหม่
  const emptyIdx = picked.indexOf("")
  const canAddCustom = emptyIdx >= 0 || picked.length < MAX_FORMULAS
  const addCustom = () => {
    if (emptyIdx >= 0) setSlot(emptyIdx, EMPTY_CUSTOM_SLOT)
    else if (picked.length < MAX_FORMULAS) onChange([...picked, EMPTY_CUSTOM_SLOT])
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-2 text-sm text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลดรายการปุ๋ย…
      </div>
    )
  }

  return (
    <>
      <div className="space-y-2">
        {picked.map((slot, i) => (
          <div key={i} className="flex items-start gap-2">
            {isCustomSlot(slot) ? (
              <CustomFormulaInput
                slot={slot}
                onChange={(v) => setSlot(i, v)}
                onBackToList={() => setSlot(i, "")}
              />
            ) : (
              <FertilizerCombobox
                value={slot}
                options={optionsFor(slot)}
                onSelect={(v) => setSlot(i, v)}
                onCustom={(parts) => setSlot(i, parts ? customSlot(parts) : EMPTY_CUSTOM_SLOT)}
              />
            )}
            {picked.length > 1 && (
              <button
                type="button"
                onClick={() => removeSlot(i)}
                className="rounded-lg p-2 text-gray-400 hover:bg-gray-100"
                aria-label="ลบปุ๋ย"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
        {picked.length < MAX_FORMULAS && (
          <button
            type="button"
            onClick={addSlot}
            className="flex items-center gap-1 text-sm font-medium text-[#1A4D2E] hover:opacity-80"
          >
            <Plus className="h-4 w-4" /> เพิ่มปุ๋ยอีกสูตร
          </button>
        )}
        {canAddCustom && (
          <button
            type="button"
            onClick={addCustom}
            className="flex items-center gap-1 text-sm font-medium text-[#1A4D2E] hover:opacity-80"
          >
            <PencilLine className="h-4 w-4" /> กรอกสูตรปุ๋ยเอง
          </button>
        )}
      </div>
    </>
  )
}
