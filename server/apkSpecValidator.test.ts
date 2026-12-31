import test from 'node:test';
import assert from 'node:assert/strict';
import { validateApkProjectSpec } from './apkSpecValidator.ts';

const validSpec = () => ({
  features: ['Play selected audio'],
  screens: [{
    name: 'Player',
    layoutName: 'activity_player',
    description: 'Playback controls',
    components: [
      { type: 'button', viewId: 'btn_play', label: 'Play', widthMode: 'match', actionType: 'open_plugin', actionTarget: 'audio_play' },
      { type: 'button', viewId: 'btn_settings', label: 'Settings', widthMode: 'match', actionType: 'navigate', actionTarget: 'activity_settings' },
    ],
  }, {
    name: 'Settings',
    layoutName: 'activity_settings',
    description: 'App settings',
    components: [{ type: 'switch', viewId: 'switch_theme', label: 'Dark theme', widthMode: 'match', actionType: 'toggle_theme' }],
  }],
  plugins: ['media3'],
  workflows: [
    { trigger: 'Tap Play', action: 'Start real playback', targetScreen: 'Player', usesPlugin: 'media3' },
  ],
  knownLimitations: [],
  permissionNotes: ['Request media access only when needed'],
  dependenciesRationale: [{ library: 'Media3', purpose: 'Playback' }],
});

test('accepts a connected native workflow and valid navigation target', () => {
  assert.equal(validateApkProjectSpec(validSpec()).valid, true);
});

test('rejects workflows with missing or unknown target screens', () => {
  const spec = validSpec();
  spec.workflows[0].targetScreen = 'activity_missing';
  assert.match(validateApkProjectSpec(spec).problems.join(' '), /invalid target screen/);
});

test('rejects navigation components pointing to missing layouts', () => {
  const spec = validSpec();
  spec.screens[0].components[1].actionTarget = 'activity_missing';
  assert.match(validateApkProjectSpec(spec).problems.join(' '), /missing layout/);
});

test('rejects unsupported plugin actions and plugin declarations', () => {
  const spec = validSpec();
  spec.screens[0].components[0].actionTarget = 'fake_export';
  spec.plugins.push('unknown_plugin');
  const problems = validateApkProjectSpec(spec).problems.join(' ');
  assert.match(problems, /unsupported or missing actionTarget/);
  assert.match(problems, /unsupported plugin declared/);
});

test('rejects empty feature lists and placeholder claims', () => {
  const spec = validSpec();
  spec.features = ['Coming soon'];
  const problems = validateApkProjectSpec(spec).problems.join(' ');
  assert.match(problems, /placeholder or unfinished/);
});

test('reports missing review metadata as warnings without falsely failing the spec', () => {
  const spec = validSpec();
  delete (spec as any).permissionNotes;
  delete (spec as any).dependenciesRationale;
  const result = validateApkProjectSpec(spec);
  assert.equal(result.valid, true);
  assert.equal(result.warnings.length, 2);
});

test('rejects interactive controls with no connected action', () => {
  const spec = validSpec();
  spec.screens[0].components[0].actionType = 'none';
  spec.screens[0].components[0].actionTarget = '';
  const problems = validateApkProjectSpec(spec).problems.join(' ');
  assert.match(problems, /interactive component "Play" has no connected action/);
});

test('rejects a dangling action target when action type is none', () => {
  const spec = validSpec();
  spec.screens[0].components[0].actionType = 'none';
  spec.screens[0].components[0].actionTarget = 'audio_play';
  assert.match(validateApkProjectSpec(spec).problems.join(' '), /action target but actionType is none/);
});

test('rejects media actions when the required Media3 plugin is not declared', () => {
  const spec = validSpec();
  spec.plugins = [];
  const problems = validateApkProjectSpec(spec).problems.join(' ');
  assert.match(problems, /requires the declared "media3" plugin/);
});
test('accepts media actions when the required Media3 plugin is declared', () => {
  const spec = validSpec();
  assert.equal(validateApkProjectSpec(spec).problems.some(problem => problem.includes('requires the declared')), false);
});
