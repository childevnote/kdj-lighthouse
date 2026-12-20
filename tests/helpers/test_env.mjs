// 테스트 공통 하네스: node:sqlite 기반 D1 에뮬레이터 + 단언 헬퍼
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export const HOST = "https://kdj-lighthouse.pages.dev";

export function createTestDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../../schema.sql", import.meta.url), "utf8"));
  return sqlite;
}

export function wrapDb(db) {
  return {
    prepare(sql) {
      let binds = [];
      const stmt = {
        bind(...args) { binds = args; return stmt; },
        async all() { return { results: db.prepare(sql).all(...binds) }; },
        async first() { return db.prepare(sql).get(...binds) ?? null; },
        async run() {
          const r = db.prepare(sql).run(...binds);
          return {
            meta: {
              changes: Number(r.changes),
              last_row_id: Number(r.lastInsertRowid),
            },
          };
        },
      };
      return stmt;
    },
  };
}

export function createEnv(sqlite, overrides = {}) {
  return {
    DB: wrapDb(sqlite),
    AUTH_SECRET: "test-secret",
    SETUP_CODE: "setup1234",
    API_TOKEN: "test-token",
    ASSETS: { fetch: async () => new Response("APP", { status: 200 }) },
    ...overrides,
  };
}

export function createChecker() {
  let fail = 0;
  const check = (name, cond, extra = "") => {
    console.log(cond ? "PASS" : "FAIL", name, extra);
    if (!cond) fail++;
  };
  const finish = () => {
    console.log(fail ? `\n${fail} FAIL` : "\nALL PASS");
    process.exit(fail ? 1 : 0);
  };
  return { check, finish };
}
