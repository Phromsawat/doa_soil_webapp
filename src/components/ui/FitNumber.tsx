import { cn } from "@/lib/utils"

// ความกว้างของตัวอักษรเป็นสัดส่วนของขนาดฟอนต์ (วัดจาก Inter / Noto Sans Thai ตัวหนา 700 ซึ่งกว้างที่สุด)
function emWidth(text: string): number {
  let w = 0
  for (const ch of text) {
    if (/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/.test(ch)) continue // สระบน/ล่าง วรรณยุกต์ ไม่กินที่
    else if (ch === "," || ch === ".") w += 0.33
    else if (ch === " ") w += 0.27
    else if (ch === "-") w += 0.47
    else if (ch === "—") w += 1
    else if (ch === "1") w += 0.52 // เลข 1 แคบกว่าเลขอื่น (เผื่อช่องไฟตอนเรียงติดกัน 111)
    else w += 0.68
  }
  return w
}

/**
 * ตัวเลขในช่องแคบ (การ์ด 2–4 คอลัมน์) — ย่อขนาดตัวอักษรให้พอดีช่องเอง เลขยาวแค่ไหนก็ไม่ล้นกรอบ
 *   ช่องกว้างพอ = ใช้ขนาด size ตามปกติ / ช่องแคบกว่าตัวเลข = ย่อลงเท่าที่จำเป็น
 *   คำนวณด้วย CSS ล้วน (cqi = ความกว้างของช่อง) จึงปรับตามขนาดจอทันทีและไม่กระตุกตอนโหลด
 *
 * group: ตัวเลขทุกตัวในแถวเดียวกัน — ใช้ขนาดเดียวกันทั้งแถวตามตัวที่ยาวที่สุด
 * ใส่ใน flex แถวนอนต้องมี flex-1 หรือกำหนดความกว้าง เพราะช่องนี้ไม่ขยายตามตัวเลขข้างใน
 */
export default function FitNumber({
  text,
  group,
  size = 24,
  className,
}: {
  text: string
  group?: string[]
  size?: number // ขนาดปกติ (px) — ไม่ต้องใส่ text-2xl / text-lg ใน className
  className?: string
}) {
  const widest = Math.max(1, ...[text, ...(group ?? [])].map(emWidth))
  return (
    // ความสูงบรรทัดคงที่ตาม size — ตัวเลขย่อแล้วการ์ดไม่เตี้ยลง หน่วยใต้ตัวเลขยังตรงกันทุกช่อง
    <div className={cn("min-w-0 @container", className)} style={{ lineHeight: `${((size * 4) / 3 / 16).toFixed(3)}rem` }}>
      {/* เล็กสุด 10px — ถ้ายังไม่พอจริง ๆ ให้ขึ้นบรรทัดใหม่ แทนการล้นออกนอกกรอบ */}
      <span
        className="block wrap-anywhere"
        style={{ fontSize: `clamp(10px, ${(100 / widest).toFixed(2)}cqi, ${size / 16}rem)` }}
      >
        {text}
      </span>
    </div>
  )
}
