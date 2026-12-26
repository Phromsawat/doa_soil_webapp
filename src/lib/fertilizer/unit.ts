// หน่วยของปริมาณธาตุอาหารที่พืชต้องการ (fertilizer_recommendations.target_unit)
// ฐานข้อมูลเก็บเป็นภาษาอังกฤษ ("g/tree/year", "kg/rai", "kg/rai/year") ซึ่งตรรกะการคำนวณใช้อยู่
// ฟังก์ชันนี้แปลงเฉพาะตอนแสดงผล — อย่าส่งค่าที่แปลงแล้วกลับไปคำนวณ

const WORD_TH: Record<string, string> = {
  g: "กรัม",
  kg: "กก.",
  tree: "ต้น",
  rai: "ไร่",
  year: "ปี",
}

/** "g/tree/year" -> "กรัม/ต้น/ปี", "kg/rai" -> "กก./ไร่" (คำที่ไม่รู้จักคงไว้ตามเดิม) */
export function unitTh(unit: string | null | undefined): string {
  if (!unit) return ""
  return unit
    .split("/")
    .map((w) => WORD_TH[w.trim().toLowerCase()] ?? w.trim())
    .join("/")
}

/**
 * หน่วยของปริมาณปุ๋ยต่อครั้งในแผนใส่ปุ๋ย: "g/tree/year" -> "กรัม/ต้น", "kg/rai" -> "กก./ไร่"
 * ตัด "/ปี" ออกเพราะในแผนเป็นปริมาณของแต่ละครั้ง — ได้คำเดียวกับหน่วยในตาราง crop_fertilizer_plan
 */
export function doseUnit(unit: string | null | undefined): string {
  return unitTh(unit).replace(/\/ปี$/, "")
}

/**
 * อัตราที่น้อยมากจนปัดเป็นจำนวนเต็มไม่ได้ — ยางพารา (migration 054) ใช้ปุ๋ยครั้งละ 0.49-28 กก./ไร่
 * ปัดเป็นจำนวนเต็มแล้ว 0.49 จะเหลือ 0 จึงใช้หน่วย "kg/rai/year" แยกจากพืชไร่ ("kg/rai")
 */
export const isFineRate = (unit: string | null | undefined): boolean => unit === "kg/rai/year"

/**
 * ปัดปริมาณปุ๋ยที่คำนวณได้ ให้ตรงกับไฟล์คำนวณปุ๋ย — ใช้ทุกที่ที่แสดงผลคำนวณ (การ์ด ตารางตามระยะ PDF นำเข้าไฟล์)
 *   - ทั่วไป: จำนวนเต็มแบบ Excel (ปัดครึ่งขึ้น) บวก 1e-9 กันเศษจากการคูณ (25.4999999 ต้องได้ 26)
 *   - ยางพารา: ปัดขึ้น เหลือทศนิยม 2 ตำแหน่ง (< 1) / 1 ตำแหน่ง (< 10) / จำนวนเต็ม (ตั้งแต่ 10)
 */
export function roundFertilizer(amount: number, unit?: string | null): number {
  if (!isFineRate(unit)) return Math.round(amount + 1e-9)
  const scale = amount < 1 ? 100 : amount < 10 ? 10 : 1
  return Math.ceil(amount * scale - 1e-9) / scale
}
