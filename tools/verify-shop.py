"""Geminiのデータ(raw JSON)の各メニューの「kcal P F C」の並びが、公式資料のテキストにそのまま出てくるか確かめる。
使い方: python verify-shop.py raw.json 公式テキスト.txt
公式テキストは pdf-text.py で作ったものか、公式ページの本文を保存したもの。
"""
import json, re, sys

raw = open(sys.argv[1], encoding='utf-8').read().strip()
raw = re.sub(r'^```(json)?|```$', '', raw).strip()
data = json.loads(raw)
text = open(sys.argv[2], encoding='utf-8').read()

# 数値だけの並びにする（カンマ区切りの千の位は外す）
nums = [n.replace(',', '') for n in re.findall(r'\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?', text)]


def norm(v):
    if v is None:
        return None
    f = float(v)
    return f


seq = [float(n) for n in nums]
pos = {}
for i, v in enumerate(seq):
    pos.setdefault(v, []).append(i)


def found(vals):
    """vals が seq の中に連続して現れるか（None は飛ばして次の数と比べる）"""
    vals = [v for v in vals if v is not None]
    for i in pos.get(vals[0], []):
        if all(i + k < len(seq) and abs(seq[i + k] - vals[k]) < 1e-6 for k in range(len(vals))):
            return True
    return False


items = data.get('items', [])
ok, ng = [], []
for it in items:
    vals = [norm(it.get('kcal')), norm(it.get('p')), norm(it.get('f')), norm(it.get('c'))]
    (ok if found(vals) else ng).append(it)

if '--write' in sys.argv:
    # 一致したメニューだけを確認済みデータとして書き出す（一致が9割未満なら書き出さない）
    out = sys.argv[sys.argv.index('--write') + 1]
    if items and len(ok) / len(items) >= 0.9:
        data['items'] = ok
        data['verified'] = True
        json.dump(data, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print(f"{len(items)}品中{len(ok)}品一致 → 一致分を取り込み" + (f"（不一致{len(ng)}品は除外）" if ng else ''))
    else:
        print(f"{len(items)}品中{len(ok)}品一致 → 一致が少ないので取り込まない（要確認）")
else:
    print(f"{data.get('chain')}: {len(items)}品中 {len(ok)}品が公式資料と一致 / 不一致 {len(ng)}品")
    for it in ng[:40]:
        print(f"  不一致: {it['name']}  {it.get('kcal')} {it.get('p')} {it.get('f')} {it.get('c')}")
    if len(ng) > 40:
        print(f'  ...ほか{len(ng) - 40}品')
