-- Money📖 AI 비서: 하루 사용량 기록 테이블. SQL Editor에서 한 번 실행하세요.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null,
  count   int  not null default 0,
  primary key (user_id, day)
);
-- 앱에서는 직접 읽고 쓸 수 없고, 서버 함수(service role)만 기록해요.
alter table public.ai_usage enable row level security;
