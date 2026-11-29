import { createWovenModestAbayaProgram } from './pattern-program.js';

export const WOVEN_MODEST_ABAYA_CONFIG_VERSION = 1;
export const WOVEN_MODEST_ABAYA_OPTIONS = Object.freeze({
  silhouette: Object.freeze(['modest-a-line']),
  length: Object.freeze(['short', 'regular', 'long']),
  sleeve: Object.freeze(['wide', 'fitted']),
  closure: Object.freeze(['open-or-closed-maker-choice']),
  fabric: Object.freeze(['woven']),
  seamAllowanceCm: Object.freeze([1.5]),
});

const fail = (code) => { throw new Error(code); };
const has = (key, value) => WOVEN_MODEST_ABAYA_OPTIONS[key].includes(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80;
const copy = (value) => JSON.parse(JSON.stringify(value));

export function createWovenModestAbayaConfiguration(input = {}) {
  const result = {
    version: 1,
    family: 'woven-modest-abaya',
    silhouette: input.silhouette ?? 'modest-a-line',
    length: input.length ?? 'regular',
    sleeve: input.sleeve ?? 'wide',
    closure: input.closure ?? 'open-or-closed-maker-choice',
    fabric: input.fabric ?? 'woven',
    seamAllowanceCm: input.seamAllowanceCm ?? 1.5,
    measurementProfileId: input.measurementProfileId ?? null,
  };
  validateWovenModestAbayaConfiguration(result);
  return Object.freeze(result);
}

export function validateWovenModestAbayaConfiguration(config) {
  const keys = [
    'version',
    'family',
    'silhouette',
    'length',
    'sleeve',
    'closure',
    'fabric',
    'seamAllowanceCm',
    'measurementProfileId',
  ];
  if (
    !config
    || typeof config !== 'object'
    || Array.isArray(config)
    || Object.keys(config).some((key) => !keys.includes(key))
    || config.version !== WOVEN_MODEST_ABAYA_CONFIG_VERSION
    || config.family !== 'woven-modest-abaya'
  ) fail('abayaConfigurationInvalid');
  for (const key of ['silhouette', 'length', 'sleeve', 'closure', 'fabric', 'seamAllowanceCm']) {
    if (!has(key, config[key])) fail('abayaConfigurationInvalid');
  }
  if (config.measurementProfileId !== null && !text(config.measurementProfileId)) fail('abayaConfigurationInvalid');
  return true;
}

export function configurationToWovenModestAbayaProgram(config) {
  validateWovenModestAbayaConfiguration(config);
  return createWovenModestAbayaProgram(config.length, config.sleeve);
}

export function summarizeWovenModestAbayaConfiguration(config, language = 'en') {
  validateWovenModestAbayaConfiguration(config);
  const lenEn = { short: '125 cm petite', regular: '138 cm standard', long: '150 cm tall' }[config.length];
  const lenAr = { short: '١٢٥ سم قصيرة', regular: '١٣٨ سم قياسية', long: '١٥٠ سم طويلة' }[config.length];
  const slvEn = config.sleeve === 'fitted' ? 'fitted cuff sleeves' : 'wide draped cuff sleeves';
  const slvAr = config.sleeve === 'fitted' ? 'أكمام محددة بسوار' : 'أكمام واسعة بسوار';
  return language === 'ar'
    ? `عباية منسوجة محتشمة، ${lenAr}، ${slvAr}، سماحية ${config.seamAllowanceCm} سم`
    : `${lenEn} modest woven abaya, ${slvEn}, ${config.seamAllowanceCm} cm seam allowance`;
}

export function diffWovenModestAbayaConfiguration(before, after) {
  validateWovenModestAbayaConfiguration(before);
  validateWovenModestAbayaConfiguration(after);
  return ['silhouette', 'length', 'sleeve', 'closure', 'fabric', 'seamAllowanceCm']
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

export function serializeWovenModestAbayaConfiguration(config) {
  validateWovenModestAbayaConfiguration(config);
  return copy(config);
}
