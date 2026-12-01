import { NextRequest, NextResponse } from "next/server";
import { isMasterRequest } from "@/lib/server/auth";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json(
      { error: "삭제할 곡 ID가 필요합니다." },
      { status: 400 }
    );
  }

  const isMaster = isMasterRequest(request);
  const userId = (request.headers.get("x-user-id") ?? "").trim();

  if (!isMaster) {
    if (!userId) {
      return NextResponse.json(
        { error: "본인이 신청한 곡만 삭제할 수 있습니다." },
        { status: 403 }
      );
    }

    const { data: track, error: fetchError } = await supabase
      .from("tracks")
      .select("id, status, requested_by_user_id")
      .eq("id", id)
      .maybeSingle();

    if (fetchError || !track) {
      return NextResponse.json(
        { error: "해당 곡을 찾을 수 없습니다." },
        { status: 404 }
      );
    }

    if (
      track.status !== "queued" ||
      !track.requested_by_user_id ||
      track.requested_by_user_id !== userId
    ) {
      return NextResponse.json(
        { error: "본인이 신청한 대기열 곡만 삭제할 수 있습니다." },
        { status: 403 }
      );
    }
  }

  const { error: deleteError } = await supabase
    .from("tracks")
    .delete()
    .eq("id", id)
    .eq("status", "queued");

  if (deleteError) {
    return NextResponse.json(
      { error: `곡을 삭제하지 못했습니다: ${deleteError.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
