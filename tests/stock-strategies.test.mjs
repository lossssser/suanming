import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker.js";

// Emulate the D1 binding against real SQLite so SQL and atomic inserts are exercised.
function createDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  function prepare(sql, params = []) {
    return {
      bind: (...values) => prepare(sql, values),
      all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
      first: async () => sqlite.prepare(sql).get(...params) || null,
      run: async () => sqlite.prepare(sql).run(...params),
    };
  }
  return {
    sqlite,
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
const endpoint = "https://api.shxgjqaq.com/stock-strategies";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZx8AAAAASUVORK5CYII=";
const valid = { name: "策略 A", content: "金叉\n持股3天", images: [{ period: "3m", base64: png }] };
const get = (db, path = "") => worker.fetch(new Request(endpoint + path), { DB: db });
const post = (db, body) => worker.fetch(new Request(endpoint, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
}), { DB: db });

test("empty cloud list, validate required screenshot, persist text and image for other clients", async () => {
  const db = createDb();
  try {
    assert.deepEqual(await (await get(db)).json(), { strategies: [], nextCursor: null });
    for (const bad of [
      { ...valid, images: [] },
      { ...valid, name: " " },
      { ...valid, content: "" },
      { ...valid, images: [{ period: "3m", base64: "aGVsbG8=" }] },
      { ...valid, images: [{ period: "2y", base64: png }] },
      { ...valid, images: [valid.images[0], valid.images[0]] },
      { ...valid, images: [{ period: "3m", base64: "A".repeat(1024004) }] },
    ]) assert.equal((await post(db, bad)).status, 400);

    const created = await post(db, valid);
    assert.equal(created.status, 201);
    const { strategy } = await created.json();
    assert.equal(strategy.content, valid.content);
    assert.deepEqual(strategy.periods, ["3m"]);
    const list = await (await get(db)).json();
    assert.deepEqual(list.strategies, [strategy]);
    assert.equal(JSON.stringify(list).includes(png), false);
    const picture = await get(db, "/" + strategy.id + "/images/3m");
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get("Content-Type"), "image/png");
    assert.equal(Buffer.from(await picture.arrayBuffer()).toString("base64"), png);
    assert.equal((await get(db, "/" + strategy.id + "/images/1y")).status, 404);
  } finally { db.sqlite.close(); }
});

test("all four periods, pagination, and invalid cursor", async () => {
  const db = createDb();
  try {
    const all = await post(db, {
      ...valid,
      images: ["3m", "6m", "1y", "3y"].map((period) => ({ period, base64: png })),
    });
    assert.equal(all.status, 201);
    const { strategy } = await all.json();
    assert.deepEqual(strategy.periods, ["3m", "6m", "1y", "3y"]);
    for (let i = 0; i < 12; i++) assert.equal((await post(db, { ...valid, name: "策略 " + i })).status, 201);
    const first = await (await get(db)).json();
    assert.equal(first.strategies.length, 12);
    assert.ok(first.nextCursor);
    const second = await (await get(db, "?before=" + first.nextCursor)).json();
    assert.deepEqual(second.strategies, [strategy]);
    assert.equal(second.nextCursor, null);
    assert.equal((await get(db, "?before=-1")).status, 400);
  } finally { db.sqlite.close(); }
});
