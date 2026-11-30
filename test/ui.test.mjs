import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

// Run the actual inline UI script against a minimal DOM and stubbed fetch.
// This verifies state transitions, not browser rendering.
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
function setup() {
  const elements = Object.fromEntries(["form", "#message", "button", "#status", "#details", "#topic", "#draft"].map(key => [key, { textContent: "", value: "", hidden: true, disabled: false, readOnly: false, focus() {} }]));
  let handler, next, calls = 0;
  elements.form.querySelector = key => elements[key];
  elements.form.addEventListener = (_, callback) => { handler = callback; };
  runInNewContext(script, {
    document: { querySelector: key => elements[key] },
    AbortSignal,
    fetch: async () => { calls++; return next(); },
  });
  return {
    elements,
    get calls() { return calls; },
    async submit(text, fetchResult) {
      elements["#message"].value = text;
      next = fetchResult;
      await handler({ preventDefault() {} });
    },
  };
}
const ready = () => ({ ok: true, status: 200, json: async () => ({ status: "ready", topic: "delivery", draft: "Старый черновик" }) });
const fallback = () => ({ ok: true, status: 200, json: async () => ({ status: "manual_review", topic: null, draft: null }) });
function assertCleared(elements) {
  assert.equal(elements["#details"].hidden, true);
  assert.equal(elements["#draft"].textContent, "");
  assert.equal(elements["#topic"].textContent, "");
  assert.equal(elements.button.disabled, false);
  assert.equal(elements["#message"].readOnly, false);
}
for (const [name, fetchResult] of [
  ["manual_review", fallback],
  ["network failure", () => { throw new Error("offline"); }],
  ["bad response JSON", () => ({ ok: true, status: 200, json: async () => { throw new Error("bad JSON"); } })],
  ["invalid ready response", () => ({ ok: true, status: 200, json: async () => ({ status: "ready", topic: "refund", draft: " " }) })],
]) {
  test(`UI clears previous draft: ${name}`, async () => {
    const ui = setup();
    await ui.submit("Доставка", ready);
    assert.equal(ui.elements["#details"].hidden, false);
    assert.equal(ui.elements["#topic"].textContent, "Доставка");
    assert.equal(ui.elements["#draft"].textContent, "Старый черновик");
    await ui.submit("Следующая заявка", fetchResult);
    assertCleared(ui.elements);
    assert.match(ui.elements["#status"].textContent, /ручной разбор/);
    await ui.submit("Доставка", ready);
    assert.equal(ui.elements["#details"].hidden, false);
  });
}
test("UI rejects blank input and clears previous draft without calling API", async () => {
  const ui = setup();
  await ui.submit("Доставка", ready);
  await ui.submit("  \t\n", () => { throw new Error("unexpected fetch"); });
  assert.equal(ui.calls, 1);
  assertCleared(ui.elements);
  assert.match(ui.elements["#status"].textContent, /Введите текст/);
});
