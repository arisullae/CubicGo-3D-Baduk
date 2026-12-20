# CubicGo 3D

브라우저에서 바로 실행하고 확장할 수 있는 **3차원 입방 격자 바둑(3D Go)** 웹 애플리케이션입니다.  
최소 `3×3×3`부터 최대 `19×19×19`(6,859 교차점)까지 지원하며, 별도 백엔드 서버 없이 정적 환경에서 동작합니다.

> **공개 상태 안내 (As-Is / No Active Maintenance)**  
> 이 저장소는 현 상태 그대로(AS-IS) 공개되며, 별도의 공식 유지보수·추가 개발·직접 상용화 운영 계획은 없습니다.  
> **CC0 1.0 Universal** 라이선스 하에 출처 표기 의무 없이 누구나 자유롭게 실행·학습·수정·포크·재배포·응용할 수 있습니다. (프로젝트 아이디어·사양을 바탕으로 AI 보조 도구를 활용해 코드와 폴더 구조가 작성되었습니다.)

---

## 주요 기능

- **가변 입방 격자 (`3` ~ `19`)**
  - `3×3×3`부터 `19×19×19`(6,859 교차점)까지 선택 가능
  - GPU `InstancedMesh` 풀링, 평탄화 `Int8Array` 보드, 이웃 캐시, 무할당(Zero-GC) BFS 활로 계산, 64비트 Zobrist Positional Superko, Delta Undo
- **게임 모드**
  - **자유 착수 (Free 3D Go):** Z축 레이어 슬라이서로 특정 층만 선명하게 확인·착수 (`11` 이상 대형 판은 가독성을 위해 Z1 슬라이스로 자동 진입)
  - **중력 바둑 (Gravity Go):** 선택한 `(X, Y)` 열의 가장 낮은 빈 Z층으로 돌이 낙하
- **대국 참여 모드**
  - **로컬 2인** 대국 (대국자 이름·제한 시간 설정)
  - **내장 전술 AI (`CubicBot`)** 대전 (입문 / 중급 / 고수)
  - **동일 브라우저 멀티탭 대국 방** (`BroadcastChannel` + `localStorage` 기반 실시간 동기화 및 관전)
  - *참고:* 서로 다른 기기/사용자 간 원격 온라인 대국은 기본 포함되지 않으며, 확장 방법은 [`docs/ONLINE_EXPANSION_GUIDE.md`](./docs/ONLINE_EXPANSION_GUIDE.md)를 참고하세요.
- **검증된 AI 예시 기보 (총 4국)**
  - `9×9×9` 제1국 · 중앙 6면 난타전 (자유 착수 · 42수 · 포획 3 vs 3)
  - `9×9×9` 제2국 · 중력 탑 쟁탈전 (중력 바둑 · 48수 · 포획 8 vs 4)
  - `9×9×9` 제3국 · 8분면 대각 포석전 (자유 착수 · 40수 · 세력 균형)
  - `19×19×19` · 대천원 6면 대국 (자유 착수 · 160수 · 포획 28 vs 24 · 4.5집 승)
  - 자동 재생, 수순 슬라이더, 속도 조절(`0.5x` / `1x` / `2x`), JSON 기보 저장 지원
- **영상 촬영 및 스크린샷**
  - `MediaRecorder` 기반 웹 녹화 (중계 점수판 오버레이, 마이크 음성, 보드 자동 회전 옵션, 일시정지/재개, WebM/MP4 미리보기 및 다운로드)
  - 현재 화면 PNG 스크린샷 저장
- **단일 HTML 실행본**
  - [`public/3d-go-standalone.html`](./public/3d-go-standalone.html) 파일을 내려받아 브라우저에서 바로 열 수 있습니다. (단일 파일 버전은 경량 배포용 기본 구성을 제공합니다.)

---

## 실행 방법

### 1. 개발 서버 실행 (Vite + React + TypeScript)

```bash
npm install
npm run dev
```

프로덕션 빌드:

```bash
npm run build
```

### 2. 기본 조작

- **드래그:** 3D 시점 회전 / **스크롤:** 확대·축소 / **우클릭 드래그:** 화면 이동
- **교차점 클릭:** 착수 (`자유 착수`에서는 Z층 슬라이서 활용 권장)
- **`H` 키:** 하단 컨트롤 독 숨기기 / 보이기

---

## 프로젝트 구조

```text
src/
├── engine/
│   ├── types.ts            # 공통 타입, 좌표 표기(A~T, I 제외), AI/대국 인터페이스
│   ├── BoardState.ts       # Int8Array 입방 격자, 이웃 캐시, Zobrist 해시, Delta Undo
│   ├── RuleEngine.ts       # 무할당 BFS 연결/활로/포획/자살 금지/Superko/계가
│   ├── Renderer3D.ts       # Three.js InstancedMesh 렌더링, Z층 슬라이서, 호버 미리보기
│   ├── TacticalGoAI.ts     # 내장 전술 AI 플러그인 (AIAgent 구현)
│   ├── RoomSync.ts         # 동일 브라우저 멀티탭 동기화 (BroadcastChannel)
│   ├── MatchRecorder.ts    # 오프스크린 HUD 합성 + MediaRecorder 녹화 + PNG 캡처
│   ├── AudioSynth.ts       # Web Audio 절차적 착수/포획 효과음
│   └── GameController.ts   # 보드·규칙·AI·동기화·기보 재생·녹화 통합 제어
├── data/
│   └── sampleGames.ts      # 규칙 검증 완료된 9×9×9(3국) · 19×19×19(1국) AI 기보
├── components/
│   ├── MatchModal.tsx      # 로컬 2인 / AI / 멀티탭 방 / 예시 기보 모달
│   ├── ClipModal.tsx       # 녹화 영상 미리보기 및 다운로드 모달
│   ├── RulesModal.tsx      # 규칙 및 모듈 안내 모달
│   └── SourceModal.tsx     # 단일 HTML 내보내기 모달
└── App.tsx                 # 메인 HUD, 컨트롤 독, 기보 재생 바
docs/
└── ONLINE_EXPANSION_GUIDE.md  # 원격 온라인 대국 확장을 위한 중립 가이드라인
public/
└── 3d-go-standalone.html      # 단일 HTML 파일 실행본
```

---

## 확장 포인트

- **다른 격자 위상 추가:** `LatticeTopology` 인터페이스를 구현해 `BoardState`에 주입 (예: 다이아몬드 4이웃, BCC 14이웃)
- **외부 AI(MCTS/GNN 등) 연동:** `AIAgent` 인터페이스를 구현해 `GameController.registerAI(agent, player)`로 연결
- **원격 온라인 멀티플레이어 확장:** [`docs/ONLINE_EXPANSION_GUIDE.md`](./docs/ONLINE_EXPANSION_GUIDE.md) 참고

---

## 라이선스

이 프로젝트는 [`LICENSE`](./LICENSE) 파일에 따라 **CC0 1.0 Universal (Public Domain Dedication)**으로 제공됩니다. 어떠한 보증도 포함되지 않으며(AS-IS), 이용자는 자유롭게 활용·수정·재배포·상용화할 수 있습니다.
