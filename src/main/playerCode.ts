// The user's own Slippi connect code (e.g. "ABC#123"), used to pick their player by
// default. A code the user entered wins; otherwise it's the account signed in to Slippi
// Launcher. Kept out of improover/config.txt, whose line layout belongs to Melee-Improover.
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { app } from "electron";

function getSettingsPath(): string {
    return join(app.getPath("userData"), "player-settings.json");
}

function readConnectCode(path: string): string | null {
    try {
        const { connectCode } = JSON.parse(readFileSync(path, "utf8")) as { connectCode?: unknown };
        return typeof connectCode === "string" && connectCode.trim() ? connectCode.trim() : null;
    } catch {
        return null;
    }
}

function detectPlayerCode(): string | null {
    return readConnectCode(
        join(app.getPath("appData"), "Slippi Launcher", "netplay", "User", "Slippi", "user.json"),
    );
}

export function getPlayerCode(): string | null {
    return readConnectCode(getSettingsPath()) ?? detectPlayerCode();
}

// Blank, or the same as the detected code, stores no override so detection keeps working
// if the user later switches Slippi accounts.
export function savePlayerCode(playerCode: string | null): void {
    const entered = playerCode?.trim() || null;
    const connectCode = entered === detectPlayerCode() ? null : entered;
    const path = getSettingsPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ connectCode }, null, 2), "utf8");
}
