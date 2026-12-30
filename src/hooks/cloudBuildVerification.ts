export interface CloudBuildArtifact {
  name: string;
  sizeInBytes: number;
}

export interface CloudBuildVerification {
  accepted: boolean;
  reason: string;
  apkSize: number;
}

/** A successful workflow is accepted only when both expected non-empty artifacts exist. */
export function evaluateCloudBuildVerification(
  artifacts: CloudBuildArtifact[] | null | undefined
): CloudBuildVerification {
  const safeArtifacts = Array.isArray(artifacts) ? artifacts : [];
  const apk = safeArtifacts.find(
    (artifact) => typeof artifact?.name === 'string' && /apk/i.test(artifact.name) &&
      Number.isFinite(artifact.sizeInBytes) && artifact.sizeInBytes > 0
  );
  const diagnostics = safeArtifacts.find(
    (artifact) => typeof artifact?.name === 'string' && /diagnostics/i.test(artifact.name) &&
      Number.isFinite(artifact.sizeInBytes) && artifact.sizeInBytes > 0
  );
  if (!apk || !diagnostics) {
    const missing = [!apk ? 'non-empty APK artifact' : '', !diagnostics ? 'verification diagnostics artifact' : '']
      .filter(Boolean).join(' and ');
    return {
      accepted: false,
      reason: `Workflow reported success, but the ${missing} is missing. Build is not accepted as verified.`,
      apkSize: 0,
    };
  }
  return { accepted: true, reason: 'APK and diagnostics artifacts are present and non-empty.', apkSize: apk.sizeInBytes };
}
