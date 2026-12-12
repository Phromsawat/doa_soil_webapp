// extraNutrients.ts — ธาตุอาหารอื่นในดินที่กรอกเพิ่มได้ นอกจาก OM / P / K / pH
//
// แอดมินเปิด/ปิดทีละธาตุที่ /admin/settings (app_settings key "extra_nutrients" = รายชื่อรหัสที่เปิด)
// ค่าที่กรอกเก็บใน analyses.extra_nutrients เช่น { ca: 850, zn: 1.2 } — migration 052
// เป็นข้อมูลประกอบ ไม่นำไปคำนวณปุ๋ย และไม่ตัดสินระดับต่ำ/ปานกลาง/สูง (ยังไม่มีเกณฑ์ในระบบ)
//
// เพิ่มธาตุใหม่: เพิ่มที่รายการนี้ และเพิ่มรหัสใน constraint ของ migration 052 ให้ตรงกัน
// ใช้ได้ทั้งฝั่งเบราว์เซอร์และ server (ไม่มี "use server")

export const EXTRA_NUTRIENTS = [
  { code: "ca", symbol: "Ca", name: "แคลเซียม", group: "secondary" },
  { code: "mg", symbol: "Mg", name: "แมกนีเซียม", group: "secondary" },
  { code: "s", symbol: "S", name: "กำมะถัน", group: "secondary" },
  { code: "fe", symbol: "Fe", name: "เหล็ก", group: "micro" },
  { code: "mn", symbol: "Mn", name: "แมงกานีส", group: "micro" },
  { code: "zn", symbol: "Zn", name: "สังกะสี", group: "micro" },
  { code: "cu", symbol: "Cu", name: "ทองแดง", group: "micro" },
  { code: "b", symbol: "B", name: "โบรอน", group: "micro" },
  { code: "mo", symbol: "Mo", name: "โมลิบดีนัม", group: "micro" },
  { code: "cl", symbol: "Cl", name: "คลอรีน", group: "micro" },
  { code: "ni", symbol: "Ni", name: "นิกเกิล", group: "micro" },
] as const

export type ExtraNutrient = (typeof EXTRA_NUTRIENTS)[number]
export type ExtraNutrientCode = ExtraNutrient["code"]
/** ค่าที่บันทึก (mg/kg) — มีเฉพาะธาตุที่กรอก */
export type ExtraNutrientValues = Partial<Record<ExtraNutrientCode, number>>
/** ข้อความในช่องกรอก */
export type ExtraNutrientInputs = Partial<Record<ExtraNutrientCode, string>>

export const EXTRA_NUTRIENT_GROUPS = [
  { key: "secondary", title: "ธาตุอาหารรอง" },
  { key: "micro", title: "ธาตุอาหารเสริม" },
] as const

export const EXTRA_NUTRIENTS_SETTING = "extra_nutrients"

const MAX_VALUE = 1_000_000 // mg/kg = 100% — ตรงกับ constraint ของคอลัมน์
const validValue = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_VALUE

export const extraLabel = (n: Pick<ExtraNutrient, "name" | "symbol">) => `${n.name} (${n.symbol})`

/** รายชื่อธาตุที่เปิด จากค่าตั้งค่า — ตัดรหัสที่ไม่รู้จัก เรียงตามรายการด้านบนเสมอ */
export function cleanExtraCodes(raw: unknown): ExtraNutrientCode[] {
  if (!Array.isArray(raw)) return []
  return EXTRA_NUTRIENTS.filter((n) => raw.includes(n.code)).map((n) => n.code)
}

/** ค่าจาก DB / sessionStorage / ผู้เรียก server action — เหลือเฉพาะธาตุที่รู้จักและค่าที่ใช้ได้ */
export function cleanExtraValues(raw: unknown): ExtraNutrientValues {
  const out: ExtraNutrientValues = {}
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out
  for (const { code } of EXTRA_NUTRIENTS) {
    const v = (raw as Record<string, unknown>)[code]
    if (validValue(v)) out[code] = v
  }
  return out
}

/** ธาตุที่มีค่า เรียงตามรายการ — ใช้แสดงในหน้าผล / PDF / หน้าแอดมิน */
export function extraEntries(raw: unknown): Array<ExtraNutrient & { value: number }> {
  const values = cleanExtraValues(raw)
  return EXTRA_NUTRIENTS.flatMap((n) => {
    const value = values[n.code]
    return value === undefined ? [] : [{ ...n, value }]
  })
}

/** ค่าในช่องกรอกที่ใช้ไม่ได้ → ข้อความเตือน (null = ใช้ได้ทั้งหมด, ช่องว่าง = ไม่ได้กรอก) */
export function extraInputProblem(inputs: ExtraNutrientInputs): string | null {
  for (const n of EXTRA_NUTRIENTS) {
    const s = inputs[n.code]?.trim()
    if (s && !validValue(Number(s))) return `ค่า${extraLabel(n)} ต้องเป็นตัวเลขตั้งแต่ 0 ถึง ${MAX_VALUE.toLocaleString("th-TH")}`
  }
  return null
}

/** ช่องกรอก → ค่าที่บันทึก (ข้ามช่องว่าง) */
export function extraFromInputs(inputs: ExtraNutrientInputs): ExtraNutrientValues {
  const out: Record<string, number> = {}
  for (const { code } of EXTRA_NUTRIENTS) {
    const s = inputs[code]?.trim()
    if (s) out[code] = Number(s)
  }
  return cleanExtraValues(out)
}

/** ค่าที่บันทึกไว้ → ช่องกรอก */
export function extraToInputs(raw: unknown): ExtraNutrientInputs {
  return Object.fromEntries(extraEntries(raw).map((n) => [n.code, String(n.value)]))
}
