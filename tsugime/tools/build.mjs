// Assembles app.html (the artifact body) from src/. Usage: node tools/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = new URL('..', import.meta.url).pathname;
const rd = (p) => readFileSync(join(ROOT, p), 'utf8');
const html = `<title>継目 Tsugime</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Zen+Kaku+Gothic+New:wght@400;700&display=swap">
<style>
${rd('src/style.css')}
</style>
${rd('src/body.html')}
<script>
${rd('src/engine.js')}
${rd('src/streams.js')}
${rd('src/trio.js')}
${rd('src/cutout.js')}
${rd('src/paint.js')}
${rd('src/macro.js')}
${rd('src/gl.js')}
${rd('src/ui.js')}
</script>
`;
writeFileSync(join(ROOT, 'app.html'), html);
console.log(`app.html ${(html.length / 1024).toFixed(0)} KB`);
