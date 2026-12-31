# Money📖

아이폰과 Mac에 앱처럼 설치해서 쓰는 가계부예요(설치형 웹앱, PWA). 같은 계정으로 로그인하면 두 기기의 기록이 자동으로 맞춰져요. 오프라인에서 적은 기록은 인터넷이 연결되면 올라가요.

- 비용: 무료 (Supabase 무료 등급 + GitHub Pages)
- 재설치 필요 없음, App Store 심사 없음

## 1. 동기화 서버 만들기 (Supabase, 한 번만)

1. https://supabase.com 에서 가입하고 **New project**를 만들어요. Region은 **Northeast Asia (Seoul)** 를 고르세요.
2. 왼쪽 메뉴 **SQL Editor**에서 `supabase/schema.sql` 내용을 전부 붙여넣고 **Run**을 눌러요.
3. **Project Settings → API**에서 아래 두 값을 복사해 `config.js`에 넣어요.
   - Project URL → `supabaseUrl`
   - `anon` `public` 키 → `supabaseAnonKey` (공개되어도 되는 키예요. 데이터는 본인만 읽고 쓰도록 DB 규칙으로 막혀 있어요)
   - `service_role` 키는 절대 넣지 마세요.
4. (선택) **Authentication → Sign In / Providers → Email**에서 *Confirm email*을 끄면 가입하자마자 로그인돼요. 켜두면 가입 후 메일의 링크를 한 번 눌러야 해요.
5. 배포한 뒤 **Authentication → URL Configuration**의 *Site URL*을 앱 주소로 바꿔요.

## 2. 인터넷에 올리기 (GitHub Pages)

이 폴더를 GitHub 저장소에 올리고 **Settings → Pages → Branch: main / root**를 켜면 `https://<아이디>.github.io/<저장소>/` 주소가 생겨요.

앱 파일을 고쳐서 다시 올릴 때는 `sw.js`의 `VERSION`을 올려야 기기에 새 버전이 바로 반영돼요.

## 3. 기기에 설치하기

**아이폰 (iPhone 17 / 17 Pro Max)**
1. Safari로 앱 주소를 열어요.
2. 아래 **공유** 버튼 → **홈 화면에 추가** → **추가**.
3. 홈 화면의 "Money📖" 아이콘으로 열고 로그인해요.

**Mac**
1. Safari로 앱 주소를 열어요.
2. 메뉴 막대 **파일 → Dock에 추가** (macOS Sonoma 이상).
3. Dock의 아이콘으로 열고 같은 계정으로 로그인해요.

Chrome을 쓴다면 주소창 오른쪽의 설치 아이콘을 눌러도 돼요.

## 결제 자동 기록 (아이폰 단축어)

카드 앱 알림(iOS 27 이상)·카드 문자·Apple Pay를 단축어 자동화가 `supabase/functions/pay`로 보내면 가계부에 적혀요. 연결 방법은 앱의 **설정 → 결제 자동 기록**에 있어요.

- 배달·택시 앱을 열 때 알림: 단축어가 `{key, app}`을 보내면 이번 주에 몇 번 결제했는지와 오늘 쓸 수 있는 돈을 알려요(`opens.js`, `pay_opens`)
- 기록 알림: 웹 푸시(`push.ts`, `pay_push_subs`). 비밀값 `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
- 티머니: 지갑 앱 알림의 제목·부제목·본문을 받아 탈 때마다 적고 잔액을 맞춰요 (`pay_transit`). 켜져 있으면 카드로 한 충전은 지출에서 빼요
- 표: `supabase/pay.sql` (`pay_keys`는 키의 해시만, `pay_inbox`는 최근 받은 글 30일)
- 읽는 규칙: `parse.js`, 시험: `node supabase/functions/pay/parse.test.mjs` (못 읽는 카드 글이 있으면 여기에 한 줄 더하고 규칙을 고쳐요)
- 가맹점 → 카테고리 규칙은 앱의 `importer.js`를 복사해서 써요. 고치면 `cp importer.js supabase/functions/pay/`
- 배포: `npx supabase@2 functions deploy pay --project-ref <프로젝트> --use-api --no-verify-jwt`

## 로컬에서 실행

```bash
python3 -m http.server 5173
```

`config.js`가 비어 있으면 로그인 없이 그 기기에만 저장하는 모드로 동작해요.

## 파일 구성

| 파일 | 내용 |
|---|---|
| `index.html`, `style.css`, `app.js` | 앱 화면과 기능 |
| `config.js` | Supabase 주소와 공개 키 |
| `sw.js`, `manifest.webmanifest`, `icons/` | 설치·오프라인 실행 |
| `vendor/supabase.js` | Supabase 클라이언트 (supabase-js 2.118.0) |
| `supabase/schema.sql` | DB 테이블과 보안 규칙 |
