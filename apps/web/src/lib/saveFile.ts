/** Saves a downloaded file under its name (the browser asks where, or uses Downloads). */
export function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  startDownload(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 0); // after the browser has started the download
}

/** Lets the browser download an address, straight to disk; without a name the server's is used. */
export function startDownload(url: string, name = ""): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}
