import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";

export async function PATCH(request: NextRequest) {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  let body: { volume?: number; isMuted?: boolean };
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

  const { error } = await supabase.from("player_settings").upsert(payload);

  if (error) {
    return NextResponse.json(
      { error: `설정을 저장하지 못했습니다: ${error.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
