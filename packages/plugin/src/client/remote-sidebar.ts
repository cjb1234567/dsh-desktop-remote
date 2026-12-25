import type { StatusFeed } from '../status-stream.js'
import type { RemoteStatus } from './types.js'
import { storedWorkspaceSelection } from './navigation.js'

export interface BetterSidebar {
  isTabEnabled(id: string): boolean
  registerFileIcon(descriptor: { id: string; icon(): null }): () => void
}

/** Better Sidebar's editor takes over both `files` and file-resource previews.
 * Its /sidebar/* routes resolve sessions on the local machine, outside Typert.
 * Use its normal disabled-editor fallback without persisting any preferences. */
export function preferRemoteFiles(sidebar: BetterSidebar, feed: StatusFeed<RemoteStatus>): () => void {
  if (typeof sidebar.isTabEnabled !== 'function' || typeof sidebar.registerFileIcon !== 'function') return () => {}
  const original = sidebar.isTabEnabled
  let remote = false
  const enabled = (id: string) => !(remote && id === 'editor') && original.call(sidebar, id)
  // Registry changes synchronously reconcile the extension registrations.
  // An icon without names, folderNames or exts matches nothing (not a catch-all).
  let release: (() => void) | undefined
  const update = (next: boolean) => {
    if (remote === next) return
    remote = next
    if (remote) {
      sidebar.isTabEnabled = enabled
      release = sidebar.registerFileIcon({ id: 'dsh-desktop-remote:files', icon: () => null })
    } else {
      if (sidebar.isTabEnabled === enabled) sidebar.isTabEnabled = original
      release?.()
      release = undefined
    }
  }
  const sync = (next: boolean) => {
    try { update(next) } catch {
      // A different optional service implementation must not break the shared status feed.
      if (sidebar.isTabEnabled === enabled) sidebar.isTabEnabled = original
      remote = false
    }
  }
  if (!feed.getSnapshot() && storedWorkspaceSelection()) sync(true)
  const stop = feed.subscribe(status => {
    if (!status.controlUnavailable) sync(status.mode === 'remote')
  })
  return () => { stop(); sync(false) }
}
