#!/usr/bin/env node

// *****************************************************************************
// Claude Code 用ステータスライン
//
// 入力仕様: https://code.claude.com/docs/en/statusline
// 参考文献: https://github.com/ilia-pluzhnikov/claude-code-statusline
//
// 実行間隔: ステータスラインが更新される際 (詳細は上記の入力仕様を参照)
// 標準入力: JSON (現在のセッション状態が記載されている)
// 標準出力: 文字列 → そのままステータスラインに表示される
// *****************************************************************************

"use strict";

const path = require("path");
const { execFileSync } = require("child_process");

// -----------------------------------------------------------------------------
// 色
// -----------------------------------------------------------------------------

// 数字は ANSI のコード。red('文字') のように文字列を包んで使う。
//   1: 太字  2: 薄字  30-37: 標準色  90-97: 明るい色  '38;5;208': 256 色 (208 の部分が色番号)
const color = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
const dim = color(2);
const red = color(31);
const green = color(32);
const yellow = color(33);
const cyan = color(36);

/**
 * 使用率 (%) に応じた色の関数を返す。ctx / 5h / 7d で共通
 */
const byUsage = (pct) => (pct >= 80 ? red : pct >= 50 ? yellow : green);

/**
 * 高いほど良いので byUsage とは逆
 */
const byCache = (pct) => (pct >= 75 ? green : pct >= 50 ? yellow : red);

// ------------------------------------------------------------------------------
// 書式
// ------------------------------------------------------------------------------

// 日時は PC のタイムゾーンで表示する
const pad = (n) => String(n).padStart(2, "0");
const formatTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`; // HH:mm
const formatDateTime = (d) =>
  `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${formatTime(d)}`; // MM/dd HH:mm

/**
 * 950 → 950、62800 → 63k、1200000 → 1.2M
 */
const formatTokens = (n) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}k`
      : `${n}`;

// -----------------------------------------------------------------------------
// 各項目
// -----------------------------------------------------------------------------

/**
 * どの関数も表示する文字列を返す。null を返した項目は区切り線ごと省かれる。
 * JSON の値は状況によって欠けたり null になったりするので、?. や == null で確認してから使う。
 * 最後の引数 label は省略でき、指定すると値の前に薄字で付く。
 */
const withLabel = (label, text) => (label ? `${dim(label)} ${text}` : text);

/**
 * 例: Opus 5.6 (1M):high
 */
function modelSegment({ model, effort }, label) {
  const name = (model?.display_name ?? "Claude").replace(" context)", ")"); // "(1M context)" → "(1M)"
  const level = effort?.level ? dim(`:${effort.level}`) : ""; // effort は非対応モデルでは渡されない
  return withLabel(label, `${cyan(name)}${level}`);
}

/**
 * git を実行して出力を返す。失敗時 (git 管理外、git 未導入、タイムアウト) は空文字。
 * 表示の更新ごとに走るため、時間のかかるコマンドやリモートに接続するコマンドは避ける
 */
function git(cwd, ...args) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 2000, // ミリ秒
      windowsHide: true, // Windows でコンソール窓を出さない
      stdio: ["ignore", "pipe", "ignore"], // git のエラーメッセージは捨てる
    }).trim();
  } catch {
    return "";
  }
}

/**
 * 例: my-app (main)。git 管理外ならディレクトリ名だけ
 */
function directorySegment(cwd, label) {
  const name = path.basename(cwd) || cwd; // ルートでは basename が空になるので、パスをそのまま出す
  const branch = git(cwd, "branch", "--show-current");
  if (branch) return withLabel(label, `${name} ${cyan(`(${branch})`)}`);
  // ブランチ名が空なら detached HEAD とみなし、コミット ID を出す
  const commit = git(cwd, "rev-parse", "--short", "HEAD");
  return withLabel(label, commit ? `${name} ${red(`(@${commit})`)}` : name);
}

/**
 * 例: ctx 31% 63k (使用率と、使用中の入力トークン数)
 * used_percentage は自動コンパクトが走る量に対する割合 (Claude Code 2.1.336 以降)
 */
function contextSegment({ context_window: ctx }, label) {
  if (ctx?.used_percentage == null) return null;
  const pct = Math.round(ctx.used_percentage);
  return withLabel(
    label,
    `${byUsage(pct)(`${pct}%`)} ${dim(formatTokens(ctx.total_input_tokens ?? 0))}`,
  );
}

/**
 * 例: cache 91% (14:30)
 * ヒット率はセッション全体の値、括弧内はキャッシュが切れる時刻 (切れていれば cold)
 * prompt_cache が渡されるのは Claude Code 2.1.251 以降
 */
function cacheSegment({ prompt_cache: cache }, label) {
  if (cache?.hit_ratio == null || !cache.caching_observed) return null;
  const pct = Math.round(cache.hit_ratio * 100); // hit_ratio は 0〜1
  const expires = new Date((cache.expires_at ?? 0) * 1000); // epoch 秒 → ミリ秒
  const state =
    expires > Date.now() ? dim(`(${formatTime(expires)})`) : red("(cold)");
  return withLabel(label, `${byCache(pct)(`${pct}%`)} ${state}`);
}

/**
 * 例: 5h 35% (09:05)。括弧内はリセットされる日時で、書式は formatReset に渡した関数で決まる
 * 値が渡されるのは、サブスク利用時などでセッション最初の応答を受け取ったあと
 */
function limitSegment(limit, formatReset, label) {
  if (limit?.used_percentage == null) return null;
  const pct = Math.round(limit.used_percentage);
  const reset =
    limit.resets_at == null
      ? ""
      : dim(` (${formatReset(new Date(limit.resets_at * 1000))})`);
  return withLabel(label, `${byUsage(pct)(`${pct}%`)}${reset}`);
}

// -----------------------------------------------------------------------------
// 配置
// -----------------------------------------------------------------------------

/**
 * 色コードを除き、全角文字を 2 桁として数えた表示幅。絵文字は考慮していない
 */
function displayWidth(s) {
  const plain = s.replace(/\x1b\[[\d;]+m/g, "");
  const wide = plain.match(
    /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60\uffe0-\uffe6]/g,
  );
  return plain.length + (wide?.length ?? 0);
}

/**
 * 項目を ' │ ' でつなぎ、端末幅に収まらない項目は次の行へ送る
 */
function layout(segments) {
  // COLUMNS は Claude Code が渡す端末幅 (なければ 120)。4 桁は Claude Code が左右に付ける余白
  const maxWidth = (Number(process.env.COLUMNS) || 120) - 4;
  const lines = [];
  for (const segment of segments) {
    const joined = lines.length
      ? `${lines.at(-1)}${dim(" │ ")}${segment}`
      : segment;
    if (lines.length && displayWidth(joined) <= maxWidth)
      lines[lines.length - 1] = joined;
    else lines.push(segment);
  }
  return lines.join("\n");
}

// -----------------------------------------------------------------------------
// 実行
// -----------------------------------------------------------------------------

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  // 渡された JSON を見たいときは、次の行を一時的に有効にする
  // require('fs').writeFileSync(path.join(require('os').tmpdir(), 'statusline-input.json'), input);

  // 例外は握りつぶさない。何も表示されないときは claude --debug で stderr を確認する
  const data = JSON.parse(input);
  const cwd = data.workspace?.current_dir ?? data.cwd ?? process.cwd();

  // 上から順に左から並ぶ。不要な行は消してよい
  console.log(
    layout(
      [
        // Nerd Font でラベリング
        modelSegment(data, "󰚩 "),
        directorySegment(cwd, "󰝰 "),
        contextSegment(data, " "),
        cacheSegment(data, " "),
        limitSegment(data.rate_limits?.five_hour, formatTime, "5h"),
        limitSegment(data.rate_limits?.seven_day, formatDateTime, "7d"),

        // 追加の例: セッション名を薄字で出す
        // data.session_name && dim(data.session_name),
      ].filter(Boolean),
    ),
  );
});
