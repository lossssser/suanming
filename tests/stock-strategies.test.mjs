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
      run: async () => /\bRETURNING\b/i.test(sql)
        ? { results: sqlite.prepare(sql).all(...params) }
        : sqlite.prepare(sql).run(...params),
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
    assert.deepEqual(await (await get(db)).json(), { strategies: [], nextCursor: null, documentVersion: 1, strategySectionsVersion: 1 });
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

const postLog = (db, id, body) => worker.fetch(new Request(endpoint + "/" + id + "/logs", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
}), { DB: db });

test("existing strategy data survives lazy migration; details and append-only logs are scoped by strategy", async () => {
  const db = createDb();
  try {
    // Reproduce the old production schema before the new lazy migration runs.
    db.sqlite.exec(`CREATE TABLE stock_strategies (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
    ); CREATE TABLE stock_strategy_images (
      strategy_id TEXT NOT NULL REFERENCES stock_strategies(id) ON DELETE CASCADE,
      period TEXT NOT NULL, mime_type TEXT NOT NULL, image_base64 TEXT NOT NULL,
      PRIMARY KEY (strategy_id, period)
    );`);
    const id = crypto.randomUUID();
    db.sqlite.prepare("INSERT INTO stock_strategies VALUES (?, ?, ?, ?)").run(id, "已有策略", "原有完整规则\n第二行", "2026-12-31T00:00:00Z");
    db.sqlite.prepare("INSERT INTO stock_strategy_images VALUES (?, ?, ?, ?)").run(id, "3m", "image/png", png);

    const detailResponse = await get(db, "/" + id);
    assert.equal(detailResponse.status, 200);
    const { strategy } = await detailResponse.json();
    assert.equal(strategy.name, "已有策略");
    assert.equal(strategy.content, "原有完整规则\n第二行");
    assert.deepEqual(strategy.periods, ["3m"]);
    assert.equal(strategy.log_count, 0);
    const picture = await get(db, "/" + id + "/images/3m");
    assert.equal(Buffer.from(await picture.arrayBuffer()).toString("base64"), png);
    assert.deepEqual(await (await get(db, "/" + id + "/logs")).json(), {
      logs: [], nextCursor: null, nextAfter: null,
    });

    const other = (await (await post(db, valid)).json()).strategy.id;
    const missing = crypto.randomUUID();
    assert.equal((await get(db, "/" + missing)).status, 404);
    assert.equal((await get(db, "/" + missing + "/logs")).status, 404);
    assert.equal((await postLog(db, missing, { kind: "note", content: "测试" })).status, 404);
    for (const value of [
      { kind: "wrong", content: "测试" },
      { kind: "note", content: " " },
      { kind: "note", content: "字".repeat(10001) },
      null,
    ]) assert.equal((await postLog(db, id, value)).status, 400);
    assert.equal((await worker.fetch(new Request(endpoint + "/" + id, { method: "POST" }), { DB: db })).status, 405);

    const optimization = await postLog(db, id, { kind: "optimization", content: "调整买入条件\n增加确认" });
    assert.equal(optimization.status, 201);
    const { log: a } = await optimization.json();
    assert.equal(a.kind, "optimization");
    assert.ok(a.created_at);
    const { log: b } = await (await postLog(db, id, { kind: "note", content: "<script>按原文记录</script>" })).json();
    const otherLog = await postLog(db, other, { kind: "note", content: "另一张策略卡片" });
    assert.equal(otherLog.status, 201);
    assert.deepEqual((await (await get(db, "/" + id + "/logs")).json()).logs, [b, a]);
    assert.equal((await (await get(db, "/" + other + "/logs")).json()).logs.length, 1);
    const refreshed = (await (await get(db, "/" + id)).json()).strategy;
    assert.equal(refreshed.log_count, 2);
    assert.deepEqual(refreshed.periods, strategy.periods);
    assert.equal(refreshed.content, strategy.content);
    const listed = (await (await get(db)).json()).strategies.find((item) => item.id === id);
    assert.equal(listed.log_count, 2);
  } finally { db.sqlite.close(); }
});

test("logs page newest first and forward sync does not miss older unseen entries", async () => {
  const db = createDb();
  try {
    const id = (await (await post(db, valid)).json()).strategy.id;
    const saved = [];
    for (let i = 0; i < 43; i++) {
      const response = await postLog(db, id, { kind: "note", content: String(i) });
      assert.equal(response.status, 201);
      saved.push((await response.json()).log);
    }
    const newest = await (await get(db, "/" + id + "/logs")).json();
    assert.deepEqual(newest.logs, [...saved].reverse().slice(0, 20));
    const older = await (await get(db, "/" + id + "/logs?before=" + newest.nextCursor)).json();
    assert.deepEqual(older.logs, [...saved].reverse().slice(20, 40));
    const oldest = await (await get(db, "/" + id + "/logs?before=" + older.nextCursor)).json();
    assert.deepEqual(oldest.logs, [...saved].reverse().slice(40));
    assert.equal(oldest.nextCursor, null);

    const forward = await (await get(db, "/" + id + "/logs?after=" + saved[0].id)).json();
    assert.deepEqual(forward.logs, saved.slice(1, 21));
    const forward2 = await (await get(db, "/" + id + "/logs?after=" + forward.nextAfter)).json();
    assert.deepEqual(forward2.logs, saved.slice(21, 41));
    const forward3 = await (await get(db, "/" + id + "/logs?after=" + forward2.nextAfter)).json();
    assert.deepEqual(forward3.logs, saved.slice(41));
    assert.equal(forward3.nextAfter, null);
    assert.equal((await get(db, "/" + id + "/logs?before=2&after=1")).status, 400);
  } finally { db.sqlite.close(); }
});

test("rich strategy and log documents retain text/image order and keep binary data out of API lists", async () => {
  const db = createDb();
  try {
    const blocks = [
      { type: "text", text: "第一步：筛选股票\n" },
      { type: "image", base64: png },
      { type: "text", text: "第二步：验证条件\n" },
      { type: "image", base64: png },
      { type: "text", text: "最后：记录结果" },
    ];
    const response = await post(db, { ...valid, blocks });
    assert.equal(response.status, 201);
    const { strategy } = await response.json();
    assert.deepEqual(strategy.blocks.map((b) => b.type), blocks.map((b) => b.type));
    assert.equal(strategy.blocks[2].text, blocks[2].text);
    assert.notEqual(strategy.blocks[1].id, strategy.blocks[3].id);
    assert.equal(strategy.content, "第一步：筛选股票\n\n第二步：验证条件\n\n最后：记录结果");
    const detail = await (await get(db, "/" + strategy.id)).json();
    assert.equal(detail.documentVersion, 1);
    assert.deepEqual(detail.strategy, strategy);
    assert.deepEqual((await (await get(db)).json()).strategies, [strategy]);
    assert.equal(JSON.stringify(detail).includes(png), false);
    const imagePath = "/" + strategy.id + "/inline-images/" + strategy.blocks[1].id;
    const image = await get(db, imagePath);
    assert.equal(image.headers.get("Content-Type"), "image/png");
    assert.equal(image.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(Buffer.from(await image.arrayBuffer()).toString("base64"), png);

    const logResponse = await postLog(db, strategy.id, { kind: "note", blocks });
    assert.equal(logResponse.status, 201);
    const { log } = await logResponse.json();
    assert.deepEqual(log.blocks.map((b) => b.type), blocks.map((b) => b.type));
    assert.equal(log.blocks[4].text, blocks[4].text);
    const logs = await (await get(db, "/" + strategy.id + "/logs")).json();
    assert.deepEqual(logs.logs, [log]);
    assert.equal(JSON.stringify(logs).includes(png), false);
    assert.equal((await get(db, "/" + strategy.id + "/inline-images/" + log.blocks[1].id)).status, 200);
    const other = (await (await post(db, valid)).json()).strategy.id;
    assert.equal((await get(db, "/" + other + "/inline-images/" + log.blocks[1].id)).status, 404);
    const imageOnly = await postLog(db, strategy.id, { kind: "note", blocks: [{ type: "image", base64: png }] });
    assert.equal(imageOnly.status, 201);
    assert.equal((await imageOnly.json()).log.blocks[0].type, "image");
  } finally { db.sqlite.close(); }
});

test("reject malformed or oversized rich documents without changing existing records", async () => {
  const db = createDb();
  try {
    const id = (await (await post(db, valid)).json()).strategy.id;
    const invalid = [
      [],
      [{ type: "text", text: " " }],
      [{ type: "html", html: "<script>alert(1)</script>" }],
      [{ type: "image", src: "https://example.com/image.png" }],
      [{ type: "image", base64: "aGVsbG8=" }],
      [{ type: "image", base64: "A".repeat(1024004) }],
      Array.from({ length: 9 }, () => ({ type: "image", base64: png })),
      [{ type: "text", text: "字".repeat(20001) }],
    ];
    for (const blocks of invalid) {
      assert.equal((await post(db, { ...valid, blocks })).status, 400);
      assert.equal((await postLog(db, id, { kind: "note", blocks })).status, 400);
    }
    assert.equal((await postLog(db, id, { kind: "note", blocks: [{ type: "text", text: "字".repeat(10001) }] })).status, 400);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM stock_strategy_inline_images").get().n, 0);
    assert.equal((await (await get(db, "/" + id)).json()).strategy.content, valid.content);
    assert.equal((await (await get(db, "/" + id + "/logs")).json()).logs.length, 0);
    const plain = await postLog(db, id, { kind: "note", blocks: [{ type: "text", text: "<script>原样展示</script>" }] });
    assert.equal(plain.status, 201);
    assert.equal((await plain.json()).log.content, "<script>原样展示</script>");
  } finally { db.sqlite.close(); }
});

test("rich document image and log writes are atomic on failure", async () => {
  const db = createDb();
  try {
    const id = (await (await post(db, valid)).json()).strategy.id;
    db.sqlite.exec(`CREATE TRIGGER reject_picture_log BEFORE INSERT ON stock_strategy_logs
      BEGIN SELECT RAISE(ABORT, 'test transaction failure'); END;`);
    const response = await postLog(db, id, {
      kind: "note", blocks: [{ type: "text", text: "before" }, { type: "image", base64: png }],
    });
    assert.equal(response.status, 500);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM stock_strategy_inline_images").get().n, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM stock_strategy_logs").get().n, 0);
  } finally { db.sqlite.close(); }
});

test("strategy modules persist independently with ordered text and inline images", async () => {
  const db = createDb();
  try {
    const sections = {
      selection: { blocks: [{ type: "text", text: "选股条件第一行" }, { type: "image", base64: png }, { type: "text", text: "选股条件第二行" }] },
      buy: { blocks: [{ type: "text", text: "买入信号" }] },
      sell: { blocks: [{ type: "image", base64: png }, { type: "text", text: "卖出机制" }] },
    };
    const res = await post(db, { ...valid, sections });
    assert.equal(res.status, 201);
    const { strategy } = await res.json();
    assert.equal(strategy.content, valid.content);
    assert.deepEqual(Object.keys(strategy.sections), ["selection", "buy", "sell"]);
    assert.deepEqual(strategy.sections.selection.blocks.map(b => b.type), ["text", "image", "text"]);
    assert.equal(strategy.sections.selection.blocks[2].text, "选股条件第二行");
    assert.equal(strategy.sections.buy.content, "买入信号");
    assert.equal(strategy.sections.sell.content, "卖出机制");
    assert.notEqual(strategy.sections.selection.blocks[1].id, strategy.sections.sell.blocks[0].id);
    const detail = await (await get(db, "/" + strategy.id)).json();
    assert.equal(detail.strategySectionsVersion, 1);
    assert.deepEqual(detail.strategy, strategy);
    const picture = await get(db, "/" + strategy.id + "/inline-images/" + strategy.sections.sell.blocks[0].id);
    assert.equal(picture.status, 200);
    assert.equal(Buffer.from(await picture.arrayBuffer()).toString("base64"), png);
    const listing = await (await get(db)).json();
    assert.equal(listing.strategySectionsVersion, 1);
    assert.equal(listing.strategies[0].sections, undefined);
    assert.equal(JSON.stringify(listing).includes(png), false);
    const old = (await (await post(db, valid)).json()).strategy;
    assert.equal((await get(db, "/" + old.id + "/inline-images/" + strategy.sections.sell.blocks[0].id)).status, 404);
    assert.deepEqual((await (await get(db, "/" + old.id)).json()).strategy, old);
    assert.equal((await (await postLog(db, strategy.id, { kind: "note", content: "日志独立保存" })).json()).log.content, "日志独立保存");
    assert.deepEqual((await (await get(db, "/" + strategy.id)).json()).strategy.sections, strategy.sections);
  } finally { db.sqlite.close(); }
});

test("invalid sections and combined limits reject atomically while optional modules can be omitted", async () => {
  const db = createDb();
  try {
    const image = { type: "image", base64: png };
    const invalid = [
      { ...valid, sections: null },
      { ...valid, sections: [] },
      { ...valid, sections: { unknown: { content: "无效模块" } } },
      { ...valid, sections: { selection: "无效值" } },
      { ...valid, sections: { sell: { blocks: [{ type: "html", text: "<b>无效</b>" }] } } },
      { ...valid, sections: { buy: { blocks: [] } } },
      { ...valid, content: "字".repeat(15000), sections: { buy: { content: "字".repeat(5001) } } },
      { ...valid, blocks: Array.from({ length: 5 }, () => image), sections: { sell: { blocks: Array.from({ length: 4 }, () => image) } } },
    ];
    for (const body of invalid) assert.equal((await post(db, body)).status, 400);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM stock_strategies").get().n, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM stock_strategy_sections").get().n, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM stock_strategy_inline_images").get().n, 0);
    const partial = await post(db, { ...valid, sections: { buy: { content: "只有买入信号" } } });
    assert.equal(partial.status, 201);
    const { strategy } = await partial.json();
    assert.deepEqual(strategy.sections, { buy: { content: "只有买入信号" } });
    assert.deepEqual((await (await get(db, "/" + strategy.id)).json()).strategy, strategy);
  } finally { db.sqlite.close(); }
});
