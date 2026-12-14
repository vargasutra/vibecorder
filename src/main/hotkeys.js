'use strict';

const HOTKEY_DEFINITIONS = [
  {
    action: 'newRecording',
    label: 'New recording',
    description: 'Start selecting a video region',
    defaultAccelerator: 'CommandOrControl+Shift+R',
    target: 'renderer',
  },
  {
    action: 'newSnip',
    label: 'New snip',
    description: 'Start selecting a screenshot region',
    defaultAccelerator: 'CommandOrControl+Shift+S',
    target: 'renderer',
  },
  {
    action: 'repeatLastCapture',
    label: 'Repeat last capture',
    description: 'Repeat the most recent capture type and rectangle',
    defaultAccelerator: 'CommandOrControl+Shift+X',
    target: 'renderer',
  },
  {
    action: 'pauseResumeRecording',
    label: 'Pause/resume recording',
    description: 'Toggle pause while a recording is active',
    defaultAccelerator: 'CommandOrControl+Shift+P',
    target: 'control',
  },
  {
    action: 'markImportantMoment',
    label: 'Mark important moment',
    description: 'Add the current recording timestamp to the prompt',
    defaultAccelerator: 'CommandOrControl+Shift+M',
    target: 'control',
  },
  {
    action: 'stopRecording',
    label: 'Stop recording',
    description: 'Finish the active recording',
    defaultAccelerator: 'CommandOrControl+Shift+O',
    target: 'control',
  },
  {
    action: 'cancelSelection',
    label: 'Cancel selection',
    description: 'Cancel an active screen-selection overlay',
    defaultAccelerator: '',
    target: 'control',
  },
];

const MODIFIER_ORDER = ['CommandOrControl', 'Alt', 'Shift', 'Super'];
const MODIFIER_ALIASES = new Map([
  ['commandorcontrol', 'CommandOrControl'],
  ['cmdorctrl', 'CommandOrControl'],
  ['control', 'CommandOrControl'],
  ['ctrl', 'CommandOrControl'],
  ['command', 'CommandOrControl'],
  ['cmd', 'CommandOrControl'],
  ['alt', 'Alt'],
  ['option', 'Alt'],
  ['shift', 'Shift'],
  ['super', 'Super'],
  ['meta', 'Super'],
]);
const NAMED_KEYS = new Map([
  ['space', 'Space'],
  ['tab', 'Tab'],
  ['enter', 'Enter'],
  ['return', 'Enter'],
  ['escape', 'Escape'],
  ['esc', 'Escape'],
  ['backspace', 'Backspace'],
  ['delete', 'Delete'],
  ['home', 'Home'],
  ['end', 'End'],
  ['pageup', 'PageUp'],
  ['pagedown', 'PageDown'],
  ['up', 'Up'],
  ['down', 'Down'],
  ['left', 'Left'],
  ['right', 'Right'],
]);

function normalizeKey(token) {
  if (!token) return null;
  if (/^[a-zA-Z0-9]$/.test(token)) return token.toUpperCase();
  if (/^f(?:[1-9]|1[0-9]|2[0-4])$/i.test(token)) return token.toUpperCase();
  return NAMED_KEYS.get(token.toLowerCase()) || null;
}

function normalizeAccelerator(value) {
  if (value == null) return '';
  if (typeof value !== 'string') return null;
  const compact = value.trim().replace(/\s+/g, '');
  if (!compact) return '';
  if (compact.length > 80) return null;

  const tokens = compact.split('+').filter(Boolean);
  if (tokens.length < 2) return null;
  const modifiers = new Set();
  let key = null;
  for (const token of tokens) {
    const modifier = MODIFIER_ALIASES.get(token.toLowerCase());
    if (modifier) {
      modifiers.add(modifier);
      continue;
    }
    if (key) return null;
    key = normalizeKey(token);
    if (!key) return null;
  }
  if (!key || !modifiers.size) return null;
  if (![...modifiers].some((modifier) => modifier !== 'Shift')) return null;

  const orderedModifiers = MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier));
  return [...orderedModifiers, key].join('+');
}

function defaultHotkeyAssignments() {
  return Object.fromEntries(HOTKEY_DEFINITIONS.map((definition) => [definition.action, definition.defaultAccelerator]));
}

function mergeHotkeyAssignments(saved) {
  const assignments = defaultHotkeyAssignments();
  if (!saved || typeof saved !== 'object') return assignments;
  for (const definition of HOTKEY_DEFINITIONS) {
    if (!Object.prototype.hasOwnProperty.call(saved, definition.action)) continue;
    const normalized = normalizeAccelerator(saved[definition.action]);
    if (normalized != null) assignments[definition.action] = normalized;
  }
  return assignments;
}

function findHotkeyConflict(assignments, action, accelerator) {
  const normalized = normalizeAccelerator(accelerator);
  if (!normalized) return null;
  for (const definition of HOTKEY_DEFINITIONS) {
    if (definition.action === action) continue;
    if (normalizeAccelerator(assignments[definition.action]) === normalized) return definition.action;
  }
  return null;
}

module.exports = {
  HOTKEY_DEFINITIONS,
  defaultHotkeyAssignments,
  findHotkeyConflict,
  mergeHotkeyAssignments,
  normalizeAccelerator,
};
