export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  assetPriority?: number;
  assetName: string | null;
  downloadUrl: string | null;
  assetSha256: string | null;
  assetSize: number | null;
  installKind: string;
  notesSummary: string;
}

// Native responses and cached snapshots can reach the webviews out of order.
function priority(info: UpdateInfo): number {
  if (!info.downloadUrl) return 0;
  return info.assetPriority ?? (info.assetName?.endsWith('.dmg') ? 1 : 3);
}

export function preferUpdate(previous: UpdateInfo | null, next: UpdateInfo): UpdateInfo {
  if (previous?.hasUpdate && next.hasUpdate && previous.latestVersion === next.latestVersion
    && previous.installKind === next.installKind && priority(previous) > priority(next)) {
    return previous;
  }
  return next;
}
