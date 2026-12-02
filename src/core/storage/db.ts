// IndexedDB 持久化: riders/poses/equipment/conditions/records 实体仓 + fields 速度场仓
import type {
  Equipment,
  ExperimentRecord,
  Pose,
  Rider,
  TunnelCondition,
  VelocityFieldData,
} from '../types';

const DB_NAME = 'cycling-windtunnel';
const DB_VERSION = 1;
const STORES = {
  riders: 'riders',
  poses: 'poses',
  equipment: 'equipment',
  conditions: 'conditions',
  records: 'records',
  fields: 'fields',
} as const;

type StoreName = keyof typeof STORES;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: name === STORES.fields ? 'key' : 'id' });
        }
      }
      const recStore = req.transaction?.objectStore(STORES.records);
      if (recStore && !recStore.indexNames.contains('riderId')) {
        recStore.createIndex('riderId', 'riderId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORES[store], mode);
        const req = fn(t.objectStore(STORES[store]));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function put<T extends { id: string }>(store: StoreName, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(structuredClone(value)));
}

export async function get<T>(store: StoreName, id: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(id) as IDBRequest<T>);
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function remove(store: StoreName, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
}

export async function clearAll(): Promise<void> {
  const db = await openDB();
  await Promise.all(
    Object.values(STORES).map(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const t = db.transaction(name, 'readwrite');
          const req = t.objectStore(name).clear();
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        }),
    ),
  );
}

// ---- 速度场单独存取 (体积大, 不随试验记录加载) ----
interface FieldEnvelope {
  key: string;
  field: VelocityFieldData;
  createdAt: number;
}

export async function putField(key: string, field: VelocityFieldData): Promise<void> {
  const envelope: FieldEnvelope = { key, field: structuredClone(field), createdAt: Date.now() };
  await tx(STORES.fields, 'readwrite', (s) => s.put(envelope));
}

export async function getField(key: string): Promise<VelocityFieldData | undefined> {
  const env = await tx<FieldEnvelope | undefined>(STORES.fields, 'readonly', (s) =>
    s.get(key) as IDBRequest<FieldEnvelope>,
  );
  return env?.field;
}

export async function deleteField(key: string): Promise<void> {
  await tx(STORES.fields, 'readwrite', (s) => s.delete(key));
}

export const db = {
  riders: {
    put: (v: Rider) => put(STORES.riders, v),
    all: () => getAll<Rider>(STORES.riders),
    get: (id: string) => get<Rider>(STORES.riders, id),
    remove: (id: string) => remove(STORES.riders, id),
  },
  poses: {
    put: (v: Pose) => put(STORES.poses, v),
    all: () => getAll<Pose>(STORES.poses),
    get: (id: string) => get<Pose>(STORES.poses, id),
    byRider: async (riderId: string) => (await getAll<Pose>(STORES.poses)).filter((p) => p.riderId === riderId),
    remove: (id: string) => remove(STORES.poses, id),
  },
  equipment: {
    put: (v: Equipment) => put(STORES.equipment, v),
    all: () => getAll<Equipment>(STORES.equipment),
    remove: (id: string) => remove(STORES.equipment, id),
  },
  conditions: {
    put: (v: TunnelCondition) => put(STORES.conditions, v),
    all: () => getAll<TunnelCondition>(STORES.conditions),
    remove: (id: string) => remove(STORES.conditions, id),
  },
  records: {
    put: (v: ExperimentRecord) => put(STORES.records, v),
    all: () => getAll<ExperimentRecord>(STORES.records),
    byRider: async (riderId: string) =>
      (await getAll<ExperimentRecord>(STORES.records)).filter((r) => r.riderId === riderId),
    remove: async (id: string) => {
      const rec = await get<ExperimentRecord>(STORES.records, id);
      if (rec) await deleteField(rec.fieldKey).catch(() => undefined);
      await remove(STORES.records, id);
    },
  },
  fields: { put: putField, get: getField, remove: deleteField },
};

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}
