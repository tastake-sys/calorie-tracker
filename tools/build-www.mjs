// アプリ版用に、Web版の動くファイルだけを www/ にコピーする（data/ や tools/ は入れない）
import { rmSync, mkdirSync, cpSync } from 'node:fs';
const OUT = 'www';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
for (const p of ['index.html', 'manifest.webmanifest', 'css', 'js', 'icons']) {
  cpSync(p, `${OUT}/${p}`, { recursive: true });
}
console.log('www/ を作りました');
