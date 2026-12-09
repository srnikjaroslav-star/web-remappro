const DB_NAME = 'remappro-admin-file-location';
const STORE = 'handles';
const LAST_KEY = 'last-client-save';

const ECU_TYPES = [
  {
    description: 'Súbor ECU',
    accept: { 'application/octet-stream': ['.bin', '.ori', '.mod', '.ecu'] },
  },
];

type PermissionMode = 'read' | 'readwrite';
type HandlePermission = FileSystemFileHandle & {
  queryPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
  remove?: () => Promise<void>;
};

type SavePicker = (options?: {
  suggestedName?: string;
  startIn?: FileSystemHandle;
  types?: typeof ECU_TYPES;
}) => Promise<FileSystemFileHandle>;

type OpenPicker = (options?: {
  multiple?: boolean;
  startIn?: FileSystemHandle;
  types?: typeof ECU_TYPES;
}) => Promise<FileSystemFileHandle[]>;

type PickerHost = Window & {
  showSaveFilePicker?: SavePicker;
  showOpenFilePicker?: OpenPicker;
};

export type SaveFilePick =
  | { kind: 'handle'; handle: FileSystemFileHandle }
  | { kind: 'cancel' }
  | { kind: 'fallback' };

export type OpenFilePick =
  | { kind: 'file'; file: File }
  | { kind: 'cancel' }
  | { kind: 'fallback' };

let cachedHandle: FileSystemFileHandle | null = null;
let openPickerBlocked = false;

const pickerHost = () => window as PickerHost;

const errorName = (error: unknown) => {
  if (error instanceof DOMException || error instanceof Error) return error.name;
  return '';
};

const isAbort = (error: unknown) => errorName(error) === 'AbortError';

const isBlocked = (error: unknown) => {
  const name = errorName(error);
  return name === 'SecurityError' || name === 'NotAllowedError';
};

const isStaleHandle = (error: unknown) => {
  const name = errorName(error);
  return name === 'NotFoundError' || name === 'InvalidStateError';
};

const cleanSuggestedName = (name: string) => {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return cleaned || 'ecu.bin';
};

const openDb = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const readSavedHandle = async () => {
  if (cachedHandle) return cachedHandle;
  try {
    const db = await openDb();
    const stored = await new Promise<FileSystemFileHandle | null>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(LAST_KEY);
      request.onsuccess = () => resolve((request.result as FileSystemFileHandle | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (!stored || stored.kind !== 'file' || typeof stored.getFile !== 'function') return null;
    cachedHandle = stored;
    return stored;
  } catch {
    return null;
  }
};

const forgetSavedHandle = () => {
  cachedHandle = null;
  void openDb()
    .then((db) => new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(LAST_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    }))
    .catch(() => undefined);
};

export const canUseOpenPicker = () =>
  !openPickerBlocked && typeof pickerHost().showOpenFilePicker === 'function';

export const rememberSavedFile = async (handle: FileSystemFileHandle) => {
  cachedHandle = handle;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, LAST_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* the handle stays in this tab even if IndexedDB rejects it */
  }
};

const startInHandle = async (mode: PermissionMode) => {
  const handle = await readSavedHandle();
  if (!handle) return undefined;
  const permitted = handle as HandlePermission;
  try {
    if (typeof permitted.queryPermission !== 'function') return handle;
    let state = await permitted.queryPermission({ mode });
    if (state === 'prompt' && typeof permitted.requestPermission === 'function') {
      state = await permitted.requestPermission({ mode });
    }
    if (state === 'denied') return undefined;
    return handle;
  } catch {
    return undefined;
  }
};

const saveWithPicker = async (
  showSaveFilePicker: SavePicker,
  suggestedName: string,
  startIn?: FileSystemHandle,
) => showSaveFilePicker({
  suggestedName,
  ...(startIn ? { startIn } : {}),
  types: ECU_TYPES,
});

export const pickSaveFile = async (suggestedName: string): Promise<SaveFilePick> => {
  const showSaveFilePicker = pickerHost().showSaveFilePicker;
  if (typeof showSaveFilePicker !== 'function') return { kind: 'fallback' };
  const suggested = cleanSuggestedName(suggestedName);
  const remembered = await readSavedHandle();
  try {
    return { kind: 'handle', handle: await saveWithPicker(showSaveFilePicker, suggested, remembered ?? undefined) };
  } catch (error) {
    if (isAbort(error)) return { kind: 'cancel' };
    if (!remembered) return { kind: 'fallback' };
    if (isStaleHandle(error)) forgetSavedHandle();
    try {
      return { kind: 'handle', handle: await saveWithPicker(showSaveFilePicker, suggested) };
    } catch (retry) {
      if (isAbort(retry)) return { kind: 'cancel' };
      return { kind: 'fallback' };
    }
  }
};

export const writeBlobToHandle = async (handle: FileSystemFileHandle, blob: Blob) => {
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    try {
      await writable.abort();
    } catch {
      /* discard the partial file */
    }
    throw error;
  }
};

export const discardUnfinishedSave = async (handle: FileSystemFileHandle) => {
  const removable = handle as HandlePermission;
  try {
    const current = await handle.getFile();
    if (current.size > 0) return;
    if (typeof removable.remove === 'function') {
      await removable.remove();
      return;
    }
  } catch {
    /* try to abort the writable below */
  }
  try {
    const writable = await handle.createWritable();
    await writable.abort();
  } catch {
    /* the browser did not allow removing the empty file */
  }
};

export const pickOpenOrderFile = async (): Promise<OpenFilePick> => {
  const showOpenFilePicker = pickerHost().showOpenFilePicker;
  if (openPickerBlocked || typeof showOpenFilePicker !== 'function') return { kind: 'fallback' };
  const remembered = await startInHandle('read');
  const open = (startIn?: FileSystemHandle) => showOpenFilePicker({
    multiple: false,
    ...(startIn ? { startIn } : {}),
    types: ECU_TYPES,
  });
  try {
    const [handle] = await open(remembered);
    if (!handle) return { kind: 'cancel' };
    return { kind: 'file', file: await handle.getFile() };
  } catch (error) {
    if (isAbort(error)) return { kind: 'cancel' };
    if (!remembered) {
      if (isBlocked(error)) openPickerBlocked = true;
      return { kind: 'fallback' };
    }
    if (isStaleHandle(error)) forgetSavedHandle();
    try {
      const [handle] = await open();
      if (!handle) return { kind: 'cancel' };
      return { kind: 'file', file: await handle.getFile() };
    } catch (retry) {
      if (isAbort(retry)) return { kind: 'cancel' };
      if (isBlocked(retry)) openPickerBlocked = true;
      return { kind: 'fallback' };
    }
  }
};

void readSavedHandle();
