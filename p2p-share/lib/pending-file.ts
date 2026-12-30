// The file a sender picked, kept in memory per room so it survives the
// client-side navigation from the home page into the room (and React
// remounts). It cannot survive a full page reload: the browser does not let
// a page keep a handle to a local file.

const files = new Map<string, File>()

export function setPendingFile(roomId: string, file: File): void {
  files.set(roomId, file)
}

export function getPendingFile(roomId: string): File | null {
  return files.get(roomId) ?? null
}

export function clearPendingFile(roomId: string): void {
  files.delete(roomId)
}
