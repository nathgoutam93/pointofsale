import { apiErrorMessage, apiFetch } from "./api";

/** Saves a downloaded answer as a file, named as the server says (or `fallbackName`). */
export async function saveAnswer(path: string, fallbackName: string) {
  const res = await apiFetch(path);
  if (!res.ok) throw new Error(apiErrorMessage(await res.json().catch(() => null), "The download failed."));
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}
