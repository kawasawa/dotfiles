---
description: 本環境固有のルール
applyTo: "**"
---

# 環境固有ルール

- 破壊を伴う検証は `$TMPDIR` のコピーで実施
- ブランチ操作は `git switch`、ファイルの復元/アンステージは `git restore` を使用。`checkout`/`reset` は代替不可の場合に限る
- `git push -u` は `|/&&/;/cd/git -C` と組み合わせるとサンドボックス制限により `.git/config` への upstream 書き込みに失敗する (push 自体は成功する)
