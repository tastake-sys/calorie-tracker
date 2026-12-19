import Foundation
import HealthKit

/// ウォッチで「筋トレ」のワークアウトを記録する（心拍数・アクティブカロリーを測り、ヘルスケアにも残る）。
/// 使えないとき（許可されない・シミュレーターなど）は何もしないで、記録だけは続けられるようにする。
final class HealthWorkout: NSObject, HKWorkoutSessionDelegate, HKLiveWorkoutBuilderDelegate {
    private let store = HKHealthStore()
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private var hrSum = 0.0, hrCount = 0.0
    var onUpdate: ((Double?, Double) -> Void)?

    private let hrType = HKQuantityType(.heartRate)
    private let energyType = HKQuantityType(.activeEnergyBurned)

    func start() {
        guard HKHealthStore.isHealthDataAvailable() else { return }
        hrSum = 0; hrCount = 0
        store.requestAuthorization(toShare: [HKObjectType.workoutType(), energyType], read: [hrType, energyType]) { ok, _ in
            guard ok else { return }
            DispatchQueue.main.async { self.begin() }
        }
    }

    private func begin() {
        let config = HKWorkoutConfiguration()
        config.activityType = .traditionalStrengthTraining
        config.locationType = .indoor
        do {
            let s = try HKWorkoutSession(healthStore: store, configuration: config)
            let b = s.associatedWorkoutBuilder()
            b.dataSource = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: config)
            s.delegate = self
            b.delegate = self
            session = s; builder = b
            let now = Date()
            s.startActivity(with: now)
            b.beginCollection(withStart: now) { _, _ in }
        } catch {
            NSLog("たべトレ: ワークアウトを始められませんでした \(error.localizedDescription)")
        }
    }

    /// 終える。平均心拍数とアクティブカロリーを返す（測れなかったら nil）
    func end(_ done: @escaping (Double?, Double?) -> Void) {
        guard let s = session, let b = builder else { done(nil, nil); return }
        let avg = hrCount > 0 ? hrSum / hrCount : nil
        let kcal = b.statistics(for: energyType)?.sumQuantity()?.doubleValue(for: .kilocalorie())
        s.end()
        b.endCollection(withEnd: Date()) { _, _ in
            b.finishWorkout { _, _ in }   // ヘルスケアに「筋トレ」として残す
            DispatchQueue.main.async { self.session = nil; self.builder = nil }
            done(avg, kcal)
        }
    }

    /// 記録せずにやめる
    func discard() {
        session?.end()
        builder?.discardWorkout()
        session = nil; builder = nil
    }

    // MARK: 測った値が届く
    func workoutBuilder(_ b: HKLiveWorkoutBuilder, didCollectDataOf types: Set<HKSampleType>) {
        var hr: Double?
        if types.contains(hrType), let q = b.statistics(for: hrType)?.mostRecentQuantity() {
            hr = q.doubleValue(for: HKUnit.count().unitDivided(by: .minute()))
            if let v = hr { hrSum += v; hrCount += 1 }
        }
        let kcal = b.statistics(for: energyType)?.sumQuantity()?.doubleValue(for: .kilocalorie()) ?? 0
        onUpdate?(hr, kcal)
    }
    func workoutBuilderDidCollectEvent(_ b: HKLiveWorkoutBuilder) {}
    func workoutSession(_ s: HKWorkoutSession, didChangeTo to: HKWorkoutSessionState, from: HKWorkoutSessionState, date: Date) {}
    func workoutSession(_ s: HKWorkoutSession, didFailWithError error: Error) {
        NSLog("たべトレ: ワークアウトのエラー \(error.localizedDescription)")
    }
}
