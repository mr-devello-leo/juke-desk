import { timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";

/**
 * 환경 변수 MASTER_SECRET_KEY와 타이밍 공격에 안전한 방식으로 비교합니다.
 * 공개 레포 보안을 위해 하드코딩된 기본값(fallback)을 허용하지 않습니다.
 */
export function isValidMasterKey(candidate: string | null | undefined): boolean {
  const expected = (process.env.MASTER_SECRET_KEY ?? "").trim();
  const normalizedCandidate = (candidate ?? "").trim();

  if (!expected || !normalizedCandidate) {
    return false;
  }

  const candidateBuffer = Buffer.from(normalizedCandidate);
  const expectedBuffer = Buffer.from(expected);
  if (candidateBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(candidateBuffer, expectedBuffer);
}

export function isMasterRequest(request: NextRequest): boolean {
  const headerKey = request.headers.get("x-master-key");
  return isValidMasterKey(headerKey);
}
