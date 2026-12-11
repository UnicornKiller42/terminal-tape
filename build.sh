#!/usr/bin/env bash
# Typecheck the sources and write a single browser script at the repo root.
set -euo pipefail
cd "$(dirname "$0")"
npx --yes -p typescript@5.7.2 tsc -p tsconfig.json --pretty false
npx --yes -p esbuild@0.24.2 esbuild src/app.ts --bundle --format=iife --target=es2020 --outfile=app.js
