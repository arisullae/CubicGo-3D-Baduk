# 원격 온라인 대국 확장 가이드라인

이 문서는 현재 **로컬/동일 브라우저 멀티탭** 환경에서 동작하는 `CubicGo 3D`를 **서로 다른 기기·사용자 간 원격 온라인 대국**으로 확장하려는 개발자를 위한 중립적 설계 안내서입니다. 특정 클라우드나 상용 서비스에 종속되지 않도록 인터페이스 계약과 핵심 검증 원칙 위주로 정리했습니다.

---

## 1. 현재 구조 vs 목표 구조

| 구분 | 현재 구조 (`RoomSync.ts`) | 원격 확장 목표 구조 |
| --- | --- | --- |
| 전송 방식 | `BroadcastChannel` + `localStorage` | WebSocket / 실시간 DB / WebRTC |
| 동기화 범위 | 동일 브라우저 내 여러 탭/창 | 서로 다른 기기·네트워크의 브라우저 |
| 상태 검증 | 각 클라이언트(신뢰 기반) | **서버 권한(Authoritative Server)** 권장 |
| 영속성 | 브라우저 `localStorage` 스냅샷 | 서버 DB (방 상태, 기보, 재접속 복구) |
| 인증/계정 | 없음 | 익명 게스트 세션 또는 선택적 로그인 |

---

## 2. 백엔드 선택지 비교

| 방식 | 장점 | 주의점 | 적합한 경우 |
| --- | --- | --- | --- |
| **WebSocket 서버** (Node.js / Socket.IO / ws) | 서버 측 `RuleEngine` 재사용이 쉽고 지연이 낮음 | 서버 호스팅·스케일링·상태 관리 필요 | 정식 대국, 부정행위 방지, 초시계 정확도 |
| **실시간 BaaS** (Firestore, Supabase Realtime 등) | 인프라 운영 부담이 적고 익명 인증·DB 결합이 쉬움 | 규칙 검증용 Cloud Function/보안 규칙 별도 설계 필요 | 빠른 MVP, 소규모 커뮤니티 대국 |
| **P2P (WebRTC)** | 중계 서버 대역폭 비용이 낮음 | 시그널링·TURN 서버 필요, 치팅 방지 어려움 | 친선 1:1 대국 프로토타입 |

---

## 3. 교체할 전송 계층 계약 (`RoomSync`)

`src/engine/GameController.ts`는 현재 `RoomSync`가 제공하는 이벤트 계약에 맞춰 동작합니다. 원격 전송 계층을 붙일 때도 아래 이벤트 형식을 유지하면 UI와 3D 렌더러를 거의 수정하지 않아도 됩니다.

```ts
type RoomEvent =
  | { type: 'request_sync'; from: string }
  | { type: 'sync_state'; state: RoomSnapshot; from: string }
  | { type: 'config'; playerNames: { 1: string; 2: string }; from: string }
  | { type: 'move'; player: 1 | 2; coord: { x: number; y: number; z: number }; name: string; from: string }
  | { type: 'pass'; player: 1 | 2; name: string; from: string }
  | { type: 'resign'; player: 1 | 2; name: string; from: string }
  | { type: 'undo'; from: string }
  | { type: 'reset'; size: number; mode: 'free' | 'gravity'; turnClockSeconds: number; from: string };
```

### 권장 리팩터링
`RoomSync`를 인터페이스(`IRoomTransport`)로 추상화해 `LocalBroadcastTransport`(기존)와 `RemoteWebSocketTransport`(신규)를 설정값이나 환경 변수로 선택하도록 분리하면, 오프라인/단독 모드와 온라인 모드를 동시에 유지할 수 있습니다.

---

## 4. 서버 권한(Authoritative) 검증 흐름

공개 멀티플레이에서는 클라이언트가 보낸 착수를 그대로 신뢰하지 말고 서버에서 검증하는 구성을 권장합니다.

1. 클라이언트가 `move` 요청과 함께 **`expectedMoveCount`(현재 수순 번호)** 또는 **직전 Zobrist 해시**를 전송합니다.
2. 서버는 `BoardState`와 `RuleEngine` 모듈(Node.js에서 그대로 import 가능)을 사용해 다음을 검증합니다.
   - 요청자가 해당 좌석(`player`)의 권한을 갖고 있으며 현재 차례인지
   - 좌표가 범위 안이고 합법 수(자살 금지, Positional Superko)인지
   - 남은 제한 시간(`clocks`)이 만료되지 않았는지
3. 검증 통과 시에만 서버가 상태를 확정하고, 증가된 수순 번호·포획 좌표·남은 시간을 모든 참가자와 관전자에게 브로드캐스트합니다.
4. 무르기(`undo`)는 실시간 경쟁 대국에서는 양측 동의 절차(`undo_request` → `undo_accept`)를 거치도록 확장하는 것이 안전합니다.

---

## 5. 가입·승인 없는 자율 참여 시 체크리스트

별도 회원가입이나 운영자 승인 없이 링크/코드만으로 바로 참여하게 만들 때 최소한 아래 항목을 점검하세요.

- **익명 세션 발급:** 브라우저 접속 시 임시 `clientId`와 랜덤 토큰을 발급해 재접속 시 동일 좌석을 복구
- **방 코드 난수화:** 추측하기 어려운 충분한 길이의 방 코드 사용 및 빈 방 자동 만료(TTL)
- **요청 제한(Rate Limit):** 착수·방 생성·메시지 폭주 방지
- **초시계 동기화:** 클라이언트 `setInterval`은 표시용으로만 사용하고, 실제 시간 초과 판정은 서버 타임스탬프 기준으로 계산
- **입력 검증 및 UGC 최소화:** 자유 채팅·과도한 닉네임 길이를 제한하고, 공개 로비 운영 시 금칙어 필터/신고 수단 고려
- **대형 보드(19×19×19) 페이로드 최적화:** 전체 `cells` 배열 대신 **착수 수순 리스트(`moves`)**만 전송·저장하고, 클라이언트/서버가 초기 상태에서 재구성하면 트래픽을 크게 줄일 수 있음

---

## 6. 단계별 확장 로드맵

1. **MVP (실시간 중계):** 방 생성/참가, 익명 좌석 배정, 관전, 서버 측 `RuleEngine` 검증
2. **안정화:** 재접속 스냅샷 복원, 양측 동의 무르기, 서버 기준 초시계, 기보 영속 저장
3. **고도화(선택):** 공개 로비/빠른 매칭, 계정·레이팅, AI 복기 연동, 모바일 앱 패키징(PWA/TWA/Capacitor)

---

## 참고: 기존 엔진 재사용
`src/engine/BoardState.ts`, `src/engine/RuleEngine.ts`, `src/engine/types.ts`는 DOM 및 Three.js 의존성이 없는 순수 TypeScript 모듈이므로 Node.js 서버나 워커 환경에서 그대로 가져와 사용할 수 있습니다.
