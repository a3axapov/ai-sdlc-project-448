import type { Config } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { seedConfig } from "./seed";

export const STORAGE_KEY = "access-policy-simulator:config";
export const REVISION_KEY = `${STORAGE_KEY}:revision`;

type StoredVersion = { text: string; revision: string | null };
type ConfigSnapshot = { config: Config; stored: StoredVersion | null; revision: string | null };

export const readStoredConfig = (
  storage: Storage,
  known?: StoredVersion | null,
): ConfigSnapshot | null => {
  try {
    const text = storage.getItem(STORAGE_KEY);
    const revision = storage.getItem(REVISION_KEY);
    if (text === null || (text === known?.text && revision === known.revision)) {
      return null;
    }
    const result = parseConfigFile(text);
    return result.ok ? { config: result.config, stored: { text, revision }, revision } : null;
  } catch {
    return null;
  }
};

export const loadConfig = (storage: Storage): ConfigSnapshot =>
  readStoredConfig(storage) ?? { config: seedConfig, stored: null, revision: null };

export const saveConfig = (
  storage: Storage,
  config: Config,
  revision: string | null = null,
  known: StoredVersion | null = null,
): StoredVersion | null => {
  try {
    const text = exportConfig(config);
    if (revision !== null && revision !== storage.getItem(REVISION_KEY)) {
      storage.setItem(REVISION_KEY, revision);
      if (known !== null) {
        known = { ...known, revision };
      }
    }
    storage.setItem(STORAGE_KEY, text);
    return { text, revision };
  } catch {
    // Хранилище может быть закрыто или переполнено. Работа в текущей вкладке продолжается.
    return known;
  }
};

export const withConfigLock = async <T>(action: () => T): Promise<T> =>
  navigator.locks ? navigator.locks.request(STORAGE_KEY, action) : action();
