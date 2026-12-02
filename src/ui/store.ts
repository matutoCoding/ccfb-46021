// 轻量全局状态: 发布订阅 store, 不引第三方框架
import type {
  Equipment,
  ExperimentRecord,
  Pose,
  Rider,
  TunnelCondition,
} from '../core/types';
import { db } from '../core/storage/db';

export interface AppState {
  riders: Rider[];
  poses: Pose[];
  equipment: Equipment[];
  conditions: TunnelCondition[];
  records: ExperimentRecord[];
  selectedRiderId: string | null;
  selectedPoseId: string | null;
  selectedConditionId: string | null;
  selectedEquipmentIds: string[];
  initialized: boolean;
}

type Listener = (s: AppState) => void;

class Store {
  state: AppState = {
    riders: [],
    poses: [],
    equipment: [],
    conditions: [],
    records: [],
    selectedRiderId: null,
    selectedPoseId: null,
    selectedConditionId: null,
    selectedEquipmentIds: [],
    initialized: false,
  };

  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn(this.state);
  }

  set(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  async reloadAll() {
    const [riders, poses, equipment, conditions, records] = await Promise.all([
      db.riders.all(),
      db.poses.all(),
      db.equipment.all(),
      db.conditions.all(),
      db.records.all(),
    ]);
    this.set({
      riders,
      poses,
      equipment,
      conditions,
      records,
      selectedRiderId: this.state.selectedRiderId ?? riders[0]?.id ?? null,
      selectedPoseId: this.state.selectedPoseId ?? poses[0]?.id ?? null,
      selectedConditionId: this.state.selectedConditionId ?? conditions[0]?.id ?? null,
      initialized: true,
    });
  }

  riderPoses(riderId: string | null): Pose[] {
    if (!riderId) return [];
    return this.state.poses.filter((p) => p.riderId === riderId);
  }

  riderRecords(riderId: string | null): ExperimentRecord[] {
    if (!riderId) return [];
    return this.state.records
      .filter((r) => r.riderId === riderId)
      .sort((a, b) => b.timestamp - a.timestamp);
  }
}

export const store = new Store();
