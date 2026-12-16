'use strict';
// ⓘ ボタンで出す説明。数字はその人のプロフィールに合わせて出す。app.js より先に読み込む

function infoBtn(key) {
  return `<button class="info" data-info="${key}" aria-label="説明を見る">i</button>`;
}

const HELP = {
  deficit() {
    const t = targets(todayStr());
    const w = t.weight;
    const lo = r0((w * 0.005 * KCAL_PER_KG) / 7), hi = r0((w * 0.01 * KCAL_PER_KG) / 7);
    const cur = r0(t.deficit);
    let verdict = '';
    if (cur <= 0) verdict = '今は減量の設定になっていません（目標体重を入れると、選んだペースで計算します）。';
    else {
      // 維持カロリーに対する割合で判断する（体の大きさで kcal の目安が変わるため）
      const pct = Math.round((cur / t.maintain) * 100);
      const head = `今の設定は −${fmt(cur)}kcal/日（維持の${pct}%）。`;
      if (pct < 12) verdict = head + 'ゆるやかなペースです。筋トレで筋肉を増やしながら進めたい人に向いています。';
      else if (pct <= 20) verdict = head + 'おすすめの範囲です。';
      else if (pct <= 25) verdict = head + 'やや速いペースです。続けるのがつらければペースを「ふつう」にしてください。';
      else verdict = head + '速すぎます。筋肉が落ちてリバウンドしやすいので、ペースを落としてください。';
    }
    return {
      title: '1日どれくらい減らせばいい？',
      html: `
        <p class="lead">一般的な目安は <b>維持カロリーの10〜20%</b> を減らすことです。</p>
        <div class="help-box">${verdict}</div>
        <h4>理由</h4>
        <ul>
          <li>体脂肪1kg ≒ 7,200kcal。1日−500kcalで1か月に約2kg減ります。</li>
          <li>体の小さい人は維持カロリーも少ないので、決まった量ではなく<b>割合</b>で減らすほうが無理がありません。</li>
          <li>筋肉を落とさないペースは<b>1週間に体重の0.5〜1%</b>。体重${r1(w)}kgの場合、週${r1(w * 0.005)}〜${r1(w * 0.01)}kg＝<b>1日 −${fmt(lo)}〜−${fmt(hi)}kcal</b>です。</li>
        </ul>
        <table class="help-table">
          <tr><th>ペース</th><th>あなたの場合</th><th>向いている人</th></tr>
          <tr><td>ゆっくり<br><small>維持の10%</small></td><td>−${fmt(r0(t.maintain * 0.10))}kcal</td><td>無理なく長く続けたい</td></tr>
          <tr class="hl"><td>ふつう<br><small>維持の15%</small></td><td>−${fmt(r0(t.maintain * 0.15))}kcal</td><td>標準。迷ったらここ</td></tr>
          <tr><td>早め<br><small>維持の20%</small></td><td>−${fmt(r0(t.maintain * 0.20))}kcal</td><td>体重が多めの人。短期間だけ</td></tr>
        </table>
        <h4>守ること</h4>
        <ul>
          <li>食べる量を<b>${fmt(r0(intakeFloor(t.bmr)))}kcal</b>より下げない（基礎代謝と、女性1,200／男性1,500kcalの高いほう）。アプリは自動でこれより下げません。下げられない分は、運動や歩数で差をつけます。</li>
          <li>1日1,000kcalを下回ると、たんぱく質やビタミンが足りなくなりやすくなります。</li>
          <li>たんぱく質をしっかりとる（体重1kgあたり1.2〜1.6g）。</li>
          <li>筋トレを続けると、減るのが脂肪中心になります。</li>
          <li>体重は水分で日に1〜2kg上下します。グラフの7日平均で判断してください。</li>
        </ul>
        <button class="linkbtn" data-info="adapt">減らしすぎると代謝が落ちる、とは？ ›</button>
        <h4>このアプリでの設定</h4>
        <p>設定の「目標体重」と「ペース」で決まります（ゆっくり 10%／ふつう 15%／早め 20%）。目標体重に着く目安の時期は、設定画面の上に出ます。</p>
        <p class="note">持病がある人、薬を飲んでいる人、妊娠中の人は、医師に相談してから進めてください。</p>`,
    };
  },

  adapt() {
    const t = targets(todayStr());
    return {
      title: '食べる量を減らしすぎると代謝が落ちる',
      html: `
        <p class="lead">食べる量を急に大きく減らすと、体が「省エネ」になって<b>消費カロリーが下がります</b>。</p>
        <h4>体の中で起きること</h4>
        <ul>
          <li><b>無意識の動きが減る</b>：立つ・歩く・こまめに動く量が自然に減ります。いちばん影響が大きい部分です。</li>
          <li><b>筋肉が落ちる</b>：たんぱく質や筋トレが足りないと、脂肪と一緒に筋肉も減り、基礎代謝が下がります。</li>
          <li><b>ホルモンが変わる</b>：代謝を上げるホルモン（甲状腺ホルモンなど）が減り、食欲を強めるホルモンが増えます。</li>
        </ul>
        <p>その結果、計算より体重が減らなくなり（停滞）、やめたときに食欲が強いので<b>リバウンドしやすく</b>なります。</p>
        <p class="note">「まったく痩せなくなる」わけではありません。減り方が計算より遅くなる、という意味です。どのくらい下がるかは人によって違います。</p>
        <h4>防ぐには</h4>
        <ul>
          <li>1日の差は <b>−300〜−500kcal</b> にとどめる</li>
          <li>食べる量は<b>基礎代謝（${fmt(t.bmr)}kcal）より下げない</b></li>
          <li>たんぱく質をしっかりとる（体重1kgあたり1.2〜1.6g）</li>
          <li>筋トレを週2〜3回続ける</li>
          <li>歩数を落とさない（停滞したら、まず歩数が減っていないか確認）</li>
          <li>よく眠る（寝不足は食欲を強めます）</li>
          <li>2〜3か月続けたら、1〜2週間は維持カロリー（${fmt(t.maintain)}kcal）まで戻して体を休ませる（ダイエットブレイク）</li>
        </ul>
        <h4>こんなときは注意</h4>
        <ul>
          <li>食べる量が基礎代謝より少ない日が続いている</li>
          <li>だるい、寒い、眠れない、イライラする、生理が乱れる</li>
        </ul>
        <p>このアプリは、直近7日のうち3日以上、食べた量が基礎代謝を下回ると「今日」の画面でお知らせします。</p>`,
    };
  },

  target() {
    const t = targets(todayStr());
    return {
      title: '目標カロリーの決め方',
      html: `
        <ol>
          <li><b>基礎代謝</b> ${fmt(t.bmr)}kcal：何もしなくても使うエネルギー（Mifflin-St Jeor式。性別・年齢・身長・体重から計算）</li>
          <li><b>維持カロリー</b> ${fmt(t.maintain)}kcal：基礎代謝 × 活動レベル ${state.profile.activity}</li>
          <li><b>目標摂取</b> ${fmt(t.intake)}kcal：維持カロリー − 1日の不足 ${fmt(t.deficit)}kcal</li>
        </ol>
        <p>運動や歩数で消費した分は「消費」に足されます。「収支」がマイナスなら、その日は減る方向です。</p>
        <p>運動した日に食べる量を増やすかどうかは自由です。収支がマイナスのままなら予定どおり進みます。</p>
        <button class="linkbtn" data-info="deficit">1日どれくらい減らせばいい？ ›</button>`,
    };
  },

  pfc() {
    const t = targets(todayStr());
    return {
      title: 'PFC（たんぱく質・脂質・炭水化物）',
      html: `
        <table class="help-table">
          <tr><th></th><th>今日の目標</th><th>決め方</th></tr>
          <tr><td>たんぱく質</td><td>${r0(t.protein)}g</td><td>体重 × ${state.profile.proteinPerKg || 1.6}g</td></tr>
          <tr><td>脂質</td><td>${r0(t.fat)}g</td><td>目標カロリーの25%</td></tr>
          <tr><td>炭水化物</td><td>${r0(t.carb)}g</td><td>残り</td></tr>
        </table>
        <h4>たんぱく質の目安（体重1kgあたり）</h4>
        <ul>
          <li>健康維持：1.0g</li>
          <li>減量中：1.2〜1.6g（筋肉を守る）</li>
          <li>筋トレで筋肉を増やしたい：1.6〜2.0g</li>
        </ul>
        <p>設定の「たんぱく質の目標」で変えられます。</p>
        <h4>とり方のコツ</h4>
        <ul>
          <li>毎食に肉・魚・卵・大豆製品のどれかを入れる</li>
          <li>足りない日はサラダチキン、ゆで卵、ギリシャヨーグルト、プロテインで補う</li>
          <li>脂質は1gで9kcalと高いので、揚げ物が続くとカロリーが増えやすい</li>
        </ul>
        <p class="note">腎臓の病気がある人は、たんぱく質の量を医師に相談してください。</p>`,
    };
  },

  activity() {
    return {
      title: '活動レベルの選び方',
      html: `
        <p><b>運動と歩数を除いた、普段の生活</b>で選んでください。運動と歩数は別に記録して足すので、ここに含めると二重に数えてしまいます。</p>
        <table class="help-table">
          ${ACTIVITY_LEVELS.map((a) => `<tr><td>${a.label}</td><td>×${a.value}</td><td>${a.desc}</td></tr>`).join('')}
        </table>
        <p>迷ったら低いほうを選んでください。2〜3週間記録して、収支のわりに体重が減りすぎるなら1段上げ、減らないなら1段下げます。</p>`,
    };
  },

  weight() {
    return {
      title: '体重の見方',
      html: `
        <ul>
          <li>体重は水分・食事・塩分・便通で<b>1日に1〜2kg</b>上下します。1日の増減で一喜一憂しないでください。</li>
          <li>青い線の<b>7日平均</b>が下がっていれば順調です。</li>
          <li>はかるのは<b>毎朝、トイレのあと・食事の前</b>がおすすめです。条件をそろえるとぶれが小さくなります。</li>
          <li>2〜3週間たっても7日平均が動かないなら、収支の見直し（記録漏れ、活動レベルが高すぎないか）を。</li>
          <li>食べる量を減らしすぎていると、代謝が下がって停滞することもあります。</li>
        </ul>
        <button class="linkbtn" data-info="adapt">減らしすぎると代謝が落ちる、とは？ ›</button>
        <p>「期間のまとめ」の「収支から見た体重変化」と実際の変化を比べると、記録のずれがわかります。</p>`,
    };
  },

  fitcalc() {
    return {
      title: '運動の消費カロリーの計算',
      html: `
        <p>入れた項目が多いほど精しい方法で計算します。</p>
        <table class="help-table">
          <tr><th>入れた項目</th><th>計算方法</th></tr>
          <tr><td>平均心拍数</td><td>Keytel式（心拍・年齢・体重・性別）</td></tr>
          <tr><td>ワット数</td><td>バイク：仕事量 ÷ 効率24%／ローイング：Concept2の式</td></tr>
          <tr><td>距離と時間</td><td>ACSM式（速度と傾斜から酸素の使用量を出す）</td></tr>
          <tr><td>時間だけ</td><td>(METs − 1) × 体重 × 時間 × 1.05</td></tr>
        </table>
        <ul>
          <li>どの方法も、安静にしていても使う分（基礎代謝に含まれる分）を引いた<b>運動で増えた分</b>だけを数えます。</li>
          <li>筋トレを心拍数で計算すると高めに出やすいです。</li>
          <li>スマートウォッチの数字を直接入れるときは「アクティブカロリー」を使ってください。</li>
        </ul>
        <h4>減量中の運動のコツ</h4>
        <ul>
          <li>筋トレは週2〜3回。筋肉を守り、リバウンドしにくくなります。</li>
          <li>有酸素は「食べる量を減らしすぎない」ための上乗せと考えると続きます。</li>
          <li>運動で消費した分を全部食べ返すと減りません。半分くらいまでが目安です。</li>
        </ul>`,
    };
  },
};

// 直近7日（その日は含まない）で、食事を記録した日のうち基礎代謝を下回った日数
function lowIntakeDays(date) {
  let n = 0;
  for (let i = 1; i <= 7; i++) {
    const d = addDays(date, -i);
    const foods = state.days[d]?.foods;
    if (!foods?.length) continue;
    const intake = foods.reduce((a, f) => a + f.kcal, 0);
    if (intake < bmr(d)) n++;
  }
  return n;
}

function openHelp(key) {
  const h = HELP[key]?.();
  if (!h) return;
  openSheet(`
    <div class="sheet-title"><h3>${h.title}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="help">${h.html}</div>`, { short: true });
  $('#close').onclick = closeSheet;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-info]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  openHelp(b.dataset.info);
}, true);
