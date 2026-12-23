// The types of window.catchat, the bridge in preload.cjs. Keep the two files the same.
// preload.cjs stays JavaScript: the sandboxed preload does not strip TypeScript types.
// The IPC payloads are `any` for now. main.ts has the handlers.

type Unsubscribe = () => void;
type DesktopUpdateOffer = { version: string; label: string; id?: string; channel?: "fast" };
type On = (fn: (data: any) => void) => Unsubscribe;

interface CatChatBridge {
  // CatChat CLI (pi RPC)
  command(cmd: object): Promise<any>;
  respond(response: object): void;
  start(): Promise<any>;
  onEvent: On;
  onStderr: On;
  onExit: On;
  // sign-in
  info(): Promise<any>;
  signInSso(): Promise<any>;
  signInCancel(): void;
  signInKey(key: string): Promise<any>;
  signOut(): Promise<any>;
  onSignInUrl: On;
  onSignInProgress: On;
  openExternal(url: string): void;
  gitHubState(): Promise<any>;
  gitHubTokenPage(): void;
  gitHubSignIn(token: string): Promise<any>;
  gitHubSignOut(): Promise<any>;
  // projects and sessions
  listProjects(): Promise<any>;
  listSessions(): Promise<any>;
  pickFolder(): Promise<any>;
  openProject(path: string, sessionPath?: string): Promise<any>;
  openInWindow(path?: string, sessionPath?: string): Promise<any>;
  onOpenSession: On;
  renameSession(path: string, title: string): Promise<any>;
  deleteSession(path: string): Promise<any>;
  redactSession(target: object): Promise<any>;
  // the side panel
  fileRead(path: string): Promise<any>;
  suggest(text: string, context?: any): Promise<any>;
  getSettings(): Promise<any>;
  setSetting(key: string, value: any): Promise<any>;
  fileUrl(path: string): Promise<any>;
  chatMenu(text: string): Promise<any>;
  newChat(): Promise<any>;
  advising(): Promise<any>;
  classes(code?: string): Promise<any>;
  classInfo(): Promise<any>;
  linkClassProject(path: string | null): Promise<any>;
  onTitlesUpdated: On;
  widgetFrame(html: string): Promise<any>;
  listFolders(path?: string): Promise<any>;
  makeFolder(parent: string, name: string): Promise<any>;
  newFile(dir: string, name: string, kind: string): Promise<any>;
  moveFile(from: string, toDir: string): Promise<any>;
  pickMoveFolder(from: string): Promise<{ dir?: string; cancelled?: boolean; error?: string }>;
  // changed files
  changedFiles(): Promise<any>;
  fileTree(): Promise<any>;
  fileView(path: string): Promise<any>;
  filePreview(path: string): Promise<any>;
  pathForFile(file: File): string;
  projectPath(full: string): Promise<any>;
  importFile(full: string, toDir: string): Promise<any>;
  fileWrite(path: string, text: string, expected?: string): Promise<any>;
  trashItem(path: string): Promise<any>;
  rollBack(path: string): Promise<any>;
  gitInit(): Promise<any>;
  gitCommit(message: string): Promise<any>;
  githubRepos(): Promise<any>;
  cloneProject(parent: string, input: string, name: string): Promise<any>;
  fileMenu(path: string, opts?: object): Promise<any>;
  onFilesChanged: On;
  // feedback
  feedbackOpen(kind: string, ts?: number, err?: object): Promise<any>;
  onAppError: On;
  feedbackSend(form: object): Promise<any>;
  // Help > Diagnostics (main.ts): the request log, the errors, and a network test.
  diagRead(): Promise<DiagData>;
  diagNetwork(model?: string): Promise<{ error?: string; api?: string; results?: { label: string; ms: number; status?: number; note?: string; error?: string }[] }>;
  diagOpenFolder(): void;
  onCloneProgress: On;
  openPath(path: string): void;
  // the application menu
  menuState(st: object): void;
  onMenu: On;
  getDesktopUpdate(): Promise<DesktopUpdateOffer | undefined>;
  openDesktopUpdate(id: string): Promise<boolean>;
  installFastUpdate(id: string): Promise<{ error?: string }>;
  onDesktopUpdate(fn: (offer: DesktopUpdateOffer | undefined) => void): Unsubscribe;
}

interface Window {
  catchat: CatChatBridge;
}

// A request record of the request log (src/catchat/diag.ts RequestRecord).
interface DiagRequest {
  id?: string; t: string; pid: number; model?: string; maxTokens?: number; contextWindow?: number; payloadKB?: number; messages?: number; status?: number;
  ttfbMs?: number; firstChunkMs?: number; firstThinkingMs?: number; firstTextMs?: number; durationMs?: number; chunks: number; maxGapMs: number;
  fields: Record<string, number>; toolCallDeltas: number; uiThinkingChars: number; uiTextChars: number; finish?: string;
  promptTokens?: number; completionTokens?: number; stopReason?: string; error?: string; live?: boolean; gapMs?: number;
}
interface DiagSample { id: string; t: string; model?: string; first: string[]; last: string[]; dropped: number }
interface DiagData { dir?: string; requests: DiagRequest[]; live: DiagRequest[]; samples?: DiagSample[]; mainErrors: { at: string; text: string }[]; crash?: string }
