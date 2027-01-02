/**
 * Heuristic evidence audit for concrete Android feature claims.
 * This checks for native API evidence, not runtime correctness or device testing.
 */
export type FeatureAuditFinding = {
  severity: 'error' | 'warning';
  feature: string;
  message: string;
};

export type FeatureAuditResult = {
  valid: boolean;
  findings: FeatureAuditFinding[];
};

type SourceFile = { path: string; content: string };

const collectClaims = (spec: any): string => {
  const values: string[] = [];
  const add = (value: unknown) => { if (typeof value === 'string') values.push(value); };
  for (const value of Array.isArray(spec?.features) ? spec.features : []) add(value);
  for (const value of Array.isArray(spec?.toolsIncluded) ? spec.toolsIncluded : []) add(value);
  for (const screen of Array.isArray(spec?.screens) ? spec.screens : []) {
    add(screen?.name);
    add(screen?.description);
    for (const component of Array.isArray(screen?.components) ? screen.components : []) {
      add(component?.label);
      add(component?.description);
      add(component?.actionTarget);
    }
  }
  for (const workflow of Array.isArray(spec?.workflows) ? spec.workflows : []) {
    add(workflow?.trigger);
    add(workflow?.action);
  }
  return values.join(' ').toLowerCase();
};

export function auditAndroidFeatureImplementation(spec: any, files: SourceFile[]): FeatureAuditResult {
  const claims = collectClaims(spec);
  const source = files
    .filter((file) => typeof file?.content === 'string' && /\.(kt|java|xml|gradle|kts)$/i.test(file.path))
    .map((file) => file.content)
    .join('\n');
  const findings: FeatureAuditFinding[] = [];
  const requireEvidence = (claimed: boolean, feature: string, evidence: boolean, expected: string) => {
    if (claimed && !evidence) {
      findings.push({
        severity: 'error',
        feature,
        message: `The app claims ${feature}, but supplied Android source has no recognizable ${expected} evidence.`,
      });
    }
  };

  const claimsFilePicker = /\b(file\s*picker|pick\s+(?:a\s+)?file|import\s+(?:file|document)|open\s+(?:file|document)|document\s+picker|storage\s+access\s+framework|\bsaf\b)\b/.test(claims);
  const pickerEvidence =
    /ActivityResultContracts\.(?:OpenDocument|OpenMultipleDocuments|OpenDocumentTree|GetContent|GetMultipleContents)/.test(source) ||
    /Intent\.ACTION_OPEN_DOCUMENT(?:_TREE)?|Intent\.ACTION_GET_CONTENT/.test(source);
  requireEvidence(claimsFilePicker, 'file picking/import', pickerEvidence, 'Android document-picker or SAF intent API');

  const claimsMediaPlayback = /\b(?:audio|music|video)\s+playback\b|\b(?:play|pause|seek)\s+(?:audio|music|video)\b|\bmedia\s+player\b|\bexoplayer\b/.test(claims);
  const mediaEvidence =
    /androidx\.media3|android\.media\.MediaPlayer|\bExoPlayer\b|\bMediaPlayer\s*\(/.test(source);
  requireEvidence(claimsMediaPlayback, 'media playback', mediaEvidence, 'Media3/ExoPlayer or Android MediaPlayer API');

  const claimsExport = /\b(?:export|save|download|write)\b.{0,45}\b(?:file|audio|video|document|output|result|storage|mp3|pdf|csv|xlsx)\b|\b(?:file|audio|video|document|output|result|storage|mp3|pdf|csv|xlsx)\b.{0,45}\b(?:export|save|download)\b/.test(claims);
  const exportEvidence =
    /ContentResolver\s*\.\s*openOutputStream|\.openOutputStream\s*\(|FileOutputStream\s*\(|MediaStore\.[A-Za-z]+\.getContentUri|MediaStore\.[A-Za-z]+\.EXTERNAL_CONTENT_URI|DocumentFile\.[\s\S]{0,160}\.createFile\s*\(/.test(source);
  requireEvidence(claimsExport, 'file export/save', exportEvidence, 'a file output stream, MediaStore insertion, or SAF document creation API');

  const claimsDatabase = /\b(?:room\s+database|local\s+database|sqlite\s+database|database\s+(?:storage|persistence|crud|records))\b/.test(claims);
  const databaseEvidence =
    /@Database\s*\(|Room\.databaseBuilder\s*\(|SQLiteOpenHelper|SupportSQLiteOpenHelper|\bCREATE TABLE\b/i.test(source);
  requireEvidence(claimsDatabase, 'database persistence', databaseEvidence, 'Room or SQLite database API');

  return { valid: findings.length === 0, findings };
}
