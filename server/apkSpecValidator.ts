/**
 * Structural validation for AI-generated Android project specifications.
 * This prevents obviously disconnected UI/workflow declarations from passing
 * the zero-dummy gate. It cannot prove that native source code works.
 */
export type SpecValidationResult = {
  valid: boolean;
  problems: string[];
  warnings: string[];
};

const ACTION_TYPES = new Set([
  'none', 'navigate', 'add_record', 'toggle_theme', 'filter', 'share', 'search', 'open_plugin',
]);

const ALLOWED_PLUGINS = new Set([
  'media3', 'camerax', 'gps', 'bluetooth', 'room', 'notifications', 'biometrics', 'sensors',
]);

const ALLOWED_PLUGIN_ACTIONS = new Set([
  'saf_open_file', 'saf_open_single_audio', 'saf_open_multiple_audio', 'saf_open_tree',
  'saf_create_audio', 'saf_create_file', 'mediastore_scan', 'audio_preview_range',
  'audio_play', 'audio_pause', 'audio_stop', 'mp3_cut_export', 'mp3_join_export',
]);


const INTERACTIVE_COMPONENT_TYPES = new Set([
  'button', 'fab', 'card', 'switch', 'chip_group', 'tabs', 'input', 'list',
]);

const REQUIRED_PLUGIN_FOR_ACTION: Record<string, string> = {
  audio_preview_range: 'media3',
  audio_play: 'media3',
  audio_pause: 'media3',
  audio_stop: 'media3',
  mp3_cut_export: 'media3',
  mp3_join_export: 'media3',
};

const asText = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

export function validateApkProjectSpec(spec: any): SpecValidationResult {
  const problems: string[] = [];
  const warnings: string[] = [];

  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { valid: false, problems: ['missing native Android project specification'], warnings };
  }

  if (!Array.isArray(spec.features) || spec.features.length === 0) {
    problems.push('no concrete app features were defined');
  } else if (spec.features.some((feature: unknown) => !asText(feature))) {
    problems.push('one or more feature descriptions are empty');
  }

  if (!Array.isArray(spec.screens) || spec.screens.length === 0) {
    problems.push('no app screens were defined');
  }

  const screens = Array.isArray(spec.screens) ? spec.screens : [];
  const screenNames = new Set<string>();
  const layoutNames = new Set<string>();

  screens.forEach((screen: any, index: number) => {
    const name = asText(screen?.name).toLowerCase();
    const layout = asText(screen?.layoutName).toLowerCase();
    if (!name || !layout || !Array.isArray(screen?.components) || screen.components.length === 0) {
      problems.push(`screen ${index + 1} has missing identity or usable components`);
      return;
    }
    if (screenNames.has(name)) problems.push(`duplicate screen name: ${name}`);
    if (layoutNames.has(layout)) problems.push(`duplicate layout name: ${layout}`);
    screenNames.add(name);
    layoutNames.add(layout);
  });

  const plugins = Array.isArray(spec.plugins) ? spec.plugins.map((item: unknown) => asText(item).toLowerCase()) : [];
  for (const plugin of plugins) {
    if (!ALLOWED_PLUGINS.has(plugin)) problems.push(`unsupported plugin declared: ${plugin}`);
  }

  screens.forEach((screen: any, screenIndex: number) => {
    if (!Array.isArray(screen?.components)) return;
    screen.components.forEach((component: any, componentIndex: number) => {
      const actionType = asText(component?.actionType).toLowerCase();
      const target = asText(component?.actionTarget);
      const label = asText(component?.label) || `component ${componentIndex + 1}`;
      const componentType = asText(component?.type).toLowerCase();
      if (INTERACTIVE_COMPONENT_TYPES.has(componentType) && (!actionType || actionType === 'none')) {
        problems.push(`interactive component "${label}" has no connected action (screen ${screenIndex + 1})`);
      }
      if (actionType === 'none' && target) {
        problems.push(`component "${label}" declares an action target but actionType is none`);
      }
      if (actionType && !ACTION_TYPES.has(actionType)) {
        problems.push(`unsupported actionType "${actionType}" on ${label} (screen ${screenIndex + 1})`);
        return;
      }
      if (actionType === 'navigate' && (!target || !layoutNames.has(target.toLowerCase()))) {
        problems.push(`navigation action "${label}" points to a missing layout`);
      }
      if (actionType === 'open_plugin' && (!target || !ALLOWED_PLUGIN_ACTIONS.has(target))) {
        problems.push(`plugin action "${label}" uses an unsupported or missing actionTarget`);
      }
      if (actionType === 'open_plugin' && target) {
        const requiredPlugin = REQUIRED_PLUGIN_FOR_ACTION[target];
        if (requiredPlugin && !plugins.includes(requiredPlugin)) {
          problems.push(`plugin action "${label}" requires the declared "${requiredPlugin}" plugin`);
        }
      }
    });
  });

  if (!Array.isArray(spec.workflows) || spec.workflows.length === 0) {
    problems.push('no user-action workflows were defined');
  } else {
    spec.workflows.forEach((workflow: any, index: number) => {
      const trigger = asText(workflow?.trigger);
      const action = asText(workflow?.action);
      const target = asText(workflow?.targetScreen).toLowerCase();
      if (!trigger || !action || (!screenNames.has(target) && !layoutNames.has(target))) {
        problems.push(`workflow ${index + 1} has missing trigger/action or invalid target screen`);
      }
      const plugin = asText(workflow?.usesPlugin).toLowerCase();
      if (plugin && (!ALLOWED_PLUGINS.has(plugin) || !plugins.includes(plugin))) {
        problems.push(`workflow ${index + 1} references an undeclared or unsupported plugin`);
      }
    });
  }

  const advertisedText = [
    ...(Array.isArray(spec.features) ? spec.features : []),
    ...(Array.isArray(spec.toolsIncluded) ? spec.toolsIncluded : []),
    ...screens.flatMap((screen: any) => [
      screen?.description || '',
      ...(Array.isArray(screen?.components) ? screen.components.map((component: any) => component?.label || '') : []),
    ]),
  ].join(' ').toLowerCase();

  if (/\b(todo|coming soon|under construction|placeholder|dummy feature|not implemented)\b/.test(advertisedText)) {
    problems.push('the specification advertises placeholder or unfinished functionality');
  }

  if (!Array.isArray(spec.knownLimitations)) {
    warnings.push('knownLimitations is missing; unsupported requirements may not be disclosed');
  }

  if (!Array.isArray(spec.permissionNotes) || spec.permissionNotes.length === 0) {
    warnings.push('permissionNotes is empty; verify that the app genuinely needs no runtime permissions');
  }

  if (!Array.isArray(spec.dependenciesRationale) || spec.dependenciesRationale.length === 0) {
    warnings.push('dependenciesRationale is empty; review library choices before implementation');
  }

  return { valid: problems.length === 0, problems, warnings };
}
