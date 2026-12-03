import { isRepairOnlyFile, relativePath, withAssetPath } from "./assetPaths";

export { relativePath };

/** Recursively collect files from a dropped directory without loading MMD runtime code. */
export async function collectFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  // The drag data store is only readable during synchronous drop dispatch.
  const fallback = Array.from(dataTransfer.files ?? []);
  const items = Array.from(dataTransfer.items ?? [], item => ({
    entry: item.webkitGetAsEntry?.(),
    file: item.getAsFile?.(),
  }));
  const files: File[] = [];

  async function walk(entry: FileSystemEntry, snapshot?: File | null): Promise<void> {
    if (entry.isFile) {
      const file = snapshot ?? await new Promise<File | null>((resolve) => {
        (entry as FileSystemFileEntry).file(resolve, () => resolve(null));
      });
      if (!file) return;
      const copy = new File([file], file.name, { type: file.type, lastModified: file.lastModified });
      files.push(withAssetPath(copy, entry.fullPath.replace(/^\//, "")));
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const readBatch = () => new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    for (let batch = await readBatch(); batch.length; batch = await readBatch()) {
      for (const child of batch) await walk(child);
    }
  }

  for (const { entry, file } of items) {
    if (entry) await walk(entry, file);
    else if (file) files.push(file);
  }
  return files.length ? files : fallback;
}

export function listMmdModels(files: readonly File[]) {
  return files.filter((file) => !isRepairOnlyFile(file) && /\.(pmx|pmd)$/i.test(file.name))
    .sort((a, b) => relativePath(a).localeCompare(relativePath(b), "zh"));
}

export function listMmdObjects(files: readonly File[]) {
  return files.filter((file) => !isRepairOnlyFile(file) && /\.(gltf|glb)$/i.test(file.name))
    .sort((a, b) => relativePath(a).localeCompare(relativePath(b), "zh"));
}

export function listMmdMotions(files: readonly File[]) {
  return files.filter((file) => !isRepairOnlyFile(file) && /\.(vmd|vpd)$/i.test(file.name))
    .sort((a, b) => relativePath(a).localeCompare(relativePath(b), "zh"));
}
