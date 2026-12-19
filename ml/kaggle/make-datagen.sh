#!/usr/bin/env bash
# Packs the rules engine + data generator (TypeScript sources, no data) into a small zip
# to upload as the Kaggle dataset "brainrot-chess-datagen". brainrot-datagen.ipynb runs it on
# Kaggle's CPUs, so training data can be made while the laptop is off.
#   bash ml/kaggle/make-datagen.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
out=ml/kaggle/upload
pkg="$out/datagen"
rm -rf "$pkg" && mkdir -p "$pkg/engine" "$pkg/ml"
cp -R packages/engine/src "$pkg/engine/"
rm -f "$pkg"/engine/src/*.test.ts
cp packages/engine/package.json "$pkg/engine/"
cp -R ml/src "$pkg/ml/"
rm -f "$pkg"/ml/src/_*.ts
ort=$(node -p "require('./ml/package.json').dependencies['onnxruntime-web']")
tsx=$(node -p "require('./package.json').devDependencies.tsx")
cat > "$pkg/package.json" <<JSON
{
  "name": "brainrot-datagen",
  "private": true,
  "type": "module",
  "dependencies": { "@brainrot/engine": "file:./engine", "onnxruntime-web": "$ort", "tsx": "$tsx" }
}
JSON
name=brainrot-chess-datagen
rm -f "$out/$name.zip"
(cd "$pkg" && zip -qr "../$name.zip" .)
rm -rf "$pkg"
ls -lh "$out/$name.zip"
echo "Upload: Kaggle dataset $name -> New Version (or New Dataset the first time)"
