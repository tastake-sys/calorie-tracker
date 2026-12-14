# 食品成分表（八訂）から選んだ品を js/foods.js にする
#   入力: data/foods/src/mext_all.tsv（成分表の全品・100gあたり。Excelから取り出したもの）
#         data/foods/select.tsv（選んだ品：食品番号 カテゴリ 名前 単位 単位のg 読み）
#   数値は必ず成分表から取る（select.tsv の数値は使わない）
#   使い方: python -I tools/build-foods.py
import sys, json, re
from pathlib import Path

root = Path(__file__).resolve().parent.parent
CATS = {'主食', '肉・魚・卵', '大豆・乳', '野菜・果物', '料理', '麺', '外食・パン', 'お菓子', '飲み物', '調味料'}

mext = {}
for line in (root / 'data/foods/src/mext_all.tsv').read_text(encoding='utf-8').splitlines():
    code, name, *v = line.split('\t')
    mext[code] = (name, [float(x) if x else None for x in v])

# 成分表にない料理は、成分表の品を組み合わせて推定する（data/foods/mix.tsv）
#   列: 番号(9から始まる5桁) / 材料（食品番号:g を + でつなぐ）/ メモ
#   例: 90001	06099:25+01172:20	春菊天（春菊＋天ぷらの衣 揚げ）
#   select.tsv では、この番号を食品番号として使う。値は材料の合計を100gあたりに直したもの
mix_path = root / 'data/foods/mix.tsv'
if mix_path.exists():
    for line in mix_path.read_text(encoding='utf-8').splitlines():
        if not re.match(r'^9\d{4}\t', line): continue
        code, parts, *memo = line.split('\t')
        tot, gsum = [0.0] * 4, 0.0
        for part in parts.split('+'):
            c, g = part.split(':'); g = float(g)
            for i, x in enumerate(mext[c][1]): tot[i] += (x or 0) * g / 100
            gsum += g
        mext[code] = ('（推定）' + (memo[0] if memo else parts), [x * 100 / gsum for x in tot])

rows, errs, seen_code, seen_name = [], [], set(), set()
for n, line in enumerate((root / 'data/foods/select.tsv').read_text(encoding='utf-8').splitlines(), 1):
    if not line.strip() or not re.match(r'^\d{5}\t', line):
        continue
    p = line.split('\t')
    if len(p) < 5:
        errs.append(f'{n}: 列が足りない {line}'); continue
    code, cat, name, unit, g = p[:5]
    yomi = p[5].strip() if len(p) > 5 else ''
    if code not in mext: errs.append(f'{n}: 番号なし {code} {name}'); continue
    if cat not in CATS: errs.append(f'{n}: カテゴリ不明 {cat} {name}'); continue
    if code in seen_code: errs.append(f'{n}: 番号の重複 {code} {name}'); continue
    if name in seen_name: errs.append(f'{n}: 名前の重複 {name}'); continue
    try: g = float(g)
    except ValueError: errs.append(f'{n}: gが数字でない {line}'); continue
    m = re.search(r'(\d+(?:\.\d+)?)g', unit)
    if m and abs(float(m.group(1)) - g) > 0.01: errs.append(f'{n}: 単位とgが不一致 {unit} {g} {name}')
    mname, (kcal, P, F, C) = mext[code]
    if None in (kcal, P, F, C): errs.append(f'{n}: 成分表に値なし {code} {mname}'); continue
    k = g / 100
    seen_code.add(code); seen_name.add(name)
    rows.append([code, cat, name, unit, g, round(kcal * k), round(P * k, 1), round(F * k, 1), round(C * k, 1), yomi, mname])

out = ['// 食品成分表（日本食品標準成分表2020年版（八訂）、文部科学省）から作った食品。tools/build-foods.py で生成、手で直さない',
       '// [食品番号, カテゴリ, 名前, 単位, 1単位のg, kcal, P, F, C, 読み]  値は1単位あたり',
       'const MEXT_ROWS = [']
for r in rows:
    out.append('  ' + json.dumps(r[:10], ensure_ascii=False) + ',')
out += ['];',
        "BUILTIN_FOODS.push(...MEXT_ROWS.map((r) => ({ key: 'g' + r[0], cat: r[1], name: r[2], unit: r[3], g: r[4], kcal: r[5], p: r[6], f: r[7], c: r[8], yomi: r[9] })));", '']
(root / 'js/foods.js').write_text('\n'.join(out), encoding='utf-8')
# 確認用：名前と成分表の元の名前を並べる
(root / 'data/foods/src/check.tsv').write_text('\n'.join('\t'.join(map(str, r)) for r in rows), encoding='utf-8')
print(f'{len(rows)}品を書き出し')
for e in errs: print('  NG', e)
