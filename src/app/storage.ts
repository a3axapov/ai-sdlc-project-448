import type { Config } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { seedConfig } from "./seed";

export const STORAGE_KEY = "access-policy-simulator:config";
export const REVISION_KEY = `${STORAGE_KEY}:revision`;

export type ConfigRevision = { importId: string | null; removals: Record<string, number> };
type StoredVersion = { text: string; revisionText: string | null };
type ConfigSnapshot = { config: Config; stored: StoredVersion | null; revision: ConfigRevision };
const initialRevision: ConfigRevision = { importId: null, removals: {} };

const readRevision = (text: string | null): ConfigRevision => {
  if (text === null) {
    return initialRevision;
  }
  try {
    const revision = JSON.parse(text);
    if (
      revision &&
      (revision.importId === null || typeof revision.importId === "string") &&
      revision.removals &&
      typeof revision.removals === "object" &&
      !Array.isArray(revision.removals) &&
      Object.values(revision.removals).every(Number.isSafeInteger)
    ) {
      return revision;
    }
  } catch {
    // Метаданные не входят в конфигурацию и не должны мешать её открытию.
  }
  return initialRevision;
};

// Двоеточия внутри ID помечают импорт, который публикует отдельное событие записи JSON.
// Размер служебной записи не зависит от числа исчезнувших сервисов.
const configChangeSeparator = ":";

export const servicesRemovedByImport = (
  revisionEvent: StorageEvent,
  configEvent: StorageEvent | undefined,
): string[] => {
  const { importId } = readRevision(revisionEvent.newValue);
  if (
    configEvent?.newValue == null ||
    importId === null ||
    !importId.includes(configChangeSeparator) ||
    importId === readRevision(revisionEvent.oldValue).importId
  ) {
    return [];
  }
  const next = parseConfigFile(configEvent.newValue);
  if (!next.ok) {
    return [];
  }
  const previous = configEvent.oldValue === null ? null : parseConfigFile(configEvent.oldValue);
  const previousServices = previous?.ok ? previous.config.services : seedConfig.services;
  const nextIds = new Set(next.config.services.map(({ id }) => id));
  return previousServices.map(({ id }) => id).filter((id) => !nextIds.has(id));
};

export const readStoredConfig = (
  storage: Storage,
  known?: StoredVersion | null,
): ConfigSnapshot | null => {
  try {
    const text = storage.getItem(STORAGE_KEY);
    const revisionText = storage.getItem(REVISION_KEY);
    if (text === null || (text === known?.text && revisionText === known.revisionText)) {
      return null;
    }
    const result = parseConfigFile(text);
    return result.ok
      ? {
          config: result.config,
          stored: { text, revisionText },
          revision: readRevision(revisionText),
        }
      : null;
  } catch {
    return null;
  }
};

export const loadConfig = (storage?: Storage): ConfigSnapshot =>
  (storage && readStoredConfig(storage)) ?? {
    config: seedConfig,
    stored: null,
    revision: initialRevision,
  };

export const createImportRevision = (storage: Storage, config: Config): ConfigRevision => {
  const text = loadConfig(storage).stored?.text;
  const separator = text === exportConfig(config) ? "-" : configChangeSeparator;
  return { importId: crypto.getRandomValues(new Uint32Array(4)).join(separator), removals: {} };
};

export const saveConfig = (
  storage: Storage,
  config: Config,
  revision: ConfigRevision = initialRevision,
  known: StoredVersion | null = null,
): StoredVersion | null => {
  try {
    const text = exportConfig(config);
    const revisionText = revision === initialRevision ? null : JSON.stringify(revision);
    const previousText = storage.getItem(STORAGE_KEY);
    storage.setItem(STORAGE_KEY, text);
    try {
      if (revisionText !== null && revisionText !== storage.getItem(REVISION_KEY)) {
        storage.setItem(REVISION_KEY, revisionText);
      }
    } catch (error) {
      // Удаление может сначала освободить место для ревизии. Если места всё равно нет,
      // нельзя публиковать изменённую конфигурацию со старой ревизией.
      if (previousText === null) {
        storage.removeItem(STORAGE_KEY);
      } else {
        storage.setItem(STORAGE_KEY, previousText);
      }
      throw error;
    }
    return { text, revisionText };
  } catch {
    // Хранилище может быть закрыто или переполнено. Работа в текущей вкладке продолжается.
    return known;
  }
};

export const withConfigLock = async <T>(action: () => T): Promise<T> =>
  navigator.locks ? navigator.locks.request(STORAGE_KEY, action) : action();
