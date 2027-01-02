import { AXIS_BLOCK_EDITOR_PARTS, axisBlockEditorPanelType } from './blockEditor/types';
import { AXIS_FC_PARTS, axisFcPanelType } from './fc/types';
import { AXIS_PRESET_BROWSER_PARTS, axisPresetBrowserPanelType } from './presetBrowser/types';
import { AXIS_PIN_SELECTED_PARAMETERS_ACTION } from './axisParameterActions';

export const AXIS_WORKBENCH_BASE_PANEL_TYPES = [
  'axis.signalGrid',
  'axis.blockEditor',
  'axis.presetBrowser',
  'axis.fc',
  'axis.history',
  'axis.account',
  'axis.deviceTools',
  'axis.customPanel',
  // The single pin destination — see myControlsPanel.ts.
  'axis.myControls',
  'axis.virtualScreen',
  'axis.placeholder',
  // Library statistics page (read-only roll-up of the preset library cache).
  'axis.stats',
  // Cross-device preset converter page panels (M4 · META-24). Each sets the OFFLINE editor surface
  // (convertEditor) into context so the embedded SignalGrid/BlockEditor/GridMap render the converted
  // scratch buffer with zero device I/O.
  'axis.convertGrid',
  'axis.convertBlockEditor',
  'axis.convertMinimap',
  'axis.convertTray'
] as const;

export const AXIS_WORKBENCH_PRESET_BROWSER_PANEL_TYPES = AXIS_PRESET_BROWSER_PARTS.map(axisPresetBrowserPanelType);
export const AXIS_WORKBENCH_FC_PANEL_TYPES = AXIS_FC_PARTS.map(axisFcPanelType);
export const AXIS_WORKBENCH_BLOCK_EDITOR_PANEL_TYPES = AXIS_BLOCK_EDITOR_PARTS.map(axisBlockEditorPanelType);

export const AXIS_WORKBENCH_WIDGET_TYPES = [
  'axis.logo',
  'axis.preset',
  'axis.scenes',
  'axis.newPreset',
  'axis.tuner',
  'axis.tempo',
  'axis.metronome',
  'axis.cpu',
  'axis.save',
  'axis.search',
  'axis.history',
  'axis.gridMap',
  'axis.undoRedo',
  'axis.connection',
  'axis.account',
  'axis.gridMode',
  'axis.blockSize',
  'axis.fcDevice',
  'axis.fcLayouts',
  'axis.fcSwitchView',
  'axis.paramControl',
  // Section header / divider inside My Controls — see myControlsSections.ts.
  'axis.sectionHeader',
  // Macro button placed among the pinned controls — see myControlsMacros.ts.
  'axis.macro',
  'axis.hint',
  'axis.legal',
  'axis.telemetry'
] as const;

export const AXIS_WORKBENCH_NAVIGATION_IDS = [
  'grid',
  'library',
  'stats',
  'fc',
  'controllers',
  'live',
  'setup',
  'account'
] as const;

export const AXIS_WORKBENCH_ACTION_IDS = [
  'axis.openGrid',
  'axis.openPresetBrowser',
  'axis.openFc',
  'axis.openAccount',
  'axis.openControllers',
  'axis.openLive',
  'axis.openSetup',
  AXIS_PIN_SELECTED_PARAMETERS_ACTION
] as const;
