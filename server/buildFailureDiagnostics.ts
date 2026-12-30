export type AndroidBuildFailureCategory =
  | 'dependency-resolution'
  | 'gradle-plugin-compatibility'
  | 'kotlin-java-compile'
  | 'missing-resource'
  | 'manifest-merge'
  | 'duplicate-class'
  | 'android-sdk'
  | 'jdk-kotlin-compatibility'
  | 'unit-test'
  | 'packaging-signing'
  | 'unknown';

export interface AndroidBuildFailureDiagnosis {
  category: AndroidBuildFailureCategory;
  confidence: 'high' | 'medium' | 'low';
  evidence: string[];
  recommendedChecks: string[];
  relatedFailures: Array<{ category: AndroidBuildFailureCategory; evidence: string[] }>;
  requiresSourceInspection: true;
}

const RULES: Array<{
  category: AndroidBuildFailureCategory;
  patterns: RegExp[];
  checks: string[];
}> = [
  {
    category: 'dependency-resolution',
    patterns: [/could not resolve all files for configuration/i, /could not find [^\n]+(?:\.aar|\.jar|:[\w.-]+)/i, /failed to resolve/i, /could not resolve [\w.:+-]+/i, /repository.*(?:not found|unreachable)/i],
    checks: ['Check the exact dependency coordinates and available versions.', 'Check repositories, network access, credentials, and Gradle dependency declarations.'],
  },
  {
    category: 'gradle-plugin-compatibility',
    patterns: [/minimum supported gradle version/i, /requires gradle version/i, /plugin.*(?:not found|was not found)/i, /could not apply plugin/i, /android gradle plugin.*requires/i],
    checks: ['Read the Android Gradle Plugin version and Gradle wrapper distribution together.', 'Choose mutually compatible plugin and Gradle versions; preserve the project version catalog.'],
  },
  {
    category: 'jdk-kotlin-compatibility',
    patterns: [/jvm target compatibility/i, /inconsistent jvm-target compatibility/i, /unsupported class file major version/i, /requires.*java.*(?:17|21)/i, /kotlin.*compiler.*incompatible/i],
    checks: ['Compare the CI JDK, Gradle runtime, Kotlin plugin, and Java/Kotlin JVM targets.', 'Align toolchains and target compatibility without downgrading APIs blindly.'],
  },
  {
    category: 'manifest-merge',
    patterns: [/manifest merger failed/i, /manifest merger/i, /uses-sdk:minSdkVersion/i, /attribute .* is also present/i, /androidmanifest\.xml:\d+:/i],
    checks: ['Inspect the manifest-merger report and the exact conflicting manifest attributes.', 'Resolve permission, exported, provider, placeholder, or minSdk conflicts in the owning manifest.'],
  },
  {
    category: 'missing-resource',
    patterns: [/aapt2?[: ].*(?:error|failed)/i, /resource .* not found/i, /cannot find symbol.*(?:R\.|resource)/i, /error: resource .* not found/i, /failed linking references/i],
    checks: ['Check the referenced resource name, resource qualifier, XML syntax, and module namespace.', 'Verify generated resources and source references use matching identifiers and capitalization.'],
  },
  {
    category: 'duplicate-class',
    patterns: [/duplicate class [\w.$]+ found in modules/i, /program type already present/i, /duplicate entry/i],
    checks: ['Identify both artifacts that contribute the duplicate class.', 'Exclude or align the conflicting transitive dependency; do not delete arbitrary source files.'],
  },
  {
    category: 'android-sdk',
    patterns: [/failed to find target with hash string/i, /android sdk.*not found/i, /platforms;android-/i, /sdk location not found/i, /build tools revision .* not found/i],
    checks: ['Install the exact compileSdk and required Build Tools in CI.', 'Verify sdk.dir / ANDROID_HOME and accept SDK licenses.'],
  },
  {
    category: 'unit-test',
    patterns: [/tests? failed/i, /there were failing tests/i, /execution failed for task .*test/i, /assertionerror/i, /junit.*failure/i],
    checks: ['Open the failing test report and identify the first assertion or exception.', 'Fix the underlying behavior or update an obsolete test only when requirements changed.'],
  },
  {
    category: 'packaging-signing',
    patterns: [/apksigner.*(?:failed|error)/i, /keystore was tampered with/i, /failed to read key/i, /no matching client found/i, /package.*(?:invalid|malformed)/i, /zipalign.*failed/i],
    checks: ['Verify APK packaging output and the configured signing key/alias/password.', 'Run zipalign and apksigner verification against the exact produced APK.'],
  },
  {
    category: 'kotlin-java-compile',
    patterns: [/unresolved reference/i, /cannot find symbol/i, /compilation error/i, /^e: .*\.kt:\d+:\d+:/im, /type mismatch/i, /overload resolution ambiguity/i],
    checks: ['Inspect the exact source file and compiler line/column before patching.', 'Check imports, generated ViewBinding names, API signatures, nullability, and module dependencies.'],
  },
];

export function diagnoseAndroidBuildFailure(log: string): AndroidBuildFailureDiagnosis {
  const lines = String(log || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const matches = RULES.map((rule) => ({
    rule,
    evidence: lines.filter((line) => rule.patterns.some((pattern) => pattern.test(line))).slice(0, 5),
  })).filter((item) => item.evidence.length > 0);

  if (matches.length === 0) {
    const useful = lines.filter((line) => /failed|error|exception|failure/i.test(line)).slice(-5);
    return {
      category: 'unknown',
      confidence: 'low',
      evidence: useful.length ? useful : lines.slice(-5),
      recommendedChecks: ['Inspect the first underlying error, not only the final BUILD FAILED summary.', 'Review the complete Gradle --stacktrace output and relevant source/configuration files before editing.'],
      relatedFailures: [],
      requiresSourceInspection: true,
    };
  }

  matches.sort((a, b) => b.evidence.length - a.evidence.length);
  const best = matches[0];
  return {
    category: best.rule.category,
    confidence: best.evidence.length >= 3 ? 'high' : matches.length > 1 ? 'medium' : 'high',
    evidence: best.evidence,
    recommendedChecks: [
      ...best.rule.checks,
      ...matches.slice(1, 4).flatMap(({ rule, evidence }) => [
        `Also inspect ${rule.category}: ${evidence[0]}`,
        ...rule.checks.slice(0, 1),
      ]),
    ].slice(0, 8),
    relatedFailures: matches.slice(1, 5).map(({ rule, evidence }) => ({
      category: rule.category,
      evidence,
    })),
    requiresSourceInspection: true,
  };
}
