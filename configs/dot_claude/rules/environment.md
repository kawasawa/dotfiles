---
description: 本環境固有のルール
applyTo: "**"
---

# 環境固有ルール

- 破壊を伴う検証は `$TMPDIR` のコピーで実施
- ブランチ操作は `git switch`、ファイルの復元/アンステージは `git restore` を使用。`checkout`/`reset` は代替不可の場合に限る
- サンドボックスが `.git/config` への書き込みを拒否するため、git 操作 (upstream 設定を伴う `push`/`branch -m`/`remote add` 等) 自体は正常に処理されるが config の更新に失敗する
