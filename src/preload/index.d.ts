import type {
    ClipEnvironment,
    ClipExportRequest,
    ClipExportResult,
    ClipFileKind,
    ClipProgress,
    ClipSettings,
    DirectoryListing,
    FolderSearchResponse,
    LoadReplayResult,
    SavestateEnvironment,
    SavestateExportRequest,
    SavestateExportResult,
    SavestateSettings,
    StadiumCollision,
} from "../shared/types";

declare global {
    interface Window {
        api: {
            getInitialReplayPath: () => Promise<string | null>;
            openReplayDialog: () => Promise<string | null>;
            loadReplay: (filePath: string) => Promise<LoadReplayResult>;
            getPathForFile: (file: File) => string;
            loadAnimationZip: (zipName: string) => Promise<Uint8Array | null>;
            getSavestateSettings: () => Promise<SavestateEnvironment>;
            saveSavestateSettings: (settings: SavestateSettings) => Promise<void>;
            chooseExportFolder: (currentFolder: string | null) => Promise<string | null>;
            exportSavestate: (request: SavestateExportRequest) => Promise<SavestateExportResult>;
            loadStadiumCollision: () => Promise<StadiumCollision | null>;
            getDefaultLibraryFolder: () => Promise<string>;
            listDirectory: (directoryPath: string, offset: number, limit: number) => Promise<DirectoryListing>;
            searchFolder: (folderPath: string, query: string, offset: number, limit: number) => Promise<FolderSearchResponse>;
            chooseLibraryFolder: (currentFolder: string | null) => Promise<string | null>;
            getClipSettings: () => Promise<ClipEnvironment>;
            saveClipSettings: (settings: ClipSettings) => Promise<ClipEnvironment>;
            chooseClipFile: (kind: ClipFileKind, current: string | null) => Promise<string | null>;
            chooseClipFolder: (current: string | null) => Promise<string | null>;
            exportClip: (request: ClipExportRequest) => Promise<ClipExportResult>;
            cancelClipExport: () => Promise<void>;
            showClipInFolder: (path: string) => Promise<void>;
            onClipProgress: (callback: (progress: ClipProgress) => void) => () => void;
        };
    }
}

export {};
