-- Money📖 결제 자동 기록: 단축어가 보낸 결제 글을 받는 표. SQL Editor에서 한 번 실행하세요.

-- 개인 전용 키 (원래 키는 저장하지 않고 해시만). 앱에서도 직접 못 읽고 서버 함수만 써요.
create table if not exists public.pay_keys (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  key_hash   text not null unique,
  created_at timestamptz not null default now(),
  last_used  timestamptz
);
alter table public.pay_keys enable row level security;
revoke all on public.pay_keys from anon, authenticated;
grant select, insert, update, delete on public.pay_keys to service_role;

-- 최근 받은 결제 (30일 뒤 지워요)
create table if not exists public.pay_inbox (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users(id) on delete cascade,
  at       timestamptz not null default now(),
  source   text not null default 'text',     -- text(알림·문자) | wallet(Apple Pay)
  raw      text not null default '',         -- 받은 글 (인증번호 글은 저장하지 않아요)
  status   text not null default 'new',      -- new | saved | dup | cancelled | check | ignored
  why      text not null default '',
  amt      bigint not null default 0,
  merchant text not null default '',
  d        date,
  hm       text,
  method   text not null default '',
  tx_id    text
);
create index if not exists pay_inbox_user on public.pay_inbox (user_id, id desc);
alter table public.pay_inbox enable row level security;
drop policy if exists "own inbox read" on public.pay_inbox;
create policy "own inbox read" on public.pay_inbox for select to authenticated using (user_id = auth.uid());
drop policy if exists "own inbox update" on public.pay_inbox;
create policy "own inbox update" on public.pay_inbox for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own inbox delete" on public.pay_inbox;
create policy "own inbox delete" on public.pay_inbox for delete to authenticated using (user_id = auth.uid());
revoke all on public.pay_inbox from anon, authenticated;
grant select, delete on public.pay_inbox to authenticated;
grant update (status, tx_id, why) on public.pay_inbox to authenticated;
grant select, insert, update, delete on public.pay_inbox to service_role;

-- 서버 함수가 거래를 넣고 고칠 수 있게
grant select, insert, update on public.transactions to service_role;
grant select on public.settings to service_role;

-- 티머니(교통카드): 탈 때마다 기록하고 잔액을 따라가요
alter table public.pay_inbox add column if not exists transit boolean not null default false;
alter table public.pay_inbox add column if not exists balance bigint;
create table if not exists public.pay_transit (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  active     boolean not null default true,        -- 켜져 있으면 카드로 한 티머니 충전은 지출로 넣지 않아요
  balance    bigint check (balance >= 0),
  how        text not null default '',             -- real(알림의 잔액) | calc(요금을 빼서 계산) | manual(직접 입력)
  low        bigint not null default 3000 check (low >= 0),
  updated_at timestamptz not null default now()
);
alter table public.pay_transit enable row level security;
drop policy if exists "own transit" on public.pay_transit;
create policy "own transit" on public.pay_transit for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.pay_transit from anon, authenticated;
grant select, insert, update, delete on public.pay_transit to authenticated, service_role;

-- 기록 알림(웹 푸시)을 받을 기기
create table if not exists public.pay_push_subs (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  last_ok    timestamptz
);
alter table public.pay_push_subs enable row level security;
drop policy if exists "own pay push" on public.pay_push_subs;
create policy "own pay push" on public.pay_push_subs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.pay_push_subs from anon, authenticated;
grant select, insert, update, delete on public.pay_push_subs to authenticated, service_role;

-- 배달·택시 앱을 연 기록 (30초 안에 두 번 알리지 않는 용도, 하루 뒤 지움). 횟수는 transactions의 결제로 세요
create table if not exists public.pay_opens (
  id      bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  app     text not null check (char_length(app) between 1 and 20),
  at      timestamptz not null default now()
);
create index if not exists pay_opens_user_at on public.pay_opens (user_id, app, at desc);
alter table public.pay_opens enable row level security;
revoke all on public.pay_opens from anon, authenticated;
grant select, insert, delete on public.pay_opens to service_role;
