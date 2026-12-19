import SwiftUI
import WatchKit

let accent = Color(red: 0.95, green: 0.66, blue: 0.23)   // アプリと同じオレンジ

@main
struct TabetoreWatchApp: App {
    @StateObject private var store = Store()
    var body: some Scene {
        WindowGroup {
            Group {
                if store.session != nil { WorkoutView() } else { HomeView() }
            }
            .environmentObject(store)
            .tint(accent)
        }
    }
}

func fmtW(_ w: Double) -> String { w == w.rounded() ? String(Int(w)) : String(format: "%.1f", w) }

// MARK: - ホーム：今日のメニュー
struct HomeView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if let t = store.sentTitle {
                        Label("「\(t)」を iPhone に送りました", systemImage: "checkmark.circle.fill")
                            .font(.footnote).foregroundStyle(.green)
                    }
                    if let p = store.todayPlan, let items = p.items {
                        Text(p.title ?? "筋トレ").font(.headline)
                        ForEach(items) { it in
                            VStack(alignment: .leading, spacing: 0) {
                                Text(it.ex).font(.footnote).lineLimit(2)
                                Text(summary(it)).font(.caption2).foregroundStyle(.secondary)
                            }
                        }
                        Button { store.start() } label: {
                            Text("始める").font(.headline).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent).padding(.top, 4)
                    } else {
                        Text("今日のメニューはありません").font(.headline)
                        Text("iPhone のたべトレで、AI のメニューかルーティンを用意すると、ここに出ます。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("たべトレ")
        }
    }
    func summary(_ it: WItem) -> String {
        let s = it.sets.first ?? WSet(w: 0, r: 0)
        let u = it.isSec ? "秒" : "回"
        let w = it.kind == "w" || s.w > 0 ? "\(fmtW(s.w))kg × " : ""
        return "\(it.sets.count)セット ・ \(w)\(s.r)\(u)"
    }
}

// MARK: - 筋トレ中
struct WorkoutView: View {
    @EnvironmentObject var store: Store
    @State private var confirmEnd = false

    var body: some View {
        if let s = store.session {
            ZStack {
                if let end = s.restEnd, end > Date() {
                    RestView(end: end)
                } else {
                    page(s)
                }
            }
        }
    }

    @ViewBuilder func page(_ s: WSession) -> some View {
        let it = s.items[s.cur]
        let j = store.curSetIndex(s)
        ScrollView {
            VStack(spacing: 6) {
                header(s)
                Text(it.ex).font(.headline).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.7)
                if let j = j {
                    Text("セット \(j + 1) / \(it.sets.count)\(it.targetText.isEmpty ? "" : "　" + it.targetText)")
                        .font(.caption2).foregroundStyle(.secondary)
                    SetEditor(item: s.cur, set: j).id("\(s.cur)-\(j)")
                    Button { store.completeSet() } label: {
                        Label("完了", systemImage: "checkmark").font(.headline).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                } else {
                    Label("この種目は終わりました", systemImage: "checkmark.circle.fill").foregroundStyle(.green).font(.footnote)
                }
                doneSets(it)
                HStack {
                    Button { store.go(-1) } label: { Image(systemName: "chevron.left") }.disabled(s.cur == 0)
                    Text("\(s.cur + 1)/\(s.items.count)").font(.caption2).frame(minWidth: 34)
                    Button { store.go(1) } label: { Image(systemName: "chevron.right") }.disabled(s.cur >= s.items.count - 1)
                }
                Button("セットを足す") { store.addSet() }.font(.footnote)
                if it.sets.contains(where: { $0.done == true }) {
                    Button("1つ取り消す") { store.undoLast() }.font(.footnote)
                }
                Button(role: .destructive) { confirmEnd = true } label: { Text("終了").frame(maxWidth: .infinity) }
                    .padding(.top, 6)
            }
        }
        .confirmationDialog("筋トレを終えますか？", isPresented: $confirmEnd) {
            Button("記録して終了（\(store.doneSetCount)セット）") { store.finish() }.disabled(store.doneSetCount == 0)
            Button("記録せずにやめる", role: .destructive) { store.discard() }
            Button("続ける", role: .cancel) {}
        }
    }

    func header(_ s: WSession) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            HStack {
                Text(clock(ctx.date.timeIntervalSince(s.startedAt))).monospacedDigit()
                Spacer()
                if let hr = store.hr { Label("\(Int(hr))", systemImage: "heart.fill").foregroundStyle(.red) }
            }
            .font(.caption2)
        }
    }

    func doneSets(_ it: WItem) -> some View {
        let done = it.sets.enumerated().filter { $0.element.done == true }
        return VStack(spacing: 1) {
            ForEach(done, id: \.offset) { (i, st) in
                Text("\(i + 1). \(it.kind == "w" || st.w > 0 ? "\(fmtW(st.w))kg × " : "")\(st.r)\(it.isSec ? "秒" : "回")")
                    .font(.caption2).foregroundStyle(.secondary)
            }
        }
    }

    func clock(_ t: TimeInterval) -> String {
        let s = max(0, Int(t)); return String(format: "%d:%02d", s / 60, s % 60)
    }
}

// MARK: - 重さ・回数（数字をタップして、デジタルクラウンで回す）
struct SetEditor: View {
    @EnvironmentObject var store: Store
    let item: Int, set: Int
    enum Field { case w, r }
    @State private var w: Double = 0
    @State private var r: Double = 0
    @FocusState private var focus: Field?

    var body: some View {
        let it = store.session!.items[item]
        HStack(spacing: 6) {
            if it.kind != "sec" {
                box(value: "\(fmtW(w))", unit: it.kind == "bw" ? "kg 加重" : "kg", field: .w)
                    .focusable(true).focused($focus, equals: .w)
                    .digitalCrownRotation($w, from: 0, through: 500, by: it.weightStep, sensitivity: .low,
                                          isContinuous: false, isHapticFeedbackEnabled: true)
                    .onTapGesture { focus = .w }
            }
            box(value: "\(Int(r))", unit: it.isSec ? "秒" : "回", field: .r)
                .focusable(true).focused($focus, equals: .r)
                .digitalCrownRotation($r, from: 0, through: it.isSec ? 600 : 100, by: it.isSec ? 5 : 1, sensitivity: .low,
                                      isContinuous: false, isHapticFeedbackEnabled: true)
                .onTapGesture { focus = .r }
        }
        .onAppear {
            let s = it.sets[set]; w = s.w; r = Double(s.r)
            focus = it.kind == "sec" ? .r : nil
        }
        .onChange(of: w) { _, v in
            // 重さを変えたら、この種目のこのあとのセットも同じ重さに
            store.update { s in
                for k in s.items[item].sets.indices where k >= set && s.items[item].sets[k].done != true { s.items[item].sets[k].w = v }
            }
        }
        .onChange(of: r) { _, v in store.update { $0.items[item].sets[set].r = Int(v) } }
    }

    func box(value: String, unit: String, field: Field) -> some View {
        VStack(spacing: 0) {
            Text(value).font(.system(size: 26, weight: .bold, design: .rounded)).monospacedDigit().minimumScaleFactor(0.6)
            Text(unit).font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity).padding(.vertical, 4)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(focus == field ? accent : .clear, lineWidth: 2))
    }
}

// MARK: - 休憩タイマー
struct RestView: View {
    @EnvironmentObject var store: Store
    let end: Date
    @State private var buzzed = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { ctx in
            let left = max(0, end.timeIntervalSince(ctx.date))
            VStack(spacing: 6) {
                Text("休憩").font(.footnote).foregroundStyle(.secondary)
                Text(String(format: "%d:%02d", Int(left.rounded(.up)) / 60, Int(left.rounded(.up)) % 60))
                    .font(.system(size: 44, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(accent)
                if let n = nextText { Text(n).font(.caption2).foregroundStyle(.secondary).multilineTextAlignment(.center).lineLimit(2) }
                HStack {
                    Button("+30秒") { store.extendRest(30) }
                    Button("次へ") { store.endRest() }.buttonStyle(.borderedProminent)
                }
            }
            .onChange(of: left <= 0) { _, over in
                if over && !buzzed { buzzed = true; WKInterfaceDevice.current().play(.notification); store.endRest() }
            }
        }
    }

    var nextText: String? {
        guard let s = store.session, let j = store.curSetIndex(s) else { return nil }
        let it = s.items[s.cur], st = it.sets[j]
        return "次：\(it.ex) \(j + 1)セット目\n\(it.kind == "w" || st.w > 0 ? "\(fmtW(st.w))kg × " : "")\(st.r)\(it.isSec ? "秒" : "回")"
    }
}
