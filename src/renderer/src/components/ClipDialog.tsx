import { useEffect, useState } from "react";
import { Film, FolderOpen, Loader2, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import type {
    ClipEnvironment,
    ClipFileKind,
    ClipFormat,
    ClipProgress,
    ClipResolution,
    ClipSettings,
    GifHeight,
    ReplayData,
} from "../../../shared/types";
import { CLIP_SIZE_LIMIT_BYTES } from "../../../shared/types";
import { FRAMES_PER_SECOND } from "../lib/format";
import type { ClipMarks } from "./PlaybackControls";

const DEFAULT_CLIP_FRAMES = 360;
const LONG_CLIP_FRAMES = 2 * 60 * FRAMES_PER_SECOND;
const GIF_LONG_CLIP_FRAMES = 10 * FRAMES_PER_SECOND;

const RESOLUTIONS: Array<{ value: ClipResolution; label: string }> = [
    { value: 1, label: "1x native (642×528)" },
    { value: 2, label: "2x (1284×1056)" },
    { value: 3, label: "3x (1926×1584)" },
];

const GIF_HEIGHTS: Array<{ value: GifHeight; label: string }> = [
    { value: 264, label: "Small (320×264)" },
    { value: 360, label: "Medium (438×360)" },
    { value: 528, label: "Native (642×528)" },
];

const PATH_ROWS: Array<{ kind: ClipFileKind; key: keyof ClipSettings; label: string }> = [
    { kind: "dolphin", key: "dolphinPath", label: "Slippi playback Dolphin" },
    { kind: "iso", key: "isoPath", label: "Melee ISO" },
    { kind: "ffmpeg", key: "ffmpegPath", label: "ffmpeg" },
];

interface ClipDialogProps {
    replay: ReplayData;
    currentFrame: number;
    marks: ClipMarks;
    onClose: () => void;
}

function getDefaultRange(replay: ReplayData, currentFrame: number, marks: ClipMarks) {
    const start = marks.in ?? (marks.out !== null ? Math.max(replay.firstFrame, marks.out - DEFAULT_CLIP_FRAMES + 1) : currentFrame);
    const end = marks.out ?? Math.min(replay.lastFrame, start + DEFAULT_CLIP_FRAMES - 1);
    return { start, end };
}

// e.g. "ABC#123 (Fox) vs DEF#456 (Marth) - Battlefield - 1200-1559"
function getClipFileName(replay: ReplayData, start: number, end: number): string {
    const players = [...replay.players]
        .sort((first, second) => first.port - second.port)
        .map((player) => {
            const name = player.connectCode || player.displayName;
            return name ? `${name} (${player.characterName})` : player.characterName;
        })
        .join(" vs ");
    return `${players} - ${replay.stageName} - ${start}-${end}`;
}

function formatMegabytes(bytes: number): string {
    return `${Number((bytes / 1_000_000).toFixed(1))} MB`;
}

function describeProgress(progress: ClipProgress | null, endFrame: number, format: ClipFormat): string {
    if (!progress || progress.stage === "preparing") {
        return "Starting Dolphin…";
    }
    if (progress.stage === "rendering") {
        return progress.fraction > 0 && progress.frame !== undefined
            ? `Rendering frame ${progress.frame} / ${endFrame}`
            : "Loading the replay in Dolphin…";
    }
    if (progress.stage === "compressing") {
        return `Over ${formatMegabytes(CLIP_SIZE_LIMIT_BYTES)}, compressing ${Math.round(progress.fraction * 100)}%`;
    }
    return `Encoding ${format.toUpperCase()} ${Math.round(progress.fraction * 100)}%`;
}

export function ClipDialog({ replay, currentFrame, marks, onClose }: ClipDialogProps) {
    const [defaultRange] = useState(() => getDefaultRange(replay, currentFrame, marks));
    const [environment, setEnvironment] = useState<ClipEnvironment | null>(null);
    const [settings, setSettings] = useState<ClipSettings | null>(null);
    const [startText, setStartText] = useState(String(defaultRange.start));
    const [endText, setEndText] = useState(String(defaultRange.end));
    const [isExporting, setIsExporting] = useState(false);
    const [progress, setProgress] = useState<ClipProgress | null>(null);

    useEffect(() => {
        window.api
            .getClipSettings()
            .then((loaded) => {
                setEnvironment(loaded);
                setSettings(loaded.settings);
            })
            .catch((error: unknown) => {
                const message = error instanceof Error ? error.message : String(error);
                toast.error("Couldn't load clip settings", { description: message });
            });
    }, []);

    useEffect(() => window.api.onClipProgress(setProgress), []);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !isExporting) {
                onClose();
            }
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [isExporting, onClose]);

    const start = Number.parseInt(startText, 10);
    const end = Number.parseInt(endText, 10);
    const isStartValid = Number.isInteger(start) && start >= replay.firstFrame && start <= replay.lastFrame;
    const isEndValid = Number.isInteger(end) && end >= replay.firstFrame && end <= replay.lastFrame;
    const frameCount = isStartValid && isEndValid ? end - start + 1 : 0;
    const format = settings?.format ?? "mp4";

    let blockingReason: string | null = null;
    if (!environment || !settings) {
        blockingReason = "Loading settings…";
    } else if (!isStartValid || !isEndValid) {
        blockingReason = `Frames must be between ${replay.firstFrame} and ${replay.lastFrame}.`;
    } else if (end <= start) {
        blockingReason = "The end frame must be after the start frame.";
    } else if (environment.problems.length > 0) {
        blockingReason = "Fix the missing items above.";
    } else if (!settings.outputFolder) {
        blockingReason = "Choose an output folder.";
    }

    // Saving re-checks the paths, so the warnings update straight away.
    const updateSettings = async (changes: Partial<ClipSettings>) => {
        if (!settings) {
            return;
        }
        const next = { ...settings, ...changes };
        setSettings(next);
        try {
            setEnvironment(await window.api.saveClipSettings(next));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            toast.error("Couldn't save clip settings", { description: message });
        }
    };

    const chooseFile = async (kind: ClipFileKind, key: keyof ClipSettings) => {
        const current = settings?.[key];
        const chosen = await window.api.chooseClipFile(kind, typeof current === "string" ? current : null);
        if (chosen) {
            await updateSettings({ [key]: chosen });
        }
    };

    const chooseOutputFolder = async () => {
        const chosen = await window.api.chooseClipFolder(settings?.outputFolder ?? null);
        if (chosen) {
            await updateSettings({ outputFolder: chosen });
        }
    };

    const handleExport = async () => {
        if (blockingReason || !settings?.outputFolder) {
            return;
        }
        setIsExporting(true);
        setProgress(null);
        try {
            const result = await window.api.exportClip({
                slpPath: replay.filePath,
                startFrame: start,
                endFrame: end,
                format: settings.format,
                resolution: settings.resolution,
                limitSize: settings.limitSize,
                gifHeight: settings.gifHeight,
                outputFolder: settings.outputFolder,
                fileName: getClipFileName(replay, start, end),
            });
            if (result.ok) {
                const fileName = result.outputPath.split(/[\\/]/).pop();
                const dropped = result.droppedFrames ?? 0;
                const notes = [
                    result.compressed
                        ? `${formatMegabytes(result.sizeBytes)}, compressed to fit ${formatMegabytes(CLIP_SIZE_LIMIT_BYTES)}.`
                        : `${formatMegabytes(result.sizeBytes)}.`,
                ];
                if (dropped > 0) {
                    notes.push(`Dolphin skipped ${dropped} frame${dropped === 1 ? "" : "s"}; they were filled with the previous frame.`);
                }
                toast.success(`Saved ${fileName}`, {
                    description: notes.join(" "),
                    action: { label: "Show in folder", onClick: () => window.api.showClipInFolder(result.outputPath) },
                    duration: 10_000,
                });
                onClose();
            } else if (result.canceled) {
                toast("Clip export canceled");
            } else {
                toast.error("Clip export failed", { description: result.error });
                if (result.detail) {
                    console.warn("clip export:", result.detail);
                }
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            toast.error("Clip export failed", { description: message });
        } finally {
            setIsExporting(false);
            setProgress(null);
        }
    };

    return (
        <div className="modal-backdrop" onMouseDown={() => !isExporting && onClose()}>
            <div
                className="modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="clip-title"
                onMouseDown={(event) => event.stopPropagation()}
            >
                <div className="modal-header">
                    <h2 id="clip-title">Export clip</h2>
                    <button className="icon-button" onClick={onClose} disabled={isExporting} aria-label="Close">
                        <X size={16} />
                    </button>
                </div>

                <div className="modal-body">
                    <div className="field-row">
                        <label className="field">
                            <span className="field-label">Start frame</span>
                            <input
                                type="text"
                                inputMode="numeric"
                                value={startText}
                                disabled={isExporting}
                                onChange={(event) => setStartText(event.target.value)}
                            />
                        </label>
                        <label className="field">
                            <span className="field-label">End frame</span>
                            <input
                                type="text"
                                inputMode="numeric"
                                value={endText}
                                disabled={isExporting}
                                onChange={(event) => setEndText(event.target.value)}
                            />
                        </label>
                    </div>
                    <span className="field-hint">
                        {frameCount > 1
                            ? `${frameCount} frames · ${(frameCount / FRAMES_PER_SECOND).toFixed(2)} s`
                            : "Mark a range with I and O on the seek bar, or type the frames."}
                    </span>
                    {frameCount > LONG_CLIP_FRAMES && (
                        <div className="notice warning">
                            <TriangleAlert size={16} />
                            <span>Long clips take a while to render and make large files.</span>
                        </div>
                    )}

                    <div className="field-row">
                        <label className="field">
                            <span className="field-label">Format</span>
                            <select
                                value={format}
                                disabled={!settings || isExporting}
                                onChange={(event) => updateSettings({ format: event.target.value as ClipFormat })}
                            >
                                <option value="mp4">MP4 (with audio)</option>
                                <option value="gif">GIF (no audio, 50 fps)</option>
                            </select>
                        </label>
                        {format === "gif" ? (
                            <label className="field">
                                <span className="field-label">Size</span>
                                <select
                                    value={settings?.gifHeight ?? 360}
                                    disabled={!settings || isExporting}
                                    onChange={(event) => updateSettings({ gifHeight: Number(event.target.value) as GifHeight })}
                                >
                                    {GIF_HEIGHTS.map((option) => (
                                        <option key={option.value} value={option.value}>
                                            {option.label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        ) : (
                            <label className="field">
                                <span className="field-label">Resolution</span>
                                <select
                                    value={settings?.resolution ?? 2}
                                    disabled={!settings || isExporting}
                                    onChange={(event) => updateSettings({ resolution: Number(event.target.value) as ClipResolution })}
                                >
                                    {RESOLUTIONS.map((option) => (
                                        <option key={option.value} value={option.value}>
                                            {option.label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}
                    </div>
                    {format === "mp4" && (
                        <label className="checkbox-field">
                            <input
                                type="checkbox"
                                checked={settings?.limitSize ?? false}
                                disabled={!settings || isExporting}
                                onChange={(event) => updateSettings({ limitSize: event.target.checked })}
                            />
                            <span>
                                Keep under {formatMegabytes(CLIP_SIZE_LIMIT_BYTES)}
                                <span className="field-hint">
                                    {" "}
                                    · re-encodes only if needed; longer clips are scaled down
                                </span>
                            </span>
                        </label>
                    )}
                    {format === "gif" && frameCount > GIF_LONG_CLIP_FRAMES && (
                        <div className="notice warning">
                            <TriangleAlert size={16} />
                            <span>GIFs get large fast; clips over 10 seconds can be tens of megabytes.</span>
                        </div>
                    )}

                    {PATH_ROWS.map(({ kind, key, label }) => {
                        const value = settings?.[key];
                        return (
                            <div className="field" key={kind}>
                                <span className="field-label">{label}</span>
                                <div className="folder-row">
                                    <span className="folder-path" title={typeof value === "string" ? value : undefined}>
                                        {typeof value === "string" ? value : "Not found"}
                                    </span>
                                    <button onClick={() => chooseFile(kind, key)} disabled={!settings || isExporting}>
                                        <FolderOpen size={14} />
                                        Browse
                                    </button>
                                </div>
                            </div>
                        );
                    })}

                    <div className="field">
                        <span className="field-label">Output folder</span>
                        <div className="folder-row">
                            <span className="folder-path" title={settings?.outputFolder ?? undefined}>
                                {settings?.outputFolder ?? "Not set"}
                            </span>
                            <button onClick={chooseOutputFolder} disabled={!settings || isExporting}>
                                <FolderOpen size={14} />
                                Browse
                            </button>
                        </div>
                    </div>

                    {environment?.problems.map((problem) => (
                        <div className="notice warning" key={problem}>
                            <TriangleAlert size={16} />
                            <span>{problem}</span>
                        </div>
                    ))}

                    {isExporting && (
                        <div className="clip-progress">
                            <div className="clip-progress-label">
                                <Loader2 size={14} className="spin" />
                                {describeProgress(progress, end, format)}
                            </div>
                            <div className="clip-progress-track">
                                <div className="clip-progress-fill" style={{ width: `${Math.round((progress?.fraction ?? 0) * 100)}%` }} />
                            </div>
                            <span className="field-hint">
                                A Dolphin window may appear while the clip renders; leave it open.
                            </span>
                        </div>
                    )}
                </div>

                <div className="modal-footer">
                    <span className="field-hint">{isExporting ? null : blockingReason}</span>
                    {isExporting ? (
                        <button onClick={() => window.api.cancelClipExport()}>Cancel export</button>
                    ) : (
                        <button onClick={onClose}>Cancel</button>
                    )}
                    <button className="primary" onClick={handleExport} disabled={isExporting || blockingReason !== null}>
                        {isExporting ? <Loader2 size={16} className="spin" /> : <Film size={16} />}
                        Export
                    </button>
                </div>
            </div>
        </div>
    );
}
