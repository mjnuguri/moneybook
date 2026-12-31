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
