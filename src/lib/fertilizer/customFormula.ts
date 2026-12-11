// customFormula.ts — ปุ๋ยที่ผู้ใช้กรอกสัดส่วน N-P2O5-K2O เอง (ไม่อยู่ในรายการสูตรปุ๋ยของระบบ)
//
// ในฟอร์ม "ช่องปุ๋ย" แต่ละช่องเก็บเป็นข้อความเดียว:
//   ""                 = ยังไม่ได้เลือก
//   "<uuid>"           = สูตรในรายการ (fertilizer_formulas.id)
//   "custom:16-8-8"    = สูตรที่กรอกเอง — เก็บข้อความที่พิมพ์ตามจริง (ยังพิมพ์ไม่ครบก็ได้ เช่น "custom:16--")
// ตอนบันทึกแยกเป็น 2 คอลัมน์: blend_formula_ids (uuid) กับ blend_custom (ข้อความ "16-8-8") — migration 051
// สูตรที่กรอกเองใช้ grade รูปแบบเดียวกับรายการ ("16-8-8") แผนปุ๋ยจึงเทียบกับตารางของกรมฯ ได้เหมือนกัน
//
// ใช้ได้ทั้งฝั่งเบราว์เซอร์และ server (ไม่มี "use server")

import type { FertilizerFormulaRow } from "@/lib/supabase/fertilizerFormulas"
import type { Formula } from "./blend"

export const MAX_FORMULAS = 3
export const CUSTOM_PREFIX = "custom:"
/** ชื่อที่แสดงของสูตรที่กรอกเอง — ตามด้วยสูตรในวงเล็บเหมือนสูตรในรายการ */
export const CUSTOM_NAME = "ปุ๋ยกรอกสูตรเอง"

export const isCustomSlot = (slot: string) => slot.startsWith(CUSTOM_PREFIX)

/** ช่องกรอกเองที่ยังว่าง — ใช้ตอนผู้ใช้กดเปลี่ยนเป็น "กรอกสูตรเอง" */
export const EMPTY_CUSTOM_SLOT = `${CUSTOM_PREFIX}--`

/** ข้อความในช่อง N, P2O5, K2O ของช่องกรอกเอง (ยังไม่ตรวจ) */
export function customParts(slot: string): [string, string, string] {
  const parts = slot.slice(CUSTOM_PREFIX.length).split("-")
  return [parts[0] ?? "", parts[1] ?? "", parts[2] ?? ""]
}

export const customSlot = ([n, p, k]: readonly [string, string, string]) => `${CUSTOM_PREFIX}${n}-${p}-${k}`

// ตัวเลข 0-999 ทศนิยมไม่เกิน 2 ตำแหน่ง — ตรงกับ constraint ของคอลัมน์ blend_custom
const NUM = /^\d{1,3}(\.\d{1,2})?$/

/**
 * ตรวจสูตรที่กรอก — คืน { incomplete } ถ้ายังกรอกไม่ครบ, { error } ถ้าค่าใช้ไม่ได้, null ถ้าใช้ได้
 * แยก "ยังไม่ครบ" ออกจาก "ผิด" เพื่อไม่ขึ้นตัวแดงระหว่างที่ผู้ใช้ยังพิมพ์อยู่
 */
export function customProblem(slot: string): { incomplete?: true; error?: string } | null {
  if (slot.slice(CUSTOM_PREFIX.length).split("-").length !== 3) return { error: "รูปแบบสูตรไม่ถูกต้อง" }
  const parts = customParts(slot)
  if (parts.some((p) => p === "")) return { incomplete: true }
  if (parts.some((p) => !NUM.test(p))) return { error: "กรอกเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง" }
  const sum = parts.reduce((s, p) => s + Number(p), 0)
  if (sum <= 0) return { error: "ต้องมีธาตุอย่างน้อย 1 ชนิดมากกว่า 0" }
  if (sum > 100) return { error: "รวมกันเกิน 100% ไม่ได้" }
  return null
}

/** สูตรมาตรฐาน "16-8-8" ของช่องที่กรอกถูกต้อง (ตัด 0 นำหน้า/ทศนิยมที่ไม่จำเป็น) — ใช้ไม่ได้ = null */
export function customGrade(slot: string): string | null {
  if (!isCustomSlot(slot) || customProblem(slot)) return null
  return customParts(slot).map((p) => String(Number(p))).join("-")
}

/** สูตรที่บันทึกไว้ ("16-8-8") จาก DB / sessionStorage — ตรวจซ้ำทุกครั้ง ข้อมูลรูปแบบผิดถูกตัดทิ้ง */
export function cleanCustomGrades(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((g) => (typeof g === "string" ? customGrade(CUSTOM_PREFIX + g) : null))
    .filter((g): g is string => !!g)
    .slice(0, MAX_FORMULAS)
}

/** ช่องปุ๋ยในฟอร์ม → ค่าที่บันทึก (รวมกันไม่เกิน 3 สูตร, ข้ามช่องว่าง/ช่องกรอกเองที่ยังใช้ไม่ได้) */
export function splitSlots(slots: string[]): { ids: string[]; custom: string[] } {
  const ids: string[] = []
  const custom: string[] = []
  for (const slot of slots) {
    if (ids.length + custom.length >= MAX_FORMULAS) break
    if (isCustomSlot(slot)) {
      const g = customGrade(slot)
      if (g) custom.push(g)
    } else if (slot) {
      ids.push(slot)
    }
  }
  return { ids, custom }
}

/** ค่าที่บันทึกไว้ → ช่องปุ๋ย (สูตรในรายการก่อน แล้วสูตรที่กรอกเอง) */
export function slotsFromSaved(ids: unknown, custom: unknown): string[] {
  const idSlots = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string" && !!x) : []
  const slots = [...idSlots, ...cleanCustomGrades(custom).map((g) => CUSTOM_PREFIX + g)]
  return slots.slice(0, MAX_FORMULAS)
}

/** ช่องปุ๋ย → สูตรที่ใช้คำนวณได้ (ข้ามช่องว่าง / ช่องกรอกเองที่ยังใช้ไม่ได้ / id ที่ไม่พบในรายการ) */
export function resolveSlots(slots: string[], catalog: FertilizerFormulaRow[]): Formula[] {
  const out: Formula[] = []
  slots.forEach((slot, i) => {
    if (isCustomSlot(slot)) {
      const grade = customGrade(slot)
      if (!grade) return
      const [n, p2o5, k2o] = grade.split("-").map(Number)
      out.push({ id: `custom-${i}`, name: CUSTOM_NAME, grade, n, p2o5, k2o })
    } else if (slot) {
      const f = catalog.find((x) => x.id === slot)
      if (f) out.push({ id: f.id, name: f.name, grade: f.grade, n: f.n_percent, p2o5: f.p2o5_percent, k2o: f.k2o_percent })
    }
  })
  return out
}

/**
 * ข้อความที่ผู้ใช้พิมพ์/วางเป็นสูตรทั้งชุด เช่น "16-8-8", "16 8 8", "16,8,8" → ["16","8","8"]
 * ใช้ทั้งช่องค้นหา (เสนอ "ใช้สูตรนี้") และตอนวางสูตรลงช่อง N
 */
export function parseGradeText(text: string): [string, string, string] | null {
  const m = text.trim().match(/^(\d{1,3}(?:\.\d{1,2})?)\s*[-\s,/]\s*(\d{1,3}(?:\.\d{1,2})?)\s*[-\s,/]\s*(\d{1,3}(?:\.\d{1,2})?)$/)
  return m ? [m[1], m[2], m[3]] : null
}
