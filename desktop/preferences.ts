import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DEFAULT_DESKTOP_UPDATE_PREFERENCES, parseDesktopUpdatePreferences, type DesktopUpdatePreferences } from "./update-policy";

export function desktopPreferencesPath(userDataDirectory: string): string {
  return path.join(userDataDirectory, "desktop-preferences.json");
}

export function readDesktopUpdatePreferences(file: string): DesktopUpdatePreferences {
  try {
    return parseDesktopUpdatePreferences(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return { ...DEFAULT_DESKTOP_UPDATE_PREFERENCES };
  }
}

/** Write through a same-directory temporary file so a crash cannot leave partial JSON. */
export function writeDesktopUpdatePreferences(file: string, preferences: DesktopUpdatePreferences): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(parseDesktopUpdatePreferences(preferences), null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch { /* renamed already */ }
  }
}
