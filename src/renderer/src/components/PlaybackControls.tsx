import { useEffect, useState, type KeyboardEvent } from "react";
import { ChevronFirst, ChevronLast, Film, Focus, Maximize, Pause, Play, Save, StepBack, StepForward, X } from "lucide-react";
import type { Playback } from "../hooks/usePlayback";
import type { CameraMode } from "../lib/camera";
import { formatGameTimer } from "../lib/format";

const SPEEDS = [0.25, 0.5, 1, 2];

// Clip start/end marks in viewer frames; null when unset.
export interface ClipMarks {
    in: number | null;
    out: number | null;
}

// Chromium's default range thumb width, so marks line up with the thumb's centre.
const SEEK_THUMB_WIDTH = 16;

function getSeekPosition(frame: number, firstFrame: number, lastFrame: number): string {
    const fraction = lastFrame > firstFrame ? (frame - firstFrame) / (lastFrame - firstFrame) : 0;
    return `calc(${SEEK_THUMB_WIDTH / 2}px + (100% - ${SEEK_THUMB_WIDTH}px) * ${fraction})`;
}

interface PlaybackControlsProps {
    playback: Playback;
    firstFrame: number;
    lastFrame: number;
    startingTimerSeconds: number | null;
    cameraMode: CameraMode;
    onToggleCameraMode: () => void;
    clipMarks: ClipMarks;
    onMarkIn: () => void;
    onMarkOut: () => void;
    onClearMarks: () => void;
    onExportClip: () => void;
    canExportSavestate: boolean;
    onExportSavestate: () => void;
}

export function PlaybackControls({
    playback,
    firstFrame,
    lastFrame,
    startingTimerSeconds,
    cameraMode,
    onToggleCameraMode,
    clipMarks,
    onMarkIn,
    onMarkOut,
    onClearMarks,
    onExportClip,
    canExportSavestate,
    onExportSavestate,
}: PlaybackControlsProps) {
    const { frame, isPlaying, speed, seek, step, togglePlay, setSpeed } = playback;
    const [frameDraft, setFrameDraft] = useState(String(frame));

    useEffect(() => {
        setFrameDraft(String(frame));
    }, [frame]);

    const commitFrameDraft = () => {
        const parsed = Number.parseInt(frameDraft, 10);
        if (Number.isNaN(parsed)) {
            setFrameDraft(String(frame));
            return;
        }
        seek(parsed);
        // seek() clamps; show the clamped value even if the frame didn't change.
        setFrameDraft(String(Math.min(lastFrame, Math.max(firstFrame, parsed))));
    };

    const handleFrameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Enter") {
            commitFrameDraft();
            event.currentTarget.blur();
        } else if (event.key === "Escape") {
            // Not blurring here: onBlur would commit the stale draft before the reset lands.
            setFrameDraft(String(frame));
        }
    };

    return (
        <div className="playback-controls">
            <div className="seek-wrapper">
                {clipMarks.in !== null && clipMarks.out !== null && (
                    <div
                        className="clip-range"
                        style={{
                            left: getSeekPosition(clipMarks.in, firstFrame, lastFrame),
                            width: `calc(${getSeekPosition(clipMarks.out, firstFrame, lastFrame)} - ${getSeekPosition(clipMarks.in, firstFrame, lastFrame)})`,
                        }}
                    />
                )}
                {clipMarks.in !== null && (
                    <div className="clip-mark" style={{ left: getSeekPosition(clipMarks.in, firstFrame, lastFrame) }} />
                )}
                {clipMarks.out !== null && (
                    <div className="clip-mark" style={{ left: getSeekPosition(clipMarks.out, firstFrame, lastFrame) }} />
                )}
                <input
                    className="seek-bar"
                    type="range"
                    min={firstFrame}
                    max={lastFrame}
                    step={1}
                    value={frame}
                    onChange={(event) => seek(Number(event.target.value))}
                    aria-label="Seek"
                />
            </div>
            <div className="controls-row">
                <div className="button-group">
                    <button onClick={() => seek(firstFrame)} title="First frame (Home)">
                        <ChevronFirst size={18} />
                    </button>
                    <button onClick={() => step(-1)} title="Previous frame (←, Shift+← for 10)">
                        <StepBack size={18} />
                    </button>
                    <button className="play-button" onClick={togglePlay} title="Play / pause (Space)">
                        {isPlaying ? <Pause size={20} /> : <Play size={20} />}
                    </button>
                    <button onClick={() => step(1)} title="Next frame (→, Shift+→ for 10)">
                        <StepForward size={18} />
                    </button>
                    <button onClick={() => seek(lastFrame)} title="Last frame (End)">
                        <ChevronLast size={18} />
                    </button>
                </div>

                <label className="frame-readout">
                    Frame
                    <input
                        className="frame-input"
                        type="text"
                        inputMode="numeric"
                        value={frameDraft}
                        onChange={(event) => setFrameDraft(event.target.value)}
                        onBlur={commitFrameDraft}
                        onKeyDown={handleFrameKeyDown}
                        aria-label="Current frame"
                    />
                    <span className="frame-total">/ {lastFrame}</span>
                </label>

                <span className="game-timer" title="In-game timer">
                    {formatGameTimer(frame, startingTimerSeconds)}
                </span>

                <div className="speed-group" role="group" aria-label="Playback speed">
                    {SPEEDS.map((option) => (
                        <button
                            key={option}
                            className={option === speed ? "active" : undefined}
                            onClick={() => setSpeed(option)}
                        >
                            {option}×
                        </button>
                    ))}
                </div>

                <button
                    className="camera-toggle"
                    onClick={onToggleCameraMode}
                    title={
                        cameraMode === "follow"
                            ? "Camera follows the action. Click for the whole stage (C)"
                            : "Showing the whole stage. Click to follow the action (C)"
                    }
                >
                    {cameraMode === "follow" ? <Focus size={16} /> : <Maximize size={16} />}
                    {cameraMode === "follow" ? "Follow" : "Full stage"}
                </button>

                <div className="button-group clip-group">
                    <button
                        className={clipMarks.in !== null ? "marked" : undefined}
                        onClick={onMarkIn}
                        title={
                            clipMarks.in !== null
                                ? `Clip start: frame ${clipMarks.in}. Click to move it here (I)`
                                : "Mark the clip start at this frame (I)"
                        }
                    >
                        In
                    </button>
                    <button
                        className={clipMarks.out !== null ? "marked" : undefined}
                        onClick={onMarkOut}
                        title={
                            clipMarks.out !== null
                                ? `Clip end: frame ${clipMarks.out}. Click to move it here (O)`
                                : "Mark the clip end at this frame (O)"
                        }
                    >
                        Out
                    </button>
                    {(clipMarks.in !== null || clipMarks.out !== null) && (
                        <button onClick={onClearMarks} title="Clear clip marks (X)" aria-label="Clear clip marks">
                            <X size={14} />
                        </button>
                    )}
                    <button onClick={onExportClip} title="Export an MP4 or GIF clip rendered by Slippi Dolphin">
                        <Film size={16} />
                        Clip
                    </button>
                </div>

                <button
                    className="savestate-button"
                    onClick={onExportSavestate}
                    disabled={!canExportSavestate}
                    title={
                        canExportSavestate
                            ? "Export a Training Mode savestate at this frame (Melee-Improover)"
                            : "Savestate export only supports two-player games"
                    }
                >
                    <Save size={16} />
                    Savestate
                </button>
            </div>
        </div>
    );
}
