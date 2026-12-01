# JukeDesk

사무실이나 팀 공용 스피커(블루투스 스피커 등)에 연결된 기기에서 YouTube 음악을 함께 듣고, 팀원 각자의 스마트폰·PC 리모컨으로 실시간 신청/투표할 수 있는 **실시간 공용 YouTube BGM 주크박스**입니다.

---

## 주요 기능

### 1. 팀원용 리모컨 (`/`)
- **실시간 Now Playing & 영상 보기**: 현재 재생 중인 곡의 썸네일, 곡 정보, 신청자, 한 줄 사연을 실시간으로 확인합니다. 썸네일이나 **영상 보기** 버튼을 누르면 같은 자리에서 YouTube 영상을 펼쳐 볼 수 있습니다.
  - 사무실 스피커와 소리가 겹치지 않도록 **기본 음소거**로 재생되며, 필요 시 내 기기 소리 켜기/음소거를 전환할 수 있습니다.
  - DB에 기록된 재생 시작 시각(`started_at`)을 기준으로 사무실 재생 시점과 **자동/수동 싱크**를 맞춥니다.
- **노래 신청 & 한 줄 사연**: YouTube 링크(일반 영상, Shorts, `youtu.be`, YouTube Music 등) 또는 11자리 영상 ID로 신청할 수 있으며, 외부 재생(퍼가기) 제한 영상 및 대기열 중복 곡을 자동으로 필터링합니다.
- **좋아요 & 스킵 투표**: 1인 1표 중복 방지 투표로 좋아요를 누르거나, 설정된 기준표(`NEXT_PUBLIC_SKIP_THRESHOLD`, 기본 3표)가 모이면 자동으로 다음 곡으로 넘어갑니다.
- **원격 볼륨 & 음소거**: 리모컨에서 공용 스피커(호스트 플레이어)의 볼륨과 음소거를 실시간으로 조절합니다.
- **최근 재생 기록 & 명예의 전당**: 최근 재생된 곡과 누적 좋아요 기준 인기곡 Top 10을 확인하고 원클릭으로 재신청할 수 있습니다.
- **내 신청곡 취소**: 본인이 신청한 대기열 곡은 직접 삭제할 수 있습니다.

### 2. 마스터 리모컨 (`/master/[key]`)
- 비밀 경로(`MASTER_SECRET_KEY`)로 접근하는 관리자 전용 리모컨입니다.
- **즉시 제어**: 투표 없이 즉시 스킵, 대기열 특정 곡 바로 재생, 대기열 순서 변경(맨 위로/위/아래) 및 전체 비우기.
- **재생목록 일괄 담기**: 공개/일부공개 YouTube 재생목록(`PL...`)에서 최대 15곡을 한 번에 대기열에 추가하며, 외부 재생이 막힌 곡과 중복 곡은 자동으로 제외합니다.
- **추천 BGM 테마 원격 전환**: 대기열이 비었을 때 재생되는 기본 BGM 테마(자동 추천 / 크리스마스 재즈 / 카페 재즈 / 집중 피아노 / 신스웨이브)를 원격으로 전환합니다.

### 3. 호스트 플레이어 (`/player`)
- 공용 스피커에 연결해 두는 전용 재생 화면입니다.
- **자동 재생 & 화면 꺼짐 방지**: 최초 1회 시작 버튼으로 브라우저 자동재생 정책을 해제하고, Screen Wake Lock API로 화면 꺼짐을 방지합니다.
- **시즌·시간대별 추천 BGM**: 대기열이 비어 있으면 현재 날짜(시즌)와 시간대에 어울리는 추천 BGM을 자동 재생하며, 재생 오류 시 다음 추천 테마로 자동 전환됩니다. 커스텀 기본 BGM 링크 지정도 지원합니다.
- **리모컨 접속 QR 코드**: 화면 우측에 리모컨 접속용 QR 코드를 표시해 팀원들이 스마트폰으로 바로 스캔해 참여할 수 있습니다.

---

## 기술 스택

- **Framework**: Next.js 16 (App Router, Turbopack), React 19, TypeScript
- **Styling**: Tailwind CSS v4, `lucide-react`
- **Database & Realtime**: Supabase (PostgreSQL, Realtime `postgres_changes`)
- **Media & Utilities**: `react-youtube`, `qrcode.react`
- **Package Manager**: Yarn 1 (`yarn`)

---

## 프로젝트 구조

```text
src/
├── app/
│   ├── page.tsx                       # 팀원용 리모컨 (/)
│   ├── player/page.tsx                # 호스트 플레이어 (/player)
│   ├── master/[key]/page.tsx          # 마스터 리모컨 (/master/[key])
│   └── api/
│       ├── jukebox/                   # 서버 전용 쓰기·마스터 권한 검증 API
│       │   ├── tracks/                # 곡 신청, 대기열 비우기/삭제/순서변경/바로재생/다음곡 전환
│       │   ├── playlist/route.ts      # 마스터 전용 재생목록 일괄 담기
│       │   ├── votes/route.ts         # 좋아요/스킵 투표 토글 및 자동 스킵
│       │   └── settings/route.ts      # 볼륨/음소거/BGM 테마 변경
│       └── youtube/
│           ├── oembed/route.ts        # 단일 영상 메타데이터 & 임베드 가능 여부 확인
│           └── playlist/route.ts      # YouTube 공개 재생목록 XML 파싱 (최대 15곡)
├── components/
│   ├── ClientRemote.tsx               # 리모컨 / 마스터 리모컨 UI
│   ├── HostPlayer.tsx                 # 호스트 플레이어 UI
│   ├── NowPlayingVideo.tsx            # 리모컨 인라인 YouTube 영상 플레이어 (음소거/싱크)
│   └── SetupGuideBanner.tsx           # Supabase 미설정 시 안내 배너
├── hooks/
│   └── useJukebox.ts                  # Supabase 읽기·Realtime 구독 및 서버 API 연동 훅
├── lib/
│   ├── server/
│   │   ├── auth.ts                    # 마스터 키 검증 (timingSafeEqual, fallback 없음)
│   │   ├── supabaseAdmin.ts           # 서버 전용 Supabase Admin 클라이언트
│   │   └── jukeboxService.ts          # 서버 공용 YouTube 조회 및 다음 곡 전환 로직
│   ├── supabase.ts                    # 클라이언트용 Supabase 읽기/Realtime 초기화
│   ├── youtube.ts                     # YouTube URL/ID 파싱 및 유틸리티
│   ├── defaultTrack.ts                # 시즌·시간대별 추천 BGM 프리셋
│   └── user.ts                        # 로컬 익명 사용자 ID / 닉네임 / 내 신청곡 저장
└── types/
    └── jukebox.ts                     # 도메인 타입 정의
supabase/
└── schema.sql                         # 테이블, 인덱스, RLS 정책, Realtime 설정 SQL
```

---

## 시작하기

### 1. 의존성 설치

```bash
yarn install
```

### 2. Supabase 데이터베이스 설정

1. [Supabase](https://supabase.com/)에서 새 프로젝트를 생성합니다.
2. 대시보드의 **SQL Editor**에서 [`supabase/schema.sql`](./supabase/schema.sql) 파일 내용을 그대로 붙여넣고 실행합니다.
   - `tracks`, `votes`, `player_settings` 테이블과 인덱스, RLS 정책, Realtime publication이 한 번에 생성됩니다.

### 3. 환경 변수 설정

프로젝트 루트에 `.env.local` 파일을 생성하고 아래 값을 입력합니다.

```env
# Supabase 프로젝트 설정 (Project Settings > API)
NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-public-key

# 서버 전용 Supabase Service Role 키 (절대 NEXT_PUBLIC_ 접두사를 붙이지 마세요)
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# 스킵 투표 기준 표 수 (선택, 기본값: 3)
NEXT_PUBLIC_SKIP_THRESHOLD=3

# 마스터 리모컨 비밀 경로 키 (/master/<MASTER_SECRET_KEY>)
# 미설정 시 마스터 페이지는 자동으로 404 차단됩니다.
MASTER_SECRET_KEY=replace-with-strong-random-secret
```

### 4. 로컬 개발 서버 실행

```bash
yarn dev
```

- 팀원용 리모컨: `http://localhost:3000`
- 호스트 플레이어: `http://localhost:3000/player`
- 마스터 리모컨: `http://localhost:3000/master/<MASTER_SECRET_KEY>`

---

## 배포 (Vercel)

1. GitHub 저장소를 Vercel에 연결합니다.
2. Vercel 프로젝트의 **Settings > Environment Variables**에 위 4개의 환경 변수를 등록합니다.
3. 배포 후 공용 스피커 기기에서 `/player`를 열어 두고, 팀원들에게 `/` 주소(또는 화면의 QR 코드)를 공유하면 됩니다.

---

## 보안 아키텍처 및 운영 참고사항

- **읽기 전용 RLS + 서버 쓰기 분리**: 브라우저는 `NEXT_PUBLIC_SUPABASE_ANON_KEY`로 조회(`SELECT`)와 Realtime 구독만 수행할 수 있으며, 모든 쓰기 작업(`INSERT / UPDATE / DELETE`)은 Next.js 서버 API Route가 `SUPABASE_SERVICE_ROLE_KEY`로 검증 후 실행합니다.
- **마스터 키 기본값 없음**: `MASTER_SECRET_KEY` 환경 변수가 설정되지 않으면 `/master/[key]` 접근과 모든 마스터 전용 API(강제 스킵, 대기열 비우기, 순서 변경, 즉시 재생, 재생목록 일괄 담기)가 차단됩니다.
- **신청자 본인 검증**: 대기열 개별 삭제 시 서버가 `requested_by_user_id`를 대조하여 본인이 신청한 곡 또는 마스터 요청만 삭제를 허용합니다.
- **YouTube API 키 불필요**: YouTube oEmbed 엔드포인트와 공개 재생목록 RSS 피드를 사용하므로 별도의 YouTube Data API 키 발급 없이 동작합니다.

---

## 스크립트

```bash
yarn dev     # 개발 서버 실행
yarn lint    # ESLint 검사
yarn build   # 프로덕션 빌드
yarn start   # 프로덕션 서버 실행
```
