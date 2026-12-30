import type { Config } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { seedConfig } from "./seed";

export const STORAGE_KEY = "access-policy-simulator:config";

export const readStoredConfig = (
  storage: Storage,
  knownText?: string | null,
): { text: string; config: Config } | null => {
  try {
    const saved = storage.getItem(STORAGE_KEY);
    if (saved === null || saved === knownText) {
      return null;
    }
    const result = parseConfigFile(saved);
    return result.ok ? { text: saved, config: result.config } : null;
  } catch {
    return null;
  }
};

export const loadConfig = (storage: Storage): { text: string | null; config: Config } =>
  readStoredConfig(storage) ?? { text: null, config: seedConfig };

export const saveConfig = (storage: Storage, config: Config): string | null => {
  try {
    const text = exportConfig(config);
    storage.setItem(STORAGE_KEY, text);
    return text;
  } catch {
    // Хранилище может быть закрыто или переполнено. Работа в текущей вкладке продолжается.
    return null;
  }
};

export const withConfigLock = async <T>(action: () => T): Promise<T> =>
  navigator.locks ? navigator.locks.request(STORAGE_KEY, action) : action();
