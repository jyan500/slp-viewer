// MP4/GIF clip export: renders a frame range with Slippi's playback Dolphin (frame and
// audio dumping turned on), then trims and encodes the dumps with ffmpeg.
//
// Dolphin runs from a private copy of the playback install in <userData>/clip-dolphin
// so its dump settings never touch the user's own playback config. The playback build
// has a portable.txt, so the copy uses its own User/ folder.
//
// Observed dump behaviour (Ishiiruka playback, verified while building this):
// - Seeking to startFrame isn't dumped; video pts 0 and audio t=0 are startFrame.
// - Video pts are in 1/60 s game frames. From some start frames, Dolphin skips frames
//   for several seconds after playback starts (dozens of them), so playback starts
//   PREROLL_FRAMES early and the pre-roll is trimmed off. The few remaining gaps (Melee
//   runs at 59.94 Hz, so roughly one pts slot in 1000 is empty) are filled by ffmpeg's
//   fps filter with the previous frame. The first kept frame can land one frame off
//   between runs.
// - Dolphin doesn't exit when playback ends (after the game it carries on to the
//   results screens), and the last few frames before it's killed never reach the file,
//   so it renders END_PADDING_FRAMES past the end.
import { spawn, execFileSync, type ChildProcess } from "child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { randomUUID } from "crypto";
import { dirname, join, relative, sep } from "path";
import { app, dialog, ipcMain, shell, type WebContents } from "electron";
import type {
    ClipEnvironment,
    ClipExportRequest,
    ClipExportResult,
    ClipFileKind,
    ClipFormat,
    ClipProgress,
    ClipResolution,
    ClipSettings,
    GifHeight,
} from "../shared/types";
import { CLIP_SIZE_LIMIT_BYTES } from "../shared/types";

const FIRST_GAME_FRAME = -123;
const PREROLL_FRAMES = 300;
const END_PADDING_FRAMES = 10;
const FRAMES_PER_SECOND = 60;
// Melee's correct display aspect ratio.
const MELEE_ASPECT_WIDTH = 73;
const MELEE_ASPECT_HEIGHT = 60;
// GIF frame delays are whole hundredths of a second, so 60 fps can't be stored; 50 fps
// (2/100 s a frame) plays at true speed.
const GIF_FRAMES_PER_SECOND = 50;
const GIF_HEIGHTS: readonly GifHeight[] = [264, 360, 528];
// Boot plus seeking to the start frame can take a while on a slow machine.
const DOLPHIN_STALL_TIMEOUT_MS = 90_000;
const DOLPHIN_EXE = "Slippi Dolphin.exe";

// GFX.ini EFBScale values: 2 = native (1x), 4 = 2x, 6 = 3x.
const EFB_SCALE: Record<ClipResolution, number> = { 1: 2, 2: 4, 3: 6 };

// User/ subfolders that are caches or outputs and needn't be copied.
const SKIPPED_USER_FOLDERS = ["Cache", "Shaders", "Dump", "StateSaves", "ScreenShots", "Logs"];

const DEFAULT_SETTINGS: ClipSettings = {
    dolphinPath: null,
    isoPath: null,
    ffmpegPath: null,
    outputFolder: null,
    format: "mp4",
    resolution: 2,
    limitSize: false,
    gifHeight: 360,
};

// ---------------------------------------------------------------------------
// Settings

function getSettingsPath(): string {
    return join(app.getPath("userData"), "clip-settings.json");
}

function readStoredSettings(): ClipSettings {
    try {
        const stored = JSON.parse(readFileSync(getSettingsPath(), "utf8")) as Partial<ClipSettings>;
        return { ...DEFAULT_SETTINGS, ...stored };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

function writeStoredSettings(settings: ClipSettings): void {
    const path = getSettingsPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(settings, null, 2), "utf8");
}

function getSlippiLauncherDirectory(): string {
    return join(app.getPath("appData"), "Slippi Launcher");
}

function detectDolphinPath(): string | null {
    const candidate = join(getSlippiLauncherDirectory(), "playback", DOLPHIN_EXE);
    return existsSync(candidate) ? candidate : null;
}

// Slippi Launcher keeps the ISO path in its Settings file (JSON without an extension).
function detectIsoPath(): string | null {
    try {
        const text = readFileSync(join(getSlippiLauncherDirectory(), "Settings"), "utf8");
        const isoPath = (JSON.parse(text) as { settings?: { isoPath?: unknown } }).settings?.isoPath;
        return typeof isoPath === "string" && existsSync(isoPath) ? isoPath : null;
    } catch {
        return null;
    }
}

function detectFfmpegPath(): string | null {
    try {
        const output = execFileSync("where.exe", ["ffmpeg"], { encoding: "utf8", windowsHide: true });
        const first = output.split(/\r?\n/).find((line) => line.trim().length > 0);
        return first ? first.trim() : null;
    } catch {
        return null;
    }
}

function getDefaultOutputFolder(): string {
    return join(app.getPath("videos"), "Slippi Clips");
}

function isFile(path: string | null): path is string {
    try {
        return !!path && statSync(path).isFile();
    } catch {
        return false;
    }
}

// Stored values win; anything unset falls back to what can be detected.
function resolveSettings(): ClipSettings {
    const stored = readStoredSettings();
    return {
        dolphinPath: stored.dolphinPath ?? detectDolphinPath(),
        isoPath: stored.isoPath ?? detectIsoPath(),
        ffmpegPath: stored.ffmpegPath ?? detectFfmpegPath(),
        outputFolder: stored.outputFolder ?? getDefaultOutputFolder(),
        format: stored.format === "gif" ? "gif" : "mp4",
        resolution: EFB_SCALE[stored.resolution] ? stored.resolution : DEFAULT_SETTINGS.resolution,
        limitSize: stored.limitSize === true,
        gifHeight: GIF_HEIGHTS.includes(stored.gifHeight) ? stored.gifHeight : DEFAULT_SETTINGS.gifHeight,
    };
}

function getEnvironment(): ClipEnvironment {
    const settings = resolveSettings();
    const problems: string[] = [];
    if (!isFile(settings.dolphinPath)) {
        problems.push("Slippi playback Dolphin wasn't found. Install Slippi Launcher and open a replay once, or browse to Slippi Dolphin.exe.");
    }
    if (!isFile(settings.isoPath)) {
        problems.push("Melee ISO wasn't found. Set it in Slippi Launcher or browse to it.");
    }
    if (!isFile(settings.ffmpegPath)) {
        problems.push("ffmpeg wasn't found on PATH. Install it (e.g. winget install ffmpeg) or browse to ffmpeg.exe.");
    }
    return { settings, problems };
}

// ---------------------------------------------------------------------------
// Private Dolphin copy

function getPrivateDolphinDirectory(): string {
    return join(app.getPath("userData"), "clip-dolphin");
}

interface CopyStamp {
    source: string;
    size: number;
    modifiedMs: number;
}

// Copies the playback install again whenever its exe changes (a Slippi update).
function preparePrivateDolphin(sourceExe: string): string {
    const sourceDirectory = dirname(sourceExe);
    const targetDirectory = getPrivateDolphinDirectory();
    const stampPath = join(targetDirectory, ".source.json");
    const sourceStat = statSync(sourceExe);
    const stamp: CopyStamp = { source: sourceExe, size: sourceStat.size, modifiedMs: sourceStat.mtimeMs };

    let current: CopyStamp | null = null;
    try {
        current = JSON.parse(readFileSync(stampPath, "utf8")) as CopyStamp;
    } catch {
        current = null;
    }
    const targetExe = join(targetDirectory, DOLPHIN_EXE);
    if (
        current &&
        existsSync(targetExe) &&
        current.source === stamp.source &&
        current.size === stamp.size &&
        current.modifiedMs === stamp.modifiedMs
    ) {
        return targetExe;
    }

    rmSync(targetDirectory, { recursive: true, force: true });
    const skipped = new Set(SKIPPED_USER_FOLDERS.map((folder) => join("User", folder).toLowerCase()));
    cpSync(sourceDirectory, targetDirectory, {
        recursive: true,
        filter: (source) => !skipped.has(relative(sourceDirectory, source).toLowerCase()),
    });
    if (!existsSync(join(targetDirectory, "portable.txt"))) {
        // Without it Dolphin would use (and change) the shared Documents user folder.
        writeFileSync(join(targetDirectory, "portable.txt"), "");
    }
    writeFileSync(stampPath, JSON.stringify(stamp), "utf8");
    return targetExe;
}

type IniEdit = [section: string, key: string, value: string];

// Sets keys in an INI file, keeping everything else (order, comments) as is.
function editIni(path: string, edits: IniEdit[]): void {
    const text = existsSync(path) ? readFileSync(path, "utf8") : "";
    const lineEnding = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text.length > 0 ? text.split(/\r?\n/) : [];
    for (const [section, key, value] of edits) {
        let sectionStart = -1;
        let sectionEnd = lines.length;
        for (let index = 0; index < lines.length; index++) {
            const header = lines[index].match(/^\s*\[(.+)\]\s*$/);
            if (!header) {
                continue;
            }
            if (sectionStart >= 0) {
                sectionEnd = index;
                break;
            }
            if (header[1] === section) {
                sectionStart = index;
            }
        }
        const entry = `${key} = ${value}`;
        if (sectionStart < 0) {
            lines.push(`[${section}]`, entry);
            continue;
        }
        const existing = lines.findIndex(
            (line, index) => index > sectionStart && index < sectionEnd && line.split("=")[0].trim() === key,
        );
        if (existing >= 0) {
            lines[existing] = entry;
        } else {
            // Before any blank lines that end the section.
            let insertAt = sectionEnd;
            while (insertAt - 1 > sectionStart && lines[insertAt - 1].trim() === "") {
                insertAt--;
            }
            lines.splice(insertAt, 0, entry);
        }
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lines.join(lineEnding), "utf8");
}

function configureDumping(dolphinDirectory: string, dumpDirectory: string, resolution: ClipResolution): void {
    const configDirectory = join(dolphinDirectory, "User", "Config");
    editIni(join(configDirectory, "Dolphin.ini"), [
        ["General", "DumpPath", dumpDirectory + sep],
        // Unlimited: the dumps follow emulated time, so they don't need real-time speed.
        ["Core", "EmulationSpeed", "0.00000000"],
        ["Movie", "DumpFrames", "True"],
        ["Movie", "DumpFramesSilent", "True"],
        ["DSP", "DumpAudio", "True"],
        ["DSP", "DumpAudioSilent", "True"],
        ["Display", "Fullscreen", "False"],
    ]);
    editIni(join(configDirectory, "GFX.ini"), [
        ["Settings", "EFBScale", String(EFB_SCALE[resolution])],
        ["Settings", "InternalResolutionFrameDumps", "True"],
        ["Settings", "DumpFramesAsImages", "False"],
        ["Settings", "DumpFormat", "avi"],
        ["Settings", "DumpCodec", ""],
        ["Settings", "UseFFV1", "False"],
        ["Settings", "DumpPath", ""],
        // Re-encoded by ffmpeg afterwards, so keep the intermediate near-lossless.
        ["Settings", "BitrateKbps", "40000"],
        ["Settings", "ShowFPS", "False"],
        // Async shader compilation would leave effects missing on early frames.
        ["Hacks", "FullAsyncShaderCompilation", "False"],
        ["Hacks", "WaitForShaderCompilation", "True"],
    ]);
}

// ---------------------------------------------------------------------------
// Export job

class ExportCanceled extends Error {}

interface ActiveJob {
    canceled: boolean;
    child: ChildProcess | null;
}

let activeJob: ActiveJob | null = null;

function sendProgress(sender: WebContents, progress: ClipProgress): void {
    if (!sender.isDestroyed()) {
        sender.send("clip:progress", progress);
    }
}

interface RenderOptions {
    dolphinExe: string;
    isoPath: string;
    commPath: string;
    killFrame: number;
    job: ActiveJob;
    onFrame: (frame: number) => void;
}

// Runs Dolphin until playback reaches killFrame (or the game ends), then stops it.
function renderWithDolphin(options: RenderOptions): Promise<void> {
    return new Promise((resolve, reject) => {
        const child = spawn(options.dolphinExe, ["-i", options.commPath, "-b", "-e", options.isoPath, "--cout"], {
            cwd: dirname(options.dolphinExe),
            windowsHide: true,
        });
        options.job.child = child;

        let buffered = "";
        let output = "";
        let stopping = false;
        let gameEndFrame: number | null = null;
        let lastFrame: number | null = null;
        let stallTimer: NodeJS.Timeout;

        const stop = () => {
            if (!stopping) {
                stopping = true;
                // A moment's grace lets frames already rendered reach the dump.
                setTimeout(() => child.kill(), 250);
            }
        };
        const resetStallTimer = () => {
            clearTimeout(stallTimer);
            stallTimer = setTimeout(() => {
                stopping = true;
                child.kill();
                reject(new Error(lastFrame === null ? "Dolphin didn't start playing the replay." : `Dolphin stopped making progress at frame ${lastFrame}.`));
            }, DOLPHIN_STALL_TIMEOUT_MS);
        };
        resetStallTimer();

        child.stdout.on("data", (chunk: Buffer) => {
            buffered += chunk.toString();
            let newline: number;
            while ((newline = buffered.indexOf("\n")) >= 0) {
                const line = buffered.slice(0, newline).trim();
                buffered = buffered.slice(newline + 1);
                if (line.startsWith("[CURRENT_FRAME]")) {
                    const frame = Number.parseInt(line.slice("[CURRENT_FRAME]".length), 10);
                    if (Number.isNaN(frame)) {
                        continue;
                    }
                    lastFrame = frame;
                    resetStallTimer();
                    options.onFrame(frame);
                    const target = gameEndFrame === null ? options.killFrame : Math.min(options.killFrame, gameEndFrame);
                    if (frame >= target) {
                        stop();
                    }
                } else if (line.startsWith("[GAME_END_FRAME]")) {
                    const frame = Number.parseInt(line.slice("[GAME_END_FRAME]".length), 10);
                    gameEndFrame = Number.isNaN(frame) ? null : frame;
                } else if (line.startsWith("[NO_GAME]")) {
                    stop();
                } else if (line) {
                    output += line + "\n";
                }
            }
        });
        child.stderr.on("data", (chunk: Buffer) => {
            output += chunk.toString();
        });
        child.on("error", (error) => {
            clearTimeout(stallTimer);
            reject(error);
        });
        child.on("exit", (code) => {
            clearTimeout(stallTimer);
            options.job.child = null;
            if (options.job.canceled) {
                reject(new ExportCanceled());
            } else if (stopping) {
                resolve();
            } else {
                const detail = output.trim().split("\n").slice(-5).join("\n");
                reject(new Error(`Dolphin closed before the clip finished (exit code ${code}).${detail ? `\n${detail}` : ""}`));
            }
        });
    });
}

// Missing video pts within the kept range; each is filled with the previous frame.
function countDroppedFrames(ffprobePath: string, videoPath: string, firstKept: number, keptCount: number): number | null {
    try {
        const output = execFileSync(
            ffprobePath,
            ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts", "-of", "csv=p=0", videoPath],
            { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
        );
        const present = new Set(output.split(/\s+/).filter(Boolean).map(Number));
        let dropped = 0;
        for (let pts = firstKept; pts < firstKept + keptCount; pts++) {
            if (!present.has(pts)) {
                dropped++;
            }
        }
        return dropped;
    } catch {
        return null;
    }
}

interface EncodeOptions {
    ffmpegPath: string;
    videoPath: string;
    audioPath: string | null;
    skipFrames: number;
    frameCount: number;
    format: ClipFormat;
    gifHeight: GifHeight;
    outputPath: string;
    job: ActiveJob;
    onProgress: (fraction: number) => void;
}

// How an MP4 is encoded: constant quality, or one pass of a two-pass encode at a
// target bitrate (used to fit a size limit).
type Mp4Mode =
    | { kind: "quality" }
    | { kind: "bitrate"; pass: 1 | 2; videoKbps: number; audioKbps: number; maxHeight: number | null; passLogPath: string };

function buildEncodeArgs(options: EncodeOptions, mode: Mp4Mode): { args: string[]; outputFrames: number } {
    const { skipFrames, frameCount, format } = options;
    const seconds = (frames: number) => (frames / FRAMES_PER_SECOND).toFixed(6);
    // fps=60 fills dropped frames from the pts; tpad covers frames lost at the end of
    // the dump when the clip runs to the last frame of the game. The dump is in raw EFB
    // pixels, so it's resized to Melee's display aspect (73:60, Slippi Dolphin's
    // "Force 73:60 (Melee)"), not 4:3, which stretches it horizontally.
    const trimmed =
        `[0:v]fps=${FRAMES_PER_SECOND},tpad=stop_mode=clone:stop=${END_PADDING_FRAMES * 2},` +
        `trim=start_frame=${skipFrames}:end_frame=${skipFrames + frameCount},setpts=PTS-STARTPTS`;
    let height = "ih";
    if (format === "gif") {
        height = String(options.gifHeight);
    } else if (mode.kind === "bitrate" && mode.maxHeight !== null) {
        // Never upscale. The backslash escapes the comma inside the filtergraph.
        height = `min(ih\\,${mode.maxHeight})`;
    }
    const scaled = `${trimmed},scale=trunc(${height}*${MELEE_ASPECT_WIDTH}/${MELEE_ASPECT_HEIGHT}/2)*2:${height}:flags=lanczos,setsar=1`;

    const args = ["-hide_banner", "-v", "error", "-y", "-i", options.videoPath];
    if (format === "gif") {
        // One palette for the whole clip, weighted towards what moves; GIFs have no audio.
        const gifFilter =
            `${scaled},fps=${GIF_FRAMES_PER_SECOND},split[a][b];` +
            `[a]palettegen=stats_mode=diff[p];` +
            `[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[v]`;
        args.push("-filter_complex", gifFilter, "-map", "[v]", "-loop", "0");
        args.push("-progress", "pipe:1", "-nostats", options.outputPath);
        return { args, outputFrames: Math.ceil((frameCount * GIF_FRAMES_PER_SECOND) / FRAMES_PER_SECOND) };
    }

    const videoFilter = `${scaled},format=yuv420p[v]`;
    // The first pass of a two-pass encode only analyses the video.
    const isFirstPass = mode.kind === "bitrate" && mode.pass === 1;
    if (options.audioPath && !isFirstPass) {
        const audioFilter = `[1:a]atrim=start=${seconds(skipFrames)}:duration=${seconds(frameCount)},asetpts=PTS-STARTPTS,apad=whole_dur=${seconds(frameCount)}[a]`;
        const audioKbps = mode.kind === "bitrate" ? mode.audioKbps : 192;
        args.push("-i", options.audioPath, "-filter_complex", `${videoFilter};${audioFilter}`, "-map", "[v]", "-map", "[a]");
        args.push("-c:a", "aac", "-b:a", `${audioKbps}k`, "-ar", "48000");
    } else {
        args.push("-filter_complex", videoFilter, "-map", "[v]");
    }
    if (mode.kind === "quality") {
        args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "18");
    } else {
        // A slower preset gets noticeably more out of a fixed bitrate.
        args.push("-c:v", "libx264", "-preset", "medium", "-b:v", `${mode.videoKbps}k`);
        args.push("-pass", String(mode.pass), "-passlogfile", mode.passLogPath);
    }
    args.push("-progress", "pipe:1", "-nostats");
    if (isFirstPass) {
        args.push("-f", "null", "NUL");
    } else {
        args.push("-movflags", "+faststart", options.outputPath);
    }
    return { args, outputFrames: frameCount };
}

function encodeWithFfmpeg(options: EncodeOptions): Promise<void> {
    return runFfmpeg(options, { kind: "quality" }, options.onProgress);
}

// Below this video bitrate a clip can't look acceptable at any size, so give up.
const MIN_VIDEO_KBPS = 150;
// Room for the MP4 container and x264 overshooting its target.
const SIZE_LIMIT_MARGIN = 0.94;
const MAX_COMPRESSION_ATTEMPTS = 3;

// Low bitrates look better at a smaller size than blocky at full size.
function getMaxHeightForBitrate(videoKbps: number): number | null {
    if (videoKbps >= 4000) {
        return null;
    }
    return videoKbps >= 2000 ? 720 : 528;
}

// Re-encodes options.outputPath with two-pass x264 until it fits under limitBytes.
async function compressToLimit(options: EncodeOptions, limitBytes: number, passLogPath: string): Promise<void> {
    const limitText = `${limitBytes / 1_000_000} MB`;
    const durationSeconds = options.frameCount / FRAMES_PER_SECOND;
    const totalKbps = Math.floor((limitBytes * 8 * SIZE_LIMIT_MARGIN) / durationSeconds / 1000);
    const audioKbps = options.audioPath ? (totalKbps >= 1500 ? 128 : 96) : 0;
    let videoKbps = totalKbps - audioKbps;

    for (let attempt = 1; attempt <= MAX_COMPRESSION_ATTEMPTS; attempt++) {
        if (videoKbps < MIN_VIDEO_KBPS) {
            throw new Error(`This clip is too long to fit in ${limitText} at a watchable quality. Shorten it or turn off the size limit.`);
        }
        const base = { kind: "bitrate", videoKbps, audioKbps, maxHeight: getMaxHeightForBitrate(videoKbps), passLogPath } as const;
        await runFfmpeg(options, { ...base, pass: 1 }, (fraction) => options.onProgress(fraction * 0.4));
        await runFfmpeg(options, { ...base, pass: 2 }, (fraction) => options.onProgress(0.4 + fraction * 0.6));
        const size = statSync(options.outputPath).size;
        if (size <= limitBytes) {
            return;
        }
        // Overshot: aim lower in proportion, with a little extra room.
        videoKbps = Math.floor(videoKbps * (limitBytes / size) * 0.95);
    }
    throw new Error(`Couldn't compress the clip under ${limitText}. Shorten it or turn off the size limit.`);
}

function runFfmpeg(options: EncodeOptions, mode: Mp4Mode, onProgress: (fraction: number) => void): Promise<void> {
    const { args, outputFrames } = buildEncodeArgs(options, mode);
    return new Promise((resolve, reject) => {
        const child = spawn(options.ffmpegPath, args, { windowsHide: true });
        options.job.child = child;
        let errors = "";
        child.stdout.on("data", (chunk: Buffer) => {
            const matches = [...chunk.toString().matchAll(/^frame=(\d+)/gm)];
            const last = matches.at(-1);
            if (last) {
                onProgress(Math.min(1, Number(last[1]) / outputFrames));
            }
        });
        child.stderr.on("data", (chunk: Buffer) => {
            errors += chunk.toString();
        });
        child.on("error", reject);
        child.on("exit", (code) => {
            options.job.child = null;
            if (options.job.canceled) {
                reject(new ExportCanceled());
            } else if (code === 0) {
                resolve();
            } else {
                reject(new Error(`ffmpeg failed (exit code ${code}).${errors.trim() ? `\n${errors.trim().slice(-500)}` : ""}`));
            }
        });
    });
}

function sanitizeFileName(name: string): string {
    const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
    return cleaned || "clip";
}

function getUniqueOutputPath(folder: string, baseName: string, extension: ClipFormat): string {
    let candidate = join(folder, `${baseName}.${extension}`);
    for (let index = 2; existsSync(candidate); index++) {
        candidate = join(folder, `${baseName} (${index}).${extension}`);
    }
    return candidate;
}

async function exportClip(sender: WebContents, request: ClipExportRequest): Promise<ClipExportResult> {
    if (activeJob) {
        return { ok: false, error: "A clip is already being exported." };
    }
    const { settings, problems } = getEnvironment();
    if (problems.length > 0) {
        return { ok: false, error: problems[0] };
    }
    const { dolphinPath, isoPath, ffmpegPath } = settings as ClipSettings & Record<"dolphinPath" | "isoPath" | "ffmpegPath", string>;
    if (!Number.isInteger(request.startFrame) || !Number.isInteger(request.endFrame) || request.endFrame <= request.startFrame) {
        return { ok: false, error: "The end frame must be after the start frame." };
    }
    if (!request.outputFolder) {
        return { ok: false, error: "Choose an output folder." };
    }

    const job: ActiveJob = { canceled: false, child: null };
    activeJob = job;
    const jobDirectory = join(app.getPath("temp"), "slp-viewer-clips", randomUUID());
    try {
        sendProgress(sender, { stage: "preparing", fraction: 0 });
        mkdirSync(request.outputFolder, { recursive: true });
        const dolphinExe = preparePrivateDolphin(dolphinPath);
        mkdirSync(jobDirectory, { recursive: true });
        const isGif = request.format === "gif";
        // GIFs are at most native height, so rendering above 1x would only cost time.
        configureDumping(dirname(dolphinExe), jobDirectory, isGif ? 1 : request.resolution);
        if (job.canceled) {
            throw new ExportCanceled();
        }

        const playbackStart = Math.max(FIRST_GAME_FRAME, request.startFrame - PREROLL_FRAMES);
        const killFrame = request.endFrame + END_PADDING_FRAMES;
        const commPath = join(jobDirectory, "playback.json");
        writeFileSync(
            commPath,
            JSON.stringify({
                mode: "normal",
                replay: request.slpPath,
                startFrame: playbackStart,
                endFrame: killFrame,
                isRealTimeMode: false,
                commandId: randomUUID(),
            }),
            "utf8",
        );

        const frameCount = request.endFrame - request.startFrame + 1;
        await renderWithDolphin({
            dolphinExe,
            isoPath,
            commPath,
            killFrame,
            job,
            onFrame: (frame) => {
                const done = Math.max(0, Math.min(frameCount, frame - request.startFrame + 1));
                sendProgress(sender, { stage: "rendering", fraction: done / frameCount, frame });
            },
        });

        const videoPath = join(jobDirectory, "Frames", "framedump0.avi");
        const audioPath = join(jobDirectory, "Audio", "dspdump.wav");
        if (!existsSync(videoPath)) {
            throw new Error("Dolphin didn't write a frame dump. Check that the playback Dolphin can play this replay.");
        }

        const skipFrames = request.startFrame - playbackStart;
        const ffprobePath = join(dirname(ffmpegPath), "ffprobe.exe");
        const droppedFrames = existsSync(ffprobePath) ? countDroppedFrames(ffprobePath, videoPath, skipFrames, frameCount) : null;

        sendProgress(sender, { stage: "encoding", fraction: 0 });
        const format: ClipFormat = isGif ? "gif" : "mp4";
        // Encoded inside the job folder and copied out when done, so a canceled or
        // failed export never leaves a partial file in the output folder.
        const encodeOptions: EncodeOptions = {
            ffmpegPath,
            videoPath,
            audioPath: existsSync(audioPath) ? audioPath : null,
            skipFrames,
            frameCount,
            format,
            gifHeight: GIF_HEIGHTS.includes(request.gifHeight) ? request.gifHeight : DEFAULT_SETTINGS.gifHeight,
            outputPath: join(jobDirectory, `clip.${format}`),
            job,
            onProgress: (fraction) => sendProgress(sender, { stage: "encoding", fraction }),
        };
        await encodeWithFfmpeg(encodeOptions);

        let compressed = false;
        if (!isGif && request.limitSize && statSync(encodeOptions.outputPath).size > CLIP_SIZE_LIMIT_BYTES) {
            sendProgress(sender, { stage: "compressing", fraction: 0 });
            await compressToLimit(
                { ...encodeOptions, onProgress: (fraction) => sendProgress(sender, { stage: "compressing", fraction }) },
                CLIP_SIZE_LIMIT_BYTES,
                join(jobDirectory, "x264-pass"),
            );
            compressed = true;
        }

        const outputPath = getUniqueOutputPath(request.outputFolder, sanitizeFileName(request.fileName), format);
        copyFileSync(encodeOptions.outputPath, outputPath);
        return { ok: true, outputPath, droppedFrames, sizeBytes: statSync(outputPath).size, compressed };
    } catch (error) {
        if (error instanceof ExportCanceled || job.canceled) {
            return { ok: false, error: "Export canceled.", canceled: true };
        }
        const message = error instanceof Error ? error.message : String(error);
        const [first, ...rest] = message.split("\n");
        return { ok: false, error: first, detail: rest.join("\n") || undefined };
    } finally {
        activeJob = null;
        rmSync(jobDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
}

// ---------------------------------------------------------------------------
// IPC

const FILE_FILTERS: Record<ClipFileKind, { title: string; filters: Electron.FileFilter[] }> = {
    dolphin: { title: "Choose Slippi playback Dolphin", filters: [{ name: "Slippi Dolphin", extensions: ["exe"] }] },
    iso: { title: "Choose Melee ISO", filters: [{ name: "GameCube images", extensions: ["iso", "gcm", "ciso", "gcz", "rvz"] }] },
    ffmpeg: { title: "Choose ffmpeg.exe", filters: [{ name: "ffmpeg", extensions: ["exe"] }] },
};

export function registerClipHandlers(): void {
    ipcMain.handle("clip:get-settings", (): ClipEnvironment => getEnvironment());

    ipcMain.handle("clip:save-settings", (_event, settings: ClipSettings): ClipEnvironment => {
        writeStoredSettings(settings);
        return getEnvironment();
    });

    ipcMain.handle("clip:choose-file", async (_event, kind: ClipFileKind, current: string | null): Promise<string | null> => {
        const { title, filters } = FILE_FILTERS[kind];
        const result = await dialog.showOpenDialog({
            title,
            defaultPath: current ?? undefined,
            properties: ["openFile"],
            filters,
        });
        return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
    });

    ipcMain.handle("clip:choose-folder", async (_event, current: string | null): Promise<string | null> => {
        const result = await dialog.showOpenDialog({
            title: "Choose clip output folder",
            defaultPath: current ?? undefined,
            properties: ["openDirectory", "createDirectory"],
        });
        return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
    });

    ipcMain.handle("clip:export", (event, request: ClipExportRequest) => exportClip(event.sender, request));

    ipcMain.handle("clip:cancel", (): void => {
        if (activeJob) {
            activeJob.canceled = true;
            activeJob.child?.kill();
        }
    });

    ipcMain.handle("clip:show-in-folder", (_event, path: string): void => {
        shell.showItemInFolder(path);
    });
}
