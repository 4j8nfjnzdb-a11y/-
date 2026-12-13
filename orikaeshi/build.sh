#!/bin/sh
# Builds index.html (the published page) from src/.
cd "$(dirname "$0")"
node tools/build.mjs
