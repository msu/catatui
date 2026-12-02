// The types of window.catchat, the bridge in preload.cjs. Keep the two files the same.
// preload.cjs stays JavaScript: the sandboxed preload does not strip TypeScript types.
// The IPC payloads are `any` for now. main.ts has the handlers.

type Unsubscribe = () => void;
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
  onCloneProgress: On;
  openPath(path: string): void;
  // the application menu
  menuState(st: object): void;
  onMenu: On;
}

interface Window {
  catchat: CatChatBridge;
}
