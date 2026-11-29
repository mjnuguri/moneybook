-- 나의 돈 장부: Supabase SQL Editor에 통째로 붙여넣고 Run 하세요.

create table if not exists public.transactions (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  d           date not null,
  type        text not null check (type in ('in','out')),
  cat         text not null,
  amt         bigint not null check (amt >= 0),
  memo        text not null default '',
  method      text not null default '',
  fixed_id    text,
  sample      boolean not null default false,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists transactions_user_updated on public.transactions (user_id, updated_at);

create table if not exists public.settings (
  user_id     uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data        jsonb not null,
  updated_at  timestamptz not null default now()
);

-- 서버 시간으로 updated_at 기록 (기기마다 시계가 달라도 동기화가 꼬이지 않게)
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists trg_tx_touch on public.transactions;
create trigger trg_tx_touch before insert or update on public.transactions for each row execute function public.touch_updated_at();
drop trigger if exists trg_settings_touch on public.settings;
create trigger trg_settings_touch before insert or update on public.settings for each row execute function public.touch_updated_at();

-- 로그인한 사용자에게 테이블 사용 권한 (최신 Supabase 프로젝트는 자동으로 주지 않아요)
grant select, insert, update, delete on public.transactions to authenticated;
grant select, insert, update, delete on public.settings to authenticated;

-- 본인 데이터만 읽고 쓰기
alter table public.transactions enable row level security;
alter table public.settings enable row level security;
drop policy if exists "own transactions" on public.transactions;
create policy "own transactions" on public.transactions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own settings" on public.settings;
create policy "own settings" on public.settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 실시간 동기화 (폰에서 적으면 Mac에 바로 뜨게)
do $$ begin
  begin alter publication supabase_realtime add table public.transactions; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.settings; exception when duplicate_object then null; end;
end $$;
