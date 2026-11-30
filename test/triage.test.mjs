import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { createApp } from "../server.mjs";

let server, base;
before(async () => {
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

async function post(body) {
  const response = await fetch(`${base}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { code: response.status, data: await response.json() };
}

for (const body of ["", "{", "null", "[]", "{}", '{"text":null}', '{"text":42}', '{"text":false}', '{"text":[]}', '{"text":{}}', '{"text":""}', '{"text":"  \\n\\t"}']) {
  test(`invalid input: ${JSON.stringify(body)}`, async () => {
    assert.deepEqual(await post(body), { code: 400, data: { status: "invalid_input" } });
  });
}

for (const [text, topic] of [["Когда доставка?", "delivery"], ["Какая цена?", "pricing"], ["Здравствуйте", "other"]]) {
  test(`ready: ${topic}`, async () => {
    assert.deepEqual(await post(JSON.stringify({ text: `  ${text}  ` })), {
      code: 200,
      data: { status: "ready", topic, draft: "Спасибо за обращение. Уточним детали заявки." },
    });
  });
}

const fallback = { code: 200, data: { status: "manual_review", topic: null, draft: null } };
for (const marker of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`manual review: ${marker}`, async () => {
    const start = performance.now();
    assert.deepEqual(await post(JSON.stringify({ text: marker })), fallback);
    if (marker === "[timeout]") {
      // Allow scheduling/network overhead, but reject waiting for the full 1200 ms mock delay.
      assert.ok(performance.now() - start < 900, "timeout should return well before the mock completes");
    }
    assert.equal((await post(JSON.stringify({ text: "Здравствуйте" }))).data.status, "ready");
  });
}

test("GET / serves the page", async () => {
  const response = await fetch(base);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Входящие заявки/);
});
