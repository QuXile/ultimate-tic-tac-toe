import type { Model } from './catalog';

interface Entry {
  model: Model;
  file: Blob;
}

let connection: Promise<IDBDatabase> | undefined;

async function access<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('uttt-local-models', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('models', { keyPath: 'model.id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('无法访问本机模型，请检查浏览器存储权限。'));
  }));
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('models', mode);
    const request = operation(tx.objectStore('models'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(new Error(tx.error?.name === 'ConstraintError'
      ? '模型和适用规则与已有文件重复，本次未导入。' : '本机模型读写失败，请检查浏览器存储空间。'));
  });
}

export function isLocalModel(id: string) {
  return /^local-[0-9a-f]{32}$/.test(id);
}

export async function listLocalModels(): Promise<Model[]> {
  const entries: Entry[] = await access('readonly', store => store.getAll());
  return entries.map(e => e.model);
}

export async function readLocalModel(id: string): Promise<Entry | undefined> {
  if (!isLocalModel(id)) return;
  const record = await access('readonly', store => store.get(id));
  if (!record) throw new Error('此浏览器中未找到所选的本地模型。');
  return record;
}

export async function addLocalModels(entries: Entry[]) {
  // 同一批文件只提交一次，任一写入失败会回滚整批。
  await access('readwrite', store => entries.map(entry => store.add(entry)).at(-1)!);
}

export async function removeLocalModel(id: string) {
  await access('readwrite', store => store.delete(id));
}
