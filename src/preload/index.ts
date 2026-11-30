import { contextBridge, ipcRenderer, webUtils } from "electron";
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

contextBridge.exposeInMainWorld("api", {
    getInitialReplayPath: (): Promise<string | null> => ipcRenderer.invoke("replay:initial-path"),
    openReplayDialog: (): Promise<string | null> => ipcRenderer.invoke("replay:open"),
    loadReplay: (filePath: string): Promise<LoadReplayResult> =>
        ipcRenderer.invoke("replay:load", filePath),
    getPathForFile: (file: File): string => webUtils.getPathForFile(file),
    loadAnimationZip: (zipName: string): Promise<Uint8Array | null> =>
        ipcRenderer.invoke("animations:load", zipName),
    getSavestateSettings: (): Promise<SavestateEnvironment> => ipcRenderer.invoke("savestate:get-settings"),
    saveSavestateSettings: (settings: SavestateSettings): Promise<void> =>
        ipcRenderer.invoke("savestate:save-settings", settings),
    chooseExportFolder: (currentFolder: string | null): Promise<string | null> =>
        ipcRenderer.invoke("savestate:choose-folder", currentFolder),
    exportSavestate: (request: SavestateExportRequest): Promise<SavestateExportResult> =>
        ipcRenderer.invoke("savestate:export", request),
    loadStadiumCollision: (): Promise<StadiumCollision | null> => ipcRenderer.invoke("stadium:load"),
    getDefaultLibraryFolder: (): Promise<string> => ipcRenderer.invoke("library:default-folder"),
    listDirectory: (directoryPath: string, offset: number, limit: number): Promise<DirectoryListing> =>
        ipcRenderer.invoke("library:list", directoryPath, offset, limit),
    searchFolder: (folderPath: string, query: string, offset: number, limit: number): Promise<FolderSearchResponse> =>
        ipcRenderer.invoke("library:search", folderPath, query, offset, limit),
    chooseLibraryFolder: (currentFolder: string | null): Promise<string | null> =>
        ipcRenderer.invoke("library:choose-folder", currentFolder),
    getClipSettings: (): Promise<ClipEnvironment> => ipcRenderer.invoke("clip:get-settings"),
    saveClipSettings: (settings: ClipSettings): Promise<ClipEnvironment> =>
        ipcRenderer.invoke("clip:save-settings", settings),
    chooseClipFile: (kind: ClipFileKind, current: string | null): Promise<string | null> =>
        ipcRenderer.invoke("clip:choose-file", kind, current),
    chooseClipFolder: (current: string | null): Promise<string | null> =>
        ipcRenderer.invoke("clip:choose-folder", current),
    exportClip: (request: ClipExportRequest): Promise<ClipExportResult> => ipcRenderer.invoke("clip:export", request),
    cancelClipExport: (): Promise<void> => ipcRenderer.invoke("clip:cancel"),
    showClipInFolder: (path: string): Promise<void> => ipcRenderer.invoke("clip:show-in-folder", path),
    onClipProgress: (callback: (progress: ClipProgress) => void): (() => void) => {
        const listener = (_event: Electron.IpcRendererEvent, progress: ClipProgress) => callback(progress);
        ipcRenderer.on("clip:progress", listener);
        return () => {
            ipcRenderer.removeListener("clip:progress", listener);
        };
    },
});
