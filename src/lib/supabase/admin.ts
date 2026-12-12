"use server"

import { createClient } from "@/lib/supabase/server"
import { requirePermission } from "@/lib/supabase/permissions"
import { cleanExtraValues, type ExtraNutrientValues } from "@/lib/soil/extraNutrients"

// =============================================================================
// ADMIN SERVER ACTIONS
// All actions check admin role via RLS + explicit guard.
// =============================================================================

/**
 * ทำความสะอาดคำค้นก่อนยัดเข้า PostgREST `.or()` filter string.
 * ตัดอักขระที่มีความหมายในไวยากรณ์ filter (comma, วงเล็บ, `*`, `\`)
 * เพื่อกันไม่ให้คำค้นแทรกเงื่อนไขเพิ่ม (filter injection). คืน "" ถ้าไม่เหลืออะไร
 */
function sanitizeFilterTerm(s: string | undefined | null): string {
  return (s ?? "").replace(/[,()*\\]/g, " ").trim()
}

/** ตัวกรองหน้าประวัติการวิเคราะห์ — ชุดเดียวกันทั้งตาราง ตัวเลขบนปุ่ม และไฟล์ Excel */
export interface AnalysisFilters {
  status?: "all" | "completed" | "pending" | "failed"
  mode?: "all" | "image_upload" | "manual_form"
  /** ค้นรวมใน notes / ตำบล / อำเภอ / จังหวัด */
  search?: string
  /** วันที่บันทึกตามเวลาไทย YYYY-MM-DD — รวมทั้งวันแรกและวันสุดท้าย */
  dateFrom?: string
  dateTo?: string
  sampleCode?: string
  phone?: string
  district?: string
  amphur?: string
  province?: string
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function applyAnalysisFilters<Q>(query: Q, f: AnalysisFilters, opts: { mode?: boolean } = {}): Q {
  // builder ของ PostgREST มี generic ซับซ้อน — ใช้แบบหลวมในฟังก์ชันนี้แล้วคืนชนิดเดิม
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = query as any
  if (f.status && f.status !== "all") q = q.eq("status", f.status)
  if (opts.mode !== false && f.mode && f.mode !== "all") q = q.eq("input_mode", f.mode)

  if (f.dateFrom && ISO_DAY.test(f.dateFrom)) q = q.gte("created_at", `${f.dateFrom}T00:00:00+07:00`)
  if (f.dateTo && ISO_DAY.test(f.dateTo)) {
    const [y, m, d] = f.dateTo.split("-").map(Number)
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
    q = q.lt("created_at", `${next}T00:00:00+07:00`)
  }

  const s = sanitizeFilterTerm(f.search)
  if (s) q = q.or(`notes.ilike.%${s}%,province.ilike.%${s}%,amphur.ilike.%${s}%,district.ilike.%${s}%`)

  // รหัสตัวอย่าง/เบอร์โทรเก็บอยู่ใน notes ("รหัสตัวอย่าง: S01 · 081-234-5678") ตามที่หน้าอัปโหลดบันทึก
  const code = sanitizeFilterTerm(f.sampleCode)
  if (code) q = q.ilike("notes", `%รหัสตัวอย่าง: ${code}%`)
  // เบอร์โทร: เทียบเฉพาะตัวเลข ยอมให้มีขีด/เว้นวรรคคั่น (0812345678 ตรงกับ 081-234-5678)
  const digits = (f.phone ?? "").replace(/\D/g, "").slice(0, 15)
  if (digits) q = q.filter("notes", "imatch", digits.split("").join("[^0-9]?"))

  for (const col of ["district", "amphur", "province"] as const) {
    const t = sanitizeFilterTerm(f[col])
    if (t) q = q.ilike(col, `%${t}%`)
  }
  return q as Q
}

/**
 * Throw if the current user is not an admin.
 * Use at the top of every admin server action.
 */
export async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single()

  if (!profile || profile.role !== "admin") {
    throw new Error("Forbidden — admin only")
  }

  return { user, profile }
}

/**
 * Check (without throwing) — useful for UI gating.
 */
export async function isCurrentUserAdmin(): Promise<boolean> {
  try {
    await requireAdmin()
    return true
  } catch {
    return false
  }
}

/**
 * Dashboard overview stats.
 */
export async function getAdminStats() {
  await requirePermission("dashboard", "view")
  const supabase = await createClient()

  const [profilesQ, analysesQ, cropsQ, recsQ] = await Promise.all([
    supabase.from("profiles").select("id, role", { count: "exact", head: false }),
    supabase.from("analyses").select("id, status, created_at", { count: "exact", head: false }),
    supabase.from("crops").select("id", { count: "exact", head: true }),
    supabase.from("fertilizer_recommendations").select("id", { count: "exact", head: true }),
  ])

  const profiles = profilesQ.data ?? []
  const analyses = analysesQ.data ?? []

  // Recent activity — analyses in last 7 days
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
  const recentAnalyses = analyses.filter(
    (a) => new Date(a.created_at).getTime() > sevenDaysAgo
  ).length

  return {
    totalUsers: profilesQ.count ?? 0,
    adminCount: profiles.filter((p) => p.role === "admin").length,
    totalAnalyses: analysesQ.count ?? 0,
    completedAnalyses: analyses.filter((a) => a.status === "completed").length,
    pendingAnalyses: analyses.filter((a) => a.status === "pending").length,
    recentAnalyses,
    totalCrops: cropsQ.count ?? 0,
    totalRecommendations: recsQ.count ?? 0,
  }
}

// =============================================================================
// ADMIN — Analyses viewer
// =============================================================================

/**
 * List all analyses (admin sees all users' data).
 */
export async function adminListAnalyses(opts: AnalysisFilters & {
  limit?: number
  offset?: number
} = {}) {
  await requirePermission("analyses", "view")
  const supabase = await createClient()
  const limit  = opts.limit ?? 20
  const offset = opts.offset ?? 0

  let q = supabase
    .from("analyses")
    .select(
      `id, created_at, status, input_mode,
       om_value, p_value, k_value,
       province, amphur, district,
       notes, user_id,
       analysis_images(nutrient_code, public_url),
       crops(name, crop_types(name))`,
      { count: "exact" }
    )
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1)

  // กรองที่ฐานข้อมูลทั้งหมด (เดิมกรองประเภทในหน้าเว็บ ได้แค่ 20 แถวของหน้าที่เปิดอยู่)
  q = applyAnalysisFilters(q, opts)

  const { data, error, count } = await q
  if (error) throw new Error(`adminListAnalyses: ${error.message}`)

  // Enrich each analysis with user email/name (separate query — RLS allows admin)
  const userIds = Array.from(new Set((data ?? []).map((a) => a.user_id)))
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, email, full_name, nickname")
    .in("id", userIds)

  const profileMap = new Map((profiles ?? []).map((p) => [p.id, p]))

  const enriched = (data ?? []).map((a) => ({
    ...a,
    user: profileMap.get(a.user_id) ?? null,
  }))

  return { rows: enriched, total: count ?? 0 }
}

/**
 * Fetch one analysis with full image set (admin can read any).
 */
export async function adminGetAnalysis(analysisId: string) {
  await requirePermission("analyses", "view")
  const supabase = await createClient()

  const { data, error } = await supabase
    .from("analyses")
    .select(
      `*,
       analysis_images(*),
       analysis_results(*),
       crops(name, crop_types(name))`
    )
    .eq("id", analysisId)
    .single()
  if (error) throw new Error(`adminGetAnalysis: ${error.message}`)

  // Attach user info
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, email, full_name, nickname, phone, role")
    .eq("id", data.user_id)
    .single()

  return { ...data, user: profile }
}

// =============================================================================
// ADMIN — User management
// =============================================================================

export type AdminUserRow = {
  id: string
  email: string | null
  full_name: string | null
  nickname: string | null
  phone: string | null
  role: string
  created_at: string
  // Last activity = most recent analysis created_at (joined separately)
  last_analysis_at: string | null
  analysis_count: number
}

/**
 * List all users (admin only).
 * Enriches each row with analysis count + last activity.
 */
export async function adminListUsers(opts: {
  limit?: number
  offset?: number
  role?: "all" | "user" | "admin"
  search?: string
} = {}): Promise<{ rows: AdminUserRow[]; total: number }> {
  await requirePermission("users", "view")
  const supabase = await createClient()
  const limit  = opts.limit ?? 20
  const offset = opts.offset ?? 0

  let q = supabase
    .from("profiles")
    .select("id, email, full_name, nickname, phone, role, created_at", {
      count: "exact",
    })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1)

  if (opts.role && opts.role !== "all") q = q.eq("role", opts.role)

  const s = sanitizeFilterTerm(opts.search)
  if (s) {
    q = q.or(`email.ilike.%${s}%,full_name.ilike.%${s}%,nickname.ilike.%${s}%`)
  }

  const { data: profiles, error, count } = await q
  if (error) throw new Error(`adminListUsers: ${error.message}`)

  // Enrich with analysis stats (one query for everyone in this page)
  const userIds = (profiles ?? []).map((p) => p.id)
  const { data: analyses } = await supabase
    .from("analyses")
    .select("user_id, created_at")
    .in("user_id", userIds.length > 0 ? userIds : ["__none__"])
    .order("created_at", { ascending: false })

  const stats = new Map<string, { count: number; last: string | null }>()
  for (const a of analyses ?? []) {
    const cur = stats.get(a.user_id) ?? { count: 0, last: null }
    cur.count += 1
    if (!cur.last) cur.last = a.created_at  // first = latest (sorted desc)
    stats.set(a.user_id, cur)
  }

  const rows: AdminUserRow[] = (profiles ?? []).map((p) => {
    const s = stats.get(p.id)
    return {
      ...p,
      role: (p.role as string) ?? "user",
      last_analysis_at: s?.last ?? null,
      analysis_count: s?.count ?? 0,
    }
  })

  return { rows, total: count ?? 0 }
}

/**
 * Promote/demote a user. Cannot demote yourself.
 *
 * เฉพาะแอดมิน — ฐานข้อมูลบังคับอยู่แล้ว (trigger 033 + RLS ของ profiles ให้แก้แถวคนอื่นได้แค่แอดมิน)
 * เดิมตรวจแค่สิทธิ์ "แก้ไขผู้ใช้" บทบาทอื่นที่ได้สิทธิ์นี้กดเปลี่ยน role แล้วไม่มี error
 * แต่ไม่มีอะไรเปลี่ยน (RLS ตัดแถวทิ้งเงียบ ๆ) — ตรวจตรงนี้ให้ชัด และนับแถวที่แก้ได้จริง
 */
export async function adminUpdateUserRole(userId: string, newRole: string) {
  const { user: currentUser } = await requireAdmin()
  if (userId === currentUser.id && newRole !== "admin") {
    throw new Error("ไม่สามารถเปลี่ยน role ของตัวเองออกจาก admin ได้")
  }
  const supabase = await createClient()
  // role ต้องมีอยู่จริง — ไม่งั้นบัญชีจะถูกตั้งเป็นบทบาทที่ไม่มีสิทธิ์อะไรเลย
  const { data: role } = await supabase.from("roles").select("key").eq("key", newRole).maybeSingle()
  if (!role) throw new Error(`ไม่พบบทบาท "${newRole}"`)

  const { data, error } = await supabase
    .from("profiles")
    .update({ role: newRole })
    .eq("id", userId)
    .select("id")
  if (error) throw new Error(`adminUpdateUserRole: ${error.message}`)
  if (!data?.length) throw new Error("ไม่พบบัญชีผู้ใช้นี้")
}

/**
 * Delete a user (and all their data via FK cascade).
 * NOTE: Uses the auth.admin API which requires SERVICE_ROLE key.
 */
export async function adminDeleteUser(userId: string) {
  const { user: currentUser } = await requirePermission("users", "delete")
  if (userId === currentUser.id) {
    throw new Error("ไม่สามารถลบบัญชีตัวเองได้")
  }

  // Use admin client (service_role) — bypasses RLS, can delete auth.users
  const { createClient: createAdminClient } = await import("@supabase/supabase-js")
  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  // service_role ข้าม RLS ทั้งหมด — สิทธิ์เมนู "ผู้ใช้ → ลบ" ให้บทบาทอื่นได้ จึงต้องกันเองว่า
  // บัญชีแอดมินลบได้เฉพาะโดยแอดมิน (ไม่งั้นบทบาทที่ได้สิทธิ์ลบผู้ใช้จะลบบัญชีแอดมินทิ้งได้)
  // ปิดไว้ก่อนถ้าไม่แน่ใจ (fail closed): ผู้ลบที่ไม่ใช่แอดมินต้องยืนยันได้ว่าปลายทาง "ไม่ใช่แอดมิน"
  // อ่าน role ไม่ได้ (เช่น service_role ไม่มี grant บน profiles) = ไม่ให้ลบ
  const supabase = await createClient()
  const { data: me } = await supabase.from("profiles").select("role").eq("id", currentUser.id).single()
  if (me?.role !== "admin") {
    const { data: target, error: targetErr } = await admin
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle()
    if (targetErr || !target) throw new Error("ตรวจสอบบัญชีปลายทางไม่ได้ — ให้แอดมินเป็นผู้ลบ")
    if (target.role === "admin") throw new Error("เฉพาะแอดมินเท่านั้นที่ลบบัญชีแอดมินได้")
  }

  // Cleanup Storage first (best-effort)
  const { data: userAnalyses } = await supabase
    .from("analyses")
    .select("id")
    .eq("user_id", userId)
  const analysisIds = (userAnalyses ?? []).map((a) => a.id)
  const { data: images } = analysisIds.length
    ? await supabase
        .from("analysis_images")
        .select("storage_path, original_path")
        .in("analysis_id", analysisIds)
    : { data: [] as { storage_path: string; original_path: string | null }[] }
  // original_path = ต้นฉบับที่ยังไม่ได้ทำนาย (migration 041) — ต้องลบด้วย ไม่งั้นค้างใน storage
  const paths = (images ?? []).flatMap((i) => [i.storage_path, i.original_path]).filter((x): x is string => !!x)
  if (paths.length > 0) {
    await admin.storage.from("soil-images").remove(paths)
  }

  // Delete the auth user — cascades to profiles, analyses, etc.
  const { error } = await admin.auth.admin.deleteUser(userId)
  if (error) throw new Error(`adminDeleteUser: ${error.message}`)
}

// =============================================================================
// ADMIN — Crops CRUD
// =============================================================================

export type AdminCropRow = {
  id: string
  name: string
  name_en: string | null
  description: string | null
  is_active: boolean
  crop_type_id: string
  crop_type_name: string
  crop_type_unit: string
  recommendation_count: number
  created_at: string
  image_url: string | null
  crop_type_image_url: string | null
}

export async function adminListCrops(opts: {
  limit?: number
  offset?: number
  crop_type_id?: string
  search?: string
} = {}): Promise<{ rows: AdminCropRow[]; total: number }> {
  await requirePermission("crops", "view")
  const supabase = await createClient()
  const limit  = opts.limit ?? 50
  const offset = opts.offset ?? 0

  let q = supabase
    .from("crops")
    .select(
      `id, name, name_en, description, is_active, crop_type_id, created_at, image_url,
       crop_types(name, unit_basis, image_url)`,
      { count: "exact" }
    )
    .order("created_at", { ascending: true })
    .range(offset, offset + limit - 1)

  if (opts.crop_type_id) q = q.eq("crop_type_id", opts.crop_type_id)
  const s = sanitizeFilterTerm(opts.search)
  if (s) {
    q = q.or(`name.ilike.%${s}%,name_en.ilike.%${s}%`)
  }

  const { data, error, count } = await q
  if (error) throw new Error(`adminListCrops: ${error.message}`)

  // Count recommendations per crop (one query)
  const cropIds = (data ?? []).map((c) => c.id)
  const { data: recs } = await supabase
    .from("fertilizer_recommendations")
    .select("crop_id")
    .in("crop_id", cropIds.length > 0 ? cropIds : ["__none__"])

  const recCounts = new Map<string, number>()
  for (const r of recs ?? []) {
    recCounts.set(r.crop_id, (recCounts.get(r.crop_id) ?? 0) + 1)
  }

  const rows: AdminCropRow[] = (data ?? []).map((c) => {
    const ct = Array.isArray(c.crop_types) ? c.crop_types[0] : c.crop_types
    return {
      id: c.id,
      name: c.name,
      name_en: c.name_en,
      description: c.description,
      is_active: c.is_active,
      crop_type_id: c.crop_type_id,
      crop_type_name: ct?.name ?? "",
      crop_type_unit: ct?.unit_basis ?? "",
      recommendation_count: recCounts.get(c.id) ?? 0,
      created_at: c.created_at,
      image_url: c.image_url,
      crop_type_image_url: ct?.image_url ?? null,
    }
  })

  return { rows, total: count ?? 0 }
}

export async function adminListCropTypes() {
  await requirePermission("crops", "view")
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("crop_types")
    .select("id, name, unit_basis, image_url")
    .eq("is_active", true)
    .order("order_by")
  if (error) throw new Error(`adminListCropTypes: ${error.message}`)
  return data ?? []
}

export async function adminCreateCrop(input: {
  name: string
  name_en?: string | null
  crop_type_id: string
  description?: string | null
}) {
  await requirePermission("crops", "create")
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("crops")
    .insert({
      name: input.name,
      name_en: input.name_en ?? null,
      crop_type_id: input.crop_type_id,
      description: input.description ?? null,
    })
    .select("id")
    .single()
  if (error) throw new Error(`adminCreateCrop: ${error.message}`)
  return data.id as string
}

export async function adminUpdateCrop(
  cropId: string,
  input: {
    name?: string
    name_en?: string | null
    crop_type_id?: string
    description?: string | null
    is_active?: boolean
    fertilizer_note?: string | null
    fertilizer_note_source?: string | null
  }
) {
  await requirePermission("crops", "edit")
  const supabase = await createClient()
  const { error } = await supabase.from("crops").update(input).eq("id", cropId)
  if (error) throw new Error(`adminUpdateCrop: ${error.message}`)
}

export async function adminDeleteCrop(cropId: string) {
  await requirePermission("crops", "delete")
  const supabase = await createClient()
  const { error } = await supabase.from("crops").delete().eq("id", cropId)
  if (error) throw new Error(`adminDeleteCrop: ${error.message}`)
}

// =============================================================================
// ADMIN — Fertilizer Recommendations CRUD
// =============================================================================

export type AdminRecommendationRow = {
  id: string
  crop_id: string
  mode: string
  om_min: number | null
  om_max: number | null
  p_min: number | null
  p_max: number | null
  k_min: number | null
  k_max: number | null
  target_n: number | null
  target_p2o5: number | null
  target_k2o: number | null
  target_unit: string
  notes: string | null
}

export async function adminListRecommendations(cropId: string) {
  await requirePermission("crops", "view")
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("fertilizer_recommendations")
    .select("*")
    .eq("crop_id", cropId)
    .order("created_at", { ascending: true })
  if (error) throw new Error(`adminListRecommendations: ${error.message}`)
  return (data ?? []) as AdminRecommendationRow[]
}

export async function adminCreateRecommendation(input: {
  crop_id: string
  mode?: string
  om_min?: number | null; om_max?: number | null
  p_min?: number | null;  p_max?: number | null
  k_min?: number | null;  k_max?: number | null
  target_n?: number | null; target_p2o5?: number | null; target_k2o?: number | null
  target_unit: string
  notes?: string | null
}) {
  await requirePermission("crops", "create")
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("fertilizer_recommendations")
    .insert({
      crop_id: input.crop_id,
      mode: input.mode ?? "100%",
      om_min: input.om_min ?? null, om_max: input.om_max ?? null,
      p_min: input.p_min ?? null,   p_max: input.p_max ?? null,
      k_min: input.k_min ?? null,   k_max: input.k_max ?? null,
      target_n: input.target_n ?? null,
      target_p2o5: input.target_p2o5 ?? null,
      target_k2o: input.target_k2o ?? null,
      target_unit: input.target_unit,
      notes: input.notes ?? null,
    })
    .select("id")
    .single()
  if (error) throw new Error(`adminCreateRecommendation: ${error.message}`)
  return data.id as string
}

export async function adminUpdateRecommendation(
  recId: string,
  input: Partial<Omit<AdminRecommendationRow, "id" | "crop_id">>
) {
  await requirePermission("crops", "edit")
  const supabase = await createClient()
  const { error } = await supabase
    .from("fertilizer_recommendations")
    .update(input)
    .eq("id", recId)
  if (error) throw new Error(`adminUpdateRecommendation: ${error.message}`)
}

export async function adminDeleteRecommendation(recId: string) {
  await requirePermission("crops", "delete")
  const supabase = await createClient()
  const { error } = await supabase
    .from("fertilizer_recommendations")
    .delete()
    .eq("id", recId)
  if (error) throw new Error(`adminDeleteRecommendation: ${error.message}`)
}

/**
 * Delete an analysis (admin only). Also cleans up Storage files.
 */
export async function adminDeleteAnalysis(analysisId: string) {
  await requirePermission("analyses", "delete")
  const supabase = await createClient()

  // First fetch the images to know storage paths
  const { data: images } = await supabase
    .from("analysis_images")
    .select("storage_path, original_path")
    .eq("analysis_id", analysisId)

  // original_path = ต้นฉบับที่ยังไม่ได้ทำนาย (migration 041) — ต้องลบด้วย ไม่งั้นค้างใน storage
  const paths = (images ?? []).flatMap((i) => [i.storage_path, i.original_path]).filter((x): x is string => !!x)
  if (paths.length > 0) {
    // ต้องใช้ service_role เหมือน adminDeleteUser — policy ของ soil-images ยอมให้ลบ
    // เฉพาะเจ้าของโฟลเดอร์ ({user_id}/...) แอดมินที่ลบผลวิเคราะห์ของเกษตรกรจึงไม่เข้าเงื่อนไข
    // ถ้าใช้ client ของผู้ใช้ remove() จะคืน 0 ไฟล์เงียบ ๆ แถวใน DB หายตาม cascade
    // แต่รูปค้างใน storage ถาวรโดยไม่มีใครรู้ว่ามีอยู่ (เปลืองที่ + ข้อมูลผู้ใช้ไม่ถูกลบจริง)
    const { createClient: createAdminClient } = await import("@supabase/supabase-js")
    const admin = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    )
    const { error: rmErr } = await admin.storage.from("soil-images").remove(paths)
    // ลบไฟล์ไม่สำเร็จไม่ควรขวางการลบข้อมูล แต่ต้องรู้ว่าเกิดขึ้น (เดิมกลืน error ทิ้ง)
    if (rmErr) console.warn(`adminDeleteAnalysis: ลบรูปไม่สำเร็จ — ${rmErr.message}`)
  }

  // DB rows cascade-delete via FK
  const { error } = await supabase.from("analyses").delete().eq("id", analysisId)
  if (error) throw new Error(`adminDeleteAnalysis: ${error.message}`)
}

// =============================================================================
// ADMIN — Export ประวัติการวิเคราะห์ (Excel)
// =============================================================================

export interface AnalysisExportRow {
  id: string
  created_at: string
  input_mode: string
  status: string
  crop_name: string | null
  crop_type: string | null
  om: number | null
  p: number | null
  k: number | null
  ph: number | null
  extra: ExtraNutrientValues   // ธาตุอาหารอื่นที่กรอกเพิ่ม (mg/kg) — ไม่มี = {}
  district: string | null
  amphur: string | null
  province: string | null
  latitude: number | null
  longitude: number | null
  notes: string | null
  owner_name: string | null
  owner_email: string | null
}

/**
 * ทุกแถวที่ตรงตัวกรองเดียวกับหน้ารายการ (สถานะ / คำค้น / ประเภท) — ดึงทีละ 1,000 จนครบ
 * เติมชื่อ/อีเมลผู้ใช้ทีหลัง (analyses.user_id ชี้ auth.users จึง embed profiles ตรง ๆ ไม่ได้)
 */
/**
 * จำนวนรายการแต่ละประเภท ตามสถานะ/คำค้นที่เลือก — ตัวเลขบนปุ่มกรองประเภท
 * นับทั้งระบบ (head count ไม่ดึงแถว) ไม่ใช่แค่หน้าที่เปิดอยู่
 */
export async function adminCountAnalysesByMode(
  opts: AnalysisFilters = {}
): Promise<{ all: number; image_upload: number; manual_form: number }> {
  await requirePermission("analyses", "view")
  const supabase = await createClient()
  const count = async (mode?: "image_upload" | "manual_form") => {
    let q = applyAnalysisFilters(supabase.from("analyses").select("id", { count: "exact", head: true }), opts, { mode: false })
    if (mode) q = q.eq("input_mode", mode)
    const { count: n, error } = await q
    if (error) throw new Error(`adminCountAnalysesByMode: ${error.message}`)
    return n ?? 0
  }
  const [all, image_upload, manual_form] = await Promise.all([count(), count("image_upload"), count("manual_form")])
  return { all, image_upload, manual_form }
}

export async function adminExportAnalyses(opts: AnalysisFilters = {}): Promise<AnalysisExportRow[]> {
  await requirePermission("analyses", "view")
  const supabase = await createClient()

  type Raw = {
    id: string; created_at: string; input_mode: string; status: string; user_id: string
    om_value: number | null; p_value: number | null; k_value: number | null; ph_value: number | null
    extra_nutrients: unknown
    district: string | null; amphur: string | null; province: string | null
    latitude: number | null; longitude: number | null; notes: string | null
    crops: { name: string; crop_types: { name: string } | null } | null
  }
  const raw: Raw[] = []
  for (let from = 0; ; from += 1000) {
    let q = supabase
      .from("analyses")
      .select(
        `id, created_at, input_mode, status, user_id,
         om_value, p_value, k_value, ph_value, extra_nutrients,
         district, amphur, province, latitude, longitude, notes,
         crops(name, crop_types(name))`
      )
      .order("created_at", { ascending: false })
      .range(from, from + 999)
    q = applyAnalysisFilters(q, opts)
    const { data, error } = await q
    if (error) throw new Error(`adminExportAnalyses: ${error.message}`)
    raw.push(...((data ?? []) as unknown as Raw[]))
    if (!data || data.length < 1000) break
  }

  // ผู้ใช้ — ส่ง id ทีละ 100 กัน URL ยาวเกิน
  const ids = [...new Set(raw.map((r) => r.user_id))]
  const people = new Map<string, { email: string | null; full_name: string | null; nickname: string | null }>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase
      .from("profiles")
      .select("id, email, full_name, nickname")
      .in("id", ids.slice(i, i + 100))
    for (const p of data ?? []) people.set(p.id as string, p)
  }

  const num = (v: unknown) => (v == null || v === "" ? null : Number(v))
  return raw.map((r) => {
    const p = people.get(r.user_id)
    return {
      id: r.id,
      created_at: r.created_at,
      input_mode: r.input_mode,
      status: r.status,
      crop_name: r.crops?.name ?? null,
      crop_type: r.crops?.crop_types?.name ?? null,
      om: num(r.om_value),
      p: num(r.p_value),
      k: num(r.k_value),
      ph: num(r.ph_value),
      extra: cleanExtraValues(r.extra_nutrients),
      district: r.district,
      amphur: r.amphur,
      province: r.province,
      latitude: num(r.latitude),
      longitude: num(r.longitude),
      notes: r.notes,
      owner_name: p?.full_name?.trim() || p?.nickname?.trim() || null,
      owner_email: p?.email ?? null,
    }
  })
}
