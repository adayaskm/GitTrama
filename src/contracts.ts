export type Change = {
  path: string
  originalPath?: string
  index: string
  worktree: string
  kind: 'tracked' | 'untracked' | 'conflict'
}

export type Repository = {
  path: string
  gitDir: string
  commonDir: string
  name: string
  kind: 'worktree' | 'linked-worktree' | 'bare'
  branch: string | null
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  changes: Change[]
}

export type Recent = Pick<Repository, 'path' | 'name' | 'kind'>

export type Ref = { name: string; short: string; oid: string; upstream: string | null; type: 'local' | 'remote' | 'tag' }
export type Commit = { oid: string; parents: string[]; author: string; email?: string; date: string; subject: string }
export type BlameLine = { line: number; oid: string; author: string; date: string; summary: string; content: string }
export type RangeCommit = { oid: string; subject: string; message: string; merge: boolean }
export type SearchMode = 'message' | 'author' | 'hash' | 'content'
export type RebaseStep = { oid: string; action: 'pick' | 'reword' | 'squash' | 'fixup' | 'drop'; message?: string }
export type UndoState = { undo: string | null; redo: string | null }
export type Stash = { key: string; oid: string; subject: string }
export type Worktree = { path: string; branch: string | null; head: string | null; locked: boolean; bare: boolean }
export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert'
export type Overview = { refs: Ref[]; remotes: string[]; stashes: Stash[]; worktrees: Worktree[]; operation: Operation | null }
export type HistoryPage = { commits: Commit[]; more: boolean }
export type DiffQuery =
  | { source: 'index' | 'worktree'; path: string }
  | { source: 'commit'; oid: string }
  | { source: 'fileCommit'; oid: string; path: string }
  | { source: 'review'; remote: string; oid: string; base: string; baseOid: string | null }
  | { source: 'conflict'; path: string; side: 'base' | 'ours' | 'theirs' | 'working' }
export type Action =
  | { type: 'switch'; branch: string; stash?: boolean }
  | { type: 'create' | 'merge' | 'rebase'; branch: string }
  | { type: 'rename'; from: string; to: string }
  | { type: 'stage' | 'unstage'; path: string }
  | { type: 'resolve'; path: string; side: 'ours' | 'theirs' | 'edited' }
  | { type: 'editConflict'; path: string; expected: string; content: string }
  | { type: 'commit'; message: string; amend?: boolean }
  | { type: 'stashSave'; message: string }
  | { type: 'discard'; path: string }
  | { type: 'hunk'; path: string; mode: 'stage' | 'unstage' | 'discard'; index: number; hunk: string; lines?: number[] }
  | { type: 'stageAll' | 'unstageAll' | 'optimize' }
  | { type: 'deleteBranch'; branch: string; force?: boolean }
  | { type: 'track'; remoteBranch: string; stash?: boolean }
  | { type: 'tag'; name: string; oid: string }
  | { type: 'branchAt'; branch: string; oid: string }
  | { type: 'deleteRemoteBranch'; remoteBranch: string }
  | { type: 'deleteTag'; name: string }
  | { type: 'reset'; oid: string; mode: 'soft' | 'mixed' | 'hard' }
  | { type: 'revert'; oid: string }
  | { type: 'interactiveRebase'; base: string; steps: RebaseStep[] }
  | { type: 'fetch' | 'pull' | 'push'; remote: string }
  | { type: 'cherryPick'; oid: string }
  | { type: 'operation'; operation: Operation; step: 'continue' | 'skip' | 'abort' }
  | { type: 'stashApply' | 'stashPop' | 'stashDrop'; oid: string }
  | { type: 'worktreeAdd'; branch: string }
  | { type: 'worktreeOpen' | 'worktreeRemove'; path: string }
export type RemoteProgress = { action: 'fetch' | 'pull' | 'push' | 'clone'; line: string }
// dirty: a ação parou porque alterações locais seriam sobrescritas.
export type ActionResult ={ repository: Repository; message?: string; dirty?: boolean }
export type Provider = 'github' | 'gitlab'
export type ReviewRemote = { remote: string; provider: Provider; project: string; connected: boolean }
export type Review = { number: number; title: string; author: string; head: string; base: string; oid: string | null; baseOid: string | null }
export type ReviewDraft = { title: string; body: string; head: string; base: string }

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; untrusted?: string }

export interface MarcoApi {
  initial(): Promise<{ recent: Recent[]; active: Result<Repository> | null }>
  browse(): Promise<Result<Repository> | null>
  openRecent(path: string): Promise<Result<Repository>>
  refresh(): Promise<Result<Repository>>
  overview(repo: string): Promise<Result<Overview>>
  history(repo: string, offset: number, tips?: string[]): Promise<Result<HistoryPage & { tips: string[] }>>
  diff(repo: string, query: DiffQuery): Promise<Result<string>>
  act(repo: string, action: Action): Promise<Result<ActionResult> | null>
  reviewRemotes(repo: string): Promise<Result<ReviewRemote[]>>
  reviewConnect(repo: string, remote: string, token: string): Promise<Result<boolean>>
  reviewDisconnect(repo: string, remote: string): Promise<Result<boolean>>
  reviewList(repo: string, remote: string, page: number): Promise<Result<{ items: Review[]; more: boolean }>>
  reviewCreate(repo: string, remote: string, draft: ReviewDraft): Promise<Result<Review>>
  reviewOpen(repo: string, remote: string, number: number): Promise<Result<boolean>>
  onChanged(listener: (kind: 'files' | 'refs') => void): () => void
  onProgress(listener: (progress: RemoteProgress | null) => void): () => void
  cancel(): Promise<boolean>
  trust(directory: string): Promise<Result<Repository>>
  clone(url: string, folder: string): Promise<Result<Repository> | null>
  init(): Promise<Result<Repository> | null>
  files(repo: string): Promise<Result<string[]>>
  fileLog(repo: string, path: string): Promise<Result<Commit[]>>
  blame(repo: string, path: string, revision: string | null): Promise<Result<BlameLine[]>>
  search(repo: string, query: string, mode: SearchMode): Promise<Result<Commit[]>>
  commitRange(repo: string, base: string): Promise<Result<RangeCommit[]>>
  undoState(repo: string): Promise<UndoState>
  undo(repo: string, direction: 'undo' | 'redo'): Promise<Result<ActionResult>>
}
