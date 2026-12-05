function Suggestion({ folder }: { folder: string }) {
  return <option value={folder} />;
}

/** The folders agents already work in, offered as you type. */
export function FolderSuggestions({ id, folders }: { id: string; folders: string[] }) {
  return <datalist id={id}>{folders.map((folder) => <Suggestion key={folder} folder={folder} />)}</datalist>;
}
