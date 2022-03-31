#!/usr/bin/env node

// *****************************************************************************
// Claude Code 用デスクトップ通知 (Notification / Stop フック)
//
// 入力仕様: https://code.claude.com/docs/en/hooks
//
// 実行間隔: 通知の発生時 (Notification) / 応答の完了時 (Stop)
// 標準入力: JSON (hook_event_name / notification_type / message / cwd を参照する)
// 終了コード: 常に 0
//
// macOS 専用 (osascript / afplay を使う)。他の OS では何もせず終了する
//
// フック自体の失敗で Claude の動作を阻害しないよう、想定外の入力 (空・パース不能・型違い) では通知せず、
// 通知や再生の失敗も無視する (Stop フックの終了コード 2 は Claude の停止を妨げる)
// *****************************************************************************

"use strict";

const path = require("path");
const { execFileSync } = require("child_process");

// -----------------------------------------------------------------------------
// 通知音
// -----------------------------------------------------------------------------

// 通知音 (/System/Library/Sounds/<名前>.aiff) と、それを鳴らす通知タイプ
const SOUNDS = {
  // 操作待ち
  Ping: [
    "permission_prompt", // ツールの使用許可を求めたとき
    "worker_permission_prompt", // teammate/worker がツール許可/NWアクセス許可を求めたとき
    "agent_needs_input", // サブエージェント/teammate が入力待ちになったとき
    "elicitation_dialog", // MCPサーバが入力要求ダイアログを開いたとき
    "elicitation_url_dialog", // MCPサーバが入力要求ダイアログを開いたとき (ブラウザでリンクを開かせる形式)
    "quota_auto_resume_stale", // 使用上限リセット後、自動再開時刻を過ぎていたとき (スリープ中に跨いだ場合など)
  ],
  // 待機
  Pop: [
    "idle_prompt", // 入力が無いまま一定時間経過 (see: messageIdleNotifThresholdMs)
    "push_notification", // ユーザ不在時の汎用通知
  ],
  // 開始
  Frog: [
    "quota_auto_resume_fired", // 使用上限リセット後、自動再開されたとき
    "computer_use_enter", // "computer use" でPC操作を開始したとき
  ],
  // 経過
  Purr: [
    "auth_success", // ログイン成功時
    "elicitation_response", // MCPサーバが入力要求の応答を確認したとき
    "elicitation_complete", // MCPサーバが elicitation_url の完了を確認したとき (elicitation_response の後)
    "computer_use_exit", // "computer use" でPC操作を終了したとき
    "agent_completed", // サブエージェントの作業終了時
  ],
  // 完了
  Glass: [
    "stop", // (自前実装) Stop フック発火時
  ],
  // 上記以外は無音で通知する
  // - quota_auto_resume_disabled: 自動再開が無効化/停止したとき (手動off/リセットが24時間より先/継続がモデル到達前にブロック/上限の繰り返しヒット)
  // - auth_storage_failure: ログインは完了したが、資格情報を保存できなかったとき (auth_success の代わりに発火)
  // - plugin_notification: mod が $.ui.notify で通知を出したとき
  // - そのほか: 通知タイプはバージョンアップで変わり得るため未知のものは無音通知
};

// -----------------------------------------------------------------------------
// 通知
// -----------------------------------------------------------------------------

/**
 * コマンドを実行して終了を待つ。失敗 (コマンドが無い・終了コードが 0 以外) は無視する
 */
function run(file, args) {
  try {
    execFileSync(file, args, { stdio: "ignore" });
  } catch {
    // 無視
  }
}

/**
 * AppleScript の文字列リテラルへ埋め込めるよう \ と " をエスケープする
 */
const escape = (text) => text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

/**
 * 通知センターへ通知を出し、sound があれば通知音を鳴らす
 */
function notify(title, message, subtitle, sound) {
  run("osascript", [
    "-e",
    `display notification "${escape(message)}" with title "${escape(title)}" subtitle "${escape(subtitle)}"`,
  ]);
  if (sound) run("afplay", [`/System/Library/Sounds/${sound}.aiff`]);
}

// -----------------------------------------------------------------------------
// 実行
// -----------------------------------------------------------------------------

function main() {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    input += chunk;
  });
  process.stdin.on("end", () => {
    try {
      const data = JSON.parse(input);
      // Stop フックの入力には notification_type が無いため、イベント名から自前のタイプを割り当てる
      const type =
        data.hook_event_name === "Stop"
          ? "stop"
          : (data.notification_type ?? "unknown");
      const sound = Object.keys(SOUNDS).find((name) =>
        SOUNDS[name].includes(type),
      );
      const project = path.basename(data.cwd ?? "");
      notify("Claude Code", data.message || type, project, sound);
    } catch {
      // 無視
    }
  });
}

// macOS であれば起動
if (process.platform === "darwin") main();
