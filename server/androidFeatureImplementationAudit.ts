/**
 * Heuristic evidence audit for concrete Android feature claims.
 * This checks for connected API usage patterns, not runtime correctness or device testing.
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

const stripComments = (value: string): string => value
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|\s)\/\/[^\n]*/g, '$1 ')
  .replace(/^\s*import\s+[^\n]*$/gm, ' ');

export function auditAndroidFeatureImplementation(spec: any, files: SourceFile[]): FeatureAuditResult {
  const claims = collectClaims(spec);
  const source = stripComments(files
    .filter((file) => typeof file?.content === 'string' && /\.(kt|java|xml|gradle|kts)$/i.test(file.path))
    .map((file) => file.content)
    .join('\n'));
  const findings: FeatureAuditFinding[] = [];
  const requireEvidence = (claimed: boolean, feature: string, evidence: boolean, expected: string) => {
    if (claimed && !evidence) {
      findings.push({
        severity: 'error',
        feature,
        message: `The app claims ${feature}, but supplied Android source has no recognizable connected ${expected} implementation evidence.`,
      });
    }
  };

  const claimsFilePicker = /\b(file\s*picker|pick\s+(?:a\s+)?file|import\s+(?:file|document)|open\s+(?:file|document)|document\s+picker|storage\s+access\s+framework|\bsaf\b)/.test(claims);
  const pickerCallback = /registerForActivityResult\\s*\\([\\s\\S]{0,500}?\\)\\s*\\{\\s*(?:[A-Za-z_]\\w*)\\s*->/.test(source);
  const pickerLaunch = /\\.launch\\s*\\(/.test(source);
  const uriConsumed = /openInputStream\\s*\\(\\s*[A-Za-z_]\\w*|takePersistableUriPermission\\s*\\(\\s*[A-Za-z_]\\w*/.test(source);
  const activityPicker = /ActivityResultContracts\\.(?:OpenDocument|OpenMultipleDocuments|OpenDocumentTree|GetContent|GetMultipleContents)\\s*\\(/.test(source) &&
    /registerForActivityResult\\s*\\(/.test(source) && pickerCallback && pickerLaunch && uriConsumed;
  const intentPicker = /Intent\\.ACTION_OPEN_DOCUMENT(?:_TREE)?|Intent\\.ACTION_GET_CONTENT/.test(source) &&
    /startActivityForResult\\s*\\(|\\.launch\\s*\\(/.test(source) && /onActivityResult\\s*\\(/.test(source) &&
    /openInputStream\\s*\\(\\s*[A-Za-z_]\\w*/.test(source);
  requireEvidence(claimsFilePicker, 'file picking/import', activityPicker || intentPicker, 'a launched picker whose returned URI is consumed or persisted');

  const claimsMediaPlayback = /\b(?:audio|music|video)\s+playback\b|\b(?:play|pause|seek)\s+(?:audio|music|video)\b|\bmedia\s+player\b|\bexoplayer\b/.test(claims);
  const media3Flow = /ExoPlayer\.Builder\s*\(|ExoPlayer\.Builder\s*\([^)]*\)/.test(source) &&
    /setMediaItem\s*\(/.test(source) && /\.prepare\s*\(/.test(source) && /\.play\s*\(/.test(source);
  const mediaPlayerFlow = /MediaPlayer\s*\(/.test(source) &&
    /\.setDataSource\s*\(/.test(source) && /\.prepare(?:Async)?\s*\(/.test(source) && /\.start\s*\(/.test(source);
  requireEvidence(claimsMediaPlayback, 'media playback', media3Flow || mediaPlayerFlow, 'a configured and started Media3/ExoPlayer or Android MediaPlayer flow');

  const claimsExport = /\b(?:export|save|download|write)\b.{0,45}\b(?:file|audio|video|document|output|result|storage|mp3|pdf|csv|xlsx)\b|\b(?:file|audio|video|document|output|result|storage|mp3|pdf|csv|xlsx)\b.{0,45}\b(?:export|save|download)\b/.test(claims);
  const outputStreamFlow = /(?:ContentResolver\s*\.\s*openOutputStream|\.openOutputStream\s*\(|FileOutputStream\s*\()/.test(source) &&
    /\.write\s*\(/.test(source);
  const mediaStoreFlow = /MediaStore\.[A-Za-z]+\.(?:getContentUri|EXTERNAL_CONTENT_URI)/.test(source) &&
    /\.insert\s*\(/.test(source) && /\.openOutputStream\s*\(/.test(source) && /\.write\s*\(/.test(source);
  const documentFlow = /DocumentFile/.test(source) && /\.createFile\s*\(/.test(source) &&
    /\.openOutputStream\s*\(/.test(source) && /\.write\s*\(/.test(source);
  requireEvidence(claimsExport, 'file export/save', outputStreamFlow || mediaStoreFlow || documentFlow, 'an output stream that receives file bytes');

  const claimsDatabase = /\b(?:room\s+database|local\s+database|sqlite\s+database|database\s+(?:storage|persistence|crud|records))\b/.test(claims);
  const roomFlow = /Room\.databaseBuilder\s*\(/.test(source) &&
    /\.(?:insert|upsert|update|delete|query|getAll|findById)\s*\(/.test(source);
  const sqliteFlow = /SQLiteOpenHelper/.test(source) &&
    /(?:writableDatabase|readableDatabase)/.test(source) &&
    /\.(?:insert|update|delete|query|rawQuery)\s*\(/.test(source);
  requireEvidence(claimsDatabase, 'database persistence', roomFlow || sqliteFlow, 'database initialization plus a DAO/SQLite data operation');

  return { valid: findings.length === 0, findings };
}
