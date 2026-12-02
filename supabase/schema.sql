-- JukeDesk Supabase Schema
-- Supabase 대시보드 > SQL Editor에 아래 내용을 그대로 붙여넣고 Run 하세요.

-- 1. 곡 대기열 및 재생 기록 테이블
create table if not exists public.tracks (
  id uuid primary key default gen_random_uuid(),
  video_id text not null,
  title text not null,
  author_name text not null default '',
  thumbnail_url text not null,
  requested_by text not null,
  requested_by_user_id text,
  message text,
  status text not null default 'queued'
    check (status in ('queued', 'playing', 'played', 'skipped')),
  created_at timestamptz not null default now(),
  started_at timestamptz
);

create index if not exists tracks_status_created_idx
  on public.tracks (status, created_at asc);

-- 2. 좋아요 및 스킵 투표 테이블 (1인 1표 중복 방지)
create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  track_id uuid not null references public.tracks (id) on delete cascade,
  user_id text not null,
  type text not null check (type in ('like', 'skip')),
  created_at timestamptz not null default now(),
  constraint votes_unique_per_user unique (track_id, user_id, type)
);

create index if not exists votes_track_id_idx
  on public.votes (track_id);

-- 3. 플레이어 공용 설정 테이블 (원격 볼륨 조절 / 음소거 / 현재 추천 BGM)
create table if not exists public.player_settings (
  id integer primary key default 1 check (id = 1),
  volume integer not null default 70 check (volume >= 0 and volume <= 100),
  is_muted boolean not null default false,
  bgm_track jsonb,
  updated_at timestamptz not null default now()
);

alter table public.tracks
  add column if not exists requested_by_user_id text;

alter table public.tracks
  add column if not exists message text;

alter table public.player_settings
  add column if not exists bgm_track jsonb;

insert into public.player_settings (id, volume, is_muted)
values (1, 70, false)
on conflict (id) do nothing;

-- 대기열이 비었을 때 영상당 한 번의 동일한 확률로 재생 완료곡을 선택합니다.
create or replace function public.select_recommended_bgm(
  enabled boolean,
  previous_video_id text,
  failed_video_ids text[]
)
returns jsonb
language sql
set search_path = ''
as $$
  update public.player_settings
  set bgm_track = (
    select jsonb_build_object(
      'videoId', candidate.video_id,
      'title', candidate.title,
      'authorName', candidate.author_name
    )
    from (
      select distinct on (video_id) video_id, title, author_name
      from public.tracks
      where enabled
        and status = 'played'
        and video_id <> all (failed_video_ids)
        and not exists (
          select 1 from public.tracks where status in ('playing', 'queued')
        )
      order by video_id, created_at desc, id
    ) as candidate
    order by (candidate.video_id = previous_video_id), random()
    limit 1
  )
  where id = 1
  returning bgm_track;
$$;

revoke execute on function public.select_recommended_bgm(boolean, text, text[])
  from public, anon, authenticated;
grant execute on function public.select_recommended_bgm(boolean, text, text[])
  to service_role;

-- 4. RLS(Row Level Security) 설정
-- 브라우저는 anon 키로 읽기(SELECT) 및 Realtime 구독만 허용합니다.
-- 모든 쓰기(INSERT/UPDATE/DELETE)는 Next.js 서버 API Route(SUPABASE_SERVICE_ROLE_KEY)를 통해서만 수행됩니다.
alter table public.tracks enable row level security;
alter table public.votes enable row level security;
alter table public.player_settings enable row level security;

drop policy if exists "Allow public read tracks" on public.tracks;
create policy "Allow public read tracks"
  on public.tracks for select using (true);

drop policy if exists "Allow public insert tracks" on public.tracks;
drop policy if exists "Allow public update tracks" on public.tracks;
drop policy if exists "Allow public delete tracks" on public.tracks;

drop policy if exists "Allow public read votes" on public.votes;
create policy "Allow public read votes"
  on public.votes for select using (true);

drop policy if exists "Allow public insert votes" on public.votes;
drop policy if exists "Allow public delete votes" on public.votes;

drop policy if exists "Allow public read player_settings" on public.player_settings;
create policy "Allow public read player_settings"
  on public.player_settings for select using (true);

drop policy if exists "Allow public insert player_settings" on public.player_settings;
drop policy if exists "Allow public update player_settings" on public.player_settings;

-- 5. Supabase Realtime 활성화 (Host와 Client 간 즉시 동기화)
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'tracks'
  ) then
    alter publication supabase_realtime add table public.tracks;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'votes'
  ) then
    alter publication supabase_realtime add table public.votes;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'player_settings'
  ) then
    alter publication supabase_realtime add table public.player_settings;
  end if;
end $$;
