// stripGps.ts — เอาพิกัด GPS ที่กล้องมือถือฝังไว้ออกจากไฟล์รูป ก่อนอัปโหลด (ทำในเบราว์เซอร์)
//
// แก้เฉพาะส่วนข้อมูลกำกับรูป (metadata) ไม่แตะข้อมูลภาพแม้แต่ไบต์เดียว สีจึงเหมือนเดิมทุกประการ
// ทำแบบนี้แทนการวาดรูปใหม่ลง canvas เพราะแบบจำลองอ่านค่าจากสี
//   JPEG  EXIF: ลบตาราง GPS / XMP: ทิ้งทั้งส่วนถ้ามีพิกัด
//   WebP  EXIF: ลบตาราง GPS
//   PNG   ทิ้งส่วน eXIf ถ้ามีตาราง GPS
// ข้อมูลอื่น (ทิศทางการหมุนรูป, โปรไฟล์สี, รุ่นกล้อง) คงไว้

const GPS_TAG = 0x8825
// ขนาดข้อมูลต่อ 1 ค่า ตามชนิดของ TIFF (ลำดับ = รหัสชนิด)
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))

/** ลบตาราง GPS ในบล็อก TIFF (ช่วง start–end) โดยไม่เปลี่ยนความยาว — คืน true ถ้าเจอและลบแล้ว */
function scrubTiff(b: Uint8Array, start: number, end: number): boolean {
  if (end - start < 14) return false
  const order = ascii(b, start, 2)
  if (order !== "II" && order !== "MM") return false
  const le = order === "II"
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const size = end - start
  const u16 = (o: number) => view.getUint16(start + o, le)
  const u32 = (o: number) => view.getUint32(start + o, le)

  const ifd0 = u32(4)
  if (ifd0 + 2 > size) return false
  const count = u16(ifd0)
  const tableEnd = ifd0 + 2 + count * 12 // ตามด้วยตำแหน่งตารางถัดไป 4 ไบต์
  if (tableEnd + 4 > size) return false

  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12
    if (u16(entry) !== GPS_TAG) continue

    // 1) ล้างค่าพิกัดและตาราง GPS
    const gps = u32(entry + 8)
    if (gps + 2 <= size) {
      const n = u16(gps)
      for (let j = 0; j < n; j++) {
        const g = gps + 2 + j * 12
        if (g + 12 > size) break
        const len = (TYPE_SIZE[u16(g + 2)] ?? 0) * u32(g + 4)
        const at = u32(g + 8)
        if (len > 4 && at + len <= size) b.fill(0, start + at, start + at + len)
      }
      b.fill(0, start + gps, start + Math.min(gps + 2 + n * 12 + 4, size))
    }
    // 2) เอาช่องที่ชี้ไปตาราง GPS ออก: เลื่อนช่องถัดไปขึ้นมาแทน
    b.copyWithin(start + entry, start + entry + 12, start + tableEnd + 4)
    b.fill(0, start + tableEnd + 4 - 12, start + tableEnd + 4)
    view.setUint16(start + ifd0, count - 1, le)
    return true
  }
  return false
}

/** ตัดช่วง [from, to) ออกหลายช่วง (เรียงจากน้อยไปมาก) */
function cut(b: Uint8Array, ranges: Array<[number, number]>): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(b.length - ranges.reduce((n, [from, to]) => n + to - from, 0))
  let read = 0
  let write = 0
  for (const [from, to] of [...ranges, [b.length, b.length] as [number, number]]) {
    out.set(b.subarray(read, from), write)
    write += from - read
    read = to
  }
  return out
}

/** ไบต์ของไฟล์รูป → ไบต์ที่ไม่มีพิกัด (null = ไม่พบพิกัด ใช้ไฟล์เดิมได้เลย) */
export function scrubGps(input: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const b = new Uint8Array(input) // สำเนา — ไม่แก้ของเดิม
  const view = new DataView(b.buffer)
  const drop: Array<[number, number]> = []
  let found = false

  if (b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: ส่วนกำกับเรียงต่อกันก่อนถึงข้อมูลภาพ (SOS = 0xDA)
    let at = 2
    while (at + 4 <= b.length && b[at] === 0xff) {
      const marker = b[at + 1]
      if (marker === 0xff) { at++; continue } // ไบต์เติม
      if (marker === 0xda || marker === 0xd9) break
      const end = at + 2 + view.getUint16(at + 2)
      if (end > b.length || end < at + 4) break
      if (marker === 0xe1) {
        if (ascii(b, at + 4, 6) === "Exif\0\0") {
          if (scrubTiff(b, at + 10, end)) found = true
        } else if (
          ascii(b, at + 4, 20) === "http://ns.adobe.com/" &&
          new TextDecoder("latin1").decode(b.subarray(at + 4, end)).includes("GPSL")
        ) {
          drop.push([at, end])
        }
      }
      at = end
    }
  } else if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    for (let at = 12; at + 8 <= b.length; ) {
      const size = view.getUint32(at + 4, true)
      const end = Math.min(at + 8 + size, b.length)
      if (ascii(b, at, 4) === "EXIF") {
        const body = ascii(b, at + 8, 6) === "Exif\0\0" ? at + 14 : at + 8
        if (scrubTiff(b, body, end)) found = true
      }
      at += 8 + size + (size % 2)
    }
  } else if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") {
    for (let at = 8; at + 12 <= b.length; ) {
      const end = at + 12 + view.getUint32(at)
      if (end > b.length) break
      // ทิ้งทั้งส่วน (ไม่ใช่แก้ข้างใน) เพราะแต่ละส่วนของ PNG มีผลรวมตรวจสอบต่อท้าย
      if (ascii(b, at + 4, 4) === "eXIf" && scrubTiff(b, at + 8, end - 4)) drop.push([at, end])
      at = end
    }
  }

  if (drop.length) return cut(b, drop)
  return found ? b : null
}

/** ไฟล์รูปที่เอาพิกัดออกแล้ว — ไฟล์ที่อ่านโครงสร้างไม่ออกใช้ของเดิม ไม่ขวางการทำนาย */
export async function stripGps(file: File): Promise<File> {
  try {
    const clean = scrubGps(new Uint8Array(await file.arrayBuffer()))
    return clean ? new File([clean], file.name, { type: file.type, lastModified: file.lastModified }) : file
  } catch (e) {
    console.warn("stripGps", e)
    return file
  }
}
