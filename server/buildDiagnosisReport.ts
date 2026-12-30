export interface SafeBuildDiagnosisReport {
  status: string;
  primaryCategory: string;
  relatedFailures: Array<{ category: string; evidence: string[] }>;
  evidence: string[];
  unitTestsOutcome: string;
  assembleOutcome: string;
  verifyOutcome: string;
  requiresSourceInspection: boolean;
  diagnosticFiles: string[];
}

const boundedText = (value: unknown, max: number, fallback = ''): string =>
  typeof value === 'string' ? value.slice(0, max) : fallback;

const boundedLines = (value: unknown, maxItems: number, maxLength: number): string[] =>
  Array.isArray(value)
    ? value.slice(0, maxItems).map((line) => String(line).slice(0, maxLength))
    : [];

export function sanitizeBuildDiagnosisReport(input: unknown): SafeBuildDiagnosisReport | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const relatedFailures = Array.isArray(raw.relatedFailures)
    ? raw.relatedFailures.slice(0, 8).map((item) => {
        const failure = item && typeof item === 'object' && !Array.isArray(item)
          ? item as Record<string, unknown>
          : {};
        return {
          category: boundedText(failure.category, 80, 'unknown'),
          evidence: boundedLines(failure.evidence, 5, 500),
        };
      })
    : [];

  return {
    status: boundedText(raw.status, 40, 'unknown'),
    primaryCategory: boundedText(raw.primaryCategory, 80, 'unknown'),
    relatedFailures,
    evidence: boundedLines(raw.evidence, 12, 500),
    unitTestsOutcome: boundedText(raw.unitTestsOutcome, 40, 'unknown'),
    assembleOutcome: boundedText(raw.assembleOutcome, 40, 'unknown'),
    verifyOutcome: boundedText(raw.verifyOutcome, 40, 'unknown'),
    requiresSourceInspection: raw.requiresSourceInspection !== false,
    diagnosticFiles: Array.isArray(raw.diagnosticFiles)
      ? raw.diagnosticFiles.slice(0, 10)
          .map((name) => String(name)
            .replace(/[\\/]/g, '')
            .replace(/^\.+/, '')
            .replace(/[^a-zA-Z0-9._-]/g, '_')
            .slice(0, 100))
          .filter(Boolean)
      : [],
  };
}
