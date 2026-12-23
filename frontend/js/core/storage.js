// 브라우저 저장소 (localStorage) 감싸기. 읽기 실패·저장 실패(사생활 보호 모드 등)는 기본값으로 넘어간다.
// createStorage(backend) 로 만들면 테스트에서 가짜 저장소를 넣을 수 있다. 앱은 아래 store 하나를 같이 쓴다.
export function createStorage(backend) {
  return {
    load(key, fallback) {
      try { return JSON.parse(backend.getItem(key)) ?? fallback; } catch { return fallback; }
    },
    save(key, value) {
      try { backend.setItem(key, JSON.stringify(value)); } catch { /* 저장 못 해도 동작엔 지장 없음 */ }
    },
  };
}

export const store = createStorage(globalThis.localStorage);
