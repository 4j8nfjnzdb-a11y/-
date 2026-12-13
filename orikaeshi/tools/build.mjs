// Assembles index.html (the published page) from src/. Usage: node tools/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = new URL('..', import.meta.url).pathname;
const rd = (p) => readFileSync(join(ROOT, p), 'utf8');
const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>折返 Orikaeshi</title>
<meta name="claude:search" content="二つの非線形遅延ループ（自分の出力で遅延時間も曲げる帰還系）が鳴らす音を、スペクトル上の最適輸送でモーフィングして出す楽器。フェーダーで遅延・折り・偏り・帯域・時間の歪み、運びの位置・結合・再入・操舵を動かす。白地の図に A と B のスペクトルと、その間を結ぶ分位点の糸、二つの位相図が動く。フィードバック・シンセ、カオス発振、スペクトル・モーフ。">
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Shippori+Mincho+B1:wght@800&family=Zen+Kaku+Gothic+New:wght@400;700&family=IBM+Plex+Mono:wght@400&display=swap">
<style>
${rd('src/style.css')}
</style>
</head>
<body>
${rd('src/body.html')}
<script>
${rd('src/dsp.js')}
${rd('src/ui.js')}
</script>
</body>
</html>
`;
writeFileSync(join(ROOT, 'index.html'), html);
console.log(`index.html ${(html.length / 1024).toFixed(0)} KB`);
