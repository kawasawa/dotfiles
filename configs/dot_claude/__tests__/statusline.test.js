// statusline.js のテスト (Node.js 18 以降)
//
// 使い方:
//   node --test configs/dot_claude/__tests__/statusline.test.js                                             # リポジトリ内の executable_statusline.js を検証
//   STATUSLINE_SCRIPT=~/.claude/statusline.js node --test configs/dot_claude/__tests__/statusline.test.js   # デプロイ済みのスクリプトを検証

"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const SCRIPT =
  process.env.STATUSLINE_SCRIPT ??
  path.join(__dirname, "..", "executable_statusline.js");
const epoch = (iso) => Date.parse(iso) / 1000;
const stripColor = (s) => s.replace(/\x1b\[\d+m/g, "").trimEnd();

// スクリプトの実行部で指定しているラベル (Nerd Font のアイコン + 空白) と、値との区切りの空白
const MODEL = "\u{F06A9}  ";
const DIR = "\u{F0770}  ";
const CTX = "\uF1C0  ";
const CACHE = "\uF49B  ";

let tmp;
let plainDir;
let repo;
let gitEnv;

function git(...args) {
  execFileSync("git", args, { cwd: repo, env: gitEnv, stdio: "ignore" });
}

function run(data, { columns = 200, tz = "Asia/Tokyo" } = {}) {
  const result = spawnSync(process.execPath, [SCRIPT], {
    input: typeof data === "string" ? data : JSON.stringify(data),
    encoding: "utf8",
    env: { ...process.env, COLUMNS: String(columns), TZ: tz },
  });
  return { ...result, text: stripColor(result.stdout) };
}

const fullInput = () => ({
  model: { display_name: "Opus 5.6 (1M context)" },
  effort: { level: "high" },
  workspace: { current_dir: repo },
  context_window: { used_percentage: 31.4, total_input_tokens: 62800 },
  prompt_cache: {
    caching_observed: true,
    hit_ratio: 0.91,
    expires_at: epoch("2099-01-01T14:30:00+09:00"),
  },
  rate_limits: {
    five_hour: {
      used_percentage: 35,
      resets_at: epoch("2026-12-27T09:05:00+09:00"),
    },
    seven_day: {
      used_percentage: 82,
      resets_at: epoch("2027-01-02T00:07:00+09:00"),
    },
  },
});

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statusline-test-"));
  plainDir = path.join(tmp, "plain");
  repo = path.join(tmp, "my-app");
  fs.mkdirSync(plainDir);
  fs.mkdirSync(repo);

  // 利用者の git 設定 (署名、フックなど) の影響を受けないようにする
  const emptyConfig = path.join(tmp, "gitconfig");
  fs.writeFileSync(emptyConfig, "");
  gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  git("init");
  git("checkout", "-b", "main");
  git("commit", "--allow-empty", "-m", "first");
});

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("全項目を表示する", () => {
  assert.equal(
    run(fullInput()).text,
    `${MODEL}Opus 5.6 (1M):high │ ${DIR}my-app (main) │ ${CTX}31% 63k │ ${CACHE}91% (14:30) │ 5h 35% (09:05) │ 7d 82% (01/02 00:07)`,
  );
});

test("時刻は PC のタイムゾーンに従う", () => {
  assert.ok(
    run(fullInput(), { tz: "UTC" }).text.endsWith(
      `${CACHE}91% (05:30) │ 5h 35% (00:05) │ 7d 82% (01/01 15:07)`,
    ),
  );
});

test("端末幅に収まらない項目は次の行へ送る", () => {
  assert.equal(
    run(fullInput(), { columns: 54 }).text,
    [
      `${MODEL}Opus 5.6 (1M):high │ ${DIR}my-app (main)`,
      `${CTX}31% 63k │ ${CACHE}91% (14:30) │ 5h 35% (09:05)`,
      "7d 82% (01/02 00:07)",
    ].join("\n"),
  );
});

test("全角文字は 2 桁として折り返す", () => {
  const data = { model: { display_name: "日本語" }, cwd: plainDir }; // (4 + 6) + 3 + (4 + 5) = 22 桁
  assert.equal(
    run(data, { columns: 26 }).text,
    `${MODEL}日本語 │ ${DIR}plain`,
  );
  assert.equal(
    run(data, { columns: 25 }).text,
    `${MODEL}日本語\n${DIR}plain`,
  );
});

test("使用率に応じて色が変わる", () => {
  const colorAt = (pct) =>
    run({
      cwd: plainDir,
      context_window: { used_percentage: pct },
    }).stdout.match(/\x1b\[(\d+)m\d+%/)[1];
  assert.deepEqual([49, 50, 79, 80].map(colorAt), ["32", "33", "33", "31"]);
});

test("最初の応答前 (値が null や未設定) でも表示する", () => {
  const data = {
    model: { display_name: "Opus" },
    cwd: plainDir,
    context_window: { used_percentage: null },
  };
  assert.equal(run(data).text, `${MODEL}Opus │ ${DIR}plain`);
});

test("存在しないディレクトリでも落ちない", () => {
  assert.equal(
    run({ cwd: path.join(tmp, "missing") }).text,
    `${MODEL}Claude │ ${DIR}missing`,
  );
});

test("キャッシュが切れていれば cold と表示する", () => {
  const cache = (expires_at) =>
    run({
      cwd: plainDir,
      prompt_cache: { caching_observed: true, hit_ratio: 0.8, expires_at },
    }).text;
  const cold = `${MODEL}Claude │ ${DIR}plain │ ${CACHE}80% (cold)`;
  assert.equal(cache(epoch("2020-01-01T00:00:00Z")), cold);
  assert.equal(cache(null), cold);
});

test("リセット日時がなければ使用率だけ表示する", () => {
  assert.equal(
    run({ cwd: plainDir, rate_limits: { five_hour: { used_percentage: 100 } } })
      .text,
    `${MODEL}Claude │ ${DIR}plain │ 5h 100%`,
  );
});

test("コミットのないリポジトリでもブランチ名を表示する", () => {
  const unborn = path.join(tmp, "unborn");
  fs.mkdirSync(unborn);
  execFileSync("git", ["init"], { cwd: unborn, env: gitEnv, stdio: "ignore" });
  execFileSync("git", ["checkout", "-b", "trunk"], {
    cwd: unborn,
    env: gitEnv,
    stdio: "ignore",
  });
  assert.equal(
    run({ cwd: unborn }).text,
    `${MODEL}Claude │ ${DIR}unborn (trunk)`,
  );
});

test("detached HEAD ではコミット ID を表示する", () => {
  git("checkout", "--detach");
  try {
    assert.match(
      run({ cwd: repo }).text,
      new RegExp(`^${MODEL}Claude │ ${DIR}my-app \\(@[0-9a-f]{7,}\\)$`),
    );
  } finally {
    git("checkout", "main");
  }
});

test("不正な入力では何も表示せず stderr にエラーを出す", () => {
  const result = run("");
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /JSON/);
});

// settings.json の command と同じ形の文字列を、Claude Code が使うシェルで実行する
const COMMAND = `node -e "require(require('process').env.STATUSLINE_DIR+'/${path.basename(SCRIPT)}')"`;

function findBash() {
  if (process.platform !== "win32") return "bash";
  // PATH 上の bash は WSL の場合があるため、Git for Windows 同梱のものを使う
  const execPath = execFileSync("git", ["--exec-path"], {
    encoding: "utf8",
  }).trim();
  return path.join(execPath, "..", "..", "..", "bin", "bash.exe");
}

const powershellArgs = ["-NoProfile", "-NonInteractive", "-Command", COMMAND];
for (const [name, file, args] of [
  ["bash", findBash(), ["-c", COMMAND]],
  ["Windows PowerShell", "powershell", powershellArgs],
  ["PowerShell 7", "pwsh", powershellArgs],
]) {
  test(`設定のコマンドが ${name} で動く`, (t) => {
    const result = spawnSync(file, args, {
      input: JSON.stringify({
        model: { display_name: "日本語" },
        cwd: plainDir,
      }),
      encoding: "utf8",
      env: { ...process.env, STATUSLINE_DIR: path.dirname(SCRIPT) },
    });
    if (result.error?.code === "ENOENT") return t.skip(`${name} なし`);
    assert.equal(
      stripColor(result.stdout),
      `${MODEL}日本語 │ ${DIR}plain`,
      result.stderr,
    );
  });
}
