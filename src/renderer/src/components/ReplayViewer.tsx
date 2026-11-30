import { useCallback, useState } from "react";
import type { ReplayData } from "../../../shared/types";
import { usePlayback } from "../hooks/usePlayback";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
import { useCharacterAnimations } from "../hooks/useCharacterAnimations";
import { useCameraMode } from "../hooks/useCameraMode";
import { StageCanvas } from "./StageCanvas";
import { PlayerHud } from "./PlayerHud";
import { PlaybackControls, type ClipMarks } from "./PlaybackControls";
import { SavestateDialog } from "./SavestateDialog";
import { ClipDialog } from "./ClipDialog";

interface ReplayViewerProps {
    replay: ReplayData;
}

type OpenDialog = "savestate" | "clip" | null;

// Keyed by file path in App, so playback state resets whenever a new replay loads.
export function ReplayViewer({ replay }: ReplayViewerProps) {
    const playback = usePlayback(replay.firstFrame, replay.lastFrame);
    const [cameraMode, toggleCameraMode] = useCameraMode();
    const [openDialog, setOpenDialog] = useState<OpenDialog>(null);
    const [clipMarks, setClipMarks] = useState<ClipMarks>({ in: null, out: null });

    const { frame, isPlaying, togglePlay } = playback;

    // A mark that would make the range empty clears the other one.
    const markIn = useCallback(() => {
        setClipMarks((marks) => ({ in: frame, out: marks.out !== null && marks.out > frame ? marks.out : null }));
    }, [frame]);
    const markOut = useCallback(() => {
        setClipMarks((marks) => ({ in: marks.in !== null && marks.in < frame ? marks.in : null, out: frame }));
    }, [frame]);
    const clearMarks = useCallback(() => setClipMarks({ in: null, out: null }), []);

    useKeyboardShortcuts({
        playback,
        firstFrame: replay.firstFrame,
        lastFrame: replay.lastFrame,
        onToggleCamera: toggleCameraMode,
        onMarkIn: markIn,
        onMarkOut: markOut,
        onClearMarks: clearMarks,
        isEnabled: openDialog === null,
    });
    const animationsByZip = useCharacterAnimations(replay.internalCharacterIds);
    const snapshot = replay.frames[frame - replay.firstFrame];

    const openDialogPaused = useCallback(
        (dialog: Exclude<OpenDialog, null>) => {
            if (isPlaying) {
                togglePlay();
            }
            setOpenDialog(dialog);
        },
        [isPlaying, togglePlay],
    );
    const closeDialog = useCallback(() => setOpenDialog(null), []);

    return (
        <div className="replay-viewer">
            <StageCanvas
                replay={replay}
                frame={frame}
                animationsByZip={animationsByZip}
                cameraMode={cameraMode}
            />
            <PlayerHud players={replay.players} snapshot={snapshot} />
            <PlaybackControls
                playback={playback}
                firstFrame={replay.firstFrame}
                lastFrame={replay.lastFrame}
                startingTimerSeconds={replay.startingTimerSeconds}
                cameraMode={cameraMode}
                onToggleCameraMode={toggleCameraMode}
                clipMarks={clipMarks}
                onMarkIn={markIn}
                onMarkOut={markOut}
                onClearMarks={clearMarks}
                onExportClip={() => openDialogPaused("clip")}
                // create_savestate_at_frame only supports two-player games.
                canExportSavestate={replay.players.length === 2}
                onExportSavestate={() => openDialogPaused("savestate")}
            />
            {openDialog === "savestate" && (
                <SavestateDialog replay={replay} initialFrame={frame} onClose={closeDialog} />
            )}
            {openDialog === "clip" && (
                <ClipDialog replay={replay} currentFrame={frame} marks={clipMarks} onClose={closeDialog} />
            )}
        </div>
    );
}
