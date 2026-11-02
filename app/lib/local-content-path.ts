import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Map public /content and /content2 URLs onto local IIS media roots.
 * Next cannot open cinema.af from the host itself (hairpin).
 */
export function resolveLocalPublicMediaPath(url: string): string | null {
  let pathname = "";

  try {
    const parsed = new URL(url);
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    if (url.startsWith("/")) {
      pathname = decodeURIComponent(url.split("?")[0] ?? url);
    } else {
      return null;
    }
  }

  const mappings: Array<{ prefix: string; root: string }> = [
    {
      prefix: "/content2",
      root: (
        process.env.CINEMA_CONTENT2_STORAGE_ROOT ||
        (process.platform === "win32" ? "E:\\content" : "")
      ).trim(),
    },
    {
      prefix: "/content",
      root: (
        process.env.CINEMA_CONTENT_STORAGE_ROOT ||
        (process.platform === "win32" ? "D:\\content" : "")
      ).trim(),
    },
  ];

  for (const mapping of mappings) {
    if (!mapping.root) {
      continue;
    }

    if (pathname !== mapping.prefix && !pathname.startsWith(`${mapping.prefix}/`)) {
      continue;
    }

    const relative = pathname.slice(mapping.prefix.length).replace(/^\/+/, "");
    const absolute = path.resolve(mapping.root, relative);
    const normalizedRoot = path.resolve(mapping.root).toLowerCase();
    const normalizedAbsolute = absolute.toLowerCase();

    if (
      normalizedAbsolute !== normalizedRoot &&
      !normalizedAbsolute.startsWith(`${normalizedRoot}${path.sep}`)
    ) {
      return null;
    }

    return absolute;
  }

  return null;
}

export async function readLocalPublicMediaText(url: string): Promise<string | null> {
  const localPath = resolveLocalPublicMediaPath(url);

  if (!localPath) {
    return null;
  }

  try {
    return await readFile(localPath, "utf8");
  } catch {
    return null;
  }
}
