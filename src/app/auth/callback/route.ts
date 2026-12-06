import { NextResponse, type NextRequest } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { safeRedirectPath } from "@/lib/safeRedirect"

/**
 * OAuth callback handler.
 * Google (and other OAuth providers) redirect here with a `code` query param.
 * We exchange it for a session, then redirect to the intended page.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get("code")
  // รับเฉพาะ path ภายในเว็บ กัน open redirect ไปเว็บนอก — กติกาเดียวกับหน้าเข้าสู่ระบบ
  const redirectTo = safeRedirectPath(searchParams.get("redirect"))

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error) {
      return NextResponse.redirect(`${origin}${redirectTo}`)
    }

    console.error("OAuth exchange error:", error.message)
  }

  // Something went wrong — bounce to login with an error flag
  return NextResponse.redirect(`${origin}/login?auth_error=1`)
}
