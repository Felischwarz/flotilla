function Suggestion({ folder }: { folder: string }) {
  return <option value={folder} />;
}

export function FolderSuggestions({ id, folders }: { id: string; folders: string[] }) {
  return <datalist id={id}>{folders.map((folder) => <Suggestion key={folder} folder={folder} />)}</datalist>;
}
