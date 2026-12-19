# AI-Powered APK Build Recovery

Nice App Factory's cloud APK workflow now performs a bounded AI repair cycle when Gradle compilation fails.

## Recovery flow

1. Run the normal Gradle Debug APK build.
2. If compilation fails, retain the full Gradle output (last 60,000 characters).
3. Collect the generated project's Kotlin, Java, Gradle, XML, and properties source files.
4. Send the failure and relevant source files to the Nice App Factory Render backend at `/api/ai/repair-build`.
5. Gemini returns a diagnosis and complete replacement contents only for existing, supplied project files.
6. Validate every returned path against the generated project root and apply only file-scoped patches.
7. Commit the repair to the build repository and retry Gradle.
8. Allow at most three AI repair attempts after the initial build.
9. Upload the APK only when Gradle succeeds; always attempt to upload diagnostics.

## Safety guarantees

- AI cannot mark a build as successful. Only a successful `assembleDebug` followed by artifact upload can produce a successful build.
- Repair paths are restricted to files already supplied from the selected generated project.
- Patches cannot escape the project directory.
- The AI is instructed to preserve unrelated screens, features, permissions, database data, and behavior.
- No patch is applied when the model cannot provide a safe, file-scoped correction.
- The backend rate-limits repair requests per client IP.

## Deployment

The GitHub Actions workflow is copied into the user's selected build repository whenever Nice App Factory starts a cloud APK build. The Render backend must be deployed with the matching `/api/ai/repair-build` endpoint before the recovery loop can work.
