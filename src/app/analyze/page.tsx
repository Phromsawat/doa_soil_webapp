import Link from "next/link"
import { Camera, PenLine } from "lucide-react"

const STEPS = ["เลือกวิธี", "ใส่ข้อมูลดิน", "รับคำแนะนำปุ๋ย"]

// ภาพประกอบต้องบอกว่าแต่ละวิธีทำอะไร (ไม่ใช่รูปตกแต่ง) — ครอปจากชุดภาพ soil_all_scenes_2 พื้นสี #DBEDFB
const METHODS = [
  {
    href: "/analyze/upload",
    img: "/img/analyze-photo.webp",
    imgClass: "object-bottom", // มือในภาพโผล่จากขอบล่าง ต้องชิดล่างเสมอ
    title: "ประมวลผลอัตโนมัติ",
    sub: "เทียบเคียงสีจากภาพถ่าย",
    btn: "อัปโหลดรูปภาพ",
    icon: Camera,
  },
  {
    href: "/analyze/form",
    img: "/img/analyze-manual.webp",
    imgClass: "object-center py-2 lg:py-4",
    title: "กรอกข้อมูลด้วยตนเอง",
    sub: "ระบุค่าเทียบชาร์ต",
    btn: "กรอกผลวิเคราะห์ดิน",
    icon: PenLine,
  },
]

/**
 * หน้าเลือกวิธีบันทึกข้อมูล
 *   จอใหญ่ (lg ขึ้นไป): แถบเขียวซ้าย = หัวข้อ + 3 ขั้นตอน, ขวา = ตัวเลือก 2 ใบ สูงเต็มจอพอดี
 *   มือถือ/แท็บเล็ต: แถบเขียวย้ายขึ้นบน ขั้นตอนเรียงแนวนอน ตัวเลือกเรียงแถวเดียว
 */
export default function MethodSelectionPage() {
  return (
    <div className="font-thai lg:grid lg:min-h-[calc(100dvh-4rem)] lg:grid-cols-[38%_1fr]">
      {/* หัวข้อ + ขั้นตอน */}
      <div className="relative overflow-hidden bg-[#1A2F2A] px-4 py-6 text-white lg:flex lg:items-center lg:justify-center lg:p-10">
        <div className="absolute inset-0 bg-[url(/img/hero-bg.webp)] bg-cover bg-center opacity-20" />
        <div className="relative w-full max-w-md max-lg:mx-auto max-lg:text-center lg:max-w-[25rem]">
          <h1 className="text-2xl font-semibold leading-snug lg:text-4xl lg:leading-snug">เลือกวิธีบันทึกข้อมูล</h1>
          <p className="mt-1 text-sm text-white/80 lg:mt-2 lg:text-[15px] xl:text-[17px]">บันทึกข้อมูลเพื่อทำการวิเคราะห์คุณภาพดินของท่าน</p>

          <ol className="mt-5 grid grid-cols-3 lg:mt-10 lg:grid-cols-1 lg:gap-7">
            {STEPS.map((step, i) => (
              <li
                key={step}
                aria-current={i === 0 ? "step" : undefined}
                className="relative flex flex-col items-center gap-1.5 lg:flex-row lg:gap-4"
              >
                {/* เส้นเชื่อมไปขั้นถัดไป */}
                {i < STEPS.length - 1 && (
                  <span
                    aria-hidden
                    className="absolute left-[calc(50%+1.4rem)] right-[calc(-50%+1.4rem)] top-[15px] h-0.5 bg-white/25 lg:left-[19px] lg:right-auto lg:top-10 lg:h-7 lg:w-0.5"
                  />
                )}
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[15px] font-semibold lg:h-10 lg:w-10 lg:text-[17px] ${
                    i === 0 ? "bg-white text-[#1A4D2E]" : "border-2 border-white/40 text-white/80"
                  }`}
                >
                  {i + 1}
                </span>
                <span className={`text-[13px] lg:text-lg ${i === 0 ? "font-semibold" : "text-white/80"}`}>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* ตัวเลือก */}
      <div className="mx-auto flex w-full max-w-2xl flex-col justify-center gap-3.5 px-4 pb-24 pt-5 lg:max-w-[66rem] lg:gap-6 lg:px-10 lg:py-8 xl:px-14 min-[2000px]:max-w-[78rem]">
        {METHODS.map(({ href, img, imgClass, title, sub, btn, icon: Icon }) => (
          <div
            key={href}
            className="relative flex min-h-[clamp(10.5rem,24svh,15rem)] overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5 transition-shadow hover:shadow-lg has-focus-visible:ring-2 has-focus-visible:ring-[#1A4D2E] lg:h-[clamp(12.5rem,33vh,24rem)] lg:min-h-0 lg:rounded-[20px]"
          >
            <div className="relative w-[42%] shrink-0 bg-[#DBEDFB] lg:w-[46%]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img} alt="" className={`absolute inset-0 h-full w-full object-contain ${imgClass}`} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center px-3 py-4 sm:px-6 lg:px-8">
              <h2 className="text-[17px] font-semibold leading-snug text-[#1A1A1A] md:text-xl lg:text-[23px]">{title}</h2>
              <p className="mt-0.5 text-sm text-gray-500 lg:mt-1 lg:text-base">{sub}</p>
              {/* after:inset-0 = ขยายพื้นที่กดให้เต็มการ์ด โดยมีลิงก์เดียวต่อการ์ด */}
              <Link
                href={href}
                className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1A4D2E] px-2 text-[13px] font-medium text-white outline-none transition-colors after:absolute after:inset-0 hover:bg-[#143a22] min-[375px]:text-sm lg:mt-5 lg:h-12 lg:text-base"
              >
                <Icon className="hidden h-[18px] w-[18px] shrink-0 min-[360px]:block" />
                <span className="truncate">{btn}</span>
              </Link>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
