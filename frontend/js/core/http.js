// 서버 호출. 화면 코드는 fetch 를 직접 부르지 않고 main.js 가 만든 http 를 init({ http }) 로 받아 쓴다
// → 서버 주소·공통 처리(헤더 등)를 한 곳에서 바꾸고, 테스트에선 가짜 fetch 를 넣을 수 있다.
// http.fetch 는 fetch 와 같은 Response 를 돌려준다 (res.ok, res.json(), 실패 시 detail).
export function createHttp({ fetchImpl = globalThis.fetch.bind(globalThis), base = "" } = {}) {
  const call = (path, init) => fetchImpl(base + path, init);
  const send = (method) => (path, body) =>
    call(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  return {
    fetch: call,
    put: send("PUT"),
    post: send("POST"),
    del: (path) => call(path, { method: "DELETE" }),
    // JSON 을 받거나, 실패하면 서버가 준 detail 로 Error
    async json(path, init) {
      const res = await call(path, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `${res.status}`);
      return body;
    },
  };
}
