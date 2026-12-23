#!/usr/bin/env bash
# Cosmos OS 公開／推上 GitHub 前自動隱私健檢腳本
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FAIL=0

echo "🔎 正在執行 Cosmos OS 公開前隱私健檢（${DIR}）..."

# 1. Verify sensitive local files are listed in .gitignore
for must_ignore in ".env" "cosmos.config.json" "brand-profile.md" "brands/*.md" "dashboard/data/office_state.json" "dashboard/data/finance_state.json" "dashboard/data/alleyverse_cache.json" "dashboard/data/sop_uploads/" "dashboard/data/custom_sops.json" "dashboard/data/crew.json" "dashboard/data/publish_queue.json"; do
  if ! grep -Fq "$must_ignore" "$DIR/.gitignore"; then
    echo "❌ .gitignore 缺少敏感檔案規則：$must_ignore"
    FAIL=1
  fi
done
echo "✅ .gitignore 敏感檔保護規則檢查完成"

# 2. Scan every file that would be published for API keys, home paths and your own private terms
#    Put names, accounts or client names in scripts/private-terms.txt (one per line, ignored by git).
TERMS="${COSMOS_PRIVATE_TERMS:-$DIR/scripts/private-terms.txt}"
LIST="$DIR/scripts/public-files.txt"
cd "$DIR"
TARGETS=()
if [[ -f "$LIST" ]]; then
  while IFS= read -r f; do [[ -n "$f" ]] && TARGETS+=("$f"); done < "$LIST"
else
  TARGETS=(.)
fi
scan() {
  grep -rnIi "$@" "${TARGETS[@]}" --exclude-dir=.git --exclude-dir=data --exclude-dir=__pycache__ \
    --exclude=.env --exclude=cosmos.config.json --exclude=brand-profile.md --exclude=private-terms.txt 2>/dev/null || true
}
LEAKS="$(scan -E "(AIza[0-9A-Za-z_-]{20,}|sk-ant-[0-9A-Za-z_-]{15,}|sk-[0-9A-Za-z]{24,}|avk_[0-9a-f]{32,}|gh[pousr]_[0-9A-Za-z]{30,}|/Users/[a-z0-9_]+/|/home/[a-z0-9_]+/)")"
if [[ -s "$TERMS" ]]; then
  LEAKS+="$(scan -F -f <(grep -v '^[[:space:]]*$' "$TERMS"))"
fi

if [[ -n "$LEAKS" ]]; then
  echo "❌ 發現疑似個人資料或金鑰殘留於可公開檔案："
  echo "$LEAKS" | cut -c1-240
  FAIL=1
else
  echo "✅ 可公開檔案沒有金鑰、個人路徑或自訂的私人字詞"
fi

# 3. Check chmod 600 on local .env if present
if [[ -f "$DIR/.env" ]]; then
  PERM="$(stat -f "%Lp" "$DIR/.env" 2>/dev/null || stat -c "%a" "$DIR/.env" 2>/dev/null || echo "")"
  if [[ "$PERM" != "600" ]]; then
    echo "⚠️  本機 .env 權限為 $PERM（建議執行 chmod 600 .env）"
  else
    echo "✅ 本機 .env 權限為 600"
  fi
fi

if [[ "$FAIL" -ne 0 ]]; then
  echo "🚫 健檢未通過，請先修正上方項目再推送至 GitHub。"
  exit 1
fi

echo "🎉 公開前隱私健檢全數通過！可以安心分享給朋友或推上 GitHub。"
