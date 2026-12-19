export interface PlayerInfo {
    playerIndex: number;
    port: number;
    characterId: number;
    characterName: string;
    displayName: string;
    connectCode: string;
    teamId: number | null;
}

export interface CharacterState {
    // Changes mid-game on a Zelda/Sheik transform, so it is tracked per frame.
    internalCharacterId: number;
    x: number;
    y: number;
    facing: number;
    actionStateId: number;
    // Frames elapsed in the current action; may be fractional (e.g. L-cancels).
    actionStateCounter: number;
    percent: number;
    stocks: number;
    shieldSize: number;
    isAirborne: boolean;
    // 0 = vulnerable, 1 = invulnerable, 2 = intangible
    hurtboxCollisionState: number;
    // 0 = none, 1 = successful, 2 = missed
    lCancelStatus: number;
    joystickX: number;
    joystickY: number;
    trigger: number;
    // Values captured on the first frame of the current action.
    startFacing: number;
    startJoystickX: number;
    startJoystickY: number;
    startTrigger: number;
    startLCancelStatus: number;
}

// Pokemon Stadium transformation event (slippi-js StadiumTransformationType). `event`:
// 2 initiate, 3 on monitor, 4 old form receding, 5 new form rising, 6 finished.
// `transformation`: 3 fire, 4 grass, 5 normal, 6 rock, 9 water.
export interface StadiumEvent {
    frame: number;
    event: number;
    transformation: number;
}

// Collision lines extracted from the user's ISO (scripts/extract-stadium.mjs).
export interface StadiumCollisionLine {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    kind: "floor" | "ceiling" | "wall";
}

export interface StadiumCollision {
    source: string;
    groups: Record<"base" | "normal" | "fire" | "grass" | "rock" | "water", StadiumCollisionLine[]>;
}

// A projectile or item on a frame (slippi-js ItemUpdateType).
export interface ItemState {
    // Index into Slippi Lab's itemNamesById, e.g. 55 = Falco's Laser.
    typeId: number;
    state: number;
    x: number;
    y: number;
    velocityX: number;
    velocityY: number;
    facing: number;
    // playerIndex of the character that owns it, or -1 for stage/game items.
    owner: number;
    // Samus: 0 = homing, 1 = super missile.
    missileType: number;
    // Samus charge shot charge level, 0-7.
    chargePower: number;
}

export interface FrameSnapshot {
    // Indexed by playerIndex (0-3); null when that port has no data this frame.
    players: Array<CharacterState | null>;
    // Ice Climbers' Nana, indexed the same way.
    followers: Array<CharacterState | null>;
    items: ItemState[];
}

export interface ReplayData {
    filePath: string;
    fileName: string;
    stageId: number;
    stageName: string;
    startingTimerSeconds: number | null;
    // Slippi frame numbers start at -123; frames[index] is frame (firstFrame + index).
    firstFrame: number;
    lastFrame: number;
    players: PlayerInfo[];
    // Every internal character ID that appears, so animations can be preloaded.
    internalCharacterIds: number[];
    // Fountain of Dreams side-platform heights per frame (same indexing as `frames`), in
    // the game's raw units. Null for other stages, or replays older than 3.18 that don't
    // record platform movement.
    fodPlatformHeights: { left: number[]; right: number[] } | null;
    // Pokemon Stadium transformation events in frame order; null for other stages.
    stadiumEvents: StadiumEvent[] | null;
    frames: FrameSnapshot[];
}

// Savestate export settings, persisted in improover/config.txt (except playerCode, see
// src/main/playerCode.ts).
export interface SavestateSettings {
    exportFolder: string | null;
    // 0 = Game Info, 1 = Name + State Number, 2 = Name + Frame Number
    namingStyle: number;
    clipLength: number;
    // The user's own Slippi connect code; their player is selected by default.
    playerCode: string | null;
}

export interface SavestateEnvironment extends SavestateSettings {
    dllFound: boolean;
    dllPath: string;
    configPath: string;
    // How to fix a missing DLL; differs between dev and packaged builds.
    missingDllMessage: string | null;
}

export interface SavestateExportRequest {
    slpPath: string;
    // Viewer (Slippi) frame number, e.g. -123 for the first frame.
    frame: number;
    // Which of the two players to take over: the lower or higher port.
    player: "low" | "high";
    // Whether `frame` is the end of the clip (like D-Pad Down) or its start.
    mode: "end" | "start";
    clipLength: number;
    namingStyle: number;
    // Optional savestate name; blank uses the naming style.
    name: string;
    exportFolder: string;
}

export type SavestateExportResult =
    | { ok: true; outputPath: string | null; exportFolder: string }
    | { ok: false; error: string; detail?: string };

// Replay browser (side panel) entries.
export interface LibraryEntry {
    name: string;
    path: string;
}

export interface ReplaySummaryPlayer {
    port: number;
    displayName: string;
    connectCode: string;
    characterName: string;
    teamId: number | null;
}

// Header info shown in the replay browser, read without parsing frames.
export interface ReplaySummary {
    players: ReplaySummaryPlayer[];
    stageName: string;
    // ISO timestamp; missing on some older or unfinished replays.
    startAt: string | null;
    durationSeconds: number | null;
}

export interface LibraryFileEntry extends LibraryEntry {
    // Null when the replay couldn't be read; the browser shows the file name instead.
    summary: ReplaySummary | null;
}

export interface DirectoryListing {
    // Every subfolder, regardless of the requested page.
    folders: LibraryEntry[];
    // One page of .slp files.
    files: LibraryFileEntry[];
    totalFiles: number;
    error?: string;
}

export interface FolderSearchResponse {
    // One page of matches.
    files: LibraryFileEntry[];
    totalMatches: number;
    error?: string;
}

export type LoadReplayResult =
    | { ok: true; replay: ReplayData }
    | { ok: false; error: string };

// MP4/GIF clip export through Slippi's playback Dolphin.
// 1 = native (about 640x528), 2 = 2x, 3 = 3x internal resolution.
export type ClipResolution = 1 | 2 | 3;

export type ClipFormat = "mp4" | "gif";

// GIF output height in pixels; 528 is Melee's native height.
export type GifHeight = 264 | 360 | 528;

export type ClipFileKind = "dolphin" | "iso" | "ffmpeg";

export interface ClipSettings {
    // Path to Slippi Dolphin.exe from the Slippi Launcher playback folder.
    dolphinPath: string | null;
    isoPath: string | null;
    ffmpegPath: string | null;
    outputFolder: string | null;
    format: ClipFormat;
    // MP4 only.
    resolution: ClipResolution;
    // MP4 only: re-encode to fit under CLIP_SIZE_LIMIT_BYTES if the file is bigger.
    limitSize: boolean;
    // GIF only.
    gifHeight: GifHeight;
}

// 8 MB in decimal megabytes, which is also under 8 MiB.
export const CLIP_SIZE_LIMIT_BYTES = 8_000_000;

export interface ClipEnvironment {
    // Saved values, with detected defaults filled in for anything unset.
    settings: ClipSettings;
    // Why exporting can't work yet; empty when everything was found.
    problems: string[];
}

export interface ClipExportRequest {
    slpPath: string;
    // Viewer (Slippi) frame numbers, both included in the clip.
    startFrame: number;
    endFrame: number;
    format: ClipFormat;
    resolution: ClipResolution;
    limitSize: boolean;
    gifHeight: GifHeight;
    outputFolder: string;
    // Without the extension; made unique if a file with that name exists.
    fileName: string;
}

export interface ClipProgress {
    // "compressing": re-encoding an MP4 that came out over the size limit.
    stage: "preparing" | "rendering" | "encoding" | "compressing";
    // 0-1 within the stage.
    fraction: number;
    // While rendering, the replay frame Dolphin has reached.
    frame?: number;
}

export type ClipExportResult =
    | { ok: true; outputPath: string; droppedFrames: number | null; sizeBytes: number; compressed: boolean }
    | { ok: false; error: string; canceled?: boolean; detail?: string };
