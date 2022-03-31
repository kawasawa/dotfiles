// notify.js (Notification / Stop フック) のテスト (Node.js 18 以降)
//
// 安全性:
//   - osascript / afplay は PATH の先頭に置いたスタブへ差し替えるため、実際の通知や通知音は出ない
//     (スタブは受け取った引数をログへ記録するだけ)
//
// 使い方:
//   node --test configs/dot_claude/__tests__/notify.test.js                                     # リポジトリ内の executable_notify.js を検証
//   NOTIFY_SCRIPT=~/.claude/notify.js node --test configs/dot_claude/__tests__/notify.test.js   # デプロイ済みのフックを検証

"use strict";

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT =
  process.env.NOTIFY_SCRIPT ??
  path.join(__dirname, "..", "executable_notify.js");

// スタブはシェバンで起動するため macOS 以外では動かせない (スクリプト自体も macOS 専用)
const macOnly = { skip: process.platform !== "darwin" };

let tmp;
let bin;
let log;

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "notify-test-"));
  bin = path.join(tmp, "bin");
  log = path.join(tmp, "calls.log");
  fs.mkdirSync(bin);
  // 呼び出しを [コマンド名, ...引数] の JSON で1行ずつ記録し、STUB_EXIT の終了コードで終わるスタブ
  const stub = `#!${process.execPath}
const name = require("path").basename(process.argv[1]);
require("fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify([name, ...process.argv.slice(2)]) + "\\n");
process.exit(Number(process.env.STUB_EXIT ?? 0));
`;
  for (const name of ["osascript", "afplay"])
    fs.writeFileSync(path.join(bin, name), stub, { mode: 0o755 });
});

beforeEach(() => {
  fs.rmSync(log, { force: true });
});

after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/**
 * 標準入力をそのまま渡してフックを起動し、終了コードとスタブの呼び出し記録を返す
 */
function run(stdin, { env = {}, args = [SCRIPT] } = {}) {
  const { status } = spawnSync(process.execPath, args, {
    input: stdin,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      ...env,
    },
  });
  const calls = fs.existsSync(log)
    ? fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse)
    : [];
  return { status, calls };
}

const notification = (fields) =>
  JSON.stringify({
    hook_event_name: "Notification",
    cwd: "/Users/someone/repos/my-project",
    ...fields,
  });

const display = (message, subtitle = "my-project") => [
  "osascript",
  "-e",
  `display notification "${message}" with title "Claude Code" subtitle "${subtitle}"`,
];
const play = (sound) => ["afplay", `/System/Library/Sounds/${sound}.aiff`];

// ------------------------------------------------------------------------------
// 通知タイプ別の通知音
// ------------------------------------------------------------------------------

const SOUNDS = {
  permission_prompt: "Ping",
  quota_auto_resume_stale: "Ping",
  idle_prompt: "Pop",
  quota_auto_resume_fired: "Frog",
  agent_completed: "Purr",
  quota_auto_resume_disabled: null,
  some_future_type: null,
};

for (const [type, sound] of Object.entries(SOUNDS)) {
  test(`${type} は ${sound ?? "無音"} で通知する`, macOnly, () => {
    const { status, calls } = run(
      notification({ notification_type: type, message: "hello" }),
    );
    assert.equal(status, 0);
    assert.deepEqual(
      calls,
      sound ? [display("hello"), play(sound)] : [display("hello")],
    );
  });
}

// ------------------------------------------------------------------------------
// 通知内容
// ------------------------------------------------------------------------------

test("Stop フックは stop として Glass で通知する", macOnly, () => {
  const { status, calls } = run(
    JSON.stringify({
      hook_event_name: "Stop",
      cwd: "/Users/someone/repos/my-project",
      stop_hook_active: false,
      last_assistant_message: "done",
    }),
  );
  assert.equal(status, 0);
  assert.deepEqual(calls, [display("stop"), play("Glass")]);
});

test("message が無ければ通知タイプを本文にする", macOnly, () => {
  const { calls } = run(notification({ notification_type: "idle_prompt" }));
  assert.deepEqual(calls, [display("idle_prompt"), play("Pop")]);
});

test(
  "notification_type が無ければ unknown として無音で通知する",
  macOnly,
  () => {
    const { calls } = run(notification({}));
    assert.deepEqual(calls, [display("unknown")]);
  },
);

test("cwd が無ければサブタイトルを空にする", macOnly, () => {
  const { calls } = run(
    JSON.stringify({ notification_type: "idle_prompt", message: "hello" }),
  );
  assert.deepEqual(calls, [display("hello", ""), play("Pop")]);
});

test('\\ と " をエスケープして AppleScript へ埋め込む', macOnly, () => {
  const { calls } = run(
    notification({
      notification_type: "idle_prompt",
      message: String.raw`say "hi" C:\dir`,
      cwd: String.raw`/tmp/a"b\c`,
    }),
  );
  assert.deepEqual(calls, [
    display(String.raw`say \"hi\" C:\\dir`, String.raw`a\"b\\c`),
    play("Pop"),
  ]);
});

// ------------------------------------------------------------------------------
// 失敗時・対象外
// ------------------------------------------------------------------------------

for (const [name, stdin] of Object.entries({
  空の入力: "",
  パース不能な入力: "{not json",
  "null の入力": "null",
  型違いの入力: JSON.stringify({ notification_type: "idle_prompt", cwd: 1 }),
})) {
  test(`${name}では通知せず終了コード 0 で終わる`, macOnly, () => {
    assert.deepEqual(run(stdin), { status: 0, calls: [] });
  });
}

test(
  "通知コマンドが失敗しても通知音を鳴らし終了コード 0 で終わる",
  macOnly,
  () => {
    const { status, calls } = run(
      notification({ notification_type: "idle_prompt", message: "hello" }),
      { env: { STUB_EXIT: "2" } },
    );
    assert.equal(status, 0);
    assert.deepEqual(calls, [display("hello"), play("Pop")]);
  },
);

test("通知コマンドが見つからなくても終了コード 0 で終わる", macOnly, () => {
  const { status, calls } = run(
    notification({ notification_type: "idle_prompt", message: "hello" }),
    { env: { PATH: path.join(tmp, "empty") } },
  );
  assert.deepEqual({ status, calls }, { status: 0, calls: [] });
});

test("macOS 以外では何もせず終了コード 0 で終わる", () => {
  // process.platform を差し替えてから読み込む
  const { status, calls } = run(
    notification({ notification_type: "idle_prompt", message: "hello" }),
    {
      args: [
        "-e",
        `Object.defineProperty(process, "platform", { value: "linux" }); require(${JSON.stringify(SCRIPT)});`,
      ],
    },
  );
  assert.deepEqual({ status, calls }, { status: 0, calls: [] });
});
