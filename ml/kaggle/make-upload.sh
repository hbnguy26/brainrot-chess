#!/usr/bin/env bash
# Packs training data + training code (+ optionally the previous model) into one zip
# to upload as a Kaggle Dataset.
#   bash ml/kaggle/make-upload.sh data/bootstrap                       # v1
#   INIT=runs/v1/best.pt bash ml/kaggle/make-upload.sh data/bootstrap data/sp-1   # v2: start from v1
set -euo pipefail
cd "$(dirname "$0")/.."
dirs=("${@:-data/bootstrap}")
out=kaggle/upload
rm -rf "$out" && mkdir -p "$out/pkg/data"
cp train/data.py train/model.py train/train.py train/export.py "$out/pkg/"
for d in "${dirs[@]}"; do
  [ -f "$d/meta.json" ] || { echo "no meta.json in $d: is the data finished?" >&2; exit 1; }
  cp -R "$d" "$out/pkg/data/"
done
if [ -n "${INIT:-}" ]; then
  mkdir -p "$out/pkg/init" && cp "$INIT" "$out/pkg/init/init.pt"
  echo "starting weights: $INIT"
fi
name=brainrot-chess-training
(cd "$out/pkg" && zip -qr "../$name.zip" .)
rm -rf "$out/pkg"
ls -lh "$out/$name.zip"
echo "Upload: Kaggle dataset brainrot-chess-training -> New Version (or New Dataset the first time)"
