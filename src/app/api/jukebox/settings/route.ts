import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";

const ALLOWED_BGM_MODES = new Set([
  "auto",
  "christmas",
  "jazz",
  "piano",
  "synthwave",
  "custom",
]);

export async function PATCH(request: NextRequest) {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  let body: { volume?: number; isMuted?: boolean; bgmMode?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바르지 않은 요청 형식입니다." },
      { status: 400 }
    );
  }

  const payload: {
    id: number;
    updated_at: string;
    volume?: number;
    is_muted?: boolean;
    bgm_mode?: string;
  } = {
    id: 1,
    updated_at: new Date().toISOString(),
  };

  if (typeof body.volume === "number" && Number.isFinite(body.volume)) {
    payload.volume = Math.max(0, Math.min(100, Math.round(body.volume)));
  }

  if (typeof body.isMuted === "boolean") {
    payload.is_muted = body.isMuted;
  }

  if (typeof body.bgmMode === "string") {
    if (!ALLOWED_BGM_MODES.has(body.bgmMode)) {
      return NextResponse.json(
        { error: "지원하지 않는 BGM 테마입니다." },
        { status: 400 }
      );
    }
    payload.bgm_mode = body.bgmMode;
  }

  const { error } = await supabase.from("player_settings").upsert(payload);

  if (error) {
    return NextResponse.json(
      { error: `설정을 저장하지 못했습니다: ${error.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
