import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const REPO_ZIP_NAME = 'Nice-App-Factory-GitHub-Repo.zip';
const REPO_ZIP_PATH = path.join(ROOT_DIR, 'public', REPO_ZIP_NAME);

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in the server environment. Add it in Settings > Secrets to enable AI Architect, AI Design, and AI Repair.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function addDirToZip(dirPath: string, zipFolder: JSZip) {
  const items = fs.readdirSync(dirPath);
  for (const item of items) {
    if (
      ['node_modules', 'dist', 'android', '.git', '.cache', '.aistudio', 'coverage', '.DS_Store', 'server.js', '.env'].includes(item)
    ) {
      continue;
    }
    const fullPath = path.join(dirPath, item);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      const sub = zipFolder.folder(item);
      if (sub) addDirToZip(fullPath, sub);
    } else {
      if (item.endsWith('.zip') || item.endsWith('.docx')) continue;
      // Exclude old PDF template assets so the Nice App Factory repo ZIP stays lean & clean
      if (fullPath.includes(`${path.sep}public${path.sep}assets${path.sep}aistudio`)) continue;
      zipFolder.file(item, fs.readFileSync(fullPath));
    }
  }
}

async function buildRepoZip(): Promise<Buffer> {
  const zip = new JSZip();
  addDirToZip(ROOT_DIR, zip);
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  const pubDir = path.join(ROOT_DIR, 'public');
  if (!fs.existsSync(pubDir)) fs.mkdirSync(pubDir, { recursive: true });
  fs.writeFileSync(REPO_ZIP_PATH, buf);
  return buf;
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY is not configured')) {
    return { status: 503, message: raw };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || raw.includes('403')) {
    return {
      status: 403,
      message: 'API key was rejected by Gemini. Please verify your key in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Gemini quota reached. Wait briefly or check your API plan in Settings > Secrets.',
    };
  }
  return { status: 502, message: raw || 'AI request failed.' };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Command-driven AI Agent: Create a brand-new standalone Android app OR update the selected app
  app.post('/api/ai/agent', async (req, res) => {
    try {
      const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
      const mode = req.body?.mode === 'modify' ? 'modify' : 'create';
      const language = req.body?.language === 'java' ? 'java' : 'kotlin';
      const activeProject = req.body?.activeProject || null;

      if (!command) {
        res.status(400).json({ error: 'Please enter a command describing the app you want to build.' });
        return;
      }

      const ai = getGeminiClient();
      const isModify = mode === 'modify' && activeProject && typeof activeProject === 'object';

      const systemInstruction = isModify
        ? `You are a Principal Native Android Engineer & Material 3 Designer inside Nice App Factory (MODIFY mode).
Update the selected Native Android project strictly according to the user's command in Hindi, Hinglish, or English while keeping unrelated screens, Room tables, plugins, and workflows intact.
Never invent a WebView wrapper; output genuine Kotlin/Java + Material 3 XML + Room SQLite architecture.
Use rich, clean Material 3 components: toolbar, stat_row, input, chip_group, tabs, card, list, button, switch, image, text, fab.
For interactive actions, set actionType strictly from: none, navigate, add_record, toggle_theme, filter, share, search, open_plugin.
When actionType is "navigate", set actionTarget to the exact target screen name.
Pick harmonious hex colors for primaryColor and secondaryColor matching the app's domain (avoid neon/generic clichés).
Include practical toolsIncluded (e.g., Live Search, Room SQLite Storage, Day/Night Theme Switch, Material Add Dialog, Share/Export, Runtime Permissions).`
        : `You are a Principal Native Android Engineer & Material 3 Designer inside Nice App Factory (CREATE NEW APP mode).
Build a 100% BRAND-NEW, production-quality, standalone Native Android app strictly from the user's command in Hindi, Hinglish, or English.
Do NOT reuse, reference, or merge any previous app.
Design EVERY screen with professional visual hierarchy:
- Screen 1 (Home/Dashboard): MaterialToolbar + stat_row (e.g. "Total: 12 | Active: 8 | Today: 3") + search input + chip_group/tabs + main RecyclerView list or feature cards + primary button or fab for creating records.
- Secondary screens: Real detail/add/settings/analytics screens depending on the user's exact request (e.g., Settings screen with Day/Night switch, Share app button, About card).
Use rich Material 3 component types strictly from: toolbar, text, button, input, card, image, list, tabs, switch, chip_group, fab, stat_row.
Set meaningful actionType on interactive buttons/cards/fabs/switches strictly from: none, navigate, add_record, toggle_theme, filter, share, search, open_plugin.
Use valid Android plugin IDs strictly from: media3, camerax, gps, bluetooth, room, notifications, biometrics, sensors.
Include realistic domain-specific sampleItems (4 to 6 short entries matching the user's app topic — e.g. student names for attendance, expenses for budget, notes for notes app).`;

      const userInput = isModify
        ? `Current App Spec (to modify):
${JSON.stringify({
  name: activeProject.name,
  packageName: activeProject.packageName,
  summary: activeProject.summary,
  primaryColor: activeProject.primaryColor,
  secondaryColor: activeProject.secondaryColor,
  navigationType: activeProject.navigationType,
  toolsIncluded: activeProject.toolsIncluded,
  sampleItems: activeProject.sampleItems,
  features: activeProject.features,
  plugins: activeProject.plugins,
  screens: activeProject.screens,
  tables: activeProject.tables,
  workflows: activeProject.workflows,
})}

User Command: "${command}"`
        : `Target Language: ${language.toUpperCase()}
User Command (build a complete, professionally designed standalone Android app from scratch):
"${command}"`;

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        generation_config: { thinking_level: 'high' },
        system_instruction: systemInstruction,
        input: userInput,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              actionTaken: { type: 'string', description: 'Short summary of what the agent built or changed' },
              agentSteps: {
                type: 'array',
                items: { type: 'string' },
                description: '5 concise completed engineering steps in the user language',
              },
              spec: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  packageName: { type: 'string' },
                  summary: { type: 'string' },
                  minSdk: { type: 'integer' },
                  targetSdk: { type: 'integer' },
                  primaryColor: { type: 'string' },
                  secondaryColor: { type: 'string' },
                  navigationType: { type: 'string', description: 'bottom_nav, tabs, single, or drawer' },
                  toolsIncluded: { type: 'array', items: { type: 'string' } },
                  sampleItems: { type: 'array', items: { type: 'string' } },
                  features: { type: 'array', items: { type: 'string' } },
                  architectureNotes: { type: 'array', items: { type: 'string' } },
                  plugins: { type: 'array', items: { type: 'string' } },
                  screens: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        layoutName: { type: 'string' },
                        description: { type: 'string' },
                        components: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              type: { type: 'string' },
                              viewId: { type: 'string' },
                              label: { type: 'string' },
                              hint: { type: 'string' },
                              widthMode: { type: 'string' },
                              actionType: { type: 'string' },
                              actionTarget: { type: 'string' },
                            },
                            required: ['type', 'viewId', 'label', 'widthMode'],
                          },
                        },
                      },
                      required: ['name', 'layoutName', 'description', 'components'],
                    },
                  },
                  tables: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        tableName: { type: 'string' },
                        columns: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              name: { type: 'string' },
                              type: { type: 'string' },
                              isPrimary: { type: 'boolean' },
                              nullable: { type: 'boolean' },
                            },
                            required: ['name', 'type', 'isPrimary', 'nullable'],
                          },
                        },
                      },
                      required: ['name', 'tableName', 'columns'],
                    },
                  },
                  workflows: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        trigger: { type: 'string' },
                        action: { type: 'string' },
                        targetScreen: { type: 'string' },
                        usesPlugin: { type: 'string' },
                      },
                      required: ['trigger', 'action', 'targetScreen'],
                    },
                  },
                },
                required: [
                  'name',
                  'packageName',
                  'summary',
                  'minSdk',
                  'targetSdk',
                  'primaryColor',
                  'secondaryColor',
                  'navigationType',
                  'toolsIncluded',
                  'sampleItems',
                  'features',
                  'architectureNotes',
                  'plugins',
                  'screens',
                  'tables',
                  'workflows',
                ],
              },
            },
            required: ['actionTaken', 'agentSteps', 'spec'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty response received from Gemini Agent.');
      }
      const parsed = JSON.parse(rawText);
      res.json({ mode: isModify ? 'modify' : 'create', ...parsed });
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // AI App Architect: Generate structured Native Android Project Specification
  app.post('/api/ai/architect', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const language = req.body?.language === 'java' ? 'java' : 'kotlin';
      if (!prompt) {
        res.status(400).json({ error: 'Please describe the Android app you want to build.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are the AI App Architect inside Nice App Factory, a Native Android IDE that builds real Kotlin/Java + Android XML + Room SQLite projects (never WebView fakes).
Given a user idea in Hindi, Hinglish, or English, design a practical, realistic Native Android project specification.
Use clean lowercase snake_case IDs and valid Android package names (com.nicefactory.<slug>).
Keep component types strictly within: toolbar, text, button, input, card, image, list, tabs.
Keep plugin IDs strictly within: media3, camerax, gps, bluetooth, room, notifications, biometrics, sensors.
Write concise, helpful feature descriptions matching the user's language.`,
        input: `Design a complete Native Android (${language.toUpperCase()}) project specification for:\n"${prompt}"`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Short app display name' },
              packageName: { type: 'string', description: 'Valid Android package name' },
              summary: { type: 'string', description: '2-sentence app architecture summary' },
              minSdk: { type: 'integer' },
              targetSdk: { type: 'integer' },
              primaryColor: { type: 'string', description: 'Hex color like #0D9488' },
              features: { type: 'array', items: { type: 'string' } },
              architectureNotes: { type: 'array', items: { type: 'string' } },
              plugins: { type: 'array', items: { type: 'string' } },
              screens: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    layoutName: { type: 'string', description: 'snake_case XML name like activity_main' },
                    description: { type: 'string' },
                    components: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          type: { type: 'string' },
                          viewId: { type: 'string', description: 'camelCase Android view id' },
                          label: { type: 'string' },
                          hint: { type: 'string' },
                          widthMode: { type: 'string', description: 'match_parent or wrap_content' },
                        },
                        required: ['type', 'viewId', 'label', 'widthMode'],
                      },
                    },
                  },
                  required: ['name', 'layoutName', 'description', 'components'],
                },
              },
              tables: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', description: 'PascalCase Room entity name' },
                    tableName: { type: 'string', description: 'snake_case SQLite table name' },
                    columns: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          type: { type: 'string', description: 'Int, Long, String, Boolean, Double' },
                          isPrimary: { type: 'boolean' },
                          nullable: { type: 'boolean' },
                        },
                        required: ['name', 'type', 'isPrimary', 'nullable'],
                      },
                    },
                  },
                  required: ['name', 'tableName', 'columns'],
                },
              },
              workflows: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    trigger: { type: 'string' },
                    action: { type: 'string' },
                    targetScreen: { type: 'string' },
                    usesPlugin: { type: 'string' },
                  },
                  required: ['trigger', 'action', 'targetScreen'],
                },
              },
            },
            required: [
              'name',
              'packageName',
              'summary',
              'minSdk',
              'targetSdk',
              'primaryColor',
              'features',
              'architectureNotes',
              'plugins',
              'screens',
              'tables',
              'workflows',
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty response received from Gemini.');
      }
      const spec = JSON.parse(rawText);
      res.json({ spec });
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // AI Design Mode: Convert natural language into Android XML components for the active screen
  app.post('/api/ai/design', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const screenName = typeof req.body?.screenName === 'string' ? req.body.screenName : 'Main Screen';
      const existingComponents = Array.isArray(req.body?.existingComponents) ? req.body.existingComponents : [];

      if (!prompt) {
        res.status(400).json({ error: 'Please describe the layout changes you want.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are the AI GUI Designer inside Nice App Factory.
Design native Android screen components that compile directly into ConstraintLayout/LinearLayout XML.
Allowed component types: toolbar, text, button, input, card, image, list, tabs.
Return a clean ordered array of components plus a short explanation of what changed.`,
        input: `Screen: ${screenName}
Current components: ${JSON.stringify(existingComponents)}
Requested design change: "${prompt}"`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              primaryColor: { type: 'string' },
              components: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string' },
                    viewId: { type: 'string' },
                    label: { type: 'string' },
                    hint: { type: 'string' },
                    widthMode: { type: 'string' },
                  },
                  required: ['type', 'viewId', 'label', 'widthMode'],
                },
              },
            },
            required: ['summary', 'components'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty design response from Gemini.');
      }
      res.json(JSON.parse(rawText));
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // AI Iterative Change & Rebuild: Modify existing Android project according to user request
  app.post('/api/ai/modify', async (req, res) => {
    try {
      const changeRequest =
        typeof req.body?.changeRequest === 'string' ? req.body.changeRequest.trim() : '';
      const currentProject = req.body?.currentProject;

      if (!changeRequest) {
        res.status(400).json({ error: 'Please describe what change you want to make in your app.' });
        return;
      }
      if (!currentProject || typeof currentProject !== 'object') {
        res.status(400).json({ error: 'Current project specification is required.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are the Iterative Change & Rebuild Engine inside Nice App Factory.
You receive an existing Native Android project specification and a user's change request in Hindi, Hinglish, or English.
Apply ONLY the requested changes while carefully preserving all existing unrelated screens, components, database tables, plugins, and workflows.
Allowed component types: toolbar, text, button, input, card, image, list, tabs.
Allowed plugin IDs: media3, camerax, gps, bluetooth, room, notifications, biometrics, sensors.
Write a clear changeSummary explaining exactly what changed so the user can review it before generating the new APK version.`,
        input: `Current Project Specification:
${JSON.stringify({
  name: currentProject.name,
  packageName: currentProject.packageName,
  summary: currentProject.summary,
  primaryColor: currentProject.primaryColor,
  features: currentProject.features,
  plugins: currentProject.plugins,
  screens: currentProject.screens,
  tables: currentProject.tables,
  workflows: currentProject.workflows,
})}

User Change Request:
"${changeRequest}"`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              changeSummary: { type: 'string' },
              changedAreas: { type: 'array', items: { type: 'string' } },
              spec: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  packageName: { type: 'string' },
                  summary: { type: 'string' },
                  primaryColor: { type: 'string' },
                  features: { type: 'array', items: { type: 'string' } },
                  plugins: { type: 'array', items: { type: 'string' } },
                  screens: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        layoutName: { type: 'string' },
                        description: { type: 'string' },
                        components: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              type: { type: 'string' },
                              viewId: { type: 'string' },
                              label: { type: 'string' },
                              hint: { type: 'string' },
                              widthMode: { type: 'string' },
                            },
                            required: ['type', 'viewId', 'label', 'widthMode'],
                          },
                        },
                      },
                      required: ['name', 'layoutName', 'description', 'components'],
                    },
                  },
                  tables: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        tableName: { type: 'string' },
                        columns: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              name: { type: 'string' },
                              type: { type: 'string' },
                              isPrimary: { type: 'boolean' },
                              nullable: { type: 'boolean' },
                            },
                            required: ['name', 'type', 'isPrimary', 'nullable'],
                          },
                        },
                      },
                      required: ['name', 'tableName', 'columns'],
                    },
                  },
                  workflows: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        trigger: { type: 'string' },
                        action: { type: 'string' },
                        targetScreen: { type: 'string' },
                        usesPlugin: { type: 'string' },
                      },
                      required: ['trigger', 'action', 'targetScreen'],
                    },
                  },
                },
                required: [
                  'name',
                  'packageName',
                  'summary',
                  'primaryColor',
                  'features',
                  'plugins',
                  'screens',
                  'tables',
                  'workflows',
                ],
              },
            },
            required: ['changeSummary', 'changedAreas', 'spec'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty modification response from Gemini.');
      }
      res.json(JSON.parse(rawText));
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // AI Automatic Error Repair: Diagnose real build log and produce targeted source patch
  app.post('/api/ai/repair', async (req, res) => {
    try {
      const errorLog = typeof req.body?.errorLog === 'string' ? req.body.errorLog.trim() : '';
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath : '';
      const fileContent = typeof req.body?.fileContent === 'string' ? req.body.fileContent : '';

      if (!errorLog) {
        res.status(400).json({ error: 'Please paste a Gradle, Kotlin, Java, AAPT2, or Manifest error log.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are the AI Build Repair Engine inside Nice App Factory.
Analyze real Android build errors (Gradle, kotlinc, javac, AAPT2, Manifest merger, D8/R8).
Never hide errors or suggest suppressing warnings with fake success.
Identify the exact root cause, provide an impact check, and return a clean patched version of the provided source file when applicable.`,
        input: `Build Error Log:
${errorLog}

Target File: ${filePath || 'unknown'}
Current File Content:
${fileContent || '(No file content attached)'}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              errorCategory: { type: 'string' },
              rootCause: { type: 'string' },
              impactCheck: { type: 'string' },
              recommendedSteps: { type: 'array', items: { type: 'string' } },
              targetFile: { type: 'string' },
              patchedContent: { type: 'string', description: 'Complete corrected file content when target file content was provided' },
              patchSummary: { type: 'string' },
              verifyCommand: { type: 'string' },
            },
            required: [
              'errorCategory',
              'rootCause',
              'impactCheck',
              'recommendedSteps',
              'targetFile',
              'patchedContent',
              'patchSummary',
              'verifyCommand',
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty repair response from Gemini.');
      }
      res.json(JSON.parse(rawText));
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Pack & download the entire Nice App Factory GitHub-ready repository ZIP
  app.get('/api/repo-zip', async (_req, res) => {
    try {
      const buf = await buildRepoZip();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${REPO_ZIP_NAME}"`);
      res.setHeader('Content-Length', String(buf.length));
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build repository ZIP.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
        ws: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nice App Factory listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Nice App Factory server:', err);
  process.exit(1);
});
